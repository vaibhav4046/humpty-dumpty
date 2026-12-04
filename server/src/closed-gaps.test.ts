// Nine known gaps closed together: digest frequency, live scanner settings, sign-up enumeration, profile `missing`, vote undo,
// location phrasing, CV preview/apply names, public companies + sitemap + robots, employer invites.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Hono } from 'hono';
import type { CandidateProfile, Job } from '../../shared/types.ts';
import type { AuthEnv } from './auth.ts';
import { createApp } from './app.ts';
import { emptyProfile, interpretTurn } from './brain/profile.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import type { Db } from './db.ts';
import { fakeNet, mkJob, ok, quickPolite } from './ingest-testkit.ts';
import { registerBoard } from './ingest/boards.ts';
import { cycleDue, scanLiveJobs } from './ingest/scan.ts';
import * as repo from './repo.ts';
import { supplyDeps } from './routes/supply.ts';
import { seedDatabase } from './seed.ts';
import { processDueIntros, requestIntro, runCandidateDigest, runRoleDigest } from './services.ts';
import { patchInstanceSettings, patchUserSettings } from './settings.ts';

process.env.HD_LLM = 'off';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 11, 1, 9, 0, 0);

class Client {
  cookie = '';
  lastSetCookie: string | null = null;
  private app: Hono<AuthEnv>;
  constructor(app: Hono<AuthEnv>) { this.app = app; }
  async req(method: string, path: string, json?: unknown): Promise<{ status: number; body: Json; text: string; type: string }> {
    const res = await this.app.request(path, {
      method,
      headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) },
      body: json !== undefined ? JSON.stringify(json) : undefined,
    });
    this.lastSetCookie = res.headers.get('set-cookie');
    if (this.lastSetCookie) this.cookie = this.lastSetCookie.split(';')[0];
    const text = await res.text();
    let body: Json = null;
    try { body = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, body, text, type: res.headers.get('content-type') ?? '' };
  }
}

const SIGNUP = (email: string, role: 'candidate' | 'company' = 'candidate', password = 'correct horse') => ({ email, name: 'Test Person', password, role });

async function signup(app: Hono<AuthEnv>, email: string, role: 'candidate' | 'company' = 'candidate'): Promise<Client> {
  const c = new Client(app);
  assert.equal((await c.req('POST', '/api/auth/signup', SIGNUP(email, role))).status, 200);
  return c;
}

const userId = (db: Db, email: string): string => db.get<{ id: string }>('SELECT id FROM users WHERE email = ?', email)!.id;
const digests = (db: Db, uid: string): number => repo.outboxFor(db, uid).filter((m) => m.kind === 'digest').length;

/** Operator settings write through to `config`; put it back so other tests in this file see the defaults. */
async function keepConfig<T>(fn: () => Promise<T>): Promise<T> {
  const saved = { ...config };
  try { return await fn(); } finally { Object.assign(config, saved); }
}

// ---------------- 1. digest frequency ----------------

const GOOD = ['TypeScript', 'React', 'Node.js', 'GraphQL'];
const fitProfile: CandidateProfile = {
  ...emptyProfile(), headline: 'Frontend engineer', currentTitle: 'Frontend Engineer', yearsExperience: 6, seniority: 'senior',
  skills: GOOD, location: 'London', remotePref: 'remote', goals: ['product engineering'], completeness: 0.8,
};
const fitJob = (id: string): Job => ({
  id, company: `Co ${id}`, title: 'Senior Frontend Engineer', description: 'TypeScript, React, Node.js and GraphQL product engineering.', skills: GOOD, seniority: 'senior',
  location: 'Remote (UK)', remote: 'remote', salaryMin: 90000, salaryMax: 120000, currency: 'GBP', source: 'greenhouse:acme', url: 'https://boards.greenhouse.io/acme/jobs/1', postedAt: new Date(T0 - 3 * DAY).toISOString(),
});

