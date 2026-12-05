import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { embed, embedAvailable, embedCached, embedHooks, embedStatus, localResolvable, resetEmbedForTests } from './embed.ts';

const snapshot = { ...config };
afterEach(() => { Object.assign(config, snapshot); resetEmbedForTests(); });

const DEAD = 'http://127.0.0.1:1';

/** stub embedder: counts calls, returns a fixed 3-d vector */
function stub(): { calls: string[]; loader: () => Promise<(t: string) => Promise<number[]>>; loads: () => number } {
  const calls: string[] = [];
  let loads = 0;
  return { calls, loads: () => loads, loader: async () => { loads++; return async (t: string) => { calls.push(t); return [1, 0, t.length]; }; } };
}

function fakeOllama(): Promise<{ url: string; hits: () => number; close: () => Promise<void> }> {
  let hits = 0;
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.url === '/api/embed') { hits++; res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ embeddings: [[9, 9, 9]] })); } else { res.writeHead(404); res.end(); }
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, hits: () => hits,
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }),
  })));
}

test('local: stub embedder is loaded lazily, used, and cached in SQLite', async () => {
  const db = openDb(':memory:');
  const s = stub();
  embedHooks.loader = s.loader;
  config.embedProvider = 'local';
  assert.equal(s.loads(), 0, 'nothing loads at import or startup');
  assert.deepEqual(await embed(db, 'senior go engineer'), [1, 0, 18]);
  assert.deepEqual(await embed(db, 'senior go engineer'), [1, 0, 18]);
  assert.equal(s.calls.length, 1, 'second call served from the cache');
  assert.equal(s.loads(), 1);
  assert.equal(embedAvailable(), true);
  assert.equal(embedStatus().backend, 'local');
});

test('local: a failing loader falls back to null (TF-IDF) once, without retrying or throwing', async () => {
  const db = openDb(':memory:');
  let loads = 0;
  embedHooks.loader = async () => { loads++; throw new Error('no onnx here'); };
  config.embedProvider = 'local';
  assert.equal(await embed(db, 'a'), null);
  assert.equal(await embed(db, 'b'), null);
  assert.equal(loads, 1);
  assert.equal(embedAvailable(), false);
  assert.match(embedStatus().reason, /no onnx here/);
  assert.equal(embedStatus().backend, 'tfidf');
});

test('local: a slow model load never blocks the request; later calls use it', async () => {
  const db = openDb(':memory:');
  // deterministic (no wall-clock bounds): the load finishes only when the test says so, so returning at all proves no wait
  embedHooks.waitMs = 20;
  let finishLoad: (fn: (t: string) => Promise<number[]>) => void = () => {};
  const loaded = new Promise<(t: string) => Promise<number[]>>((res) => { finishLoad = res; });
  embedHooks.loader = () => loaded;
  config.embedProvider = 'local';
  assert.equal(await embed(db, 'x'), null, 'first call answers null while loading (did not wait for the load)');
  assert.equal(await embed(db, 'x'), null, 'still loading: null again, no second wait');
  finishLoad(async () => [7, 7]);
  await loaded;
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(await embed(db, 'x'), [7, 7]);
});

test('auto: Ollama answers -> local model is never loaded', async () => {
  const db = openDb(':memory:');
  const ollama = await fakeOllama();
  const s = stub();
  try {
    embedHooks.loader = s.loader;
    Object.assign(config, { embedProvider: 'auto', llmProvider: 'auto', ollamaUrl: ollama.url });
    assert.deepEqual(await embed(db, 'hello'), [9, 9, 9]);
    assert.equal(s.loads(), 0);
    assert.equal(embedStatus().backend, 'ollama');
  } finally { await ollama.close(); }
});

test('auto: Ollama down -> in-process model; hosted LLM URL is never used for embeddings', async () => {
  const db = openDb(':memory:');
  const s = stub();
  embedHooks.loader = s.loader;
  // llmBaseUrl points at a "hosted" host that must not receive text; ollamaUrl is dead
  Object.assign(config, { embedProvider: 'auto', llmProvider: 'openai', llmBaseUrl: 'http://127.0.0.1:2', ollamaUrl: DEAD });
  assert.deepEqual(await embed(db, 'hello'), [1, 0, 5]);
  assert.equal(embedStatus().backend, 'local');
});

test('ollama-only and off modes never touch the local model', async () => {
  const db = openDb(':memory:');
  const s = stub();
  embedHooks.loader = s.loader;
  Object.assign(config, { embedProvider: 'ollama', llmProvider: 'ollama', llmBaseUrl: DEAD });
  assert.equal(await embed(db, 'x'), null);
  config.embedProvider = 'off';
  assert.equal(await embed(db, 'x'), null);
  assert.equal(s.loads(), 0);
});

test('localResolvable reports whether @huggingface/transformers can be resolved (no import)', () => {
  assert.equal(typeof localResolvable(), 'boolean');
});

test('local: a slow model load stalls only the first caller, not a whole shortlist of embeds', async () => {
  const db = openDb(':memory:');
  embedHooks.loader = () => new Promise(() => { /* never finishes: a stuck model download */ });
  embedHooks.waitMs = 150;
  config.embedProvider = 'local';
  const t0 = Date.now();
  for (let i = 0; i < 40; i++) assert.equal(await embed(db, `candidate ${i}`), null);
  const ms = Date.now() - t0;
  assert.ok(ms < 1000, `40 embeds took ${ms} ms; each one waited for the model`);
});

test('embedCached never runs the model inline: a miss answers null at once and is filled in the background', async () => {
  const db = openDb(':memory:');
  const s = stub();
  embedHooks.loader = s.loader;
  config.embedProvider = 'local';
  assert.deepEqual(await embed(db, 'profile text'), [1, 0, 12], 'the profile still embeds inline (loads the model)');
  const texts = Array.from({ length: 30 }, (_, i) => `job posting ${i}`);
  for (const t of texts) assert.equal(await embedCached(db, t), null, 'cold job: TF-IDF only, no inline model call');
  assert.equal(s.calls.length, 1, 'nothing embedded inline beyond the profile');
  for (let i = 0; i < 100 && s.calls.length < 31; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(s.calls.length, 31, 'the background fill embedded every queued job once');
  assert.deepEqual(await embedCached(db, 'job posting 3'), [1, 0, 13]);
  assert.equal(s.calls.length, 31, 'served from the cache');
  config.embedProvider = 'off';
  assert.equal(await embedCached(db, 'job posting 3'), null);
});
