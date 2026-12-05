import { useCallback, useEffect, useRef, useState } from 'react';
import type { PipelineStage } from '../../../../shared/types';
import { employerApi } from '../../api.employer';
import type { BoardData, BoardItem } from '../../api.employer';
import { DemoBadge } from '../../components/chrome/DemoBadge';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelTag } from '../../pixel/ui/PixelTag';
import { CONSENT_LABEL, STAGE_NAME, consentState, consentTone, daysText, friendlyMoveError, funnelSteps } from './employerLogic';
import type { FunnelData } from './employerLogic';

const TONE = { Excellent: 'good', Strong: 'good', Good: 'warn', Partial: 'bad' } as const;

const COLUMNS: Array<{ s: PipelineStage; label: string; hint: string }> = [
  { s: 'saved', label: 'Saved', hint: 'People you kept for later.' },
  { s: 'intro_requested', label: 'Intro requested', hint: 'Waiting for the candidate to answer.' },
  { s: 'intro_made', label: 'Intro made', hint: 'They said yes and shared their contact details.' },
  { s: 'screen', label: 'Screen', hint: 'First conversation booked or done.' },
  { s: 'interview', label: 'Interview', hint: 'In your interview steps.' },
  { s: 'offer', label: 'Offer', hint: 'Offer made, waiting for an answer.' },
  { s: 'hired', label: 'Hired', hint: 'Marked as hired. They are told.' },
  { s: 'archived', label: 'Archived', hint: 'Passed on, or they declined.' },
  { s: 'withdrawn', label: 'Withdrawn', hint: 'They said yes, then withdrew. Read only.' },
];

function Card({ item, roleId, onBoard }: { item: BoardItem; roleId: string; onBoard(b: BoardData): void }) {
  const c = item.candidate;
  const [note, setNote] = useState(item.note);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toCandidate, setToCandidate] = useState('');
  useEffect(() => setNote(item.note), [item.note]);

  const consent = consentState(item.stage, item.note);
  const contact = item.contact ?? null;
  // the server sends what the transition rules allow for this card (hired only after a yes, never a consent stage by hand)
  const options = (item.moves ?? []).length > 1 ? item.moves ?? [] : [];
  const knowsRole = consent === 'requested' || consent === 'accepted';

  const move = async (stage: PipelineStage, nextNote?: string) => {
    setBusy(true); setErr(''); setSaved(false);
    try { const r = await employerApi.move(roleId, item.candidateId, stage, nextNote, stage === 'archived' || stage === 'hired' ? toCandidate.trim() : undefined); onBoard(r.board); setSaved(nextNote !== undefined); } catch (e) { setErr(friendlyMoveError((e as Error).message)); } finally { setBusy(false); }
  };

  return (
    <li className="card emp-pcard" data-stage={item.stage}>
      <div className="row row--between">
        <strong>{c.name}</strong>
        <span className="row"><DemoBadge isDemo={!!c.isDemo} /><PixelTag tone={TONE[c.fitLabel ?? c.fit]}>{c.fitLabel ?? c.fit}</PixelTag></span>
      </div>
      <div className="small muted">{c.currentTitle} · {c.yearsExperience}y · {c.location}</div>
      {consent && <div><PixelTag tone={consentTone(consent)}>{CONSENT_LABEL[consent]}</PixelTag></div>}

      {consent === 'accepted' && (
        <div className="emp-contact" aria-label={`Contact details for ${c.name}`}>
          {contact
            ? (
              <>
                <div className="small"><strong>Contact:</strong> {contact.name}</div>
                {contact.simulated
                  ? <div className="small">{contact.email} <span className="muted">(demo person: this address does not receive mail)</span></div>
                  : <a className="small" href={`mailto:${contact.email}`}>{contact.email}</a>}
                {contact.schedulingUrl && <div className="small muted">They were sent your scheduling link.</div>}
              </>
            )
            : <div className="small muted">No contact details were shared for this card. If an intro was accepted, the email is in your Outbox.</div>}
        </div>
      )}

      {options.length > 0 ? (
        <label className="emp-field small">Stage
          <select className="px-input-inline" disabled={busy} value={item.stage} onChange={(e) => void move(e.target.value as PipelineStage)} aria-label={`Move ${c.name} to another stage`}>
            {options.map((s) => <option key={s} value={s}>{STAGE_NAME[s]}</option>)}
          </select>
        </label>
      ) : <p className="small muted">{item.stage === 'withdrawn' ? 'Read only. You can archive them below.' : 'Moves when the candidate answers.'}</p>}
      {knowsRole && options.some((s) => s === 'archived' || s === 'hired') && (
        <label className="emp-field small">Message to the candidate (optional, sent with the outcome if you archive or hire)
          <input className="px-input-inline" value={toCandidate} maxLength={300} onChange={(e) => setToCandidate(e.target.value)} placeholder="Thank you for your time..." />
        </label>
      )}
      {item.stage === 'withdrawn' && <PixelButton size="sm" variant="ghost" disabled={busy} onClick={() => void move('archived')}>Archive</PixelButton>}

      <label className="emp-field small">Note
        <textarea className="px-input-inline" rows={2} value={note} maxLength={500} onChange={(e) => { setNote(e.target.value); setSaved(false); }} aria-label={`Note for ${c.name}`} />
      </label>
      <div className="row">
        <PixelButton size="sm" variant="secondary" disabled={busy || note === item.note} onClick={() => void move(item.stage, note)}>Save note</PixelButton>
        {saved && <span className="small" role="status">Saved</span>}
      </div>
      {err && <p className="err" role="alert">{err}</p>}
    </li>
  );
}

