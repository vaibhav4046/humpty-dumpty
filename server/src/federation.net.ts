import { Polite, parseRetryAfter, userAgent } from './ingest/http.ts';
import type { HttpFn, HttpResult } from './ingest/http.ts';
import { guardedFetch } from './netguard.ts';
import { isPublicHttpUrl } from './services.ts';

// The only code that talks to other instances. https only, no redirects, no credentials in the URL, public addresses only (the same guard
// webhooks use), a time cap and a size cap on every call, and one request at a time per host with a gap (Polite) for pulls.

export const FEED_MAX_BYTES = 1_000_000;
export const MSG_MAX_BYTES = 64_000;
export const TIMEOUT_MS = 10_000;

export interface FedNet {
  get(url: string): Promise<HttpResult>;
  post(url: string, json: unknown): Promise<HttpResult>;
}

export interface NetOpts {
  fetchImpl?: typeof fetch;
  guard?: (url: string) => Promise<boolean>;
  /** tests only: allow http://localhost and skip the address guard for it. Production never sets this. */
  allowLocalhost?: boolean;
  /** minimum gap between two pulls from one host (default 1 s plus jitter); tests pass 0 */
  gapMs?: number;
}

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Throws unless the URL may be fetched. Returns the parsed URL. */
export async function checkUrl(raw: string, o: Pick<NetOpts, 'guard' | 'allowLocalhost'>): Promise<URL> {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error('not a valid URL'); }
  if (u.username || u.password) throw new Error('credentials in the URL are not allowed');
  const local = LOCAL.has(u.hostname);
  if (u.protocol === 'http:' && local && o.allowLocalhost) return u;
  if (u.protocol !== 'https:') throw new Error('federation peers must use https');
  if (local && o.allowLocalhost) return u;
  if (!(await (o.guard ?? isPublicHttpUrl)(u.toString()))) throw new Error('that address is not a public host');
  return u;
}

/** Normalises a peer address to its origin (`https://host[:port]`). */
export async function peerOrigin(raw: string, o: Pick<NetOpts, 'guard' | 'allowLocalhost'>): Promise<string> {
  return (await checkUrl(raw.trim(), o)).origin;
}

async function readCapped(res: Response, max: number): Promise<string> {
  const reader = res.body?.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) { await reader.cancel(); throw new Error('response too large'); }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function makeNet(o: NetOpts = {}): FedNet {
  const f = o.fetchImpl ?? (o.allowLocalhost ? fetch : guardedFetch); // peers are chosen by an admin but their DNS is not under our control
  const request = async (url: string, method: 'GET' | 'POST', json: unknown, timeoutMs: number, maxBytes: number): Promise<HttpResult> => {
    await checkUrl(url, o);
    const res = await f(url, {
      method, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'application/json', 'user-agent': userAgent(), ...(method === 'POST' ? { 'content-type': 'application/json' } : {}) },
      ...(method === 'POST' ? { body: JSON.stringify(json) } : {}),
    });
    return { status: res.status, body: await readCapped(res, maxBytes), retryAfterMs: parseRetryAfter(res.headers.get('retry-after')), location: res.headers.get('location') };
  };
  const http: HttpFn = (url, opts) => request(url, 'GET', undefined, opts?.timeoutMs ?? TIMEOUT_MS, opts?.maxBytes ?? FEED_MAX_BYTES);
  const polite = new Polite(http, o.gapMs === undefined ? {} : { gapMs: o.gapMs, jitterMs: 0, sleep: async () => undefined });
  return {
    get: (url) => polite.get(url, { timeoutMs: TIMEOUT_MS, maxBytes: FEED_MAX_BYTES, retries: 1 }),
    post: (url, json) => request(url, 'POST', json, TIMEOUT_MS, MSG_MAX_BYTES),
  };
}

