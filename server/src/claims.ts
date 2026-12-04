import { randomBytes } from 'node:crypto';
import { resolveTxt as dnsResolveTxt } from 'node:dns/promises';
import type { Db } from './db.ts';
import type { BoardRow } from './ingest/boards.ts';
import { nowIso } from './db.ts';
import { cleanDomain } from './ingest/boards.ts';
import { fetchGuarded } from './ingest/detect.ts';
import type { DetectDeps } from './ingest/detect.ts';
import { markClaimed } from './repo.ts';
import { uid } from './text.ts';

// Companies and claims: an employer proves it controls a company's domain, and only then do that company's ATS roles carry its name.

export interface CompanyRow { id: string; domain: string; name: string; board_id: string | null; claimed_by: string | null; claimed_at: string | null; created_at: string; domain_match?: number }
export interface ClaimRow { id: string; company_id: string; user_id: string; secret: string; status: 'pending' | 'verified'; method: string | null; created_at: string; verified_at: string | null }

export class ClaimError extends Error {
  readonly status: 400 | 404 | 409;
  constructor(status: 400 | 404 | 409, message: string) { super(message); this.status = status; }
}

export interface ClaimDeps extends DetectDeps {
  resolveTxt?: (domain: string) => Promise<string[][]>;
  /** cap for one DNS lookup (default 5s) and for the whole verification (default 10s); tests shrink them */
  dnsTimeoutMs?: number;
  totalTimeoutMs?: number;
}

export const DNS_TIMEOUT_MS = 5_000;
export const VERIFY_TIMEOUT_MS = 10_000;
const TRY_AGAIN = 'We could not reach DNS, try again in a minute. If it keeps happening, publish the proof at the well-known file URL instead.';

/** Settles with the promise, or with `onTimeout` after `ms`. The slow promise is left to finish on its own. */
function withTimeout<T>(p: Promise<T>, ms: number, onTimeout: T): Promise<T> {
  let t: NodeJS.Timeout;
  const timer = new Promise<T>((resolve) => { t = setTimeout(() => resolve(onTimeout), ms); });
  return Promise.race([p, timer]).finally(() => clearTimeout(t));
}

/** The exact line the employer publishes. */
export const claimProof = (secret: string): string => `humpty-verify=${secret}`;
export const WELL_KNOWN_PATH = '/.well-known/humpty-verify.txt';

/** Adopting a board does not claim it, so the adopter is remembered per user (kv, no migration) to list it later. */
export function rememberAdoption(db: Db, userId: string, boardId: string): void {
  const have = JSON.parse(db.kvGet(`adopted:${userId}`) ?? '[]') as string[];
  if (!have.includes(boardId)) db.kvSet(`adopted:${userId}`, JSON.stringify([...have, boardId]));
}

export const getCompany = (db: Db, id: string): CompanyRow | undefined => db.get<CompanyRow>('SELECT * FROM companies WHERE id = ?', id);
export const companyByDomain = (db: Db, domain: string): CompanyRow | undefined => db.get<CompanyRow>('SELECT * FROM companies WHERE domain = ?', domain.toLowerCase());

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/**
 * Does this domain plausibly belong to the company behind a board? Proving control of a domain says nothing about whose roles a board holds,
 * so without this anyone could mark another company's roles "claimed" using a domain of their own.
 * ponytail: name heuristic. The domain's main label must be the start of the company name or the board token ("ramp.com" for Ramp, "scale.com"
 * for Scale AI). It refuses real companies whose domain differs from their name ("getcruise.com") and cannot stop a lookalike TLD ("ramp.io").
 * Upgrade path: an admin approval queue for refused pairs.
 */
export function domainFitsCompany(domain: string, name: string, token: string): boolean {
  const labels = cleanDomain(domain).replace(/^www\./, '').split('.');
  const main = slug(labels.length > 2 && /^(?:co|com|org|net|ac|gov)$/.test(labels[labels.length - 2]) ? labels[labels.length - 3] : labels[labels.length - 2] ?? '');
  return main.length >= 2 && [slug(name), slug(token)].some((x) => x.startsWith(main));
}

