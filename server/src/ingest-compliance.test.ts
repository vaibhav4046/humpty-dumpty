import test from 'node:test';
import assert from 'node:assert/strict';
import type { Hono } from 'hono';
import { createApp } from './app.ts';
import type { AuthEnv } from './auth.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { fakeNet, fixture, mkJob, ok, quickPolite, status } from './ingest-testkit.ts';
import { checkLiveness, fromGreenhouse, livenessUrl, scanLiveJobs, upsertJob } from './ingest/index.ts';
import { FEEDS } from './ingest/aggregators.ts';
import * as repo from './repo.ts';
import { seedCandidates, seedDatabase } from './seed.ts';
import { supplyDeps } from './routes/supply.ts';

process.env.HD_LLM = 'off';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const HOUR = 3_600_000;

class Client {
  cookie = '';
  private app: Hono<AuthEnv>;
  constructor(app: Hono<AuthEnv>) { this.app = app; }
  async req(method: string, path: string, json?: unknown): Promise<{ status: number; body: Json }> {
    const res = await this.app.request(path, {
      method,
      headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) },
      body: json !== undefined ? JSON.stringify(json) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const text = await res.text();
    let body: Json = null;
    try { body = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, body };
  }
}

/** Runs `fn` with the registry file switched off, so a scan only touches the feeds (and the fake network). */
async function noRegistry<T>(fn: () => Promise<T>): Promise<T> {
  const prev = config.boardsFile;
  (config as { boardsFile: string }).boardsFile = '';
  try { return await fn(); } finally { (config as { boardsFile: string }).boardsFile = prev; }
}

const remotiveBody = { jobs: [{ id: 1, url: 'https://remotive.com/remote-jobs/software-dev/backend-engineer-1', title: 'Backend Engineer', company_name: 'Acme', description: '<p>Python and AWS.</p>', candidate_required_location: 'Europe', publication_date: '2026-12-01T10:00:00', salary: '$90k - $120k' }] };
const jobicyJobs = (n: number) => {
  const all = (fixture('jobicy.json') as { jobs: unknown[] }).jobs;
  return { jobs: all.slice(0, n) };
};
const allFeeds = (over: Record<string, ReturnType<typeof ok>> = {}) => fakeNet({ 'remotive.com/api': ok(remotiveBody), 'arbeitnow.com/api': ok({ data: [] }), 'jobicy.com/api': ok(jobicyJobs(3)), ...over });

// ---------------- D1: Remotive once per 6 hours, whatever the scan count ----------------

test('Remotive is fetched at most four times a day, however often a scan is requested', async () => {
  await noRegistry(async () => {
    const db = openDb(':memory:');
    const net = allFeeds();
    const polite = quickPolite(net.http);
    let now = Date.UTC(2026, 11, 1, 0, 0, 0);
    for (let h = 0; h < 24; h++) {
      await scanLiveJobs(db, { polite, now: () => now });
      await scanLiveJobs(db, { polite, now: () => now + 60_000 }); // a manual scan a minute later
      now += HOUR;
    }
    assert.equal(net.callsTo('remotive.com'), 4, 'hourly scans for a day, plus a manual scan each time: still four fetches');
    assert.equal(net.callsTo('jobicy.com'), 24, 'hourly feeds keep their hourly cadence');
  });
});

test('a manual scan inside the window reuses the cached result, and a failed attempt still counts against the window', async () => {
  await noRegistry(async () => {
    const db = openDb(':memory:');
    const net = allFeeds({ 'remotive.com/api': status(503) as ReturnType<typeof ok> });
    const polite = quickPolite(net.http);
    const t0 = Date.UTC(2026, 11, 1);
    const first = await scanLiveJobs(db, { polite, now: () => t0 });
    assert.match(first.find((r) => r.source === 'remotive')!.error ?? '', /503/);
    assert.equal(net.callsTo('remotive.com'), 1, 'no retry on a rate-capped feed');
    const second = await scanLiveJobs(db, { polite, now: () => t0 + 5 * HOUR });
    assert.equal(second.find((r) => r.source === 'remotive')!.cached, true);
    assert.equal(net.callsTo('remotive.com'), 1);
    await scanLiveJobs(db, { polite, now: () => t0 + 6 * HOUR + 1 });
    assert.equal(net.callsTo('remotive.com'), 2);
  });
});