test('candidate digest: daily is at most one a day, weekly at most one in 7 days, off none; force bypasses', async () => {
  const db = openDb(':memory:');
  const app = createApp(db);
  await signup(app, 'dig@example.com');
  const id = userId(db, 'dig@example.com');
  const user = { id, email: 'dig@example.com', name: 'Test Person', role: 'candidate' as const };
  repo.saveProfile(db, id, fitProfile);
  for (let i = 0; i < 12; i++) repo.upsertJob(db, fitJob(`f${i}`));

  assert.ok((await runCandidateDigest(db, user, false, T0)) > 0, 'precondition: there are matches to report');
  assert.equal(await runCandidateDigest(db, user, false, T0 + 2 * HOUR), 0, 'daily: a second run the same day sends nothing');
  assert.equal(digests(db, id), 1);
  assert.ok((await runCandidateDigest(db, user, false, T0 + 25 * HOUR)) > 0, 'daily: the next day sends again');

  patchUserSettings(db, id, { notifications: { digest: 'weekly' } }, { emailAvailable: false });
  assert.equal(await runCandidateDigest(db, user, false, T0 + 3 * DAY), 0, 'weekly: two days after the last one is too soon');
  assert.equal(digests(db, id), 2);
  assert.ok((await runCandidateDigest(db, user, true, T0 + 3 * DAY)) > 0, 'force (the "send me one now" button) bypasses the gap');
  assert.ok((await runCandidateDigest(db, user, false, T0 + 11 * DAY)) > 0, 'weekly: a week later sends again');

  patchUserSettings(db, id, { notifications: { digest: 'off' } }, { emailAvailable: false });
  assert.equal(await runCandidateDigest(db, user, false, T0 + 60 * DAY), 0, 'off: never');
});

test('role digest: weekly means at most one per role in 7 days; force bypasses', async () => {
  const db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  const boss = await signup(app, 'boss@example.com', 'company');
  const role = (await boss.req('POST', '/api/dumpty/roles', { title: 'Backend Engineer', company: 'Crumb AI' })).body.role;
  await boss.req('POST', '/api/dumpty/chat', { roleId: role.id, text: 'We are hiring a senior backend engineer.\n- Must have 5+ years of backend experience in Go\n- Has scaled PostgreSQL in production\n- Experience with Kafka\nLondon, hybrid. £100-140k.' });
  const id = userId(db, 'boss@example.com');
  const owner = { id, email: 'boss@example.com', name: 'Test Person', role: 'company' as const };
  const again = (): void => db.run('DELETE FROM kv WHERE k = ?', `digest_cands:${role.id}`); // isolate the frequency rule from "already told you about them"

  patchUserSettings(db, id, { notifications: { digest: 'weekly', minFit: 'Good' } }, { emailAvailable: false });
  assert.ok((await runRoleDigest(db, owner, role.id, false, T0)) > 0, 'precondition: this role has candidates to report');
  again();
  assert.equal(await runRoleDigest(db, owner, role.id, false, T0 + 3 * DAY), 0, 'weekly: too soon');
  assert.ok((await runRoleDigest(db, owner, role.id, true, T0 + 3 * DAY)) > 0, 'force bypasses');
  again();
  assert.ok((await runRoleDigest(db, owner, role.id, false, T0 + 11 * DAY)) > 0, 'a week after the last one');
  again();
  patchUserSettings(db, id, { notifications: { digest: 'daily' } }, { emailAvailable: false });
  assert.equal(await runRoleDigest(db, owner, role.id, false, T0 + 11 * DAY + 2 * HOUR), 0, 'daily: same day');
  assert.ok((await runRoleDigest(db, owner, role.id, false, T0 + 12 * DAY + 2 * HOUR)) > 0, 'daily: next day');
});

// ---------------- 2. scanner reads the operator settings live ----------------

const ghBody = { jobs: [{ id: 1, title: 'Engineer', company_name: 'Acme', location: { name: 'Berlin' }, absolute_url: 'https://boards.greenhouse.io/acme/jobs/1', first_published: '2026-11-01T00:00:00Z', content: 'Python' }] };

