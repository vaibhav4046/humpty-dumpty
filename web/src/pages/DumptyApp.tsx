import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { ChatMessage, HiringBrief } from '../../../shared/types';
import { api } from '../api';
import type { DumptyHome, RoleWithMeta } from '../api';
import { AgentChatPanel } from '../components/AgentChatPanel';
import { BrainNote } from '../components/BrainNote';
import { PixelButton } from '../pixel/ui/PixelButton';
import { PixelInput } from '../pixel/ui/PixelInput';
import { PixelPanel } from '../pixel/ui/PixelPanel';
import { PixelTag } from '../pixel/ui/PixelTag';
import { BriefView } from './dumpty/BriefView';
import { PipelineTab, SettingsTab } from './dumpty/Candidates';
import { BriefQuestions } from './dumpty/Questions';
import { Shortlist } from './dumpty/Shortlist';

const greeting = (h: number): string => (h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening');

function HomeSummary({ home, onOpen }: { home: DumptyHome; onOpen(id: string, tab?: string): void }) {
  const t = home.totals;
  const busy = home.roles.filter((r) => r.newCandidates > 0 || r.introsPending > 0 || r.openQuestions > 0);
  return (
    <PixelPanel title={`${greeting(new Date().getHours())}, ${home.firstName}`} tone="ivory">
      {home.roles.length === 0
        ? <p className="small">Open a role and brief Dumpty. Your shortlist and intros show up here.</p>
        : (
          <>
            <p className="small"><strong>{t.newCandidates}</strong> new {t.newCandidates === 1 ? 'candidate' : 'candidates'} to review · <strong>{t.introsPending}</strong> {t.introsPending === 1 ? 'intro' : 'intros'} waiting on a candidate · <strong>{t.introsAccepted}</strong> accepted</p>
            <ul className="list">
              {busy.map((r) => (
                <li key={r.id} className="row">
                  <b>{r.title}</b>
                  {r.newCandidates > 0 && <PixelButton size="sm" onClick={() => onOpen(r.id, 'candidates')}>{r.newCandidates} new</PixelButton>}
                  {r.introsPending > 0 && <PixelTag tone="warn">{r.introsPending} intro pending</PixelTag>}
                  {r.openQuestions > 0 && <PixelButton size="sm" variant="secondary" onClick={() => onOpen(r.id, 'brief')}>{r.openQuestions} questions</PixelButton>}
                </li>
              ))}
              {busy.length === 0 && <li className="small muted">Nothing needs you right now.</li>}
            </ul>
          </>
        )}
    </PixelPanel>
  );
}

function RoleList({ onOpen }: { onOpen(id: string, tab?: string): void }) {
  const [home, setHome] = useState<DumptyHome | null>(null);
  useEffect(() => { api.dumpty.home().then(setHome).catch(() => undefined); }, []);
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
    <>
    {home && <HomeSummary home={home} onOpen={onOpen} />}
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
    </>
  );
}

type Tab = 'brief' | 'candidates' | 'pipeline' | 'settings';
const isTab = (s: string | null): s is Tab => s === 'brief' || s === 'candidates' || s === 'pipeline' || s === 'settings';

function RoleWorkspace({ roleId, onBack }: { roleId: string; onBack(): void }) {
  const [sp, setSp] = useSearchParams();
  const requested = sp.get('tab');
  // The URL is the source of truth: ?tab=candidates&review=<id> is shareable and Back works.
  const tab: Tab = sp.get('review') ? 'candidates' : isTab(requested) ? requested : 'brief';
  const setTab = (t: Tab) => setSp(t === 'brief' ? {} : { tab: t });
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
            <BrainNote />
            <AgentChatPanel
              who="dumpty" path="/api/dumpty/chat" extra={{ roleId }} initial={data.messages}
              placeholder="Describe who you need, or say 'make Postgres a nice-to-have'"
              onEvent={(e) => { if (e.type === 'brief') setBrief(e.brief); }}
              onReplyDone={() => { void api.dumpty.role(roleId).then((r) => { setBrief(r.role.brief); setVersion(r.role.briefVersion); }); bump(); }}
            />
          </PixelPanel>
          <div className="stack">
            <BriefQuestions roleId={roleId} refreshKey={tick} onChanged={() => { void api.dumpty.role(roleId).then((r) => { setBrief(r.role.brief); setVersion(r.role.briefVersion); }); bump(); }} />
            <PixelPanel title="The brief" tone="cream">
              <BriefView roleId={roleId} brief={brief} version={version} onSaved={(b, v) => { setBrief(b); setVersion(v); bump(); }} />
            </PixelPanel>
          </div>
        </div>
      )}
      {tab === 'candidates' && <PixelPanel title="Shortlist" tone="glass"><Shortlist roleId={roleId} refreshKey={version} onChanged={bump} /></PixelPanel>}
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
    : <RoleList onOpen={(id, tab) => nav(tab && tab !== 'brief' ? `/dumpty/${id}?tab=${tab}` : `/dumpty/${id}`)} />;
}
