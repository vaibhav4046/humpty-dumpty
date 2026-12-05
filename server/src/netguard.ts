import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import type { Transform } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

/** IPv4 ranges a server-side request must never reach: loopback, private, link-local (cloud metadata), CGNAT, reserved, multicast. [base, prefix bits] */
const V4_BLOCKED: Array<[number, number]> = [
  [0x00000000, 8], [0x0a000000, 8], [0x64400000, 10], [0x7f000000, 8], [0xa9fe0000, 16], [0xac100000, 12],
  [0xc0000000, 24], [0xc0000200, 24], [0xc0a80000, 16], [0xc6120000, 15], [0xc6336400, 24], [0xcb007100, 24],
  [0xe0000000, 4], [0xf0000000, 4],
  [0xa83f8110, 32], // 168.63.129.16, the Azure host endpoint
];

const v4ToInt = (ip: string): number | null => {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
};

const blockedV4 = (n: number): boolean => V4_BLOCKED.some(([base, bits]) => bits === 32 ? n === base : (n >>> (32 - bits)) === (base >>> (32 - bits)));

/** Expands any IPv6 text form (compressed, with an embedded dotted IPv4) into 8 hextets, or null when it is not an IPv6 address. */
function v6Hextets(ip: string): number[] | null {
  let s = ip.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    const n = v4ToInt(dotted[1]);
    if (n === null) return null;
    s = `${s.slice(0, -dotted[1].length)}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const all = [...head, ...Array<string>(fill).fill('0'), ...tail];
  const out = all.map((h) => (/^[0-9a-f]{1,4}$/.test(h) ? parseInt(h, 16) : NaN));
  return out.length === 8 && out.every((n) => !Number.isNaN(n)) ? out : null;
}

/**
 * true for anything that is not a plain public unicast address. An address this cannot parse counts as private, so a new or odd
 * notation fails closed. IPv4-mapped (::ffff:a.b.c.d and its hex form), NAT64 (64:ff9b::/96) and 6to4 (2002::/16) are judged by the
 * IPv4 address they carry.
 */
export function isPrivateIp(ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, '');
  if (isIP(bare) === 4) { const n = v4ToInt(bare); return n === null || blockedV4(n); }
  const h = v6Hextets(bare);
  if (!h) return true;
  const embedded = (a: number, b: number): number => ((a << 16) | b) >>> 0;
  if (h.slice(0, 5).every((x) => x === 0) && (h[5] === 0xffff || h[5] === 0)) return blockedV4(embedded(h[6], h[7])); // ::ffff:v4 and ::v4 (also ::, ::1)
  if (h[0] === 0x64 && h[1] === 0xff9b && h.slice(2, 6).every((x) => x === 0)) return blockedV4(embedded(h[6], h[7]));
  if (h[0] === 0x2002) return blockedV4(embedded(h[1], h[2]));
  if ((h[0] & 0xfe00) === 0xfc00 || (h[0] & 0xffc0) === 0xfe80 || (h[0] & 0xffc0) === 0xfec0 || (h[0] & 0xff00) === 0xff00) return true; // ULA, link-local, site-local, multicast
  return h.every((x) => x === 0) || (h.slice(0, 7).every((x) => x === 0) && h[7] === 1);
}

/**
 * Link-local and cloud metadata addresses (169.254.0.0/16, fe80::/10, Alibaba's 100.100.100.200, AWS's fd00:ec2::254, and the same
 * carried in ::ffff:v4). Blocked even when an operator allows private model servers (HD_ALLOW_PRIVATE_LLM): no model server lives there,
 * cloud credentials do.
 */
export function isLinkLocalOrMetadata(ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, '');
  const v4 = (n: number | null): boolean => n === null || (n >>> 16) === 0xa9fe || n === 0x646464c8; // 169.254/16, 100.100.100.200
  if (isIP(bare) === 4) return v4(v4ToInt(bare));
  const h = v6Hextets(bare);
  if (!h) return true;
  if (h.slice(0, 5).every((x) => x === 0) && h[5] === 0xffff) return v4(((h[6] << 16) | h[7]) >>> 0);
  if ((h[0] & 0xffc0) === 0xfe80) return true;
  return h[0] === 0xfd00 && h[1] === 0x0ec2 && h.slice(2, 7).every((x) => x === 0) && h[7] === 0x254;
}

// ---------------- DNS-rebinding-proof fetch ----------------
// A guard that resolves a name, checks the answer and then lets the HTTP client resolve it again can be fooled by a DNS server that
// answers "public" the first time and "127.0.0.1" the second. guardedFetch has no second resolution: the address that is checked is
// the address that is connected to, because the check lives in the `lookup` the socket itself calls.

export type Resolver = (host: string) => Promise<Array<{ address: string; family: number }>>;
export interface GuardOpts {
  /** DNS resolver; tests swap in one that changes its answer between calls */
  resolve?: Resolver;
  /** tests only: let a loopback fixture server through */
  isPrivate?: (ip: string) => boolean;
}
const systemResolver: Resolver = (host) => dnsLookup(host, { all: true });

type LookupCb = (err: Error | null, address: string | Array<{ address: string; family: number }>, family?: number) => void;
/** `lookup` option for net/http: every answer, not just the first, must be public, otherwise the connection is refused. */
export function guardedLookup(o: GuardOpts = {}): (host: string, options: { all?: boolean }, cb: LookupCb) => void {
  const resolve = o.resolve ?? systemResolver;
  const isPrivate = o.isPrivate ?? isPrivateIp;
  return (host, options, cb) => {
    resolve(host).then((addrs) => {
      if (!addrs.length || addrs.some((a) => isPrivate(a.address))) return cb(new Error(`blocked: ${host} does not resolve to a public address`), '');
      return options?.all ? cb(null, addrs) : cb(null, addrs[0].address, addrs[0].family);
    }, (e: unknown) => cb(e instanceof Error ? e : new Error(String(e)), ''));
  };
}

const MAX_HOPS = 5;
const DECODERS: Record<string, () => Transform> = { gzip: createGunzip, deflate: createInflate, br: createBrotliDecompress };

function once(u: URL, init: RequestInit, o: GuardOpts): Promise<Response> {
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && (o.isPrivate ?? isPrivateIp)(host)) return Promise.reject(new Error(`blocked: ${host} is not a public address`));
  const headers = Object.fromEntries(new Headers(init.headers).entries());
  const body = typeof init.body === 'string' ? init.body : undefined;
  return new Promise((resolve, reject) => {
    const send = u.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = send(u, { method: init.method ?? 'GET', headers: { 'accept-encoding': 'gzip, deflate, br', ...headers }, lookup: guardedLookup(o), signal: init.signal ?? undefined }, (res) => {
      const out = new Headers();
      for (const [k, v] of Object.entries(res.headers)) for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) out.append(k, x);
      const decode = DECODERS[String(res.headers['content-encoding'] ?? '').toLowerCase()];
      const status = res.statusCode ?? 0;
      const bodyless = status < 200 || status === 204 || status === 205 || status === 304;
      if (bodyless) res.resume();
      resolve(new Response(bodyless ? null : (Readable.toWeb(decode ? res.pipe(decode()) : res) as ReadableStream), { status, headers: out }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

/**
 * fetch() for URLs a user chose (webhooks, board and company checks, federation peers). Public addresses only, checked at connect time.
 * Unlike fetch it does NOT follow redirects unless `redirect: 'follow'` is passed, and then every hop goes through the same check.
 */
export async function guardedFetch(input: string | URL, init: RequestInit & { guard?: GuardOpts } = {}): Promise<Response> {
  let u = new URL(String(input));
  let method = init.method ?? 'GET';
  let body = init.body;
  for (let hop = 0; ; hop++) {
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error(`unsupported scheme ${u.protocol}`);
    const res = await once(u, { ...init, method, body }, init.guard ?? {});
    const loc = res.headers.get('location');
    if (init.redirect !== 'follow' || !loc || res.status < 300 || res.status > 399) return res;
    if (hop >= MAX_HOPS) throw new Error('too many redirects');
    void res.body?.cancel();
    u = new URL(loc, u);
    if (res.status !== 307 && res.status !== 308) { method = 'GET'; body = undefined; }
  }
}
