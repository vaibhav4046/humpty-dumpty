import { useEffect, useState } from 'react';
import type { OutboxEmail } from '../../../shared/types';
import { api } from '../api';
import { EmailNotice } from '../components/chrome/EmailNotice';
import { PixelPanel } from '../pixel/ui/PixelPanel';
import { PixelTag } from '../pixel/ui/PixelTag';
import { PixelButton } from '../pixel/ui/PixelButton';

/** Every email the agents write. With SMTP configured they are also delivered; without it they stay here. */
export function OutboxPage() {
  const [emails, setEmails] = useState<OutboxEmail[] | null>(null);
  const [err, setErr] = useState('');
  const load = () => api.outbox().then((r) => setEmails(r.emails)).catch((e: Error) => setErr(e.message));
  useEffect(() => { void load(); }, []);

  return (
    <PixelPanel title="Outbox" tone="glass">
      <div className="row row--between">
        <p className="muted small">Every email the agents write for you. Status shows whether it stayed here or was delivered.</p>
        <PixelButton size="sm" variant="secondary" onClick={() => void load()}>Refresh</PixelButton>
      </div>
      <EmailNotice where="outbox" />
      {err && <p className="err" role="alert">{err}</p>}
      {emails && emails.length === 0 && <p className="empty">No emails yet. Introductions and digests show up here.</p>}
      {emails?.map((m) => (
        <article key={m.id} className="email">
          <div className="row row--between">
            <strong>{m.subject}</strong>
            <span className="row"><PixelTag tone={m.status === 'sent' ? 'good' : m.status === 'failed' ? 'bad' : m.status === 'pending' ? 'warn' : 'neutral'}>{m.status === 'local' || !m.status ? 'kept here' : m.status}</PixelTag><PixelTag tone={m.kind === 'intro' ? 'good' : m.kind === 'decline' ? 'warn' : 'info'}>{m.kind}</PixelTag></span>
          </div>
          <div className="small muted">to {m.to} · {new Date(m.createdAt).toLocaleString()}</div>
          <pre>{m.body}</pre>
        </article>
      ))}
    </PixelPanel>
  );
}
