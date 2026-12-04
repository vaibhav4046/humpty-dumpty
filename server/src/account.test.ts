import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.ts';
import { openDb } from './db.ts';

process.env.HD_LLM = 'off';

async function call(app: ReturnType<typeof createApp>, method: string, path: string, json?: unknown, cookie = ''): Promise<{ status: number; body: any; cookie: string }> {
  const res = await app.request(path, {
    method,
    headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
    body: json !== undefined ? JSON.stringify(json) : undefined,
  });
  const set = res.headers.get('set-cookie');
  let body: any = null;
  try { body = JSON.parse(await res.text()); } catch { /* not json */ }
  return { status: res.status, body, cookie: set ? set.split(';')[0] : cookie };
}

test('duplicate sign-up message does not say whether the email has an account', async () => {
  const app = createApp(openDb(':memory:'));
  const user = { email: 'dup@example.com', name: 'Dup Licate', password: 'correct horse', role: 'candidate' };
  assert.equal((await call(app, 'POST', '/api/auth/signup', user)).status, 200);
  const again = await call(app, 'POST', '/api/auth/signup', user);
  assert.equal(again.status, 409);
  assert.doesNotMatch(again.body.error ?? JSON.stringify(again.body), /already has an account/i);
});

test('change password: needs the current password, signs out old sessions, new password works', async () => {
  const app = createApp(openDb(':memory:'));
  const su = await call(app, 'POST', '/api/auth/signup', { email: 'pw@example.com', name: 'Pat Word', password: 'old password 1', role: 'candidate' });
  const old = su.cookie;
  const bad = await call(app, 'POST', '/api/me/password', { current: 'wrong password', next: 'new password 22' }, old);
  assert.equal(bad.status, 403);
  const ok = await call(app, 'POST', '/api/me/password', { current: 'old password 1', next: 'new password 22' }, old);
  assert.equal(ok.status, 200);
  assert.equal((await call(app, 'GET', '/api/me', undefined, old)).body.user, null, 'the old session is gone');
  assert.equal((await call(app, 'GET', '/api/me', undefined, ok.cookie)).body.user?.email, 'pw@example.com', 'this device stays signed in');
  assert.equal((await call(app, 'POST', '/api/auth/login', { email: 'pw@example.com', password: 'old password 1' })).status, 401);
  assert.equal((await call(app, 'POST', '/api/auth/login', { email: 'pw@example.com', password: 'new password 22' })).status, 200);
  assert.equal((await call(app, 'POST', '/api/me/password', { current: 'new password 22', next: 'short' }, ok.cookie)).status, 400);
});

