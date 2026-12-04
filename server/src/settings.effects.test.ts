// Settings that used to be stored but did nothing (feed.exploration, feed.hideOlderThanDays, hiring.blindFirst) and the admin-only instance actions.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Hono } from 'hono';
import type { Job } from '../../shared/types.ts';
import { createApp } from './app.ts';
import type { AuthEnv } from './auth.ts';
import { emptyProfile } from './brain/profile.ts';
import { openDb } from './db.ts';
import type { Db } from './db.ts';
import * as repo from './repo.ts';

process.env.HD_LLM = 'off';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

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

async function signup(app: Hono<AuthEnv>, email: string, role: 'candidate' | 'company'): Promise<Client> {
  const c = new Client(app);
  assert.equal((await c.req('POST', '/api/auth/signup', { email, name: 'Test Person', password: 'correct horse', role })).status, 200);
  return c;
}

// ---------------- admin-only instance actions ----------------

test('POST /api/admin/reprobe and /api/digest/run are for the server admin only', async () => {
  const db = openDb(':memory:');
  const app = createApp(db);
  const admin = await signup(app, 'first@example.com', 'candidate'); // the first account is the admin
  const user = await signup(app, 'second@example.com', 'candidate');
  const anon = new Client(app);
  for (const path of ['/api/admin/reprobe', '/api/digest/run']) {
    assert.equal((await anon.req('POST', path, {})).status, 401, `${path} anonymous`);
    assert.equal((await user.req('POST', path, {})).status, 403, `${path} ordinary user`);
    assert.equal((await admin.req('POST', path, {})).status, 200, `${path} admin`);
  }
});

// ---------------- feed settings reach Explore ----------------

const HOUR = 3_600_000;
const GOOD = ['TypeScript', 'React', 'Node.js', 'GraphQL'];
const mkJob = (id: string, skills: string[], over: Partial<Job> = {}): Job => ({
  id, company: `Co ${id}`, title: `Role ${id}`, description: `Work on ${skills.join(' and ')}`, skills, seniority: 'senior', location: 'Remote (UK)', remote: 'remote',
  salaryMin: 90000, salaryMax: 120000, currency: 'GBP', source: 'seed', url: '', postedAt: new Date(Date.now() - 3 * 24 * HOUR).toISOString(), ...over,
});

async function candidateWithJobs(): Promise<{ db: Db; me: Client }> {
  const db = openDb(':memory:');
  const app = createApp(db);
  const me = await signup(app, 'explore@example.com', 'candidate');
  const userId = db.get<{ id: string }>("SELECT id FROM users WHERE email = 'explore@example.com'")!.id;
  repo.getOrCreateCandidate(db, { id: userId, email: 'explore@example.com', name: 'Test Person', role: 'candidate' });
  repo.saveProfile(db, userId, {
    ...emptyProfile(), headline: 'Frontend engineer', currentTitle: 'Frontend Engineer', yearsExperience: 6, seniority: 'senior',
    skills: GOOD, location: 'London', remotePref: 'remote', goals: ['product engineering'], completeness: 0.8,
  });
  repo.upsertJob(db, mkJob('good1', GOOD));
  repo.upsertJob(db, mkJob('goodOld', GOOD, { postedAt: new Date(Date.now() - 400 * 24 * HOUR).toISOString() }));
  for (let i = 0; i < 6; i++) repo.upsertJob(db, mkJob(`cobol${i}`, ['Cobol', 'Fortran'], { title: `Mainframe Operator ${i}` }));
  return { db, me };
}

const ids = (items: Json[]): string[] => items.map((i) => i.job.id);

