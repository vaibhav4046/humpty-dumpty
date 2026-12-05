import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api';
import type { TrackerStatus } from '../../api';
import { candidateApi } from '../../api.candidate';
import type { SavedDraft, TrackerItemX, TrackerSave } from '../../api.candidate';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelTag } from '../../pixel/ui/PixelTag';
import { formatDay } from './exploreFilters';
import { fromDateInput, timeline, toDateInput } from './trackerLogic';

const COLUMNS: Array<{ s: TrackerStatus; label: string }> = [
  { s: 'saved', label: 'Saved' }, { s: 'applied', label: 'Applied' }, { s: 'interviewing', label: 'Interviewing' }, { s: 'offer', label: 'Offer' }, { s: 'rejected', label: 'Rejected' },
];

function Card({ i, save, remove }: { i: TrackerItemX; save(b: TrackerSave): void; remove(): void }) {
  const [note, setNote] = useState(i.followUpNote);
  useEffect(() => setNote(i.followUpNote), [i.followUpNote]);
  const t = timeline(i, formatDay);
  return (
    <div className="card stack" style={{ marginBottom: 8, gap: 6 }} data-testid="tracker-card">
      <strong className="small">{i.job.title}</strong>
      <div className="small muted">{i.job.company}</div>
      <div className="row">
        {i.postingClosed && <PixelTag tone="warn">posting closed</PixelTag>}
        {i.followUpDue && <PixelTag tone="info">follow-up due</PixelTag>}
      </div>
      {t && <div className="small">{t}</div>}
      <select className="px-input-inline" aria-label={`Move ${i.job.title}`} value={i.status} onChange={(e) => save({ status: e.target.value as TrackerStatus })}>
        {COLUMNS.map((o) => <option key={o.s} value={o.s}>{o.label}</option>)}
      </select>
      {i.status !== 'saved' && (
        <label className="small">Follow up on&nbsp;
          <input className="px-input-inline hc-input hc-input--xs" type="date" aria-label={`Follow-up date for ${i.job.title}`} value={toDateInput(i.nextActionAt)}
            onChange={(e) => save({ status: i.status, nextActionAt: fromDateInput(e.target.value) })} />
        </label>
      )}
      <label className="small" htmlFor={`fu-${i.id}`}>Note to self</label>
      <input id={`fu-${i.id}`} className="px-input-inline" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== i.followUpNote && save({ status: i.status, followUpNote: note })} />
      {i.followUpDraft && (
        <details>
          <summary className="small">A follow-up you could send yourself</summary>
          <pre className="xp__desc" aria-label={`Follow-up draft for ${i.job.title}`}>{i.followUpDraft}</pre>
          <p className="small muted" style={{ margin: 0 }}>Humpty never sends this. Copy it, edit it, send it yourself, then set the next date.</p>
        </details>
      )}
      <PixelButton size="sm" variant="ghost" onClick={remove}>Remove</PixelButton>
    </div>
  );
}

function Drafts({ drafts, onDelete }: { drafts: SavedDraft[]; onDelete(id: string): void }) {
  if (!drafts.length) return null;
  return (
    <section className="stack" aria-label="Drafts" data-testid="drafts">
      <h4 className="xp__h">Drafts autopilot prepared ({drafts.length})</h4>
      <p className="small muted" style={{ margin: 0 }}>Built only from your profile. Nothing was sent or submitted: read them, correct them and apply yourself.</p>
      {drafts.map((d) => (
        <details key={d.id} className="card">
          <summary className="small"><b>{d.title}</b> at {d.company} · {formatDay(d.createdAt)}</summary>
          {d.notOnYourProfile.length > 0 && <p className="small">The role also asks for {d.notOnYourProfile.join(', ')}. It is not on your profile, so it was left out.</p>}
          <pre className="xp__desc" aria-label={`Tailored CV for ${d.title}`}>{d.cv}</pre>
          <pre className="xp__desc" aria-label={`Cover letter for ${d.title}`}>{d.coverLetter}</pre>
          <PixelButton size="sm" variant="ghost" onClick={() => onDelete(d.id)}>Delete draft</PixelButton>
        </details>
      ))}
    </section>
  );
}

/** Your applications over time: status, dates, notes, follow-ups and the drafts autopilot prepared. Nothing here contacts anyone. */
export function TrackerTab({ refreshKey }: { refreshKey: number }) {
  const [items, setItems] = useState<TrackerItemX[] | null>(null);
  const [drafts, setDrafts] = useState<SavedDraft[]>([]);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    candidateApi.tracker().then((r) => { setItems(r.items); setError(''); }).catch((e: Error) => setError(e.message));
    candidateApi.drafts().then((r) => setDrafts(r.drafts)).catch(() => setDrafts([]));
  }, []);
  useEffect(load, [load, refreshKey]);
  const act = (p: Promise<unknown>) => void p.then(load).catch((e: Error) => setError(e.message));

  if (error && !items) return <p className="err" role="alert">{error}</p>;
  if (!items) return <p className="muted">Loading…</p>;
  return (
    <div className="stack">
      {error && <p className="err" role="alert">{error}</p>}
      <Drafts drafts={drafts} onDelete={(id) => act(candidateApi.deleteDraft(id))} />
      {items.length === 0
        ? <p className="empty">Nothing tracked yet. Open a role in Explore and press Track role; it will appear here so you can move it through Applied, Interviewing and Offer.</p>
        : (
          <div className="board">
            {COLUMNS.map((c) => (
              <section key={c.s} className="board__col" aria-label={c.label}>
                <h4>{c.label} ({items.filter((i) => i.status === c.s).length})</h4>
                {items.filter((i) => i.status === c.s).map((i) => (
                  <Card key={i.id} i={i} save={(b) => act(candidateApi.saveTracker(i.job.id, b))} remove={() => act(api.humpty.untrack(i.job.id))} />
                ))}
              </section>
            ))}
          </div>
        )}
    </div>
  );
}
