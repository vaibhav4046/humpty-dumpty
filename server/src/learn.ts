// Contract between the matching code and the self-improvement loop (research doc, section F).
// The matching/routes engineer calls logSignal / learnedAdjust / learnedPoints / shouldExplore. Keep the exported names and shapes stable.
//
// PRIVACY: everything here runs inside this instance, on this person's own rows in the `signals` table. Nothing is sent to any
// outside service, and nothing learned from one person is ever used for another (no shared model, no aggregate).
//
// SAFETY RAILS, all enforced in this file:
//  - Off (zero biases, weight 0) until MIN_SIGNALS usable signals exist.
//  - Per-skill bias is clamped to +/-MAX_SKILL_POINTS; the total a job can receive (learnedPoints) to +/-MAX_TOTAL_POINTS.
//  - Dealbreakers, visa need, must-haves and hard caps live in matching.ts and the feed filters. They are OUTSIDE the learned
//    part: learned points are added to the score afterwards and can never switch a filter or cap off.
//  - Gate: new biases are accepted only if, on this person's newest signals (a time split), they predict strictly better than
//    a model with no skill information (log-loss). Otherwise the biases are zero.
import type { Db } from './db.ts';
import { nowIso } from './db.ts';
import { getUserSettings } from './settings.ts';
import { hash32, uid } from './text.ts';

export type SignalKind =
  | 'save' | 'pass' | 'vote_up' | 'vote_down' | 'track' | 'apply'
  | 'intro_requested' | 'intro_accepted' | 'intro_declined'
  | 'mock_helpful' | 'mock_unhelpful';

export interface SignalInput {
  userId: string;
  kind: SignalKind;
  /** job id, candidate id or mock question template id */
  subjectId: string;
  /** rank position shown to the person at the time, when known */
  position?: number;
  /** the match breakdown the person saw (skills, seniority, location, pay, semantic, goals), when known */
  features?: Record<string, number>;
  /** free text, max 500 characters (stored as given, never sent anywhere) */
  note?: string;
}

/** Small bounded adjustments learned from one person's own signals. All zero until enough signals exist. */
export interface LearnedAdjust {
  /**
   * Points for a job skill tag, keyed exactly as the tag appears in `job.skills`. Each value is within +/-MAX_SKILL_POINTS.
   * Do not sum these yourself: call learnedPoints(), which applies `weight` and the +/-MAX_TOTAL_POINTS cap.
   */
  skillBias: Record<string, number>;
  /** 0..1: how much to trust the learned part (0 = ignore) */
  weight: number;
}

export const SIGNAL_CAP = 5000;
export const MIN_SIGNALS = 15;
export const MAX_SKILL_POINTS = 2;
export const MAX_TOTAL_POINTS = 6;
const POINTS_PER_LOGIT = 2;
const MAX_TRAIN = 1000;
const TEST_SHARE = 0.3;
const MIN_TEST = 4;
const CACHE_MS = 5 * 60_000;
const NOTE_MAX = 500;

const POSITIVE: ReadonlySet<SignalKind> = new Set(['save', 'vote_up', 'track', 'apply', 'intro_accepted']);
const NEGATIVE: ReadonlySet<SignalKind> = new Set(['pass', 'vote_down', 'intro_declined']);
const ZERO: LearnedAdjust = Object.freeze({ skillBias: Object.freeze({}), weight: 0 }) as LearnedAdjust;

const cache = new WeakMap<Db, Map<string, { at: number; report: LearningReport }>>();
const forget = (db: Db, userId: string): void => void cache.get(db)?.delete(userId);

/** Record what a person did. Never throws (a broken log must not break a request), and records nothing when they turned learning off. */
export function logSignal(db: Db, s: SignalInput): void {
  try {
    if (!getUserSettings(db, s.userId).feed.learnedRanking) return;
    db.run(
      'INSERT INTO signals (id, user_id, kind, subject_id, position, features, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      uid('sig_'), s.userId, s.kind, s.subjectId, s.position ?? null, JSON.stringify(s.features ?? {}), (s.note ?? '').slice(0, NOTE_MAX), nowIso(),
    );
    trimSignals(db, s.userId);
    forget(db, s.userId);
  } catch {
    /* intentionally silent */
  }
}

/** Take back what a person said about one subject (an undone or changed vote), so it stops teaching the ranking. */
export function forgetSignals(db: Db, userId: string, subjectId: string, kinds: SignalKind[]): void {
  try {
    db.run(`DELETE FROM signals WHERE user_id = ? AND subject_id = ? AND kind IN (${kinds.map(() => '?').join(', ')})`, userId, subjectId, ...kinds);
    forget(db, userId);
  } catch {
    /* intentionally silent, like logSignal */
  }
}

