import test from 'node:test';
import assert from 'node:assert/strict';
import { isPrivateIp } from './netguard.ts';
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

test('fireWebhooks never follows a redirect (it would skip the address check)', async () => {
  const db = openDb(':memory:');
  db.run("INSERT INTO users (id, email, name, role, pw_hash, salt, created_at) VALUES ('u1', 'o@example.com', 'O', 'company', 'x', 'y', '2026-01-01')");
  db.run("INSERT INTO webhooks (id, owner_id, url, secret, created_at) VALUES ('w1', 'u1', 'https://93.184.216.34/hook', 'sek', '2026-01-01'), ('w2', 'u1', 'http://127.0.0.1/hook', 'sek', '2026-01-01')");
  const seen: Array<{ url: string; redirect?: string }> = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => { seen.push({ url: String(url), redirect: init?.redirect }); return new Response('', { status: 302, headers: { location: 'http://169.254.169.254/' } }); }) as typeof fetch;
  try { await fireWebhooks(db, 'u1', 'intro.requested', { a: 1 }); } finally { globalThis.fetch = real; }
  assert.deepEqual(seen, [{ url: 'https://93.184.216.34/hook', redirect: 'manual' }], 'the private hook is skipped, the public one is called without following redirects');
});
