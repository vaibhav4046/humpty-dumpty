import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { EMAIL_NOT_CONFIGURED, MAX_ATTEMPTS, deliverPending, mailEnabled, mailMode, sendHttp } from './mailer.ts';
import * as repo from './repo.ts';

const snapshot = { ...config };
afterEach(() => { Object.assign(config, snapshot); });

interface Got { url: string; auth: string; type: string; json: Record<string, unknown> }
function endpoint(status = 200, text = '{"id":"ok"}'): Promise<{ url: string; got: Got[]; close: () => Promise<void> }> {
  const got: Got[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      got.push({ url: req.url ?? '', auth: String(req.headers.authorization ?? ''), type: String(req.headers['content-type']), json: JSON.parse(body || '{}') });
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(text);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/send`, got,
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }),
  })));
}

const MAIL = { from: 'Humpty <no-reply@hd.dev>', to: 'ana@real.dev', subject: 'Hi\r\nBcc: x@y.z', body: 'hello\nworld' };

test('generic HTTP mail: documented JSON shape, bearer token, header-injection guard', async () => {
  const ep = await endpoint();
  try {
    await sendHttp(MAIL, { url: ep.url, token: 'tok', provider: 'generic' });
    assert.equal(ep.got.length, 1);
    assert.equal(ep.got[0].auth, 'Bearer tok');
    assert.equal(ep.got[0].type, 'application/json');
    assert.deepEqual(ep.got[0].json, { to: 'ana@real.dev', subject: 'Hi Bcc: x@y.z', text: 'hello\nworld', from: 'Humpty <no-reply@hd.dev>' });
    await sendHttp(MAIL, { url: ep.url, provider: 'generic', token: '' });
    assert.equal(ep.got[1].auth, '', 'no token, no Authorization header');
  } finally { await ep.close(); }
});

test('resend-style adapter: to is an array, key is a bearer token', async () => {
  const ep = await endpoint();
  try {
    await sendHttp(MAIL, { url: ep.url, token: 're_test_key', provider: 'resend' });
    assert.deepEqual(ep.got[0].json, { from: 'Humpty <no-reply@hd.dev>', to: ['ana@real.dev'], subject: 'Hi Bcc: x@y.z', text: 'hello\nworld' });
    assert.equal(ep.got[0].auth, 'Bearer re_test_key');
  } finally { await ep.close(); }
});

test('HTTP mail refuses plain http to a non-loopback host and never echoes the URL or token in errors', async () => {
  Object.assign(config, { mailHttpUrl: '', mailProvider: 'generic' });
  await assert.rejects(sendHttp(MAIL, { url: 'http://mail.example.net/send', token: 'secret-tok' }), /must be https/);
  await assert.rejects(sendHttp(MAIL, { url: '', provider: 'generic' }), /not set/);
  const ep = await endpoint(401, '{"error":"bad key"}');
  try {
    const err = await sendHttp(MAIL, { url: ep.url, token: 'secret-tok' }).catch((e: Error) => e);
    assert.ok(err instanceof Error);
    assert.match(err.message, /mail http 401/);
  } finally { await ep.close(); }
  const dead = await sendHttp(MAIL, { url: 'http://127.0.0.1:1/send?sig=URLSECRET', token: 'secret-tok' }).catch((e: Error) => e);
  assert.ok(dead instanceof Error);
  assert.ok(!dead.message.includes('URLSECRET') && !dead.message.includes('secret-tok'), dead.message);
});

test('mailMode: none by default, smtp with HD_SMTP_URL, http wins, resend with only a key', () => {
  Object.assign(config, { smtpUrl: '', mailHttpUrl: '', mailHttpToken: '', mailProvider: 'generic' });
  assert.equal(mailMode(), 'none');
  assert.equal(mailEnabled(), false);
  assert.ok(EMAIL_NOT_CONFIGURED.includes('not configured'));
  config.smtpUrl = 'smtp://u:p@smtp.example.net:587';
  assert.equal(mailMode(), 'smtp');
  config.mailHttpUrl = 'https://relay.example.net/send';
  assert.equal(mailMode(), 'http');
  Object.assign(config, { mailHttpUrl: '', smtpUrl: '', mailProvider: 'resend', mailHttpToken: 're_x' });
  assert.equal(mailMode(), 'http');
  config.mailHttpToken = '';
  assert.equal(mailMode(), 'none', 'resend without a key is not configured');
});

test('outbox over HTTP: pending -> sent, demo addresses stay local, failures retry then stop', async () => {
  const ok = await endpoint();
  const bad = await endpoint(500, 'upstream down');
  const db = openDb(':memory:');
  try {
    Object.assign(config, { smtpUrl: '', mailHttpUrl: ok.url, mailHttpToken: 'tok', mailProvider: 'generic', mailFrom: 'Humpty <no-reply@hd.dev>' });
    assert.equal(repo.sendMail(db, null, 'a@real.dev', 'Hi', 'body', 'intro').status, 'pending');
    assert.equal(repo.sendMail(db, null, 'ghost@demo.invalid', 'Hi', 'body', 'intro').status, 'local');
    assert.deepEqual(await deliverPending(db), { sent: 1, failed: 0 });
    assert.equal(ok.got.length, 1);
    assert.equal(ok.got[0].json.to, 'a@real.dev');
    assert.equal(db.get<{ status: string }>("SELECT status FROM outbox WHERE to_addr = 'a@real.dev'")?.status, 'sent');
    assert.deepEqual(await deliverPending(db), { sent: 0, failed: 0 }, 'nothing is sent twice');

    config.mailHttpUrl = bad.url;
    repo.sendMail(db, null, 'nobody@real.dev', 'Hi', 'body', 'intro');
    for (let i = 0; i < MAX_ATTEMPTS; i++) await deliverPending(db);
    const row = db.get<{ status: string; attempts: number; last_error: string }>("SELECT status, attempts, last_error FROM outbox WHERE to_addr = 'nobody@real.dev'");
    assert.equal(row?.status, 'failed');
    assert.equal(row?.attempts, MAX_ATTEMPTS);
    assert.match(row?.last_error ?? '', /500/);
    assert.deepEqual(await deliverPending(db), { sent: 0, failed: 0 }, 'gives up after the limit');
  } finally { await ok.close(); await bad.close(); }
});
