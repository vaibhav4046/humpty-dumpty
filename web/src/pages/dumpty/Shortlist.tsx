import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import type { PayCheck, ShortlistItem } from '../../api';
import { employerApi } from '../../api.employer';
import { DemoBadge } from '../../components/chrome/DemoBadge';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelMeter } from '../../pixel/ui/PixelMeter';
import { PixelPanel } from '../../pixel/ui/PixelPanel';
import { PixelTag } from '../../pixel/ui/PixelTag';
import '../humpty/explore.css';
import { idAfterRemoval, isTypingTarget, stepId } from '../humpty/exploreUtils';
import { checkHttpsUrl } from './employerLogic';

const TONE = { Excellent: 'good', Strong: 'good', Good: 'warn', Partial: 'bad' } as const;
const PAY_TONE = { below: 'bad', in: 'good', above: 'warn', unknown: 'neutral' } as const;
const money = (n: number, cur: string): string => `${({ GBP: '£', USD: '$', EUR: '€' } as Record<string, string>)[cur] ?? `${cur} `}${Math.round(n / 1000)}k`;
const initialsFor = (c: ShortlistItem): string => c.initials ?? (c.name.split(/\s+/).filter(Boolean).map((w) => w[0]?.toUpperCase()).slice(0, 2).join('') || '?');

type Data = Awaited<ReturnType<typeof api.dumpty.shortlist>>;
export interface RoleContext { pitch: string; schedulingUrl: string; onRoleChanged(): void }

function IntroForm({ c, roleId, ctx, onSent, onCancel }: { c: ShortlistItem; roleId: string; ctx: RoleContext; onSent(): void; onCancel(): void }) {
  const [pitch, setPitch] = useState(ctx.pitch);
  const [link, setLink] = useState(ctx.schedulingUrl);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const linkErr = checkHttpsUrl(link);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (linkErr) return;
    setBusy(true); setErr('');
    try {
      if (pitch.trim() && pitch.trim() !== ctx.pitch) await employerApi.setBrief(roleId, { pitch: pitch.trim() });
      if (link.trim() !== ctx.schedulingUrl) await employerApi.setRoleFlags(roleId, { schedulingUrl: link.trim() });
      await api.dumpty.intro(roleId, c.candidateId);
      ctx.onRoleChanged();
      onSent();
    } catch (er) { setErr((er as Error).message); } finally { setBusy(false); }
  };

  return (
    <form className="stack emp-intro" onSubmit={send} aria-label="Request an intro">
      <label className="emp-field">
        <strong>Your pitch to {c.blind ? 'this candidate' : c.name}</strong>
        <textarea className="px-input-inline" rows={5} maxLength={800} value={pitch} onChange={(e) => setPitch(e.target.value)} placeholder="Leave empty and Dumpty drafts a pitch from your brief." />
        <span className="small muted">This is all they see about the role. They never see your brief or criteria. {pitch.length}/800</span>
      </label>
      <label className="emp-field">
        <strong>Scheduling link (optional)</strong>
        <input className="px-input-inline" type="url" inputMode="url" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://cal.example.com/you/30min" maxLength={300} aria-invalid={!!linkErr} />
        <span className="small muted">Added to the intro email once they say yes. https only.</span>
        {linkErr && <span className="err" role="alert">{linkErr}</span>}
      </label>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="row">
        <PixelButton type="submit" loading={busy} disabled={!!linkErr}>Send intro request</PixelButton>
        <PixelButton variant="ghost" onClick={onCancel}>Cancel</PixelButton>
      </div>
      <p className="small muted">They decide. If they say no, nothing about them is shared and they are not contacted again.</p>
    </form>
  );
}

