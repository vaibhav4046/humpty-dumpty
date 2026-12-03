import { useEffect, useState } from 'react';
import type { OutboxEmail } from '../../../shared/types';
import { api } from '../api';
import { PixelPanel } from '../pixel/ui/PixelPanel';
import { PixelTag } from '../pixel/ui/PixelTag';
import { PixelButton } from '../pixel/ui/PixelButton';

/** Emails are never sent anywhere: this is the local outbox, so you can see every message the agents would send. */
export function OutboxPage() {
  const [emails, setEmails] = useState<OutboxEmail[] | null>(null);
  const [err, setErr] = useState('');
  const load = () => api.outbox().then((r) => setEmails(r.emails)).catch((e: Error) => setErr(e.message));
  useEffect(() => { void load(); }, []);

  return (
    <PixelPanel title="Outbox" tone="glass">
      <div className="row row--between">
        <p className="muted small">Nothing leaves this machine. This is every email the agents would have sent you.</p>
        <PixelButton size="sm" variant="secondary" onClick={() => void load()}>Refresh</PixelButton>
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      {emails && emails.length === 0 && <p className="empty">No emails yet. Introductions and digests show up here.</p>}
      {emails?.map((m) => (
        <article key={m.id} className="email">
          <div className="row row--between">
            <strong>{m.subject}</strong>
            <PixelTag tone={m.kind === 'intro' ? 'good' : m.kind === 'decline' ? 'warn' : 'info'}>{m.kind}</PixelTag>
          </div>
          <div className="small muted">to {m.to} · {new Date(m.createdAt).toLocaleString()}</div>
          <pre>{m.body}</pre>
        </article>
      ))}
    </PixelPanel>
  );
}
