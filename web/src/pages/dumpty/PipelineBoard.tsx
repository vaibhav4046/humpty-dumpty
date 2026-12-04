import { useCallback, useEffect, useRef, useState } from 'react';
import type { OutboxEmail, PipelineStage } from '../../../../shared/types';
import { employerApi } from '../../api.employer';
import type { BoardData, BoardItem } from '../../api.employer';
import { DemoBadge } from '../../components/chrome/DemoBadge';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelTag } from '../../pixel/ui/PixelTag';
import { CONSENT_LABEL, consentState, consentTone, friendlyMoveError, introContactFor } from './employerLogic';

const TONE = { Excellent: 'good', Strong: 'good', Good: 'warn', Partial: 'bad' } as const;

const COLUMNS: Array<{ s: PipelineStage; label: string; hint: string }> = [
  { s: 'saved', label: 'Saved', hint: 'People you kept for later.' },
  { s: 'intro_requested', label: 'Intro requested', hint: 'Waiting for the candidate to answer.' },
  { s: 'intro_made', label: 'Intro made', hint: 'They said yes and shared their contact details.' },
  { s: 'hired', label: 'Hired', hint: 'Marked as hired.' },
  { s: 'archived', label: 'Archived', hint: 'Passed on, or they declined.' },
  { s: 'withdrawn', label: 'Withdrawn', hint: 'They said yes, then withdrew. Read only.' },
];
const MOVABLE: PipelineStage[] = ['saved', 'hired', 'archived'];
const STAGE_NAME: Record<PipelineStage, string> = { saved: 'Saved', intro_requested: 'Intro requested', intro_made: 'Intro made', hired: 'Hired', archived: 'Archived', withdrawn: 'Withdrawn' };

function Card({ item, roleId, emails, onBoard }: { item: BoardItem; roleId: string; emails: OutboxEmail[]; onBoard(b: BoardData): void }) {
  const c = item.candidate;
  const [note, setNote] = useState(item.note);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => setNote(item.note), [item.note]);

  const consent = consentState(item.stage, item.note);
  const contact = item.stage === 'intro_made' || item.stage === 'hired' ? introContactFor(emails, c.name) : null;
  const options = MOVABLE.includes(item.stage) ? MOVABLE : item.stage === 'intro_made' ? (['intro_made', ...MOVABLE] as PipelineStage[]) : [];

  const move = async (stage: PipelineStage, nextNote?: string) => {
    setBusy(true); setErr(''); setSaved(false);
    try { const r = await employerApi.move(roleId, item.candidateId, stage, nextNote); onBoard(r.board); setSaved(nextNote !== undefined); } catch (e) { setErr(friendlyMoveError((e as Error).message)); } finally { setBusy(false); }
  };

  return (
    <li className="card emp-pcard" data-stage={item.stage}>
      <div className="row row--between">
        <strong>{c.name}</strong>
        <span className="row"><DemoBadge isDemo={!!c.isDemo} /><PixelTag tone={TONE[c.fitLabel ?? c.fit]}>{c.fitLabel ?? c.fit}</PixelTag></span>
      </div>
      <div className="small muted">{c.currentTitle} · {c.yearsExperience}y · {c.location}</div>
      {consent && <div><PixelTag tone={consentTone(consent)}>{CONSENT_LABEL[consent]}</PixelTag></div>}

      {(item.stage === 'intro_made' || item.stage === 'hired') && (
        <div className="emp-contact" aria-label={`Contact details for ${c.name}`}>
          {contact?.contact
            ? <><div className="small"><strong>Contact:</strong> {/@/.test(contact.contact) ? <a href={`mailto:${contact.contact.split(/\s/)[0]}`}>{contact.contact}</a> : contact.contact}</div>{contact.skills && <div className="small muted">Skills shared: {contact.skills}</div>}</>
            : <div className="small muted">They agreed to share their contact details. They are in the intro email in your Outbox.</div>}
        </div>
      )}

      {options.length > 0 ? (
        <label className="emp-field small">Stage
          <select className="px-input-inline" disabled={busy} value={item.stage} onChange={(e) => void move(e.target.value as PipelineStage)} aria-label={`Move ${c.name} to another stage`}>
            {options.map((s) => <option key={s} value={s}>{STAGE_NAME[s]}</option>)}
          </select>
        </label>
      ) : <p className="small muted">{item.stage === 'withdrawn' ? 'Read only. You can archive them below.' : 'Moves when the candidate answers.'}</p>}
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
  const [emails, setEmails] = useState<OutboxEmail[]>([]);
  const [error, setError] = useState('');
  const changed = useRef(onChanged);
  changed.current = onChanged;

  const load = useCallback(() => {
    employerApi.board(roleId).then((b) => { setBoard(b); setError(''); }).catch((e: Error) => setError(e.message));
  }, [roleId]);

  useEffect(() => {
    load();
    employerApi.outbox().then((r) => setEmails(r.emails)).catch(() => undefined);
    const t = setInterval(() => { if (!document.hidden) load(); }, 5000); // intros resolve in the background
    return () => clearInterval(t);
  }, [load, refreshKey]);

  const refreshMail = () => { void employerApi.outbox().then((r) => setEmails(r.emails)).catch(() => undefined); };
  // a card that just reached "Intro made" needs its contact email, so reload the outbox whenever the intro column grows
  const intros = board?.counts.intro_made ?? 0;
  useEffect(() => { if (intros > 0) refreshMail(); }, [intros]);

  if (error && !board) return <p className="err" role="alert">{error}</p>;
  if (!board) return <p className="muted">Loading…</p>;
  if (board.total === 0) return <p className="empty">Nobody here yet. Save a candidate or request an intro from the Candidates tab and they land on this board.</p>;

  return (
    <div className="stack">
      <p className="small" aria-live="polite">{board.total} {board.total === 1 ? 'person' : 'people'} on this board.{board.blind ? ' Names stay as initials until a person says yes to an intro.' : ''}</p>
      <div className="board emp-board">
        {COLUMNS.map((col) => (
          <section key={col.s} className={`board__col emp-col${board.counts[col.s] === 0 ? ' emp-col--empty' : ''}`} aria-label={`${col.label}, ${board.counts[col.s]}`}>
            <h4>{col.label} <span className="emp-count">{board.counts[col.s]}</span></h4>
            {board.counts[col.s] === 0 && <p className="small muted">{col.hint}</p>}
            <ul className="list" style={{ gap: 8 }}>
              {board.stages[col.s].map((i) => <Card key={i.id} item={i} roleId={roleId} emails={emails} onBoard={(b) => { setBoard(b); changed.current(); }} />)}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