function Detail({ c, roleId, ctx, onClose, onAct }: { c: ShortlistItem; roleId: string; ctx: RoleContext; onClose(): void; onAct(kind: 'save' | 'pass' | 'intro'): void }) {
  const [asking, setAsking] = useState(false);
  useEffect(() => setAsking(false), [c.candidateId]);
  const fit = c.fitLabel ?? c.fit;
  return (
    <article className="stack" aria-label={`Candidate ${c.name}`}>
      <div className="card__head">
        <div>
          <h3 style={{ margin: 0 }}>{c.name} <DemoBadge isDemo={!!c.isDemo} /></h3>
          <div className="small">{c.currentTitle}{c.currentCompany && !c.blind ? ` at ${c.currentCompany}` : ''}</div>
          <div className="small muted">{c.seniority} · {c.yearsExperience}y · {c.location}{c.recentlyStarted ? ' · recently started a new role' : ''}</div>
        </div>
        <PixelButton size="sm" variant="ghost" onClick={onClose} aria-label="Close candidate">✕</PixelButton>
      </div>
      <div className="row">
        <PixelTag tone={TONE[fit]}>{fit}</PixelTag>
        <span className="small">score {c.score}</span>
        {c.mustHavesMet && <PixelTag tone="info">{c.mustHavesMet} must-haves</PixelTag>}
        {c.visaNote && <PixelTag tone="info">{c.visaNote}</PixelTag>}
      </div>
      {c.fitNote && <p className="small muted">{c.fitNote}. Their own view of this role can differ.</p>}
      {c.blind && <p className="small emp-blindnote">Name and employer are hidden until they say yes to an intro. You are judging skills and experience only.</p>}
      <p className="xp__take"><strong>Dumpty&apos;s take:</strong> {c.take}</p>
      {(c.topReasons?.length ?? 0) > 0 && <><h4 className="xp__h">Why they are here</h4><ul className="emp-bullets small">{c.topReasons!.map((r) => <li key={r}>{r}</li>)}</ul></>}
      {(c.gaps?.length ?? 0) > 0 && <><h4 className="xp__h">Gaps to check</h4><ul className="emp-bullets emp-bullets--gap small">{c.gaps!.map((r) => <li key={r}>{r}</li>)}</ul></>}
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
      {asking
        ? <IntroForm c={c} roleId={roleId} ctx={ctx} onCancel={() => setAsking(false)} onSent={() => onAct('intro')} />
        : (
          <>
            <div className="row">
              <PixelButton variant="secondary" onClick={() => onAct('save')}>Save</PixelButton>
              <PixelButton variant="ghost" onClick={() => onAct('pass')}>Pass</PixelButton>
              <PixelButton onClick={() => setAsking(true)}>Request intro</PixelButton>
            </div>
            <p className="small muted">An intro only goes ahead if the candidate says yes. Contact details are shared after that.</p>
          </>
        )}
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

function BlindSwitch({ roleId, blind, onChange }: { roleId: string; blind: boolean; onChange(v: boolean): void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const flip = async (v: boolean) => {
    setBusy(true); setErr('');
    try { await employerApi.setRoleFlags(roleId, { blind: v }); onChange(v); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="card emp-blind">
      <label className="row emp-switch">
        <input type="checkbox" role="switch" checked={blind} disabled={busy} onChange={(e) => void flip(e.target.checked)} aria-describedby="emp-blind-why" />
        <strong>Blind until yes</strong>
        <PixelTag tone={blind ? 'night' : 'warn'}>{blind ? 'on' : 'off'}</PixelTag>
      </label>
      <p id="emp-blind-why" className="small">
        {blind
          ? 'Cards show initials, skills and years. A name and employer appear only after the candidate says yes, so the first read is on the work, not on who they are.'
          : 'Names and current employers are visible while you screen. Turn this on to judge on skills and years first; a name then appears only after the candidate says yes.'}
      </p>
      {err && <p className="err" role="alert">{err}</p>}
    </div>
  );
}

function EmptyState({ demoMode, total }: { demoMode: boolean | undefined; total: number }) {
  if (total > 0) return null;
  return (
    <div className="card emp-honest" role="status">
      <h4>{demoMode ? 'No one new fits yet' : 'No candidates here yet'}</h4>
      {demoMode
        ? <p className="small">Loosen a must-have or add skills to the brief, then check again.</p>
        : (
          <>
            <p className="small">This server has no real candidates who have opted in to be found, so there is nobody to show. Nothing here is made up and no number is padded.</p>
            <p className="small">Candidates see your role on Humpty&apos;s job board if you list it (Brief tab, Role settings), and they can apply to it there. You can also tell people you know to sign up and opt in. Nobody is contacted unless they say yes.</p>
          </>
        )}
    </div>
  );
}

export function Shortlist({ roleId, refreshKey, onChanged, blind, onBlind, ctx }: { roleId: string; refreshKey: number; onChanged(): void; blind: boolean; onBlind(v: boolean): void; ctx: RoleContext }) {
  const [sp, setSp] = useSearchParams();
  const review = sp.get('review');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [reload, setReload] = useState(0);
  const [demoMode, setDemoMode] = useState<boolean | undefined>(undefined);

  useEffect(() => { api.health().then((h) => setDemoMode(h.demoMode)).catch(() => undefined); }, []);
  useEffect(() => {
    let alive = true;
    api.dumpty.shortlist(roleId).then((d) => alive && (setData(d), setError(''))).catch((e: Error) => alive && setError(e.message));
    return () => { alive = false; };
  }, [roleId, refreshKey, reload]);

  const ids = useMemo(() => (data?.candidates ?? []).map((c) => c.candidateId), [data]);
  const current = data?.candidates.find((c) => c.candidateId === review) ?? null;
  const demoOnly = !!data && data.candidates.length > 0 && data.candidates.every((c) => c.isDemo);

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
      // 'intro' was already sent by the form
    } catch (e) { setError((e as Error).message); return; }
    setNote(kind === 'intro' ? 'Intro requested. It goes ahead only if they say yes. Follow it on the Pipeline tab.' : kind === 'save' ? 'Saved to the pipeline.' : 'Passed. Humpty learns from this.');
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

  if (error && !data) return <p className="err" role="alert">{error}</p>;
  if (!data) return <p className="muted">Searching…</p>;
  if (!data.ready) return <p className="empty">Describe the role to Dumpty first (title, must-haves). Candidates appear when the brief has substance.</p>;

  return (
    <div className="xp">
      <BlindSwitch roleId={roleId} blind={data.blind} onChange={(v) => { onBlind(v); setReload((n) => n + 1); }} />
      <PayBanner pay={data.pay} />
      {demoOnly && demoMode && <p className="small emp-demonote" role="status">Demo mode is on and everyone listed here is a fictional sample, tagged <strong>Demo</strong>. A real candidate appears here only after they opt in.</p>}
      {note && <p className="small" role="status">{note}</p>}
      {error && <p className="err" role="alert">{error}</p>}
      <EmptyState demoMode={demoMode} total={data.candidates.length} />
      {data.candidates.length > 0 && (
        <div className="xp__split" data-open={!!current}>
          <div className="xp__list">
            <h4 className="xp__h">Best match first ({data.candidates.length}{data.unseen ? `, ${data.unseen} unseen` : ''})</h4>
            {data.candidates.map((c) => (
              <button key={c.candidateId} type="button" className="xp__row emp-crow" aria-current={review === c.candidateId} onClick={() => open(c.candidateId)}>
                <span className="emp-initials" aria-hidden="true">{initialsFor(c)}</span>
                <span className="emp-crow__body">
                  <b>{c.unseen && <span className="xp__dot" aria-label="unseen" />}{c.name} <DemoBadge isDemo={!!c.isDemo} /></b>
                  <small>{c.currentTitle} · {c.seniority} · {c.yearsExperience}y · {c.location}</small>
                  <span className="emp-crow__fit"><PixelTag tone={TONE[c.fitLabel ?? c.fit]}>{c.fitLabel ?? c.fit} {c.score}</PixelTag>{c.mustHavesMet && <span className="small"> {c.mustHavesMet} must-haves</span>}</span>
                  {c.topReasons?.[0] && <small className="emp-crow__why">{c.topReasons[0]}</small>}
                </span>
              </button>
            ))}
            <p className="xp__keys"><kbd>j</kbd>/<kbd>k</kbd> next/prev · <kbd>s</kbd> save · <kbd>p</kbd> pass · <kbd>Esc</kbd> close</p>
          </div>
          <div className="xp__detail">
            {current
              ? <PixelPanel tone="ivory"><Detail c={current} roleId={roleId} ctx={ctx} onClose={() => open(null)} onAct={(k) => void act(k, current.candidateId)} /></PixelPanel>
              : <p className="empty">Pick a candidate to see Dumpty&apos;s take and the evidence.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
