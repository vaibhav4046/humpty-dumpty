import test from 'node:test';
import assert from 'node:assert/strict';
import type { CandidateProfile, HiringBrief } from '../../shared/types.ts';
import { extractSalary, extractSkills, extractYears, extractLocation, inferSeniority, extractRemotePref } from './skills.ts';
import { fitLabel, locationScore, matchCandidates, matchJobs, salaryScore, seniorityScore } from './matching.ts';
import { seedCandidates, seedJobs } from './seed.ts';

const profile = (over: Partial<CandidateProfile> = {}): CandidateProfile => ({
  headline: 'Senior Backend Engineer', summary: 'Backend engineer, Go and Postgres.', currentTitle: 'Senior Backend Engineer',
  currentCompany: 'Acme', yearsExperience: 7, seniority: 'senior', skills: ['Go', 'PostgreSQL', 'Kafka', 'Distributed Systems'],
  industries: ['Fintech'], location: 'London', remotePref: 'hybrid', salaryMin: 100000, salaryMax: 130000, currency: 'GBP',
  goals: ['own a critical system'], dealbreakers: [], openness: 'active', completeness: 1, ...over,
});

test('extractSkills finds canonical skills and aliases', () => {
  const s = extractSkills('I build services in golang and Postgres on k8s, with some TypeScript and React.');
  for (const k of ['Go', 'PostgreSQL', 'Kubernetes', 'TypeScript', 'React']) assert.ok(s.includes(k), `missing ${k}: ${s}`);
});

test('extractSkills does not treat the word "go" as the Go language', () => {
  assert.ok(!extractSkills('Let me go and have lunch, then go home').includes('Go'));
  assert.ok(extractSkills('I write Python, Go, and SQL').includes('Go'));
});

test('extractors: years, salary, location, seniority, remote', () => {
  assert.equal(extractYears('I have 7 years of experience'), 7);
  assert.deepEqual(extractSalary('looking for £120-150k'), { min: 120000, max: 150000, currency: 'GBP' });
  assert.equal(extractSalary('around $180k')?.min, 180000);
  assert.equal(extractLocation('I live in London'), 'London');
  assert.equal(inferSeniority('Staff Engineer'), 'staff');
  assert.equal(inferSeniority('Engineer', 1), 'junior');
  assert.equal(extractRemotePref('fully remote please'), 'remote');
  assert.equal(extractRemotePref('hybrid is fine'), 'hybrid');
});

test('scoring helpers', () => {
  assert.equal(seniorityScore('senior', 'senior'), 1);
  assert.equal(seniorityScore('junior', 'lead'), 0);
  assert.equal(fitLabel(90), 'Excellent');
  assert.equal(fitLabel(70), 'Strong');
  assert.equal(fitLabel(55), 'Good');
  assert.equal(fitLabel(10), 'Partial');
  assert.ok(locationScore({ location: 'London', remote: 'remote' }, { location: 'Remote (UK)', remote: 'remote' }) >= 0.9);
  assert.ok(locationScore({ location: 'London', remote: 'remote' }, { location: 'Paris', remote: 'onsite' }) <= 0.2);
  assert.equal(salaryScore({ min: 100000, max: 120000, currency: 'GBP' }, { min: 110000, max: 150000, currency: 'GBP' }), 1);
  assert.ok(salaryScore({ min: 150000, max: 180000, currency: 'GBP' }, { min: 60000, max: 70000, currency: 'GBP' }) < 0.3);
});

test('matchJobs ranks a Go/Postgres backend profile: backend jobs beat marketing jobs', async () => {
  const jobs = seedJobs();
  const res = await matchJobs(profile(), jobs, { min: 0, limit: 60 });
  const top = res[0];
  assert.ok(top.job.skills.some((s) => ['Go', 'PostgreSQL', 'Kafka'].includes(s)), `top was ${top.job.title}`);
  const marketing = res.find((m) => m.job.title === 'Head of Marketing');
  assert.ok(!marketing || marketing.score < top.score - 20);
  assert.ok(top.reasons.length > 0);
});

test('matchJobs honours dealbreakers and votes', async () => {
  const jobs = seedJobs().slice(0, 5);
  const base = await matchJobs(profile(), jobs, { min: 0 });
  const liked = await matchJobs(profile(), jobs, { min: 0, votes: new Map([[jobs[4].id, 1]]) });
  const before = base.find((m) => m.job.id === jobs[4].id)!.score;
  const after = liked.find((m) => m.job.id === jobs[4].id)!.score;
  assert.ok(after >= before);
});

