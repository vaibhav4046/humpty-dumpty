import { useState } from 'react';
import type { CandidateProfile } from '../../../../shared/types';
import { PixelButton } from '../../pixel/ui/PixelButton';
import '../../styles/candidate.css';

const KEY = 'hd-humpty-welcome-dismissed';

const readDismissed = (): boolean => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };

/** First-run welcome with a 3-step checklist. Steps tick from real state; it goes away when done or dismissed. */
export function Welcome({ profile, network }: { profile: CandidateProfile; network: boolean }) {
  const [dismissed, setDismissed] = useState(readDismissed);
  const steps: Array<[string, boolean]> = [
    ['Tell me about you, or paste a CV.', profile.completeness >= 0.4],
    ['Review what I understood: every field is editable on the right.', profile.completeness >= 0.8],
    ['Choose whether employers may find you.', network],
  ];
  if (dismissed || steps.every(([, done]) => done)) return null;
  const hide = () => { try { localStorage.setItem(KEY, '1'); } catch { /* private mode: just hide it for now */ } setDismissed(true); };
  return (
    <details className="hc-welcome" open={typeof window === 'undefined' || window.innerWidth > 640}>
      <summary><strong>Welcome. Here is how this works</strong></summary>
      <p className="small">I am Humpty, your job-search agent. I match you to real roles and only ever tell employers about you if you say so. Three steps get you set up:</p>
      <ol className="hc-steps">
        {steps.map(([text, done]) => <li key={text} data-done={done}><span aria-hidden="true">{done ? '✓' : '○'}</span> {text}{done ? <span className="px-sr-only"> (done)</span> : null}</li>)}
      </ol>
      <PixelButton size="sm" variant="ghost" onClick={hide}>Hide this</PixelButton>
    </details>
  );
}