test('feed.exploration: off keeps the feed on-profile; on mixes a few off-profile roles in, marked', async () => {
  const { me } = await candidateWithJobs();
  assert.equal((await me.req('PATCH', '/api/settings', { feed: { exploration: false } })).status, 200);
  const off = (await me.req('GET', '/api/humpty/feed')).body;
  assert.ok(ids(off.top).includes('good1'));
  assert.ok(!ids(off.top).some((id) => id.startsWith('cobol')), 'nothing off-profile when exploration is off');
  assert.ok(off.top.every((i: Json) => !i.exploration));

  assert.equal((await me.req('PATCH', '/api/settings', { feed: { exploration: true } })).status, 200);
  const on = (await me.req('GET', '/api/humpty/feed')).body;
  const explored = on.top.filter((i: Json) => i.exploration);
  assert.ok(explored.length >= 1 && explored.length <= 3, `explored ${explored.length}`);
  assert.ok(explored.every((i: Json) => i.job.id.startsWith('cobol')));
  assert.ok(on.top.findIndex((i: Json) => i.exploration) > 0, 'the best match is still first');
  assert.ok(ids(on.top).includes('good1'));
  assert.ok(!on.recent.some((i: Json) => i.exploration), 'the recent list stays on-profile');
  assert.deepEqual(ids((await me.req('GET', '/api/humpty/feed')).body.top), ids(on.top), 'the same picks on reload');
});

test('feed.hideOlderThanDays applies in Explore: feed, search and home; tracked roles and direct links stay', async () => {
  const { me } = await candidateWithJobs();
  assert.equal((await me.req('PATCH', '/api/settings', { feed: { exploration: false } })).status, 200);
  const seen = async () => {
    const feed = (await me.req('GET', '/api/humpty/feed')).body;
    const jobs = (await me.req('GET', '/api/humpty/jobs')).body;
    const home = (await me.req('GET', '/api/humpty/home')).body;
    return { feed: ids([...feed.top, ...feed.recent]), jobs: ids(jobs.items), home: ids(home.topPicks) };
  };
  const all = await seen();
  assert.ok(all.feed.includes('goodOld') && all.jobs.includes('goodOld') && all.home.includes('goodOld'), JSON.stringify(all));

  assert.equal((await me.req('PATCH', '/api/settings', { feed: { hideOlderThanDays: 30 } })).status, 200);
  const fresh = await seen();
  assert.ok(fresh.feed.includes('good1') && fresh.jobs.includes('good1'));
  assert.ok(!fresh.feed.includes('goodOld') && !fresh.jobs.includes('goodOld') && !fresh.home.includes('goodOld'), JSON.stringify(fresh));
  assert.equal((await me.req('GET', '/api/humpty/jobs/goodOld')).status, 200, 'an old link still opens');

  assert.equal((await me.req('PUT', '/api/humpty/tracker/goodOld', { status: 'applied' })).status, 200);
  assert.ok((await seen()).feed.includes('goodOld'), 'a role you track stays visible');
});

// ---------------- hiring.blindFirst ----------------

test('hiring.blindFirst sets the blind flag of new roles; the per-role switch still wins', async () => {
  const db = openDb(':memory:');
  const app = createApp(db);
  const boss = await signup(app, 'blind@example.com', 'company');
  const make = async () => (await boss.req('POST', '/api/dumpty/roles', { title: 'Engineer', company: 'Acme' })).body.role;
  assert.equal((await make()).blind, true, 'default: new roles are blind');
  assert.equal((await boss.req('PATCH', '/api/settings', { hiring: { blindFirst: false } })).status, 200);
  const open = await make();
  assert.equal(open.blind, false);
  assert.equal((await boss.req('PATCH', `/api/dumpty/roles/${open.id}`, { blind: true })).body.blind, true, 'per-role override wins');
  assert.equal((await boss.req('PATCH', '/api/settings', { hiring: { blindFirst: true } })).status, 200);
  const blind = await make();
  assert.equal(blind.blind, true);
  assert.equal((await boss.req('PATCH', `/api/dumpty/roles/${blind.id}`, { blind: false })).body.blind, false);
  assert.equal((await make()).blind, true);
});
