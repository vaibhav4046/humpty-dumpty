import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { ChatMessage, HiringBrief } from '../../../shared/types';
import { api } from '../api';
import type { RoleWithMeta } from '../api';
import { AgentChatPanel } from '../components/AgentChatPanel';
import { PixelButton } from '../pixel/ui/PixelButton';
import { PixelInput } from '../pixel/ui/PixelInput';
import { PixelPanel } from '../pixel/ui/PixelPanel';
import { PixelTag } from '../pixel/ui/PixelTag';
import { BriefView } from './dumpty/BriefView';
import { CandidatesTab, PipelineTab, SettingsTab } from './dumpty/Candidates';

function RoleList({ onOpen }: { onOpen(id: string): void }) {
  const [roles, setRoles] = useState<RoleWithMeta[] | null>(null);
  const [title, setTitle] = useState('');
  const [company, setCompany] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.dumpty.roles().then((r) => setRoles(r.roles)).catch((e: Error) => setErr(e.message)), []);
  useEffect(() => { void load(); }, [load]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try { const r = await api.dumpty.createRole(title.trim(), company.trim()); onOpen(r.role.id); } catch (er) { setErr((er as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="grid-2">
      <PixelPanel title="Your roles" tone="glass">
        {!roles && <p className="muted">Loading…</p>}
        {roles?.length === 0 && <p className="empty">No roles yet. Open one on the right and brief Dumpty.</p>}
        <ul className="list">
          {roles?.map((r) => (
            <li key={r.id} className="card">
              <div className="card__head">
                <div><h4>{r.title}</h4><div className="small muted">{r.company} · brief v{r.briefVersion} · {Math.round(r.brief.completeness * 100)}% complete</div></div>
                <PixelTag tone="info">{r.pipelineCount ?? 0} in pipeline</PixelTag>
              </div>
              <PixelButton size="sm" onClick={() => onOpen(r.id)}>Open</PixelButton>
            </li>
          ))}
        </ul>
      </PixelPanel>
      <PixelPanel title="New role" tone="cream">
        <form className="stack" onSubmit={create}>
          <PixelInput label="Role title" value={title} onChange={(e) => setTitle(e.target.value)} required minLength={2} maxLength={120} placeholder="Founding Backend Engineer" />
          <PixelInput label="Company" value={company} onChange={(e) => setCompany(e.target.value)} required maxLength={120} />
          {err && <p className="err" role="alert">{err}</p>}
          <PixelButton type="submit" loading={busy}>Brief Dumpty</PixelButton>
        </form>
      </PixelPanel>
    </div>
  );
}

type Tab = 'brief' | 'candidates' | 'pipeline' | 'settings';

function RoleWorkspace({ roleId, onBack }: { roleId: string; onBack(): void }) {
  const [tab, setTab] = useState<Tab>('brief');
  const [data, setData] = useState<{ messages: ChatMessage[]; role: RoleWithMeta } | null>(null);
  const [brief, setBrief] = useState<HiringBrief | null>(null);
  const [version, setVersion] = useState(1);
  const [blind, setBlind] = useState(false);
  const [tick, setTick] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    setData(null);
    api.dumpty.history(roleId).then((h) => { setData(h); setBrief(h.role.brief); setVersion(h.role.briefVersion); setBlind(h.role.blind); }).catch((e: Error) => setError(e.message));
  }, [roleId]);

  const bump = useCallback(() => setTick((t) => t + 1), []);
  if (error) return <><p className="err" role="alert">{error}</p><PixelButton onClick={onBack}>Back</PixelButton></>;
  if (!data || !brief) return <p className="app-loading">Waking Dumpty…</p>;

  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <PixelButton size="sm" variant="secondary" onClick={onBack}>← Roles</PixelButton>
        <h3 style={{ margin: 0, color: 'var(--px-ivory)', textShadow: '2px 2px 0 var(--px-ink)' }}>{data.role.title} · {data.role.company}</h3>
        {blind && <PixelTag tone="night">blind mode</PixelTag>}
      </div>
      <div className="tabbar" role="tablist" aria-label="Role sections">
        {([['brief', 'Brief'], ['candidates', 'Candidates'], ['pipeline', 'Pipeline'], ['settings', 'Fairness & hooks']] as Array<[Tab, string]>).map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      {tab === 'brief' && (
        <div className="grid-2">
          <PixelPanel title="Dumpty" tone="glass">
            <AgentChatPanel
              who="dumpty" path="/api/dumpty/chat" extra={{ roleId }} initial={data.messages}
              placeholder="Describe who you need, or say 'make Postgres a nice-to-have'"
              onEvent={(e) => { if (e.type === 'brief') setBrief(e.brief); }}
              onReplyDone={() => { void api.dumpty.role(roleId).then((r) => { setBrief(r.role.brief); setVersion(r.role.briefVersion); }); bump(); }}
            />
          </PixelPanel>
          <PixelPanel title="The brief" tone="cream">
            <BriefView roleId={roleId} brief={brief} version={version} onSaved={(b, v) => { setBrief(b); setVersion(v); bump(); }} />
          </PixelPanel>
        </div>
      )}
      {tab === 'candidates' && <PixelPanel title="Shortlist" tone="glass"><CandidatesTab roleId={roleId} refreshKey={tick + version} onChanged={bump} /></PixelPanel>}
      {tab === 'pipeline' && <PixelPanel title="Pipeline" tone="glass"><PipelineTab roleId={roleId} refreshKey={tick} onChanged={bump} /></PixelPanel>}
      {tab === 'settings' && <PixelPanel title="Fairness, exclusions, hooks" tone="glass"><SettingsTab roleId={roleId} blind={blind} onBlind={(v) => { setBlind(v); bump(); }} /></PixelPanel>}
    </>
  );
}

export function DumptyApp() {
  const params = useParams();
  const nav = useNavigate();
  const roleId = (params['*'] ?? '').split('/')[0];
  return roleId
    ? <RoleWorkspace roleId={roleId} onBack={() => nav('/dumpty')} />
    : <RoleList onOpen={(id) => nav(`/dumpty/${id}`)} />;
}
