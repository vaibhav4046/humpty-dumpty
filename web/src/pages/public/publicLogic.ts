import type { PublicJob } from '../../../../shared/types';
import { formatRange } from '../humpty/exploreUtils';

// Pure helpers for the signed-out pages (/jobs, /jobs/:id, /join). Kept out of the components so they are unit-tested.

/** A link we are willing to put in an href: http(s) only. Job links come from other companies' boards, so never trust the scheme. */
export function safeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch { return null; }
}

/** Pay only when the posting states both ends; never an estimate on a public page. */
export function payText(j: Pick<PublicJob, 'salaryMin' | 'salaryMax' | 'currency' | 'payStated'>): string {
  return j.payStated && j.salaryMin && j.salaryMax ? formatRange(j.salaryMin, j.salaryMax, j.currency) : 'Pay not stated';
}

export const pageCount = (total: number, pageSize: number): number => Math.max(1, Math.ceil(total / Math.max(1, pageSize)));

/** "Roles 21 to 40 of 57", "1 open role", "No open roles match "rust"". */
export function countLine(total: number, page: number, pageSize: number, q: string): string {
  const match = q.trim() ? ` matching "${q.trim()}"` : '';
  if (total === 0) return q.trim() ? `No open roles match "${q.trim()}".` : 'No open roles are listed yet.';
  if (total <= pageSize) return `${total} open ${total === 1 ? 'role' : 'roles'}${match}`;
  const from = (page - 1) * pageSize + 1;
  return `Roles ${from} to ${Math.min(total, from + pageSize - 1)} of ${total}${match}`;
}

export const pageParam = (raw: string | null): number => {
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 10_000) : 1;
};

// ---------- invite carried from /join through sign-up to the claim screen ----------

export interface PendingInvite { token: string; company: string; boardIds: string[] }
const INVITE_KEY = 'hd.invite';
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Invite tokens are opaque; just refuse the obviously broken ones before asking the server. */
export const cleanToken = (raw: string | null | undefined): string | null => {
  const t = raw?.trim() ?? '';
  return t.length >= 4 && t.length <= 200 && /^[\w.~-]+$/.test(t) ? t : null;
};

export function saveInvite(store: Store, inv: PendingInvite): void {
  try { store.setItem(INVITE_KEY, JSON.stringify(inv)); } catch { /* storage blocked: the person lands on the normal bring-roles screen */ }
}

export function readInvite(store: Pick<Store, 'getItem'>): PendingInvite | null {
  try {
    const v = JSON.parse(store.getItem(INVITE_KEY) ?? 'null') as Partial<PendingInvite> | null;
    if (!v || typeof v.company !== 'string' || !v.company.trim() || !cleanToken(v.token)) return null;
    return { token: v.token as string, company: v.company.trim().slice(0, 120), boardIds: Array.isArray(v.boardIds) ? v.boardIds.filter((b): b is string => typeof b === 'string').slice(0, 10) : [] };
  } catch { return null; }
}

export function clearInvite(store: Pick<Store, 'removeItem'>): void {
  try { store.removeItem(INVITE_KEY); } catch { /* nothing to clear */ }
}

/** Where a person lands after logging in or signing up. An invited employer goes straight to the claim screen. */
export const afterAuthPath = (role: 'candidate' | 'company', hasInvite: boolean): string => (role === 'candidate' ? '/humpty' : hasInvite ? '/dumpty/bring' : '/dumpty');
