import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.ts';
import { openDb } from './db.ts';
import { seedDatabase } from './seed.ts';
import { TOKEN_CALLS_PER_MINUTE } from './tokens.ts';

process.env.HD_LLM = 'off';

async function setup(role: 'candidate' | 'company' = 'candidate') {
  const db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  const res = await app.request('/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: `${role}@example.com`, name: 'Bea Rer', password: 'correct horse', role }) });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  const mint = async (scope?: 'read' | 'write'): Promise<string> => {
    const r = await app.request('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ name: 'script', ...(scope ? { scope } : {}) }) });
    assert.equal(r.status, 200);
    return ((await r.json()) as { token: string }).token;
  };
  /** A script's request: bearer only, no cookie, no Origin (like curl). */
  const call = (token: string, method: string, path: string, json?: unknown) => app.request(path, {
    method, headers: { authorization: `Bearer ${token}`, ...(json !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: json !== undefined ? JSON.stringify(json) : undefined,
  });
  return { db, app, cookie, mint, call };
}

test('rest bearer: a write token reads and writes the REST API with no cookie', async () => {
  const s = await setup();
  const t = await s.mint();
  const prof = await s.call(t, 'GET', '/api/humpty/profile');
  assert.equal(prof.status, 200);
  assert.equal((await s.call(t, 'PATCH', '/api/humpty/profile', { currentTitle: 'Engineer' })).status, 200);
  const jobs = (await (await s.call(t, 'GET', '/api/humpty/jobs?limit=1')).json()) as { items: Array<{ job: { id: string } }> };
  const jobId = jobs.items[0].job.id;
  assert.equal((await s.call(t, 'PUT', `/api/humpty/tracker/${jobId}`, { status: 'saved' })).status, 200);
  assert.equal((await s.call(t, 'DELETE', `/api/humpty/tracker/${jobId}`)).status, 200, 'a body-less bearer DELETE passes the CSRF guard');
  assert.equal((await s.call(t, 'GET', '/api/settings')).status, 200);
  assert.equal((await s.call(t, 'GET', '/api/dumpty/roles')).status, 403, 'the role check still applies');
});

test('rest bearer: a read token only reads', async () => {
  const s = await setup();
  const t = await s.mint('read');
  assert.equal((await s.call(t, 'GET', '/api/humpty/profile')).status, 200);
  const w = await s.call(t, 'PATCH', '/api/humpty/profile', { currentTitle: 'x' });
  assert.equal(w.status, 403);
  assert.match(((await w.json()) as { error: string }).error, /read-only/);
  assert.equal((await s.call(t, 'PATCH', '/api/settings', { autopilot: { enabled: true } })).status, 403);
});

test('rest bearer: tokens are refused on tokens, model keys, password, account delete and admin routes', async () => {
  const s = await setup();
  const t = await s.mint();
  for (const [m, p, b] of [
    ['GET', '/api/tokens'], ['POST', '/api/tokens', { name: 'more' }], ['DELETE', '/api/tokens/x'],
    ['GET', '/api/me/llm'], ['POST', '/api/me/password', { current: 'correct horse', next: 'another horse' }], ['DELETE', '/api/me'],
    ['GET', '/api/admin/settings'], ['POST', '/api/digest/run'],
  ] as Array<[string, string, unknown?]>) {
    assert.equal((await s.call(t, m, p, b)).status, 403, `${m} ${p}`);
  }
  // the account still exists and the token still works elsewhere
  assert.equal((await s.call(t, 'GET', '/api/humpty/profile')).status, 200);
});

test('rest bearer: unknown or revoked tokens get 401; a cookie request is unchanged', async () => {
  const s = await setup();
  assert.equal((await s.call('hdp_nope', 'GET', '/api/humpty/profile')).status, 401);
  const t = await s.mint();
  const id = ((await (await s.app.request('/api/tokens', { headers: { cookie: s.cookie } })).json()) as { tokens: Array<{ id: string }> }).tokens[0].id;
  assert.equal((await s.app.request(`/api/tokens/${id}`, { method: 'DELETE', headers: { cookie: s.cookie, 'sec-fetch-site': 'same-origin' } })).status, 200);
  assert.equal((await s.call(t, 'GET', '/api/humpty/profile')).status, 401);
  assert.equal((await s.app.request('/api/humpty/profile', { headers: { cookie: s.cookie } })).status, 200);
});

test('rest bearer: a cross-site request carrying a cookie is still refused even with a bearer header', async () => {
  const s = await setup();
  const t = await s.mint();
  const r = await s.app.request('/api/humpty/profile', { method: 'PATCH', headers: { authorization: `Bearer ${t}`, cookie: s.cookie, origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{"currentTitle":"x"}' });
  assert.equal(r.status, 403);
});

test('rest bearer: last_used is recorded and the per-token rate limit is shared', async () => {
  const s = await setup();
  const t = await s.mint();
  assert.equal((await s.call(t, 'GET', '/api/settings')).status, 200);
  const rec = JSON.parse(s.db.all<{ v: string }>("SELECT v FROM kv WHERE k LIKE 'pat:%'")[0].v) as { lastUsedAt: string | null };
  assert.ok(rec.lastUsedAt);
  let last = 200;
  for (let i = 0; i < TOKEN_CALLS_PER_MINUTE; i++) last = (await s.call(t, 'GET', '/api/settings')).status;
  assert.equal(last, 429);
});
