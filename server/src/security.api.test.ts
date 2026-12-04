import test from 'node:test';
import assert from 'node:assert/strict';
import type { Hono } from 'hono';
import type { AuthEnv } from './auth.ts';
import { createApp } from './app.ts';
import { openDb } from './db.ts';
import { INTROS_PER_DAY } from './routes/dumpty.ts';
import { seedDatabase } from './seed.ts';

process.env.HD_LLM = 'off';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
class Client {
  cookie = '';
  app: Hono<AuthEnv>;
  constructor(app: Hono<AuthEnv>) { this.app = app; }
  async req(method: string, path: string, json?: unknown): Promise<{ status: number; body: Json }> {
    const res = await this.app.request(path, { method, headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) }, body: json !== undefined ? JSON.stringify(json) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const text = await res.text();
    let body: Json = null;
    try { body = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, body };
  }
}

const BRIEF = {
  roleTitle: 'Senior Backend Engineer', roleSummary: 'Own our payments backend.', seniority: 'senior',
  criteria: [{ id: 'c1', label: 'Go', weight: 4, must: true }], skills: ['Go', 'PostgreSQL'], location: 'London', remote: 'hybrid', salaryMin: 90000, salaryMax: 120000, currency: 'GBP',
  pitch: 'Small team, hybrid in London.',
};

async function setup() {
  const db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  const owner = new Client(app);
  const other = new Client(app);
  await owner.req('POST', '/api/auth/signup', { email: 'owner@example.com', name: 'Olive Owner', password: 'correct horse', role: 'company' });
  await other.req('POST', '/api/auth/signup', { email: 'other@example.com', name: 'Otto Other', password: 'correct horse', role: 'company' });
  const role = (await owner.req('POST', '/api/dumpty/roles', { title: 'Senior Backend Engineer', company: 'Owner Ltd' })).body.role;
  await owner.req('PUT', `/api/dumpty/roles/${role.id}/brief`, BRIEF);
  return { db, owner, other, role };
}

test("another employer cannot trigger a digest of someone else's role (it would mail them its candidates)", async () => {
  const { db, owner, other, role } = await setup();
  const res = await other.req('POST', `/api/dumpty/roles/${role.id}/digest`, {});
  assert.equal(res.status, 404);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM outbox WHERE kind = 'digest'")?.n, 0, 'nothing was written');
  assert.equal(db.kvGet(`digest_cands:${role.id}`), undefined, "the owner's digest bookkeeping was not touched");
  const mine = await owner.req('POST', `/api/dumpty/roles/${role.id}/digest`, {});
  assert.equal(mine.status, 200);
  assert.ok(mine.body.sent > 0, 'the owner still gets their own digest');
});

test('an employer account has a daily cap on intro requests', async () => {
  const { owner, role } = await setup();
  const cands = (await owner.req('GET', `/api/dumpty/roles/${role.id}/candidates`)).body.candidates as Array<{ candidateId: string }>;
  assert.ok(cands.length > 5);
  let ok = 0;
  let status = 200;
  for (let i = 0; i < INTROS_PER_DAY + 2 && status !== 429; i++) {
    status = (await owner.req('POST', `/api/dumpty/roles/${role.id}/candidates/${cands[i % cands.length].candidateId}/intro`, {})).status;
    if (status === 200) ok++;
  }
  assert.equal(status, 429);
  assert.equal(ok, INTROS_PER_DAY);
});
