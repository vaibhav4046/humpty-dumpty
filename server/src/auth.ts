import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Role, User } from '../../shared/types.ts';
import { config } from './config.ts';
import type { Db } from './db.ts';
import { nowIso, sessionKey } from './db.ts';
import { mailEnabled } from './mailer.ts';
import { HttpError } from './routes/util.ts';
import { FAILED_TOKEN_AUTH_PER_MINUTE, TOKEN_CALLS_PER_MINUTE, resolveAccessToken, tokenScope } from './tokens.ts';
import { uid } from './text.ts';

/** Cost of the password hash. N is 2^log2N; r and p are scrypt's block size and parallelism. Stored with each hash, so the cost can be raised later. */
export interface ScryptParams { log2N: number; r: number; p: number }
export const PASSWORD_LOG2N = 17;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_BYTES = 64;
const MIN_LOG2N = 12;
const MAX_LOG2N = 20; // a stored hash is ours, but a corrupted or planted one must not make a login allocate gigabytes

const currentParams = (): ScryptParams => ({ log2N: config.scryptLog2N, r: SCRYPT_R, p: SCRYPT_P });
const derive = (password: string, salt: string, { log2N, r, p }: ScryptParams): Buffer =>
  scryptSync(password, salt, KEY_BYTES, { N: 2 ** log2N, r, p, maxmem: 256 * 1024 * 1024 }); // ponytail: sync, blocks the loop ~0.2 s per login; the login limits cap how often, move to a worker if that ever hurts

/** `scrypt$<log2N>$<r>$<p>$<hex>`. Hashes made before this format are bare hex of Node's defaults (N=16384, r=8, p=1) and still verify. */
export function hashPassword(password: string, salt = randomBytes(16).toString('hex'), params: ScryptParams = currentParams()): { hash: string; salt: string } {
  return { hash: `scrypt$${params.log2N}$${params.r}$${params.p}$${derive(password, salt, params).toString('hex')}`, salt };
}

function parseHash(hash: string): { params: ScryptParams; hex: string } | null {
  if (/^[0-9a-f]{128}$/.test(hash)) return { params: { log2N: 14, r: 8, p: 1 }, hex: hash };
  const m = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([0-9a-f]{128})$/.exec(hash);
  if (!m) return null;
  const params = { log2N: Number(m[1]), r: Number(m[2]), p: Number(m[3]) };
  return params.log2N >= MIN_LOG2N && params.log2N <= MAX_LOG2N && params.r === SCRYPT_R && params.p === SCRYPT_P ? { params, hex: m[4] } : null;
}

