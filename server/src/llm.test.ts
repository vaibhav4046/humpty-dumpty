import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { config } from './config.ts';
import { completeChat, getLlmStatus, joinUrl, llmReady, ollamaBase, probeLlm, redactForHosted, startupWarnings } from './llm.ts';

// ---- config snapshot/restore (config is a plain mutable object) ----
const snapshot = { ...config };
afterEach(() => { Object.assign(config, snapshot); });
const setConfig = (patch: Partial<typeof config>): void => void Object.assign(config, patch);

// ---- fake servers ----
interface Seen { method: string; url: string; auth: string; body: string }
interface Fake { url: string; seen: Seen[]; close: () => Promise<void> }

function listen(handler: (req: IncomingMessage, body: string, seen: Seen[]) => { status?: number; type?: string; text: string }): Promise<Fake> {
  const seen: Seen[] = [];
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      seen.push({ method: req.method ?? '', url: req.url ?? '', auth: String(req.headers.authorization ?? ''), body });
      const r = handler(req, body, seen);
      res.writeHead(r.status ?? 200, { 'content-type': r.type ?? 'application/json' });
      res.end(r.text);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    const port = (server.address() as AddressInfo).port;
    resolve({ url: `http://127.0.0.1:${port}`, seen, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }) });
  }));
}

