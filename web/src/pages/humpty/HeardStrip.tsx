import { useState } from 'react';
import type { CandidateProfile, HeardChange } from '../../../../shared/types';
import { candidateApi } from '../../api.candidate';
import { PixelButton } from '../../pixel/ui/PixelButton';
import '../../styles/candidate.css';
import { undoPatch } from './profileLogic';

/** After each reply: what Humpty understood, one line per change, each with Undo that restores the before value. */
export function HeardStrip({ changes, onProfile }: { changes: HeardChange[]; onProfile(p: CandidateProfile, missing: string[]): void }) {
  const [undone, setUndone] = useState<Set<number>>(new Set());
  const [error, setError] = useState('');
  if (changes.length === 0) return null;
  const undo = async (i: number) => {
    const patch = undoPatch(changes[i]);
    if (!patch) return;
    setError('');
    try {
      const r = await candidateApi.patchProfile(patch);
      onProfile(r.profile, r.missing);
      setUndone((s) => new Set(s).add(i));
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="hc-heard" role="status" aria-label="What Humpty understood">
      <strong className="small">I understood:</strong>
      <ul className="hc-heard__list">
        {changes.map((c, i) => (
          <li key={`${c.field}-${i}`}>
            <span className={undone.has(i) ? 'hc-struck' : ''}>{c.text}</span>
            {undone.has(i)
              ? <span className="small muted"> Undone.</span>
              : undoPatch(c) && <PixelButton size="sm" variant="ghost" onClick={() => void undo(i)} aria-label={`Undo: ${c.text}`}>Undo</PixelButton>}
          </li>
        ))}
      </ul>
      <p className="small muted" style={{ margin: 0 }}>Wrong? Use Undo, or edit any field in your profile.</p>
      {error && <p className="err" role="alert">{error}</p>}
    </div>
  );
}
