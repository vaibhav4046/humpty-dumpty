import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import type { CompanyCard, FeedItem } from '../../api';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelPanel } from '../../pixel/ui/PixelPanel';
import { PixelTag } from '../../pixel/ui/PixelTag';
import './explore.css';
import { formatRange, groupByBucket, idAfterRemoval, isTypingTarget, safeHttpUrl, stepId } from './exploreUtils';

const TONE = { Excellent: 'good', Strong: 'good', Good: 'warn', Partial: 'bad' } as const;
const VISA_LABEL = { sponsors: 'sponsors visas', no_sponsor: 'no visa sponsorship', unknown: 'visa not mentioned' } as const;

type Feed = Awaited<ReturnType<typeof api.humpty.feed>>;

function Detail({ id, onClose, onPass, onTrack, onOpen }: { id: string; onClose(): void; onPass(id: string): void; onTrack(id: string): void; onOpen(id: string): void }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.humpty.job>> | null>(null);
  const [error, setError] = useState('');
  const [apply, setApply] = useState<'idle' | 'busy' | 'done'>('idle');
  const [applyError, setApplyError] = useState('');
  useEffect(() => { setApply('idle'); setApplyError(''); }, [id]);
  const sendInterest = () => {
    setApply('busy'); setApplyError('');
    api.humpty.interest(id).then(() => setApply('done')).catch((e: Error) => { setApply('idle'); setApplyError(e.message); });
  };
  useEffect(() => {
    let alive = true;
    setData(null); setError('');
    api.humpty.job(id).then((d) => alive && setData(d)).catch((e: Error) => alive && setError(e.message));
    return () => { alive = false; };
  }, [id]);
  if (error) return <p className="err" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading role…</p>;
  const { item, similar } = data;
  const j = item.job;
  const url = safeHttpUrl(j.url);
  const direct = j.source === 'company';
  return (
    <article aria-label={`${j.title} at ${j.company}`} className="stack">
      <div className="card__head">
        <div>
          <h3 style={{ margin: 0 }}>{j.title}</h3>
          <div className="small muted">{j.company} · {j.location} · {j.remote}</div>
        </div>
        <PixelButton size="sm" variant="ghost" onClick={onClose} aria-label="Close role">✕</PixelButton>
      </div>
      <div className="row">
        <PixelTag tone={TONE[item.fit]}>{item.fit} · {Math.round(item.score)}%</PixelTag>
        <PixelTag tone={item.visa === 'no_sponsor' ? 'bad' : item.visa === 'sponsors' ? 'good' : 'neutral'}>{VISA_LABEL[item.visa]}</PixelTag>
        {item.tracked && <PixelTag tone="info">tracked</PixelTag>}
      </div>
      <p className="xp__take"><strong>Humpty&apos;s take:</strong> {item.take}</p>
      <ul className="reasons">
        {item.reasons.map((r) => <li key={r}>{r}</li>)}
        {item.gaps.map((g) => <li key={g} className="gap">{g}</li>)}
      </ul>
      <dl className="xp__facts">
        {item.salary && <><dt>Pay</dt><dd>{formatRange(item.salary.min, item.salary.max, item.salary.currency)}{item.salary.estimated ? ` (estimate from ${item.salary.n} similar postings, not stated by the employer)` : ''}</dd></>}
        <dt>Level</dt><dd>{j.seniority}</dd>
        <dt>Source</dt><dd>{direct ? 'listed directly by the employer' : j.source.replace(':', ' · ')}</dd>
      </dl>
      {direct && apply !== 'done' && <p className="small muted">Applying shares your Humpty profile summary and your email with {j.company}. Nothing is sent until you press the button.</p>}
      {applyError && <p className="err" role="alert">{applyError}</p>}
      <div className="chips">{j.skills.map((s) => <PixelTag key={s} tone="info">{s}</PixelTag>)}</div>
      <div className="xp__desc">{j.description}</div>
      {similar.length > 0 && (
        <>
          <h4 className="xp__h">More at {j.company}</h4>
          <ul className="list">{similar.map((s) => <li key={s.id}><button type="button" className="xp__row" onClick={() => onOpen(s.id)}><b>{s.title}</b><small>{s.location}</small></button></li>)}</ul>
        </>
      )}
      <div className="row">
        <PixelButton variant="secondary" onClick={() => onPass(j.id)}>Pass</PixelButton>
        {item.tracked ? <PixelTag tone="good">tracked</PixelTag> : <PixelButton onClick={() => onTrack(j.id)}>Track role</PixelButton>}
        {direct && (apply === 'done'
          ? <PixelTag tone="good">applied: {j.company} has your summary and contact</PixelTag>
          : <PixelButton onClick={sendInterest} loading={apply === 'busy'}>Apply with Humpty</PixelButton>)}
        {url && <a className="small right" href={url} target="_blank" rel="noopener noreferrer">open posting</a>}
      </div>
    </article>
  );
}

