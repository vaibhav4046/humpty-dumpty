import { useCallback, useEffect, useState } from 'react';
import { del, get, post } from '../api';
import { PixelButton } from '../pixel/ui/PixelButton';
import { PixelInput } from '../pixel/ui/PixelInput';
import { PixelPanel } from '../pixel/ui/PixelPanel';
import { expiryLabel, lastUsedLabel, snippets } from './mcpSetup';
import type { TokenView } from './mcpSetup';

const errText = (e: unknown): string => (e instanceof Error ? e.message : 'something went wrong');
const EXPIRY = [{ days: 0, label: 'Never expires' }, { days: 30, label: '30 days' }, { days: 90, label: '90 days' }, { days: 365, label: '1 year' }];

/** "Connect an AI tool (MCP)": make a personal access token and copy the setup for Claude Code, Claude Desktop or Cursor. */
export function McpConnectPanel() {
  const [tokens, setTokens] = useState<TokenView[]>([]);
  const [name, setName] = useState('');
  const [days, setDays] = useState(0);
  const [scope, setScope] = useState<'write' | 'read'>('write');
  const [fresh, setFresh] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => get<{ tokens: TokenView[] }>('/api/tokens').then((r) => setTokens(r.tokens)).catch((e) => setError(errText(e))), []);
  useEffect(() => { void load(); }, [load]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const r = await post<{ token: string }>('/api/tokens', { name: name.trim() || 'My AI tool', ...(days ? { expiresInDays: days } : {}), ...(scope === 'read' ? { scope } : {}) });
      setFresh(r.token); setName(''); await load();
    } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  };
  const revoke = async (id: string) => {
    setError('');
    try { await del(`/api/tokens/${id}`); setFresh(null); await load(); } catch (err) { setError(errText(err)); }
  };
  const copy = (text: string) => { void navigator.clipboard?.writeText(text); };

  return (
    <PixelPanel title="Connect an AI tool (MCP)" tone="glass">
      <p className="small">Let Claude Code, Claude Desktop or Cursor search jobs, edit your profile or run your hiring from a chat. A token acts as you with your account type, through MCP or the REST API (Authorization: Bearer), and can never contact anyone: introductions still need the other person&apos;s yes. It cannot manage tokens, your model key, password or account. Details in docs/MCP.md and docs/API.md.</p>
      <form className="stack" onSubmit={(e) => void create(e)}>
        <PixelInput label="Name this token" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Claude Code on my laptop" />
        <label className="small">Expires{' '}
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>{EXPIRY.map((o) => <option key={o.days} value={o.days}>{o.label}</option>)}</select>
        </label>
        <label className="small">Access{' '}
          <select value={scope} onChange={(e) => setScope(e.target.value === 'read' ? 'read' : 'write')}>
            <option value="write">Read and write</option>
            <option value="read">Read only</option>
          </select>
        </label>
        <div className="row"><PixelButton type="submit" size="sm" loading={busy}>Create token</PixelButton></div>
      </form>
      {error && <p className="err" role="alert">{error}</p>}
      {fresh && <p role="status" className="small"><strong>Copy it now: it is shown once.</strong> The setup below already contains it.</p>}
      {snippets(window.location.origin, fresh ?? undefined).map((s) => (
        <details key={s.id} open={!!fresh && s.id === 'claude-code'}>
          <summary>{s.label}</summary>
          <p className="small muted">{s.where}</p>
          <pre className="small" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{s.text}</pre>
          <PixelButton size="sm" variant="secondary" onClick={() => copy(s.text)}>Copy {s.label} setup</PixelButton>
        </details>
      ))}
      {tokens.length > 0 && (
        <ul className="stack">
          {tokens.map((t) => (
            <li key={t.id} className="row">
              <span className="small"><strong>{t.name}</strong> <code>{t.hint}</code> · {t.scope === 'read' ? 'read only' : 'read and write'} · {expiryLabel(t)} · {lastUsedLabel(t)}</span>
              <PixelButton size="sm" variant="ghost" aria-label={`Revoke ${t.name}`} onClick={() => void revoke(t.id)}>Revoke</PixelButton>
            </li>
          ))}
        </ul>
      )}
    </PixelPanel>
  );
}
