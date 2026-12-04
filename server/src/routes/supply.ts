import { Hono } from 'hono';
import { z } from 'zod';
import { fileReview, isApproved, reasonFor } from '../claims.review.ts';
import { ClaimError, domainFitsCompany, ensureCompany, rememberAdoption, startClaim, verifyClaim } from '../claims.ts';
import type { ClaimDeps } from '../claims.ts';
import { clientIp, rateLimit, requireUser } from '../auth.ts';
import type { AuthEnv } from '../auth.ts';
import type { Db } from '../db.ts';
import { boardSource, checkLiveness, detectFromInput, previewBoard, registerBoard, scanBoard } from '../ingest/index.ts';
import type { BoardRow } from '../ingest/boards.ts';
import { guardedHttp, sharedPolite } from '../ingest/http.ts';
import type { HttpFn, Polite } from '../ingest/http.ts';
import * as repo from '../repo.ts';
import { isPublicHttpUrl } from '../services.ts';
import { burnInvite, readInvite } from './invites.ts';
import { HttpError, body } from './util.ts';

/** Everything that touches the network, swappable so tests run on saved fixtures. */
export interface SupplyDeps {
  polite: Polite;
  http: HttpFn;
  guard: (url: string) => Promise<boolean>;
  resolveTxt?: ClaimDeps['resolveTxt'];
  /** overrides for the claim verification time caps (tests) */
  dnsTimeoutMs?: number;
  totalTimeoutMs?: number;
}
export const supplyDeps: SupplyDeps = { polite: sharedPolite, http: guardedHttp, guard: isPublicHttpUrl };

const detectBody = z.object({ url: z.string().min(3).max(300) });
const adoptBody = z.object({ provider: z.string().max(30), token: z.string().max(60), domain: z.string().min(3).max(120), invite: z.string().max(200).optional() });

async function claimGuard<T>(fn: () => Promise<T> | T): Promise<T> {
  try { return await fn(); } catch (e) {
    if (e instanceof ClaimError) throw new HttpError(e.status, e.message);
    throw e;
  }
}

