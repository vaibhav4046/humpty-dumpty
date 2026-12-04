// Product promises, expressed as properties over the real matching functions on in-memory data (research F.3).
// They run on every change. If one fails after a matching.ts edit, the edit broke a promise: fix the code, not the test.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { CandidateProfile, HiringBrief, Job } from '../../../shared/types.ts';
import { emptyBrief } from '../brain/brief.ts';
import { openDb } from '../db.ts';
import { MAX_SKILL_POINTS, MAX_TOTAL_POINTS, MIN_SIGNALS, learnedAdjust, learnedPoints, logSignal } from '../learn.ts';
import type { SignalKind } from '../learn.ts';
import { matchCandidates, matchJobs } from '../matching.ts';
import type { CandidateRecord } from '../matching.ts';
import { evaluate, loadGolden, ndcgAt, precisionAt, toJob, toProfile } from './run.ts';

const golden = loadGolden();
const pool: Job[] = golden.jobs.map(toJob);
const profiles = golden.cases.map((c) => ({ id: c.id, profile: toProfile(c.profile) }));

const brief = (o: Partial<HiringBrief> = {}): HiringBrief => ({
  ...emptyBrief('Platform Engineer'), skills: ['Kubernetes', 'AWS', 'Terraform'], seniority: 'senior', location: 'London', remote: 'hybrid', salaryMin: 90000, salaryMax: 120000,
  criteria: [
    { id: 'c1', label: 'Kubernetes', weight: 5, must: true }, { id: 'c2', label: 'AWS', weight: 3, must: false }, { id: 'c3', label: 'Terraform', weight: 3, must: false },
  ], ...o,
});
const records = (names: string[]): CandidateRecord[] => profiles.slice(0, names.length).map((p, i) => ({ id: p.id, name: names[i], source: 'network' as const, profile: p.profile }));
const NAMES = ['Ada North', 'Bo Chen', 'Cy Okafor', 'Di Alvarez', 'Eli Park', 'Fay Novak', 'Gus Lind', 'Hana Ito'];

test('ranking does not change when candidate names are permuted (or hidden)', async () => {
  const a = await matchCandidates(brief(), records(NAMES), { min: 0 });
  const permuted = [...NAMES.slice(3), ...NAMES.slice(0, 3)];
  const b = await matchCandidates(brief(), records(permuted), { min: 0 });
  assert.deepEqual(b.map((m) => [m.candidateId, m.score, m.fit]), a.map((m) => [m.candidateId, m.score, m.fit]));
  assert.notDeepEqual(b.map((m) => m.name), a.map((m) => m.name), 'the names really did change');
  const blind = await matchCandidates(brief(), records(NAMES), { min: 0, blind: true });
  assert.deepEqual(blind.map((m) => m.candidateId), a.map((m) => m.candidateId), 'blind mode changes labels, never order');
  assert.ok(blind.every((m) => !NAMES.includes(m.name)));
});

test('visa need never changes score or rank (jobs and candidates)', async () => {
  for (const { profile } of profiles) {
    const without = await matchJobs({ ...profile, needsSponsorship: false }, pool, { min: 0, limit: 100 });
    const withNeed = await matchJobs({ ...profile, needsSponsorship: true }, pool, { min: 0, limit: 100 });
    assert.deepEqual(withNeed.map((m) => [m.job.id, m.score, m.fit]), without.map((m) => [m.job.id, m.score, m.fit]));
  }
  const cands = records(NAMES);
  const x = await matchCandidates(brief({ visa: false }), cands, { min: 0 });
  const y = await matchCandidates(brief({ visa: true }), cands, { min: 0 });
  assert.deepEqual(y.map((m) => [m.candidateId, m.score]), x.map((m) => [m.candidateId, m.score]));
  const needy = cands.map((c) => ({ ...c, profile: { ...c.profile, needsSponsorship: true } }));
  assert.deepEqual((await matchCandidates(brief(), needy, { min: 0 })).map((m) => [m.candidateId, m.score]), (await matchCandidates(brief(), cands, { min: 0 })).map((m) => [m.candidateId, m.score]));
});

test('a failed must-have lowers fit: capped at Partial and below the same person who has it', async () => {
  const base = profiles.find((p) => p.id === 'p07')?.profile as CandidateProfile; // platform engineer who lists Kubernetes
  const lacking: CandidateProfile = { ...base, skills: base.skills.filter((s) => s !== 'Kubernetes') };
  const [has, lacks] = await Promise.all([
    matchCandidates(brief(), [{ id: 'x', name: 'X', source: 'network', profile: base }], { min: 0 }),
    matchCandidates(brief(), [{ id: 'x', name: 'X', source: 'network', profile: lacking }], { min: 0 }),
  ]);
  assert.equal(lacks[0].fit, 'Partial');
  assert.ok(lacks[0].score <= 51, `capped, got ${lacks[0].score}`);
  assert.ok(lacks[0].score < has[0].score, `${lacks[0].score} should be below ${has[0].score}`);
  assert.notEqual(has[0].fit, 'Partial');
});

