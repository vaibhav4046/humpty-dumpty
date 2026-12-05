// The hiring pipeline after the shortlist: which moves an employer may make, the candidate always hearing the outcome,
// the funnel computed from pipeline_events, and the verified-company gate for introductions.
import type { PipelineStage, User } from '../../shared/types.ts';
import type { CompanyRow } from './claims.ts';
import type { Db } from './db.ts';
import * as repo from './repo.ts';
import { fireWebhooks } from './services.ts';

type RoleRecord = NonNullable<ReturnType<typeof repo.getRole>>;
type IntroStatus = repo.IntroRow['status'];

/** Stages only the consent flow sets (request, the candidate's yes, the candidate's withdrawal). */
export const CONSENT_STAGES: PipelineStage[] = ['intro_requested', 'intro_made', 'withdrawn'];
/** Stages an employer may move someone to by hand. */
export const EMPLOYER_STAGES: PipelineStage[] = ['saved', 'screen', 'interview', 'offer', 'hired', 'archived'];
/** In-process stages: only for someone who said yes to the introduction. */
const PROCESS: PipelineStage[] = ['screen', 'interview', 'offer'];

/**
 * Why an employer may NOT move a candidate from `from` (null = not in the pipeline yet) to `to`, or null when the move is allowed.
 * `intro` is the status of the introduction for this role and candidate, if any. Staying on the same stage (a note edit) is always allowed.
 */
export function moveError(from: PipelineStage | null, to: PipelineStage, intro: IntroStatus | null): string | null {
  if (from === to) return null;
  if (CONSENT_STAGES.includes(to)) return 'intro stages change only through the consent flow';
  if (from === 'withdrawn' && to !== 'archived') return 'this candidate withdrew; you can only archive them';
  if (to === 'archived') return null;
  if (to === 'saved') return from === null || from === 'archived' ? (intro === 'accepted' ? 'this candidate already said yes; move them to screen or interview instead' : null) : from === 'hired' ? 'a hired candidate cannot move back to saved; archive them instead' : 'only new or archived candidates can be saved';
  if (intro !== 'accepted') return 'nothing past an intro request without the candidate saying yes to the introduction';
  if (to === 'hired') return from && ['intro_made', ...PROCESS].includes(from) ? null : 'hire someone from intro made, screen, interview or offer';
  return from && ['intro_made', 'archived', ...PROCESS].includes(from) ? null : 'move them to intro made first';
}

/** The stages an employer can pick for one entry right now (its own stage included), for the board's menu. */
export const allowedMoves = (from: PipelineStage | null, intro: IntroStatus | null): PipelineStage[] =>
  [...new Set([...(from ? [from] : []), ...EMPLOYER_STAGES.filter((s) => moveError(from, s, intro) === null)])];

export class MoveError extends Error {
  readonly status: 404 | 409;
  constructor(status: 404 | 409, message: string) { super(message); this.status = status; }
}

const firstName = (n: string): string => n.trim().split(/\s+/)[0] || 'there';
const NOTE_MAX = 300;

/**
 * The candidate always learns the outcome: archived (after they heard about the role) or hired. In-app (a Humpty message) and by email.
 * Only `candidateNote` is passed on: the employer's pipeline note is private to them. Demo candidates have no inbox, so nothing is sent.
 */
export function notifyOutcome(db: Db, role: RoleRecord, candidateId: string, outcome: 'archived' | 'hired', candidateNote = ''): boolean {
  const cand = repo.getCandidateRecord(db, candidateId);
  if (!cand?.userId) return false;
  const note = candidateNote.trim().slice(0, NOTE_MAX);
  const said = note ? `\n\nA note from them: "${note}"` : '';
  const [subject, body] = outcome === 'hired'
    ? [`Congratulations: ${role.company} marked you as hired for ${role.title}`, `Humpty here. ${role.company} has marked you as hired for the ${role.title} role. Congratulations, ${firstName(cand.name)}!${said}`]
    : [`An update on ${role.title} at ${role.company}`, `Humpty here. ${role.company} has decided not to go further with you for the ${role.title} role. That is about this role, not about you, and I will keep looking for better fits.${said}`];
  repo.addMessage(db, cand.userId, 'humpty', 'discover', 'agent', body);
  if (cand.email) repo.sendMail(db, cand.userId, cand.email, subject, body, outcome === 'hired' ? 'system' : 'decline');
  return true;
}

/**
 * Every hand-made employer move goes through here (board menu, save/pass buttons): the transition table, the event log,
 * the outcome message to the candidate and the hired webhook. Throws MoveError when the move is not allowed.
 */