/** Job supply: the guest-safe public job list, per-job liveness, ATS detection, board adoption and company claims. Mounted under /api. */
export function supplyRoutes(db: Db): Hono<AuthEnv> {
  const r = new Hono<AuthEnv>();

  // Guest-safe: employer-sourced roles only, no personal data, 20 per page, always links back to the original posting.
  r.get('/public/jobs', (c) => {
    if (!rateLimit(`pubjobs:${clientIp(c)}`, 120, 60_000)) throw new HttpError(429, 'slow down a little');
    return c.json(repo.publicJobs(db, Number(c.req.query('page') ?? 1), c.req.query('q') ?? ''));
  });

  r.get('/public/jobs/:id', (c) => {
    if (!rateLimit(`pubjobs:${clientIp(c)}`, 120, 60_000)) throw new HttpError(429, 'slow down a little');
    const job = repo.publicJob(db, c.req.param('id'));
    if (!job) throw new HttpError(404, 'that role is not open any more');
    return c.json({ job });
  });

  // Same guest-safe set as /public/jobs, grouped by employer: name, open role count, and whether the company claimed them.
  r.get('/public/companies', (c) => {
    if (!rateLimit(`pubjobs:${clientIp(c)}`, 120, 60_000)) throw new HttpError(429, 'slow down a little');
    return c.json(repo.publicCompanies(db, c.req.query('q') ?? ''));
  });

  r.get('/jobs/:id/liveness', requireUser(db), async (c) => {
    if (!rateLimit(`live:${c.get('user').id}`, 60, 60_000)) throw new HttpError(429, 'too many checks, wait a minute');
    const job = repo.getJob(db, c.req.param('id'));
    if (!job) throw new HttpError(404, 'unknown job');
    return c.json(await checkLiveness(db, job, supplyDeps.http));
  });

  r.post('/boards/detect', requireUser(db), async (c) => {
    const user = c.get('user');
    if (!rateLimit(`detect:${user.id}`, 20, 3600_000)) throw new HttpError(429, 'detection is limited to 20 a hour');
    const { url } = await body(c, detectBody);
    const det = await detectFromInput(url, { http: supplyDeps.http, guard: supplyDeps.guard });
    if (!det.ats) return c.json({ found: false, note: det.note ?? 'no known applicant-tracking system found' });
    const { provider, token, supported } = det.ats;
    if (!supported) return c.json({ found: true, provider, token, supported: false, note: `${provider} is recognised but its jobs cannot be read through a public API yet` });
    const preview = await previewBoard(supplyDeps.polite, provider, token);
    if (!preview) return c.json({ found: true, provider, token, supported: true, live: false, note: 'that board did not answer, check the link' });
    return c.json({
      found: true, provider, token, supported: true, live: true, via: det.via, domain: det.domain,
      company: preview.company, openRoles: preview.openRoles, truncated: preview.truncated, titles: preview.titles, roles: preview.roles,
      message: `We found ${preview.truncated ? 'at least ' : ''}${preview.openRoles} open role${preview.openRoles === 1 ? '' : 's'}`,
    });
  });

  // An employer adopts the board: it is registered, scanned now, and tied to a company row they can then claim.
  r.post('/boards/adopt', requireUser(db, 'company'), async (c) => {
    const user = c.get('user');
    if (!rateLimit(`adopt:${user.id}`, 10, 3600_000)) throw new HttpError(429, 'too many boards adopted, try later');
    const b = await body(c, adoptBody);
    if (!boardSource(`${b.provider}:${b.token}`)) throw new HttpError(400, 'that provider or board token is not supported');
    const preview = await previewBoard(supplyDeps.polite, b.provider, b.token);
    if (!preview) throw new HttpError(400, 'that board did not answer, so it was not added');
    if (!domainFitsCompany(b.domain, preview.company, b.token) && !isApproved(db, user.id, b.provider, b.token, b.domain)) {
      // not just an error: the refused pair goes to the admin's review queue (claims.review.ts); once approved, adopting it again passes this check
      const review = fileReview(db, { userId: user.id, provider: b.provider, token: b.token, domain: b.domain, company: preview.company, reason: reasonFor(b.domain, preview.company) });
      const next = review.status === 'rejected' ? 'The server admin looked at it and did not approve it.' : 'It was sent to the server admin for review; you will get an email when it is decided.';
      return c.json({ error: `${b.domain} does not look like ${preview.company}'s own domain, so these roles cannot be tied to it. Use the company's main domain. ${next}`, reviewId: review.id, reviewStatus: review.status }, 400);
    }
    const company = await claimGuard(() => ensureCompany(db, { domain: b.domain, name: preview.company, boardId: `${b.provider}:${b.token}` }));
    registerBoard(db, { provider: b.provider, token: b.token, company: preview.company, domain: company.domain }, 'owner');
    rememberAdoption(db, user.id, `${b.provider}:${b.token}`);
    const row = db.get<BoardRow>('SELECT * FROM boards WHERE id = ?', `${b.provider}:${b.token}`)!;
    const scan = await scanBoard(db, row, supplyDeps.polite);
    if (b.invite && readInvite(db, b.invite)?.boardIds.includes(row.id)) burnInvite(db, b.invite); // the invite did its job
    return c.json({ company, board: { id: row.id, provider: b.provider, token: b.token }, scan });
  });

  r.post('/companies/:id/claim', requireUser(db, 'company'), async (c) => {
    const s = await claimGuard(() => startClaim(db, c.get('user').id, c.req.param('id')));
    return c.json({
      company: s.company, status: s.claim.status, proof: s.proof,
      howTo: [`Add a DNS TXT record on ${s.txtHost} with the value: ${s.proof}`, `or serve a plain-text file at ${s.wellKnownUrl} containing that line`],
    });
  });

  r.post('/companies/:id/claim/verify', requireUser(db, 'company'), async (c) => {
    const user = c.get('user');
    if (!rateLimit(`verify:${user.id}`, 30, 3600_000)) throw new HttpError(429, 'too many verification attempts, try later');
    const res = await claimGuard(() => verifyClaim(db, user.id, c.req.param('id'), { http: supplyDeps.http, guard: supplyDeps.guard, resolveTxt: supplyDeps.resolveTxt, dnsTimeoutMs: supplyDeps.dnsTimeoutMs, totalTimeoutMs: supplyDeps.totalTimeoutMs }));
    return c.json(res);
  });

  return r;
}