/** One row per domain. A later call only fills a missing board or name; it never changes who has claimed it. */
export function ensureCompany(db: Db, o: { domain: string; name: string; boardId?: string | null }): CompanyRow {
  const domain = cleanDomain(o.domain);
  if (!domain) throw new ClaimError(400, 'a valid company domain is needed, like example.com');
  const have = companyByDomain(db, domain);
  if (have) {
    db.run("UPDATE companies SET board_id = COALESCE(board_id, ?), name = CASE WHEN name = '' THEN ? ELSE name END WHERE id = ?", o.boardId ?? null, o.name.slice(0, 80), have.id);
    return getCompany(db, have.id)!;
  }
  const id = uid('co_');
  db.run('INSERT INTO companies (id, domain, name, board_id, created_at) VALUES (?, ?, ?, ?, ?)', id, domain, o.name.slice(0, 80), o.boardId ?? null, nowIso());
  return getCompany(db, id)!;
}

/** Starts (or returns the existing) claim and the proof the employer must publish. */
export function startClaim(db: Db, userId: string, companyId: string): { claim: ClaimRow; company: CompanyRow; proof: string; txtHost: string; wellKnownUrl: string } {
  const company = getCompany(db, companyId);
  if (!company) throw new ClaimError(404, 'unknown company');
  if (company.claimed_by && company.claimed_by !== userId) throw new ClaimError(409, 'this company is already claimed by another account');
  let claim = db.get<ClaimRow>('SELECT * FROM claims WHERE company_id = ? AND user_id = ?', companyId, userId);
  if (!claim) {
    db.run('INSERT INTO claims (id, company_id, user_id, secret, status, created_at) VALUES (?, ?, ?, ?, ?, ?)', uid('cl_'), companyId, userId, randomBytes(16).toString('hex'), 'pending', nowIso());
    claim = db.get<ClaimRow>('SELECT * FROM claims WHERE company_id = ? AND user_id = ?', companyId, userId)!;
  }
  return { claim, company, proof: claimProof(claim.secret), txtHost: company.domain, wellKnownUrl: `https://${company.domain}${WELL_KNOWN_PATH}` };
}

type DnsResult = 'yes' | 'no' | 'timeout';

async function dnsHasProof(domain: string, proof: string, resolve: (d: string) => Promise<string[][]>, ms: number): Promise<DnsResult> {
  const look = Promise.resolve().then(() => resolve(domain)).then((recs): DnsResult => (recs.some((parts) => parts.join('').trim() === proof) ? 'yes' : 'no'), (): DnsResult => 'no');
  return withTimeout(look, ms, 'timeout');
}

async function fileHasProof(domain: string, proof: string, deps: DetectDeps): Promise<boolean> {
  const r = await fetchGuarded(deps, `https://${domain}${WELL_KNOWN_PATH}`, 'text/plain');
  return r?.status === 200 && r.body.split(/\r?\n/).some((l) => l.trim() === proof);
}

export interface VerifyResult { verified: boolean; method: 'dns' | 'file' | null; company: CompanyRow; reason?: 'dns_timeout' | 'timeout'; note?: string }

