import { useCallback, useEffect, useRef, useState } from 'react';
import { candidateApi } from '../../api.candidate';
import type { IntroCard, IntroSummary, IntroX } from '../../api.candidate';
import { api } from '../../api';
import { DemoBadge } from '../../components/chrome/DemoBadge';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelTag } from '../../pixel/ui/PixelTag';

const STAGE_LABEL: Record<string, string> = {
  saved: 'employer: shortlisted', intro_requested: 'employer: asked to meet you', intro_made: 'employer: introduced', screen: 'employer: screening',
  interview: 'employer: interviewing', offer: 'employer: offer stage', hired: 'employer: hired', archived: 'employer: closed this', withdrawn: 'you withdrew',
};
/** The employer's pipeline stage for you, in plain words. */
export const stageLabel = (s: string): string => STAGE_LABEL[s] ?? `employer: ${s.replace(/_/g, ' ')}`;
import '../../styles/candidate.css';
import { OPT_IN_LABEL } from './profileLogic';

const POLL_MS = 60_000;

/** Pending-intro count for the tab badge and the Home card: polled every 60 s, on focus, and whenever `refreshKey` changes. */
export function usePendingIntros(refreshKey: number): { summary: IntroSummary | null; refresh(): void } {
  const [summary, setSummary] = useState<IntroSummary | null>(null);
  const alive = useRef(true);
  const refresh = useCallback(() => { candidateApi.summary().then((s) => alive.current && setSummary(s)).catch(() => undefined); }, []);
  useEffect(() => {
    alive.current = true;
    refresh();
    const t = setInterval(refresh, POLL_MS);
    const onFocus = () => { if (document.visibilityState !== 'hidden') refresh(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => { alive.current = false; clearInterval(t); window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus); };
  }, [refresh, refreshKey]);
  return { summary, refresh };
}

const STATUS_LABEL: Record<IntroX['status'], string> = { requested: 'waiting for you', accepted: 'you said yes', declined: 'you said not now', withdrawn: 'withdrawn' };
const STATUS_TONE = { requested: 'warn', accepted: 'good', declined: 'neutral', withdrawn: 'bad' } as const;

function CardFacts({ card, pending }: { card: IntroCard; pending: boolean }) {
  return (
    <>
      <dl className="xp__facts">
        <dt>Pay</dt><dd>{card.pay.text}</dd>
        <dt>Location</dt><dd>{card.location || 'Not stated'}</dd>
        <dt>Work mode</dt><dd>{card.workMode || 'Not stated'}</dd>
        <dt>Your fit</dt><dd><PixelTag tone={card.fit.label === 'Partial' ? 'bad' : card.fit.label === 'Good' ? 'warn' : 'good'}>{card.fit.label}</PixelTag></dd>
      </dl>
      {(card.fit.reasons.length > 0 || card.fit.gaps.length > 0) && (
        <ul className="reasons">
          {card.fit.reasons.slice(0, 3).map((r) => <li key={r}>{r}</li>)}
          {card.fit.gaps.slice(0, 3).map((g) => <li key={g} className="gap">{g}</li>)}
        </ul>
      )}
      <blockquote className="hc-pitch"><span className="small muted">What they said about you:</span><br />{card.pitch}</blockquote>
      <div className="hc-share">
        <div><strong className="small">{pending ? 'This will be shared:' : 'Was shared:'}</strong> <span className="small">{card.willShare.join(', ')}</span></div>
        <div><strong className="small">{pending ? 'Will NOT be shared:' : 'Was not shared:'}</strong> <span className="small">{card.willNotShare.join(', ')}</span></div>
      </div>
    </>
  );
}

function IntroItem({ intro, onChanged }: { intro: IntroX; onChanged(): void }) {
  const [busy, setBusy] = useState<'' | 'yes' | 'no' | 'revoke'>('');
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const card = intro.card;
  const run = async (kind: 'yes' | 'no' | 'revoke') => {
    setBusy(kind); setError('');
    try {
      if (kind === 'revoke') setMessage((await candidateApi.revokeIntro(intro.id)).message);
      else await api.humpty.decideIntro(intro.id, kind === 'yes');
      setConfirming(false);
      onChanged();
    } catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  };
  return (
    <li className="card" data-intro={intro.status}>
      <div className="card__head">
        <h4>{card ? `${card.roleTitle} at ${card.company}` : intro.role ? `${intro.role.title} at ${intro.role.company}` : 'Introduction request'}</h4>
        <div className="row">
          <DemoBadge isDemo={card?.isDemo === true} /><PixelTag tone={STATUS_TONE[intro.status]}>{STATUS_LABEL[intro.status]}</PixelTag>
          {card?.verifiedCompany && <PixelTag tone="good">{card.verifiedCompany.domainMatch ? 'verified company' : `domain verified: ${card.verifiedCompany.domain}`}</PixelTag>}
          {card?.stage && <PixelTag tone="info" data-testid="intro-stage">{stageLabel(card.stage)}</PixelTag>}
        </div>
      </div>
      {card ? <CardFacts card={card} pending={intro.status === 'requested'} /> : <p className="small">{intro.pitch}</p>}
      {error && <p className="err" role="alert">{error}</p>}
      {intro.status === 'requested' && (
        <div className="row">
          <PixelButton size="sm" loading={busy === 'yes'} disabled={busy === 'no'} onClick={() => void run('yes')}>Yes, introduce me</PixelButton>
          <PixelButton size="sm" variant="secondary" loading={busy === 'no'} disabled={busy === 'yes'} onClick={() => void run('no')}>Not now</PixelButton>
        </div>
      )}
      {intro.status === 'accepted' && (
        <div className="stack" style={{ gap: 6 }}>
          <p className="small muted" style={{ margin: 0 }}>Your contact details were shared. Check the Outbox.</p>
          {card?.canRevoke !== false && !confirming && <div className="row"><PixelButton size="sm" variant="secondary" onClick={() => setConfirming(true)}>Withdraw</PixelButton></div>}
          {confirming && (
            <div className="hc-confirm" role="alertdialog" aria-label="Withdraw this introduction">
              <p className="small" style={{ margin: 0 }}>{card?.revokeNote ?? 'Details already shared cannot be taken back.'}</p>
              <div className="row">
                <PixelButton size="sm" variant="danger" loading={busy === 'revoke'} onClick={() => void run('revoke')}>Yes, withdraw</PixelButton>
                <PixelButton size="sm" variant="ghost" onClick={() => setConfirming(false)}>Keep it</PixelButton>
              </div>
            </div>
          )}
        </div>
      )}
      {intro.status === 'withdrawn' && <p className="small" role="status">{message || (card && !card.alreadyShared ? 'The employer withdrew this request before you answered. Nothing was shared.' : card?.revokeNote || 'You withdrew. Details already shared cannot be taken back.')}</p>}
    </li>
  );
}

export function IntrosTab({ refreshKey, network, onNetwork, onChanged }: { refreshKey: number; network: boolean; onNetwork(v: boolean): void; onChanged(): void }) {
  const [data, setData] = useState<IntroX[] | null>(null);
  const [error, setError] = useState('');
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    candidateApi.intros().then((d) => { if (alive) { setData(d.intros); setError(''); } }).catch((e: Error) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [n, refreshKey]);
  useEffect(() => { const t = setInterval(() => setN((x) => x + 1), 15_000); return () => clearInterval(t); }, []);
  const changed = () => { setN((x) => x + 1); onChanged(); };

  if (error) return <p className="err" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  if (data.length === 0) {
    return (
      <div className="stack">
        <p className="empty" style={{ padding: '12px 0' }}>
          {network
            ? 'No employer has asked to meet you yet. You are discoverable, so a request will show up here and in the tab badge. Nothing is shared until you say yes.'
            : 'No introduction requests, and none can arrive: no employer can find you yet.'}
        </p>
        {!network && <div className="row" style={{ justifyContent: 'center' }}><PixelButton onClick={() => onNetwork(true)}>{OPT_IN_LABEL}</PixelButton></div>}
      </div>
    );
  }
  return <ul className="list">{data.map((i) => <IntroItem key={i.id} intro={i} onChanged={changed} />)}</ul>;
}
