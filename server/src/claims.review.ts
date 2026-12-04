import type { Db } from './db.ts';
import { nowIso } from './db.ts';
import { cleanDomain } from './ingest/boards.ts';
import { uid } from './text.ts';

// Review queue for board adoptions the name check (domainFitsCompany) refuses. An admin can approve a pair (user, board, domain); that only lets
// the adoption go through. The company is still claimed only when the employer proves the domain (DNS TXT or well-known file) as before.

export type ReviewStatus = 'pending' | 'approved' | 'rejected';
export interface DomainReview {
  id: string; user_id: string; provider: string; token: string; domain: string; company: string; reason: string; status: ReviewStatus; note: string;
  created_at: string; decided_by: string | null; decided_at: string | null;
}

export const reasonFor = (domain: string, company: string): string => `${domain} does not look like ${company}'s own domain (its main label is not the start of the company name or the board token)`;

/** One row per (person, board, domain): asking again returns the same row, whatever its status, so a rejection cannot be re-filed in a loop. */
export function fileReview(db: Db, o: { userId: string; provider: string; token: string; domain: string; company: string; reason: string }): DomainReview {
  const domain = cleanDomain(o.domain) || o.domain.trim().toLowerCase().slice(0, 120);
  const have = db.get<DomainReview>('SELECT * FROM domain_reviews WHERE user_id = ? AND provider = ? AND token = ? AND domain = ?', o.userId, o.provider, o.token, domain);
  if (have) return have;
  const id = uid('rv_');
  db.run('INSERT INTO domain_reviews (id, user_id, provider, token, domain, company, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, o.userId, o.provider, o.token, domain, o.company.slice(0, 80), o.reason.slice(0, 300), nowIso());
  return db.get<DomainReview>('SELECT * FROM domain_reviews WHERE id = ?', id)!;
}

export const getReview = (db: Db, id: string): DomainReview | undefined => db.get<DomainReview>('SELECT * FROM domain_reviews WHERE id = ?', id);

export function reviewFor(db: Db, userId: string, provider: string, token: string, domain: string): DomainReview | undefined {
  return db.get<DomainReview>('SELECT * FROM domain_reviews WHERE user_id = ? AND provider = ? AND token = ? AND domain = ?', userId, provider, token, cleanDomain(domain) || domain.trim().toLowerCase());
}

export const isApproved = (db: Db, userId: string, provider: string, token: string, domain: string): boolean => reviewFor(db, userId, provider, token, domain)?.status === 'approved';

export const listReviews = (db: Db, status?: ReviewStatus): Array<DomainReview & { user_email: string; user_name: string }> =>
  db.all<DomainReview & { user_email: string; user_name: string }>(
    `SELECT r.*, COALESCE(u.email, '') AS user_email, COALESCE(u.name, '') AS user_name FROM domain_reviews r LEFT JOIN users u ON u.id = r.user_id ${status ? 'WHERE r.status = ?' : ''} ORDER BY r.created_at, r.id`,
    ...(status ? [status] : []));

/** Only a pending request can be decided; returns undefined for an unknown id and the unchanged row for one already decided. */
export function decideReview(db: Db, id: string, adminId: string, approve: boolean, note: string): { review: DomainReview; changed: boolean } | undefined {
  const r = getReview(db, id);
  if (!r) return undefined;
  if (r.status !== 'pending') return { review: r, changed: false };
  db.run('UPDATE domain_reviews SET status = ?, note = ?, decided_by = ?, decided_at = ? WHERE id = ?', approve ? 'approved' : 'rejected', note.slice(0, 300), adminId, nowIso(), id);
  return { review: getReview(db, id)!, changed: true };
}
