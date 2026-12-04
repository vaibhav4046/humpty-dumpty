import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureCompany, startClaim, verifyClaim } from './claims.ts';
import { openDb } from './db.ts';
import { fakeNet, ok, status } from './ingest-testkit.ts';

process.env.HD_LLM = 'off';

const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

function setup() {
  const db = openDb(':memory:');
  db.run("INSERT INTO users (id, email, name, role, pw_hash, salt, created_at) VALUES ('u1', 'a@b.c', 'A', 'company', 'x', 'y', ?)", new Date().toISOString());
  const co = ensureCompany(db, { domain: 'slow.example', name: 'Slow' });
  const { proof } = startClaim(db, 'u1', co.id);
  return { db, co, proof };
}

test('a hanging DNS lookup is cut off at the per-lookup cap and reported, not hung', async () => {
  const { db, co } = setup();
  const net = fakeNet({ 'slow.example/.well-known': status(404) });
  const t0 = Date.now();
  const r = await verifyClaim(db, 'u1', co.id, { http: net.http, guard: async () => true, resolveTxt: () => never(), dnsTimeoutMs: 40, totalTimeoutMs: 2000 });
  assert.ok(Date.now() - t0 < 1000, `took ${Date.now() - t0}ms`);
  assert.equal(r.verified, false);
  assert.equal(r.reason, 'dns_timeout');
  assert.match(r.note ?? '', /could not reach DNS, try again/i);
});

test('a slow DNS does not stop the well-known file from proving control', async () => {
  const { db, co, proof } = setup();
  const net = fakeNet({ 'slow.example/.well-known': ok(`${proof}\n`) });
  const r = await verifyClaim(db, 'u1', co.id, { http: net.http, guard: async () => true, resolveTxt: () => never(), dnsTimeoutMs: 40, totalTimeoutMs: 2000 });
  assert.deepEqual([r.verified, r.method], [true, 'file']);
});

test('the whole verification is capped even if the file fetch also hangs', async () => {
  const { db, co } = setup();
  const net = fakeNet({ 'slow.example/.well-known': () => never() });
  const t0 = Date.now();
  const r = await verifyClaim(db, 'u1', co.id, { http: net.http, guard: async () => true, resolveTxt: () => never(), dnsTimeoutMs: 40, totalTimeoutMs: 150 });
  assert.ok(Date.now() - t0 < 1000, `took ${Date.now() - t0}ms`);
  assert.equal(r.verified, false);
  assert.equal(r.reason, 'timeout');
  assert.match(r.note ?? '', /try again/i);
});

test('a resolver that answers with no matching record is a plain miss, not a timeout', async () => {
  const { db, co } = setup();
  const net = fakeNet({ 'slow.example/.well-known': status(404) });
  const r = await verifyClaim(db, 'u1', co.id, { http: net.http, guard: async () => true, resolveTxt: async () => [['v=spf1 -all']] });
  assert.equal(r.verified, false);
  assert.equal(r.reason, undefined);
});

test('a board can only be tied to a domain that looks like the company', async () => {
  const { domainFitsCompany } = await import('./claims.ts');
  assert.equal(domainFitsCompany('ramp.com', 'Ramp', 'ramp'), true);
  assert.equal(domainFitsCompany('www.scale.com', 'Scale AI', 'scaleai'), true);
  assert.equal(domainFitsCompany('acme.co.uk', 'Acme Ltd', 'acme'), true);
  assert.equal(domainFitsCompany('living-tri-windsor.trycloudflare.com', 'Ramp', 'ramp'), false);
  assert.equal(domainFitsCompany('ramp-jobs.io', 'Ramp', 'ramp'), false);
  assert.equal(domainFitsCompany('evil.com', 'Ramp', 'ramp'), false);
});
