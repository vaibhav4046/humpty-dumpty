import test, { after, afterEach, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

process.env.HD_LLM = 'off';
const { createApp } = await import('./app.ts');
const { openDb } = await import('./db.ts');
const { config } = await import('./config.ts');
const { claudeHooks, completeChat } = await import('./llm.ts');
const { resetSecretKey } = await import('./secrets.ts');
const { llmFor, explainLlmError } = await import('./userllm.ts');

config.dataDir = mkdtempSync(join(tmpdir(), 'hd-userllm-'));
resetSecretKey();
const KEY = 'sk-test-fake-key-9876';

// ---- a fake OpenAI-compatible server on loopback ----
interface Hit { url: string; auth: string; body: { model: string; messages: Array<{ content: string }> } }
const hits: Hit[] = [];
let reply = (_req: IncomingMessage): { status: number; text: string } => ({ status: 200, text: 'ok' });
let server: Server;
let base = '';
before(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      hits.push({ url: req.url ?? '', auth: String(req.headers.authorization ?? ''), body: JSON.parse(raw || '{}') });
      const r = reply(req);
      if (r.status !== 200) { res.writeHead(r.status, { 'content-type': 'application/json' }); res.end('{"error":"nope sk-should-not-leak"}'); return; }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: r.text } }] })}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
after(() => server.close());
afterEach(() => { config.allowPrivateLlm = false; claudeHooks.client = null; hits.length = 0; reply = () => ({ status: 200, text: 'ok' }); });

async function call(app: ReturnType<typeof createApp>, method: string, path: string, json?: unknown, cookie = '', extra: Record<string, string> = {}): Promise<{ status: number; body: any; text: string; cookie: string }> {
  const res = await app.request(path, {
    method,
    headers: { 'sec-fetch-site': 'same-origin', ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...extra },
    body: json !== undefined ? JSON.stringify(json) : undefined,
  });
  const set = res.headers.get('set-cookie');
  const text = await res.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, body, text, cookie: set ? set.split(';')[0] : cookie };
}

let n = 0;
async function signedIn(role = 'candidate') {
  const db = openDb(':memory:');
  const app = createApp(db);
  const su = await call(app, 'POST', '/api/auth/signup', { email: `byo${++n}@example.com`, name: 'Bea Yo', password: 'correct horse', role });
  const id = db.get<{ id: string }>('SELECT id FROM users WHERE email = ?', `byo${n}@example.com`)!.id;
  return { db, app, cookie: su.cookie, id };
}

test('no saved model: llmFor falls back to the operator (off here) and GET says offline', async () => {
  const { db, app, cookie, id } = await signedIn();
  assert.deepEqual(llmFor(db, id), { kind: 'off', baseUrl: '', model: config.llmModel, source: 'operator' });
  const g = await call(app, 'GET', '/api/me/llm', undefined, cookie);
  assert.equal(g.status, 200);
  assert.equal(g.body.active, 'offline');
  assert.equal(g.body.provider, null);
});

