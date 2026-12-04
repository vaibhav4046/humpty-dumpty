import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { probeLlm } from './llm.ts';

const snapshot = { ...config };
afterEach(() => { Object.assign(config, snapshot); });

test('/api/health exposes llm mode/reachable, embedder and emailConfigured additively', async () => {
  Object.assign(config, { llmProvider: 'auto', ollamaUrl: 'http://127.0.0.1:1', llmUrlSet: false, llmPreset: '', embedProvider: 'off', smtpUrl: '', mailHttpUrl: '', mailHttpToken: '', mailProvider: 'generic' });
  await probeLlm();
  const app = createApp(openDb(':memory:'));
  const h = (await (await app.request('/api/health')).json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(h.ok, true);
  assert.equal(h.llm.mode, 'auto');
  assert.equal(h.llm.available, false);
  assert.equal(h.llm.reachable, false);
  assert.equal(h.llm.hosted, false);
  assert.equal(h.emailConfigured, false);
  assert.equal(h.mail.delivery, 'local-outbox');
  assert.equal(h.mail.notice, 'email is not configured on this server');
  assert.equal(h.embeddings.backend, 'tfidf');
  // existing keys unchanged
  assert.ok('provider' in h.llm && 'model' in h.llm && 'note' in h.llm && 'checkedAt' in h.llm);

  Object.assign(config, { mailHttpUrl: 'https://relay.example.net/send' });
  const h2 = (await (await app.request('/api/health')).json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(h2.emailConfigured, true);
  assert.equal(h2.mail.delivery, 'http');
  assert.equal(h2.mail.notice, undefined);
});
