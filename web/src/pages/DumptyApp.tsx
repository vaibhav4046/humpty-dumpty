import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { ChatMessage, HiringBrief } from '../../../shared/types';
import { api } from '../api';
import type { DumptyHome, RoleWithMeta } from '../api';
import { employerApi } from '../api.employer';
import { AgentChatPanel } from '../components/AgentChatPanel';
import { BrainNote } from '../components/BrainNote';
import { PixelButton } from '../pixel/ui/PixelButton';
import { PixelInput } from '../pixel/ui/PixelInput';
import { PixelPanel } from '../pixel/ui/PixelPanel';
import { PixelTag } from '../pixel/ui/PixelTag';
import '../styles/employer.css';
import { BringRoles } from './dumpty/BringRoles';
import { BriefView } from './dumpty/BriefView';
import { SettingsTab } from './dumpty/Candidates';
import { EmployerSettings } from './dumpty/EmployerSettings';
import { FederatedIntros } from './dumpty/FederatedIntros';
import { PipelineBoard } from './dumpty/PipelineBoard';
import { BriefQuestions } from './dumpty/Questions';
import { RoleSettings } from './dumpty/RoleSettings';
import { Shortlist } from './dumpty/Shortlist';

const greeting = (h: number): string => (h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening');

function HomeSummary({ home, onOpen }: { home: DumptyHome; onOpen(id: string, tab?: string): void }) {
  const t = home.totals;
  const busy = home.roles.filter((r) => r.newCandidates > 0 || r.introsPending > 0 || r.openQuestions > 0);
  return (
    <PixelPanel title={`${greeting(new Date().getHours())}, ${home.firstName}`} tone="ivory">
      {home.roles.length === 0
        ? <p className="small">Bring the roles you already publish, or write one by chatting. Your shortlist and intros show up here.</p>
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

function NewRole({ onOpen, title }: { onOpen(id: string): void; title: string }) {
  const [t, setT] = useState('');
  const [company, setCompany] = useState('');
  const [jd, setJd] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      // a pasted job description fills the brief at once; Dumpty then only asks what it does not say
      const r = jd.trim().length >= 40 ? await employerApi.roleFromText({ text: jd.trim(), company: company.trim(), ...(t.trim() ? { title: t.trim() } : {}) }) : await api.dumpty.createRole(t.trim(), company.trim());
      onOpen(r.role.id);
    } catch (er) { setErr((er as Error).message); } finally { setBusy(false); }
  };
  return (
    <PixelPanel title={title} tone="cream">
      <form className="stack" onSubmit={create}>
        <p className="small">Give it a title, then describe who you need to Dumpty in a short chat. Nothing is published.</p>
        <PixelInput label="Role title" value={t} onChange={(e) => setT(e.target.value)} required={jd.trim().length < 40} minLength={2} maxLength={120} placeholder="Founding Backend Engineer" />
        <PixelInput label="Company" value={company} onChange={(e) => setCompany(e.target.value)} required maxLength={120} />
        <label className="emp-field small">Or paste a job description (optional)
          <textarea className="px-input-inline" rows={5} value={jd} maxLength={20000} onChange={(e) => setJd(e.target.value)} placeholder="Paste the whole posting: Dumpty reads the title, must-haves, pay, team and interview steps from it." />
        </label>
        <p className="small muted">Introductions to real candidates need a verified company: claim your domain under Bring your roles first.</p>
        {err && <p className="err" role="alert">{err}</p>}
        <PixelButton type="submit" loading={busy}>Brief Dumpty</PixelButton>
      </form>
    </PixelPanel>
  );
}

function RoleList({ onOpen }: { onOpen(id: string, tab?: string): void }) {
  const [home, setHome] = useState<DumptyHome | null>(null);
  useEffect(() => { api.dumpty.home().then(setHome).catch(() => undefined); }, []);
  const [roles, setRoles] = useState<RoleWithMeta[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api.dumpty.roles().then((r) => setRoles(r.roles)).catch((e: Error) => setErr(e.message)); }, []);

  if (err) return <p className="err" role="alert">{err}</p>;
  if (!roles) return <p className="app-loading">Waking Dumpty…</p>;

  if (roles.length === 0) {
    return (
      <div className="stack">
        {home && <HomeSummary home={home} onOpen={onOpen} />}
        <BringRoles title="Start with the roles you already have" />
        <NewRole title="Or write a role by chatting" onOpen={(id) => onOpen(id)} />
      </div>
    );
  }

  return (
    <>
      {home && <HomeSummary home={home} onOpen={onOpen} />}
      <div className="row emp-toplinks">
        <Link className="emp-link" to="/dumpty/bring">Bring your roles</Link>
        <Link className="emp-link" to="/dumpty/settings">Notifications</Link>
      </div>
      <div className="grid-2">
        <PixelPanel title="Your roles" tone="glass">
          <ul className="list">
            {roles.map((r) => (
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
        <NewRole title="Write a role by chatting" onOpen={(id) => onOpen(id)} />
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
  const [tick, setTick] = useState(0);
  const [error, setError] = useState('');

  const apply = useCallback((h: { messages: ChatMessage[]; role: RoleWithMeta }) => { setData(h); setBrief(h.role.brief); setVersion(h.role.briefVersion); }, []);
  useEffect(() => {
    setData(null);
    api.dumpty.history(roleId).then(apply).catch((e: Error) => setError(e.message));
  }, [roleId, apply]);

  const bump = useCallback(() => setTick((t) => t + 1), []);
  /** Reload the role only (flags, pitch, link). */
  const reloadRole = useCallback(() => {
    void api.dumpty.role(roleId).then((r) => { setData((d) => (d ? { ...d, role: r.role } : d)); setBrief(r.role.brief); setVersion(r.role.briefVersion); }).catch(() => undefined);
    bump();
  }, [roleId, bump]);
  /** Reload role and chat. Loading the history is what makes Dumpty acknowledge a change made in the forms. */
  const syncChat = useCallback(() => { void api.dumpty.history(roleId).then(apply).catch(() => undefined); bump(); }, [roleId, apply, bump]);

  if (error) return <><p className="err" role="alert">{error}</p><PixelButton onClick={onBack}>Back</PixelButton></>;
  if (!data || !brief) return <p className="app-loading">Waking Dumpty…</p>;
  const role = data.role;

  return (
    <>
      <div className="emp-title">
        <PixelButton size="sm" variant="secondary" onClick={onBack}>← Roles</PixelButton>
        <h2 className="emp-title__text">{role.title} <span className="emp-title__co">· {role.company}</span></h2>
        {role.blind && <PixelTag tone="night">blind until yes</PixelTag>}
        {role.listed ? <PixelTag tone="good">visible</PixelTag> : <PixelTag>private</PixelTag>}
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
              onReplyDone={reloadRole}
            />
          </PixelPanel>
          <div className="stack">
            <BriefQuestions roleId={roleId} refreshKey={tick} onChanged={syncChat} />
            <PixelPanel title="The brief" tone="cream">
              <BriefView roleId={roleId} brief={brief} version={version} onSaved={(b, v) => { setBrief(b); setVersion(v); syncChat(); }} />
            </PixelPanel>
            <PixelPanel title="Role settings" tone="cream">
              <RoleSettings roleId={roleId} pitch={brief.pitch} flags={{ blind: role.blind, listed: !!role.listed, schedulingUrl: role.schedulingUrl ?? '' }} onChanged={reloadRole} />
            </PixelPanel>
          </div>
        </div>
      )}
      {tab === 'candidates' && (
        <PixelPanel title="Shortlist" tone="glass">
          <Shortlist
            roleId={roleId} refreshKey={version} onChanged={bump} blind={role.blind}
            onBlind={(v) => setData((d) => (d ? { ...d, role: { ...d.role, blind: v } } : d))}
            ctx={{ pitch: brief.pitch, schedulingUrl: role.schedulingUrl ?? '', onRoleChanged: reloadRole }}
          />
        </PixelPanel>
      )}
      {tab === 'pipeline' && <PixelPanel title="Pipeline" tone="glass"><PipelineBoard roleId={roleId} refreshKey={tick} onChanged={bump} /><FederatedIntros roleId={roleId} refreshKey={tick} /></PixelPanel>}
      {tab === 'settings' && <PixelPanel title="Fairness, exclusions, hooks" tone="glass"><SettingsTab roleId={roleId} blind={role.blind} /></PixelPanel>}
    </>
  );
}

function Back({ to }: { to: string }) {
  return <p><Link className="emp-link" to={to}>← Your roles</Link></p>;
}

export function DumptyApp() {
  const params = useParams();
  const nav = useNavigate();
  const seg = (params['*'] ?? '').split('/')[0];
  const open = (id: string, tab?: string) => nav(tab && tab !== 'brief' ? `/dumpty/${id}?tab=${tab}` : `/dumpty/${id}`);
  return (
    <div className="emp">
      {seg === 'bring' ? <><Back to="/dumpty" /><BringRoles /></>
        : seg === 'settings' ? <><Back to="/dumpty" /><EmployerSettings /></>
          : seg ? <RoleWorkspace roleId={seg} onBack={() => nav('/dumpty')} />
            : <RoleList onOpen={open} />}
    </div>
  );
}
