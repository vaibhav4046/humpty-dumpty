import { useCallback, useEffect, useState } from 'react';
import type { Seniority } from '../../../../shared/types';
import { api } from '../../api';
import type { BriefQuestion } from '../../api';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelPanel } from '../../pixel/ui/PixelPanel';

const LEVELS: Seniority[] = ['junior', 'mid', 'senior', 'staff', 'lead'];
const SHOWN = 3;

function Question({ q, roleId, onDone }: { q: BriefQuestion; roleId: string; onDone(): void }) {
  const [text, setText] = useState('');
  const [level, setLevel] = useState<Seniority>('senior');
  const [location, setLocation] = useState('');
  const [remote, setRemote] = useState('hybrid');
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [currency, setCurrency] = useState('GBP');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  const value = (): Record<string, unknown> => {
    if (q.kind === 'level') return { seniority: level };
    if (q.kind === 'where') return { location, remote };
    if (q.kind === 'comp') return { min: Number(min), max: max ? Number(max) : null, currency };
    return { text };
  };
  const run = async (k: 'answer' | 'skip') => {
    setBusy(k); setErr('');
    try {
      if (k === 'answer') await api.dumpty.answerQuestion(roleId, q.key, value()); else await api.dumpty.skipQuestion(roleId, q.key);
      onDone();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  };

  const id = `q-${q.key}`;
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void run('answer'); }} aria-labelledby={`${id}-l`}>
      <label id={`${id}-l`} htmlFor={id}><strong>{q.prompt}</strong></label>
      {q.kind === 'text' && <textarea id={id} className="px-input-inline" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder={q.hint} maxLength={1500} />}
      {q.kind === 'level' && <select id={id} className="px-input-inline" value={level} onChange={(e) => setLevel(e.target.value as Seniority)}>{LEVELS.map((l) => <option key={l} value={l}>{l}</option>)}</select>}
      {q.kind === 'where' && (
        <div className="row">
          <input id={id} className="px-input-inline" aria-label="Location" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="London" maxLength={80} />
          <select className="px-input-inline" aria-label="Remote policy" value={remote} onChange={(e) => setRemote(e.target.value)}>{['remote', 'hybrid', 'onsite', 'any'].map((o) => <option key={o} value={o}>{o}</option>)}</select>
        </div>
      )}
      {q.kind === 'comp' && (
        <div className="row">
          <input id={id} className="px-input-inline" aria-label="Minimum salary" inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value.replace(/\D/g, ''))} placeholder="70000" />
          <input className="px-input-inline" aria-label="Maximum salary" inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value.replace(/\D/g, ''))} placeholder="90000" />
          <select className="px-input-inline" aria-label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>{['GBP', 'USD', 'EUR'].map((o) => <option key={o}>{o}</option>)}</select>
        </div>
      )}
      {q.hint && q.kind !== 'text' && <span className="small muted">{q.hint}</span>}
      {err && <p className="err" role="alert">{err}</p>}
      <div className="row">
        <PixelButton size="sm" type="submit" loading={busy === 'answer'} disabled={busy === 'skip'}>Answer</PixelButton>
        <PixelButton size="sm" variant="ghost" loading={busy === 'skip'} disabled={busy === 'answer'} onClick={() => void run('skip')}>Skip</PixelButton>
      </div>
    </form>
  );
}

/** Dumpty's open questions about the brief, answerable inline or skippable. Same state the chat uses. */
export function BriefQuestions({ roleId, refreshKey, onChanged }: { roleId: string; refreshKey: number; onChanged(): void }) {
  const [qs, setQs] = useState<BriefQuestion[] | null>(null);
  const load = useCallback(() => api.dumpty.questions(roleId).then((r) => setQs(r.questions)).catch(() => setQs([])), [roleId]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  if (!qs || qs.length === 0) return null;
  return (
    <PixelPanel title={`Dumpty asks (${qs.length} open)`} tone="cream">
      <div className="stack">
        {qs.slice(0, SHOWN).map((q) => <Question key={q.key} q={q} roleId={roleId} onDone={() => { void load(); onChanged(); }} />)}
        {qs.length > SHOWN && <p className="small muted">{qs.length - SHOWN} more after these.</p>}
      </div>
    </PixelPanel>
  );
}