const sse = (text: string): string => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`;

/** OpenAI-compatible fake: serves {prefix}/models and {prefix}/chat/completions only (anything else, e.g. /v1/v1/..., is 404). */
const openaiFake = (prefix: string, reply = 'hello from fake'): Promise<Fake> =>
  listen((req) => {
    if (req.url === `${prefix}/models`) return { text: JSON.stringify({ data: [{ id: 'fake-model' }] }) };
    if (req.url === `${prefix}/chat/completions`) return { type: 'text/event-stream', text: sse(reply) };
    return { status: 404, text: '{"error":"not found"}' };
  });

const ollamaFake = (models = ['qwen3.5:4b']): Promise<Fake> =>
  listen((req) => {
    if (req.url === '/api/tags') return { text: JSON.stringify({ models: models.map((name) => ({ name })) }) };
    if (req.url === '/api/chat') return { type: 'application/x-ndjson', text: `${JSON.stringify({ message: { content: 'hi from ollama' } })}\n` };
    return { status: 404, text: '{}' };
  });

const DEAD = 'http://127.0.0.1:1'; // connection refused immediately

// ---- URL shapes (research D3) ----
test('joinUrl never duplicates /v1 or /openai, whatever shape the operator pasted', () => {
  const chat = '/v1/chat/completions';
  const want = 'https://api.example.com/v1/chat/completions';
  assert.equal(joinUrl('https://api.example.com', chat), want);
  assert.equal(joinUrl('https://api.example.com/', chat), want);
  assert.equal(joinUrl('https://api.example.com/v1', chat), want);
  assert.equal(joinUrl('https://api.example.com/v1/', chat), want);
  assert.equal(joinUrl('https://api.example.com/v1/chat/completions', chat), want, 'full endpoint pasted');
  assert.equal(joinUrl('https://api.groq.com/openai', chat), 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(joinUrl('https://api.groq.com/openai/v1', chat), 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(joinUrl('https://api.groq.com/openai/v1/', '/v1/models'), 'https://api.groq.com/openai/v1/models');
  assert.equal(joinUrl('https://openrouter.ai/api/v1', chat), 'https://openrouter.ai/api/v1/chat/completions');
  // Gemini has no /v1 segment: its preset uses /chat/completions
  assert.equal(joinUrl('https://generativelanguage.googleapis.com/v1beta/openai/', '/chat/completions'), 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
  assert.equal(joinUrl('http://localhost:11434', chat), 'http://localhost:11434/v1/chat/completions');
  assert.equal(joinUrl('http://localhost:8080/', '/models'), 'http://localhost:8080/models');
});

test('ollamaBase tolerates a pasted /v1 or /api suffix', () => {
  assert.equal(ollamaBase('http://localhost:11434/'), 'http://localhost:11434');
  assert.equal(ollamaBase('http://localhost:11434/v1'), 'http://localhost:11434');
  assert.equal(ollamaBase('http://localhost:11434/api/'), 'http://localhost:11434');
});

// ---- privacy guard ----
test('redactForHosted strips emails, links, phones and stated names but keeps pay and years', () => {
  const out = redactForHosted('My name is Sam Rivera, mail sam.r@acme.io, call +44 7700 900123 or 555-123-4567, https://linkedin.com/in/sam. I earn 80000-95000 and worked 2019 - 2024.');
  assert.ok(!/sam\.r@|Rivera|900123|555-123|linkedin/.test(out), out);
  assert.match(out, /\[email\]/);
  assert.match(out, /\[phone\]/);
  assert.match(out, /\[link\]/);
  assert.match(out, /80000-95000/);
  assert.match(out, /2019 - 2024/);
});

test('hosted path applies the redaction; a local model gets the text unchanged', async () => {
  const fake = await openaiFake('/v1');
  try {
    const msg = [{ role: 'user' as const, content: 'reach me at sam@acme.io or +44 7700 900123' }];
    // hosted (a preset is active; URL overridden to the local fake so nothing leaves the machine)
    setConfig({ llmProvider: 'openai', llmPreset: 'groq', llmUrlSet: true, llmBaseUrl: `${fake.url}/v1`, llmApiKey: 'k', llmModelSet: true, llmModel: 'fake-model' });
    await probeLlm();
    assert.equal(getLlmStatus().hosted, true);
    assert.ok(getLlmStatus().warning.includes('Groq'));
    await completeChat(msg);
    const hostedBody = fake.seen.find((s) => s.url.endsWith('/chat/completions'))!.body;
    assert.ok(!hostedBody.includes('sam@acme.io') && !hostedBody.includes('900123'), hostedBody);
    assert.ok(hostedBody.includes('[email]') && hostedBody.includes('[phone]'));
    // local (no preset, private host): unchanged
    fake.seen.length = 0;
    setConfig({ llmPreset: '' });
    await probeLlm();
    assert.equal(getLlmStatus().hosted, false);
    await completeChat(msg);
    assert.ok(fake.seen.find((s) => s.url.endsWith('/chat/completions'))!.body.includes('sam@acme.io'));
  } finally { await fake.close(); }
});

// ---- openai mode, the D3 fix, custom paths ----
test('HD_LLM=openai with HD_LLM_URL ending in /v1 reaches /v1/chat/completions (no /v1/v1)', async () => {
  const fake = await openaiFake('/v1', 'pong');
  try {
    for (const url of [fake.url, `${fake.url}/`, `${fake.url}/v1`, `${fake.url}/v1/`]) {
      setConfig({ llmProvider: 'openai', llmUrlSet: true, llmBaseUrl: url, llmApiKey: 'secret' });
      const st = await probeLlm();
      assert.equal(st.available, true, `${url}: ${st.note}`);
      assert.equal(st.provider, 'openai');
      assert.equal(llmReady(), true);
      assert.equal(await completeChat([{ role: 'user', content: 'ping' }]), 'pong');
    }
    assert.ok(fake.seen.every((s) => !s.url.includes('/v1/v1')));
    assert.ok(fake.seen.every((s) => s.auth === 'Bearer secret'));
  } finally { await fake.close(); }
});

test('custom chat/models paths and an empty models path (probe skipped)', async () => {
  const fake = await openaiFake('/openai-compat');
  try {
    setConfig({ llmProvider: 'openai', llmUrlSet: true, llmBaseUrl: `${fake.url}/openai-compat`, llmChatPath: '/chat/completions', llmModelsPath: '/models' });
    assert.equal((await probeLlm()).available, true);
    assert.equal(await completeChat([{ role: 'user', content: 'x' }]), 'hello from fake');
    fake.seen.length = 0;
    setConfig({ llmModelsPath: '' });
    const st = await probeLlm();
    assert.equal(st.available, true);
    assert.equal(st.reachable, null);
    assert.equal(fake.seen.length, 0, 'no request when the models path is empty');
  } finally { await fake.close(); }
});

// ---- presets / gemini ack ----
test('gemini preset is refused without HD_LLM_ACK_PRIVACY=1 and works with it', async () => {
  const fake = await openaiFake('/v1beta/openai');
  try {
    // base overridden to the fake so the test never touches Google; preset paths (/chat/completions, /models) still apply
    setConfig({ llmProvider: 'openai', llmPreset: 'gemini', llmUrlSet: true, llmBaseUrl: `${fake.url}/v1beta/openai/`, llmApiKey: 'k', llmModelSet: true, llmModel: 'fake-model', llmAckPrivacy: false });
    const blocked = await probeLlm();
    assert.equal(blocked.available, false);
    assert.match(blocked.note, /HD_LLM_ACK_PRIVACY=1/);
    assert.equal(fake.seen.length, 0, 'no request without the acknowledgement');
    assert.ok(startupWarnings().some((l) => /Gemini free tier/.test(l) && /EEA/.test(l)));
    await assert.rejects(completeChat([{ role: 'user', content: 'x' }]));
    setConfig({ llmAckPrivacy: true });
    const ok = await probeLlm();
    assert.equal(ok.available, true, ok.note);
    assert.equal(ok.preset, 'gemini');
    assert.equal(await completeChat([{ role: 'user', content: 'x' }]), 'hello from fake');
  } finally { await fake.close(); }
});

test('presets fill URL and paths; missing key or model is reported, not guessed', async () => {
  setConfig({ llmProvider: 'openai', llmPreset: 'openrouter', llmUrlSet: false, llmApiKey: '', llmModelSet: false });
  assert.match((await probeLlm()).note, /needs HD_LLM_KEY/);
  setConfig({ llmApiKey: 'k' });
  assert.match((await probeLlm()).note, /needs HD_LLM_MODEL/);
  setConfig({ llmPreset: 'nonsense' });
  assert.match((await probeLlm()).note, /unknown HD_LLM_PRESET/);
  assert.ok(startupWarnings().some((l) => /unknown HD_LLM_PRESET/.test(l)));
  setConfig({ llmPreset: 'groq' });
  assert.ok(startupWarnings().some((l) => l.includes('Groq')));
});

// ---- auto mode ----
test('auto: nothing configured and no Ollama -> rules brain, honest status', async () => {
  setConfig({ llmProvider: 'auto', ollamaUrl: DEAD, llmUrlSet: false, llmPreset: '' });
  const st = await probeLlm();
  assert.equal(st.available, false);
  assert.equal(st.provider, 'none');
  assert.equal(st.mode, 'auto');
  assert.equal(st.reachable, false);
  assert.match(st.note, /Rules brain in use/);
  assert.equal(llmReady(), false);
  await assert.rejects(completeChat([{ role: 'user', content: 'x' }]));
});

test('auto: local Ollama wins, and one started later is picked up by the next probe', async () => {
  setConfig({ llmProvider: 'auto', ollamaUrl: DEAD, llmUrlSet: false, llmPreset: '' });
  assert.equal((await probeLlm()).available, false);
  const ollama = await ollamaFake();
  try {
    setConfig({ ollamaUrl: ollama.url });
    const st = await probeLlm();
    assert.equal(st.provider, 'ollama');
    assert.equal(st.available, true, st.note);
    assert.equal(st.reachable, true);
    assert.equal(st.hosted, false);
    // ollama is only "ready" once warmed; chat still works through the native endpoint
    assert.equal(await completeChat([{ role: 'user', content: 'x' }]), 'hi from ollama');
  } finally { await ollama.close(); }
});

test('auto: Ollama absent but HD_LLM_URL set -> OpenAI-compatible endpoint', async () => {
  const fake = await openaiFake('/v1', 'from openai');
  try {
    setConfig({ llmProvider: 'auto', ollamaUrl: DEAD, llmUrlSet: true, llmBaseUrl: `${fake.url}/v1`, llmPreset: '', llmModelSet: true, llmModel: 'fake-model' });
    const st = await probeLlm();
    assert.equal(st.provider, 'openai');
    assert.equal(st.available, true, st.note);
    assert.equal(llmReady(), true);
    assert.equal(await completeChat([{ role: 'user', content: 'x' }]), 'from openai');
  } finally { await fake.close(); }
});

test('auto: Ollama up without the model falls through to a configured endpoint, else reports the missing model', async () => {
  const ollama = await ollamaFake(['llama3:8b']);
  const fake = await openaiFake('/v1');
  try {
    setConfig({ llmProvider: 'auto', ollamaUrl: ollama.url, llmUrlSet: false, llmPreset: '' });
    const miss = await probeLlm();
    assert.equal(miss.provider, 'ollama');
    assert.equal(miss.available, false);
    assert.match(miss.note, /not found/);
    setConfig({ llmUrlSet: true, llmBaseUrl: fake.url });
    assert.equal((await probeLlm()).provider, 'openai');
  } finally { await ollama.close(); await fake.close(); }
});

test('probeLlm(maxAge) reuses a recent success but re-probes an unavailable server', async () => {
  const fake = await openaiFake('/v1');
  try {
    setConfig({ llmProvider: 'openai', llmUrlSet: true, llmBaseUrl: fake.url });
    await probeLlm();
    const n = fake.seen.length;
    await probeLlm(60_000);
    assert.equal(fake.seen.length, n, 'cached');
    await probeLlm();
    assert.equal(fake.seen.length, n + 1, 'forced probe hits the server');
  } finally { await fake.close(); }
});

test('HD_LLM=off never touches the network', async () => {
  setConfig({ llmProvider: 'off' });
  const st = await probeLlm();
  assert.equal(st.available, false);
  assert.equal(st.provider, 'off');
  assert.equal(st.mode, 'off');
});
