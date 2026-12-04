import test from 'node:test';
import assert from 'node:assert/strict';
import type { CandidateProfile, HiringBrief, Job } from '../../shared/types.ts';
import { openDb } from './db.ts';
import { trackMatches, withChanges } from './matchHistory.ts';
import { dealbreakerHit, fitLabel, matchCandidates, matchJobs } from './matching.ts';
import { seedJobs } from './seed.ts';

const frontend = (over: Partial<CandidateProfile> = {}): CandidateProfile => ({
  headline: 'Senior Frontend Engineer', summary: 'Frontend engineer, React and TypeScript, accessibility.', currentTitle: 'Senior Frontend Engineer',
  currentCompany: 'Northgate Retail', yearsExperience: 9, seniority: 'senior', skills: ['React', 'TypeScript', 'CSS', 'Accessibility', 'Testing', 'GraphQL', 'Performance'],
  industries: [], location: 'Leeds', remotePref: 'any', remoteModes: ['remote', 'hybrid'], salaryMin: 70000, salaryMax: null, currency: 'GBP',
  goals: ['craft excellent UX'], dealbreakers: [], openness: 'active', completeness: 1, ...over,
});

const job = (over: Partial<Job> = {}): Job => ({
  id: 'j1', company: 'Acme', title: 'Senior Frontend Engineer', description: 'Build UI.', skills: ['TypeScript', 'React', 'GraphQL'], seniority: 'senior',
  location: 'Leeds', remote: 'hybrid', salaryMin: 70000, salaryMax: 90000, currency: 'GBP', source: 'seed', url: '', postedAt: '2026-12-01T00:00:00Z', ...over,
});

test('P3 repro: a 9-year senior does not get the Junior role in Top matches; unrelated functions fall below the minimum', async () => {
  const jobs = seedJobs();
  const top = await matchJobs(frontend(), jobs, { min: 45, limit: 30 });
  assert.ok(!top.some((m) => m.job.title === 'Junior Software Engineer'), 'junior role must not be a top match');
  const all = await matchJobs(frontend(), jobs, { min: 0, limit: 200 });
  const junior = all.find((m) => m.job.title === 'Junior Software Engineer')!;
  assert.equal(junior.hidden, 'seniority');
  assert.ok(junior.score <= 30 && junior.gaps.some((g) => /below your level/i.test(g)), JSON.stringify(junior.gaps));
  for (const t of ['Senior Product Designer', 'Senior Ruby Engineer']) {
    const m = all.find((x) => x.job.title === t)!;
    assert.ok(m.score < 40, `${t} scored ${m.score}`);
    assert.equal(m.hidden, 'unrelated');
  }
  assert.ok(top[0].job.skills.some((s) => ['React', 'TypeScript'].includes(s)), `top was ${top[0].job.title}`);
});

test('a Senior role is only offered to a junior as a stated stretch, below the Top matches threshold', async () => {
  const junior = frontend({ seniority: 'junior', yearsExperience: 1, currentTitle: 'Junior Frontend Engineer', headline: 'Junior Frontend Engineer' });
  const [m] = await matchJobs(junior, [job()], { min: 0 });
  assert.ok(m.score <= 44 && m.fit === 'Partial');
  assert.ok(m.gaps.some((g) => /stretch.*senior.*junior/i.test(g)), JSON.stringify(m.gaps));
});

test('work mode and place are separate: a hybrid-or-remote person is never told hybrid is not their preference', async () => {
  const [sameCity] = await matchJobs(frontend(), [job({ location: 'Leeds', remote: 'hybrid' })], { min: 0 });
  assert.ok(!sameCity.gaps.some((g) => /prefer/i.test(g)), JSON.stringify(sameCity.gaps));
  const [manchester] = await matchJobs(frontend(), [job({ location: 'Manchester', remote: 'hybrid' })], { min: 0 });
  assert.ok(manchester.gaps.includes('Manchester is outside your area'), JSON.stringify(manchester.gaps));
  assert.ok(!manchester.gaps.some((g) => /prefer/i.test(g)), 'location is not a work-mode complaint');
  const [onsite] = await matchJobs(frontend(), [job({ location: 'Leeds', remote: 'onsite' })], { min: 0 });
  assert.ok(onsite.gaps.some((g) => /work; you prefer remote or hybrid/.test(g)), JSON.stringify(onsite.gaps));
});

test('profile.locations lists every acceptable area', async () => {
  const p = frontend({ locations: ['Leeds', 'Manchester'] });
  const [m] = await matchJobs(p, [job({ location: 'Manchester', remote: 'hybrid' })], { min: 0 });
  assert.ok(!m.gaps.some((g) => /outside your area/.test(g)));
});

test('fit is stable for the same inputs', async () => {
  const jobs = seedJobs();
  const a = await matchJobs(frontend(), jobs, { min: 0, limit: 100 });
  const b = await matchJobs(frontend(), jobs, { min: 0, limit: 100 });
  assert.deepEqual(a.map((m) => [m.job.id, m.score, m.fit]), b.map((m) => [m.job.id, m.score, m.fit]));
  for (const m of a) assert.equal(m.fit, fitLabel(m.score));
});

