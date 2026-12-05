import { useCallback, useEffect, useState } from 'react';
import { del, get, post, put } from '../api';
import { PixelButton } from '../pixel/ui/PixelButton';
import { PixelInput } from '../pixel/ui/PixelInput';
import { PixelPanel } from '../pixel/ui/PixelPanel';
import { CLAUDE_MODELS, PRESETS, activeLabel, buildPayload, presetFor } from './modelSetup';
import type { ModelView, PresetId, Provider } from './modelSetup';

const errText = (e: unknown): string => (e instanceof Error ? e.message : 'something went wrong');

/** "Your AI model": bring your own Claude key or any OpenAI-compatible endpoint to drive your agent. The key is never shown again. */
export function ModelConnectPanel() {
  const [view, setView] = useState<ModelView | null>(null);
  const [provider, setProvider] = useState<Provider>('claude');
  const [preset, setPreset] = useState<PresetId>('openrouter');
  const [baseUrl, setBaseUrl] = useState<string>(PRESETS[0].baseUrl);
  const [model, setModel] = useState<string>(CLAUDE_MODELS[0].id);
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState<'' | 'save' | 'test' | 'remove'>('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const show = useCallback((v: ModelView) => {
    setView(v);
    if (!v.provider) return;
    setProvider(v.provider);
    setModel(v.model ?? '');
    if (v.provider === 'openai') { setPreset(presetFor(v.baseUrl)); setBaseUrl(v.baseUrl ?? ''); }
  }, []);
  useEffect(() => { get<ModelView>('/api/me/llm').then(show).catch((e) => setError(errText(e))); }, [show]);

  const pickProvider = (p: Provider) => {
    setProvider(p); setResult(null);
    setModel(p === 'claude' ? CLAUDE_MODELS[0].id : '');
  };
  const pickPreset = (id: PresetId) => {
    setPreset(id);
    setBaseUrl(PRESETS.find((p) => p.id === id)?.baseUrl ?? '');
  };
  const saved = !!view?.provider;
  // a saved key is reused only for the same provider and address (the server enforces the same rule)
  const canKeepKey = saved && view?.provider === provider && (provider === 'claude' || view?.baseUrl === baseUrl.trim());

  const run = async (kind: 'save' | 'test' | 'remove', fn: () => Promise<void>) => {
    setBusy(kind); setError('');
    try { await fn(); } catch (e) { setError(errText(e)); } finally { setBusy(''); }
  };
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const p = buildPayload({ provider, model, baseUrl, apiKey }, canKeepKey);
    if ('error' in p) { setError(p.error); return; }
    void run('save', async () => { show(await put<ModelView>('/api/me/llm', p.body)); setApiKey(''); setResult(null); });
  };
  const test = () => run('test', async () => {
    const r = await post<ModelView & { ok: boolean; message: string }>('/api/me/llm/test');
    setResult({ ok: r.ok, message: r.message }); show(r);
  });
  const remove = () => run('remove', async () => {
    const v = await del<ModelView>('/api/me/llm');
    setView(v); setApiKey(''); setResult(null);
  });
  const hint = PRESETS.find((p) => p.id === preset)?.hint ?? '';

  return (
    <PixelPanel title="Your AI model" tone="glass">
      <p className="small">Connect your own model and your agent thinks with it. Without one, it uses this server&apos;s model, or the offline rules brain.</p>
      {view && <p role="status" className="small"><strong>{activeLabel(view)}</strong></p>}
      <form className="stack" onSubmit={save}>
        <fieldset className="row" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="small">Provider</legend>
          <label className="small"><input type="radio" name="llm-provider" checked={provider === 'claude'} onChange={() => pickProvider('claude')} /> Claude (Anthropic)</label>
          <label className="small"><input type="radio" name="llm-provider" checked={provider === 'openai'} onChange={() => pickProvider('openai')} /> OpenAI-compatible</label>
        </fieldset>
        {provider === 'claude' ? (
          <label className="small">Model{' '}
            <select value={model} onChange={(e) => setModel(e.target.value)}>{CLAUDE_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
          </label>
        ) : (
          <>
            <label className="small">Service{' '}
              <select value={preset} onChange={(e) => pickPreset(e.target.value as PresetId)}>{PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
            </label>
            <PixelInput label="Base URL (up to /v1)" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} maxLength={300} placeholder="https://my-ollama.example.com/v1" readOnly={preset !== 'custom'} />
            <PixelInput label="Model" value={model} onChange={(e) => setModel(e.target.value)} maxLength={200} placeholder={hint} />
          </>
        )}
        <PixelInput
          label={canKeepKey ? `API key (saved, ends ${view?.keyHint}; leave empty to keep it)` : 'API key'}
          type="password" autoComplete="off" spellCheck={false} value={apiKey} onChange={(e) => setApiKey(e.target.value)} maxLength={400}
        />
        <p className="small muted">Privacy: your agent&apos;s messages about you go to the provider you choose, under their terms. Emails, phone numbers and links are removed first. The key is stored encrypted and never shown again.</p>
        <div className="row">
          <PixelButton type="submit" size="sm" loading={busy === 'save'}>Save</PixelButton>
          {saved && <PixelButton size="sm" variant="secondary" loading={busy === 'test'} onClick={() => void test()}>Test</PixelButton>}
          {saved && <PixelButton size="sm" variant="ghost" loading={busy === 'remove'} onClick={() => void remove()}>Remove</PixelButton>}
        </div>
      </form>
      {result && <p role="status" className={result.ok ? 'small' : 'err'}>{result.ok ? `Test passed: ${result.message}.` : `Test failed: ${result.message}.`}</p>}
      {!result && view?.lastError && <p className="err" role="alert">Last problem: {view.lastError}</p>}
      {error && <p className="err" role="alert">{error}</p>}
    </PixelPanel>
  );
}
