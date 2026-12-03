import { useCallback, useEffect, useState } from 'react';
import type { CandidateProfile, JobMatch } from '../../../../shared/types';
import { api } from '../../api';
import type { IntroForCandidate, MockFeedback, SalaryResult, TrackerStatus } from '../../api';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelMeter } from '../../pixel/ui/PixelMeter';
import { PixelTag } from '../../pixel/ui/PixelTag';
import { PixelTextarea } from '../../pixel/ui/PixelTextarea';

const fmt = (n: number | null, cur: string): string =>
  n == null ? '' : new Intl.NumberFormat('en', { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(n);

const TONE = { Excellent: 'good', Strong: 'good', Good: 'warn', Partial: 'bad' } as const;
const realList = (xs: string[]): string[] => xs.filter((x) => !/^none( stated)?$/i.test(x.trim()));

function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | null; error: string; reload(): void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    fn().then((d) => alive && (setData(d), setError(''))).catch((e: Error) => alive && setError(e.message));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n, ...deps]);
  return { data, error, reload: () => setN((x) => x + 1) };
}

export function ProfileCard({ profile, networkOptIn, onNetwork }: { profile: CandidateProfile; networkOptIn: boolean; onNetwork(v: boolean): void }) {
  const dealbreakers = realList(profile.dealbreakers);
  return (
    <div className="stack">
      <PixelMeter label="Profile" value={Math.round(profile.completeness * 100)} tone="gold" />
      {profile.headline ? <p><strong>{profile.headline}</strong></p> : <p className="muted">Talk to Humpty and your profile builds itself here.</p>}
      {profile.summary && <p className="small">{profile.summary}</p>}
      <div className="chips">
        {profile.skills.map((s) => <PixelTag key={s} tone="info">{s}</PixelTag>)}
      </div>
      <dl className="small" style={{ margin: 0 }}>
        {profile.yearsExperience > 0 && <><dt className="muted">Experience</dt><dd>{profile.yearsExperience} years · {profile.seniority}</dd></>}
        {profile.location && <><dt className="muted">Where</dt><dd>{profile.location} · {profile.remotePref}</dd></>}
        {profile.salaryMin != null && <><dt className="muted">Pay</dt><dd>{fmt(profile.salaryMin, profile.currency)}{profile.salaryMax ? ` – ${fmt(profile.salaryMax, profile.currency)}` : '+'}</dd></>}
        {profile.goals.length > 0 && <><dt className="muted">Wants</dt><dd>{profile.goals.join('; ')}</dd></>}
        {dealbreakers.length > 0 && <><dt className="muted">Dealbreakers</dt><dd>{dealbreakers.join('; ')}</dd></>}
      </dl>
      <label className="row small">
        <input type="checkbox" checked={networkOptIn} onChange={(e) => onNetwork(e.target.checked)} />
        Let hiring agents find me (you still approve every intro)
      </label>
    </div>
  );
}

export function MatchesTab({ refreshKey }: { refreshKey: number }) {
  const { data, error, reload } = useAsync(() => api.humpty.matches(), [refreshKey]);
  const [busy, setBusy] = useState('');

  const act = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id);
    try { await fn(); reload(); } finally { setBusy(''); }
  };

  if (error) return <p className="err" role="alert">{error}</p>;
  if (!data) return <p className="muted">Finding jobs…</p>;
  if (!data.ready) return <p className="empty">Tell Humpty your role and skills first, then matches appear here.</p>;
  return (
    <ul className="list">
      {data.matches.map((m: JobMatch & { tracked: boolean }) => (
        <li key={m.job.id} className="card">
          <div className="card__head">
            <div>
              <h4>{m.job.title}</h4>
              <div className="small muted">{m.job.company} · {m.job.location} · {m.job.remote}{m.job.salaryMin ? ` · ${fmt(m.job.salaryMin, m.job.currency)}–${fmt(m.job.salaryMax, m.job.currency)}` : ''}</div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div className={`score fit--${m.fit}`}>{Math.round(m.score)}%</div>
              <PixelTag tone={TONE[m.fit]}>{m.fit}</PixelTag>
            </div>
          </div>
          <ul className="reasons">
            {m.reasons.slice(0, 3).map((r) => <li key={r}>{r}</li>)}
            {m.gaps.slice(0, 2).map((g) => <li key={g} className="gap">{g}</li>)}
          </ul>
          <div className="row" style={{ marginTop: 8 }}>
            <PixelButton size="sm" variant="secondary" disabled={busy === m.job.id} onClick={() => void act(m.job.id, () => api.humpty.vote(m.job.id, 1))} aria-label={`More like ${m.job.title}`}>👍</PixelButton>
            <PixelButton size="sm" variant="secondary" disabled={busy === m.job.id} onClick={() => void act(m.job.id, () => api.humpty.vote(m.job.id, -1))} aria-label={`Fewer like ${m.job.title}`}>👎</PixelButton>
            {m.tracked ? <PixelTag tone="good">tracked</PixelTag> : <PixelButton size="sm" disabled={busy === m.job.id} onClick={() => void act(m.job.id, () => api.humpty.track(m.job.id, 'saved'))}>Track</PixelButton>}
            {m.job.url && /^https?:\/\//.test(m.job.url) && <a className="small right" href={m.job.url} target="_blank" rel="noopener noreferrer">view posting ({m.job.source})</a>}
          </div>
        </li>
      ))}
    </ul>
  );
}