/** Checks DNS TXT first, then the well-known file, each time-capped. On success the company is marked claimed and its ATS roles carry the claim. */
export async function verifyClaim(db: Db, userId: string, companyId: string, deps: ClaimDeps): Promise<VerifyResult> {
  const { claim, company } = startClaim(db, userId, companyId);
  if (claim.status === 'verified' && company.claimed_by === userId) return { verified: true, method: (claim.method as 'dns' | 'file' | null) ?? null, company };
  const proof = claimProof(claim.secret);
  const miss = (extra: Partial<VerifyResult> = {}): VerifyResult => ({ verified: false, method: null, company, ...extra });
  const check = async (): Promise<VerifyResult | 'dns' | 'file'> => {
    const dns = await dnsHasProof(company.domain, proof, deps.resolveTxt ?? dnsResolveTxt, deps.dnsTimeoutMs ?? DNS_TIMEOUT_MS);
    if (dns === 'yes') return 'dns';
    if (await fileHasProof(company.domain, proof, deps)) return 'file';
    return dns === 'timeout' ? miss({ reason: 'dns_timeout', note: TRY_AGAIN }) : miss();
  };
  const res = await withTimeout(check(), deps.totalTimeoutMs ?? VERIFY_TIMEOUT_MS, miss({ reason: 'timeout', note: TRY_AGAIN }));
  if (typeof res === 'object') return res;
  const method = res;
  // Proving control of a domain says nothing about whose name it carries: record whether it at least looks like the company (a hint for readers, never a gate).
  const token = company.board_id ? (db.get<{ token: string }>('SELECT token FROM boards WHERE id = ?', company.board_id)?.token ?? '') : '';
  const domainMatch = domainFitsCompany(company.domain, company.name, token);
  db.tx(() => {
    const taken = db.get<{ claimed_by: string | null }>('SELECT claimed_by FROM companies WHERE id = ?', companyId)?.claimed_by;
    if (taken && taken !== userId) throw new ClaimError(409, 'this company is already claimed by another account');
    db.run("UPDATE claims SET status = 'verified', method = ?, verified_at = ? WHERE id = ?", method, nowIso(), claim.id);
    db.run('UPDATE companies SET claimed_by = ?, claimed_at = ?, domain_match = ? WHERE id = ?', userId, nowIso(), domainMatch ? 1 : 0, companyId);
    if (company.board_id) markClaimed(db, company.board_id, userId, domainMatch);
  });
  return { verified: true, method, company: getCompany(db, companyId)! };
}

export interface CompanyView {
  /** the company row id, as POST /api/companies/:id/claim takes it; null for a group that only exists as a name on the employer's roles */
  id: string | null;
  name: string; domain: string; claimed: boolean;
  /** claimed and the domain looks like the company name; false for a lookalike. A hint, not proof. */
  domainMatch: boolean;
  boards: Array<{ id: string; provider: string; token: string; status: string; jobCount: number }>;
  /** the employer's own Dumpty roles at this company */
  roleCount: number; roles: Array<{ id: string; title: string }>;
  /** open jobs read from the company's boards */
  jobCount: number;
}

/** Everything one employer has: companies they claimed, started a claim on or adopted a board for, plus a group for every company name on their roles. */
export function companiesFor(db: Db, userId: string): CompanyView[] {
  const adopted = JSON.parse(db.kvGet(`adopted:${userId}`) ?? '[]') as string[];
  const rows = db.all<CompanyRow>(
    `SELECT DISTINCT c.* FROM companies c WHERE c.claimed_by = ? OR c.id IN (SELECT company_id FROM claims WHERE user_id = ?)${adopted.length ? ` OR c.board_id IN (${adopted.map(() => '?').join(',')})` : ''} ORDER BY c.created_at`,
    userId, userId, ...adopted);
  const roles = db.all<{ id: string; title: string; company: string }>('SELECT id, title, company FROM roles WHERE owner_id = ? ORDER BY created_at DESC', userId);
  const out = new Map<string, CompanyView>();
  const add = (id: string | null, name: string, domain: string, claimed: boolean, boardIds: string[], domainMatch = false): void => {
    const key = name.trim().toLowerCase();
    const boards = boardIds.flatMap((id) => db.get<BoardRow>('SELECT * FROM boards WHERE id = ?', id) ?? []);
    const view = out.get(key) ?? { id, name, domain, claimed, domainMatch, boards: [], roleCount: 0, roles: [], jobCount: 0 };
    view.boards.push(...boards.map((b) => ({ id: b.id, provider: b.provider, token: b.token, status: b.status, jobCount: b.job_count })));
    view.jobCount += boards.reduce((n, b) => n + b.job_count, 0);
    out.set(key, { ...view, id: view.id ?? id, domain: view.domain || domain, claimed: view.claimed || claimed, domainMatch: view.domainMatch || (claimed && domainMatch) });
  };
  for (const c of rows) add(c.id, c.name || c.domain, c.domain, c.claimed_by === userId, c.board_id ? [c.board_id] : [], !!c.domain_match);
  for (const r of roles) {
    if (!out.has(r.company.trim().toLowerCase())) add(null, r.company, '', false, []);
    const v = out.get(r.company.trim().toLowerCase())!;
    v.roles.push({ id: r.id, title: r.title });
    v.roleCount = v.roles.length;
  }
  return [...out.values()];
}