test('POST /api/jobs/scan makes no network call for feeds that were scanned inside their window', async () => {
  await noRegistry(async () => {
    const db = openDb(':memory:');
    const now = Date.now();
    for (const f of FEEDS) db.kvSet(`feed:${f.name}`, JSON.stringify({ at: now, count: 5 }));
    const app = createApp(db);
    const me = new Client(app);
    await me.req('POST', '/api/auth/signup', { email: 'scan@example.com', name: 'Scan Person', password: 'correct horse', role: 'candidate' });
    const r = await me.req('POST', '/api/jobs/scan', {});
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.results.map((x: Json) => x.cached), [true, true, true]);
  });
});

// ---------------- D2 / D3: attribution, link-back, Jobicy ----------------

test('aggregator jobs keep the provider name and the provider’s own link; the apply link is the original posting', async () => {
  await noRegistry(async () => {
    const db = openDb(':memory:');
    await scanLiveJobs(db, { polite: quickPolite(allFeeds().http), now: () => Date.now() });
    const rem = repo.allJobs(db).find((j) => j.source === 'remotive')!;
    assert.equal(rem.sourceLabel, 'Remotive');
    assert.equal(rem.url, 'https://remotive.com/remote-jobs/software-dev/backend-engineer-1');
    assert.equal(rem.sourceUrl, rem.url);
    assert.deepEqual(rem.sources, [{ source: 'remotive', label: 'Remotive', url: rem.url }]);
    assert.ok(rem.firstSeenAt && rem.lastSeenAt, 'provenance carries first and last seen');
    assert.equal(rem.payStated, true);
    const jb = repo.allJobs(db).find((j) => j.source === 'jobicy')!;
    assert.equal(jb.sourceLabel, 'Jobicy');
    assert.ok(jb.url.startsWith('https://jobicy.com/'), 'the Jobicy apply link stays on Jobicy');
  });
});

test('Jobicy uses the current endpoint, and a job that leaves the feed is marked closed and hidden', async () => {
  await noRegistry(async () => {
    const db = openDb(':memory:');
    const net = allFeeds();
    const polite = quickPolite(net.http);
    const t0 = Date.UTC(2026, 11, 1);
    await scanLiveJobs(db, { polite, now: () => t0 });
    assert.ok(net.calls.some((u) => u.startsWith('https://jobicy.com/api/jobs')), 'new unified endpoint');
    assert.ok(!net.calls.some((u) => u.includes('/api/v2/')), 'not the deprecated v2 endpoint');
    assert.equal(repo.allJobs(db).filter((j) => j.source === 'jobicy').length, 3);
    net.set('jobicy.com/api', ok(jobicyJobs(2)));
    const res = await scanLiveJobs(db, { polite, now: () => t0 + HOUR });
    assert.equal(res.find((r) => r.source === 'jobicy')!.removed, 1);
    assert.equal(repo.allJobs(db).filter((j) => j.source === 'jobicy').length, 2);
    const gone = db.all<{ id: string }>("SELECT id FROM jobs WHERE source = 'jobicy' AND status = 'closed'");
    assert.equal(gone.length, 1);
    assert.equal(repo.getJob(db, gone[0].id)?.status, 'closed', 'still readable, flagged closed');
  });
});

// ---------------- D2: guest-safe public jobs ----------------