test('a dealbreaker pushes a job down', async () => {
  const mk = (id: string, description: string): Job => ({ ...pool[9], id, description });
  const jobs = [mk('oncall', 'Run the paved road. Includes a weekly on-call rota.'), mk('calm', 'Run the paved road. Calm working hours.')];
  const profile = profiles.find((p) => p.id === 'p07')?.profile as CandidateProfile;
  const before = await matchJobs({ ...profile, dealbreakers: [] }, jobs, { min: 0 });
  const after = await matchJobs({ ...profile, dealbreakers: ['no on-call rota'] }, jobs, { min: 0 });
  const score = (r: typeof before, id: string): number => (r.find((m) => m.job.id === id)?.score ?? -1);
  assert.ok(score(after, 'oncall') < score(before, 'oncall'), 'the job that trips the dealbreaker scores lower than it did');
  assert.equal(score(after, 'calm'), score(before, 'calm'), 'the other job is untouched');
  assert.equal(after[0].job.id, 'calm', 'and the tripping job ends up below it');
});

test('adding a skill the job asks for never lowers that job\'s score (every golden profile x every pool skill)', async () => {
  const vocabulary = [...new Set(pool.flatMap((j) => j.skills))];
  const violations: string[] = [];
  for (const { id, profile } of profiles) {
    const before = new Map((await matchJobs(profile, pool, { min: 0, limit: 100 })).map((m) => [m.job.id, m.score]));
    for (const skill of vocabulary) {
      if (profile.skills.includes(skill)) continue;
      const after = await matchJobs({ ...profile, skills: [...profile.skills, skill] }, pool, { min: 0, limit: 100 });
      for (const m of after) if (m.job.skills.includes(skill) && m.score < (before.get(m.job.id) ?? 0)) violations.push(`${id} + ${skill} -> ${m.job.id}: ${before.get(m.job.id)} -> ${m.score}`);
    }
  }
  assert.deepEqual(violations, []);
});

test('learned adjustments: zero below the signal threshold, inside the clamps above it', () => {
  const db = openDb(':memory:');
  const skills = [['TypeScript', 'React'], ['Java', 'Kafka'], ['Python', 'SQL'], ['Go', 'Kubernetes']];
  for (let i = 0; i < 40; i++) db.run('INSERT INTO jobs (id, source, data, created_at) VALUES (?, ?, ?, ?)', `j${i}`, 'seed', JSON.stringify({ id: `j${i}`, skills: skills[i % 4] }), '2026-12-01');
  for (let i = 0; i < MIN_SIGNALS - 1; i++) logSignal(db, { userId: 'u', kind: i % 2 ? 'pass' : 'save', subjectId: `j${i}` });
  assert.deepEqual(learnedAdjust(db, 'u'), { skillBias: {}, weight: 0 }, 'below the threshold');
  for (let i = MIN_SIGNALS - 1; i < 40; i++) logSignal(db, { userId: 'u', kind: (i % 4 < 2 ? 'save' : 'pass') as SignalKind, subjectId: `j${i}` });
  const adj = learnedAdjust(db, 'u');
  assert.ok(adj.weight >= 0 && adj.weight <= 1);
  for (const v of Object.values(adj.skillBias)) assert.ok(Math.abs(v) <= MAX_SKILL_POINTS);
  for (const subset of [skills[0], skills[1], skills.flat(), Object.keys(adj.skillBias)]) assert.ok(Math.abs(learnedPoints(adj, subset)) <= MAX_TOTAL_POINTS);
  assert.equal(Math.abs(learnedPoints({ skillBias: { a: 2, b: 2, c: 2, d: 2 }, weight: 1 }, ['a', 'b', 'c', 'd'])), MAX_TOTAL_POINTS);
});

test('eval harness: golden file is well formed and marked as placeholder; metrics behave on known inputs', async () => {
  assert.match(golden._status, /PLACEHOLDER/);
  assert.equal(golden.cases.length, 12);
  for (const c of golden.cases) {
    const n = Object.keys(c.labels).length;
    assert.ok(n >= 6 && n <= 8, `${c.id} has ${n} labelled jobs`);
    for (const [jobId, label] of Object.entries(c.labels)) { assert.ok(pool.some((j) => j.id === jobId), jobId); assert.ok([0, 1, 2, 3].includes(label)); }
  }
  assert.equal(ndcgAt([3, 2, 1, 0], 5), 1);
  assert.ok(ndcgAt([0, 1, 2, 3], 5) < 0.7);
  assert.equal(ndcgAt([0, 0, 0], 5), 0);
  assert.equal(precisionAt([3, 2, 0, 3], 3), 2 / 3);
  const r = await evaluate(golden);
  assert.ok(Number.isFinite(r.ndcg5) && r.ndcg5 >= 0 && r.ndcg5 <= 1 && Number.isFinite(r.p3) && r.p3 >= 0 && r.p3 <= 1);
  // Loose smoke floor, not a quality bar (labels are placeholders): it only fails if ranking is broken outright.
  assert.ok(r.ndcg5 > 0.6, `mean NDCG@5 ${r.ndcg5}`);
});
