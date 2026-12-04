// "Is this posting still open?" Reads only public pages and public ATS endpoints, never logs in, never sends cookies, and says
// how sure it is. Order of evidence: the ATS's own endpoint (strong) -> the board feed (strong) -> HTTP status, redirect and page
// wording (weak). Anything unclear is "unknown", never "closed". Results are cached in kv (no migration).
import { createHash } from 'node:crypto';
import type { Job } from '../../shared/types.ts';
import type { Db } from './db.ts';
import { detectAts } from './ingest/ats.ts';
import { robotsAllows } from './ingest/detect.ts';
import type { HttpFn } from './ingest/http.ts';
import { livenessUrl } from './ingest/liveness.ts';

export type PostingState = 'open' | 'closed' | 'unknown';
export interface PostingCheck {
  state: PostingState;
  /** strong = the employer's own system answered; weak = inferred from a page; none = nothing could be read */
  confidence: 'strong' | 'weak' | 'none';
  method: 'ats-api' | 'ats-board' | 'http' | 'none';
  evidence: string[];
  url: string | null;
  jobId: string | null;
  checkedAt: string;
  cached: boolean;
}
export interface PostingDeps {
  http: HttpFn;
  /** blocks private and loopback targets before any request (SSRF); also applied to every redirect hop */
  guard: (url: string) => Promise<boolean>;
  now?: () => number;
}
export type PostingTarget = { job: Job } | { url: string };

export const POSTING_TTL_MS = 6 * 3_600_000;
export const POSTING_UNKNOWN_TTL_MS = 15 * 60_000;
const TIMEOUT_MS = 6000;
const PAGE_BYTES = 1_000_000;
const MAX_HOPS = 3;
const LOGIN_PATH = /(?:^|[/.-])(?:log-?in|sign-?in|sso|auth|accounts?|session|register)(?:[/.?-]|$)/i;
const CLOSED_RE = /(?:no longer (?:available|accepting|open|active|taking)|(?:position|role|job|vacancy|posting|opening) (?:has been |is |was )?(?:filled|closed|removed|expired)|(?:this|that) (?:job|position|role|posting|vacancy|opening) (?:is no longer|has expired|has closed|has been closed)|not (?:currently )?accepting applications|applications? (?:is|are|has|have) closed|job (?:not found|does not exist))/i;
const OPEN_RE = /(?:apply (?:now|for this (?:job|role|position))|submit (?:your )?application|apply to this (?:job|role|position))/i;

const finish = (o: Omit<PostingCheck, 'checkedAt' | 'cached'>, now: number): PostingCheck => ({ ...o, checkedAt: new Date(now).toISOString(), cached: false });
const publicUrl = (s: string): string | null => { try { const u = new URL(s); return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null; } catch { return null; } };

interface Hop { status: number; body: string; finalUrl: string; redirects: string[] }

/** GET with redirects followed by hand so every hop passes the SSRF guard. null = refused by the guard or the request failed. */
async function hop(deps: PostingDeps, url: string, accept: string): Promise<Hop | 'blocked' | null> {
  let cur = url;
  const redirects: string[] = [];
  for (let i = 0; i <= MAX_HOPS; i++) {
    if (!(await deps.guard(cur))) return 'blocked';
    let res;
    try { res = await deps.http(cur, { accept, redirect: 'manual', timeoutMs: TIMEOUT_MS, maxBytes: PAGE_BYTES }); } catch { return null; }
    if (res.status >= 300 && res.status < 400 && res.location) {
      try { cur = new URL(res.location, cur).toString(); } catch { return null; }
      redirects.push(cur);
      continue;
    }
    return { status: res.status, body: res.body, finalUrl: cur, redirects };
  }
  return null;
}

interface Probe { provider: string; token: string; id: string; pageUrl: string | null }

/** The posting id inside a pasted ATS URL ("/acme/jobs/123", "?gh_jid=123", "/acme/<uuid>"). */
export function postingIdFromUrl(url: string, provider: string): string {
  let u: URL;
  try { u = new URL(url); } catch { return ''; }
  const seg = u.pathname.split('/').filter(Boolean);
  if (provider === 'greenhouse') return u.searchParams.get('gh_jid') ?? (seg[1] === 'jobs' ? seg[2] ?? '' : '');
  if (provider === 'recruitee') return seg[0] === 'o' ? seg[1] ?? '' : '';
  return seg[1] ?? '';
}

