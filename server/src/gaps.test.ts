// Gaps found by testing the live app: employer companies list, brief locations, board contact details, detect locations, role digest settings.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Hono } from 'hono';
import type { AuthEnv } from './auth.ts';
import { createApp } from './app.ts';
import { openDb } from './db.ts';
import type { Db } from './db.ts';
import { fakeNet, ok, quickPolite } from './ingest-testkit.ts';
import * as repo from './repo.ts';
import { supplyDeps } from './routes/supply.ts';
import { seedDatabase } from './seed.ts';
import { processDueIntros, requestIntro, runRoleDigest } from './services.ts';

process.env.HD_LLM = 'off';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

class Client {
  cookie = '';
  private app: Hono<AuthEnv>;
  constructor(app: Hono<AuthEnv>) { this.app = app; }
  async req(method: string, path: string, json?: unknown): Promise<{ status: number; body: Json; text: string }> {
    const res = await this.app.request(path, {
      method,
      headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) },
      body: json !== undefined ? JSON.stringify(json) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const text = await res.text();
    let body: Json = null;
    try { body = JSON.parse(text); } catch { /* sse */ }
    return { status: res.status, body, text };
  }
}

async function signup(app: Hono<AuthEnv>, email: string, role: 'candidate' | 'company'): Promise<Client> {
  const c = new Client(app);
  assert.equal((await c.req('POST', '/api/auth/signup', { email, name: 'Test Person', password: 'correct horse', role })).status, 200);
  return c;
}

const ghBody = (n: number) => ({ jobs: Array.from({ length: n }, (_, i) => ({ id: i + 1, title: `Engineer ${i + 1}`, company_name: 'Acme', location: { name: i % 2 ? 'Leeds' : 'Berlin' }, absolute_url: `https://boards.greenhouse.io/acme/jobs/${i + 1}`, first_published: '2026-11-01T00:00:00Z', content: 'Python' })) });

function withNet(net: ReturnType<typeof fakeNet>): () => void {
  const saved = { ...supplyDeps };
  supplyDeps.http = net.http;
  supplyDeps.polite = quickPolite(net.http);
  supplyDeps.guard = async () => true;
  supplyDeps.resolveTxt = async () => { throw new Error('no txt'); };
  return () => Object.assign(supplyDeps, saved);
}

const JD = 'We are hiring a senior backend engineer.\n- Must have 5+ years of backend experience in Go\n- Has scaled PostgreSQL in production\n- Experience with Kafka\nLondon, hybrid. £100-140k.';

async function roleWithBrief(boss: Client, company = 'Crumb AI'): Promise<string> {
  const role = (await boss.req('POST', '/api/dumpty/roles', { title: 'Backend Engineer', company })).body.role;
  const res = await boss.req('POST', '/api/dumpty/chat', { roleId: role.id, text: JD });
  assert.equal(res.status, 200);
  return role.id as string;
}

test('detect returns each job location in the returned roles', async () => {
  const restore = withNet(fakeNet({ 'v1/boards/acme/': ok(ghBody(4)) }));
  try {
    const db = openDb(':memory:');
    const app = createApp(db);
    const me = await signup(app, 'det@example.com', 'company');
    const r = await me.req('POST', '/api/boards/detect', { url: 'https://boards.greenhouse.io/acme' });
    assert.equal(r.body.live, true);
    assert.deepEqual(r.body.roles.map((x: Json) => [x.title, x.location]), [['Engineer 1', 'Berlin'], ['Engineer 2', 'Leeds'], ['Engineer 3', 'Berlin'], ['Engineer 4', 'Leeds']]);
    assert.deepEqual(r.body.titles, ['Engineer 1', 'Engineer 2', 'Engineer 3', 'Engineer 4'], 'titles stays for older clients');
  } finally { restore(); }
});

test('GET /api/dumpty/companies lists the employer boards and roles grouped by company', async () => {
  const net = fakeNet({ 'boards-api.greenhouse.io/v1/boards/acme': ok(ghBody(3)) });
  const restore = withNet(net);
  try {
    const db = openDb(':memory:');
    const app = createApp(db);
    const boss = await signup(app, 'boss@example.com', 'company');
    const other = await signup(app, 'other@example.com', 'company');
    const cand = await signup(app, 'cand@example.com', 'candidate');
    assert.equal((await cand.req('GET', '/api/dumpty/companies')).status, 403);
    assert.deepEqual((await boss.req('GET', '/api/dumpty/companies')).body, { companies: [] });

    const adopt = await boss.req('POST', '/api/boards/adopt', { provider: 'greenhouse', token: 'acme', domain: 'acme.example' });
    assert.equal(adopt.status, 200);
    const id = adopt.body.company.id as string;
    await boss.req('POST', '/api/dumpty/roles', { title: 'Staff Engineer', company: 'Acme' });
    await boss.req('POST', '/api/dumpty/roles', { title: 'Designer', company: 'Side Project Ltd' });

    const list = (await boss.req('GET', '/api/dumpty/companies')).body.companies as Json[];
    const acme = list.find((c) => c.name === 'Acme');
    assert.ok(acme, JSON.stringify(list));
    assert.deepEqual([acme.domain, acme.claimed, acme.roleCount, acme.jobCount], ['acme.example', false, 1, 3]);
    assert.deepEqual(acme.boards.map((b: Json) => [b.id, b.provider, b.token, b.status, b.jobCount]), [['greenhouse:acme', 'greenhouse', 'acme', 'ok', 3]]);
    assert.deepEqual(acme.roles.map((r: Json) => r.title), ['Staff Engineer']);
    const side = list.find((c) => c.name === 'Side Project Ltd');
    assert.deepEqual([side.domain, side.claimed, side.boards, side.roleCount], ['', false, [], 1], 'a role for a company never adopted still groups');

    assert.deepEqual((await other.req('GET', '/api/dumpty/companies')).body, { companies: [] }, 'one employer never sees another employer companies');

    const start = await boss.req('POST', `/api/companies/${id}/claim`, {});
    net.set('acme.example/.well-known/humpty-verify.txt', ok(`${start.body.proof}\n`));
    assert.equal((await boss.req('POST', `/api/companies/${id}/claim/verify`, {})).body.verified, true);
    const after = (await boss.req('GET', '/api/dumpty/companies')).body.companies.find((c: Json) => c.name === 'Acme');
    assert.equal(after.claimed, true);
    assert.equal((await other.req('GET', '/api/dumpty/companies')).body.companies.length, 0);
  } finally { restore(); }
});