test('GET /api/public/jobs: no sign-in, employer-sourced roles only, 20 a page, limited fields, link-back kept; /api/jobs stays private', async () => {
  const db = openDb(':memory:');
  seedDatabase(db);
  const ghJobs = fromGreenhouse({ jobs: Array.from({ length: 25 }, (_, i) => ({ id: i + 1, title: `Engineer ${i + 1}`, company_name: 'Acme', location: { name: 'Berlin' }, absolute_url: `https://boards.greenhouse.io/acme/jobs/${i + 1}`, first_published: '2026-11-01T00:00:00Z', content: 'Python and Kubernetes. Contact recruiter@acme.example for questions.' })) }, 'acme');
  for (const j of ghJobs) upsertJob(db, j);
  upsertJob(db, mkJob({ id: 'direct', source: 'company', title: 'Designer', company: 'Direct Co', url: '' }));
  upsertJob(db, mkJob({ id: 'rem', source: 'remotive', title: 'Aggregated Role', company: 'Rem Co', url: 'https://remotive.com/x' }));
  upsertJob(db, mkJob({ id: 'him', source: 'himalayas', title: 'Himalayas Role', company: 'Him Co', url: 'https://himalayas.app/x' }));

  const app = createApp(db);
  const guest = new Client(app);
  const p1 = await guest.req('GET', '/api/public/jobs');
  assert.equal(p1.status, 200);
  assert.equal(p1.body.jobs.length, 20);
  assert.equal(p1.body.pageSize, 20);
  assert.equal(p1.body.total, 26, '25 Greenhouse roles plus the direct listing');
  const p2 = await guest.req('GET', '/api/public/jobs?page=2');
  assert.equal(p2.body.jobs.length, 6);
  const all = [...p1.body.jobs, ...p2.body.jobs] as Json[];
  assert.ok(all.every((j) => j.source === 'company' || j.source.startsWith('greenhouse:')), 'no Remotive, Himalayas, Jobicy or seed rows');
  assert.ok(!all.some((j) => j.id.startsWith('seed_')));
  assert.deepEqual(Object.keys(all[0]).sort(), ['category', 'claimed', 'company', 'currency', 'domainMatch', 'excerpt', 'firstSeenAt', 'id', 'lastSeenAt', 'location', 'payStated', 'postedAt', 'remote', 'salaryMax', 'salaryMin', 'seniority', 'skills', 'source', 'sourceLabel', 'sourceUrl', 'title'], 'only whitelisted fields');
  const gh = all.find((j) => j.source === 'greenhouse:acme')!;
  assert.match(gh.sourceUrl, /^https:\/\/boards\.greenhouse\.io\/acme\/jobs\/\d+$/);
  assert.equal(gh.sourceLabel, 'Greenhouse (acme)');
  assert.ok(gh.excerpt.length <= 240, 'a short excerpt, not the full text');
  assert.equal((await guest.req('GET', '/api/public/jobs?q=designer')).body.total, 1);
  assert.equal((await guest.req('GET', '/api/public/jobs?q=%25')).body.total, 0, 'LIKE wildcards in the query are literal');
  assert.equal((await guest.req('GET', '/api/jobs')).status, 401, 'the full list stays behind sign-in');
});

// ---------------- liveness ----------------

