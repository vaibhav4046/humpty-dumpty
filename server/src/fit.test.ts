import assert from 'node:assert/strict';
import test from 'node:test';
import type { CandidateProfile, Job } from '../../shared/types.ts';
import { FIT_NOTICE, fitAdvice, stars } from './fit.ts';
import { mkJob } from './ingest-testkit.ts';
import { matchJobs } from './matching.ts';

const profile = (over: Partial<CandidateProfile> = {}): CandidateProfile => ({
  headline: 'Senior Backend Engineer', summary: 'Backend engineer, Go and Postgres.', currentTitle: 'Senior Backend Engineer', currentCompany: 'Acme',
  yearsExperience: 7, seniority: 'senior', skills: ['Go', 'PostgreSQL', 'Kafka', 'Distributed Systems'], industries: ['Fintech'], location: 'London',
  remotePref: 'hybrid', salaryMin: 100000, salaryMax: 130000, currency: 'GBP', goals: ['own a critical system'], dealbreakers: [], openness: 'active', completeness: 1, ...over,
});
const job = (over: Partial<Job> = {}): Job => mkJob({
  id: 'jx', title: 'Senior Backend Engineer', company: 'Globex', description: 'Build payment services in Go and PostgreSQL with Kafka. Distributed systems.',
  skills: ['Go', 'PostgreSQL', 'Kafka'], seniority: 'senior', location: 'London', remote: 'hybrid', salaryMin: 110000, salaryMax: 140000, currency: 'GBP', ...over,
});
const others = (): Job[] => [
  mkJob({ id: 'o1', title: 'Pastry Chef', company: 'Bakery', description: 'Bake bread and cakes daily.', skills: ['Baking', 'Pastry'], seniority: 'mid', location: 'Leeds', remote: 'onsite' }),
  mkJob({ id: 'o2', title: 'Marketing Lead', company: 'Brand', description: 'Run campaigns and brand strategy.', skills: ['Marketing', 'SEO'], seniority: 'lead', location: 'Paris', remote: 'onsite' }),
];

test('a strong match is "apply", 4 or 5, with reasons for and the facts behind them', async () => {
  const r = await fitAdvice(profile(), job(), others());
  assert.ok(r.score >= 4, `score ${r.score}`); assert.equal(r.advice, 'apply');
  assert.match(r.headline, /^Apply:/);
  assert.deepEqual(r.facts.skills.missing, []); assert.deepEqual(r.facts.skills.have, ['Go', 'PostgreSQL', 'Kafka']);
  assert.ok(r.reasons.for.length > 0); assert.equal(r.facts.dealbreaker, null); assert.equal(r.notice, FIT_NOTICE);
  assert.equal(r.facts.pay.shortfallPct, 0); assert.equal(r.facts.place.fits, true);
});

test('the score is the matcher\'s own score, not a second ranking', async () => {
  const jobs = [...others(), job()];
  const direct = (await matchJobs(profile(), jobs, { min: 0, limit: 99 })).find((m) => m.job.id === 'jx')!;
  const r = await fitAdvice(profile(), job(), others());
  assert.equal(r.matcherScore, direct.score); assert.equal(r.score, stars(direct.score));
  assert.deepEqual(r.reasons.for, direct.reasons);
  assert.deepEqual(r.reasons.against.slice(0, direct.gaps.length), direct.gaps);
});

test('stars follow the matcher labels', () => {
  assert.deepEqual([100, 82, 81, 68, 67, 52, 51, 40, 39, 0].map(stars), [5, 5, 4, 4, 3, 3, 2, 2, 1, 1]);
});

test('a posted dealbreaker is "skip", and says which one', async () => {
  const r = await fitAdvice(profile({ dealbreakers: ['on-call rotation'] }), job({ description: 'Build services in Go. Join our on-call rotation.' }), others());
  assert.equal(r.advice, 'skip'); assert.equal(r.score, 1); assert.equal(r.facts.dealbreaker, 'on-call rotation'); assert.equal(r.facts.hidden, 'dealbreaker');
  assert.match(r.headline, /^Skip this one: .*on-call rotation/);
});

test('a different field is "skip" with the missing skills named', async () => {
  const r = await fitAdvice(profile(), job({ id: 'chef', title: 'Pastry Chef', description: 'Bake bread.', skills: ['Baking', 'Pastry', 'Cooking'], seniority: 'mid', remote: 'onsite', location: 'Leeds' }), others());
  assert.equal(r.advice, 'skip'); assert.deepEqual(r.facts.skills.have, []); assert.deepEqual(r.facts.skills.missing, ['Baking', 'Pastry', 'Cooking']);
});

test('a role two levels up is "stretch" and the level gap is stated', async () => {
  const r = await fitAdvice(profile({ seniority: 'mid', currentTitle: 'Backend Engineer' }), job({ seniority: 'staff', title: 'Staff Backend Engineer' }), others());
  assert.equal(r.advice, 'stretch'); assert.equal(r.facts.seniority.stepsAbove, 2); assert.ok(r.reasons.against.some((g) => /stretch/i.test(g)));
  assert.match(r.headline, /^Worth a try only if you want the stretch/);
});

test('a role well below the candidate is skipped for the level', async () => {
  const r = await fitAdvice(profile({ seniority: 'lead' }), job({ seniority: 'junior', title: 'Junior Backend Engineer' }), others());
  assert.equal(r.advice, 'skip'); assert.equal(r.facts.hidden, 'seniority'); assert.ok(r.reasons.against.some((g) => /Below your level/.test(g)));
});

test('pay gap is a number: top of their range vs the candidate\'s minimum, converted between currencies', async () => {
  const low = await fitAdvice(profile({ salaryMin: 120000 }), job({ salaryMin: 70000, salaryMax: 90000 }), others());
  assert.equal(low.facts.pay.shortfallPct, 25);
  assert.ok(low.reasons.against.some((g) => /Pay range may be below|25% under your minimum/.test(g)));
  const eur = await fitAdvice(profile({ salaryMin: 100000 }), job({ salaryMin: 90000, salaryMax: 100000, currency: 'EUR' }), others());
  assert.equal(eur.facts.pay.shortfallPct, 15, '100k EUR is about 85k GBP at the matcher\'s rates');
  const unstated = await fitAdvice(profile(), job({ salaryMin: null, salaryMax: null }), others());
  assert.equal(unstated.facts.pay.shortfallPct, null); assert.equal(unstated.facts.pay.stated, false);
});

test('location and remote: a posting that wants on-site in another city is flagged', async () => {
  const r = await fitAdvice(profile({ remotePref: 'remote', location: 'London' }), job({ location: 'Singapore', remote: 'onsite' }), others());
  assert.equal(r.facts.place.fits, false); assert.ok(r.reasons.against.some((g) => /onsite|outside your area/i.test(g)));
});

test('a job that is not in the corpus (closed, tracked) is still scored', async () => {
  const r = await fitAdvice(profile(), job({ id: 'closed-one', status: 'closed' }), others());
  assert.equal(r.jobId, 'closed-one'); assert.ok(r.score >= 1);
});

test('deterministic: the same inputs give the same advice', async () => {
  const a = await fitAdvice(profile(), job(), others());
  const b = await fitAdvice(profile(), job(), others());
  assert.deepEqual(a, b);
});

test('no pay expectation on the profile means no "pay below expectation" complaint', async () => {
  const r = await fitAdvice(profile({ salaryMin: null, salaryMax: null }), job(), others());
  assert.ok(!r.reasons.against.some((g) => /Pay/.test(g)));
});
