import { useCallback, useEffect, useState } from 'react';
import { trustApi } from '../../api.trust';
import type { DomainReview } from '../../api.trust';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelTag } from '../../pixel/ui/PixelTag';
import { ago } from './adminLogic';

const errText = (e: unknown): string => (e instanceof Error ? e.message : 'something went wrong');

function ReviewItem({ review, onDecided }: { review: DomainReview; onDecided(): void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'' | 'approve' | 'reject'>('');
  const [error, setError] = useState('');
  const who = review.user_name || review.user_email || 'unknown user';
  const decide = async (approve: boolean) => {
    setBusy(approve ? 'approve' : 'reject'); setError('');
    try { await trustApi.decideReview(review.id, approve, note.trim() || undefined); onDecided(); } catch (e) { setError(errText(e)); setBusy(''); }
  };
  return (
    <li className="card adm-item" data-review={review.id}>
      <div className="row row--between">
        <strong>{review.company || `${review.provider}:${review.token}`}</strong>
        <PixelTag tone="warn">pending</PixelTag>
      </div>
      <dl className="xp__facts">
        <dt>Asked by</dt><dd>{who}{review.user_email && review.user_name ? ` (${review.user_email})` : ''}</dd>
        <dt>Board</dt><dd>{review.provider}:{review.token}</dd>
        <dt>Domain</dt><dd>{review.domain}</dd>
        <dt>Why it was held</dt><dd>{review.reason}</dd>
        <dt>Asked</dt><dd>{ago(review.created_at)}</dd>
      </dl>
      <p className="small muted" style={{ margin: 0 }}>Approving only lets them add this board. They still have to prove they control the domain before the company counts as claimed.</p>
      <label className="small adm-field">Note to them (optional)
        <input className="px-input-inline" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </label>
      {error && <p className="err" role="alert">{error}</p>}
      <div className="row">
        <PixelButton size="sm" loading={busy === 'approve'} disabled={busy === 'reject'} onClick={() => void decide(true)} aria-label={`Approve ${review.domain} for ${who}`}>Approve</PixelButton>
        <PixelButton size="sm" variant="secondary" loading={busy === 'reject'} disabled={busy === 'approve'} onClick={() => void decide(false)} aria-label={`Reject ${review.domain} for ${who}`}>Reject</PixelButton>
      </div>
    </li>
  );
}

/** Domain claims the automatic name check held back. Only the server admin can open this. */
export function ClaimReviews() {
  const [items, setItems] = useState<DomainReview[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    trustApi.reviews('pending').then((r) => { setItems(r.reviews); setError(''); }).catch((e) => setError(errText(e)));
  }, []);
  useEffect(load, [load]);

  if (error) return <div className="stack"><p className="err" role="alert">{error}</p><div className="row"><PixelButton size="sm" variant="secondary" onClick={load}>Try again</PixelButton></div></div>;
  if (!items) return <p className="muted" role="status">Loading claim reviews…</p>;
  if (items.length === 0) return <p className="empty">Nothing is waiting. When an employer adds a board whose domain does not look like the company, it shows up here.</p>;
  return (
    <div className="stack">
      <p className="small muted" role="status">{items.length} {items.length === 1 ? 'request' : 'requests'} waiting.</p>
      <ul className="list">{items.map((r) => <ReviewItem key={r.id} review={r} onDecided={load} />)}</ul>
    </div>
  );
}
