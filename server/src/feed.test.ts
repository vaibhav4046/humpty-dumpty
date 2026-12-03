import test from 'node:test';
import assert from 'node:assert/strict';
import type { Job } from '../../shared/types.ts';
import { applyVisaFilter, companyCards, dayBucket, salaryView, takeLine, toFeedItem, visaSignal } from './feed.ts';
import type { FeedItem } from './feed.ts';
import { createApp } from './app.ts';
import { openDb } from './db.ts';
import { seedDatabase } from './seed.ts';

process.env.HD_LLM = 'off';

const job = (o: Partial<Job> = {}): Job => ({
  id: 'j1', company: 'Acme', title: 'Backend Engineer', description: '', skills: ['go', 'postgresql'], seniority: 'senior', location: 'London',
  remote: 'hybrid', salaryMin: null, salaryMax: null, currency: 'GBP', source: 'seed', url: '', postedAt: '2026-12-03T09:00:00Z', ...o,
});

test('visaSignal reads refusals, offers and silence', () => {
  assert.equal(visaSignal(job({ description: 'We are unable to offer visa sponsorship.' })), 'no_sponsor');
  assert.equal(visaSignal(job({ description: 'You must have the right to work in the UK.' })), 'no_sponsor');
  assert.equal(visaSignal(job({ description: 'Visa sponsorship is available for the right person.' })), 'sponsors');
  assert.equal(visaSignal(job({ description: 'Great team, fast growth.' })), 'unknown');
  assert.equal(visaSignal(job({ description: 'No sponsorship offered.' })), 'no_sponsor', 'refusal wins over the word sponsorship');
});

test('salaryView keeps stated pay and flags estimates, needs 3 comparable postings', () => {
  const stated = job({ salaryMin: 60000, salaryMax: 80000 });
  assert.deepEqual(salaryView(stated, []), { min: 60000, max: 80000, currency: 'GBP', estimated: false, n: 0 });
  const peers = [50000, 60000, 70000, 80000].map((m, i) => job({ id: `p${i}`, salaryMin: m, salaryMax: m + 20000 }));
  const est = salaryView(job(), peers);
  assert.ok(est && est.estimated && est.n === 4 && est.min >= 50000 && est.max <= 100000);
  assert.equal(salaryView(job(), peers.slice(0, 2)), null, 'too few peers: say nothing rather than guess');
  assert.equal(salaryView(job({ currency: 'USD' }), peers), null, 'never mix currencies');
});

test('takeLine uses real reasons and warns about visa only when it matters', () => {
  const m = { reasons: ['Your go experience lines up'], gaps: ['Missing from your profile: kafka'], fit: 'Strong' as const };
  assert.equal(takeLine(m, 'unknown', false), 'Your go experience lines up. Watch out: missing from your profile: kafka.');
  assert.match(takeLine(m, 'no_sponsor', true), /will not sponsor a visa/);
  assert.match(takeLine(m, 'unknown', true), /ask before applying/);
  assert.equal(takeLine({ reasons: [], gaps: [], fit: 'Good' }, 'sponsors', true), 'Worth a look.');
});

test('dayBucket groups by calendar day', () => {
  const now = Date.parse('2026-12-03T20:00:00Z');
  assert.equal(dayBucket('2026-12-03T01:00:00Z', now), 'Today');
  assert.equal(dayBucket('2026-12-02T23:00:00Z', now), 'Yesterday');
  assert.equal(dayBucket('2026-11-30T10:00:00Z', now), 'This week');
  assert.equal(dayBucket('2026-11-01T10:00:00Z', now), 'Earlier');
  assert.equal(dayBucket('garbage', now), 'Earlier');
});

