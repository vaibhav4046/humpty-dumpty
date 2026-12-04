import { useEffect, useState } from 'react';
import { voiceMetrics } from '../metrics';
import type { MetricsSummary, Stat, TurnTiming } from '../metrics';

const REFRESH_MS = 1000;
const SHOWN_TURNS = 5;

const ms = (v: number | null): string => (v === null ? '-' : `${v}`);
const statText = (s: Stat | null): string => (s ? `${s.median} (p95 ${s.p95}, n=${s.n})` : '-');

interface Snapshot {
  turns: TurnTiming[];
  summary: MetricsSummary;
}

const read = (): Snapshot => ({ turns: voiceMetrics.turns.slice(-SHOWN_TURNS), summary: voiceMetrics.summary() });

/** Collapsed "Voice timings" panel: the last turns and medians, in ms. The same data is on window.__hdVoiceMetrics. */
export function VoiceMetricsPanel() {
  const [open, setOpen] = useState(false);
  const [snap, setSnap] = useState<Snapshot>(read);

  useEffect(() => {
    if (!open) return;
    setSnap(read());
    const id = setInterval(() => setSnap(read()), REFRESH_MS);
    return () => clearInterval(id);
  }, [open]);

  const { turns, summary } = snap;
  return (
    <details className="voice-metrics" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>Voice timings (ms)</summary>
      {turns.length === 0 ? (
        <p className="small">No spoken turns yet. Talk, and the time from the end of your speech to the first sound of the reply shows up here.</p>
      ) : (
        <table>
          <caption className="vh">Latency of recent spoken turns in milliseconds</caption>
          <thead>
            <tr>
              <th scope="col">Turn</th>
              <th scope="col" title="speech end to final text (speech recognition + end-of-turn wait)">Heard</th>
              <th scope="col" title="final text to first reply token (server + model)">Reply</th>
              <th scope="col" title="first token to first audio (first sentence + synthesis)">Voice</th>
              <th scope="col" title="speech end to first audio">Total</th>
            </tr>
          </thead>
          <tbody>
            {turns.map((t, i) => (
              <tr key={t.speechEndAt}>
                <th scope="row">{i + 1 + Math.max(0, summary.turns - SHOWN_TURNS)}{t.complete ? '' : ' …'}</th>
                <td>{ms(t.endpointMs)}</td>
                <td>{ms(t.replyMs)}</td>
                <td>{ms(t.ttsMs)}</td>
                <td>{ms(t.totalMs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="small">
        Median total {statText(summary.totalMs)}
        {summary.outputLatencyMs !== null && `, plus about ${summary.outputLatencyMs} ms before sound reaches the speaker`}.
        {summary.bargeInStopMs && ` Interrupt stops the voice in ${statText(summary.bargeInStopMs)} ms.`} Measured in this browser; nothing is sent anywhere.
      </p>
      <button type="button" className="voice-link" onClick={() => { voiceMetrics.clear(); setSnap(read()); }}>Clear timings</button>
    </details>
  );
}