test('liveness: the documented single-job URL per provider, closed on 404/410, unknown otherwise, cached 6 hours', async () => {
  const db = openDb(':memory:');
  const [one, two] = fromGreenhouse({ jobs: [1, 2].map((i) => ({ id: i, title: `Engineer ${i}`, company_name: 'Acme', absolute_url: `https://x/${i}`, content: 'Python' })) }, 'acme');
  assert.equal(livenessUrl(one), 'https://boards-api.greenhouse.io/v1/boards/acme/jobs/1');
  assert.equal(livenessUrl({ source: 'lever:acme', extId: 'lever:acme:abc' }), 'https://api.lever.co/v0/postings/acme/abc');
  assert.equal(livenessUrl({ source: 'lever-eu:acme', extId: 'lever-eu:acme:abc' }), 'https://api.eu.lever.co/v0/postings/acme/abc');
  assert.equal(livenessUrl({ source: 'smartrecruiters:Bosch', extId: 'smartrecruiters:Bosch:77' }), 'https://api.smartrecruiters.com/v1/companies/Bosch/postings/77');
  assert.equal(livenessUrl({ source: 'recruitee:bunq', extId: 'recruitee:bunq:5' }), 'https://bunq.recruitee.com/api/offers/5');
  assert.equal(livenessUrl({ source: 'ashby:acme', extId: 'ashby:acme:u' }), null, 'no documented single-job endpoint');
  assert.equal(livenessUrl({ source: 'remotive', extId: 'remotive:1' }), null);

  let t = 1_000_000;
  const net = fakeNet({ 'jobs/1': ok({ id: 1 }), 'jobs/2': status(404) });
  const seenOpts: Array<number | undefined> = [];
  const http: typeof net.http = (u, o) => { seenOpts.push(o?.timeoutMs); return net.http(u, o); };
  const a = await checkLiveness(db, one, http, () => t);
  assert.deepEqual([a.state, a.mayBeClosed, a.cached], ['open', false, false]);
  assert.equal(seenOpts[0], 4000, 'four second timeout');
  assert.equal((await checkLiveness(db, one, http, () => t + 5 * HOUR)).cached, true, 'cached inside six hours');
  assert.equal(net.calls.length, 1);
  assert.equal((await checkLiveness(db, one, http, () => t + 6 * HOUR + 1)).cached, false, 'checked again after six hours');
  const c = await checkLiveness(db, two, http, () => t);
  assert.deepEqual([c.state, c.mayBeClosed], ['closed', true]);

  net.set('jobs/2', status(503));
  t += 10 * HOUR;
  assert.equal((await checkLiveness(db, two, http, () => t)).state, 'unknown', 'a server error never says closed');
  const boom: typeof net.http = async () => { throw new Error('timeout'); };
  const [three] = fromGreenhouse({ jobs: [{ id: 3, title: 'Third', company_name: 'Acme', absolute_url: 'https://x/3' }] }, 'acme');
  assert.equal((await checkLiveness(db, three, boom, () => t)).state, 'unknown', 'a timeout is unknown');
  const [ash] = fromGreenhouse({ jobs: [{ id: 9, title: 'x', company_name: 'A', absolute_url: 'https://x/9' }] }, 'a');
  assert.equal((await checkLiveness(db, { ...ash, source: 'ashby:a' }, boom, () => t)).state, 'unknown');
});

test('GET /api/jobs/:id/liveness: signed-in only, unknown job is 404', async () => {
  const net = fakeNet({ 'v1/boards/acme/jobs/1': status(404) });
  const saved = { ...supplyDeps };
  supplyDeps.http = net.http;
  try {
    const db = openDb(':memory:');
    const [j] = fromGreenhouse({ jobs: [{ id: 1, title: 'Engineer', company_name: 'Acme', absolute_url: 'https://x/1', content: 'Python' }] }, 'acme');
    upsertJob(db, j);
    const app = createApp(db);
    const me = new Client(app);
    assert.equal((await me.req('GET', `/api/jobs/${j.id}/liveness`)).status, 401);
    await me.req('POST', '/api/auth/signup', { email: 'live@example.com', name: 'Live Person', password: 'correct horse', role: 'candidate' });
    const r = await me.req('GET', `/api/jobs/${j.id}/liveness`);
    assert.deepEqual([r.status, r.body.state, r.body.mayBeClosed], [200, 'closed', true]);
    assert.equal((await me.req('GET', '/api/jobs/nope/liveness')).status, 404);
  } finally { Object.assign(supplyDeps, saved); }
});

// ---------------- D5: demo data honesty ----------------

async function withDemo<T>(mode: 'auto' | 'on' | 'off', fn: () => Promise<T> | T): Promise<T> {
  const prev = config.demoData;
  (config as { demoData: string }).demoData = mode;
  try { return await fn(); } finally { (config as { demoData: string }).demoData = prev; }
}

