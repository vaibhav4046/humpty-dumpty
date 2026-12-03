import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import type { PayCheck, ShortlistItem } from '../../api';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelMeter } from '../../pixel/ui/PixelMeter';
import { PixelPanel } from '../../pixel/ui/PixelPanel';
import { PixelTag } from '../../pixel/ui/PixelTag';
import '../humpty/explore.css';
import { idAfterRemoval, isTypingTarget, stepId } from '../humpty/exploreUtils';

const TONE = { Excellent: 'good', Strong: 'good', Good: 'warn', Partial: 'bad' } as const;
const PAY_TONE = { below: 'bad', in: 'good', above: 'warn', unknown: 'neutral' } as const;
const money = (n: number, cur: string): string => `${({ GBP: '£', USD: '$', EUR: '€' } as Record<string, string>)[cur] ?? `${cur} `}${Math.round(n / 1000)}k`;

type Data = Awaited<ReturnType<typeof api.dumpty.shortlist>>;

function Detail({ c, roleId, blind, onClose, onAct }: { c: ShortlistItem; roleId: string; blind: boolean; onClose(): void; onAct(kind: 'save' | 'pass' | 'intro'): void }) {
  return (
    <article className="stack" aria-label={`Candidate ${c.name}`}>
      <div className="card__head">
        <div>
          <h3 style={{ margin: 0 }}>{c.name}</h3>
          <div className="small">{c.currentTitle}{c.currentCompany && !blind ? ` at ${c.currentCompany}` : ''}</div>
          <div className="small muted">{c.seniority} · {c.yearsExperience}y · {c.location}{c.recentlyStarted ? ' · recently started a new role' : ''}</div>
        </div>
        <PixelButton size="sm" variant="ghost" onClick={onClose} aria-label="Close candidate">✕</PixelButton>
      </div>
      <div className="row">
        <PixelTag tone={TONE[c.fit]}>{c.fit}</PixelTag>
        {c.visaNote && <PixelTag tone="info">{c.visaNote}</PixelTag>}
      </div>
      <p className="xp__take"><strong>Dumpty&apos;s take:</strong> {c.take}</p>
      {c.visaNote && <p className="small muted">Visa status is shown for information. It never changes the fit or the ranking.</p>}
      <p className="small">{c.summary}</p>
      <div className="chips">{c.skills.slice(0, 10).map((s) => <PixelTag key={s} tone="info">{s}</PixelTag>)}</div>
      <h4 className="xp__h">Evidence per criterion</h4>
      <ul className="reasons" style={{ listStyle: 'none', paddingLeft: 0 }}>
        {c.criteria.map((k) => (
          <li key={k.criterionId}>
            <PixelMeter label={k.label} value={Math.round(k.score * 100)} segments={5} tone={k.score >= 0.7 ? 'good' : k.score >= 0.4 ? 'gold' : 'bad'} />
            <span className="small muted">{k.evidence}</span>
          </li>
        ))}
      </ul>
      <div className="row" data-role={roleId}>
        <PixelButton variant="secondary" onClick={() => onAct('save')}>Save</PixelButton>
        <PixelButton variant="ghost" onClick={() => onAct('pass')}>Pass</PixelButton>
        <PixelButton onClick={() => onAct('intro')}>Request intro</PixelButton>
      </div>
      <p className="small muted">An intro only goes ahead if the candidate says yes. Contact details are shared after that.</p>
    </article>
  );
}

function PayBanner({ pay }: { pay: PayCheck }) {
  return (
    <div className="card" role="status">
      <PixelTag tone={PAY_TONE[pay.verdict]}>pay check: {pay.verdict === 'in' ? 'in range' : pay.verdict}</PixelTag>
      <span className="small"> {pay.message}</span>
      {pay.verdict !== 'unknown' && <span className="small muted"> Typical {money(pay.p25, pay.currency)}–{money(pay.p75, pay.currency)} from {pay.n} similar postings (directional).</span>}
    </div>
  );
}

