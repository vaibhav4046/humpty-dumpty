import { describe, expect, it } from 'vitest';
import { activeLabel, buildPayload, presetFor } from './modelSetup';
import type { ModelView } from './modelSetup';

const view = (v: Partial<ModelView>): ModelView => ({
  provider: null, model: null, baseUrl: null, keyHint: null, lastOkAt: null, lastError: null, active: 'offline', operator: { provider: 'offline', model: '' }, ...v,
});

describe('buildPayload', () => {
  it('claude: needs a key the first time, keeps the saved one when left empty', () => {
    expect(buildPayload({ provider: 'claude', model: 'claude-opus-5-5', baseUrl: 'ignored', apiKey: '' }, false)).toEqual({ error: 'Paste your API key.' });
    expect(buildPayload({ provider: 'claude', model: 'claude-haiku-5-5', baseUrl: 'ignored', apiKey: '' }, true)).toEqual({ body: { provider: 'claude', model: 'claude-haiku-5-5' } });
    expect(buildPayload({ provider: 'claude', model: 'claude-opus-5-5', baseUrl: '', apiKey: ' sk-1 ' }, false)).toEqual({ body: { provider: 'claude', model: 'claude-opus-5-5', apiKey: 'sk-1' } });
  });
  it('openai: checks the base URL and the model', () => {
    expect(buildPayload({ provider: 'openai', model: 'm', baseUrl: 'api.groq.com', apiKey: 'k' }, false)).toHaveProperty('error');
    expect(buildPayload({ provider: 'openai', model: ' ', baseUrl: 'https://x/v1', apiKey: 'k' }, false)).toEqual({ error: 'Choose a model.' });
    expect(buildPayload({ provider: 'openai', model: 'm', baseUrl: 'https://x/v1', apiKey: 'k' }, false)).toEqual({ body: { provider: 'openai', baseUrl: 'https://x/v1', model: 'm', apiKey: 'k' } });
  });
});

describe('labels', () => {
  it('names the active brain', () => {
    expect(activeLabel(view({ active: 'user', model: 'claude-opus-5-5' }))).toMatch(/your own model: claude-opus-5-5/);
    expect(activeLabel(view({ active: 'operator', operator: { provider: 'ollama', model: 'qwen' } }))).toMatch(/this server's model \(ollama, qwen\)/);
    expect(activeLabel(view({}))).toMatch(/offline rules brain/);
  });
  it('maps a saved base URL back to its preset', () => {
    expect(presetFor('https://api.groq.com/openai/v1')).toBe('groq');
    expect(presetFor('https://my.host/v1')).toBe('custom');
    expect(presetFor(null)).toBe('custom');
  });
});