test('openai-compatible: save, key never returned, test hits the server with the key, agent call sites use it, redacted', async () => {
  config.allowPrivateLlm = true; // the fake server is on loopback
  const { db, app, cookie, id } = await signedIn();
  const put = await call(app, 'PUT', '/api/me/llm', { provider: 'openai', baseUrl: base, model: 'fake-model', apiKey: KEY }, cookie);
  assert.equal(put.status, 200, put.text);
  assert.equal(put.body.keyHint, '9876');
  assert.equal(put.body.active, 'user');
  const row = db.get<{ key_enc: string }>('SELECT key_enc FROM user_llm WHERE user_id = ?', id)!;
  assert.doesNotMatch(row.key_enc, /sk-test/, 'stored sealed, not plaintext');
  for (const r of [put, await call(app, 'GET', '/api/me/llm', undefined, cookie)]) assert.ok(!r.text.includes(KEY), 'the key is never sent back');

  const t = await call(app, 'POST', '/api/me/llm/test', undefined, cookie);
  assert.equal(t.status, 200, t.text);
  assert.equal(t.body.ok, true);
  assert.ok(t.body.lastOkAt);
  assert.equal(hits[0].url, '/v1/chat/completions');
  assert.equal(hits[0].auth, `Bearer ${KEY}`);
  assert.equal(hits[0].body.model, 'fake-model');

  // a real call site (mock interview feedback) now goes to the person's model, with contact details scrubbed
  reply = () => ({ status: 200, text: '{"score":77,"strengths":["clear"],"improvements":["shorter"],"tip":"good"}' });
  const fb = await call(app, 'POST', '/api/humpty/mock/feedback', { question: 'Tell me about a project', answer: 'I led the payments rewrite at Acme, cut latency by 40 percent, mail me at bea@example.com for details, and I learned to measure first.' }, cookie);
  assert.equal(fb.status, 200, fb.text);
  assert.equal(fb.body.score, 77);
  const sent = JSON.stringify(hits.at(-1)!.body.messages);
  assert.doesNotMatch(sent, /bea@example\.com/);
  assert.match(sent, /\[email\]/);

  // model change keeps the key (same address); a different address needs the key again
  assert.equal((await call(app, 'PUT', '/api/me/llm', { provider: 'openai', baseUrl: base, model: 'other' }, cookie)).status, 200);
  assert.equal((await call(app, 'PUT', '/api/me/llm', { provider: 'openai', baseUrl: 'https://api.example.com/v1', model: 'other' }, cookie)).status, 400);

  const audit = db.all<{ kind: string; inputs: string; outcome: string }>("SELECT kind, inputs, outcome FROM audit_log WHERE kind LIKE 'model.%'");
  assert.deepEqual(audit.map((a) => a.kind), ['model.set', 'model.tested', 'model.set']);
  assert.ok(audit.every((a) => !`${a.inputs}${a.outcome}`.includes(KEY)), 'no key in the audit log');

  const del = await call(app, 'DELETE', '/api/me/llm', undefined, cookie);
  assert.equal(del.body.active, 'offline');
  assert.equal(llmFor(db, id).source, 'operator');
});

test('test endpoint gives clean messages: 401 key rejected, 404 model not found, unreachable, private address', async () => {
  config.allowPrivateLlm = true;
  const { app, cookie } = await signedIn('company');
  await call(app, 'PUT', '/api/me/llm', { provider: 'openai', baseUrl: base, model: 'fake-model', apiKey: KEY }, cookie);
  reply = () => ({ status: 401, text: '' });
  let t = await call(app, 'POST', '/api/me/llm/test', undefined, cookie);
  assert.deepEqual([t.body.ok, t.body.message, t.body.lastError], [false, 'key rejected', 'key rejected']);
  assert.ok(!t.text.includes('sk-should-not-leak'), 'provider body is not echoed');
  reply = () => ({ status: 404, text: '' });
  t = await call(app, 'POST', '/api/me/llm/test', undefined, cookie);
  assert.equal(t.body.message, 'model not found');
  config.allowPrivateLlm = false; // operator switches it off: the saved loopback address is refused at connect time
  t = await call(app, 'POST', '/api/me/llm/test', undefined, cookie);
  assert.match(t.body.message, /private network/);
  assert.equal(explainLlmError(new Error('fetch failed')), 'could not reach the provider');
});

test('private base URLs: refused at save time and by guardedFetch at call time', async () => {
  const { app, cookie } = await signedIn();
  for (const baseUrl of ['http://127.0.0.1:11434/v1', 'http://localhost:1/v1', 'http://169.254.169.254/v1', 'http://[::1]/v1']) {
    const r = await call(app, 'PUT', '/api/me/llm', { provider: 'openai', baseUrl, model: 'm', apiKey: KEY }, cookie);
    assert.equal(r.status, 400, baseUrl);
  }
  assert.equal((await call(app, 'PUT', '/api/me/llm', { provider: 'openai', baseUrl: 'https://u:p@api.example.com/v1', model: 'm', apiKey: KEY }, cookie)).status, 400);
  await assert.rejects(
    completeChat([{ role: 'user', content: 'hi' }], { target: { kind: 'openai', baseUrl: base, model: 'm', apiKey: KEY, source: 'user' } }),
    /blocked/,
  );
  assert.equal(hits.length, 0, 'nothing reached the loopback server');
});

