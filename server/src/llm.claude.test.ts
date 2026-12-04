import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { config } from './config.ts';
import { claudeHooks, completeChat, completeJson, getLlmStatus, probeLlm, toClaudeMessages } from './llm.ts';

const snapshot = { ...config };
const envKey = process.env.ANTHROPIC_API_KEY;
afterEach(() => {
  Object.assign(config, snapshot);
  claudeHooks.client = null;
  if (envKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = envKey;
});

interface Sent { model: string; system?: string; messages: Array<{ role: string; content: string }>; max_tokens: number }

/** a fake SDK client: records the request, streams the given text (after a thinking delta), ends with the given stop reason */
function fake(text: string, stop = 'end_turn', retrieve: () => Promise<unknown> = async () => ({})): { sent: Sent[]; client: unknown } {
  const sent: Sent[] = [];
  const client = {
    models: { retrieve },
    beta: { messages: { stream: (body: Sent) => {
      sent.push(body);
      return {
        async *[Symbol.asyncIterator]() {
          yield { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: '' } };
          for (const ch of text.match(/.{1,5}/gs) ?? []) yield { type: 'content_block_delta', delta: { type: 'text_delta', text: ch } };
        },
        finalMessage: async () => ({ stop_reason: stop }),
      };
    } } },
  };
  return { sent, client };
}

test('claude mode without a key stays on the rules brain and says why', async () => {
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_AUTH_TOKEN;
  config.llmProvider = 'claude';
  const s = await probeLlm();
  assert.equal(s.available, false);
  assert.match(s.note, /ANTHROPIC_API_KEY/);
});

test('claude mode: probe ok, system turns move to the system field, contact details are redacted before leaving', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key-not-real';
  config.llmProvider = 'claude';
  const f = fake('Hello there');
  claudeHooks.client = f.client;
  const s = await probeLlm();
  assert.equal(s.available, true);
  assert.equal(s.provider, 'claude');
  assert.equal(s.hosted, true);
  const out = await completeChat([
    { role: 'system', content: 'You are Humpty.' },
    { role: 'user', content: 'Mail me at cara@example.com about the Go role' },
  ]);
  assert.equal(out, 'Hello there');
  assert.equal(f.sent[0].model, 'claude-opus-5-5');
  assert.equal(f.sent[0].system, 'You are Humpty.');
  assert.deepEqual(f.sent[0].messages.map((m) => m.role), ['user']);
  assert.ok(!JSON.stringify(f.sent[0]).includes('cara@example.com'), 'the email address must not be sent');
  assert.ok(f.sent[0].max_tokens >= 8000, 'room for thinking plus the answer');
});

test('claude json: asks for one JSON object and parses it; a refusal yields null instead of a crash', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key-not-real';
  config.llmProvider = 'claude';
  const ok = fake('Sure: {"skills":["Go"]}');
  claudeHooks.client = ok.client;
  assert.deepEqual(await completeJson<{ skills: string[] }>([{ role: 'user', content: 'extract' }]), { skills: ['Go'] });
  assert.match(ok.sent[0].system ?? '', /one JSON object/);
  claudeHooks.client = fake('', 'refusal').client;
  assert.equal(await completeJson([{ role: 'user', content: 'extract' }]), null);
});

test('auto mode prefers Claude when a key is present and falls back when the key is rejected', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key-not-real';
  Object.assign(config, { llmProvider: 'auto', ollamaUrl: 'http://127.0.0.1:1' });
  claudeHooks.client = fake('x').client;
  assert.equal((await probeLlm()).provider, 'claude');
  claudeHooks.client = fake('x', 'end_turn', async () => { throw Object.assign(new Error('bad key'), { status: 401 }); }).client;
  const s = await probeLlm();
  assert.notEqual(s.provider, 'claude');
  assert.equal(getLlmStatus().available, false);
});

test('toClaudeMessages never starts with an assistant turn', () => {
  const r = toClaudeMessages([{ role: 'assistant', content: 'Hi, I am Humpty.' }, { role: 'user', content: 'hello' }], false);
  assert.equal(r.messages[0].role, 'user');
  assert.equal(r.messages.length, 3);
});
