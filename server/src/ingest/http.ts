import { config } from '../config.ts';
import { guardedFetch } from '../netguard.ts';

export interface HttpResult { status: number; body: string; retryAfterMs: number | null; location: string | null }
export interface HttpOpts {
  accept?: string; method?: 'GET' | 'HEAD'; timeoutMs?: number; redirect?: 'follow' | 'manual';
  /** Polite only: retries on 429/5xx for this call (default 3). Rate-capped feeds use 0 so a retry cannot break their cadence. */
  retries?: number;
  /** Read at most this many bytes and return what was read (for untrusted pages). Without it a body over 40 MB is an error. */
  maxBytes?: number;
}
/** Injectable so every test runs on saved fixtures and never on the network. */
export type HttpFn = (url: string, o?: HttpOpts) => Promise<HttpResult>;

const MAX_BODY_BYTES = 40 * 1024 * 1024;
const MAX_RETRY_AFTER_MS = 120_000;

/** Descriptive agent with a contact URL, so a provider that sees traffic can reach the operator. */
export const userAgent = (): string => `humpty-dumpty-oss/0.1 (+${config.contactUrl}; open-source job matching)`;

export function parseRetryAfter(h: string | null, now = Date.now()): number | null {
  if (!h) return null;
  const secs = Number(h);
  const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(h) - now;
  return Number.isFinite(ms) ? Math.min(MAX_RETRY_AFTER_MS, Math.max(0, ms)) : null;
}

async function readBody(res: Response, softCap?: number): Promise<string> {
  const limit = softCap ?? MAX_BODY_BYTES;
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = res.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      if (softCap === undefined) throw new Error('response too large');
      break;
    }
  }
  const all = new Uint8Array(Math.min(total, limit));
  let at = 0;
  for (const c of chunks) { const part = c.subarray(0, Math.max(0, all.length - at)); all.set(part, at); at += part.byteLength; }
  return new TextDecoder().decode(all);
}

type Send = (url: string, init: RequestInit) => Promise<Response>;
const httpVia = (send: Send): HttpFn => async (url, o = {}) => {
  const res = await send(url, {
    method: o.method ?? 'GET', redirect: o.redirect ?? 'follow', signal: AbortSignal.timeout(o.timeoutMs ?? 60_000),
    headers: { accept: o.accept ?? 'application/json', 'user-agent': userAgent() },
  });
  const body = o.method === 'HEAD' || res.status === 204 ? '' : await readBody(res, o.maxBytes);
  return { status: res.status, body, retryAfterMs: parseRetryAfter(res.headers.get('retry-after')), location: res.headers.get('location') };
};

/** For the providers' own, fixed API hosts. */
export const realHttp: HttpFn = httpVia((url, init) => fetch(url, init));
/** For any URL a person typed (a company domain, a job link): public addresses only, checked at connect time, so DNS rebinding cannot reach an internal host. */
export const guardedHttp: HttpFn = httpVia((url, init) => guardedFetch(url, init));

export interface PoliteOpts {
  gapMs?: number; jitterMs?: number; maxRetries?: number;
  sleep?: (ms: number) => Promise<void>; now?: () => number; random?: () => number;
}

/**
 * One request in flight per host, a gap (default 1 s + jitter) between requests to the same host, and back-off on
 * 429 / 5xx that honours Retry-After. Non-retryable statuses (404 ...) are returned, not thrown, so callers can book-keep them.
 */
export class Polite {
  private readonly tails = new Map<string, Promise<unknown>>();
  private readonly nextAt = new Map<string, number>();
  private readonly gap: number;
  private readonly jitter: number;
  private readonly maxRetries: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly random: () => number;

  private readonly http: HttpFn;

  constructor(http: HttpFn = realHttp, o: PoliteOpts = {}) {
    this.http = http;
    this.gap = o.gapMs ?? 1000;
    this.jitter = o.jitterMs ?? 400;
    this.maxRetries = o.maxRetries ?? 3;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = o.now ?? Date.now;
    this.random = o.random ?? Math.random;
  }

  get(url: string, o?: HttpOpts): Promise<HttpResult> {
    const host = new URL(url).host;
    const run = (this.tails.get(host) ?? Promise.resolve()).then(() => this.run(host, url, o));
    this.tails.set(host, run.catch(() => undefined));
    return run;
  }

  private async run(host: string, url: string, o?: HttpOpts): Promise<HttpResult> {
    for (let attempt = 0; ; attempt++) {
      const wait = (this.nextAt.get(host) ?? 0) - this.now();
      if (wait > 0) await this.sleep(wait);
      let res: HttpResult;
      try {
        res = await this.http(url, o);
      } finally {
        this.nextAt.set(host, this.now() + this.gap + this.random() * this.jitter);
      }
      if ((res.status === 429 || res.status >= 500) && attempt < (o?.retries ?? this.maxRetries)) {
        this.nextAt.set(host, this.now() + (res.retryAfterMs ?? Math.min(60_000, 2000 * 2 ** attempt)));
        continue;
      }
      return res;
    }
  }
}

export const sharedPolite = new Polite();