test('HD_DEMO_DATA=auto is on for localhost or non-production, off for a production server on a public host', async () => {
  const env = process.env.NODE_ENV;
  const host = config.host;
  const { demoMode } = await import('./config.ts');
  try {
    await withDemo('auto', () => {
      process.env.NODE_ENV = 'production';
      (config as { host: string }).host = '0.0.0.0';
      assert.equal(demoMode(), false);
      (config as { host: string }).host = '127.0.0.1';
      assert.equal(demoMode(), true);
      (config as { host: string }).host = 'localhost';
      assert.equal(demoMode(), true);
      (config as { host: string }).host = '0.0.0.0';
      process.env.NODE_ENV = 'development';
      assert.equal(demoMode(), true);
    });
    await withDemo('on', () => { process.env.NODE_ENV = 'production'; assert.equal(demoMode(), true); });
    await withDemo('off', () => { process.env.NODE_ENV = 'development'; assert.equal(demoMode(), false); });
  } finally {
    if (env === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = env;
    (config as { host: string }).host = host;
  }
});

test('demo data off: no seed candidates for employers, no seed jobs for candidates, nothing seeded, and /api/health says so', async () => {
  const db = openDb(':memory:');
  await withDemo('on', () => seedDatabase(db));
  await withDemo('off', async () => {
    assert.deepEqual(seedDatabase(openDb(':memory:')), { jobs: 0, candidates: 0 }, 'a fresh database gets no fictional rows');
    assert.equal(repo.candidateRecords(db).length, 0);
    assert.equal(repo.getCandidateRecord(db, 'seed_cand_001'), undefined);
    assert.equal(repo.candidatesByIds(db, ['seed_cand_001', 'seed_cand_002']).length, 0);
    assert.equal(repo.allJobs(db).length, 0);
    assert.equal(repo.getJob(db, 'seed_job_001'), undefined);
    const r = await new Client(createApp(db)).req('GET', '/api/health');
    assert.equal(r.body.demoMode, false);
  });
});

test('demo data on: seed candidates and jobs are flagged isDemo in every shape, real ones are not, and health says demoMode', async () => {
  const db = openDb(':memory:');
  await withDemo('on', async () => {
    seedDatabase(db);
    db.run("INSERT INTO candidates (id, user_id, name, email, source, network_opt_in, profile, updated_at) VALUES ('real1', NULL, 'Real Person', NULL, 'network', 1, ?, 'x')", JSON.stringify(seedCandidates(1)[0].profile));
    const recs = repo.candidateRecords(db);
    assert.equal(recs.filter((c) => c.isDemo).length, 96);
    assert.equal(recs.find((c) => c.id === 'real1')!.isDemo, false);
    const byId = new Map(repo.candidatesByIds(db, ['seed_cand_001', 'real1']).map((c) => [c.id, (c as { isDemo?: boolean }).isDemo]));
    assert.deepEqual([byId.get('seed_cand_001'), byId.get('real1')], [true, false]);
    assert.equal(repo.getJob(db, 'seed_job_001')?.isDemo, true);
    assert.equal(repo.allJobs(db).every((j) => j.isDemo === true), true);
    upsertJob(db, mkJob());
    assert.equal(repo.getJob(db, 'j1')?.isDemo, undefined, 'real jobs carry no demo flag');
    assert.equal((await new Client(createApp(db)).req('GET', '/api/health')).body.demoMode, true);
  });
});

test('96 demo candidates have 96 distinct, realistic names; no surname repeats; seeding again repairs old repeated names', async () => {
  const cands = seedCandidates();
  assert.equal(cands.length, 96);
  assert.equal(new Set(cands.map((c) => c.name)).size, 96);
  assert.equal(new Set(cands.map((c) => c.name.split(' ')[1])).size, 96, 'every surname is different');
  assert.ok(cands.every((c) => /^[A-Z][a-z]+ [A-Z][A-Za-z]+$/.test(c.name)));
  const db = openDb(':memory:');
  await withDemo('on', () => {
    seedDatabase(db);
    db.run("UPDATE candidates SET name = 'Old Repeat' WHERE id = 'seed_cand_005'");
    seedDatabase(db);
    assert.equal(db.get<{ name: string }>("SELECT name FROM candidates WHERE id = 'seed_cand_005'")?.name, cands[4].name);
  });
});
