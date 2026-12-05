import { useEffect, useState } from 'react';
import { api } from '../../api';
import { candidateApi } from '../../api.candidate';
import type { FeedItemX, Liveness, OutreachX } from '../../api.candidate';
import { DemoBadge } from '../../components/chrome/DemoBadge';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelTag } from '../../pixel/ui/PixelTag';
import '../../styles/candidate.css';
import { ApplyTools } from './ApplyTools';
import { changeLine, formatDay } from './exploreFilters';
import { formatRange, safeHttpUrl } from './exploreUtils';

const TONE = { Excellent: 'good', Strong: 'good', Good: 'warn', Partial: 'bad' } as const;
const VISA_LABEL = { sponsors: 'sponsors visas', no_sponsor: 'no visa sponsorship', unknown: 'visa not mentioned' } as const;

function LivenessLine({ live }: { live: Liveness | null | 'error' }) {
  if (live === null) return <span className="muted">Checking whether it is still open…</span>;
  if (live === 'error') return <span className="muted">Could not check whether it is still open.</span>;
  if (live.mayBeClosed) return <PixelTag tone="warn">May be closed: the source no longer lists it</PixelTag>;
  if (live.state === 'open') return <span>Still open when checked just now</span>;
  return <span className="muted">Could not confirm if it is still open (this source has no check)</span>;
}

/** Board roles have no employer on this server to introduce you to: a note you can send the hiring team yourself. */
function Outreach({ jobId }: { jobId: string }) {
  const [d, setD] = useState<OutreachX | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { setD(null); setErr(''); }, [jobId]);
  const run = () => { setBusy(true); setErr(''); candidateApi.outreach(jobId).then(setD).catch((e: Error) => setErr(e.message)).finally(() => setBusy(false)); };
  const link = d ? safeHttpUrl(d.applyUrl) : null;
  return (
    <section className="stack" aria-label="Reach the hiring team" data-testid="outreach">
      <h4 className="xp__h">Reach the hiring team yourself</h4>
      <p className="small muted" style={{ margin: 0 }}>This employer is not on Humpty, so there is no introduction to request. Humpty can draft a short note from your own profile; you send it.</p>
      <div className="row"><PixelButton size="sm" variant="secondary" loading={busy} onClick={run}>Draft an outreach note</PixelButton></div>
      {err && <p className="err" role="alert">{err}</p>}
      {d && (
        <div className="stack">
          <pre className="xp__desc" aria-label="Outreach note">{d.text}</pre>
          {link && <p className="small">Apply link: <a href={link} target="_blank" rel="noopener noreferrer">{link}</a></p>}
          <p className="small">{d.lookupHint}</p>
          <p className="small muted" style={{ margin: 0 }}>{d.notice}</p>
        </div>
      )}
    </section>
  );
}

interface Props {
  id: string;
  tracked: boolean | undefined;
  onClose(): void;
  onPass(item: FeedItemX): void;
  onToggleTrack(id: string, tracked: boolean): void;
  onOpen(id: string): void;
}

