import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api';
import type { SalaryResult, TrackerStatus } from '../../api';
import { PixelButton } from '../../pixel/ui/PixelButton';

const fmt = (n: number | null, cur: string): string =>
  n == null ? '' : new Intl.NumberFormat('en', { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(n);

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

const COLUMNS: Array<{ s: TrackerStatus; label: string }> = [
  { s: 'saved', label: 'Saved' }, { s: 'applied', label: 'Applied' }, { s: 'interviewing', label: 'Interviewing' }, { s: 'offer', label: 'Offer' }, { s: 'rejected', label: 'Rejected' },
];

export function TrackerTab({ refreshKey }: { refreshKey: number }) {
  const { data, error, reload } = useAsync(() => api.humpty.tracker(), [refreshKey]);
  if (error) return <p className="err" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  if (data.items.length === 0) return <p className="empty">Nothing tracked yet. Open a role in Explore and press Track role; it will appear here so you can move it through Applied, Interviewing and Offer.</p>;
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