function Row({ i, current, onOpen }: { i: FeedItem; current: boolean; onOpen(id: string): void }) {
  return (
    <button type="button" className="xp__row" aria-current={current} onClick={() => onOpen(i.job.id)}>
      <b>{i.unseen && <span className="xp__dot" aria-label="unseen" />}{i.job.title}</b>
      <small>{i.job.company} · {i.job.location} · {i.fit} {Math.round(i.score)}%{i.salary ? ` · ${formatRange(i.salary.min, i.salary.max, i.salary.currency)}${i.salary.estimated ? ' (est.)' : ''}` : ''}</small>
    </button>
  );
}

function Companies({ onPick }: { onPick(company: string): void }) {
  const [data, setData] = useState<CompanyCard[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api.humpty.companies().then((d) => setData(d.companies)).catch((e: Error) => setError(e.message)); }, []);
  if (error) return <p className="err" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading companies…</p>;
  return (
    <div className="xp__cards">
      {data.map((c) => (
        <PixelPanel key={c.company} title={c.company} tone="cream">
          <div className="small">{c.openRoles} open {c.openRoles === 1 ? 'role' : 'roles'} · {c.locations.join(', ') || 'location n/a'}</div>
          {c.medianPay && <div className="small">Median pay {formatRange(c.medianPay.value, c.medianPay.value, c.medianPay.currency).split('–')[0]}</div>}
          <div className="chips" style={{ margin: '6px 0' }}>{c.topSkills.map((s) => <PixelTag key={s} tone="info">{s}</PixelTag>)}</div>
          <div className="row">
            <PixelTag tone={c.bestScore >= 68 ? 'good' : c.bestScore >= 52 ? 'warn' : 'neutral'}>best fit {Math.round(c.bestScore)}%</PixelTag>
            {c.sponsors && <PixelTag tone="good">mentions sponsorship</PixelTag>}
            <PixelButton size="sm" variant="secondary" onClick={() => onPick(c.company)}>See roles</PixelButton>
          </div>
        </PixelPanel>
      ))}
    </div>
  );
}

