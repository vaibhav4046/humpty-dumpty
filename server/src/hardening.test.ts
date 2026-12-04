import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { scryptSync } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backupAndUpload } from './backup.ts';
import type { Hono } from 'hono';
import type { AuthEnv } from './auth.ts';
import * as auth from './auth.ts';
import { claimProof, companiesFor, ensureCompany, startClaim, verifyClaim } from './claims.ts';
import { config } from './config.ts';
import * as dbmod from './db.ts';
import { createApp } from './app.ts';
import { toPublicJob, rowToJob } from './repo.ts';
import { seedDatabase } from './seed.ts';

// Security hardening pass (docs/SECURITY-FINDINGS.md O-02 .. O-08, O-11). Each block names the finding it pins down.
process.env.HD_LLM = 'off';
const snapshot = { ...config };
afterEach(() => { Object.assign(config, snapshot); });
// One address per client: the per-IP sign-up limit (20 an hour) is process-wide and shared by every test in this file.
config.trustProxy = true;
snapshot.trustProxy = true;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
let ipSeq = 0;
class Client {
  cookie = '';
  readonly ip = `10.9.${Math.floor(ipSeq / 250)}.${(ipSeq++ % 250) + 1}`;
  readonly app: Hono<AuthEnv>;
  constructor(app: Hono<AuthEnv>) { this.app = app; }
  async send(method: string, path: string, o: { json?: unknown; headers?: Record<string, string>; raw?: string } = {}): Promise<{ status: number; body: Json; res: Response }> {
    const res = await this.app.request(path, {
      method,
      headers: { 'x-forwarded-for': this.ip, ...(o.json !== undefined ? { 'content-type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}), ...o.headers },
      body: o.json !== undefined ? JSON.stringify(o.json) : o.raw,
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const text = await res.text();
    let body: Json = null;
    try { body = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, body, res };
  }
  req(method: string, path: string, json?: unknown): Promise<{ status: number; body: Json }> { return this.send(method, path, { json }); }
  signup(email: string, role: 'candidate' | 'company' = 'candidate'): Promise<{ status: number; body: Json }> {
    return this.req('POST', '/api/auth/signup', { email, name: 'Test Person', password: 'correct horse', role });
  }
}
const fresh = (): { db: dbmod.Db; app: Hono<AuthEnv>; c: Client } => {
  const db = dbmod.openDb(':memory:');
  const app = createApp(db);
  return { db, app, c: new Client(app) };
};

// ---------------------------------------------------------------- O-06 session tokens are stored hashed

test('O-06: the session table holds a hash, never the cookie value, and logout removes it', async () => {
  const { db, c } = fresh();
  await c.signup('six@example.com');
  const raw = c.cookie.split('=')[1];
  const rows = db.all<{ token: string }>('SELECT token FROM sessions');
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].token, raw, 'the raw token is not in the database');
  assert.ok(!rows[0].token.includes(raw), 'not even as a substring');
  assert.equal(rows[0].token, dbmod.sessionKey(raw));
  assert.equal((await c.req('GET', '/api/me')).body.user.email, 'six@example.com', 'the cookie still signs in');
  await c.req('POST', '/api/auth/logout', {});
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM sessions')?.n, 0);
  assert.equal((await c.req('GET', '/api/me')).body.user, null);
});

test('O-06: sessions written by the old code (raw token) are hashed in place, nobody is signed out, and running it again changes nothing', async () => {
  const { db, c } = fresh();
  await c.signup('old@example.com');
  const userId = db.get<{ id: string }>("SELECT id FROM users WHERE email = 'old@example.com'")!.id;
  const raw = 'a'.repeat(64);
  db.run('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)', raw, userId, Date.now() + 60_000);
  const old = new Client(c.app);
  old.cookie = `hd_session=${raw}`;
  assert.equal((await old.req('GET', '/api/me')).body.user, null, 'before the migration a raw row no longer matches (lookups go by hash)');
  dbmod.migrateSessions(db);
  const after = db.all<{ token: string }>('SELECT token FROM sessions ORDER BY token').map((r) => r.token);
  assert.ok(!after.includes(raw));
  assert.ok(after.includes(dbmod.sessionKey(raw)));
  assert.equal((await old.req('GET', '/api/me')).body.user.email, 'old@example.com', 'the old cookie keeps working');
  dbmod.migrateSessions(db);
  assert.deepEqual(db.all<{ token: string }>('SELECT token FROM sessions ORDER BY token').map((r) => r.token), after, 'idempotent: no row is hashed twice');
  assert.equal((await old.req('GET', '/api/me')).body.user.email, 'old@example.com');
});

test('O-06: reset and verify tokens were already stored as hashes (checked, not changed)', () => {
  const { db, c } = fresh();
  return c.signup('tok@example.com').then(() => {
    const id = db.get<{ id: string }>("SELECT id FROM users WHERE email = 'tok@example.com'")!.id;
    const raw = auth.createToken(db, id, 'reset', 60_000);
    assert.equal(db.get<{ token_hash: string }>('SELECT token_hash FROM auth_tokens WHERE user_id = ?', id)?.token_hash, auth.hashToken(raw));
    assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM auth_tokens WHERE token_hash = ?', raw)?.n, 0);
  });
});

// ---------------------------------------------------------------- O-07 scrypt cost

test('O-07: password hashes carry their parameters and the default cost is N=2^17', () => {
  assert.equal(auth.PASSWORD_LOG2N, 17, 'production default');
  const { hash, salt } = auth.hashPassword('correct horse', undefined, { log2N: 17, r: 8, p: 1 });
  assert.match(hash, /^scrypt\$17\$8\$1\$[0-9a-f]{128}$/);
  assert.equal(auth.verifyPassword('correct horse', hash, salt), true);
  assert.equal(auth.verifyPassword('wrong horse', hash, salt), false);
  Object.assign(config, { scryptLog2N: 17 });
  assert.equal(auth.passwordNeedsRehash(hash), false, 'a hash made at the configured cost is current');
  assert.equal(auth.passwordNeedsRehash(auth.hashPassword('x', salt, { log2N: 14, r: 8, p: 1 }).hash), true, 'a cheaper hash is stale');
});

test('O-07: a legacy hash (Node defaults, bare hex) still logs in and is re-hashed on that login, but not on a failed one', async () => {
  const { db, c } = fresh();
  await c.signup('legacy@example.com');
  const salt = 'ab'.repeat(16);
  const legacy = scryptSync('correct horse', salt, 64).toString('hex');
  db.run("UPDATE users SET pw_hash = ?, salt = ? WHERE email = 'legacy@example.com'", legacy, salt);
  assert.equal((await c.req('POST', '/api/auth/login', { email: 'legacy@example.com', password: 'wrong horse' })).status, 401);
  assert.equal(db.get<{ pw_hash: string }>("SELECT pw_hash FROM users WHERE email = 'legacy@example.com'")?.pw_hash, legacy, 'a failed login does not touch the hash');
  assert.equal((await c.req('POST', '/api/auth/login', { email: 'legacy@example.com', password: 'correct horse' })).status, 200);
  const now = db.get<{ pw_hash: string; salt: string }>("SELECT pw_hash, salt FROM users WHERE email = 'legacy@example.com'")!;
  assert.match(now.pw_hash, /^scrypt\$\d+\$8\$1\$/);
  assert.notEqual(now.salt, salt, 'fresh salt too');
  assert.equal((await c.req('POST', '/api/auth/login', { email: 'legacy@example.com', password: 'correct horse' })).status, 200, 'and the new hash works');
});

test('O-07: a stored hash with absurd parameters is refused instead of eating memory', () => {
  assert.equal(auth.verifyPassword('x', `scrypt$31$8$1$${'00'.repeat(64)}`, 'aa'), false);
  assert.equal(auth.verifyPassword('x', 'scrypt$nonsense', 'aa'), false);
});

// ---------------------------------------------------------------- O-08 CSRF: content type or same-origin

test('O-08: an empty POST with no content type is refused unless the browser says it is same-origin', async () => {
  const { c } = fresh();
  await c.signup('csrf@example.com');
  const bare = await c.send('POST', '/api/auth/logout');
  assert.equal(bare.status, 415, 'no body, no content type, no origin evidence');
  assert.equal((await c.send('GET', '/api/me')).body.user.email, 'csrf@example.com', 'the session survived');
  const sameSite = await c.send('POST', '/api/auth/logout', { headers: { 'sec-fetch-site': 'same-origin' } });
  assert.equal(sameSite.status, 200);
  assert.equal((await c.req('GET', '/api/me')).body.user, null);
  const c2 = new Client(c.app);
  await c2.signup('csrf2@example.com');
  assert.equal((await c2.send('POST', '/api/auth/logout', { headers: { origin: 'http://localhost' } })).status, 200, 'a matching Origin counts as same-origin');
});

test('O-08: a cross-site Origin or Sec-Fetch-Site is a 403 on every state-changing method, JSON or not', async () => {
  const { c } = fresh();
  await c.signup('x@example.com');
  const cases: Array<Record<string, string>> = [{ origin: 'https://evil.example' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { origin: 'http://localhost.evil.example' }];
  for (const headers of cases) {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const r = await c.send(method, '/api/me/password', { json: { current: 'correct horse', next: 'another horse 1' }, headers });
      assert.equal(r.status, 403, `${method} ${JSON.stringify(headers)}`);
      assert.match(r.body.error, /cross-site/);
    }
  }
  assert.equal((await c.req('GET', '/api/me')).body.user.email, 'x@example.com', 'nothing changed: the session is intact');
  assert.equal((await c.req('POST', '/api/auth/login', { email: 'x@example.com', password: 'correct horse' })).status, 200, 'and the password is unchanged');
  // reads carry no side effect and the browser cannot read the answer anyway (no CORS), so they are not blocked
  assert.equal((await c.send('GET', '/api/me', { headers: { origin: 'https://evil.example' } })).status, 200);
});

test('O-08: the same-origin check follows the Host header, the public URL and (behind a trusted proxy) X-Forwarded-Host', async () => {
  const { c } = fresh();
  await c.signup('h@example.com');
  const post = (headers: Record<string, string>) => c.send('POST', '/api/auth/logout', { json: {}, headers });
  assert.equal((await post({ origin: 'https://hd.example.org', host: 'hd.example.org' })).status, 200);
  await c.signup('h2@example.com').catch(() => undefined);
  Object.assign(config, { publicUrl: 'https://careers.example.org' });
  assert.equal((await post({ origin: 'https://careers.example.org', host: 'internal:8787' })).status, 200, 'public URL');
  assert.equal((await post({ origin: 'https://proxy.example.org', host: 'internal:8787', 'x-forwarded-host': 'proxy.example.org' })).status, 200, 'trusted proxy');
  Object.assign(config, { trustProxy: false });
  assert.equal((await post({ origin: 'https://proxy.example.org', host: 'internal:8787', 'x-forwarded-host': 'proxy.example.org' })).status, 403, 'X-Forwarded-Host is ignored without HD_TRUST_PROXY');
});

test('O-08: behind a proxy that rewrites Host (Vite dev proxy, Render, Fly, Cloudflare) real browser POSTs still work', async () => {
  const { c } = fresh();
  await c.signup('proxy@example.com');
  const post = (headers: Record<string, string>) => c.send('POST', '/api/me/password', { json: { current: 'correct horse', next: 'correct horse' }, headers }).then((r) => r.status);
  const was = process.env.NODE_ENV;
  try {
    // Vite dev proxy: the page is on :5173, the request arrives with Host=:8787. A modern browser says same-origin...
    assert.equal(await post({ origin: 'http://localhost:5173', host: 'localhost:8787', 'sec-fetch-site': 'same-origin' }), 200);
    // ... and even without that header, outside production a localhost Origin is accepted
    process.env.NODE_ENV = 'development';
    assert.equal(await post({ origin: 'http://localhost:5173', host: 'localhost:8787' }), 200);
    // production: a localhost Origin is NOT special
    process.env.NODE_ENV = 'production';
    assert.equal(await post({ origin: 'http://localhost:5173', host: 'hd.internal:8787' }), 403);
    // Render/Fly-style: TLS ends at the proxy, Host is internal, the forwarded headers carry the public name
    Object.assign(config, { trustProxy: true, publicUrl: 'http://localhost:8787' });
    const render = { origin: 'https://hd.onrender.com', host: 'hd.internal:10000', 'x-forwarded-host': 'hd.onrender.com', 'x-forwarded-proto': 'https' };
    assert.equal(await post(render), 200, 'X-Forwarded-Host with HD_TRUST_PROXY=on');
    Object.assign(config, { trustProxy: false });
    assert.equal(await post(render), 403, 'the same headers are ignored when the proxy is not trusted (a client could forge them)');
    Object.assign(config, { publicUrl: 'https://hd.onrender.com' });
    assert.equal(await post(render), 200, 'but HD_PUBLIC_URL always counts');
    assert.equal(await post({ ...render, origin: 'https://evil.example' }), 403, 'a true cross-site origin is still refused');
    assert.equal(await post({ ...render, origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }), 403);
    assert.equal(await post({ ...render, 'sec-fetch-site': 'same-site' }), 403, 'a sibling subdomain is not same-origin');
  } finally {
    if (was === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = was;
  }
});

test('/api/health reports the backup state', async () => {
  const { c, db } = fresh();
  Object.assign(config, { backupEveryHours: 0, backupUrl: '' });
  assert.deepEqual((await c.req('GET', '/api/health')).body.backup, { enabled: false, lastAt: null, lastOk: null, remote: false });
  Object.assign(config, { backupEveryHours: 6, backupUrl: 'https://backup.example/obj' });
  const b = (await c.req('GET', '/api/health')).body.backup;
  assert.equal(b.enabled, true);
  assert.equal(b.remote, true);
  assert.ok(!JSON.stringify(b).includes('backup.example'), 'the (secret, presigned) URL is never shown');
  Object.assign(config, { backupUrl: '' });
  const dir = mkdtempSync(join(tmpdir(), 'hd-bk-'));
  try {
    await backupAndUpload(db, { dir });
    const after = (await c.req('GET', '/api/health')).body.backup;
    assert.equal(after.lastOk, true);
    assert.ok(Date.now() - Date.parse(after.lastAt) < 10_000);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('O-08: routes that authenticate without a cookie are exempt (MCP bearer token, federation inbox)', async () => {
  const { c } = fresh();
  const mcp = await c.send('POST', '/api/mcp', { json: { jsonrpc: '2.0', id: 1, method: 'ping' }, headers: { origin: 'https://some-agent.example', authorization: 'Bearer hdp_nope' } });
  assert.equal(mcp.status, 401, 'reaches the token check, not the cross-site check');
  const inbox = await c.send('POST', '/api/federation/inbox', { json: {}, headers: { origin: 'https://peer.example' } });
  assert.notEqual(inbox.status, 403, 'a peer server is judged by its signature');
  assert.notEqual(inbox.status, 415);
});

test('O-08: tool calls through the MCP loopback still work with the stricter check', async () => {
  const { c } = fresh();
  await c.signup('mcp@example.com');
  const mint = await c.req('POST', '/api/tokens', { name: 'agent' });
  assert.equal(mint.status, 200);
  const call = await c.send('POST', '/api/mcp', {
    json: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_profile', arguments: {} } },
    headers: { authorization: `Bearer ${mint.body.token}`, accept: 'application/json, text/event-stream' },
  });
  assert.equal(call.status, 200);
});

// ---------------------------------------------------------------- O-05 headers

test('O-05: a strict Content-Security-Policy and the other isolation headers are on every response', async () => {
  const { c } = fresh();
  for (const path of ['/api/health', '/robots.txt', '/api/nope']) {
    const { res } = await c.send('GET', path);
    const csp = res.headers.get('content-security-policy') ?? '';
    assert.ok(csp, `${path} has a CSP`);
    const dir = (name: string): string[] => (csp.split(';').map((s) => s.trim().split(/\s+/)).find((p) => p[0] === name) ?? []).slice(1);
    assert.deepEqual(dir('default-src'), ["'self'"]);
    assert.ok(dir('script-src').includes("'self'") && dir('script-src').includes("'wasm-unsafe-eval'"), 'scripts: self + wasm for the voice runtime');
    for (const bad of ["'unsafe-inline'", "'unsafe-eval'", '*', 'data:', 'http:', 'https:']) assert.ok(!dir('script-src').includes(bad), `script-src must not allow ${bad}`);
    assert.ok(!dir('style-src').includes("'unsafe-inline'"), 'no inline style needed by the built app');
    assert.deepEqual(dir('object-src'), ["'none'"]);
    assert.deepEqual(dir('frame-ancestors'), ["'none'"]);
    assert.deepEqual(dir('base-uri'), ["'self'"]);
    assert.deepEqual(dir('form-action'), ["'self'"]);
    assert.ok(dir('worker-src').includes('blob:') && dir('worker-src').includes("'self'"));
    assert.ok(dir('media-src').includes('blob:'));
    assert.deepEqual(dir('img-src').sort(), ['data:', "'self'"].sort());
    const connect = dir('connect-src');
    for (const h of ["'self'", 'https://huggingface.co', 'https://*.huggingface.co', 'https://*.hf.co']) assert.ok(connect.includes(h), `connect-src has ${h}`);
    assert.ok(!connect.includes('*') && !connect.includes('https:'), 'connect-src is not open');
    assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.equal(res.headers.get('cross-origin-embedder-policy'), null, 'COEP stays off: it would block the model downloads');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  }
});

test('O-05: HD_CSP=report-only sends the policy without enforcing it, and off removes it', async () => {
  const { c } = fresh();
  Object.assign(config, { csp: 'report-only' });
  const ro = (await c.send('GET', '/api/health')).res;
  assert.equal(ro.headers.get('content-security-policy'), null);
  assert.match(ro.headers.get('content-security-policy-report-only') ?? '', /default-src 'self'/);
  Object.assign(config, { csp: 'off' });
  const off = (await c.send('GET', '/api/health')).res;
  assert.equal(off.headers.get('content-security-policy'), null);
  assert.equal(off.headers.get('content-security-policy-report-only'), null);
});

// ---------------------------------------------------------------- O-11 admin not configured

test('O-11: /api/health says whether an admin is configured, and a public production instance without one gets a boot warning', async () => {
  const { c } = fresh();
  Object.assign(config, { adminEmail: '' });
  assert.equal((await c.req('GET', '/api/health')).body.adminConfigured, false);
  Object.assign(config, { adminEmail: 'boss@example.com' });
  assert.equal((await c.req('GET', '/api/health')).body.adminConfigured, true);

  const was = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    Object.assign(config, { adminEmail: '', publicUrl: 'https://careers.example.org' });
    assert.match(auth.adminWarning() ?? '', /HD_ADMIN_EMAIL/);
    Object.assign(config, { publicUrl: 'http://localhost:8787' });
    assert.equal(auth.adminWarning(), null, 'a local instance is fine');
    Object.assign(config, { publicUrl: 'https://careers.example.org', adminEmail: 'boss@example.com' });
    assert.equal(auth.adminWarning(), null, 'configured');
    process.env.NODE_ENV = 'development';
    Object.assign(config, { adminEmail: '' });
    assert.equal(auth.adminWarning(), null, 'not production');
  } finally {
    if (was === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = was;
  }
});

// ---------------------------------------------------------------- O-04 mail-off sign-up oracle

test('O-04: on a mail-less instance the "address taken" answer is limited per IP, so it cannot be used to list accounts', async () => {
  const { c } = fresh();
  Object.assign(config, { smtpUrl: '', mailHttpUrl: '', mailHttpToken: '' });
  assert.equal((await c.signup('taken@example.com')).status, 200);
  const statuses: number[] = [];
  for (let i = 0; i < 7; i++) statuses.push((await c.signup('taken@example.com')).status);
  assert.deepEqual(statuses.slice(0, 5), [409, 409, 409, 409, 409]);
  assert.deepEqual(statuses.slice(5), [429, 429]);
  // someone else, from another address, is unaffected, and a brand-new address from the limited one still signs up
  const other = new Client(c.app);
  assert.equal((await other.signup('someone@example.com')).status, 200);
  assert.equal((await c.signup('brand-new@example.com')).status, 200);
});

// ---------------------------------------------------------------- O-02 blind-card read cap

async function companyWithRealCandidates(): Promise<{ db: dbmod.Db; owner: Client; roleId: string; total: number }> {
  const { db, c } = fresh();
  seedDatabase(db);
  db.run("UPDATE candidates SET source = 'network'"); // seed rows are labelled demo and exempt from the cap; real people are not
  await c.signup('company@example.com', 'company');
  const role = (await c.req('POST', '/api/dumpty/roles', { title: 'Senior Backend Engineer', company: 'Owner Ltd' })).body.role;
  await c.req('PUT', `/api/dumpty/roles/${role.id}/brief`, {
    roleTitle: 'Senior Backend Engineer', roleSummary: 'Own our payments backend.', seniority: 'senior', criteria: [{ id: 'c1', label: 'Go', weight: 4, must: true }],
    skills: ['Go', 'PostgreSQL'], location: 'London', remote: 'hybrid', salaryMin: 90000, salaryMax: 120000, currency: 'GBP', pitch: 'Small team.',
  });
  const total = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM candidates')!.n;
  assert.ok(total > 8, `the fixture needs a long shortlist, got ${total}`);
  return { db, owner: c, roleId: role.id, total };
}

test('O-02: a company account sees at most N distinct candidate cards a day, the rest are withheld and flagged', async () => {
  const { db, owner, roleId } = await companyWithRealCandidates();
  Object.assign(config, { cardReadsPerDay: 5 });
  const first = await owner.req('GET', `/api/dumpty/roles/${roleId}/candidates`);
  assert.equal(first.status, 200);
  assert.equal(first.body.candidates.length, 5);
  assert.equal(first.body.capped, true);
  assert.ok(first.body.hiddenByCap > 0);
  const again = await owner.req('GET', `/api/dumpty/roles/${roleId}/candidates`);
  assert.deepEqual(again.body.candidates.map((x: Json) => x.candidateId), first.body.candidates.map((x: Json) => x.candidateId), 'cards already read stay readable; no new ones appear');
  const sl = await owner.req('GET', `/api/dumpty/roles/${roleId}/shortlist`);
  assert.equal(sl.body.candidates.length, 5, 'the other list route shares the cap');
  assert.equal(db.get<{ n: number }>('SELECT COUNT(DISTINCT candidate_id) AS n FROM card_views')?.n, 5);
  // the owner of a different role sees their own allowance
  const other = new Client(owner.app);
  await other.signup('other-co@example.com', 'company');
  const r2 = (await other.req('POST', '/api/dumpty/roles', { title: 'Backend', company: 'Other Ltd' })).body.role;
  await other.req('PUT', `/api/dumpty/roles/${r2.id}/brief`, { roleTitle: 'Backend', roleSummary: 'x', seniority: 'senior', criteria: [{ id: 'c1', label: 'Go', weight: 4, must: true }], skills: ['Go'], location: 'London', remote: 'hybrid', salaryMin: 1, salaryMax: 2, currency: 'GBP', pitch: 'p' });
  assert.equal((await other.req('GET', `/api/dumpty/roles/${r2.id}/candidates`)).body.candidates.length, 5);
});

test('O-02: 429 when the allowance is used up and the only cards left to show are new ones', async () => {
  const { db, owner, roleId } = await companyWithRealCandidates();
  Object.assign(config, { cardReadsPerDay: 3 });
  const first = await owner.req('GET', `/api/dumpty/roles/${roleId}/candidates`);
  const seenNames = first.body.candidates.map((x: Json) => x.name.toLowerCase());
  assert.equal(seenNames.length, 3);
  db.kvSet(`exclude:${roleId}`, JSON.stringify(seenNames)); // simulate a list made only of people not read yet
  const blocked = await owner.req('GET', `/api/dumpty/roles/${roleId}/candidates`);
  assert.equal(blocked.status, 429);
  assert.match(blocked.body.error, /3 candidate cards/);
  // a day later the window has moved on
  db.run('UPDATE card_views SET seen_at = ?', Date.now() - 25 * 3600_000);
  assert.equal((await owner.req('GET', `/api/dumpty/roles/${roleId}/candidates`)).status, 200);
});

test('O-02: cards read are written to the audit log (ids only), and demo candidates are not counted', async () => {
  const { db, owner, roleId } = await companyWithRealCandidates();
  Object.assign(config, { cardReadsPerDay: 4 });
  const r = await owner.req('GET', `/api/dumpty/roles/${roleId}/candidates`);
  const ids = r.body.candidates.map((x: Json) => x.candidateId).sort();
  const rows = db.all<{ actor: string; ref: string; inputs: string; outcome: string }>("SELECT actor, ref, inputs, outcome FROM audit_log WHERE kind = 'cards.viewed'");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].ref, roleId);
  assert.deepEqual((JSON.parse(rows[0].inputs).candidateIds as string[]).sort(), ids);
  assert.equal(JSON.parse(rows[0].outcome).withheld > 0, true);
  await owner.req('GET', `/api/dumpty/roles/${roleId}/candidates`);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log WHERE kind = 'cards.viewed'")?.n, 1, 'a re-read of the same cards is not logged again');
  // demo candidates: exempt
  db.run("UPDATE candidates SET source = 'seed'");
  db.run('DELETE FROM card_views');
  Object.assign(config, { cardReadsPerDay: 1 });
  const demo = await owner.req('GET', `/api/dumpty/roles/${roleId}/candidates`);
  assert.ok(demo.body.candidates.length > 1);
  assert.equal(demo.body.capped, undefined);
});

// ---------------------------------------------------------------- O-03 domainMatch

test('O-03: a verified claim carries domainMatch, true when the domain fits the company name and false for a lookalike, and the claimed badge stays', async () => {
  const { db } = fresh();
  db.run("INSERT INTO users (id, email, name, role, pw_hash, salt, created_at) VALUES ('u1', 'a@b.c', 'A', 'company', 'x', 'y', ?)", new Date().toISOString());
  const addJob = (source: string, company: string): void => {
    const j = { id: `${source}:1`, title: 'Engineer', company, location: 'London', remote: 'remote', seniority: 'senior', skills: [], description: 'x', url: 'https://x.example/1', postedAt: '2026-01-01', source, salaryMin: null, salaryMax: null, currency: 'GBP' };
    db.run("INSERT INTO jobs (id, source, data, created_at, first_seen_at, last_seen_at, status) VALUES (?, ?, ?, '2026-01-01', '2026-01-01', '2026-01-01', 'open')", j.id, source, JSON.stringify(j));
  };
  const addBoard = (id: string, token: string, company: string): void => db.run("INSERT INTO boards (id, provider, token, company, domain, status, origin) VALUES (?, 'greenhouse', ?, ?, '', 'ok', 'seed')", id, token, company);
  const verify = async (domain: string, name: string, board: string): Promise<void> => {
    addBoard(board, board.split(':')[1], name);
    addJob(board, name);
    const co = ensureCompany(db, { domain, name, boardId: board });
    const { claim } = startClaim(db, 'u1', co.id);
    const r = await verifyClaim(db, 'u1', co.id, { http: async () => ({ status: 404, body: '', retryAfterMs: null, location: null }), guard: async () => true, resolveTxt: async () => [[claimProof(claim.secret)]] });
    assert.equal(r.verified, true, domain);
  };
  await verify('acme.com', 'Acme Inc', 'greenhouse:acme');
  await verify('acme-hire.com', 'Acme Hiring', 'greenhouse:acmetwo'); // a domain that merely starts like the name, for a board that is not its own
  const views = companiesFor(db, 'u1');
  const real = views.find((v) => v.domain === 'acme.com')!;
  const fake = views.find((v) => v.domain === 'acme-hire.com')!;
  assert.deepEqual([real.claimed, real.domainMatch], [true, true]);
  assert.deepEqual([fake.claimed, fake.domainMatch], [true, false], 'still claimed (not blocked), but the domain does not match the company name');
  const job = (source: string) => toPublicJob(rowToJob(db.get('SELECT * FROM jobs WHERE source = ?', source)!));
  assert.deepEqual([job('greenhouse:acme').claimed, job('greenhouse:acme').domainMatch], [true, true]);
  assert.deepEqual([job('greenhouse:acmetwo').claimed, job('greenhouse:acmetwo').domainMatch], [true, false]);
});