test('learned adjustment: weight 0 changes nothing; a positive bias is bounded and cannot lift a hard-capped role', async () => {
  const jobs = seedJobs();
  const base = await matchJobs(frontend(), jobs, { min: 0, limit: 200 });
  const zero = await matchJobs(frontend(), jobs, { min: 0, limit: 200, learned: { skillBias: { React: 2, TypeScript: 2 }, weight: 0 } });
  assert.deepEqual(zero.map((m) => [m.job.id, m.score]), base.map((m) => [m.job.id, m.score]));
  const boosted = await matchJobs(frontend(), jobs, { min: 0, limit: 200, learned: { skillBias: { React: 2, TypeScript: 2, 'Product Design': 2, Ruby: 2 }, weight: 1 } });
  const byId = new Map(base.map((m) => [m.job.id, m.score]));
  for (const m of boosted) {
    const was = byId.get(m.job.id)!;
    assert.ok(m.score - was <= 6 && m.score >= was, `${m.job.title}: ${was} -> ${m.score}`);
    if (m.hidden) assert.ok(m.score <= 30, 'hard cap holds');
  }
  assert.ok(boosted.some((m) => m.score > byId.get(m.job.id)!), 'the bias did something');
});

test('dealbreakers: a posting that states one is hard-demoted; one that says "no X" is not', async () => {
  assert.equal(dealbreakerHit(['no on-call rota'], 'We run an on-call rota 1 in 8'), 'no on-call rota');
  assert.equal(dealbreakerHit(['no on-call'], 'There is no on-call at all'), null);
  assert.equal(dealbreakerHit(['No crypto or gambling'], 'A gambling platform'), 'No crypto or gambling');
  const [m] = await matchJobs(frontend({ dealbreakers: ['no gambling'] }), [job({ description: 'Frontend for a gambling product.' })], { min: 0 });
  assert.equal(m.hidden, 'dealbreaker');
  assert.ok(m.score <= 30);
});

test('why this changed: the previous score is kept per job with a one-line reason from the profile diff', async () => {
  const db = openDb(':memory:');
  const jobs = [job(), job({ id: 'j2', title: 'Senior Backend Engineer', skills: ['Go', 'PostgreSQL', 'Kafka'] })];
  const p1 = frontend({ skills: ['React'] });
  const first = await matchJobs(p1, jobs, { min: 0 });
  assert.equal(trackMatches(db, 'u1', p1, first).size, 0, 'nothing to compare yet');
  const p2 = frontend({ skills: ['React', 'TypeScript', 'GraphQL'] });
  const second = await matchJobs(p2, jobs, { min: 0 });
  const changed = withChanges(db, 'u1', p2, second);
  const j1 = changed.find((m) => m.job.id === 'j1')!;
  assert.ok(j1.change && j1.change.delta > 0, JSON.stringify(j1.change));
  assert.match(j1.change!.reason, /you added .*TypeScript.* to your skills/);
  // asking again under the same profile keeps the same explanation
  const again = withChanges(db, 'u1', p2, await matchJobs(p2, jobs, { min: 0 })).find((m) => m.job.id === 'j1')!;
  assert.equal(again.change?.reason, j1.change!.reason);
  assert.equal(again.change?.previousScore, j1.change!.previousScore);
});

// ---------------- employer side ----------------

const brief = (over: Partial<HiringBrief> = {}): HiringBrief => ({
  roleTitle: 'Senior Frontend Engineer', roleSummary: 'Senior frontend', seniority: 'senior', levelKnown: true,
  criteria: [
    { id: 'c1', label: 'TypeScript', weight: 4, must: true },
    { id: 'c2', label: 'React', weight: 4, must: true },
    { id: 'c3', label: 'Kubernetes', weight: 2, must: false },
  ],
  skills: ['TypeScript', 'React'], signals: [], antiSignals: [], location: 'Leeds', remote: 'hybrid', salaryMin: 70000, salaryMax: 90000,
  currency: 'GBP', equity: '', visa: false, startDate: '', pitch: '', completeness: 1, ...over,
});
const rec = (id: string, name: string, p: CandidateProfile, source: 'seed' | 'network' = 'network') => ({ id, name, source, profile: p });