export function Explore({ onTracked }: { onTracked(): void }) {
  const [sp, setSp] = useSearchParams();
  const review = sp.get('review');
  const view = sp.get('view') === 'companies' ? 'companies' : 'roles';
  const [feed, setFeed] = useState<Feed | null>(null);
  const [error, setError] = useState('');
  const [company, setCompany] = useState('');

  const load = useCallback(() => api.humpty.feed().then(setFeed).catch((e: Error) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);

  const patch = useCallback((id: string, f: (i: FeedItem) => FeedItem) =>
    setFeed((s) => s && { ...s, top: s.top.map((i) => (i.job.id === id ? f(i) : i)), recent: s.recent.map((i) => (i.job.id === id ? f(i) : i)) }), []);

  const setParams = useCallback((next: Record<string, string | null>) => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(next)) { if (v) n.set(k, v); else n.delete(k); }
    setSp(n, { replace: true });
  }, [sp, setSp]);

  const open = useCallback((id: string | null) => {
    setParams({ review: id });
    if (!id) return;
    void api.humpty.markSeen(id).then(() => setFeed((s) => {
      if (!s) return s;
      const wasUnseen = [...s.recent, ...s.top].some((i) => i.job.id === id && i.unseen);
      const clear = (i: FeedItem): FeedItem => (i.job.id === id ? { ...i, unseen: false } : i);
      return { ...s, unseen: Math.max(0, s.unseen - (wasUnseen ? 1 : 0)), top: s.top.map(clear), recent: s.recent.map(clear) };
    })).catch(() => undefined);
  }, [setParams]);

  const recent = useMemo(() => (feed?.recent ?? []).filter((i) => !company || i.job.company === company), [feed, company]);
  const ids = useMemo(() => recent.map((i) => i.job.id), [recent]);

  const pass = useCallback(async (id: string) => {
    const next = idAfterRemoval(ids, id);
    await api.humpty.vote(id, -1);
    setFeed((s) => s && { ...s, top: s.top.filter((i) => i.job.id !== id), recent: s.recent.filter((i) => i.job.id !== id) });
    open(next);
  }, [ids, open]);

  const track = useCallback(async (id: string) => {
    await api.humpty.track(id, 'saved');
    patch(id, (i) => ({ ...i, tracked: true }));
    onTracked();
  }, [patch, onTracked]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target) || view !== 'roles') return;
      if (e.key === 'j') open(stepId(ids, review, 1));
      else if (e.key === 'k') open(stepId(ids, review, -1));
      else if (e.key === 'Escape' && review) open(null);
      else if (e.key === 'p' && review) void pass(review);
      else if (e.key === 't' && review) void track(review);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ids, review, view, open, pass, track]);

  const toggleVisa = async () => {
    if (!feed) return;
    await api.humpty.saveProfile({ needsSponsorship: !feed.needsSponsorship });
    await load();
  };

  if (error) return <p className="err" role="alert">{error}</p>;
  if (!feed) return <p className="muted">Finding jobs…</p>;

  return (
    <div className="xp">
      <div className="xp__bar">
        <div className="xp__seg" role="tablist" aria-label="Explore view">
          <PixelButton size="sm" variant="secondary" role="tab" aria-selected={view === 'roles'} onClick={() => setParams({ view: null, review: null })}>Roles{feed.unseen ? ` (${feed.unseen} new)` : ''}</PixelButton>
          <PixelButton size="sm" variant="secondary" role="tab" aria-selected={view === 'companies'} onClick={() => setParams({ view: 'companies', review: null })}>Companies</PixelButton>
        </div>
        <label className="row small">
          <input type="checkbox" checked={feed.needsSponsorship === true} onChange={() => void toggleVisa()} />
          I need visa sponsorship{feed.needsSponsorship && feed.hiddenForVisa ? ` (${feed.hiddenForVisa} hidden)` : ''}
        </label>
      </div>

      {view === 'companies' && <Companies onPick={(c) => { setCompany(c); setParams({ view: null, review: null }); }} />}

      {view === 'roles' && !feed.ready && <p className="empty">Tell Humpty your role and skills in Chat first, then matches appear here.</p>}
      {view === 'roles' && feed.ready && (
        <div className="xp__split" data-open={!!review}>
          <div className="xp__list">
            {company && <div className="row"><PixelTag tone="info">{company}</PixelTag><PixelButton size="sm" variant="ghost" onClick={() => setCompany('')}>clear</PixelButton></div>}
            {!company && feed.top.length > 0 && (
              <>
                <h4 className="xp__h">Top matches</h4>
                <div className="xp__rail">
                  {feed.top.map((i) => (
                    <button key={i.job.id} type="button" className="card xp__row" aria-current={review === i.job.id} onClick={() => open(i.job.id)}>
                      <b>{i.job.title}</b><small>{i.job.company}</small>
                      <div><PixelTag tone={TONE[i.fit]}>{i.fit} {Math.round(i.score)}%</PixelTag></div>
                    </button>
                  ))}
                </div>
              </>
            )}
            <h4 className="xp__h">Most recent</h4>
            {recent.length === 0 && <p className="empty">Nothing here. {feed.needsSponsorship ? 'Visa filter is on; ' : ''}try Companies or Chat to widen what Humpty knows.</p>}
            {groupByBucket(recent).map((g) => (
              <section key={g.bucket} aria-label={g.bucket}>
                <h5 className="xp__h">{g.bucket}</h5>
                {g.items.map((i) => <Row key={i.job.id} i={i} current={review === i.job.id} onOpen={open} />)}
              </section>
            ))}
            <p className="xp__keys"><kbd>j</kbd>/<kbd>k</kbd> next/prev · <kbd>t</kbd> track · <kbd>p</kbd> pass · <kbd>Esc</kbd> close</p>
          </div>
          <div className="xp__detail">
            {review
              ? <PixelPanel tone="ivory"><Detail id={review} onClose={() => open(null)} onPass={(id) => void pass(id)} onTrack={(id) => void track(id)} onOpen={open} /></PixelPanel>
              : <p className="empty">Pick a role to see Humpty&apos;s take.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
