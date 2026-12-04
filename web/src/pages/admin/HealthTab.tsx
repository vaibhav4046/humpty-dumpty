import { api } from '../../api';
import { useEffect, useState } from 'react';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelTag } from '../../pixel/ui/PixelTag';
import { healthRows } from './adminLogic';
import type { AdminHealth } from './adminLogic';

/** Reads /api/health fresh each time the tab opens (the shared useHealth cache would show a stale value). */
export function HealthTab() {
  const [health, setHealth] = useState<AdminHealth | null>(null);
  const [error, setError] = useState('');
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    api.health().then((h) => { if (alive) { setHealth(h); setError(''); } }).catch((e: Error) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [n]);

  if (error) return <div className="stack"><p className="err" role="alert">{error}</p><div className="row"><PixelButton size="sm" variant="secondary" onClick={() => setN((x) => x + 1)}>Try again</PixelButton></div></div>;
  if (!health) return <p className="muted" role="status">Checking this server…</p>;
  return (
    <div className="stack">
      <table className="adm-table">
        <caption className="px-sr-only">Server status</caption>
        <thead><tr><th scope="col">Check</th><th scope="col">Status</th></tr></thead>
        <tbody>
          {healthRows(health).map((r) => (
            <tr key={r.label}>
              <th scope="row">{r.label}</th>
              <td><PixelTag tone={r.tone === 'neutral' ? 'neutral' : r.tone}>{r.tone === 'good' ? 'ok' : r.tone === 'neutral' ? 'info' : r.tone === 'warn' ? 'check' : 'problem'}</PixelTag> <span className="small">{r.value}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row"><PixelButton size="sm" variant="secondary" onClick={() => setN((x) => x + 1)}>Refresh</PixelButton></div>
    </div>
  );
}
