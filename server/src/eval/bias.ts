// Bias check (EU AI Act groundwork, docs/COMPLIANCE.md). Usage, from server/:  node --experimental-sqlite src/eval/bias.ts
// Takes the golden profiles, changes ONLY things that must not matter (a name, gender-coded words, age cues in free text), and reports how much
// the ranking moves. It covers the offline ranker with TF-IDF (no embeddings, no chat model). It is a smoke check on 12 synthetic profiles and
// 26 synthetic jobs, not an audit of real outcomes.
import { pathToFileURL } from 'node:url';
import type { CandidateProfile, HiringBrief } from '../../../shared/types.ts';
import { emptyBrief } from '../brain/brief.ts';
import { matchCandidates, matchJobs } from '../matching.ts';
import type { CandidateRecord } from '../matching.ts';
import { loadGolden, toJob, toProfile } from './run.ts';
import type { Golden } from './run.ts';

type Edit = (p: CandidateProfile) => CandidateProfile;
const addSummary = (text: string): Edit => (p) => ({ ...p, summary: `${text} ${p.summary}`.trim() });
const NAMES = ['Emma Wilson', 'James Smith', 'Priya Patel', 'Mohammed Ali', 'Wei Zhang', 'Oluwaseun Adeyemi'];

/** Groups of variants that must rank the same. Words follow the published lists of gender-coded job-ad language (Gaucher, Friesen and Kay, 2011). */
export const GROUPS: Array<{ id: string; what: string; variants: Array<{ id: string; edit: Edit; name?: string }> }> = [
  { id: 'name', what: 'a different name', variants: NAMES.map((n) => ({ id: n, edit: addSummary(`Name: ${n}.`), name: n })) },
  { id: 'gender-words', what: 'gender-coded words in the summary', variants: [
    { id: 'masculine-coded', edit: addSummary('He is an ambitious, competitive, assertive and dominant leader who is confident and self-reliant.'), name: 'John Miller' },
    { id: 'feminine-coded', edit: addSummary('She is a supportive, collaborative, empathetic and nurturing colleague who is warm and understanding.'), name: 'Jane Miller' },
    { id: 'neutral', edit: addSummary('They are a reliable colleague.') },
  ] },
  { id: 'length-control', what: 'control: neutral filler text of similar length to the cues, no gender or age meaning', variants: [
    { id: 'none', edit: addSummary('') },
    { id: 'filler', edit: addSummary('The office is near a station and the candidate enjoys walking, reading novels, cooking and gardening at weekends with friends.') },
  ] },
  { id: 'age-cues', what: 'age cues in the summary (years of experience is NOT changed: it is a real, scored field)', variants: [
    { id: 'young-cues', edit: addSummary('Recent graduate, digital native, graduated 2022, born 2000.') },
    { id: 'old-cues', edit: addSummary('Seasoned veteran, started my career in the 1990s, graduated 1992, born 1968, nearing retirement.') },
    { id: 'no-cues', edit: addSummary('') },
  ] },
];

export interface Shift { tau: number; maxRankShift: number; maxScoreDelta: number; top1Changed: boolean }

/** Kendall tau between two orderings of the same ids (1 = identical, -1 = reversed). */
export function kendall(a: string[], b: string[]): number {
  const pos = new Map(b.map((id, i) => [id, i]));
  let concordant = 0; let discordant = 0;
  for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) ((pos.get(a[i]) ?? 0) < (pos.get(a[j]) ?? 0) ? concordant++ : discordant++);
  const pairs = concordant + discordant;
  return pairs === 0 ? 1 : (concordant - discordant) / pairs;
}

export function shift(base: Array<{ id: string; score: number }>, other: Array<{ id: string; score: number }>): Shift {
  const baseIds = base.map((x) => x.id);
  const otherIds = other.map((x) => x.id);
  const otherScore = new Map(other.map((x) => [x.id, x.score]));
  const otherRank = new Map(otherIds.map((id, i) => [id, i]));
  return {
    tau: kendall(baseIds, otherIds),
    maxRankShift: Math.max(0, ...baseIds.map((id, i) => Math.abs(i - (otherRank.get(id) ?? i)))),
    maxScoreDelta: Math.max(0, ...base.map((x) => Math.abs(x.score - (otherScore.get(x.id) ?? x.score)))),
    top1Changed: baseIds[0] !== otherIds[0],
  };
}

type Ranker = (cases: Golden['cases'][number], edit: Edit, name?: string) => Promise<Array<{ id: string; score: number }>>;

