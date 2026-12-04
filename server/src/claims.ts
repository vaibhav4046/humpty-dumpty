import { randomBytes } from 'node:crypto';
import { resolveTxt as dnsResolveTxt } from 'node:dns/promises';
import type { Db } from './db.ts';
import { nowIso } from './db.ts';
import { cleanDomain } from './ingest/boards.ts';
import { fetchGuarded } from './ingest/detect.ts';
import type { DetectDeps } from './ingest/detect.ts';
import { markClaimed } from './repo.ts';
import { uid } from './text.ts';

// Companies and claims: an employer proves it controls a company's domain, and only then do that company's ATS roles carry its name.

export interface CompanyRow { id: string; domain: string; name: string; board_id: string | null; claimed_by: string | null; claimed_at: string | null; created_at: string }
export interface ClaimRow { id: string; company_id: string; user_id: string; secret: string; status: 'pending' | 'verified'; method: string | null; created_at: string; verified_at: string | null }

export class ClaimError extends Error {
  readonly status: 400 | 404 | 409;
  constructor(status: 400 | 404 | 409, message: string) { super(message); this.status = status; }
}

export interface ClaimDeps extends DetectDeps {
  resolveTxt?: (domain: string) => Promise<string[][]>;
}

/** The exact line the employer publishes. */
export const claimProof = (secret: string): string => `humpty-verify=${secret}`;
export const WELL_KNOWN_PATH = '/.well-known/humpty-verify.txt';

export const getCompany = (db: Db, id: string): CompanyRow | undefined => db.get<CompanyRow>('SELECT * FROM companies WHERE id = ?', id);
export const companyByDomain = (db: Db, domain: string): CompanyRow | undefined => db.get<CompanyRow>('SELECT * FROM companies WHERE domain = ?', domain.toLowerCase());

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

async function dnsHasProof(domain: string, proof: string, resolve: (d: string) => Promise<string[][]>): Promise<boolean> {
  try { return (await resolve(domain)).some((parts) => parts.join('').trim() === proof); } catch { return false; }
}

async function fileHasProof(domain: string, proof: string, deps: DetectDeps): Promise<boolean> {
  const r = await fetchGuarded(deps, `https://${domain}${WELL_KNOWN_PATH}`, 'text/plain');
  return r?.status === 200 && r.body.split(/\r?\n/).some((l) => l.trim() === proof);
}

/** Checks DNS TXT first, then the well-known file. On success the company is marked claimed and its ATS roles carry the claim. */
export async function verifyClaim(db: Db, userId: string, companyId: string, deps: ClaimDeps): Promise<{ verified: boolean; method: 'dns' | 'file' | null; company: CompanyRow }> {
  const { claim, company } = startClaim(db, userId, companyId);
  if (claim.status === 'verified' && company.claimed_by === userId) return { verified: true, method: (claim.method as 'dns' | 'file' | null) ?? null, company };
  const proof = claimProof(claim.secret);
  const method = (await dnsHasProof(company.domain, proof, deps.resolveTxt ?? dnsResolveTxt)) ? 'dns' : (await fileHasProof(company.domain, proof, deps)) ? 'file' : null;
  if (!method) return { verified: false, method: null, company };
  db.tx(() => {
    const taken = db.get<{ claimed_by: string | null }>('SELECT claimed_by FROM companies WHERE id = ?', companyId)?.claimed_by;
    if (taken && taken !== userId) throw new ClaimError(409, 'this company is already claimed by another account');
    db.run("UPDATE claims SET status = 'verified', method = ?, verified_at = ? WHERE id = ?", method, nowIso(), claim.id);
    db.run('UPDATE companies SET claimed_by = ?, claimed_at = ? WHERE id = ?', userId, nowIso(), companyId);
    if (company.board_id) markClaimed(db, company.board_id, userId);
  });
  return { verified: true, method, company: getCompany(db, companyId)! };
}
