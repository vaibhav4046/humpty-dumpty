// Consent card data, revoke-after-yes, the pipeline board and learning-signal helpers for the hiring side.
import type { CandidateMatch, Criterion, FitLabel, HiringBrief, Job, PipelineContact, PipelineEntry, PipelineStage, User } from '../../shared/types.ts';
import type { Db } from './db.ts';
import { embed, embedCached } from './embed.ts';
import { salaryView } from './feed.ts';
import { matchCandidates, matchJobs } from './matching.ts';
import * as repo from './repo.ts';
import { allowedMoves, verifiedCompany } from './pipeline.ts';
import { consentedIds, fireWebhooks, searchForRole } from './services.ts';
import { extractSkills } from './skills.ts';
import { tokenize } from './text.ts';

type RoleRecord = NonNullable<ReturnType<typeof repo.getRole>>;

// ---------------- revoke after yes ----------------

export const REVOKE_NOTE = 'Contact details you already shared cannot be taken back: the employer still has the email they received. Withdrawing tells them you are out, stops the pipeline entry and means they should not contact you again.';

/** The candidate takes back an accepted introduction. Callers must have checked the intro is theirs and 'accepted'. */
export async function revokeIntro(db: Db, intro: repo.IntroRow): Promise<void> {
  const role = repo.getRole(db, intro.roleId);
  const cand = repo.getCandidateRecord(db, intro.candidateId);
  if (!role || !cand) return;
  repo.setIntroStatus(db, intro.id, 'withdrawn');
  repo.setStage(db, role.id, cand.id, 'withdrawn', 'candidate withdrew after saying yes');
  const owner = db.get<{ id: string; email: string; name: string }>('SELECT id, email, name FROM users WHERE id = ?', role.ownerId);
  if (!owner) return;
  repo.sendMail(db, owner.id, owner.email, `${cand.name} withdrew from ${role.title}`,
    `Dumpty here. ${cand.name} has withdrawn from the ${role.title} introduction.\n\nPlease do not contact them about this role again. Details from the earlier introduction email cannot be recalled, so if you are not in a process with them please delete them.`, 'decline');
  void fireWebhooks(db, owner.id, 'intro.withdrawn', { roleId: role.id, candidateId: cand.id });
}

// ---------------- consent card ----------------

export const WILL_SHARE = ['name', 'email', 'skills summary'];
export const WILL_NOT_SHARE = ['salary expectations', 'dealbreakers', 'goals', 'other roles you track or apply to', 'CV text'];

const money = (n: number, cur: string): string => `${cur} ${Math.round(n).toLocaleString('en-GB')}`;

export interface PayCard { min: number | null; max: number | null; currency: string; label: 'stated' | 'estimated' | 'not stated'; text: string }

function payCard(job: Job, corpus: Job[]): PayCard {
  const stated = job.salaryMin != null || job.salaryMax != null;
  const v = stated ? { min: job.salaryMin, max: job.salaryMax, currency: job.currency, estimated: false } : salaryView(job, corpus);
  if (!v) return { min: null, max: null, currency: job.currency, label: 'not stated', text: 'Pay not stated' };
  const range = v.min != null && v.max != null ? `${money(v.min, v.currency)} to ${money(v.max, v.currency)}` : money((v.min ?? v.max) as number, v.currency);
  return { min: v.min, max: v.max, currency: v.currency, label: v.estimated ? 'estimated' : 'stated', text: `${range} (${v.estimated ? 'estimate from similar postings' : 'stated by the employer'})` };
}

/** A role as a candidate-side job, used to score the role against a person and to show its pay. */
export function roleAsJob(role: RoleRecord): Job {
  const b: HiringBrief = role.brief;
  return {
    id: `intro_${role.id}`, company: role.company, title: role.title, description: [b.roleSummary, b.pitch].filter(Boolean).join('\n\n') || role.title,
    skills: b.skills.slice(0, 10), seniority: b.seniority, location: b.location, remote: b.remote, salaryMin: b.salaryMin, salaryMax: b.salaryMax,
    currency: b.currency, source: 'company', url: '', postedAt: role.createdAt,
  };
}

export interface IntroCard {
  roleTitle: string; company: string; pay: PayCard; location: string; workMode: string;
  fit: { label: FitLabel; score: number; reasons: string[]; gaps: string[]; note: string };
  pitch: string; willShare: string[]; willNotShare: string[]; alreadyShared: boolean; canRevoke: boolean; revokeNote: string;
  /** the employer proved they control this company's domain; null = not verified (only demo or older roles) */
  verifiedCompany: { name: string; domain: string; domainMatch: boolean } | null;
  /** where this role's process is with the candidate right now (screen, interview, offer, hired, archived ...); null before any */
  stage: PipelineStage | null;
}

const verified = (db: Db, role: RoleRecord): IntroCard['verifiedCompany'] => {
  const c = verifiedCompany(db, role);
  return c ? { name: c.name || role.company, domain: c.domain, domainMatch: !!c.domain_match } : null;
};

