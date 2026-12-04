import { useEffect, useState } from 'react';
import { api } from '../../api';
import type { FairnessReport } from '../../api';
import { PixelButton } from '../../pixel/ui/PixelButton';

/** Fairness check, exclusions, digest and webhooks. Blind mode, scheduling and visibility live in Role settings on the Brief tab. */
export function SettingsTab({ roleId, blind }: { roleId: string; blind: boolean }) {
  const [fair, setFair] = useState<FairnessReport | null>(null);
  const [hooks, setHooks] = useState<Array<{ id: string; url: string }>>([]);
  const [url, setUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [excl, setExcl] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => { api.dumpty.fairness(roleId).then(setFair).catch(() => undefined); }, [roleId, blind]);
  const loadHooks = () => api.dumpty.webhooks().then((r) => setHooks(r.webhooks)).catch(() => undefined);
  useEffect(() => { void loadHooks(); }, []);

  const wrap = async (fn: () => Promise<void>) => { setErr(''); setMsg(''); try { await fn(); } catch (e) { setErr((e as Error).message); } };

  return (
    <div className="stack">
      <div className="card">
        <h4>Fairness check</h4>
        {fair ? (
          <>
            <p className="small">Blind mode is <strong>{blind ? 'on' : 'off'}</strong> for this role (change it in Role settings on the Brief tab). Names were shuffled across {fair.checked} candidates. Largest score change: <strong>{fair.maxScoreDifferenceWhenNamesShuffled}</strong> (should be 0).</p>
            <p className="small muted">Used: {fair.usedFields.join(', ')}. Never used: {fair.neverUsed.join(', ')}.</p>
          </>
        ) : <p className="muted small">Running…</p>}
      </div>

      <div className="card">
        <h4>Exclude people (current employees, past applicants)</h4>
        <div className="row">
          <input className="px-input-inline emp-grow" aria-label="Names to exclude, comma separated" placeholder="Name one, Name two" value={excl} onChange={(e) => setExcl(e.target.value)} />
          <PixelButton size="sm" onClick={() => void wrap(async () => { const r = await api.dumpty.exclude(roleId, excl.split(',').map((s) => s.trim()).filter(Boolean)); setMsg(`${r.excluded} excluded`); setExcl(''); })}>Exclude</PixelButton>
        </div>
      </div>

      <div className="card">
        <h4>Email digest</h4>
        <PixelButton size="sm" variant="secondary" onClick={() => void wrap(async () => { const r = await api.dumpty.digest(roleId); setMsg(r.sent ? `Digest written to the outbox (${r.sent}).` : 'Nothing new to put in a digest yet.'); })}>Send me a digest now</PixelButton>
      </div>

      <div className="card">
        <h4>Webhooks</h4>
        <p className="small muted">POSTs signed with HMAC-SHA256 on intro and hire events. Public http(s) URLs only.</p>
        <ul className="list" style={{ gap: 6 }}>
          {hooks.map((h) => (
            <li key={h.id} className="row"><code className="small emp-wrap">{h.url}</code><PixelButton size="sm" variant="ghost" onClick={() => void api.dumpty.delWebhook(h.id).then(loadHooks)}>Remove</PixelButton></li>
          ))}
        </ul>
        <div className="row">
          <input className="px-input-inline emp-grow" aria-label="Webhook URL" placeholder="https://example.com/hook" value={url} onChange={(e) => setUrl(e.target.value)} />
          <PixelButton size="sm" onClick={() => void wrap(async () => { const r = await api.dumpty.addWebhook(url); setSecret(r.secret); setUrl(''); await loadHooks(); })}>Add</PixelButton>
        </div>
        {secret && <p className="small">Signing secret (shown once): <code className="emp-wrap">{secret}</code></p>}
      </div>
      {msg && <p className="small" role="status">{msg}</p>}
      {err && <p className="err" role="alert">{err}</p>}
    </div>
  );
}