test('signed-out resend-verification: same answer for known and unknown addresses, new link works, rate limited, off without mail', async () => {
  const { config } = await import('./config.ts');
  const saved = config.smtpUrl;
  const db = openDb(':memory:');
  const app = createApp(db);
  const mails = (to: string): number => db.get<{ n: number }>("SELECT COUNT(*) AS n FROM outbox WHERE to_addr = ? AND subject LIKE 'Confirm%'", to)?.n ?? 0;
  try {
    // mail off: nothing to resend, and the answer says nothing about any account
    config.smtpUrl = '';
    assert.equal((await call(app, 'POST', '/api/auth/resend-verification', { email: 'nobody@example.com' })).status, 400);

    config.smtpUrl = 'smtp://user:pass@smtp.example.net:587';
    const su = await call(app, 'POST', '/api/auth/signup', { email: 'rv@example.com', name: 'Re Send', password: 'correct horse', role: 'candidate' });
    assert.equal(su.status, 200);
    assert.equal(mails('rv@example.com'), 1, 'sign-up queued one confirmation');
    assert.equal((await call(app, 'POST', '/api/auth/login', { email: 'rv@example.com', password: 'correct horse' })).status, 401, 'pending account cannot log in');

    const known = await call(app, 'POST', '/api/auth/resend-verification', { email: 'RV@example.com ' });
    const unknown = await call(app, 'POST', '/api/auth/resend-verification', { email: 'ghost@example.com' });
    assert.equal(known.status, 200);
    assert.deepEqual(known.body, unknown.body, 'identical answer, no enumeration');
    assert.equal(mails('rv@example.com'), 2);
    assert.equal(mails('ghost@example.com'), 0);

    // the fresh link confirms the account and the login works afterwards
    const body = db.get<{ body: string }>("SELECT body FROM outbox WHERE to_addr = 'rv@example.com' ORDER BY created_at DESC, rowid DESC LIMIT 1")!.body;
    const token = /token=([0-9a-f]{64})/.exec(body)![1];
    assert.equal((await call(app, 'POST', '/api/auth/verify', { token })).status, 200);
    assert.equal((await call(app, 'POST', '/api/auth/login', { email: 'rv@example.com', password: 'correct horse' })).status, 200);

    // already confirmed: same answer, nothing sent
    const before = mails('rv@example.com');
    assert.deepEqual((await call(app, 'POST', '/api/auth/resend-verification', { email: 'rv@example.com' })).body, known.body);
    assert.equal(mails('rv@example.com'), before);

    // per-address limit: 3 an hour, the 4th is refused (for unknown addresses too, so the limit leaks nothing)
    for (let i = 0; i < 3; i++) await call(app, 'POST', '/api/auth/resend-verification', { email: 'ghost2@example.com' });
    assert.equal((await call(app, 'POST', '/api/auth/resend-verification', { email: 'ghost2@example.com' })).status, 429);
    assert.equal((await call(app, 'POST', '/api/auth/resend-verification', {})).status, 400, 'no email and no session');
  } finally { config.smtpUrl = saved; }
});

async function callFrom(app: ReturnType<typeof createApp>, ip: string, path: string, json: unknown): Promise<number> {
  const res = await app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) }, { incoming: { socket: { remoteAddress: ip } } });
  return res.status;
}

test('login limits: a stranger cannot lock someone out, one address cannot spray many accounts', async () => {
  const app = createApp(openDb(':memory:'));
  await call(app, 'POST', '/api/auth/signup', { email: 'victim@example.com', name: 'Vic Tim', password: 'correct horse', role: 'candidate' });
  // attacker address: 10 wrong guesses are allowed, the 11th is refused
  const attacker: number[] = [];
  for (let i = 0; i < 11; i++) attacker.push(await callFrom(app, '203.0.113.7', '/api/auth/login', { email: 'victim@example.com', password: `wrong-${i}` }));
  assert.deepEqual(attacker.slice(9), [401, 429]);
  // the owner, from their own address, still gets in with the right password
  assert.equal(await callFrom(app, '198.51.100.9', '/api/auth/login', { email: 'victim@example.com', password: 'correct horse' }), 200);
  // spraying: 100 different emails from one address, then the address is cut off
  const spray: number[] = [];
  for (let i = 0; i < 101; i++) spray.push(await callFrom(app, '203.0.113.50', '/api/auth/login', { email: `u${i}@example.com`, password: 'x'.repeat(8) }));
  assert.equal(spray[99], 401);
  assert.equal(spray[100], 429);
});

test('request bodies over the cap are refused before they are read', async () => {
  const app = createApp(openDb(':memory:'));
  const res = await app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'x'.repeat(1_200_000), password: 'y' }) });
  assert.equal(res.status, 413);
});

test('the rate-limit table cannot be grown without bound by unique keys', async () => {
  const { rateLimit, rateLimitTableSize } = await import('./auth.ts');
  for (let i = 0; i < 130_000; i++) rateLimit(`flood:${i}`, 5, 3600_000);
  assert.ok(rateLimitTableSize() <= 110_000, `table holds ${rateLimitTableSize()} keys`);
  assert.equal(rateLimit('flood:fresh', 1, 1000), true, 'still limits normally afterwards');
  assert.equal(rateLimit('flood:fresh', 1, 1000), false);
});
