import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { trustApi } from '../../api.trust';
import type { Decision, FedConsent, FedIntro } from '../../api.trust';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelPanel } from '../../pixel/ui/PixelPanel';
import { PixelTag } from '../../pixel/ui/PixelTag';
import '../../styles/candidate.css';
import '../../styles/trust.css';
import { DeleteAccountPanel } from '../DeleteAccountPanel';
import { INTRO_STATUS_LABEL, INTRO_STATUS_TONE, answerNote, describeDecision, sortIntros } from './privacyLogic';

const errText = (e: unknown): string => (e instanceof Error ? e.message : 'something went wrong');
const day = (iso: string): string => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); };

export function ShareAcrossServers() {
  const [c, setC] = useState<FedConsent | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { trustApi.consent().then(setC).catch((e) => setError(errText(e))); }, []);
  const toggle = async (share: boolean) => {
    setBusy(true); setError('');
    try { const r = await trustApi.setShare(share); setC((cur) => (cur ? { ...cur, ...r } : cur)); } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };
  if (!c) return error ? <p className="err" role="alert">{error}</p> : <p className="muted" role="status">Loading your sharing choice…</p>;
  return (
    <div className="stack">
      <label className="hc-switch">
        <input type="checkbox" checked={c.shareAcrossInstances} disabled={busy} onChange={(e) => void toggle(e.target.checked)} />
        <span><strong>Let employers on other servers find me</strong>
          <span className="small muted hc-switch__hint">Some employers run their own copy of Humpty &amp; Dumpty. When this is on, servers your admin trusts can see a small anonymous card about you. They never see your name or email.</span>
        </span>
      </label>
      <div role="status" className="row">
        <PixelTag tone={c.active ? 'good' : 'neutral'}>{c.active ? 'Visible on other servers' : 'Not visible on other servers'}</PixelTag>
        <span className="small">{c.active ? 'Both switches are on.' : c.shareAcrossInstances && !c.discoverable ? 'This is on, but you are not discoverable yet, so nothing is shared.' : 'Nothing about you leaves this server.'}</span>
      </div>
      {c.shareAcrossInstances && !c.discoverable && <p className="small">Turn on “discoverable” in <Link to="/humpty">Humpty</Link> for this to take effect.</p>}
      <div className="hc-share">
        <div><strong className="small">What other servers can see:</strong> <span className="small">{c.shared.join(', ')}.</span></div>
        <div><strong className="small">Never shared:</strong> <span className="small">{c.neverShared.join(', ')}.</span></div>
      </div>
      <p className="small muted" style={{ margin: 0 }}>{c.note}</p>
      {error && <p className="err" role="alert">{error}</p>}
    </div>
  );
}

function IntroRequest({ intro, onAnswered }: { intro: FedIntro; onAnswered(i: FedIntro): void }) {
  const [busy, setBusy] = useState<'' | 'yes' | 'no'>('');
  const [error, setError] = useState('');
  const pending = intro.status === 'requested';
  const answer = async (accept: boolean) => {
    setBusy(accept ? 'yes' : 'no'); setError('');
    try { onAnswered((await trustApi.decideIntro(intro.id, accept)).intro); } catch (e) { setError(errText(e)); } finally { setBusy(''); }
  };
  return (
    <li className="card" data-intro={intro.status}>
      <div className="card__head">
        <h4>{intro.role.title} at {intro.role.company}</h4>
        <PixelTag tone={INTRO_STATUS_TONE[intro.status]}>{INTRO_STATUS_LABEL[intro.status]}</PixelTag>
      </div>
      <p className="small muted" style={{ margin: 0 }}>Came from {intro.peer?.host ?? 'another server'} · {day(intro.createdAt)}</p>
      {intro.pitch && <blockquote className="hc-pitch"><span className="small muted">What they said:</span><br />{intro.pitch}</blockquote>}
      {pending && (
        <div className="hc-share">
          <div><strong className="small">Only if you say yes, they get:</strong> <span className="small">{(intro.willShare ?? ['your name', 'your email']).join(', ')}</span></div>
          <div><strong className="small">They never get:</strong> <span className="small">{(intro.willNotShare ?? []).join(', ')}</span></div>
        </div>
      )}
      <p className="small" style={{ margin: 0 }} role={pending ? undefined : 'status'}>{answerNote(intro)}</p>
      {error && <p className="err" role="alert">{error}</p>}
      {pending && (
        <div className="row">
          <PixelButton size="sm" loading={busy === 'yes'} disabled={busy === 'no'} onClick={() => void answer(true)}>Yes, share my name and email</PixelButton>
          <PixelButton size="sm" variant="secondary" loading={busy === 'no'} disabled={busy === 'yes'} onClick={() => void answer(false)}>No thanks, share nothing</PixelButton>
        </div>
      )}
    </li>
  );
}

