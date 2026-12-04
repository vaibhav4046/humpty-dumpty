import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api';
import { candidateApi } from '../../api.candidate';
import type { MockFeedbackX } from '../../api.candidate';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelMeter } from '../../pixel/ui/PixelMeter';
import { PixelTag } from '../../pixel/ui/PixelTag';
import { PixelTextarea } from '../../pixel/ui/PixelTextarea';
import '../../styles/candidate.css';

const HONEST_FALLBACK = 'Rule-based check (no AI model): it counts specifics, numbers, ownership, structure and relevance. It does not understand your answer.';

export function MockTab() {
  const [n, setN] = useState(0);
  const [q, setQ] = useState<{ question: string; job: { title: string; company: string } | null } | null>(null);
  const [answer, setAnswer] = useState('');
  const [fb, setFb] = useState<MockFeedbackX | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const next = useCallback(async (k: number) => {
    setErr(''); setFb(null); setAnswer('');
    try { setQ(await api.humpty.mockQuestion(undefined, k)); setN(k); } catch (e) { setErr((e as Error).message); }
  }, []);
  useEffect(() => { void next(0); }, [next]);

  const submit = async () => {
    if (!q || !answer.trim()) return;
    setBusy(true);
    try { setFb(await candidateApi.mockFeedback(q.question, answer)); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="stack">
      {err && <p className="err" role="alert">{err}</p>}
      {q && <div className="card"><h4>Question {n + 1}{q.job ? ` · ${q.job.title}` : ''}</h4><p>{q.question}</p></div>}
      <PixelTextarea label="Your answer" value={answer} onChange={(e) => setAnswer(e.target.value)} rows={6} maxLength={4000} hint="Tip: situation, what you did, the result, with numbers." />
      <div className="row">
        <PixelButton loading={busy} onClick={() => void submit()} disabled={!answer.trim()}>Get feedback</PixelButton>
        <PixelButton variant="secondary" onClick={() => void next(n + 1)}>Next question</PixelButton>
      </div>
      {fb && (
        <div className="card" aria-label="Interview feedback">
          <PixelMeter label="Answer strength" value={fb.score} tone={fb.score >= 70 ? 'good' : fb.score >= 45 ? 'gold' : 'bad'} />
          <p className="small hc-honest" data-testid="mock-label">
            <PixelTag tone="neutral">{fb.engine === 'llm' ? 'model feedback' : 'rule-based check'}</PixelTag>{' '}
            {fb.label ?? (fb.engine === 'llm' ? 'Scored by an AI model.' : HONEST_FALLBACK)}
          </p>
          {fb.signals && fb.signals.length > 0 && (
            <div className="hc-signals" role="table" aria-label="How the score was built">
              {fb.signals.map((s) => (
                <div key={s.key} className="hc-signal" role="row">
                  <span role="cell" className="hc-signal__name">{s.label}</span>
                  <span role="cell" className="hc-signal__bar" aria-hidden="true"><i style={{ width: `${s.max ? Math.round((s.points / s.max) * 100) : 0}%` }} /></span>
                  <span role="cell" className="hc-signal__pts">{s.points}/{s.max}</span>
                  <span role="cell" className="small muted hc-signal__note">{s.note}</span>
                </div>
              ))}
            </div>
          )}
          <h4>Strengths</h4>{fb.strengths.length ? <ul className="reasons">{fb.strengths.map((s) => <li key={s}>{s}</li>)}</ul> : <p className="small muted">None found in this answer.</p>}
          <h4>Improve</h4><ul className="reasons">{fb.improvements.map((s) => <li key={s} className="gap">{s}</li>)}</ul>
          <p className="small"><strong>Tip:</strong> {fb.tip}</p>
        </div>
      )}
    </div>
  );
}