/** Keep only the newest `cap` rows for a person. Returns how many were removed. */
export function trimSignals(db: Db, userId: string, cap = SIGNAL_CAP): number {
  const n = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM signals WHERE user_id = ?', userId)?.n ?? 0;
  if (n <= cap) return 0;
  db.run('DELETE FROM signals WHERE rowid IN (SELECT rowid FROM signals WHERE user_id = ? ORDER BY rowid ASC LIMIT ?)', userId, n - cap);
  return n - cap;
}

/** "Wipe what Humpty learned about me". Returns the number of rows deleted. */
export function wipeSignals(db: Db, userId: string): number {
  const n = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM signals WHERE user_id = ?', userId)?.n ?? 0;
  db.run('DELETE FROM signals WHERE user_id = ?', userId);
  forget(db, userId);
  return n;
}

/** The person's own signals for the JSON export. */
export function exportSignals(db: Db, userId: string): Array<{ kind: string; subjectId: string; position: number | null; features: Record<string, number>; note: string; createdAt: string }> {
  return db.all<{ kind: string; subject_id: string; position: number | null; features: string; note: string; created_at: string }>(
    'SELECT kind, subject_id, position, features, note, created_at FROM signals WHERE user_id = ? ORDER BY rowid', userId,
  ).map((r) => ({ kind: r.kind, subjectId: r.subject_id, position: r.position, features: safeJson(r.features), note: r.note, createdAt: r.created_at }));
}

function safeJson(s: string): Record<string, number> {
  try { return JSON.parse(s) as Record<string, number>; } catch { return {}; }
}

/** About one result in ten, chosen deterministically from (person, seed, position) so a page renders the same on reload. */
export function shouldExplore(userId: string, rankIndex: number, seed: string | number): boolean {
  return hash32(`${userId}|${seed}|${rankIndex}`) % 10 === 0;
}

/** Points a job gets from the learned part: weight * sum of its skills' biases, capped at +/-MAX_TOTAL_POINTS. */
export function learnedPoints(adj: LearnedAdjust, jobSkills: string[]): number {
  if (adj.weight <= 0) return 0;
  const sum = jobSkills.reduce((a, s) => a + (adj.skillBias[s] ?? 0), 0);
  const pts = Math.max(-MAX_TOTAL_POINTS, Math.min(MAX_TOTAL_POINTS, adj.weight * sum));
  return Math.round(pts * 100) / 100;
}

// ---------------------------------------------------------------- the model

interface Example { skills: string[]; y: 0 | 1 }

const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));

/** L2-regularised logistic regression on "job has skill X" features, plain gradient descent (the data is tiny). */
function fitModel(ex: Example[], lambda = 1.5, epochs = 300, lr = 0.3): { b: number; w: Map<string, number> } {
  const w = new Map<string, number>();
  let b = 0;
  const n = ex.length || 1;
  for (let e = 0; e < epochs; e++) {
    const gw = new Map<string, number>();
    let gb = 0;
    for (const x of ex) {
      const err = sigmoid(b + x.skills.reduce((a, s) => a + (w.get(s) ?? 0), 0)) - x.y;
      gb += err;
      for (const s of x.skills) gw.set(s, (gw.get(s) ?? 0) + err);
    }
    b -= (lr * gb) / n;
    for (const [s, g] of gw) w.set(s, (w.get(s) ?? 0) - lr * (g / n + (lambda / n) * (w.get(s) ?? 0)));
    // weights that are never touched by an example stay at 0; touched ones also decay through the penalty term above
  }
  return { b, w };
}

function logLoss(ex: Example[], p: (x: Example) => number): number {
  const eps = 1e-9;
  return ex.reduce((a, x) => { const q = Math.min(1 - eps, Math.max(eps, p(x))); return a - (x.y ? Math.log(q) : Math.log(1 - q)); }, 0) / (ex.length || 1);
}

/** Time split gate: does a model trained on the older signals beat "no skill information" on the newer ones? */
export function passesGate(ex: Example[]): boolean {
  const nTest = Math.max(MIN_TEST, Math.round(ex.length * TEST_SHARE));
  const train = ex.slice(0, ex.length - nTest);
  const test = ex.slice(ex.length - nTest);
  if (train.length < 8 || test.length < MIN_TEST) return false;
  const m = fitModel(train);
  const prior = (train.filter((x) => x.y).length + 1) / (train.length + 2);
  const lm = logLoss(test, (x) => sigmoid(m.b + x.skills.reduce((a, s) => a + (m.w.get(s) ?? 0), 0)));
  const lb = logLoss(test, () => prior);
  return lm < lb - 1e-6;
}

