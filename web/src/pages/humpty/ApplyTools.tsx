import { useState } from 'react';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelTag } from '../../pixel/ui/PixelTag';
import { toolsApi } from './toolsApi';
import type { TailorX } from './toolsApi';
import { ADVICE_LABEL, ADVICE_TONE, CV_TEXT_MAX, cvTextError, livenessLine, stars } from './toolsLogic';
import type { FitX, PostingCheckX } from './toolsLogic';

type Slot<T> = { state: 'idle' } | { state: 'busy' } | { state: 'error'; message: string } | { state: 'done'; data: T };
const idle = { state: 'idle' } as const;

function useTool<T>(): [Slot<T>, (run: () => Promise<T>) => void] {
  const [slot, setSlot] = useState<Slot<T>>(idle);
  return [slot, (run) => { setSlot({ state: 'busy' }); run().then((data) => setSlot({ state: 'done', data })).catch((e: Error) => setSlot({ state: 'error', message: e.message })); }];
}
const Err = ({ s }: { s: Slot<unknown> }) => (s.state === 'error' ? <p className="err" role="alert">{s.message}</p> : null);

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** Before you apply: is it open, should you, and a draft CV and letter built only from your own profile. Drafts only; nothing is sent. */
export function ApplyTools({ jobId }: { jobId: string }) {
  const [live, runLive] = useTool<PostingCheckX>();
  const [fit, runFit] = useTool<FitX>();
  const [draft, runDraft] = useTool<TailorX>();
  const [cvText, setCvText] = useState('');
  const [pdfError, setPdfError] = useState('');
  const tooLong = cvTextError(cvText);
  const pdf = (doc: 'cv' | 'cover-letter'): void => {
    setPdfError('');
    toolsApi.pdf(jobId, doc, cvText || undefined).then((f) => download(f.blob, f.filename)).catch((e: Error) => setPdfError(e.message));
  };

  return (
    <section className="stack" aria-label="Before you apply" data-testid="apply-tools">
      <h4 className="xp__h">Before you apply</h4>
      <p className="small muted" style={{ margin: 0 }}>These help you decide and prepare. Nothing is applied for, emailed or submitted for you.</p>
      <div className="row">
        <PixelButton size="sm" variant="secondary" loading={live.state === 'busy'} onClick={() => runLive(() => toolsApi.liveness(jobId))}>Is it still open?</PixelButton>
        <PixelButton size="sm" variant="secondary" loading={fit.state === 'busy'} onClick={() => runFit(() => toolsApi.fit(jobId))}>Should I apply?</PixelButton>
      </div>
      <Err s={live} /><Err s={fit} />
      {live.state === 'done' && (
        <div data-testid="tool-liveness">
          <strong>{livenessLine(live.data)}</strong>
          <ul className="reasons">{live.data.evidence.map((e) => <li key={e}>{e}</li>)}</ul>
        </div>
      )}
      {fit.state === 'done' && (
        <div data-testid="tool-fit">
          <div className="row"><PixelTag tone={ADVICE_TONE[fit.data.advice]}>{ADVICE_LABEL[fit.data.advice]}</PixelTag><span aria-label={`${fit.data.score} out of 5`}>{stars(fit.data.score)}</span></div>
          <p style={{ margin: '4px 0' }}>{fit.data.headline}</p>
          <ul className="reasons">
            {fit.data.reasons.for.map((r) => <li key={r}>{r}</li>)}
            {fit.data.reasons.against.map((g) => <li key={g} className="gap">{g}</li>)}
          </ul>
        </div>
      )}
      <details>
        <summary>Draft a CV and cover letter for this role</summary>
        <div className="stack">
          <label className="small" htmlFor={`cv-${jobId}`}>Optional: paste your CV so I can quote your own bullet points (used once, never stored)</label>
          <textarea id={`cv-${jobId}`} rows={4} value={cvText} maxLength={CV_TEXT_MAX + 1000} onChange={(e) => setCvText(e.target.value)} />
          {tooLong && <p className="err" role="alert">{tooLong}</p>}
          <PixelButton size="sm" loading={draft.state === 'busy'} disabled={!!tooLong} onClick={() => runDraft(() => toolsApi.tailor(jobId, cvText || undefined))}>Make a draft</PixelButton>
          <Err s={draft} />
          {draft.state === 'done' && (
            <div data-testid="tool-draft" className="stack">
              <p className="small muted" style={{ margin: 0 }}>{draft.data.notice} Only facts from your profile{cvText ? ' and the CV you pasted' : ''} are used.</p>
              {draft.data.notOnYourProfile.length > 0 && <p className="small">The role also asks for {draft.data.notOnYourProfile.join(', ')}. It is not on your profile, so it was left out.</p>}
              {draft.data.injectionWarning && <p className="small gap">This posting contains text that looks like instructions to an AI. It was ignored.</p>}
              <pre className="xp__desc" aria-label="Tailored CV">{draft.data.cv}</pre>
              <pre className="xp__desc" aria-label="Cover letter">{draft.data.coverLetter}</pre>
              <div className="row">
                <PixelButton size="sm" variant="secondary" onClick={() => pdf('cv')}>Download CV (PDF)</PixelButton>
                <PixelButton size="sm" variant="secondary" onClick={() => pdf('cover-letter')}>Download letter (PDF)</PixelButton>
              </div>
              {pdfError && <p className="err" role="alert">{pdfError}</p>}
            </div>
          )}
        </div>
      </details>
    </section>
  );
}
