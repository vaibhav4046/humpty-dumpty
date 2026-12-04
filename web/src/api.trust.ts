// Calls for the admin area, the candidate privacy page and the employer's cross-server intros.
// Shapes mirror server/src/routes/admin-queue.ts, routes/federation.ts, audit.http.ts and docs/FEDERATION.md, docs/COMPLIANCE.md.
import { del, get, post } from './api';

export type ReviewStatus = 'pending' | 'approved' | 'rejected';
export interface DomainReview {
  id: string; user_id: string; user_email: string; user_name: string; provider: string; token: string; domain: string; company: string;
  reason: string; status: ReviewStatus; note: string; created_at: string; decided_by: string | null; decided_at: string | null;
}

export interface FedPeer {
  id: string; url: string; host: string; instanceId: string; name: string; addedAt: string; lastSyncAt: string | null; lastOkAt: string | null;
  lastError: string | null; roles: number; cards: number;
}
export interface FedAdmin { enabled: boolean; instance: { id: string; publicKey: string; name: string }; peers: FedPeer[] }
export interface SyncResult { peerId: string; ok: boolean; roles?: number; cards?: number; truncated?: boolean; error?: string }

export interface FedConsent { discoverable: boolean; shareAcrossInstances: boolean; active: boolean; shared: string[]; neverShared: string[]; note: string }

export type FedIntroStatus = 'pending' | 'requested' | 'accepted' | 'declined' | 'failed';
export interface FedIntro {
  id: string; direction: 'in' | 'out'; status: FedIntroStatus; peer: { id: string; name: string; host: string } | null;
  role: { title: string; company: string; ref: string }; pitch: string; createdAt: string; decidedAt: string | null;
  contact: { name: string; email: string } | null;
  willShare?: string[]; willNotShare?: string[]; answerDelivered?: boolean; error?: string;
}

export interface Decision {
  id: number; ts: string; kind: string; subject: string; actor: string; ref: string; automated: boolean;
  inputs: Record<string, unknown>; reasons: string[]; outcome: Record<string, unknown>; yourPart: 'subject' | 'actor'; howToOverride?: string;
}

export const trustApi = {
  /** The one place the client learns it is the admin: meta.isAdmin on the per-user settings (works for both account types). */
  isAdmin: () => get<{ meta: { isAdmin: boolean } }>('/api/settings').then((r) => r.meta.isAdmin === true),
  reviews: (status: ReviewStatus) => get<{ reviews: DomainReview[] }>(`/api/admin/domain-reviews?status=${status}`),
  decideReview: (id: string, approve: boolean, note?: string) => post<{ review: DomainReview }>(`/api/admin/domain-reviews/${encodeURIComponent(id)}/${approve ? 'approve' : 'reject'}`, note ? { note } : {}),
  federation: () => get<FedAdmin>('/api/admin/federation'),
  addPeer: (url: string) => post<{ peer: FedPeer; sync: SyncResult }>('/api/admin/federation/peers', { url }),
  removePeer: (id: string) => del<{ ok: true }>(`/api/admin/federation/peers/${encodeURIComponent(id)}`),
  syncNow: (peerId?: string) => post<{ results: SyncResult[]; answersDelivered: number }>('/api/admin/federation/sync', peerId ? { peerId } : {}),

  consent: () => get<FedConsent>('/api/federation/consent'),
  /** The POST answers with the three flags only; the explanatory lists come from the GET. */
  setShare: (share: boolean) => post<Pick<FedConsent, 'discoverable' | 'shareAcrossInstances' | 'active'>>('/api/federation/consent', { share }),
  intros: () => get<{ intros: FedIntro[] }>('/api/federation/intros'),
  decideIntro: (id: string, accept: boolean) => post<{ ok: true; status: FedIntroStatus; delivered: boolean; intro: FedIntro }>(`/api/federation/intros/${encodeURIComponent(id)}/decide`, { accept }),
  decisions: (before?: number) => get<{ note: string; decisions: Decision[]; next: number | null }>(`/api/me/decisions?limit=50${before ? `&before=${before}` : ''}`),
};