export function Shortlist({ roleId, refreshKey, onChanged }: { roleId: string; refreshKey: number; onChanged(): void }) {
  const [sp, setSp] = useSearchParams();
  const review = sp.get('review');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    let alive = true;
    api.dumpty.shortlist(roleId).then((d) => alive && (setData(d), setError(''))).catch((e: Error) => alive && setError(e.message));
    return () => { alive = false; };
  }, [roleId, refreshKey]);

  const ids = useMemo(() => (data?.candidates ?? []).map((c) => c.candidateId), [data]);
  const current = data?.candidates.find((c) => c.candidateId === review) ?? null;

  const open = useCallback((id: string | null) => {
    const n = new URLSearchParams(sp);
    if (id) n.set('review', id); else n.delete('review');
    setSp(n, { replace: true });
    if (!id) return;
    void api.dumpty.markSeen(roleId, id).then(() => setData((s) => {
      if (!s) return s;
      const was = s.candidates.some((c) => c.candidateId === id && c.unseen);
      return { ...s, unseen: Math.max(0, s.unseen - (was ? 1 : 0)), candidates: s.candidates.map((c) => (c.candidateId === id ? { ...c, unseen: false } : c)) };
    })).catch(() => undefined);
  }, [sp, setSp, roleId]);

  const act = useCallback(async (kind: 'save' | 'pass' | 'intro', id: string) => {
    setNote('');
    const next = idAfterRemoval(ids, id);
    try {
      if (kind === 'save') await api.dumpty.save(roleId, id);
      else if (kind === 'pass') await api.dumpty.pass(roleId, id);
      else await api.dumpty.intro(roleId, id);
    } catch (e) { setError((e as Error).message); return; }
    setNote(kind === 'intro' ? 'Intro requested. It goes ahead only if they say yes.' : kind === 'save' ? 'Saved to the pipeline.' : 'Passed. Humpty learns from this.');
    setData((s) => s && { ...s, candidates: s.candidates.filter((c) => c.candidateId !== id) });
    open(next);
    onChanged();
  }, [ids, roleId, open, onChanged]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      if (e.key === 'j') open(stepId(ids, review, 1));
      else if (e.key === 'k') open(stepId(ids, review, -1));
      else if (e.key === 'Escape' && review) open(null);
      else if (e.key === 's' && review) void act('save', review);
      else if (e.key === 'p' && review) void act('pass', review);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ids, review, open, act]);

  if (error) return <p className="err" role="alert">{error}</p>;
  if (!data) return <p className="muted">Searching…</p>;
  if (!data.ready) return <p className="empty">Describe the role to Dumpty first (title, must-haves). Candidates appear when the brief has substance.</p>;

  return (
    <div className="xp">
      <PayBanner pay={data.pay} />
      {note && <p className="small" role="status">{note}</p>}
      {data.candidates.length === 0
        ? <p className="empty">No new candidates fit yet. Loosen a must-have or add skills.</p>
        : (
          <div className="xp__split" data-open={!!current}>
            <div className="xp__list">
              <h4 className="xp__h">New candidates ({data.candidates.length}{data.unseen ? `, ${data.unseen} unseen` : ''})</h4>
              {data.candidates.map((c) => (
                <button key={c.candidateId} type="button" className="xp__row" aria-current={review === c.candidateId} onClick={() => open(c.candidateId)}>
                  <b>{c.unseen && <span className="xp__dot" aria-label="unseen" />}{c.name}</b>
                  <small>{c.currentTitle} · {c.seniority} · {c.location} · {c.fit}</small>
                </button>
              ))}
              <p className="xp__keys"><kbd>j</kbd>/<kbd>k</kbd> next/prev · <kbd>s</kbd> save · <kbd>p</kbd> pass · <kbd>Esc</kbd> close</p>
            </div>
            <div className="xp__detail">
              {current
                ? <PixelPanel tone="ivory"><Detail c={current} roleId={roleId} blind={data.blind} onClose={() => open(null)} onAct={(k) => void act(k, current.candidateId)} /></PixelPanel>
                : <p className="empty">Pick a candidate to see Dumpty&apos;s take and the evidence.</p>}
            </div>
          </div>
        )}
    </div>
  );
}