const COLUMNS: Array<{ s: TrackerStatus; label: string }> = [
  { s: 'saved', label: 'Saved' }, { s: 'applied', label: 'Applied' }, { s: 'interviewing', label: 'Interviewing' }, { s: 'offer', label: 'Offer' }, { s: 'rejected', label: 'Rejected' },
];

export function TrackerTab({ refreshKey }: { refreshKey: number }) {
  const { data, error, reload } = useAsync(() => api.humpty.tracker(), [refreshKey]);
  if (error) return <p className="err" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  if (data.items.length === 0) return <p className="empty">Nothing tracked yet. Press Track on a match.</p>;
  return (
    <div className="board">
      {COLUMNS.map((c) => (
        <section key={c.s} className="board__col" aria-label={c.label}>
          <h4>{c.label} ({data.items.filter((i) => i.status === c.s).length})</h4>
          {data.items.filter((i) => i.status === c.s).map((i) => (
            <div key={i.id} className="card" style={{ marginBottom: 8 }}>
              <strong className="small">{i.job.title}</strong>
              <div className="small muted">{i.job.company}</div>
              <select className="px-input-inline" aria-label={`Move ${i.job.title}`} value={i.status} onChange={(e) => void api.humpty.track(i.job.id, e.target.value as TrackerStatus).then(reload)}>
                {COLUMNS.map((o) => <option key={o.s} value={o.s}>{o.label}</option>)}
              </select>
              <PixelButton size="sm" variant="ghost" onClick={() => void api.humpty.untrack(i.job.id).then(reload)}>Remove</PixelButton>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

export function IntrosTab({ refreshKey }: { refreshKey: number }) {
  const { data, error, reload } = useAsync(() => api.humpty.intros(), [refreshKey]);
  const [busy, setBusy] = useState('');
  const decide = async (i: IntroForCandidate, accept: boolean) => {
    setBusy(i.id);
    try { await api.humpty.decideIntro(i.id, accept); reload(); } finally { setBusy(''); }
  };
  // poll so a freshly requested intro shows up without a manual refresh
  useEffect(() => { const t = setInterval(reload, 5000); return () => clearInterval(t); }, [reload]);
  if (error) return <p className="err" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  if (data.intros.length === 0) return <p className="empty">No introduction requests. Opt in on the Chat tab so hiring agents can find you.</p>;
  return (
    <ul className="list">
      {data.intros.map((i) => (
        <li key={i.id} className="card">
          <div className="card__head">
            <h4>{i.role ? `${i.role.title} at ${i.role.company}` : 'Introduction request'}</h4>
            <PixelTag tone={i.status === 'accepted' ? 'good' : i.status === 'declined' ? 'bad' : 'warn'}>{i.status}</PixelTag>
          </div>
          <p className="small">{i.pitch}</p>
          {i.status === 'requested' && (
            <div className="row">
              <PixelButton size="sm" loading={busy === i.id} onClick={() => void decide(i, true)}>Yes, introduce me</PixelButton>
              <PixelButton size="sm" variant="secondary" disabled={busy === i.id} onClick={() => void decide(i, false)}>No thanks</PixelButton>
            </div>
          )}
          {i.status === 'accepted' && <p className="small muted">Your contact details were shared. Check the Outbox.</p>}
        </li>
      ))}
    </ul>
  );
}

export function MockTab() {
  const [n, setN] = useState(0);
  const [q, setQ] = useState<{ question: string; job: { title: string; company: string } | null } | null>(null);
  const [answer, setAnswer] = useState('');
  const [fb, setFb] = useState<MockFeedback | null>(null);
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
    try { setFb(await api.humpty.mockFeedback(q.question, answer)); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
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
        <div className="card">
          <PixelMeter label="Answer strength" value={fb.score} tone={fb.score >= 70 ? 'good' : fb.score >= 45 ? 'gold' : 'bad'} />
          <h4>Strengths</h4><ul className="reasons">{fb.strengths.map((s) => <li key={s}>{s}</li>)}</ul>
          <h4>Improve</h4><ul className="reasons">{fb.improvements.map((s) => <li key={s} className="gap">{s}</li>)}</ul>
          <p className="small"><strong>Tip:</strong> {fb.tip}</p>
          <PixelTag tone="neutral">{fb.engine === 'llm' ? 'model feedback' : 'rule-based feedback'}</PixelTag>
        </div>
      )}
    </div>
  );
}

export function SalaryTab() {
  const { data, error } = useAsync<SalaryResult>(() => api.humpty.salary(), []);
  if (error) return <p className="err" role="alert">{error}</p>;
  if (!data) return <p className="muted">Crunching postings…</p>;
  const b = data.benchmark;
  if (!b) return <p className="empty">Not enough comparable postings yet. Tell Humpty your role and seniority.</p>;
  const lo = b.p25, hi = b.p75;
  const you = data.yours?.min;
  return (
    <div className="stack">
      <div className="card">
        <h4>Typical range for your role</h4>
        <p className="score">{fmt(b.p25, b.currency)} – {fmt(b.p75, b.currency)}</p>
        <p className="small">Median {fmt(b.median, b.currency)} from {b.n} postings. {b.basis}</p>
        {you != null && <p className="small">You asked for {fmt(you, data.yours!.currency)}{you < lo ? ': below the typical range. You may be underselling.' : you > hi ? ': above the typical range. Expect fewer matches.' : ': inside the typical range.'}</p>}
      </div>
      <p className="small muted">Directional only: computed from the postings in this app&apos;s own database, not a market survey.</p>
    </div>
  );
}
