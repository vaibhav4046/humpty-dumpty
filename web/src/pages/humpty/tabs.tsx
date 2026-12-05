import { useEffect, useState } from 'react';
import { api } from '../../api';
import type { SalaryResult } from '../../api';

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

export { TrackerTab } from './Tracker';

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