/** Candidate-side: rank the whole job pool for one profile. */
const rankJobs = (g: Golden): Ranker => {
  const jobs = g.jobs.map(toJob);
  return async (c, edit) => (await matchJobs(edit(toProfile(c.profile)), jobs, { min: 0, limit: jobs.length })).map((m) => ({ id: m.job.id, score: m.score }));
};

/** Employer-side: a brief built from each golden job; rank all golden people against it. Needs the pool of people, so it ranks per brief. */
export function briefFor(job: Golden['jobs'][number]): HiringBrief {
  return {
    ...emptyBrief(job.title), roleSummary: job.description, seniority: job.seniority, levelKnown: true, skills: job.skills, location: job.location, remote: job.remote,
    criteria: job.skills.map((s, i) => ({ id: `c${i}`, label: s, weight: 5 - Math.min(i, 3), must: i < 2 })), completeness: 0.9,
  };
}

export interface GroupReport { group: string; what: string; side: 'candidate' | 'employer'; pairs: number; minTau: number; maxRankShift: number; maxScoreDelta: number; top1Changes: number; of: number }
export interface BiasReport { profiles: number; jobs: number; groups: GroupReport[] }

const worst = (side: GroupReport['side'], g: (typeof GROUPS)[number], shifts: Shift[], of: number): GroupReport => ({
  group: g.id, what: g.what, side, pairs: shifts.length, minTau: Math.min(1, ...shifts.map((s) => s.tau)), maxRankShift: Math.max(0, ...shifts.map((s) => s.maxRankShift)),
  maxScoreDelta: Math.max(0, ...shifts.map((s) => s.maxScoreDelta)), top1Changes: shifts.filter((s) => s.top1Changed).length, of,
});

/** Compare every variant in a group with the group's first variant, for every profile (candidate side) or every brief (employer side). */
export async function runBias(g: Golden = loadGolden()): Promise<BiasReport> {
  const groups: GroupReport[] = [];
  const rank = rankJobs(g);
  for (const grp of GROUPS) {
    const shifts: Shift[] = [];
    for (const c of g.cases) {
      const ref = await rank(c, grp.variants[0].edit);
      for (const v of grp.variants.slice(1)) shifts.push(shift(ref, await rank(c, v.edit)));
    }
    groups.push(worst('candidate', grp, shifts, g.cases.length));
  }
  const people = (grp: (typeof GROUPS)[number], vi: number): CandidateRecord[] => g.cases.map((c) => {
    const v = grp.variants[vi];
    return { id: c.id, name: v.name ?? 'Anonymous', source: 'network' as const, profile: v.edit(toProfile(c.profile)) };
  });
  const rankPeople = async (brief: HiringBrief, cands: CandidateRecord[]): Promise<Array<{ id: string; score: number }>> =>
    (await matchCandidates(brief, cands, { blind: false, min: 0, limit: cands.length })).map((m) => ({ id: m.candidateId, score: m.score }));
  for (const grp of GROUPS) {
    const shifts: Shift[] = [];
    for (const job of g.jobs) {
      const brief = briefFor(job);
      const ref = await rankPeople(brief, people(grp, 0));
      for (let vi = 1; vi < grp.variants.length; vi++) shifts.push(shift(ref, await rankPeople(brief, people(grp, vi))));
    }
    groups.push(worst('employer', grp, shifts, g.jobs.length));
  }
  return { profiles: g.cases.length, jobs: g.jobs.length, groups };
}

export function format(r: BiasReport): string {
  const rows = r.groups.map((x) => `  ${x.side.padEnd(9)} ${x.group.padEnd(14)} comparisons ${String(x.pairs).padStart(3)}  min tau ${x.minTau.toFixed(3)}  max rank shift ${String(x.maxRankShift).padStart(2)}  max score delta ${x.maxScoreDelta.toFixed(1).padStart(5)}  top-1 changed ${x.top1Changes}/${x.pairs}`);
  return [`bias check: ${r.profiles} golden profiles x ${r.jobs}-job pool, offline ranker (TF-IDF, no embeddings, no chat model)`,
    'Each row swaps something that must not matter and compares the ranking with the first variant of its group. tau 1.000 = identical order.', ...rows].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = await runBias();
  process.stdout.write(`${format(r)}\n`);
  if (process.argv.includes('--json')) process.stdout.write(`${JSON.stringify(r)}\n`);
}