test('scanner: a source switched off by the operator is not fetched on the next scan, and comes back when switched on (no restart)', async () => {
  await keepConfig(async () => {
    (config as { boardsFile: string }).boardsFile = '';
    const db = openDb(':memory:');
    registerBoard(db, { provider: 'greenhouse', token: 'acme' }, 'seed');
    const net = fakeNet({ 'boards-api.greenhouse.io': ok(ghBody), 'remotive.com': ok({ jobs: [] }), 'arbeitnow.com': ok({ data: [] }), 'jobicy.com': ok({ jobs: [] }) });
    const polite = quickPolite(net.http);

    patchInstanceSettings(db, { enabledSources: ['arbeitnow'] });
    const first = await scanLiveJobs(db, { polite, now: () => T0 });
    assert.deepEqual(first.map((r) => r.source), ['arbeitnow']);
    assert.equal(net.callsTo('remotive.com') + net.callsTo('jobicy.com') + net.callsTo('greenhouse.io'), 0, 'switched-off sources are never requested');
    assert.equal(net.callsTo('arbeitnow.com'), 1);

    patchInstanceSettings(db, { enabledSources: ['arbeitnow', 'remotive', 'boards'] });
    await scanLiveJobs(db, { polite, now: () => T0 + 2 * HOUR });
    assert.equal(net.callsTo('remotive.com'), 1, 'switched back on: fetched by the very next scan');
    assert.equal(net.callsTo('greenhouse.io'), 1, 'boards too');
    assert.equal(net.callsTo('jobicy.com'), 0, 'still off');
  });
});

test('scanner: the cadence is read on every tick, so a new scanEveryHours applies without a restart', async () => {
  await keepConfig(async () => {
    const db = openDb(':memory:');
    patchInstanceSettings(db, { scanEveryHours: 24 });
    assert.equal(cycleDue(db, T0, T0 + 2 * HOUR), false, '24-hour cadence: not due after 2 hours');
    patchInstanceSettings(db, { scanEveryHours: 1 });
    assert.equal(cycleDue(db, T0, T0 + 2 * HOUR), true, 'changed to hourly: due now');
    patchInstanceSettings(db, { scanEveryHours: 0 });
    assert.equal(cycleDue(db, T0, T0 + 500 * HOUR), false, '0 switches the regular cycle off');
    patchInstanceSettings(db, { scanEveryHours: 1, enabledSources: [] });
    assert.equal(cycleDue(db, T0, T0 + 2 * HOUR), false, 'no source enabled: nothing to scan');
  });
});

// ---------------- 3. sign-up does not reveal whether an email has an account (when mail is configured) ----------------

const verifyToken = (db: Db, email: string): string => {
  const m = db.get<{ body: string }>("SELECT body FROM outbox WHERE to_addr = ? AND body LIKE '%/verify?token=%' ORDER BY rowid DESC LIMIT 1", email);
  return /token=([a-f0-9]{64})/.exec(m?.body ?? '')?.[1] ?? '';
};