export function employerMove(db: Db, owner: User, role: RoleRecord, candidateId: string, to: PipelineStage, note?: string, candidateNote?: string): { stage: PipelineStage; from: PipelineStage | null; notified: boolean } {
  const cur = repo.pipelineFor(db, role.id).find((e) => e.candidateId === candidateId);
  const from = cur?.stage ?? null;
  const intro = repo.getIntro(db, role.id, candidateId);
  const why = moveError(from, to, intro?.status ?? null);
  if (why) throw new MoveError(409, why);
  repo.setStage(db, role.id, candidateId, to, note, owner.id);
  // passing on someone whose intro is still waiting withdraws the request, so a later yes cannot share their details
  if (to === 'archived' && intro?.status === 'requested') repo.setIntroStatus(db, intro.id, 'withdrawn');
  let notified = false;
  if (from !== to) {
    // the candidate knew about this role once an introduction reached them; a quiet pass on someone never contacted stays quiet
    const knows = intro && (intro.status === 'requested' || intro.status === 'accepted');
    if (to === 'hired' || (to === 'archived' && knows)) notified = notifyOutcome(db, role, candidateId, to === 'hired' ? 'hired' : 'archived', candidateNote);
    if (to === 'hired') void fireWebhooks(db, owner.id, 'candidate.hired', { roleId: role.id, candidateId });
  }
  return { stage: to, from, notified };
}

// ---------------- funnel ----------------

/** The forward path a hire takes. Archived / withdrawn are exits, counted separately. */
export const FUNNEL: PipelineStage[] = ['saved', 'intro_requested', 'intro_made', 'screen', 'interview', 'offer', 'hired'];
const DAY_MS = 86_400_000;

export interface Funnel {
  /** how many people ever reached each stage (reaching interview counts as having passed screen) */
  reached: Record<string, number>;
  /** where people are right now */
  current: Record<string, number>;
  /** reached[stage] / reached[previous stage], as a whole percent; null when the previous stage is empty */
  conversion: Array<{ from: PipelineStage; to: PipelineStage; pct: number | null }>;
  /** median days from the intro being made (the candidate's yes) to hired; null until someone is hired */
  medianDaysIntroToHire: number | null;
  hires: number;
  total: number;
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round((s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) * 10) / 10;
};

/** Pure: the funnel from the event log plus current entries (an entry with no events, from before the log existed, counts its current stage). */
export function computeFunnel(events: repo.PipelineEvent[], entries: Array<{ candidateId: string; stage: PipelineStage }>): Funnel {
  const best = new Map<string, number>();
  const introAt = new Map<string, number>();
  const hiredAt = new Map<string, number>();
  const bump = (cid: string, s: PipelineStage): void => {
    // an intro request implies the person was on the list; any later stage implies the ones before it
    const i = s === 'archived' || s === 'withdrawn' ? -1 : FUNNEL.indexOf(s);
    if (i >= 0) best.set(cid, Math.max(best.get(cid) ?? -1, i));
  };
  for (const e of events) {
    bump(e.candidateId, e.to);
    const t = Date.parse(e.at);
    if (e.to === 'intro_made' && !introAt.has(e.candidateId)) introAt.set(e.candidateId, t);
    if (e.to === 'hired') hiredAt.set(e.candidateId, t);
  }
  const seen = new Set(events.map((e) => e.candidateId));
  for (const e of entries) if (!seen.has(e.candidateId)) bump(e.candidateId, e.stage);
  const reached = Object.fromEntries(FUNNEL.map((s, i) => [s, [...best.values()].filter((b) => b >= i).length]));
  // "saved" is optional (an intro can be requested straight from the shortlist): everyone further along counts as having been listed
  const current: Record<string, number> = {};
  for (const e of entries) current[e.stage] = (current[e.stage] ?? 0) + 1;
  const conversion = FUNNEL.slice(1).map((to, i) => {
    const prev = reached[FUNNEL[i]];
    return { from: FUNNEL[i], to, pct: prev ? Math.round((reached[to] / prev) * 100) : null };
  });
  const days = [...hiredAt].flatMap(([cid, t]) => { const a = introAt.get(cid); return a !== undefined && t >= a ? [(t - a) / DAY_MS] : []; });
  return { reached, current, conversion, medianDaysIntroToHire: median(days), hires: hiredAt.size || (current.hired ?? 0), total: entries.length };
}

export const roleFunnel = (db: Db, roleId: string): Funnel =>
  computeFunnel(repo.pipelineEvents(db, roleId), repo.pipelineFor(db, roleId));

// ---------------- verified company ----------------

/** The company a role hires for, only when the role's owner holds the verified claim on it. */
export function verifiedCompany(db: Db, role: Pick<RoleRecord, 'companyId' | 'ownerId'>): CompanyRow | null {
  if (!role.companyId) return null;
  const c = db.get<CompanyRow>('SELECT * FROM companies WHERE id = ?', role.companyId);
  return c && c.claimed_by === role.ownerId ? c : null;
}

/** A company this user has claimed, by id, or by name when no id is given (case-insensitive). */
export function claimedCompany(db: Db, userId: string, by: { companyId?: string | null; name?: string }): CompanyRow | null {
  if (by.companyId) return db.get<CompanyRow>('SELECT * FROM companies WHERE id = ? AND claimed_by = ?', by.companyId, userId) ?? null;
  const name = (by.name ?? '').trim();
  return name ? db.get<CompanyRow>('SELECT * FROM companies WHERE claimed_by = ? AND name = ? COLLATE NOCASE ORDER BY claimed_at LIMIT 1', userId, name) ?? null : null;
}

export const VERIFY_FIRST = 'verify your company before introducing real candidates: claim its domain under Bring your roles, then create the role for that company (demo candidates work without it)';