function probeFor(t: PostingTarget): Probe | null {
  if ('job' in t) {
    const [provider = '', token = ''] = t.job.source.split(':');
    const id = (t.job.extId ?? '').split(':').pop() ?? '';
    return { provider, token, id, pageUrl: publicUrl(t.job.sourceUrl ?? t.job.url) };
  }
  const ats = detectAts(t.url);
  return { provider: ats?.provider ?? '', token: ats?.token ?? '', id: ats ? postingIdFromUrl(t.url, ats.provider) : '', pageUrl: publicUrl(t.url) };
}

async function viaAtsApi(deps: PostingDeps, p: Probe, now: number): Promise<PostingCheck | null> {
  if (!p.token || !p.id) return null;
  const jobId = null;
  if (p.provider === 'ashby') {
    const url = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(p.token)}`;
    const r = await hop(deps, url, 'application/json');
    if (r === 'blocked' || !r || r.status !== 200) return null;
    let jobs: Array<{ id?: unknown; isListed?: unknown }>;
    try { jobs = (JSON.parse(r.body) as { jobs: typeof jobs }).jobs; if (!Array.isArray(jobs)) return null; } catch { return null; }
    const hit = jobs.find((j) => String(j.id) === p.id && j.isListed !== false);
    return finish({ state: hit ? 'open' : 'closed', confidence: 'strong', method: 'ats-board', url, jobId, evidence: [hit ? `Ashby's public board for "${p.token}" lists this posting` : `Ashby's public board for "${p.token}" lists ${jobs.length} open roles and this one is not among them`] }, now);
  }
  const url = livenessUrl({ source: `${p.provider}:${p.token}`, extId: `${p.provider}:${p.token}:${p.id}` });
  if (!url) return null;
  const r = await hop(deps, url, 'application/json');
  if (r === 'blocked' || !r) return null;
  const name = `${p.provider} API`;
  if (r.status === 200) return finish({ state: 'open', confidence: 'strong', method: 'ats-api', url, jobId, evidence: [`The ${name} still serves this posting (HTTP 200)`] }, now);
  if (r.status === 404 || r.status === 410) return finish({ state: 'closed', confidence: 'strong', method: 'ats-api', url, jobId, evidence: [`The ${name} answered HTTP ${r.status}: it no longer has this posting`] }, now);
  return finish({ state: 'unknown', confidence: 'none', method: 'ats-api', url, jobId, evidence: [`The ${name} answered HTTP ${r.status}, which says nothing about whether the role is open`] }, now);
}

const visibleText = (html: string): string => html.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/\s+/g, ' ');

function jsonLdExpired(html: string, now: number): { found: boolean; expired: boolean } {
  let found = false;
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const walk = (n: unknown): { found: boolean; expired: boolean } | null => {
        if (Array.isArray(n)) { for (const x of n) { const r = walk(x); if (r) return r; } return null; }
        if (n && typeof n === 'object') {
          const o = n as Record<string, unknown>;
          if (o['@type'] === 'JobPosting') { const t = Date.parse(String(o.validThrough ?? '')); return { found: true, expired: Number.isFinite(t) && t < now }; }
          if (o['@graph']) return walk(o['@graph']);
        }
        return null;
      };
      const r = walk(JSON.parse(m[1]));
      if (r) { if (r.expired) return r; found = true; }
    } catch { /* malformed JSON-LD is ignored */ }
  }
  return { found, expired: false };
}

async function viaPage(deps: PostingDeps, pageUrl: string, now: number): Promise<PostingCheck> {
  const base = { method: 'http' as const, url: pageUrl, jobId: null };
  const none = (evidence: string): PostingCheck => finish({ ...base, state: 'unknown', confidence: 'none', evidence: [evidence] }, now);
  const u = new URL(pageUrl);
  // be polite: the site's robots.txt decides whether a page may be read at all
  const robots = await hop(deps, `${u.origin}/robots.txt`, 'text/plain');
  if (robots === 'blocked') return none('That address is not a public web address, so it was not contacted');
  if (robots && robots.status === 200 && !robotsAllows(robots.body, u.pathname)) return none('The site\'s robots.txt does not allow reading this page, so it was not read');
  const r = await hop(deps, pageUrl, 'text/html');
  if (r === 'blocked') return none('That address is not a public web address, so it was not contacted');
  if (!r) return none('The page did not answer in time (or redirected too often)');
  const ev: string[] = [];
  const finalU = new URL(r.finalUrl);
  const moved = r.redirects.length > 0 && (finalU.pathname !== u.pathname || finalU.search !== u.search);
  if (moved && (LOGIN_PATH.test(finalU.pathname) || LOGIN_PATH.test(finalU.hostname))) return none(`The page sends you to a sign-in page (${finalU.host}${finalU.pathname}); nothing behind a login is read`);
  if (r.status === 401 || r.status === 403 || r.status === 451) return none(`The page answered HTTP ${r.status} (needs a login or refuses automated reads); nothing behind a login is read`);
  if (r.status === 404 || r.status === 410) return finish({ ...base, state: 'closed', confidence: 'weak', evidence: [`The posting page answered HTTP ${r.status}${moved ? ` after redirecting to ${finalU.host}${finalU.pathname}` : ''}`] }, now);
  if (r.status !== 200) return none(`The page answered HTTP ${r.status}, which says nothing about whether the role is open`);
  if (moved) {
    const away = finalU.host === u.host && (u.pathname.startsWith(finalU.pathname.replace(/\/$/, '') + '/') || finalU.pathname === '/' || /[?&]error=true/.test(finalU.search));
    if (away) return finish({ ...base, state: 'closed', confidence: 'weak', evidence: [`The posting redirects to the listing page ${finalU.pathname}${finalU.search ? ' (with an error flag)' : ''}, which is how many career sites treat a filled role`] }, now);
    ev.push(`Redirected to ${finalU.host}${finalU.pathname}`);
  }
  const ld = jsonLdExpired(r.body, now);
  if (ld.expired) return finish({ ...base, state: 'closed', confidence: 'weak', evidence: [...ev, 'The page\'s structured data says the posting\'s validThrough date has passed'] }, now);
  const text = visibleText(r.body);
  const phrase = CLOSED_RE.exec(text);
  if (phrase) return finish({ ...base, state: 'closed', confidence: 'weak', evidence: [...ev, `The page says "${phrase[0].slice(0, 60)}"`] }, now);
  if (ld.found || OPEN_RE.test(text)) return finish({ ...base, state: 'open', confidence: 'weak', evidence: [...ev, ld.found ? 'The page loads and its structured data describes a current job posting' : 'The page loads and still offers an apply button or form'] }, now);
  return finish({ ...base, state: 'unknown', confidence: 'none', evidence: [...ev, 'The page loads, but nothing on it says whether the role is still open'] }, now);
}

const cacheKey = (t: PostingTarget): string => `posting:${createHash('sha1').update('job' in t ? `job:${t.job.id}` : `url:${t.url}`).digest('hex')}`;

/**
 * Is this posting still open? A known job (by row) or a public URL. Only public http(s) addresses are ever contacted: the guard
 * is applied before every request and every redirect. Cached 6 hours (15 minutes when the answer was unknown).
 */
export async function checkPosting(db: Db, target: PostingTarget, deps: PostingDeps): Promise<PostingCheck> {
  const now = (deps.now ?? Date.now)();
  const key = cacheKey(target);
  const hit = JSON.parse(db.kvGet(key) ?? 'null') as (Omit<PostingCheck, 'cached' | 'checkedAt'> & { at: number }) | null;
  if (hit && now - hit.at < (hit.state === 'unknown' ? POSTING_UNKNOWN_TTL_MS : POSTING_TTL_MS)) {
    const { at, ...rest } = hit;
    return { ...rest, checkedAt: new Date(at).toISOString(), cached: true };
  }
  const jobId = 'job' in target ? target.job.id : null;
  let result: PostingCheck;
  if ('job' in target && (target.job.source === 'seed' || target.job.isDemo)) {
    result = finish({ state: 'unknown', confidence: 'none', method: 'none', url: null, jobId, evidence: ['A fictional sample role: there is no real posting to check'] }, now);
  } else {
    const probe = probeFor(target);
    result = (probe && (await viaAtsApi(deps, probe, now))) ?? (probe?.pageUrl
      ? await viaPage(deps, probe.pageUrl, now)
      : finish({ state: 'unknown', confidence: 'none', method: 'none', url: null, jobId, evidence: ['There is no public address to check for this role'] }, now));
  }
  result = { ...result, jobId };
  db.kvSet(key, JSON.stringify({ ...result, at: now, cached: undefined, checkedAt: undefined }));
  return result;
}