test('sign-up with mail configured: the same answer and no session whether or not the email has an account; the owner gets a note', async () => {
  await keepConfig(async () => {
    config.smtpUrl = 'smtp://127.0.0.1:1';
    const db = openDb(':memory:');
    const app = createApp(db);

    const ana = new Client(app);
    const fresh = await ana.req('POST', '/api/auth/signup', SIGNUP('ana@real.dev'));
    assert.equal(fresh.status, 200);
    assert.equal(ana.lastSetCookie, null, 'no session before the email is confirmed');
    assert.equal((await ana.req('GET', '/api/me')).body.user, null);
    assert.equal((await ana.req('POST', '/api/auth/login', { email: 'ana@real.dev', password: 'correct horse' })).status, 401, 'cannot log in before confirming (otherwise sign-up then log-in would reveal a new address)');

    const token = verifyToken(db, 'ana@real.dev');
    assert.ok(token, 'a confirmation link was mailed');
    assert.equal((await ana.req('POST', '/api/auth/verify', { token })).status, 200);
    assert.equal((await ana.req('POST', '/api/auth/login', { email: 'ana@real.dev', password: 'correct horse' })).status, 200, 'confirmed: log-in works');

    const stranger = new Client(app);
    const dup = await stranger.req('POST', '/api/auth/signup', SIGNUP('ana@real.dev', 'candidate', 'another password'));
    const other = await new Client(app).req('POST', '/api/auth/signup', SIGNUP('new@real.dev', 'candidate', 'another password'));
    assert.equal(dup.status, 200);
    assert.deepEqual(dup.body, other.body, 'an existing address and a new one get the identical answer');
    assert.deepEqual(dup.body, fresh.body);
    assert.equal(stranger.lastSetCookie, null);
    assert.equal(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE email = 'ana@real.dev'")!.n, 1);
    assert.equal((await stranger.req('POST', '/api/auth/login', { email: 'ana@real.dev', password: 'another password' })).status, 401, 'the existing account keeps its password');
    assert.equal((await stranger.req('POST', '/api/auth/login', { email: 'new@real.dev', password: 'another password' })).status, 401, 'and the new one is not usable yet: both look the same');
    const note = db.get<{ subject: string; body: string }>("SELECT subject, body FROM outbox WHERE to_addr = 'ana@real.dev' ORDER BY rowid DESC LIMIT 1")!;
    assert.match(note.subject, /already have an account/i);
    assert.match(note.body, /\/login/);
  });
});

test('sign-up with mail configured: an address that was never confirmed is replaced by the newest sign-up', async () => {
  await keepConfig(async () => {
    config.smtpUrl = 'smtp://127.0.0.1:1';
    const db = openDb(':memory:');
    const app = createApp(db);
    const c = new Client(app);
    await c.req('POST', '/api/auth/signup', SIGNUP('sam@real.dev', 'candidate', 'first password'));
    const stale = verifyToken(db, 'sam@real.dev');
    assert.equal((await c.req('POST', '/api/auth/signup', SIGNUP('sam@real.dev', 'company', 'second password'))).status, 200);
    assert.equal((await c.req('POST', '/api/auth/verify', { token: stale })).status, 400, 'the older link died with the older sign-up');
    assert.equal((await c.req('POST', '/api/auth/verify', { token: verifyToken(db, 'sam@real.dev') })).status, 200);
    assert.equal((await c.req('POST', '/api/auth/login', { email: 'sam@real.dev', password: 'first password' })).status, 401);
    const li = await c.req('POST', '/api/auth/login', { email: 'sam@real.dev', password: 'second password' });
    assert.equal(li.status, 200);
    assert.equal(li.body.user.role, 'company');
  });
});

test('sign-up without mail keeps the 409 and the instant session (nobody could read a note or a link)', async () => {
  const app = createApp(openDb(':memory:'));
  const a = new Client(app);
  const first = await a.req('POST', '/api/auth/signup', SIGNUP('dup@example.com'));
  assert.equal(first.body.user.verified, true);
  assert.ok(a.lastSetCookie);
  assert.equal((await new Client(app).req('POST', '/api/auth/signup', SIGNUP('dup@example.com'))).status, 409);
});

// ---------------- 4. GET /api/humpty/profile says what is still missing ----------------

test('GET /api/humpty/profile lists the fields still missing', async () => {
  const db = openDb(':memory:');
  const app = createApp(db);
  const me = await signup(app, 'p@example.com');
  const empty = (await me.req('GET', '/api/humpty/profile')).body;
  assert.deepEqual(empty.missing, ['role', 'years', 'skills', 'goals', 'where', 'salary', 'dealbreakers', 'openness']);
  repo.saveProfile(db, userId(db, 'p@example.com'), { ...emptyProfile(), currentTitle: 'Engineer', location: 'Leeds', skills: ['Go', 'Python', 'AWS'] });
  const some = (await me.req('GET', '/api/humpty/profile')).body;
  assert.deepEqual(some.missing, ['years', 'goals', 'salary', 'dealbreakers', 'openness']);
  assert.equal(some.profile.location, 'Leeds', 'the rest of the shape is unchanged');
});

// ---------------- 5. undoing a vote removes its learning signal ----------------

test('vote 0 after a down-vote removes the vote_down signal; switching a vote leaves only the latest', async () => {
  const db = openDb(':memory:');
  const app = createApp(db);
  const me = await signup(app, 'v@example.com');
  const id = userId(db, 'v@example.com');
  repo.upsertJob(db, mkJob({ id: 'j1' }));
  repo.upsertJob(db, mkJob({ id: 'j2', title: 'Data Engineer' }));
  const kinds = (job: string): string[] => db.all<{ kind: string }>('SELECT kind FROM signals WHERE user_id = ? AND subject_id = ? ORDER BY rowid', id, job).map((r) => r.kind);

  await me.req('POST', '/api/humpty/jobs/j1/vote', { vote: -1 });
  await me.req('POST', '/api/humpty/jobs/j2/vote', { vote: -1 });
  assert.deepEqual(kinds('j1'), ['vote_down']);
  assert.equal((await me.req('POST', '/api/humpty/jobs/j1/vote', { vote: 0 })).status, 200);
  assert.deepEqual(kinds('j1'), [], 'the undone vote no longer teaches the ranking');
  assert.deepEqual(kinds('j2'), ['vote_down'], 'other jobs are untouched');

  await me.req('POST', '/api/humpty/jobs/j2/vote', { vote: 1 });
  assert.deepEqual(kinds('j2'), ['vote_up'], 'a changed mind is one signal, not two that contradict');
});

// ---------------- 6. "I am a backend engineer in Leeds" ----------------

test('location is read from "<title> in <city>" phrasings, not only "based in"', () => {
  const loc = (t: string): string | undefined => interpretTurn(t, null, emptyProfile()).patch.location;
  assert.equal(loc('I am a backend engineer in Leeds'), 'Leeds');
  assert.equal(loc('Backend engineer in Leeds, 6 years'), 'Leeds');
  assert.equal(loc('I work as a designer in Berlin'), 'Berlin');
  assert.equal(loc('Senior data engineer based in Manchester'), 'Manchester');
  assert.equal(loc('Would relocate to Leeds for the right backend engineer role'), undefined, 'a place to move to is not home');
  assert.equal(loc('Backend engineer roles in Leeds look thin'), undefined, 'talking about jobs somewhere is not home');
});

// ---------------- 7. CV preview and apply use the same skill names ----------------

const CV = `Ada Example
Backend engineer who ships.

EXPERIENCE
Senior QA Engineer, Lantern Pay          Mar 2021 – Present
- Wrote the end to end suite

Skills: Playwright, TypeScript, Salesforce, Jest`;

test('CV: every skill the preview shows is stored under exactly that name on apply', async () => {
  const db = openDb(':memory:');
  const app = createApp(db);
  const me = await signup(app, 'cv@example.com');
  const prev = await me.req('POST', '/api/humpty/cv', { text: CV, apply: false });
  assert.equal(prev.status, 200);
  const shown = (prev.body.found.find((f: Json) => f.field === 'Skills').value as string).split(', ');
  assert.ok(shown.includes('Playwright'), `preview: ${shown}`);
  const done = await me.req('POST', '/api/humpty/cv', { text: CV, apply: true });
  assert.deepEqual(done.body.found, prev.body.found, 'apply reports what the preview reported');
  for (const s of shown) assert.ok(done.body.profile.skills.includes(s), `"${s}" was previewed but stored as ${done.body.profile.skills}`);
});

// ---------------- 8. public companies, one public job, sitemap, robots ----------------

function supply(db: Db): void {
  repo.upsertJob(db, mkJob({ id: 'gh:acme:1', company: 'Acme', title: 'Backend Engineer' }));
  repo.upsertJob(db, mkJob({ id: 'gh:acme:2', company: 'Acme', title: 'Data & ML Engineer' }));
  repo.upsertJob(db, mkJob({ id: 'lv:zeta:1', company: 'Zeta <Labs>', title: 'Designer', source: 'lever:zeta' }));
  repo.upsertJob(db, mkJob({ id: 'gh:acme:gone', company: 'Acme', title: 'Old Role' }));
  db.run("UPDATE jobs SET status = 'closed' WHERE id = 'gh:acme:gone'");
  repo.upsertJob(db, mkJob({ id: 'remotive:9', company: 'Aggregated Co', title: 'Writer', source: 'remotive' }));
  repo.upsertJob(db, mkJob({ id: 'seed:1', company: 'Demo Co', title: 'Fictional', source: 'seed' }));
}

test('GET /api/public/companies: name, open job count and claimed flag, employer-sourced open roles only', async () => {
  const db = openDb(':memory:');
  supply(db);
  db.run("UPDATE jobs SET claimed_by = 'u_x' WHERE source = 'lever:zeta'");
  const anon = new Client(createApp(db));
  const r = await anon.req('GET', '/api/public/companies');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { companies: [{ name: 'Acme', openJobs: 2, claimed: false }, { name: 'Zeta <Labs>', openJobs: 1, claimed: true }], total: 2 });
  assert.deepEqual((await anon.req('GET', '/api/public/companies?q=zet')).body.companies.map((c: Json) => c.name), ['Zeta <Labs>']);

  const one = await anon.req('GET', `/api/public/jobs/${encodeURIComponent('gh:acme:1')}`);
  assert.equal(one.status, 200);
  assert.equal(one.body.job.title, 'Backend Engineer');
  assert.equal(one.body.job.description, undefined, 'the guest view carries the excerpt only');
  for (const id of ['gh:acme:gone', 'remotive:9', 'seed:1', 'nope']) assert.equal((await anon.req('GET', `/api/public/jobs/${encodeURIComponent(id)}`)).status, 404, id);
});

