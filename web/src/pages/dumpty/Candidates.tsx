import { useEffect, useState } from 'react';
import type { PipelineStage } from '../../../../shared/types';
import { api } from '../../api';
import type { FairnessReport, PipelineItem } from '../../api';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelTag } from '../../pixel/ui/PixelTag';

const TONE = { Excellent: 'good', Strong: 'good', Good: 'warn', Partial: 'bad' } as const;

const STAGES: Array<{ s: PipelineStage; label: string }> = [
  { s: 'saved', label: 'Saved' }, { s: 'intro_requested', label: 'Intro requested' }, { s: 'intro_made', label: 'Intro made' }, { s: 'hired', label: 'Hired' }, { s: 'archived', label: 'Archived' },
];

export function PipelineTab({ roleId, refreshKey, onChanged }: { roleId: string; refreshKey: number; onChanged(): void }) {
  const [items, setItems] = useState<PipelineItem[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    const load = () => api.dumpty.pipeline(roleId).then((d) => alive && (setItems(d.items), setError(''))).catch((e: Error) => alive && setError(e.message));
    void load();
    const t = setInterval(load, 4000); // intros resolve in the background
    return () => { alive = false; clearInterval(t); };
  }, [roleId, refreshKey]);
  if (error) return <p className="err" role="alert">{error}</p>;
  if (!items) return <p className="muted">Loading…</p>;
  if (items.length === 0) return <p className="empty">Save a candidate or request an intro and they land here.</p>;
  const guarded: PipelineStage[] = ['intro_requested', 'intro_made'];
  return (
    <div className="board">
      {STAGES.map((st) => (
        <section key={st.s} className="board__col" aria-label={st.label}>
          <h4>{st.label} ({items.filter((i) => i.stage === st.s).length})</h4>
          {items.filter((i) => i.stage === st.s).map((i) => (
            <div key={i.id} className="card" style={{ marginBottom: 8 }}>
              <strong className="small">{i.candidate.name}</strong>
              <div className="small muted">{i.candidate.currentTitle}</div>
              <PixelTag tone={TONE[i.candidate.fit]}>{i.candidate.fit}</PixelTag>
              {!guarded.includes(i.stage) && (
                <select className="px-input-inline" aria-label={`Move ${i.candidate.name}`} value={i.stage} onChange={(e) => void api.dumpty.setStage(roleId, i.candidateId, e.target.value as PipelineStage).then(onChanged).catch((er: Error) => setError(er.message))}>
                  <option value="saved">Saved</option>
                  <option value="hired">Hired</option>
                  <option value="archived">Archived</option>
                </select>
              )}
              {i.stage === 'intro_made' && i.candidate.name && <p className="small muted">Contact shared via the outbox.</p>}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

export function SettingsTab({ roleId, blind, onBlind }: { roleId: string; blind: boolean; onBlind(v: boolean): void }) {
  const [fair, setFair] = useState<FairnessReport | null>(null);
  const [hooks, setHooks] = useState<Array<{ id: string; url: string }>>([]);
  const [url, setUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [excl, setExcl] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [listed, setListed] = useState(false);

  useEffect(() => { api.dumpty.role(roleId).then((r) => setListed(!!r.role.listed)).catch(() => undefined); }, [roleId]);
  useEffect(() => { api.dumpty.fairness(roleId).then(setFair).catch(() => undefined); }, [roleId, blind]);
  const loadHooks = () => api.dumpty.webhooks().then((r) => setHooks(r.webhooks)).catch(() => undefined);
  useEffect(() => { void loadHooks(); }, []);

  const wrap = async (fn: () => Promise<void>) => { setErr(''); setMsg(''); try { await fn(); } catch (e) { setErr((e as Error).message); } };

  return (
    <div className="stack">
      <label className="row">
        <input type="checkbox" checked={blind} onChange={(e) => void wrap(async () => { await api.dumpty.setBlind(roleId, e.target.checked); onBlind(e.target.checked); })} />
        Blind mode: hide names while screening
      </label>

      <label className="row">
        <input type="checkbox" checked={listed} onChange={(e) => void wrap(async () => { const r = await api.dumpty.setListed(roleId, e.target.checked); setListed(r.listed); setMsg(r.listed ? 'Listed: candidates see this role on Humpty and can apply.' : 'Unlisted.'); })} />
        List this role on Humpty&apos;s job board (candidates see the summary and pitch, never your criteria)
      </label>

      <div className="card">
        <h4>Fairness check</h4>
        {fair ? (
          <>
            <p className="small">Names were shuffled across {fair.checked} candidates. Largest score change: <strong>{fair.maxScoreDifferenceWhenNamesShuffled}</strong> (should be 0).</p>
            <p className="small muted">Used: {fair.usedFields.join(', ')}. Never used: {fair.neverUsed.join(', ')}.</p>
          </>
        ) : <p className="muted small">Running…</p>}
      </div>

      <div className="card">
        <h4>Exclude people (current employees, past applicants)</h4>
        <div className="row">
          <input className="px-input-inline" style={{ flex: 1 }} aria-label="Names to exclude, comma separated" placeholder="Name one, Name two" value={excl} onChange={(e) => setExcl(e.target.value)} />
          <PixelButton size="sm" onClick={() => void wrap(async () => { const r = await api.dumpty.exclude(roleId, excl.split(',').map((s) => s.trim()).filter(Boolean)); setMsg(`${r.excluded} excluded`); setExcl(''); })}>Exclude</PixelButton>
        </div>
      </div>

      <div className="card">
        <h4>Email digest</h4>
        <PixelButton size="sm" variant="secondary" onClick={() => void wrap(async () => { const r = await api.dumpty.digest(roleId); setMsg(`Digest written to the outbox (${r.sent}).`); })}>Send me a digest now</PixelButton>
      </div>

      <div className="card">
        <h4>Webhooks</h4>
        <p className="small muted">POSTs signed with HMAC-SHA256 on intro and hire events. Public http(s) URLs only.</p>
        <ul className="list" style={{ gap: 6 }}>
          {hooks.map((h) => (
            <li key={h.id} className="row"><code className="small">{h.url}</code><PixelButton size="sm" variant="ghost" onClick={() => void api.dumpty.delWebhook(h.id).then(loadHooks)}>Remove</PixelButton></li>
          ))}
        </ul>
        <div className="row">
          <input className="px-input-inline" style={{ flex: 1 }} aria-label="Webhook URL" placeholder="https://example.com/hook" value={url} onChange={(e) => setUrl(e.target.value)} />
          <PixelButton size="sm" onClick={() => void wrap(async () => { const r = await api.dumpty.addWebhook(url); setSecret(r.secret); setUrl(''); await loadHooks(); })}>Add</PixelButton>
        </div>
        {secret && <p className="small">Signing secret (shown once): <code>{secret}</code></p>}
      </div>
      {msg && <p className="small" role="status">{msg}</p>}
      {err && <p className="err" role="alert">{err}</p>}
    </div>
  );
}