test('PUT /roles/:id/brief accepts locations: trimmed, max 10, kept in the brief', async () => {
  const db = openDb(':memory:');
  const app = createApp(db);
  const boss = await signup(app, 'loc@example.com', 'company');
  const role = (await boss.req('POST', '/api/dumpty/roles', { title: 'Engineer', company: 'Acme' })).body.role;
  const put = (locations: unknown) => boss.req('PUT', `/api/dumpty/roles/${role.id}/brief`, { locations });
  const good = await put(['  Leeds ', 'Manchester']);
  assert.equal(good.status, 200);
  assert.deepEqual(good.body.brief.locations, ['Leeds', 'Manchester']);
  assert.equal(good.body.brief.location, 'Leeds or Manchester', 'the single location string stays in step so matching sees it');
  assert.deepEqual((await boss.req('GET', `/api/dumpty/roles/${role.id}`)).body.role.brief.locations, ['Leeds', 'Manchester']);
  assert.equal((await put(Array.from({ length: 11 }, (_, i) => `City${i}`))).status, 400);
  assert.equal((await put(['Leeds', '   '])).status, 400);
  assert.equal((await put(['x'.repeat(81)])).status, 400);
  assert.equal((await put(Array.from({ length: 10 }, (_, i) => `City${i}`))).status, 200);
  const explicit = await boss.req('PUT', `/api/dumpty/roles/${role.id}/brief`, { locations: ['Leeds'], location: 'Leeds office' });
  assert.equal(explicit.body.brief.location, 'Leeds office', 'an explicit location wins');
});

test('pipeline board items carry intro contact details once the intro is accepted, and not before', async () => {
  const db: Db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  const boss = await signup(app, 'pipe@example.com', 'company');
  const roleId = await roleWithBrief(boss);
  assert.equal((await boss.req('PATCH', `/api/dumpty/roles/${roleId}`, { schedulingUrl: 'https://cal.example.com/dana' })).status, 200);
  const cands = (await boss.req('GET', `/api/dumpty/roles/${roleId}/candidates`)).body.candidates as Json[];
  assert.ok(cands.length >= 4);
  const owner = { id: db.get<{ id: string }>("SELECT id FROM users WHERE email = 'pipe@example.com'")!.id, email: 'pipe@example.com', name: 'Test Person', role: 'company' as const };
  for (const c of cands.slice(0, 6)) await requestIntro(db, owner, roleId, c.candidateId);
  const itemsIn = async (stages: string[]) => {
    const board = (await boss.req('GET', `/api/dumpty/roles/${roleId}/pipeline/board`)).body;
    return stages.flatMap((s) => board.stages[s] as Json[]);
  };
  const waiting = await itemsIn(['intro_requested']);
  assert.ok(waiting.length > 0 && waiting.every((i) => i.contact === null), 'no contact before the candidate says yes');
  await processDueIntros(db, Date.now() + 60_000);
  const made = await itemsIn(['intro_made']);
  assert.ok(made.length > 0, 'at least one simulated candidate said yes');
  for (const i of made) {
    assert.equal(typeof i.contact.name, 'string');
    assert.match(i.contact.email, /@/);
    assert.equal(i.contact.simulated, true);
    assert.equal(i.contact.schedulingUrl, 'https://cal.example.com/dana');
  }
  const declined = await itemsIn(['archived']);
  assert.ok(declined.every((i) => i.contact === null), 'a decline shares nothing');
  const flat = (await boss.req('GET', `/api/dumpty/roles/${roleId}/pipeline`)).body.items as Json[];
  assert.ok(flat.filter((i) => i.stage === 'intro_made').every((i) => i.contact?.email));
});

test('role digests respect the owner notification settings', async () => {
  const db: Db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  const boss = await signup(app, 'dig@example.com', 'company');
  const roleId = await roleWithBrief(boss);
  const uid = db.get<{ id: string }>("SELECT id FROM users WHERE email = 'dig@example.com'")!.id;
  const owner = { id: uid, email: 'dig@example.com', name: 'Test Person', role: 'company' as const };
  const mails = () => repo.outboxFor(db, uid).filter((m) => m.kind === 'digest').length;

  assert.equal((await boss.req('PATCH', '/api/settings', { notifications: { digest: 'off' } })).status, 200);
  assert.equal(await runRoleDigest(db, owner, roleId), 0, 'digest off: nothing sent');
  assert.equal(mails(), 0);

  assert.equal((await boss.req('PATCH', '/api/settings', { notifications: { digest: 'daily' } })).status, 200);
  const sent = await runRoleDigest(db, owner, roleId);
  assert.ok(sent > 0, 'precondition: this role has strong candidates');
  assert.equal(mails(), 1);

  // a manual pull from the dashboard (force) still works while the scheduled digest is off
  assert.equal((await boss.req('PATCH', '/api/settings', { notifications: { digest: 'off' } })).status, 200);
  assert.ok((await runRoleDigest(db, owner, roleId, true)) > 0);
});