test('GET /sitemap.xml and /robots.txt: landing, /jobs, each public job and each company, on the public URL', async () => {
  await keepConfig(async () => {
    config.publicUrl = 'https://jobs.example.org';
    const db = openDb(':memory:');
    supply(db);
    const anon = new Client(createApp(db));
    const sm = await anon.req('GET', '/sitemap.xml');
    assert.equal(sm.status, 200);
    assert.match(sm.type, /xml/);
    const locs = [...sm.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    assert.deepEqual(locs.slice(0, 2), ['https://jobs.example.org/', 'https://jobs.example.org/jobs']);
    assert.ok(locs.includes('https://jobs.example.org/jobs/gh%3Aacme%3A1'));
    assert.ok(locs.includes('https://jobs.example.org/jobs?q=Acme'));
    assert.ok(locs.includes('https://jobs.example.org/jobs?q=Zeta%20%3CLabs%3E'), `escaped company: ${locs}`);
    assert.equal(locs.length, 2 + 3 + 2, 'closed, aggregator and demo rows are left out');
    assert.doesNotMatch(sm.text, /gone|remotive|seed/);

    for (let i = 0; i < 5100; i++) db.run("INSERT INTO jobs (id, source, data, created_at) VALUES (?, 'greenhouse:big', ?, ?)", `big:${i}`, JSON.stringify(mkJob({ id: `big:${i}`, company: 'Big', source: 'greenhouse:big' })), '2026-11-01T00:00:00Z');
    const capped = (await anon.req('GET', '/sitemap.xml')).text;
    assert.equal([...capped.matchAll(/<loc>/g)].length, 5000, 'never more than 5000 URLs');

    const rb = await anon.req('GET', '/robots.txt');
    assert.equal(rb.status, 200);
    assert.match(rb.type, /text\/plain/);
    assert.match(rb.text, /^Sitemap: https:\/\/jobs\.example\.org\/sitemap\.xml$/m);
    assert.match(rb.text, /^Allow: \/api\/public\/$/m);
    assert.match(rb.text, /^Disallow: \/api\/$/m);
  });
});

// ---------------- 9. employer invites ----------------

test('invites: any signed-in person gets a link for a company with public roles; nothing is emailed; the token resolves publicly', async () => {
  await keepConfig(async () => {
    config.publicUrl = 'https://jobs.example.org';
    const db = openDb(':memory:');
    supply(db);
    const app = createApp(db);
    const anon = new Client(app);
    assert.equal((await anon.req('POST', '/api/dumpty/invites', { company: 'Acme' })).status, 401);

    const cand = await signup(app, 'cand@example.com', 'candidate');
    const mailsBefore = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM outbox')!.n;
    const made = await cand.req('POST', '/api/dumpty/invites', { company: ' acme ' });
    assert.equal(made.status, 200);
    assert.equal(made.body.company, 'Acme');
    assert.deepEqual(made.body.boardIds, ['greenhouse:acme']);
    assert.match(made.body.link, /^https:\/\/jobs\.example\.org\/join\?invite=[a-f0-9]{64}$/);
    assert.ok(Date.parse(made.body.expiresAt) > Date.now());
    assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM outbox')!.n, mailsBefore, 'no email is ever sent for an invite');
    const token = made.body.link.split('invite=')[1] as string;
    assert.ok(!JSON.stringify(db.all('SELECT k, v FROM kv')).includes(token), 'only a hash of the token is stored');

    assert.deepEqual((await anon.req('GET', `/api/public/invites/${token}`)).body, { company: 'Acme', boardIds: ['greenhouse:acme'] });
    assert.deepEqual((await anon.req('GET', `/api/public/invites/${token}`)).body, { company: 'Acme', boardIds: ['greenhouse:acme'] }, 'reading it does not use it up (previews, refresh)');
    assert.equal((await anon.req('GET', `/api/public/invites/${'0'.repeat(64)}`)).status, 404);
    assert.equal((await cand.req('POST', '/api/dumpty/invites', { company: 'Nobody Inc' })).status, 404, 'only companies whose public roles are already here');
    assert.equal((await cand.req('POST', '/api/dumpty/invites', { company: 'Aggregated Co' })).status, 404, 'aggregator rows are not public supply');

    // one-time: adopting the board through the invite uses it up
    const saved = { ...supplyDeps };
    const net = fakeNet({ 'v1/boards/acme/': ok(ghBody) });
    Object.assign(supplyDeps, { http: net.http, polite: quickPolite(net.http), guard: async () => true });
    try {
      const boss = await signup(app, 'boss@acme.example', 'company');
      assert.equal((await boss.req('POST', '/api/boards/adopt', { provider: 'greenhouse', token: 'acme', domain: 'acme.example', invite: token })).status, 200);
    } finally { Object.assign(supplyDeps, saved); }
    assert.equal((await anon.req('GET', `/api/public/invites/${token}`)).status, 404, 'used');

    const boss2 = await signup(app, 'other@example.com', 'company');
    let last = 200;
    for (let i = 0; i < 11; i++) last = (await boss2.req('POST', '/api/dumpty/invites', { company: 'Acme' })).status;
    assert.equal(last, 429, 'ten a day per person');
  });
});

// ---------------- follow-ups from the web side ----------------

test('GET /api/dumpty/companies carries the company id the claim endpoints take (null for a group that is only a role name)', async () => {
  const saved = { ...supplyDeps };
  const net = fakeNet({ 'v1/boards/acme/': ok(ghBody) });
  Object.assign(supplyDeps, { http: net.http, polite: quickPolite(net.http), guard: async () => true });
  try {
    const db = openDb(':memory:');
    const app = createApp(db);
    const boss = await signup(app, 'boss@example.com', 'company');
    const adopt = await boss.req('POST', '/api/boards/adopt', { provider: 'greenhouse', token: 'acme', domain: 'acme.example' });
    await boss.req('POST', '/api/dumpty/roles', { title: 'Designer', company: 'Side Project Ltd' });
    const list = (await boss.req('GET', '/api/dumpty/companies')).body.companies as Json[];
    const acme = list.find((c) => c.name === 'Acme');
    assert.equal(acme.id, adopt.body.company.id);
    assert.equal((await boss.req('POST', `/api/companies/${acme.id}/claim`, {})).status, 200, 'the id works on the claim endpoint as it is');
    assert.equal(list.find((c) => c.name === 'Side Project Ltd').id, null);
  } finally { Object.assign(supplyDeps, saved); }
});

test('a demo candidate contact email has no spaces in it', async () => {
  const db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  const boss = await signup(app, 'pipe@example.com', 'company');
  const role = (await boss.req('POST', '/api/dumpty/roles', { title: 'Backend Engineer', company: 'Crumb AI' })).body.role;
  await boss.req('POST', '/api/dumpty/chat', { roleId: role.id, text: 'We are hiring a senior backend engineer.\n- Must have 5+ years of backend experience in Go\n- Has scaled PostgreSQL in production\n- Experience with Kafka\nLondon, hybrid. £100-140k.' });
  const cands = (await boss.req('GET', `/api/dumpty/roles/${role.id}/candidates`)).body.candidates as Json[];
  const owner = { id: userId(db, 'pipe@example.com'), email: 'pipe@example.com', name: 'Test Person', role: 'company' as const };
  for (const c of cands.slice(0, 8)) await requestIntro(db, owner, role.id, c.candidateId);
  await processDueIntros(db, Date.now() + 60_000);
  const made = (await boss.req('GET', `/api/dumpty/roles/${role.id}/pipeline/board`)).body.stages.intro_made as Json[];
  assert.ok(made.length > 0, 'precondition: a simulated candidate said yes');
  for (const i of made) assert.match(i.contact.email, /^[a-z0-9.'-]+@demo\.invalid$/, i.contact.email);
});

test('with no place on file, one city named in passing becomes the place; two cities or a known place do not', async () => {
  const { interpretTurn, emptyProfile } = await import('./brain/profile.ts');
  const read = (t: string, loc = ''): string | undefined => interpretTurn(t, null, { ...emptyProfile(), location: loc }).patch.location;
  assert.equal(read('Looking for backend engineer roles in Leeds'), 'Leeds');
  assert.equal(read('Frontend dev here, 3 years with React and TypeScript in Manchester.'), 'Manchester');
  assert.equal(read('Junior iOS developer, one year of Swift, London.'), 'London');
  assert.equal(read('Open to roles in Leeds or Manchester'), undefined);
  assert.equal(read('Looking for roles in Leeds', 'Bristol'), undefined);
});
