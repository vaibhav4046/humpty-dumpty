import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCv, scrub, yearsFromSpans } from './cv.ts';

const NOW = new Date('2026-12-01');

const CV = `Ada Example
London, UK · ada@example.com · +44 7700 900123 · https://github.com/ada
Backend engineer who ships.

EXPERIENCE
Senior Backend Engineer, Lantern Pay          Mar 2021 – Present
- Built the ledger in Go and PostgreSQL, deployed on Kubernetes
- Led a team of four

Software Engineer at Brightside                2016 - 2021
- Python, Django, AWS

SKILLS: Go, Python, PostgreSQL, Kubernetes, Docker`;

test('parseCv reads title, company, years, skills, location from a normal CV', () => {
  const r = parseCv(CV, NOW);
  assert.equal(r.patch.currentTitle, 'Senior Backend Engineer');
  assert.equal(r.patch.currentCompany, 'Lantern Pay');
  assert.equal(r.patch.location, 'London');
  assert.ok((r.patch.skills ?? []).length >= 4, `skills: ${r.patch.skills}`);
  assert.equal(r.yearsFrom, 'dates');
  assert.equal(r.patch.yearsExperience, 10); // 2016 -> 2026
  assert.equal(r.patch.seniority, 'senior');
});

test('contact details never reach the result', () => {
  const r = parseCv(CV, NOW);
  const all = JSON.stringify(r);
  assert.ok(!/ada@example|7700|github\.com/.test(all));
  assert.ok(!/ada@example|7700|github\.com/.test(scrub(CV)));
});

test('stated years win over dates; no intent fields are ever guessed', () => {
  const r = parseCv('Data Engineer\n8 years of experience in Python and SQL\nI want to work remotely, £90k, no on-call', NOW);
  assert.equal(r.patch.yearsExperience, 8);
  assert.equal(r.yearsFrom, 'stated');
  for (const k of ['salaryMin', 'salaryMax', 'goals', 'dealbreakers', 'openness', 'remotePref'] as const) assert.equal(r.patch[k], undefined, k);
});

test('overlapping jobs are not double counted', () => {
  assert.equal(yearsFromSpans([{ start: 2015, end: 2020 }, { start: 2018, end: 2022 }]), 7);
  assert.equal(yearsFromSpans([{ start: 2010, end: 2012 }, { start: 2015, end: 2016 }]), 3);
});

test('junk text yields an empty result instead of invented facts', () => {
  const r = parseCv('lorem ipsum dolor sit amet, nothing useful here at all', NOW);
  assert.equal(r.found.length, 0);
});

test('CV API: preview does not save, apply saves facts only, bad text is rejected, candidates only', async () => {
  process.env.HD_LLM = 'off';
  const { createApp } = await import('./app.ts');
  const { openDb } = await import('./db.ts');
  const { seedDatabase } = await import('./seed.ts');
  const db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  let cookie = '';
  const call = async (method: string, path: string, json?: unknown) => {
    const res = await app.request(path, { method, headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, body: json !== undefined ? JSON.stringify(json) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  assert.equal((await call('POST', '/api/humpty/cv', { text: CV, apply: false })).status, 401);
  await call('POST', '/api/auth/signup', { email: 'cvuser@example.com', name: 'Cv User', password: 'correct horse', role: 'candidate' });
  const before = (await call('GET', '/api/humpty/profile')).body.profile;
  const prev = await call('POST', '/api/humpty/cv', { text: CV, apply: false });
  assert.equal(prev.status, 200);
  assert.equal(prev.body.applied, false);
  assert.deepEqual((await call('GET', '/api/humpty/profile')).body.profile.skills, before.skills, 'preview saves nothing');
  const done = await call('POST', '/api/humpty/cv', { text: CV, apply: true });
  assert.equal(done.body.applied, true);
  const p = (await call('GET', '/api/humpty/profile')).body.profile;
  assert.equal(p.currentTitle, 'Senior Backend Engineer');
  assert.equal(p.salaryMin, null, 'pay is never taken from a CV');
  assert.ok(!JSON.stringify(p).includes('ada@example'));
  assert.equal((await call('POST', '/api/humpty/cv', { text: 'too short', apply: true })).status, 400);
  assert.equal((await call('POST', '/api/humpty/cv', { text: 'lorem ipsum dolor sit amet '.repeat(10), apply: true })).status, 400);
});