test('claude: injected client gets the chosen model; fallback beta only for opus/sonnet; bad model names refused', async () => {
  const sent: Array<Record<string, unknown>> = [];
  claudeHooks.client = { beta: { messages: { stream: (b: Record<string, unknown>) => {
    sent.push(b);
    return { async *[Symbol.asyncIterator]() { yield { type: 'content_block_delta', delta: { type: 'text_delta', text: 'ok' } }; }, finalMessage: async () => ({ stop_reason: 'end_turn' }) };
  } } } };
  const { app, cookie } = await signedIn();
  assert.equal((await call(app, 'PUT', '/api/me/llm', { provider: 'claude', model: 'claude-opus-4', apiKey: KEY }, cookie)).status, 400);
  assert.equal((await call(app, 'PUT', '/api/me/llm', { provider: 'claude', model: 'claude-haiku-5-5' }, cookie)).status, 400, 'first save needs a key');
  assert.equal((await call(app, 'PUT', '/api/me/llm', { provider: 'claude', model: 'claude-haiku-5-5', apiKey: KEY }, cookie)).status, 200);
  let t = await call(app, 'POST', '/api/me/llm/test', undefined, cookie);
  assert.equal(t.body.ok, true, t.text);
  assert.equal(sent[0].model, 'claude-haiku-5-5');
  assert.equal(sent[0].betas, undefined);
  assert.equal(sent[0].fallbacks, undefined);
  assert.equal((await call(app, 'PUT', '/api/me/llm', { provider: 'claude', model: 'claude-sonnet-5-5' }, cookie)).status, 200, 'model change keeps the key');
  t = await call(app, 'POST', '/api/me/llm/test', undefined, cookie);
  assert.equal(sent[1].model, 'claude-sonnet-5-5');
  assert.deepEqual(sent[1].betas, ['server-side-fallback-2026-07-01']);
  assert.equal(sent[1].fallbacks, 'default');
  claudeHooks.client = { beta: { messages: { stream: () => { throw Object.assign(new Error('401'), { status: 401 }); } } } };
  t = await call(app, 'POST', '/api/me/llm/test', undefined, cookie);
  assert.equal(t.body.message, 'key rejected');
});

test('bearer callers cannot read or set keys; signed-out callers get 401', async () => {
  const { app, cookie } = await signedIn();
  for (const [m, p] of [['GET', '/api/me/llm'], ['PUT', '/api/me/llm'], ['DELETE', '/api/me/llm'], ['POST', '/api/me/llm/test']] as const) {
    const r = await call(app, m, p, m === 'PUT' ? { provider: 'claude', model: 'claude-opus-5-5', apiKey: KEY } : undefined, cookie, { authorization: 'Bearer hd_pat_x' });
    assert.equal(r.status, 403, `${m} ${p}`);
  }
  assert.equal((await call(app, 'GET', '/api/me/llm')).status, 401);
});

test('a lost server secret: llmFor falls back to the operator and GET asks for the key again', async () => {
  const { db, app, cookie, id } = await signedIn();
  claudeHooks.client = {};
  await call(app, 'PUT', '/api/me/llm', { provider: 'claude', model: 'claude-opus-5-5', apiKey: KEY }, cookie);
  assert.equal(llmFor(db, id).source, 'user');
  const savedDir = config.dataDir;
  process.env.HD_SECRET_KEY = randomBytes(32).toString('base64');
  resetSecretKey();
  try {
    assert.equal(llmFor(db, id).source, 'operator');
    const g = await call(app, 'GET', '/api/me/llm', undefined, cookie);
    assert.equal(g.body.active, 'offline');
    assert.match(g.body.lastError, /enter it again/i);
  } finally {
    delete process.env.HD_SECRET_KEY;
    config.dataDir = savedDir;
    resetSecretKey();
  }
});

test('erasing the account removes the saved model', async () => {
  const { db, app, cookie, id } = await signedIn();
  await call(app, 'PUT', '/api/me/llm', { provider: 'claude', model: 'claude-opus-5-5', apiKey: KEY }, cookie);
  db.run('DELETE FROM users WHERE id = ?', id);
  assert.equal(db.get('SELECT 1 AS x FROM user_llm WHERE user_id = ?', id), undefined);
});
