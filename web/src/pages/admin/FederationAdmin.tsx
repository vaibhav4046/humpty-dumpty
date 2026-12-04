import { useCallback, useEffect, useState } from 'react';
import { trustApi } from '../../api.trust';
import type { FedAdmin, FedPeer } from '../../api.trust';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelInput } from '../../pixel/ui/PixelInput';
import { PixelTag } from '../../pixel/ui/PixelTag';
import { ago, peerState, syncSummary } from './adminLogic';

const errText = (e: unknown): string => (e instanceof Error ? e.message : 'something went wrong');

function PeerRow({ peer, busy, onSync, onRemoved, onError }: { peer: FedPeer; busy: boolean; onSync(id: string): void; onRemoved(): void; onError(m: string): void }) {
  const [confirm, setConfirm] = useState(false);
  const [removing, setRemoving] = useState(false);
  const st = peerState(peer);
  const remove = async () => {
    setRemoving(true);
    try { await trustApi.removePeer(peer.id); onRemoved(); } catch (e) { onError(errText(e)); setRemoving(false); }
  };
  return (
    <li className="card adm-item" data-peer={peer.id}>
      <div className="row row--between">
        <strong>{peer.name || peer.host}</strong>
        <PixelTag tone={st.tone}>{st.label}</PixelTag>
      </div>
      <dl className="xp__facts">
        <dt>Address</dt><dd>{peer.url}</dd>
        <dt>Instance id</dt><dd className="adm-mono">{peer.instanceId}</dd>
        <dt>Last sync</dt><dd>{ago(peer.lastSyncAt)}{peer.lastOkAt ? ` (last success ${ago(peer.lastOkAt)})` : ''}</dd>
        <dt>Holds</dt><dd>{peer.roles} roles, {peer.cards} candidate cards</dd>
      </dl>
      {peer.lastError && <p className="err" role="alert">Last error: {peer.lastError}</p>}
      <div className="row">
        <PixelButton size="sm" variant="secondary" disabled={busy} onClick={() => onSync(peer.id)} aria-label={`Sync ${peer.host} now`}>Sync this peer</PixelButton>
        {!confirm && <PixelButton size="sm" variant="ghost" onClick={() => setConfirm(true)} aria-label={`Remove ${peer.host}`}>Remove</PixelButton>}
      </div>
      {confirm && (
        <div className="hc-confirm" role="alertdialog" aria-label={`Remove ${peer.host}`}>
          <p className="small" style={{ margin: 0 }}>Removing {peer.host} closes the roles it supplied and deletes its candidate cards here. To trust it again you add it again.</p>
          <div className="row">
            <PixelButton size="sm" variant="danger" loading={removing} onClick={() => void remove()}>Yes, remove</PixelButton>
            <PixelButton size="sm" variant="ghost" onClick={() => setConfirm(false)}>Keep it</PixelButton>
          </div>
        </div>
      )}
    </li>
  );
}

/** This server's federation identity, its peers, and the controls to add, remove and sync them. */
export function FederationAdmin() {
  const [data, setData] = useState<FedAdmin | null>(null);
  const [error, setError] = useState('');
  const [url, setUrl] = useState('');
  const [adding, setAdding] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const load = useCallback(() => {
    trustApi.federation().then((d) => { setData(d); setError(''); }).catch((e) => setError(errText(e)));
  }, []);
  useEffect(load, [load]);

  const sync = async (peerId?: string) => {
    setSyncing(true); setError(''); setNotes([]);
    try {
      const r = await trustApi.syncNow(peerId);
      setNotes([...syncSummary(r.results, data?.peers ?? []), ...(r.answersDelivered > 0 ? [`${r.answersDelivered} waiting answers delivered`] : [])]);
      load();
    } catch (e) { setError(errText(e)); } finally { setSyncing(false); }
  };
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdding(true); setError(''); setNotes([]);
    try {
      const r = await trustApi.addPeer(url.trim());
      setUrl('');
      setNotes(syncSummary([r.sync], [r.peer]));
      load();
    } catch (err) { setError(errText(err)); } finally { setAdding(false); }
  };

  if (!data) {
    return error
      ? <div className="stack"><p className="err" role="alert">{error}</p><div className="row"><PixelButton size="sm" variant="secondary" onClick={load}>Try again</PixelButton></div></div>
      : <p className="muted" role="status">Loading federation…</p>;
  }
  return (
    <div className="stack">
      {!data.enabled && <p className="chrome-banner" role="status">Federation is switched off on this server (HD_FEDERATION=off). Peers are listed but nothing is pulled or sent.</p>}
      <section className="card adm-item" aria-label="This instance">
        <h4>This instance</h4>
        <dl className="xp__facts">
          <dt>Name</dt><dd>{data.instance.name}</dd>
          <dt>Instance id</dt><dd className="adm-mono">{data.instance.id}</dd>
          <dt>Public key</dt><dd className="adm-mono adm-wrap">{data.instance.publicKey}</dd>
        </dl>
        <p className="small muted" style={{ margin: 0 }}>Give a peer's admin this id and key to compare against what they see. The key is pinned the first time a peer is added.</p>
      </section>

      <form className="stack" onSubmit={(e) => void add(e)}>
        <PixelInput label="Add a peer by its address" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://jobs.example.org" required autoComplete="off" hint="Only add servers you trust. They can send introduction requests to people who opted in to sharing across servers." />
        <div className="row"><PixelButton type="submit" loading={adding} disabled={!data.enabled}>Add and sync</PixelButton></div>
      </form>

      {error && <p className="err" role="alert">{error}</p>}
      {notes.length > 0 && <ul className="reasons" role="status" aria-label="Sync result">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}

      <div className="row row--between">
        <h4 style={{ margin: 0 }}>Peers ({data.peers.length})</h4>
        <PixelButton size="sm" loading={syncing} disabled={!data.enabled || data.peers.length === 0} onClick={() => void sync()}>Sync all now</PixelButton>
      </div>
      {data.peers.length === 0
        ? <p className="empty">No peers yet. This server talks to nobody until you add one.</p>
        : <ul className="list">{data.peers.map((p) => <PeerRow key={p.id} peer={p} busy={syncing} onSync={(id) => void sync(id)} onRemoved={load} onError={setError} />)}</ul>}
    </div>
  );
}