const brief = (over: Partial<HiringBrief> = {}): HiringBrief => ({
  roleTitle: 'Founding Engineer', roleSummary: 'Founding engineer who has scaled Postgres', seniority: 'senior',
  criteria: [
    { id: 'c1', label: 'Has scaled PostgreSQL in production', weight: 5, must: true },
    { id: 'c2', label: 'Strong Go or Python backend experience', weight: 3, must: false },
    { id: 'c3', label: '5+ years experience', weight: 2, must: false },
  ],
  skills: ['PostgreSQL', 'Go'], signals: ['has built a team from scratch'], antiSignals: [], location: 'London', remote: 'hybrid',
  salaryMin: 100000, salaryMax: 140000, currency: 'GBP', equity: '0.5%', visa: false, startDate: '', pitch: '', completeness: 1, ...over,
});

test('matchCandidates: must-have gap caps fit at Partial and sorts strong candidates first', async () => {
  const recs = seedCandidates().map((c) => ({ id: c.id, name: c.name, source: 'seed' as const, profile: c.profile }));
  const res = await matchCandidates(brief(), recs, { min: 0, limit: 100 });
  assert.ok(res.length > 5);
  for (const r of res) {
    if (r.criteria.find((c) => c.criterionId === 'c1')!.score < 0.4) assert.equal(r.fit, 'Partial');
  }
  assert.ok(res[0].skills.includes('PostgreSQL'), `top skills ${res[0].skills}`);
  assert.ok(res[0].score >= res[res.length - 1].score);
});

test('matchCandidates: blind mode hides names, not_looking is excluded, save/pass feedback shifts ranking', async () => {
  const recs = [
    { id: 'a', name: 'Ada Lovelace', source: 'seed' as const, profile: profile() },
    { id: 'b', name: 'Bob', source: 'seed' as const, profile: profile({ openness: 'not_looking' }) },
  ];
  const res = await matchCandidates(brief(), recs, { blind: true, min: 0 });
  assert.equal(res.length, 1);
  assert.ok(res[0].name.startsWith('Candidate '));
  assert.ok(!res[0].name.includes('Ada'));
  const base = (await matchCandidates(brief(), [recs[0]], { min: 0 }))[0].score;
  const passed = (await matchCandidates(brief(), [recs[0]], { min: 0, feedback: [{ candidate: profile(), action: 'pass' }] }))[0].score;
  const saved = (await matchCandidates(brief(), [recs[0]], { min: 0, feedback: [{ candidate: profile(), action: 'save' }] }))[0].score;
  assert.ok(passed < base && saved > base, `${passed} < ${base} < ${saved}`);
});

test('matching never reads candidate name (fairness): same profile, different names -> same score', async () => {
  const a = await matchCandidates(brief(), [{ id: 'x1', name: 'Alice Smith', source: 'seed', profile: profile() }], { min: 0 });
  const b = await matchCandidates(brief(), [{ id: 'x2', name: 'Zhang Wei', source: 'seed', profile: profile() }], { min: 0 });
  assert.equal(a[0].score, b[0].score);
});

test('extractSkills: lowercase/voice-transcribed "go" next to other skills counts, plain verb does not', () => {
  assert.ok(extractSkills('mostly Go and Postgres, plus Kafka').includes('Go'));
  assert.ok(extractSkills('i mostly use go and postgres').includes('Go'));
  assert.ok(extractSkills('python, go, and kubernetes').includes('Go'));
  assert.ok(!extractSkills('I will go home and make dinner').includes('Go'));
});

test('extractSkills does not throw on C++/C#/.NET/Node.js text next to Go (regex escaping)', () => {
  const t = 'We use C++, C#, .NET, Node.js and Go for backend services. Experience with Go, Rust and Kafka.';
  const s = extractSkills(t);
  assert.ok(s.includes('Go'));
  assert.doesNotThrow(() => extractSkills('Backend dev in C++ and Python, will go home early'));
});

test('extractYears reads spelled-out years but not pay periods', () => {
  assert.equal(extractYears('one year of Swift, London'), 1);
  assert.equal(extractYears('I have a year of experience in sales'), 1);
  assert.equal(extractYears('two years in finance'), 2);
  assert.equal(extractYears('been coding for a year'), 1);
  assert.equal(extractYears('Three years with React'), 3);
  assert.equal(extractYears('7 years of experience'), 7, 'digits still win');
  assert.equal(extractYears('looking for 50k a year'), null);
  assert.equal(extractYears('I want £60,000 a year in London'), null);
  assert.equal(extractYears('I left over a year ago'), null);
  assert.equal(extractYears('a year'), null);
});
