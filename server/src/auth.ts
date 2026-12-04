import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Role, User } from '../../shared/types.ts';
import { config } from './config.ts';
import type { Db } from './db.ts';
import { nowIso } from './db.ts';
import { mailEnabled } from './mailer.ts';
import { HttpError } from './routes/util.ts';
import { uid } from './text.ts';

export function hashPassword(password: string, salt = randomBytes(16).toString('hex')): { hash: string; salt: string } {
  return { hash: scryptSync(password, salt, 64).toString('hex'), salt };
}

export function verifyPassword(password: string, hash: string, salt: string): boolean {
  const a = Buffer.from(scryptSync(password, salt, 64).toString('hex'));
  const b = Buffer.from(hash);
  return a.length === b.length && timingSafeEqual(a, b);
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
  return verifyPassword(password, r.pw_hash, r.salt) ? toUser(r) : null;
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
  db.run('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)', token, userId, exp);
  setCookie(c, config.cookieName, token, { httpOnly: true, sameSite: 'Lax', path: '/', maxAge: config.sessionDays * 86400, secure: isHttps(c) });
}

export function endSession(db: Db, c: Context): void {
  const token = getCookie(c, config.cookieName);
  if (token) db.run('DELETE FROM sessions WHERE token = ?', token);
  deleteCookie(c, config.cookieName, { path: '/' });
}

export function userFromRequest(db: Db, c: Context): User | null {
  const token = getCookie(c, config.cookieName);
  if (!token) return null;
  const r = db.get<UserRow & { expires_at: number }>(
    'SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?', token,
  );
  if (!r || r.expires_at < Date.now()) return null;
  return toUser(r);
}

export type AuthEnv = { Variables: { user: User } };

export function requireUser(db: Db, role?: Role): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    const u = userFromRequest(db, c);
    if (!u) return c.json({ error: 'not signed in' }, 401);
    if (role && u.role !== role) return c.json({ error: `this needs a ${role} account` }, 403);
    c.set('user', u);
    await next();
  };
}

/** Mutating requests must be JSON: browsers cannot send cross-site JSON without a CORS preflight, so this blocks CSRF alongside SameSite=Lax. */
export const requireJson: MiddlewareHandler = async (c, next) => {
  const m = c.req.method;
  if (m === 'POST' || m === 'PUT' || m === 'PATCH' || m === 'DELETE') {
    const len = c.req.header('content-length');
    const ct = c.req.header('content-type') ?? '';
    if ((len && len !== '0') || ct) {
      if (!ct.toLowerCase().startsWith('application/json')) return c.json({ error: 'content-type must be application/json' }, 415);
    }
  }
  await next();
};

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