export function PipelineBoard({ roleId, refreshKey, onChanged }: { roleId: string; refreshKey: number; onChanged(): void }) {
  const [board, setBoard] = useState<BoardData | null>(null);
  const [error, setError] = useState('');
  const changed = useRef(onChanged);
  changed.current = onChanged;

  const load = useCallback(() => {
    employerApi.board(roleId).then((b) => { setBoard(b); setError(''); }).catch((e: Error) => setError(e.message));
  }, [roleId]);

  useEffect(() => {
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 5000); // intros resolve in the background
    return () => clearInterval(t);
  }, [load, refreshKey]);

  if (error && !board) return <p className="err" role="alert">{error}</p>;
  if (!board) return <p className="muted">Loading…</p>;
  if (board.total === 0) return <p className="empty">Nobody here yet. Save a candidate or request an intro from the Candidates tab and they land on this board.</p>;

  return (
    <div className="stack">
      <Funnel roleId={roleId} refreshKey={board.total + JSON.stringify(board.counts)} />
      <p className="small" aria-live="polite">{board.total} {board.total === 1 ? 'person' : 'people'} on this board.{board.blind ? ' Names stay as initials until a person says yes to an intro.' : ''}</p>
      <div className="board emp-board">
        {COLUMNS.map((col) => (
          <section key={col.s} className={`board__col emp-col${board.counts[col.s] === 0 ? ' emp-col--empty' : ''}`} aria-label={`${col.label}, ${board.counts[col.s]}`}>
            <h4>{col.label} <span className="emp-count">{board.counts[col.s]}</span></h4>
            {board.counts[col.s] === 0 && <p className="small muted">{col.hint}</p>}
            <ul className="list" style={{ gap: 8 }}>
              {board.stages[col.s].map((i) => <Card key={i.id} item={i} roleId={roleId} onBoard={(b) => { setBoard(b); changed.current(); }} />)}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}


/** Funnel analytics for the role: reached per stage, conversion from the step before, median days from intro to hire. */
function Funnel({ roleId, refreshKey }: { roleId: string; refreshKey: string }) {
  const [f, setF] = useState<FunnelData | null>(null);
  useEffect(() => { employerApi.funnel(roleId).then(setF).catch(() => setF(null)); }, [roleId, refreshKey]);
  if (!f) return null;
  return (
    <section className="card emp-funnel" aria-label="Hiring funnel">
      <h4>Funnel</h4>
      <ol className="row emp-funnel__steps" style={{ flexWrap: 'wrap', gap: 12, listStyle: 'none', padding: 0, margin: 0 }}>
        {funnelSteps(f).map((s) => (
          <li key={s.stage} className="small"><strong>{s.label}</strong> {s.reached}{s.pct !== null && <span className="muted"> ({s.pct}%)</span>}</li>
        ))}
      </ol>
      <p className="small muted">Median time from intro to hire: {daysText(f.medianDaysIntroToHire)}. Percentages are of the step before.</p>
    </section>
  );
}
