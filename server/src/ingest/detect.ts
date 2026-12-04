import { detectAts } from './ats.ts';
import type { DetectedAts } from './ats.ts';
import type { HttpFn } from './http.ts';

/** Parsed robots.txt rules for one user agent. Longest matching rule wins; Allow beats Disallow on a tie; no rule = allowed. */
export function robotsAllows(robots: string, path: string, agent = 'humpty-dumpty'): boolean {
  const groups: Array<{ agents: string[]; rules: Array<{ allow: boolean; prefix: string }> }> = [];
  let cur: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const i = line.indexOf(':');
    if (i < 0) continue;
    const key = line.slice(0, i).trim().toLowerCase();
    const val = line.slice(i + 1).trim();
    if (key === 'user-agent') {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (cur && (key === 'allow' || key === 'disallow')) cur.rules.push({ allow: key === 'allow', prefix: val });
  }
  const me = agent.toLowerCase();
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && me.includes(a)));
  const use = mine.length ? mine : groups.filter((g) => g.agents.includes('*'));
  let best: { allow: boolean; len: number } | null = null;
  for (const g of use) for (const r of g.rules) {
    if (!r.prefix) continue; // "Disallow:" with nothing allows everything
    if (!path.startsWith(r.prefix.replace(/\*.*$/, '').replace(/\$$/, ''))) continue;
    const len = r.prefix.length;
    if (!best || len > best.len || (len === best.len && r.allow)) best = { allow: r.allow, len };
  }
  return best ? best.allow : true;
}

/** Every URL-looking string in a page (href, src, iframe, inline script text), de-duplicated. */
export function urlsInPage(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/(?:https?:)?\/\/[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(?:\/[^\s"'<>\\)]*)?/gi)) out.add(m[0].startsWith('//') ? `https:${m[0]}` : m[0]);
  return [...out];
}

/** First supported ATS board referenced by a page, else the first recognised-but-unsupported one. */
export function atsInPage(html: string): DetectedAts | null {
  let fallback: DetectedAts | null = null;
  for (const u of urlsInPage(html)) {
    const d = detectAts(u);
    if (!d) continue;
    if (d.supported) return d;
    fallback ??= d;
  }
  return fallback;
}

export interface DetectDeps {
  http: HttpFn;
  /** blocks private and loopback targets before any request (SSRF) */
  guard: (url: string) => Promise<boolean>;
}
export interface Detection { ats: DetectedAts | null; domain: string | null; via: 'url' | 'careers-page' | 'none'; note?: string }

const PAGE_BYTES = 1_500_000;
const TIMEOUT_MS = 8000;
const MAX_HOPS = 3;
const CAREERS_PATHS = ['/careers', '/jobs', '/'];

/** GET with redirects followed by hand so every hop passes the SSRF guard. */
export async function fetchGuarded(deps: DetectDeps, url: string, accept: string): Promise<{ status: number; body: string } | null> {
  let cur = url;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    if (!(await deps.guard(cur))) return null;
    let res;
    try { res = await deps.http(cur, { accept, redirect: 'manual', timeoutMs: TIMEOUT_MS, maxBytes: PAGE_BYTES }); } catch { return null; }
    if (res.status >= 300 && res.status < 400 && res.location) {
      try { cur = new URL(res.location, cur).toString(); } catch { return null; }
      continue;
    }
    return { status: res.status, body: res.body };
  }
  return null;
}

const hostOf = (input: string): string | null => {
  try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input.trim()) ? input.trim() : `https://${input.trim()}`).hostname.toLowerCase() || null; } catch { return null; }
};

/**
 * A pasted ATS URL is recognised without any request. A bare company domain or careers URL is checked by reading its own
 * careers page once (at most three paths, robots.txt obeyed) and looking for a known ATS host in links, iframes and scripts.
 */
export async function detectFromInput(input: string, deps: DetectDeps): Promise<Detection> {
  const direct = detectAts(input);
  if (direct) return { ats: direct, domain: null, via: 'url' };
  const host = hostOf(input);
  if (!host || !host.includes('.')) return { ats: null, domain: null, via: 'none', note: 'not a recognisable URL or domain' };
  const origin = `https://${host}`;
  const robotsRes = await fetchGuarded(deps, `${origin}/robots.txt`, 'text/plain');
  const robots = robotsRes?.status === 200 ? robotsRes.body : '';
  const pathsTried: string[] = [];
  let providedPath = '';
  try { const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input.trim()) ? input.trim() : `https://${input.trim()}`); providedPath = u.pathname !== '/' ? u.pathname : ''; } catch { /* host only */ }
  for (const p of [...(providedPath ? [providedPath] : []), ...CAREERS_PATHS].slice(0, 3)) {
    if (!robotsAllows(robots, p)) continue;
    pathsTried.push(p);
    const page = await fetchGuarded(deps, `${origin}${p}`, 'text/html');
    if (page?.status !== 200) continue;
    const ats = atsInPage(page.body);
    if (ats) return { ats, domain: host.replace(/^www\./, ''), via: 'careers-page' };
  }
  return { ats: null, domain: host.replace(/^www\./, ''), via: 'none', note: pathsTried.length ? 'no known applicant-tracking system found on the careers page' : 'robots.txt does not allow reading the careers page' };
}