/** The role pane: facts, why it fits, where it came from and whether it is still up. */
export function RolePane({ id, tracked, onClose, onPass, onToggleTrack, onOpen }: Props) {
  const [data, setData] = useState<Awaited<ReturnType<typeof candidateApi.job>> | null>(null);
  const [error, setError] = useState('');
  const [live, setLive] = useState<Liveness | null | 'error'>(null);
  const [apply, setApply] = useState<'idle' | 'busy' | 'done'>('idle');
  const [applyError, setApplyError] = useState('');

  useEffect(() => {
    let alive = true;
    setData(null); setError(''); setLive(null); setApply('idle'); setApplyError('');
    candidateApi.job(id).then((d) => {
      if (!alive) return;
      setData(d);
      // lazy: only when the role is actually opened, and never for fictional demo roles
      if (!(d.item.job.isDemo ?? d.item.job.source === 'seed')) candidateApi.liveness(id).then((l) => alive && setLive(l)).catch(() => alive && setLive('error'));
    }).catch((e: Error) => alive && setError(e.message));
    return () => { alive = false; };
  }, [id]);

  if (error) return <p className="err" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading role…</p>;
  const { item, similar } = data;
  const j = item.job;
  const isDemo = j.isDemo ?? j.source === 'seed';
  const direct = j.source === 'company';
  const origin = safeHttpUrl(j.sourceUrl ?? '') ?? safeHttpUrl(j.url);
  const isTracked = tracked ?? item.tracked;
  const sendInterest = () => {
    setApply('busy'); setApplyError('');
    api.humpty.interest(id).then(() => setApply('done')).catch((e: Error) => { setApply('idle'); setApplyError(e.message); });
  };
  const first = formatDay(j.firstSeenAt), last = formatDay(j.lastSeenAt);

  return (
    <article aria-label={`${j.title} at ${j.company}`} className="stack">
      <div className="card__head">
        <div>
          <h3 style={{ margin: 0 }}>{j.title}</h3>
          <div className="small muted">{j.company}</div>
        </div>
        <PixelButton size="sm" variant="ghost" onClick={onClose} aria-label="Close role">✕</PixelButton>
      </div>
      <div className="row">
        <PixelTag tone={TONE[item.fit]}>{item.fit} · {Math.round(item.score)}%</PixelTag>
        <PixelTag tone={item.visa === 'no_sponsor' ? 'bad' : item.visa === 'sponsors' ? 'good' : 'neutral'}>{VISA_LABEL[item.visa]}</PixelTag>
        <DemoBadge isDemo={isDemo} />
        {isTracked && <PixelTag tone="info">tracked</PixelTag>}
      </div>
      <p className="small muted" style={{ margin: 0 }}>{item.fitNote ?? 'Your fit for this role'}</p>
      {item.change && <p className="hc-change" data-testid="fit-change">{changeLine(item.change)}</p>}
      <p className="xp__take"><strong>Humpty&apos;s take:</strong> {item.take}</p>
      <ul className="reasons">
        {item.reasons.map((r) => <li key={r}>{r}</li>)}
        {item.gaps.map((g) => <li key={g} className="gap">{g}</li>)}
      </ul>
      <dl className="xp__facts">
        <dt>Location</dt><dd>{j.location || 'Not stated'}</dd>
        <dt>Work mode</dt><dd>{j.remote}</dd>
        {item.salary && <><dt>Pay</dt><dd>{formatRange(item.salary.min, item.salary.max, item.salary.currency)}{item.salary.estimated ? ` (estimate from ${item.salary.n} similar postings, not stated by the employer)` : ' (stated in the posting)'}</dd></>}
        <dt>Level</dt><dd>{j.seniority}</dd>
        <dt>Source</dt>
        <dd>
          {isDemo ? <><DemoBadge isDemo /> fictional sample role, not a real posting</>
            : direct ? <>listed directly by the employer{origin && <> · <a href={origin} target="_blank" rel="noopener noreferrer">original posting</a></>}</>
              : <>{j.sourceLabel ?? j.source.replace(':', ' · ')}{origin && <> · <a href={origin} target="_blank" rel="noopener noreferrer">view the original posting</a></>}</>}
        </dd>
        {!isDemo && (first || last) && <><dt>Seen</dt><dd>{first && <>first {first}</>}{first && last ? ', ' : ''}{last && <>last {last}</>}</dd></>}
        {!isDemo && <><dt>Still open?</dt><dd data-testid="liveness"><LivenessLine live={live} /></dd></>}
      </dl>
      {direct && apply !== 'done' && <p className="small muted">Applying shares your Humpty profile summary and your email with {j.company}. Nothing is sent until you press the button.</p>}
      {applyError && <p className="err" role="alert">{applyError}</p>}
      {!isDemo && <ApplyTools jobId={j.id} />}
      {!isDemo && !direct && <Outreach jobId={j.id} />}
      <div className="chips">{j.skills.map((s) => <PixelTag key={s} tone="info">{s}</PixelTag>)}</div>
      <div className="xp__desc">{j.description}</div>
      {similar.length > 0 && (
        <>
          <h4 className="xp__h">More at {j.company}</h4>
          <ul className="list">{similar.map((s) => <li key={s.id}><button type="button" className="xp__row" onClick={() => onOpen(s.id)}><b>{s.title}</b><small>{s.location}</small></button></li>)}</ul>
        </>
      )}
      <div className="row">
        <PixelButton variant="secondary" onClick={() => onPass(item)}>Pass</PixelButton>
        <PixelButton variant={isTracked ? 'secondary' : 'primary'} aria-pressed={isTracked} onClick={() => onToggleTrack(j.id, !isTracked)}>{isTracked ? 'Tracked, remove' : 'Track role'}</PixelButton>
        {direct && (apply === 'done'
          ? <PixelTag tone="good">applied: {j.company} has your summary and contact</PixelTag>
          : <PixelButton onClick={sendInterest} loading={apply === 'busy'}>Apply with Humpty</PixelButton>)}
      </div>
    </article>
  );
}
