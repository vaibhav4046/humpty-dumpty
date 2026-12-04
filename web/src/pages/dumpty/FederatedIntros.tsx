import { useEffect, useState } from 'react';
import { trustApi } from '../../api.trust';
import type { FedIntro, FedIntroStatus } from '../../api.trust';
import { PixelTag } from '../../pixel/ui/PixelTag';
import '../../styles/trust.css';

const LABEL: Record<FedIntroStatus, string> = { pending: 'sending', requested: 'waiting for the candidate', accepted: 'they said yes', declined: 'they said not now', failed: 'not delivered' };
const TONE: Record<FedIntroStatus, 'warn' | 'good' | 'neutral' | 'bad'> = { pending: 'neutral', requested: 'warn', accepted: 'good', declined: 'neutral', failed: 'bad' };

/** Intros this role sent to people on other servers, filtered from GET /api/federation/intros. Renders nothing when there are none. */
export function FederatedIntros({ roleId, refreshKey }: { roleId: string; refreshKey: number }) {
  const [list, setList] = useState<FedIntro[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    trustApi.intros().then((r) => { if (alive) { setList(r.intros.filter((i) => i.role.ref === roleId)); setError(''); } }).catch((e: Error) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [roleId, refreshKey]);

  if (error) return <p className="err small" role="alert">Could not load introductions to people on other servers: {error}</p>;
  if (!list || list.length === 0) return null;
  return (
    <section className="fed-intro-list" aria-label="Introductions to people on other servers">
      <h4 style={{ margin: 0 }}>People on other servers</h4>
      <p className="small muted" style={{ margin: 0 }}>These candidates are anonymous until they say yes on their own server. Contact details appear here only after that.</p>
      <ul className="list">
        {list.map((i) => (
          <li key={i.id} className="card" data-fed-intro={i.status}>
            <div className="row row--between">
              <strong>Candidate on {i.peer?.host ?? 'another server'}</strong>
              <PixelTag tone={TONE[i.status]}>{LABEL[i.status]}</PixelTag>
            </div>
            {i.status === 'accepted' && i.contact && <p className="small" style={{ margin: 0 }}>{i.contact.name} · <a href={`mailto:${i.contact.email}`}>{i.contact.email}</a></p>}
            {i.status === 'failed' && <p className="err small" style={{ margin: 0 }}>{i.error || 'The other server could not be reached.'} Ask again from the candidate list.</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