export function verifyPassword(password: string, hash: string, salt: string): boolean {
  const parsed = parseHash(hash);
  if (!parsed) return false;
  const a = derive(password, salt, parsed.params);
  const b = Buffer.from(parsed.hex, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** True when a stored hash is weaker than what new accounts get (an old format or a lower N). */
export function passwordNeedsRehash(hash: string): boolean {
  const parsed = parseHash(hash);
  return !parsed || !/^scrypt\$/.test(hash) || parsed.params.log2N < config.scryptLog2N;
}

interface UserRow { id: string; email: string; name: string; role: string; pw_hash: string; salt: string; verified_at: string | null }

const toUser = (r: UserRow): User => ({ id: r.id, email: r.email, name: r.name, role: r.role as Role, verified: !!r.verified_at });

export function createUser(db: Db, email: string, name: string, role: Role, password: string): User {
  const { hash, salt } = hashPassword(password);
  const id = uid('u_');
  // Without SMTP nobody can receive a verification mail, so local installs start verified.
  const verifiedAt = mailEnabled() ? null : nowIso();
  db.run('INSERT INTO users (id, email, name, role, pw_hash, salt, created_at, verified_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, email.toLowerCase(), name, role, hash, salt, nowIso(), verifiedAt);
  return { id, email: email.toLowerCase(), name, role, verified: verifiedAt !== null };
}

export function findUserByLogin(db: Db, email: string, password: string): User | null {
  const r = db.get<UserRow>('SELECT * FROM users WHERE email = ?', email.toLowerCase());
  // always run a hash to keep timing flat for unknown emails
  if (!r) { hashPassword(password, '00'.repeat(16)); return null; }
  if (!verifyPassword(password, r.pw_hash, r.salt)) return null;
  if (passwordNeedsRehash(r.pw_hash)) {
    const next = hashPassword(password); // only after a correct password, so a wrong guess never costs the account a rewrite
    db.run('UPDATE users SET pw_hash = ?, salt = ? WHERE id = ?', next.hash, next.salt, r.id);
  }
  return toUser(r);
}

/** Peer address, or the first X-Forwarded-For hop when HD_TRUST_PROXY=on. Never trust the header otherwise: it is client-controlled. */
export function clientIp(c: Context): string {
  if (config.trustProxy) {
    const fwd = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
    if (fwd) return fwd;
  }
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return env?.incoming?.socket?.remoteAddress ?? 'local';
}

export function isHttps(c: Context): boolean {
  return c.req.url.startsWith('https:') || (config.trustProxy && c.req.header('x-forwarded-proto') === 'https');
}

export function startSession(db: Db, c: Context, userId: string): void {
  const token = randomBytes(32).toString('hex');
  const exp = Date.now() + config.sessionDays * 86400_000;
  db.run('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)', sessionKey(token), userId, exp);
  setCookie(c, config.cookieName, token, { httpOnly: true, sameSite: 'Lax', path: '/', maxAge: config.sessionDays * 86400, secure: isHttps(c) });
}

export function endSession(db: Db, c: Context): void {
  const token = getCookie(c, config.cookieName);
  if (token) db.run('DELETE FROM sessions WHERE token = ?', sessionKey(token));
  deleteCookie(c, config.cookieName, { path: '/' });
}

export function userFromRequest(db: Db, c: Context): User | null {
  const token = getCookie(c, config.cookieName);
  if (!token) return null;
  const r = db.get<UserRow & { expires_at: number }>(
    'SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?', sessionKey(token),
  );
  if (!r || r.expires_at < Date.now()) return null;
  return toUser(r);
}

/** `viaToken` is true when the caller authenticated with a personal access token instead of the session cookie. */
export type AuthEnv = { Variables: { user: User; viaToken?: boolean } };

/** The raw token of an `Authorization: Bearer ...` header, or undefined. */
export const bearerToken = (c: Context): string | undefined => /^Bearer\s+(\S+)$/i.exec(c.req.header('authorization') ?? '')?.[1];

/**
 * What a personal access token never opens, whatever its scope: token management (a leaked token must not mint or hide tokens),
 * the person's own model keys, password, email and account deletion (DELETE /api/me), and every admin or instance-wide action.
 */
export const TOKEN_REFUSED = /^\/api\/(tokens|admin|digest\/|me\/(llm|password|email|export|decisions))|^\/api\/me\/?$/;

/** Resolves a bearer token for a REST route: the user, or the response that refuses the request. */
function userFromToken(db: Db, c: Context<AuthEnv>, raw: string): User | Response {
  const found = resolveAccessToken(db, raw); // also refreshes last_used (at most once a minute)
  if (!found) {
    if (!rateLimit(`mcp:fail:${clientIp(c)}`, FAILED_TOKEN_AUTH_PER_MINUTE, 60_000)) return c.json({ error: 'too many failed attempts, wait a minute' }, 429);
    return c.json({ error: 'missing, invalid, expired or revoked access token' }, 401, { 'www-authenticate': 'Bearer realm="humpty-dumpty"' });
  }
  if (TOKEN_REFUSED.test(c.req.path)) return c.json({ error: 'an access token cannot be used here: sign in to the web app' }, 403);
  if (tokenScope(found.record) === 'read' && c.req.method !== 'GET' && c.req.method !== 'HEAD') return c.json({ error: 'this access token is read-only' }, 403);
  // one budget per token for MCP and REST together (same key as routes/mcp.ts)
  if (!rateLimit(`mcp:${found.record.id}`, TOKEN_CALLS_PER_MINUTE, 60_000)) return c.json({ error: 'rate limit reached for this token, wait a minute' }, 429, { 'retry-after': '60' });
  c.set('viaToken', true);
  return found.user;
}

/** Session cookie, or (when the request carries one) a personal access token. A bearer header wins over a cookie. */
export function requireUser(db: Db, role?: Role): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    let u: User | null;
    const raw = bearerToken(c);
    if (raw && c.get('viaToken')) u = c.get('user'); // a second requireUser on the same request (sub-apps share a path): resolved already
    else if (raw) {
      const r = userFromToken(db, c, raw);
      if (r instanceof Response) return r;
      u = r;
    } else u = userFromRequest(db, c);
    if (!u) return c.json({ error: 'not signed in' }, 401);
    if (role && u.role !== role) return c.json({ error: `this needs a ${role} account` }, 403);
    c.set('user', u);
    await next();
  };
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** Routes that never use the session cookie, so a cross-site page cannot ride on anything: the MCP endpoint takes a bearer token, the inbox a signed message. */
const COOKIELESS = /^\/api\/(mcp|federation\/inbox)$/;

/** Hosts this request may legitimately be addressed as: the Host header, the URL, the public URL and (only behind a trusted proxy) X-Forwarded-Host. */
function ownHosts(c: Context): Set<string> {
  const hosts = new Set<string>([new URL(c.req.url).host]);
  const add = (h: string | undefined): void => { if (h) hosts.add(h.split(',')[0].trim().toLowerCase()); };
  add(c.req.header('host'));
  if (config.trustProxy) add(c.req.header('x-forwarded-host'));
  try { hosts.add(new URL(config.publicUrl).host); } catch { /* unparseable HD_PUBLIC_URL: the other hosts still apply */ }
  return hosts;
}

const DEV_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Same-origin evidence: 'yes', 'cross' (the browser says another site made the request) or 'none' (neither header, as with curl).
 * Sec-Fetch-Site is set by the browser and cannot be forged from a page, so it decides first and survives proxies that rewrite Host
 * (the Vite dev proxy, Render, Fly, Cloudflare). Without it (older browsers) the Origin must be one of this server's own hosts: the Host
 * header, the public URL, X-Forwarded-Host (only with HD_TRUST_PROXY=on), or, outside production, any localhost port.
 */
function originVerdict(c: Context): 'yes' | 'cross' | 'none' {
  const site = c.req.header('sec-fetch-site');
  if (site === 'same-origin' || site === 'none') return 'yes';
  if (site === 'cross-site' || site === 'same-site') return 'cross';
  const origin = c.req.header('origin');
  if (origin === undefined) return 'none';
  let u: URL;
  try { u = new URL(origin); } catch { return 'cross'; } // 'null' and other junk
  if (ownHosts(c).has(u.host.toLowerCase())) return 'yes';
  return process.env.NODE_ENV !== 'production' && DEV_HOSTS.has(u.hostname) ? 'yes' : 'cross';
}

/**
 * CSRF defence for state-changing /api requests, on top of SameSite=Lax:
 *  1. a request that a browser marks cross-site (Origin or Sec-Fetch-Site) is refused outright, whatever it carries;
 *  2. otherwise it must be JSON, which a cross-site page cannot send without a CORS preflight (and this server answers none) ...
 *  3. ... or, when it has no body and no content type at all, the browser must positively say it is same-origin.
 * The MCP endpoint and the federation inbox do not use cookies and are exempt from rule 1.
 */
export const requireJson: MiddlewareHandler = async (c, next) => {
  if (!UNSAFE.has(c.req.method)) return next();
  // A bearer request without a cookie carries no ambient credential: a cross-site page cannot set Authorization without a CORS preflight, which this server never answers.
  const exempt = COOKIELESS.test(c.req.path) || (bearerToken(c) !== undefined && !c.req.header('cookie'));
  const verdict = originVerdict(c);
  if (verdict === 'cross' && !exempt) return c.json({ error: 'cross-site requests are not allowed' }, 403);
  const len = c.req.header('content-length');
  const ct = c.req.header('content-type') ?? '';
  if ((len && len !== '0') || ct) {
    if (!ct.toLowerCase().startsWith('application/json')) return c.json({ error: 'content-type must be application/json' }, 415);
  } else if (verdict !== 'yes' && !exempt) {
    return c.json({ error: 'content-type must be application/json' }, 415);
  }
  await next();
};

/** One line for the operator when a public production instance has no HD_ADMIN_EMAIL (the first account to register would become admin), else null. */
export function adminWarning(): string | null {
  if (config.adminEmail || process.env.NODE_ENV !== 'production') return null;
  let host = '';
  try { host = new URL(config.publicUrl).hostname; } catch { /* treat as public */ }
  if (['localhost', '127.0.0.1', '[::1]', '::1'].includes(host)) return null;
  return `WARNING: HD_ADMIN_EMAIL is not set on a public instance (${config.publicUrl}). The first account that registers becomes the admin. Set HD_ADMIN_EMAIL to your address.`;
}

const attempts = new Map<string, { n: number; reset: number }>();
const SWEEP_AT = 10_000; // keys are attacker-chosen (an email, an IP), so the table must not grow without bound
const HARD_CAP = 100_000;
let sweepAt = SWEEP_AT;
function trimAttempts(now: number): void {
  if (attempts.size < sweepAt) return;
  for (const [k, v] of attempts) if (v.reset < now) attempts.delete(k);
  // still flooded with live keys: drop the oldest ones (Map keeps insertion order) rather than run out of memory
  if (attempts.size >= HARD_CAP) for (const k of [...attempts.keys()].slice(0, attempts.size - HARD_CAP + 20_000)) attempts.delete(k);
  // next sweep only after the table has grown a bit, so a flood costs O(1) amortised per call instead of a full scan each time
  sweepAt = Math.min(HARD_CAP, Math.max(SWEEP_AT, attempts.size + 5_000));
}
/** For tests and diagnostics. */
export const rateLimitTableSize = (): number => attempts.size;
export function rateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  trimAttempts(now);
  const a = attempts.get(key);
  if (!a || a.reset < now) { attempts.set(key, { n: 1, reset: now + windowMs }); return true; }
  a.n++;
  return a.n <= max;
}

// ---------------- one-time tokens (password reset, email verification) ----------------

export type TokenKind = 'reset' | 'verify';
export const hashToken = (raw: string): string => createHash('sha256').update(raw).digest('hex');

/** Only the hash is stored, so a database leak does not leak usable links. One live token per user and kind. */
export function createToken(db: Db, userId: string, kind: TokenKind, ttlMs: number): string {
  const raw = randomBytes(32).toString('hex');
  db.run('DELETE FROM auth_tokens WHERE user_id = ? AND kind = ?', userId, kind);
  db.run('INSERT INTO auth_tokens (token_hash, user_id, kind, expires_at) VALUES (?, ?, ?, ?)', hashToken(raw), userId, kind, Date.now() + ttlMs);
  return raw;
}

/** Returns the user id and burns the token, or null when unknown/expired/wrong kind. */
export function consumeToken(db: Db, raw: string, kind: TokenKind): string | null {
  const h = hashToken(raw);
  const r = db.get<{ user_id: string; expires_at: number; kind: string }>('SELECT user_id, expires_at, kind FROM auth_tokens WHERE token_hash = ?', h);
  if (!r || r.kind !== kind) return null;
  db.run('DELETE FROM auth_tokens WHERE token_hash = ?', h);
  return r.expires_at >= Date.now() ? r.user_id : null;
}

export function purgeExpired(db: Db): void {
  db.run("DELETE FROM kv WHERE k LIKE 'invite:%' AND json_extract(v, '$.exp') < ?", Date.now());
  db.run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
  db.run('DELETE FROM auth_tokens WHERE expires_at < ?', Date.now());
}

/**
 * Set by a sign-up made while mail is configured, cleared when the address is confirmed (or the password reset by link).
 * While it is set the account cannot be logged into: otherwise "sign up, then log in" would tell a stranger whether the
 * address was new. Accounts older than this rule have no flag and keep working unconfirmed.
 */
export const pendingKey = (userId: string): string => `pending:${userId}`;

/** Contacting real people needs a confirmed address. Local installs (no SMTP) are always verified. */
export function assertVerified(user: User): void {
  if (mailEnabled() && !user.verified) throw new HttpError(403, 'confirm your email first (check your inbox)');
}