/** Everything a candidate needs to say yes or no with open eyes. Fit is scored for this person against the role. */
export async function introCards(db: Db, user: User, intros: repo.IntroRow[]): Promise<Map<string, IntroCard>> {
  const out = new Map<string, IntroCard>();
  const roles = intros.flatMap((i) => { const r = repo.getRole(db, i.roleId); return r ? [{ intro: i, role: r, job: roleAsJob(r) }] : []; });
  if (!roles.length) return out;
  const { profile } = repo.getOrCreateCandidate(db, user);
  const corpus = repo.allJobs(db);
  const scored = await matchJobs(profile, [...roles.map((r) => r.job), ...corpus], { embed: (t) => embed(db, t), embedDoc: (t) => embedCached(db, t), min: 0, limit: corpus.length + roles.length });
  const byId = new Map(scored.map((m) => [m.job.id, m]));
  for (const { intro, role, job } of roles) {
    const m = byId.get(job.id);
    // withdrawn covers both the candidate taking back a yes and the employer passing before any answer: only the first shared details
    const shared = intro.status === 'accepted' || (intro.status === 'withdrawn' && repo.pipelineEvents(db, role.id).some((e) => e.candidateId === intro.candidateId && e.to === 'intro_made'));
    out.set(intro.id, {
      roleTitle: role.title, company: role.company, pay: payCard(job, corpus), location: role.brief.location || 'Not stated', workMode: role.brief.remote,
      fit: { label: m?.fit ?? 'Partial', score: m?.score ?? 0, reasons: m?.reasons ?? [], gaps: m?.gaps ?? [], note: 'Your fit for this role' },
      pitch: intro.pitch, willShare: WILL_SHARE, willNotShare: WILL_NOT_SHARE,
      alreadyShared: shared, canRevoke: intro.status === 'accepted', revokeNote: REVOKE_NOTE,
      verifiedCompany: verified(db, role),
      stage: repo.pipelineFor(db, role.id).find((e) => e.candidateId === intro.candidateId)?.stage ?? null,
    });
  }
  return out;
}

export const pendingIntros = (db: Db, userId: string): repo.IntroRow[] => repo.introsForCandidate(db, userId).filter((i) => i.status === 'requested');

// ---------------- pipeline board ----------------

export const BOARD_STAGES: PipelineStage[] = ['saved', 'intro_requested', 'intro_made', 'screen', 'interview', 'offer', 'hired', 'archived', 'withdrawn'];

/** moves = the stages the employer may pick for this entry now (its own included), from the transition table in pipeline.ts */
export type PipelineItem = PipelineEntry & { candidate: CandidateMatch; contact: PipelineContact | null; moves: PipelineStage[] };

function contactFor(db: Db, role: RoleRecord, candidateId: string): PipelineContact | null {
  if (repo.getIntro(db, role.id, candidateId)?.status !== 'accepted') return null;
  const cand = repo.getCandidateRecord(db, candidateId);
  if (!cand) return null;
  const simulated = !cand.email;
  return { name: cand.name, email: cand.email ?? `${cand.name.toLowerCase().replace(/\s+/g, '.')}@demo.invalid`, simulated, schedulingUrl: role.schedulingUrl || null };
}

/** Pipeline entries with their candidate cards. Names stay hidden in blind mode until the candidate said yes. */
export async function pipelineItems(db: Db, role: RoleRecord): Promise<PipelineItem[]> {
  const entries = repo.pipelineFor(db, role.id);
  // Candidates who applied directly may not have opted into the network, so look them up by id.
  const recs = repo.candidatesByIds(db, entries.map((e) => e.candidateId));
  const cards = await matchCandidates(role.brief, recs, { embed: (t) => embed(db, t), embedDoc: (t) => embedCached(db, t), blind: role.blind, reveal: consentedIds(db, role.id), min: 0, limit: 200 });
  const byId = new Map(cards.map((x) => [x.candidateId, x]));
  return entries.flatMap((e) => { const card = byId.get(e.candidateId); return card ? [{ ...e, candidate: { ...card, stage: e.stage }, contact: contactFor(db, role, e.candidateId), moves: allowedMoves(e.stage, repo.getIntro(db, role.id, e.candidateId)?.status ?? null) }] : []; });
}

export function groupBoard(items: PipelineItem[]): { stages: Record<PipelineStage, PipelineItem[]>; counts: Record<PipelineStage, number>; total: number } {
  const stages = Object.fromEntries(BOARD_STAGES.map((s) => [s, [] as PipelineItem[]])) as Record<PipelineStage, PipelineItem[]>;
  for (const i of items) stages[i.stage].push(i);
  const counts = Object.fromEntries(BOARD_STAGES.map((s) => [s, stages[s].length])) as Record<PipelineStage, number>;
  return { stages, counts, total: items.length };
}

// ---------------- signals from the hiring side ----------------

/** Rank position (among people still new) and the numbers the employer saw for one candidate, for the learning log. */
export async function seenCandidate(db: Db, roleId: string, candidateId: string): Promise<{ position: number; features: Record<string, number> } | undefined> {
  try {
    const fresh = (await searchForRole(db, roleId)).filter((c) => c.stage === 'new');
    const i = fresh.findIndex((c) => c.candidateId === candidateId);
    if (i < 0) return undefined;
    const c = fresh[i];
    const avg = c.criteria.length ? c.criteria.reduce((a, s) => a + s.score, 0) / c.criteria.length : 0;
    const [met, total] = (c.mustHavesMet ?? '0 of 0').split(' of ').map(Number);
    return { position: i + 1, features: { score: c.score, avgCriterion: Math.round(avg * 100) / 100, mustMet: total ? met / total : 1 } };
  } catch {
    return undefined;
  }
}

/** The employer's note, only when it names a skill or a place from the role (that is what the learner can use). */
export function relevantNote(note: string | undefined, brief: HiringBrief): string | undefined {
  const n = (note ?? '').trim();
  if (!n) return undefined;
  const roleSkills = new Set([...brief.skills, ...brief.criteria.flatMap((c: Criterion) => extractSkills(c.label))].map((s) => s.toLowerCase()));
  if (extractSkills(n).some((s) => roleSkills.has(s.toLowerCase()))) return n;
  const place = new Set(tokenize(`${brief.location} ${(brief.locations ?? []).join(' ')}`));
  return tokenize(n).some((t) => place.has(t)) ? n : undefined;
}