export interface LearningReport {
  adjust: LearnedAdjust;
  /** true when the biases are being applied */
  active: boolean;
  /** one plain sentence saying why it is or is not active */
  reason: string;
  signalCount: number;
  /** signals that point at a job still on record and carry a like/dislike meaning */
  usableSignals: number;
  minSignals: number;
  topPositive: Array<{ skill: string; points: number }>;
  topNegative: Array<{ skill: string; points: number }>;
}

function examples(db: Db, userId: string): { ex: Example[]; total: number } {
  const total = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM signals WHERE user_id = ?', userId)?.n ?? 0;
  const rows = db.all<{ kind: SignalKind; subject_id: string }>('SELECT kind, subject_id FROM signals WHERE user_id = ? ORDER BY rowid DESC LIMIT ?', userId, MAX_TRAIN).reverse();
  const skills = new Map<string, string[] | null>();
  const skillsOf = (id: string): string[] | null => {
    if (!skills.has(id)) {
      const r = db.get<{ data: string }>('SELECT data FROM jobs WHERE id = ?', id);
      let v: string[] | null = null;
      try { if (r) v = [...new Set((JSON.parse(r.data) as { skills?: string[] }).skills ?? [])]; } catch { /* unreadable job row: skip */ }
      skills.set(id, v);
    }
    return skills.get(id) ?? null;
  };
  const ex: Example[] = [];
  for (const r of rows) {
    const y = POSITIVE.has(r.kind) ? 1 : NEGATIVE.has(r.kind) ? 0 : null;
    const sk = y === null ? null : skillsOf(r.subject_id);
    if (y !== null && sk?.length) ex.push({ skills: sk, y });
  }
  return { ex, total };
}

function compute(db: Db, userId: string): LearningReport {
  const { ex, total } = examples(db, userId);
  const base = { signalCount: total, usableSignals: ex.length, minSignals: MIN_SIGNALS, topPositive: [], topNegative: [] };
  const off = (reason: string): LearningReport => ({ ...base, adjust: ZERO, active: false, reason });
  if (!getUserSettings(db, userId).feed.learnedRanking) return off('Learning is switched off in your settings.');
  if (ex.length < MIN_SIGNALS) return off(`Humpty needs at least ${MIN_SIGNALS} saves, passes or votes on jobs before it adjusts anything (${ex.length} so far).`);
  const yes = ex.filter((x) => x.y).length;
  if (yes < 3 || ex.length - yes < 3) return off('Humpty needs a mix of yes and no answers (at least 3 of each) before it can tell what you prefer.');
  if (!passesGate(ex)) return off('Your choices so far do not follow a pattern that predicts your newer choices better than chance, so nothing is adjusted.');
  const { w } = fitModel(ex);
  const skillBias: Record<string, number> = {};
  for (const [s, v] of w) {
    const pts = Math.round(Math.max(-MAX_SKILL_POINTS, Math.min(MAX_SKILL_POINTS, v * POINTS_PER_LOGIT)) * 100) / 100;
    if (Math.abs(pts) >= 0.05) skillBias[s] = pts;
  }
  const weight = Math.min(1, ex.length / (ex.length + MIN_SIGNALS));
  const ranked = Object.entries(skillBias).map(([skill, points]) => ({ skill, points }));
  return {
    ...base, adjust: { skillBias, weight }, active: true, reason: 'Learning from your saves, passes and votes (small adjustments, never more than 6 points).',
    topPositive: ranked.filter((r) => r.points > 0).sort((a, b) => b.points - a.points).slice(0, 5),
    topNegative: ranked.filter((r) => r.points < 0).sort((a, b) => a.points - b.points).slice(0, 5),
  };
}

/** Cached for a few minutes per person; a new signal or a wipe clears the cache. */
export function learningReport(db: Db, userId: string, now = Date.now()): LearningReport {
  let per = cache.get(db);
  if (!per) { per = new Map(); cache.set(db, per); }
  const hit = per.get(userId);
  // the on/off switch is read every time so turning learning off takes effect at once, not after the cache expires
  if (hit && now - hit.at < CACHE_MS && getUserSettings(db, userId).feed.learnedRanking) return hit.report;
  const report = compute(db, userId);
  per.set(userId, { at: now, report });
  return report;
}

export function learnedAdjust(db: Db, userId: string, now = Date.now()): LearnedAdjust {
  try {
    return learningReport(db, userId, now).adjust;
  } catch {
    return ZERO;
  }
}
