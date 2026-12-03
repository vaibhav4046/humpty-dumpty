import { useState } from 'react';
import type { CandidateProfile } from '../../../../shared/types';
import { api } from '../../api';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelPanel } from '../../pixel/ui/PixelPanel';

type Found = Array<{ field: string; value: string }>;

/** Paste a CV, see exactly what would be read, then apply. The text is parsed on the server and dropped. */
export function CvImport({ onApplied }: { onApplied(p: CandidateProfile): void }) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  const [busy, setBusy] = useState<'' | 'preview' | 'apply'>('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);

  const run = async (apply: boolean) => {
    setBusy(apply ? 'apply' : 'preview'); setErr('');
    try {
      const r = await api.humpty.cv(text, apply);
      setFound(r.found);
      if (apply && r.profile) { onApplied(r.profile); setDone(true); setText(''); }
    } catch (e) { setErr((e as Error).message); setFound(null); } finally { setBusy(''); }
  };

  return (
    <PixelPanel title="Start from your CV" tone="cream">
      <div className="stack">
        <label htmlFor="cv-text" className="small">Paste your CV text. Humpty reads the job title, company, years, skills and location. Pay and goals are never guessed; Humpty asks you.</label>
        <textarea
          id="cv-text" className="px-input-inline" rows={6} value={text} maxLength={30000}
          onChange={(e) => { setText(e.target.value); setFound(null); setDone(false); }}
          placeholder="Senior Backend Engineer, Acme  2021 – Present&#10;Built payments in Go and PostgreSQL…"
        />
        {err && <p className="err" role="alert">{err}</p>}
        {found && !done && (
          <div className="card" role="status">
            <strong className="small">Humpty found:</strong>
            <ul className="list">{found.map((f) => <li key={f.field} className="small"><b>{f.field}:</b> {f.value}</li>)}</ul>
          </div>
        )}
        {done && <p className="small" role="status">Added to your profile. Your CV text was not saved.</p>}
        <div className="row">
          <PixelButton size="sm" variant="secondary" loading={busy === 'preview'} disabled={text.trim().length < 80 || busy === 'apply'} onClick={() => void run(false)}>Preview</PixelButton>
          <PixelButton size="sm" loading={busy === 'apply'} disabled={!found || done || busy === 'preview'} onClick={() => void run(true)}>Add to profile</PixelButton>
        </div>
      </div>
    </PixelPanel>
  );
}