export function FederationInbox() {
  const [list, setList] = useState<FedIntro[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => { trustApi.intros().then((r) => { setList(r.intros); setError(''); }).catch((e) => setError(errText(e))); }, []);
  useEffect(load, [load]);
  if (error) return <div className="stack"><p className="err" role="alert">{error}</p><div className="row"><PixelButton size="sm" variant="secondary" onClick={load}>Try again</PixelButton></div></div>;
  if (!list) return <p className="muted" role="status">Loading requests…</p>;
  if (list.length === 0) return <p className="empty" style={{ padding: '12px 0' }}>No requests from other servers. If one arrives it shows up here, and nothing is shared until you say yes.</p>;
  return <ul className="list">{sortIntros(list).map((i) => <IntroRequest key={i.id} intro={i} onAnswered={(u) => setList((l) => (l ? l.map((x) => (x.id === u.id ? u : x)) : l))} />)}</ul>;
}

export function DecisionList() {
  const [rows, setRows] = useState<Decision[] | null>(null);
  const [note, setNote] = useState('');
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);
  const load = useCallback((before?: number) => {
    setMore(before !== undefined);
    trustApi.decisions(before).then((r) => { setRows((cur) => (before !== undefined && cur ? [...cur, ...r.decisions] : r.decisions)); setNote(r.note); setNext(r.decisions.length >= 50 ? r.next : null); setError(''); }).catch((e) => setError(errText(e))).finally(() => setMore(false));
  }, []);
  useEffect(() => load(), [load]);
  if (error) return <div className="stack"><p className="err" role="alert">{error}</p><div className="row"><PixelButton size="sm" variant="secondary" onClick={() => load()}>Try again</PixelButton></div></div>;
  if (!rows) return <p className="muted" role="status">Loading decisions…</p>;
  if (rows.length === 0) return <p className="empty" style={{ padding: '12px 0' }}>Nothing yet. When Humpty ranks jobs for you or an employer shortlists you, each step is written here with its reasons.</p>;
  return (
    <div className="stack">
      <p className="small muted">{note}</p>
      <ul className="list" aria-label="Automated decisions about you">
        {rows.map((d) => {
          const v = describeDecision(d);
          return (
            <li key={v.id} className="card trust-decision">
              <div className="card__head">
                <h4>{v.title}</h4>
                <PixelTag tone={v.automated ? 'info' : 'neutral'}>{v.automated ? 'by the software' : 'your choice'}</PixelTag>
              </div>
              <p className="small muted" style={{ margin: 0 }}>{day(v.when)}{d.yourPart === 'actor' ? ' · triggered by you' : ''}</p>
              {v.facts.length > 0 && <p className="small" style={{ margin: 0 }}>{v.facts.join(' · ')}</p>}
              {v.reasons.length > 0 && <ul className="reasons">{v.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
              {v.howToOverride && <p className="small trust-override"><strong>What you can do:</strong> {v.howToOverride}</p>}
            </li>
          );
        })}
      </ul>
      {next !== null && <div className="row"><PixelButton size="sm" variant="secondary" loading={more} onClick={() => load(next)}>Show older</PixelButton></div>}
    </div>
  );
}

/** /humpty/privacy: what is shared, who asked to meet you, what was decided about you, your copy of the data, and deleting it all. */
export function PrivacyPage() {
  return (
    <div className="stack trust" style={{ maxWidth: 760, margin: '0 auto' }}>
      <PixelPanel tone="cream" aria-label="About this page">
        <h2 className="trust__h">Your privacy and decisions</h2>
        <p className="small" style={{ margin: '6px 0 0' }}>What other servers can see, who has asked to meet you, what was decided about you, and how to take your data or leave. <Link to="/humpty">Back to Humpty</Link></p>
      </PixelPanel>
      <PixelPanel title="Sharing across servers" tone="glass"><ShareAcrossServers /></PixelPanel>
      <PixelPanel title="Introduction requests from other servers" tone="glass"><FederationInbox /></PixelPanel>
      <PixelPanel title="Automated decisions about you" tone="glass"><DecisionList /></PixelPanel>
      <PixelPanel title="Download my data" tone="glass">
        <p className="small">Two JSON files. The first is everything this service holds about you. The second is only the automated decisions: ids, scores and the reasons shown at the time.</p>
        <div className="row">
          <a className="px-btn px-btn--secondary px-btn--sm" href="/api/me/export" download>Download my data</a>
          <a className="px-btn px-btn--secondary px-btn--sm" href="/api/me/decisions/export" download>Download my decisions</a>
        </div>
      </PixelPanel>
      <DeleteAccountPanel role="candidate" />
    </div>
  );
}
