import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { guardedFetch, guardedLookup, isPrivateIp } from './netguard.ts';
import { fireWebhooks, isPublicHttpUrl } from './services.ts';
import { openDb } from './db.ts';

test('isPrivateIp: blocks loopback, private, metadata, reserved and every IPv6 spelling of them', () => {
  for (const ip of [
    '127.0.0.1', '127.8.8.8', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.0.1', '169.254.169.254', '100.64.0.1', '100.100.100.200', '0.0.0.0',
    '192.0.0.192', '198.18.0.1', '198.19.255.255', '224.0.0.1', '255.255.255.255', '168.63.129.16',
    '::', '::1', '0:0:0:0:0:0:0:1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '::127.0.0.1', '[::1]', 'fe80::1', 'fd00:ec2::254', 'fc00::1', 'fec0::1', 'ff02::1',
    '64:ff9b::7f00:1', '64:ff9b::169.254.169.254', '2002:7f00:1::1', '2002:a9fe:a9fe::', 'not-an-ip', '1.2.3', '::1::2',
  ]) assert.equal(isPrivateIp(ip), true, ip);
  for (const ip of ['8.8.8.8', '93.184.216.34', '1.1.1.1', '172.15.0.1', '172.32.0.1', '100.63.255.255', '100.128.0.1', '198.17.0.1', '2606:4700:4700::1111', '2001:4860:4860::8888', '::ffff:8.8.8.8', '::ffff:808:808', '64:ff9b::808:808'])
    assert.equal(isPrivateIp(ip), false, ip);
});

test('isPublicHttpUrl: literal hosts in every notation, schemes and bad input', async () => {
  for (const u of ['http://127.0.0.1/', 'http://localhost.', 'http://[::]/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/', 'http://2130706433/', 'http://0x7f.1/', 'http://192.0.0.192/', 'http://198.18.0.1/', 'http://[64:ff9b::7f00:1]/', 'http://169.254.169.254/latest', 'ftp://8.8.8.8/', 'file:///etc/passwd', 'nope'])
    assert.equal(await isPublicHttpUrl(u), false, u);
  assert.equal(await isPublicHttpUrl('https://8.8.8.8/'), true);
  assert.equal(await isPublicHttpUrl('http://[2606:4700:4700::1111]/'), true);
});

test('fireWebhooks goes through guardedFetch: the private hook is skipped and the public one is sent without following redirects', async () => {
  const db = openDb(':memory:');
  db.run("INSERT INTO users (id, email, name, role, pw_hash, salt, created_at) VALUES ('u1', 'o@example.com', 'O', 'company', 'x', 'y', '2026-01-01')");
  db.run("INSERT INTO webhooks (id, owner_id, url, secret, created_at) VALUES ('w1', 'u1', 'https://93.184.216.34/hook', 'sek', '2026-01-01'), ('w2', 'u1', 'http://127.0.0.1/hook', 'sek', '2026-01-01')");
  const seen: Array<{ url: string; redirect?: string }> = [];
  const send = (async (url: string, init?: RequestInit) => { seen.push({ url: String(url), redirect: init?.redirect }); return new Response('', { status: 302, headers: { location: 'http://169.254.169.254/' } }); }) as typeof guardedFetch;
  await fireWebhooks(db, 'u1', 'intro.requested', { a: 1 }, send);
  assert.deepEqual(seen, [{ url: 'https://93.184.216.34/hook', redirect: 'manual' }]);
});

// ---- O-01: DNS rebinding ----
type Answer = Array<{ address: string; family: number }>;
const PUBLIC: Answer = [{ address: '93.184.216.34', family: 4 }];
const LOOPBACK: Answer = [{ address: '127.0.0.1', family: 4 }];
/** a resolver that answers `first` once and then `later` forever: what a hostile DNS server does */
const flipping = (first: Answer, later: Answer): ((h: string) => Promise<Answer>) => { let n = 0; return async () => (n++ === 0 ? first : later); };
const look = (l: ReturnType<typeof guardedLookup>, all: boolean): Promise<{ err: Error | null; addr: unknown }> =>
  new Promise((r) => l('rebind.test', { all }, (err, addr) => r({ err, addr })));

async function fixture(): Promise<{ url: string; hits: string[]; close: () => Promise<void> }> {
  const hits: string[] = [];
  const srv = createServer((req, res) => {
    hits.push(req.url ?? '');
    if (req.url === '/redirect') { res.writeHead(302, { location: '/final' }); return void res.end(); }
    res.end('hello');
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  return { url: `http://rebind.test:${(srv.address() as { port: number }).port}`, hits, close: () => new Promise((ok) => srv.close(() => ok())) };
}

test('guardedLookup judges every resolution, so an answer that flips to a private address is refused', async () => {
  const l = guardedLookup({ resolve: flipping(PUBLIC, LOOPBACK) });
  assert.equal((await look(l, true)).err, null, 'first answer is public');
  assert.match((await look(l, true)).err?.message ?? '', /blocked/, 'second answer is loopback');
  assert.match((await look(guardedLookup({ resolve: async () => [...PUBLIC, ...LOOPBACK] }), false)).err?.message ?? '', /blocked/, 'one bad address in a mixed answer is enough');
  assert.match((await look(guardedLookup({ resolve: async () => [] }), false)).err?.message ?? '', /blocked/, 'no answer fails closed');
  const ok = await look(guardedLookup({ resolve: async () => PUBLIC }), false);
  assert.equal(ok.err, null);
  assert.equal(ok.addr, '93.184.216.34');
});

test('rebinding: the early URL check sees a public address, the connection still never reaches the loopback server', async () => {
  const fx = await fixture();
  try {
    const resolve = flipping(PUBLIC, LOOPBACK);
    assert.equal(await isPublicHttpUrl(`${fx.url}/`, resolve), true, 'the check-time answer was public');
    await assert.rejects(guardedFetch(`${fx.url}/`, { guard: { resolve } }), /blocked/, 'the connect-time answer is loopback');
    assert.deepEqual(fx.hits, [], 'nothing reached the internal server');
  } finally { await fx.close(); }
});

test('guardedFetch: literal private IPs are refused, an allowed fixture is reached, redirects are only followed on request and re-checked', async () => {
  const fx = await fixture();
  try {
    await assert.rejects(guardedFetch(fx.url.replace('rebind.test', '127.0.0.1')), /blocked/);
    assert.deepEqual(fx.hits, []);
    const allow = { guard: { resolve: async () => LOOPBACK, isPrivate: () => false } };
    const r = await guardedFetch(`${fx.url}/x`, allow);
    assert.equal(await r.text(), 'hello');
    const manual = await guardedFetch(`${fx.url}/redirect`, allow);
    assert.equal(manual.status, 302, 'a redirect is handed back, not followed');
    assert.deepEqual(fx.hits, ['/x', '/redirect']);
    const followed = await guardedFetch(`${fx.url}/redirect`, { ...allow, redirect: 'follow' });
    assert.equal(await followed.text(), 'hello');
    assert.deepEqual(fx.hits.slice(2), ['/redirect', '/final']);
    await assert.rejects(guardedFetch('file:///etc/passwd'), /unsupported scheme/);
  } finally { await fx.close(); }
});
