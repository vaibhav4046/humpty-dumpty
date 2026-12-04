import type { Health } from '../../api';
import type { FedPeer, SyncResult } from '../../api.trust';

/** "3 h ago", "just now", "never". `now` is injectable so tests do not depend on the clock. */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'never';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return 'never';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86_400)} d ago`;
}

export interface PeerState { tone: 'good' | 'bad' | 'warn'; label: string }
/** Plain words for one peer. A last error wins over everything: an old success does not make a failing peer healthy. */
export function peerState(p: Pick<FedPeer, 'lastSyncAt' | 'lastOkAt' | 'lastError'>): PeerState {
  if (p.lastError) return { tone: 'bad', label: 'last sync failed' };
  if (!p.lastSyncAt) return { tone: 'warn', label: 'not synced yet' };
  return { tone: 'good', label: 'in sync' };
}

/** One line per sync result, naming the peer by host when we know it. */
export function syncSummary(results: SyncResult[], peers: Array<Pick<FedPeer, 'id' | 'host'>>): string[] {
  const host = (id: string): string => peers.find((p) => p.id === id)?.host ?? 'peer';
  return results.map((r) => (r.ok
    ? `${host(r.peerId)}: ${r.roles ?? 0} roles, ${r.cards ?? 0} candidate cards${r.truncated ? ' (truncated)' : ''}`
    : `${host(r.peerId)}: failed. ${r.error ?? 'unknown error'}`));
}

export interface HealthRow { label: string; value: string; tone: 'good' | 'warn' | 'bad' | 'neutral' }
/** Optional fields a newer server may add to /api/health. Missing ones are reported as "not reported", never guessed. */
export type AdminHealth = Health & { adminConfigured?: boolean; backup?: { enabled?: boolean; lastAt?: string | null; lastOk?: boolean | null; remote?: boolean } };

/** What the Health tab shows. */
export function healthRows(h: AdminHealth | null, now = Date.now()): HealthRow[] {
  if (!h) return [];
  const rows: HealthRow[] = [];
  const mode = h.llm.mode ?? (h.llm.available ? h.llm.provider : 'off');
  rows.push({ label: 'AI model', value: h.llm.available ? `${mode} (${h.llm.provider} ${h.llm.model})` : `${mode}: no model connected, the rule-based brain answers`, tone: h.llm.available ? 'good' : 'warn' });
  const mailOn = h.emailConfigured ?? h.mail?.emailConfigured;
  rows.push({ label: 'Email', value: mailOn === true ? 'configured' : mailOn === false ? 'not configured, mail stays in the local outbox' : 'unknown', tone: mailOn === true ? 'good' : mailOn === false ? 'warn' : 'neutral' });
  if (typeof h.adminConfigured === 'boolean') rows.push({ label: 'Admin account', value: h.adminConfigured ? 'set by HD_ADMIN_EMAIL' : 'not set: the first account registered is the admin', tone: h.adminConfigured ? 'good' : 'warn' });
  else rows.push({ label: 'Admin account', value: 'this server does not report it', tone: 'neutral' });
  if (h.backup) {
    const b = h.backup;
    const value = b.enabled === false ? 'off' : b.lastAt ? `last backup ${ago(b.lastAt, now)}${b.lastOk === false ? ' (failed)' : ''}${b.remote ? ', uploaded off-host' : ''}` : 'on, no backup taken yet';
    rows.push({ label: 'Backup', value, tone: b.enabled === false ? 'warn' : b.lastOk === false ? 'bad' : 'good' });
  } else rows.push({ label: 'Backup', value: 'this server does not report it', tone: 'neutral' });
  rows.push({ label: 'Jobs stored', value: String(h.jobs), tone: h.jobs > 0 ? 'good' : 'warn' });
  rows.push({ label: 'Candidates', value: String(h.candidates), tone: 'neutral' });
  rows.push({ label: 'Demo data', value: h.demoMode === true ? 'on (sample people are fictional)' : h.demoMode === false ? 'off' : 'unknown', tone: 'neutral' });
  return rows;
}
