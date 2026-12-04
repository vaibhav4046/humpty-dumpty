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
