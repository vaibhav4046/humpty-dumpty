import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Role, User } from '../../shared/types.ts';
import { config } from './config.ts';
import type { Db } from './db.ts';
import { nowIso } from './db.ts';
import { uid } from './text.ts';

export function hashPassword(password: string, salt = randomBytes(16).toString('hex')): { hash: string; salt: string } {
  return { hash: scryptSync(password, salt, 64).toString('hex'), salt };
}

export function verifyPassword(password: string, hash: string, salt: string): boolean {
  const a = Buffer.from(scryptSync(password, salt, 64).toString('hex'));
  const b = Buffer.from(hash);
  return a.length === b.length && timingSafeEqual(a, b);
}

interface UserRow { id: string; email: string; name: string; role: string; pw_hash: string; salt: string }

export function createUser(db: Db, email: string, name: string, role: Role, password: string): User {
  const { hash, salt } = hashPassword(password);
  const id = uid('u_');
  db.run('INSERT INTO users (id, email, name, role, pw_hash, salt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, email.toLowerCase(), name, role, hash, salt, nowIso());
  return { id, email: email.toLowerCase(), name, role };
}

export function findUserByLogin(db: Db, email: string, password: string): User | null {
  const r = db.get<UserRow>('SELECT * FROM users WHERE email = ?', email.toLowerCase());
  // always run a hash to keep timing flat for unknown emails
  if (!r) { hashPassword(password, '00'.repeat(16)); return null; }
  return verifyPassword(password, r.pw_hash, r.salt) ? { id: r.id, email: r.email, name: r.name, role: r.role as Role } : null;
}

export function startSession(db: Db, c: Context, userId: string): void {
  const token = randomBytes(32).toString('hex');
  const exp = Date.now() + config.sessionDays * 86400_000;
  db.run('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)', token, userId, exp);
  setCookie(c, config.cookieName, token, { httpOnly: true, sameSite: 'Lax', path: '/', maxAge: config.sessionDays * 86400, secure: c.req.url.startsWith('https:') });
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
  return { id: r.id, email: r.email, name: r.name, role: r.role as Role };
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
export function rateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const a = attempts.get(key);
  if (!a || a.reset < now) { attempts.set(key, { n: 1, reset: now + windowMs }); return true; }
  a.n++;
  return a.n <= max;
}
