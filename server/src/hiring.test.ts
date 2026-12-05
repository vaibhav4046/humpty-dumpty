import test from 'node:test';
import assert from 'node:assert/strict';
import type { HiringBrief, Job } from '../../shared/types.ts';
import { emptyBrief } from './brain/brief.ts';
import { ANSWER_SCHEMA, applyAnswer, candidateTake, openQuestions, payCheck, visaNote } from './hiring.ts';
import { createApp } from './app.ts';
import { openDb } from './db.ts';
import { seedDatabase } from './seed.ts';

process.env.HD_LLM = 'off';

const peers = (n: number): Job[] => [50, 60, 70, 80, 90].slice(0, n).map((k, i) => ({
  id: `p${i}`, company: 'X', title: 'Backend Engineer', description: '', skills: ['go', 'postgresql'], seniority: 'senior', location: 'London',
  remote: 'hybrid', salaryMin: k * 1000, salaryMax: k * 1000 + 20000, currency: 'GBP', source: 'seed', url: '', postedAt: '2026-11-01T00:00:00Z',
}));
const brief = (o: Partial<HiringBrief> = {}): HiringBrief => ({ ...emptyBrief('Backend Engineer'), skills: ['go'], ...o });

test('openQuestions lists unanswered fields and honours skips', () => {
  const b = brief();
  assert.deepEqual(openQuestions(b, []).map((q) => q.key), ['role', 'skills', 'level', 'where', 'comp', 'team', 'whyOpen', 'process', 'signals', 'extras', 'pitch']);
  assert.deepEqual(openQuestions(b, ['comp', 'pitch']).map((q) => q.key), ['role', 'skills', 'level', 'where', 'team', 'whyOpen', 'process', 'signals', 'extras']);
});

test('answers validate and fold into the brief without mutating it', () => {
  const b = brief();
  assert.equal(ANSWER_SCHEMA.comp.safeParse({ min: 90000, max: 70000 }).success, false, 'max below min is rejected');
  assert.equal(ANSWER_SCHEMA.pitch.safeParse({ text: 'too short' }).success, false);
  const comp = applyAnswer(b, 'comp', ANSWER_SCHEMA.comp.parse({ min: 70000, max: 90000, currency: 'GBP' }));
  assert.equal(comp.salaryMin, 70000);
  assert.equal(b.salaryMin, null, 'original untouched');
  const skills = applyAnswer(b, 'skills', { text: 'Go, PostgreSQL, has run production systems' });
  assert.equal(skills.criteria.length, 3);
  assert.ok(skills.criteria.every((c) => c.must && c.weight === 4));
  assert.equal(applyAnswer(skills, 'skills', { text: 'go, Kafka' }).criteria.length, 4, 'duplicate labels are not added twice');
  assert.equal(applyAnswer(b, 'level', { seniority: 'staff' }).levelKnown, true);
  assert.equal(applyAnswer(b, 'where', { location: 'Leeds', remote: 'hybrid' }).location, 'Leeds');
});

test('payCheck compares the range with similar postings and says so when it cannot', () => {
  assert.equal(payCheck(brief(), peers(5)).verdict, 'unknown', 'no range yet');
  assert.equal(payCheck(brief({ salaryMin: 20000, salaryMax: 30000 }), peers(5)).verdict, 'below');
  assert.equal(payCheck(brief({ salaryMin: 60000, salaryMax: 90000 }), peers(5)).verdict, 'in');
  assert.equal(payCheck(brief({ salaryMin: 200000, salaryMax: 260000 }), peers(5)).verdict, 'above');
  assert.equal(payCheck(brief({ salaryMin: 60000, salaryMax: 90000 }), peers(2)).verdict, 'unknown', 'too few peers: no verdict');
});

test('candidateTake names the strongest evidence and the weakest spot', () => {
  const crit = (id: string, label: string, score: number, evidence: string) => ({ criterionId: id, label, score, evidence });
  const t = candidateTake({ fit: 'Strong', criteria: [crit('a', 'Go', 0.9, 'Lists Go.'), crit('b', 'Kafka', 0.2, 'No mention of Kafka.'), crit('c', 'Leadership', 0.55, 'ok')] });
  assert.equal(t, 'Strong on go: Lists Go. Check kafka: No mention of Kafka.');
  assert.equal(candidateTake({ fit: 'Good', criteria: [] }), 'Good fit on the overall profile.');
});