test('visa filter hides refusals only when the candidate needs sponsorship', () => {
  const mk = (id: string, description: string): FeedItem => toFeedItem(
    { job: job({ id, description }), score: 70, fit: 'Strong', reasons: [], gaps: [], breakdown: { skills: 1, seniority: 1, location: 1, salary: 1, semantic: 1, goals: 1 } },
    { corpus: [], tracked: new Set(), seen: new Set(), needsSponsorship: true },
  );
  const items = [mk('a', 'We cannot sponsor visas.'), mk('b', 'Sponsorship available.'), mk('c', 'Hello.')];
  const on = applyVisaFilter(items, { needsSponsorship: true });
  assert.deepEqual(on.items.map((i) => i.job.id), ['b', 'c']);
  assert.equal(on.hidden, 1);
  assert.equal(applyVisaFilter(items, { needsSponsorship: false }).items.length, 3);
  assert.equal(applyVisaFilter(items, {}).items.length, 3);
});

test('companyCards roll up roles and rank by best match', () => {
  const jobs = [job({ id: '1', company: 'A', salaryMin: 50000, salaryMax: 70000 }), job({ id: '2', company: 'A', skills: ['go'] }), job({ id: '3', company: 'B' })];
  const cards = companyCards(jobs, new Map([['1', 40], ['3', 90]]));
  assert.deepEqual(cards.map((c) => c.company), ['B', 'A']);
  assert.equal(cards[1].openRoles, 2);
  assert.equal(cards[1].topSkills[0], 'go');
  assert.deepEqual(cards[1].medianPay, { value: 60000, currency: 'GBP' });
  assert.equal(cards[0].medianPay, null);
});

test('explore API: feed, unseen tracking, sponsorship flag, job detail, companies, home', async () => {
  const db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  let cookie = '';
  const call = async (method: string, path: string, json?: unknown) => {
    const res = await app.request(path, { method, headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, body: json !== undefined ? JSON.stringify(json) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let body: any = null;
    try { body = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, body };
  };
  assert.equal((await call('GET', '/api/humpty/feed')).status, 401);
  await call('POST', '/api/auth/signup', { email: 'ex@example.com', name: 'Ex Plorer', password: 'correct horse', role: 'candidate' });
  assert.equal((await call('PUT', '/api/humpty/profile', {
    currentTitle: 'Backend Engineer', yearsExperience: 6, skills: ['Go', 'PostgreSQL', 'Kafka', 'Docker'], location: 'London', remotePref: 'hybrid',
    seniority: 'senior', salaryMin: 70000, currency: 'GBP', goals: ['build payments systems'],
  })).status, 200);

  const home = await call('GET', '/api/humpty/home');
  assert.equal(home.status, 200);
  assert.equal(home.body.firstName, 'Ex');
  assert.equal(home.body.askSponsorship, true);

  const feed = await call('GET', '/api/humpty/feed');
  assert.equal(feed.status, 200);
  assert.ok(feed.body.top.length > 0 && feed.body.recent.length > 0);
  const first = feed.body.top[0];
  assert.ok(typeof first.take === 'string' && first.take.endsWith('.'));
  assert.ok(first.unseen === true);

  assert.equal((await call('POST', `/api/humpty/jobs/${first.job.id}/seen`, {})).status, 200);
  const after = await call('GET', '/api/humpty/feed');
  assert.equal(after.body.unseen, feed.body.unseen - 1);
  assert.equal(after.body.top.find((i: { job: { id: string } }) => i.job.id === first.job.id).unseen, false);

  const detail = await call('GET', `/api/humpty/jobs/${first.job.id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.item.job.id, first.job.id);
  assert.equal(detail.body.item.score, first.score, 'detail score must equal the list score');
  assert.equal((await call('GET', '/api/humpty/jobs/nope')).status, 404);

  const co = await call('GET', '/api/humpty/companies');
  assert.ok(co.body.companies.length > 0 && co.body.companies[0].openRoles >= 1);

  assert.equal((await call('PUT', '/api/humpty/profile', { needsSponsorship: true })).status, 200);
  const filtered = await call('GET', '/api/humpty/feed');
  assert.equal(filtered.body.needsSponsorship, true);
  assert.ok(filtered.body.top.every((i: { visa: string }) => i.visa !== 'no_sponsor'));
  assert.equal((await call('GET', '/api/humpty/home')).body.askSponsorship, false);
});
