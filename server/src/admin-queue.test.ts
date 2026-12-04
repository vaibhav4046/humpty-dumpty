// Admin approval queue for board adoptions the domain name check refuses.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Hono } from 'hono';
import type { AuthEnv } from './auth.ts';
import { createApp } from './app.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { fakeNet, ok, quickPolite } from './ingest-testkit.ts';
import * as repo from './repo.ts';
import { supplyDeps } from './routes/supply.ts';

process.env.HD_LLM = 'off';
config.trustProxy = true;
let ipSeq = 100;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
class Client {
  cookie = '';
  private ip = `10.9.${ipSeq++}.1`;
  private app: Hono<AuthEnv>;
  constructor(app: Hono<AuthEnv>) { this.app = app; }
  async req(method: string, path: string, json?: unknown): Promise<{ status: number; body: Json }> {
    const res = await this.app.request(path, {
      method, headers: { 'x-forwarded-for': this.ip, ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) },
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

const ghBody = { jobs: [{ id: 1, title: 'Engineer', company_name: 'Acme', location: { name: 'Berlin' }, absolute_url: 'https://boards.greenhouse.io/acme/jobs/1', first_published: '2026-11-01T00:00:00Z', content: 'Python' }] };

async function withBoard<T>(fn: (o: { db: ReturnType<typeof openDb>; app: Hono<AuthEnv> }) => Promise<T>): Promise<T> {
  const saved = { ...supplyDeps };
  const net = fakeNet({ 'v1/boards/acme/': ok(ghBody) });
  Object.assign(supplyDeps, { http: net.http, polite: quickPolite(net.http), guard: async () => true, resolveTxt: async () => { throw Object.assign(new Error('nxdomain'), { code: 'ENOTFOUND' }); }, dnsTimeoutMs: 200, totalTimeoutMs: 2000 });
  try {
    const db = openDb(':memory:');
    return await fn({ db, app: createApp(db) });
  } finally { Object.assign(supplyDeps, saved); }
}
const adopt = (c: Client, domain = 'holding-co.example') => c.req('POST', '/api/boards/adopt', { provider: 'greenhouse', token: 'acme', domain });

test('a refused adoption keeps its 400 message, files a pending review, and the admin can list it', async () => {
  await withBoard(async ({ app }) => {
    const admin = await signup(app, 'admin@example.com', 'company'); // first account = server admin
    const boss = await signup(app, 'boss@example.com', 'company');
    const res = await adopt(boss);
    assert.equal(res.status, 400);
    assert.match(res.body.error, /does not look like Acme's own domain/);
    assert.ok(res.body.reviewId, 'reviewId is returned');
    assert.equal(res.body.reviewStatus, 'pending');
    assert.equal((await adopt(boss)).body.reviewId, res.body.reviewId, 'asking again does not file a second one');

    const list = (await admin.req('GET', '/api/admin/domain-reviews')).body.reviews as Json[];
    assert.equal(list.length, 1);
    assert.deepEqual([list[0].domain, list[0].company, list[0].status, list[0].user_email], ['holding-co.example', 'Acme', 'pending', 'boss@example.com']);
    assert.match(list[0].reason, /does not look like Acme/);
    assert.equal(((await boss.req('GET', '/api/boards/reviews')).body.reviews as Json[]).length, 1, 'the requester can see their own');
  });
});

test('only the server admin can list or decide', async () => {
  await withBoard(async ({ app }) => {
    const admin = await signup(app, 'admin@example.com', 'company');
    const boss = await signup(app, 'boss@example.com', 'company');
    const cand = await signup(app, 'cand@example.com', 'candidate');
    const id = (await adopt(boss)).body.reviewId as string;
    for (const who of [boss, cand]) {
      assert.equal((await who.req('GET', '/api/admin/domain-reviews')).status, 403);
      assert.equal((await who.req('POST', `/api/admin/domain-reviews/${id}/approve`, {})).status, 403);
      assert.equal((await who.req('POST', `/api/admin/domain-reviews/${id}/reject`, {})).status, 403);
    }
    assert.equal((await new Client(app).req('GET', '/api/admin/domain-reviews')).status, 401, 'signed out');
    assert.equal((await admin.req('GET', '/api/admin/domain-reviews?status=bogus')).status, 400);
    assert.equal((await admin.req('POST', '/api/admin/domain-reviews/rv_nope/approve', {})).status, 404);
    assert.equal(((await admin.req('GET', '/api/admin/domain-reviews')).body.reviews as Json[])[0].status, 'pending', 'nothing was decided');
  });
});

test('approve lets adoption pass but the company is still unclaimed until DNS or file proof', async () => {
  await withBoard(async ({ db, app }) => {
    const admin = await signup(app, 'admin@example.com', 'company');
    const boss = await signup(app, 'boss@example.com', 'company');
    const id = (await adopt(boss)).body.reviewId as string;
    const ok1 = await admin.req('POST', `/api/admin/domain-reviews/${id}/approve`, { note: 'checked, it is the parent company' });
    assert.equal(ok1.status, 200);
    assert.equal(ok1.body.review.status, 'approved');
    assert.equal((await admin.req('POST', `/api/admin/domain-reviews/${id}/reject`, {})).status, 409, 'decided once');
    const bossId = db.get<{ id: string }>('SELECT id FROM users WHERE email = ?', 'boss@example.com')!.id;
    assert.ok(repo.outboxFor(db, bossId).some((m) => m.subject.startsWith('Approved')), 'the requester is told');

    const again = await adopt(boss);
    assert.equal(again.status, 200, JSON.stringify(again.body));
    const company = again.body.company;
    assert.equal(company.domain, 'holding-co.example');
    assert.ok(!company.claimed_by, 'approval is not a claim');
    assert.equal((await boss.req('POST', `/api/companies/${company.id}/claim`, {})).status, 200);
    const verify = await boss.req('POST', `/api/companies/${company.id}/claim/verify`, {});
    assert.equal(verify.body.verified, false, 'no DNS record or well-known file, so still not claimed');
    assert.equal(db.get<{ claimed_by: string | null }>('SELECT claimed_by FROM companies WHERE id = ?', company.id)!.claimed_by, null);
  });
});

test('approval is per person and domain, and a rejection stays rejected', async () => {
  await withBoard(async ({ app }) => {
    const admin = await signup(app, 'admin@example.com', 'company');
    const boss = await signup(app, 'boss@example.com', 'company');
    const other = await signup(app, 'other@example.com', 'company');
    const id = (await adopt(boss)).body.reviewId as string;
    assert.equal((await admin.req('POST', `/api/admin/domain-reviews/${id}/reject`, { note: 'not theirs' })).body.review.status, 'rejected');
    const res = await adopt(boss);
    assert.equal(res.status, 400);
    assert.equal(res.body.reviewStatus, 'rejected');
    assert.equal(res.body.reviewId, id, 'no loop of fresh requests');
    assert.match(res.body.error, /did not approve/);
    // somebody else asking for the same pair is not covered by it, and an approval for boss does not cover another domain
    const otherId = (await adopt(other)).body.reviewId as string;
    assert.notEqual(otherId, id);
    await admin.req('POST', `/api/admin/domain-reviews/${otherId}/approve`, {});
    assert.equal((await adopt(boss)).status, 400, 'still refused for boss');
    assert.equal((await adopt(other, 'different-holding.example')).status, 400, 'approved for one domain only');
    assert.equal((await adopt(other)).status, 200);
  });
});

test('a domain that fits the company name never reaches the queue', async () => {
  await withBoard(async ({ app }) => {
    const admin = await signup(app, 'admin@example.com', 'company');
    const boss = await signup(app, 'boss@example.com', 'company');
    assert.equal((await adopt(boss, 'acme.example')).status, 200);
    assert.equal(((await admin.req('GET', '/api/admin/domain-reviews?status=pending')).body.reviews as Json[]).length, 0);
  });
});

test('erasing the requester removes their review rows', async () => {
  await withBoard(async ({ db, app }) => {
    await signup(app, 'admin@example.com', 'company');
    const boss = await signup(app, 'boss@example.com', 'company');
    await adopt(boss);
    assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM domain_reviews')!.n, 1);
    assert.equal((await boss.req('DELETE', '/api/me', { password: 'correct horse' })).status, 200);
    assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM domain_reviews')!.n, 0);
  });
});