test('visaNote is information only and appears only for candidates who need sponsorship', () => {
  assert.equal(visaNote({}, { visa: false }), null);
  assert.equal(visaNote({ needsSponsorship: false }, { visa: false }), null);
  assert.match(visaNote({ needsSponsorship: true }, { visa: false }) ?? '', /does not offer/);
  assert.match(visaNote({ needsSponsorship: true }, { visa: true }) ?? '', /offers it/);
});

test('hiring API: home, questions answer/skip, shortlist, unseen, ownership', async () => {
  const db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  const jar = { a: '', b: '' };
  const call = async (who: 'a' | 'b', method: string, path: string, json?: unknown) => {
    const res = await app.request(path, { method, headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(jar[who] ? { cookie: jar[who] } : {}) }, body: json !== undefined ? JSON.stringify(json) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) jar[who] = set.split(';')[0];
    const text = await res.text();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let b: any = null;
    try { b = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, body: b };
  };
  assert.equal((await call('a', 'GET', '/api/dumpty/home')).status, 401);
  await call('a', 'POST', '/api/auth/signup', { email: 'boss1@example.com', name: 'Bea Boss', password: 'correct horse', role: 'company' });
  await call('b', 'POST', '/api/auth/signup', { email: 'boss2@example.com', name: 'Cal Other', password: 'correct horse', role: 'company' });
  const role = (await call('a', 'POST', '/api/dumpty/roles', { title: 'Senior Backend Engineer', company: 'Cobblestone' })).body.role;

  const home0 = await call('a', 'GET', '/api/dumpty/home');
  assert.equal(home0.body.firstName, 'Bea');
  assert.equal(home0.body.roles[0].openQuestions > 0, true);

  const q0 = await call('a', 'GET', `/api/dumpty/roles/${role.id}/questions`);
  const n0 = q0.body.questions.length;
  assert.ok(n0 >= 5);
  assert.equal((await call('a', 'POST', `/api/dumpty/roles/${role.id}/questions/nope/skip`, {})).status, 400);
  assert.equal((await call('a', 'POST', `/api/dumpty/roles/${role.id}/questions/comp/answer`, { min: 5 })).status, 200, 'currency defaults');
  assert.equal((await call('a', 'POST', `/api/dumpty/roles/${role.id}/questions/pitch/answer`, { text: 'short' })).status, 400);
  assert.equal((await call('b', 'GET', `/api/dumpty/roles/${role.id}/questions`)).status, 404, 'other tenant cannot see it');

  await call('a', 'POST', `/api/dumpty/roles/${role.id}/questions/role/answer`, { text: 'Own the payments ledger end to end, with strong correctness.' });
  await call('a', 'POST', `/api/dumpty/roles/${role.id}/questions/skills/answer`, { text: 'Go, PostgreSQL, Kafka' });
  const lvl = await call('a', 'POST', `/api/dumpty/roles/${role.id}/questions/level/answer`, { seniority: 'senior' });
  const sk = await call('a', 'POST', `/api/dumpty/roles/${role.id}/questions/signals/skip`, {});
  assert.ok(lvl.body.questions.length < n0);
  assert.ok(sk.body.questions.every((q: { key: string }) => q.key !== 'signals'), 'skipped question disappears');

  const sl = await call('a', 'GET', `/api/dumpty/roles/${role.id}/shortlist`);
  assert.equal(sl.status, 200);
  assert.equal(sl.body.ready, true);
  assert.ok(sl.body.candidates.length > 0, 'seed candidates match');
  const first = sl.body.candidates[0];
  assert.ok(first.take.endsWith('.') && first.unseen === true);
  assert.ok(['unknown', 'below', 'in', 'above'].includes(sl.body.pay.verdict));
  assert.equal((await call('a', 'POST', `/api/dumpty/roles/${role.id}/candidates/${first.candidateId}/seen`, {})).status, 200);
  const sl2 = await call('a', 'GET', `/api/dumpty/roles/${role.id}/shortlist`);
  assert.equal(sl2.body.unseen, sl.body.unseen - 1);
  assert.equal((await call('a', 'POST', `/api/dumpty/roles/${role.id}/candidates/nope/seen`, {})).status, 404);
  const home1 = await call('a', 'GET', '/api/dumpty/home');
  assert.equal(home1.body.roles[0].newCandidates, sl2.body.unseen);
});

test('staticRoot works from any working directory (production assets must not fall through to index.html)', async () => {
  const { staticRoot } = await import('./app.ts');
  assert.equal(staticRoot('/repo/server', '/repo/web/dist'), '../web/dist');
  assert.equal(staticRoot('/repo', '/repo/web/dist'), 'web/dist');
  assert.equal(staticRoot('/repo/web/dist', '/repo/web/dist'), '.');
});