test('shortlist is best-first, with the new per-candidate fields, isDemo and fitNote', async () => {
  const recs = [
    rec('a', 'Ada Lovelace', frontend()),
    rec('b', 'Bo Junior', frontend({ seniority: 'junior', yearsExperience: 1, currentTitle: 'Junior Frontend Engineer' }), 'seed'),
    rec('c', 'Cy Mid', frontend({ seniority: 'mid', yearsExperience: 4 })),
  ];
  const res = await matchCandidates(brief(), recs, { min: 0 });
  for (let i = 1; i < res.length; i++) assert.ok(res[i - 1].score >= res[i].score);
  assert.equal(res[0].candidateId, 'a', 'the senior outranks the junior for a Senior role');
  const junior = res.find((x) => x.candidateId === 'b')!;
  assert.ok(junior.score < res[0].score);
  assert.equal(junior.isDemo, true);
  assert.equal(res[0].isDemo, false);
  assert.equal(res[0].fitNote, 'Their fit for you');
  assert.equal(res[0].fitLabel, res[0].fit);
  assert.match(res[0].mustHavesMet!, /^2 of 2$/);
  assert.ok(res[0].topReasons!.length > 0);
  assert.ok(junior.gaps!.some((g) => /junior level; the role is senior/.test(g)), JSON.stringify(junior.gaps));
});

test('graded must-have cap: one failed must-have costs one label step, two cap at Partial', async () => {
  const full = frontend();
  const noReact = frontend({ skills: ['TypeScript', 'CSS', 'Testing', 'Performance'], summary: 'TypeScript engineer.', headline: 'Senior TypeScript Engineer' });
  const neither = frontend({ skills: ['CSS', 'Testing', 'Performance'], summary: 'Styling engineer.', headline: 'Senior CSS Engineer' });
  const wide = brief({ criteria: [
    { id: 'c1', label: 'TypeScript', weight: 3, must: true }, { id: 'c2', label: 'React', weight: 2, must: true },
    { id: 'c3', label: 'CSS', weight: 3, must: false }, { id: 'c4', label: 'Testing', weight: 3, must: false }, { id: 'c5', label: 'Performance', weight: 3, must: false },
  ], skills: ['TypeScript', 'React', 'CSS', 'Testing', 'Performance'] });
  const res = await matchCandidates(wide, [rec('a', 'A', full), rec('b', 'B', noReact), rec('c', 'C', neither)], { min: 0 });
  const get = (id: string) => res.find((x) => x.candidateId === id)!;
  const order = ['Excellent', 'Strong', 'Good', 'Partial'];
  assert.ok(get('a').fit === 'Excellent' || get('a').fit === 'Strong', get('a').fit);
  assert.match(get('b').mustHavesMet!, /^1 of 2$/);
  assert.ok(get('b').gaps!.some((g) => /Must-have not shown: React/.test(g)));
  assert.notEqual(get('b').fit, 'Partial', 'one failed must-have no longer forces Partial: ' + get('b').score);
  assert.ok(order.indexOf(get('b').fit) > order.indexOf(get('a').fit), 'lower than the full match');
  assert.ok(get('a').score > get('b').score && get('b').score > get('c').score, 'graded, best first');
  assert.equal(get('c').fit, 'Partial');
  assert.match(get('c').mustHavesMet!, /^0 of 2$/);
});

test('"led or mentored" criteria use the leadership evidence fields, not the word leadership in skills', async () => {
  const b = brief({ criteria: [{ id: 'c1', label: 'has led or mentored engineers', weight: 3, must: true }], skills: [] });
  const withEvidence = frontend({ leadsPeople: 4, mentorsPeople: 3, leadershipEvidence: ['Led a team of four', 'Mentored three junior engineers'] });
  const without = frontend();
  const [a, n] = [
    (await matchCandidates(b, [rec('a', 'A', withEvidence)], { min: 0 }))[0],
    (await matchCandidates(b, [rec('n', 'N', without)], { min: 0 }))[0],
  ];
  assert.ok(a.criteria[0].score >= 0.9, JSON.stringify(a.criteria[0]));
  assert.match(a.criteria[0].evidence, /Led a team of four/);
  assert.ok(n.criteria[0].score < 0.5, JSON.stringify(n.criteria[0]));
});

test('blind mode: initials, skills and years only; names after consent; exclude works on the real name', async () => {
  const recs = [rec('a', 'Marisol Quennell', frontend({ headline: 'Senior Frontend Engineer at Northgate Retail' })), rec('b', 'Dev Mbeki', frontend())];
  const blind = await matchCandidates(brief(), recs, { blind: true, min: 0 });
  const a = blind.find((x) => x.candidateId === 'a')!;
  assert.equal(a.name, 'Candidate M.Q.');
  assert.equal(a.currentCompany, '');
  assert.ok(!JSON.stringify(a).includes('Northgate') && !JSON.stringify(a).includes('Marisol'), 'no name or employer anywhere in the card');
  assert.ok(a.skills.length > 0 && a.yearsExperience === 9);
  const shown = await matchCandidates(brief(), recs, { blind: true, reveal: new Set(['a']), min: 0 });
  assert.equal(shown.find((x) => x.candidateId === 'a')!.name, 'Marisol Quennell');
  assert.ok(shown.find((x) => x.candidateId === 'b')!.name.startsWith('Candidate '));
  const excl = await matchCandidates(brief(), recs, { blind: true, exclude: new Set(['dev mbeki']), min: 0 });
  assert.deepEqual(excl.map((x) => x.candidateId), ['a']);
});
