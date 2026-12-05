// Personal access tokens (PATs) for tools that cannot hold a browser session: the MCP server (docs/MCP.md) and scripts calling the
// REST API with `Authorization: Bearer hdp_...` (docs/API.md). A 'read' token may only read; a 'write' token (the default) acts fully.
// A token belongs to one user and acts with that user's role and nothing more. Only its sha-256 is stored (in kv, like invites
// and pending flags), so a database leak does not leak usable tokens. The raw value is shown once, at creation.
import { randomBytes } from 'node:crypto';
import type { Role, User } from '../../shared/types.ts';
import { hashToken } from './auth.ts';
import type { Db } from './db.ts';
import { nowIso } from './db.ts';
import { uid } from './text.ts';

export const TOKEN_PREFIX = 'hdp_';
export const MAX_TOKENS_PER_USER = 10;
/** Calls one token may make per minute, MCP and REST together. An agent loop is fast but a person-sized task needs a few dozen. */
export const TOKEN_CALLS_PER_MINUTE = 120;
/** Wrong, expired or revoked tokens one address may send per minute before it is told to wait. */
export const FAILED_TOKEN_AUTH_PER_MINUTE = 30;
export type TokenScope = 'read' | 'write';
const KEY = 'pat:';
/** last_used is written at most this often, so a busy agent does not turn every call into a database write */
const TOUCH_EVERY_MS = 60_000;

/** What is stored per token (under kv key pat:<sha256 of the token>). Never contains the token itself. */
export interface TokenRecord {
  id: string; userId: string; role: Role; name: string;
  /** first characters of the token, so a person can tell their tokens apart in a list */
  hint: string;
  createdAt: string; expiresAt: string | null; lastUsedAt: string | null;
  /** absent on tokens made before scopes existed: those are 'write' */
  scope?: TokenScope;
}

export const tokenScope = (r: TokenRecord): TokenScope => r.scope ?? 'write';

/** The list/creation view: the same record without the owner id. */
export type TokenView = Omit<TokenRecord, 'userId'>;
export const tokenView = ({ userId: _owner, ...rest }: TokenRecord): TokenView => ({ ...rest, scope: rest.scope ?? 'write' });

const parse = (v: string): TokenRecord => JSON.parse(v) as TokenRecord;

export function createAccessToken(db: Db, user: User, name: string, expiresInDays?: number, scope: TokenScope = 'write'): { token: string; record: TokenRecord } {
  const token = TOKEN_PREFIX + randomBytes(32).toString('base64url');
  const record: TokenRecord = {
    id: uid('pat_'), userId: user.id, role: user.role, name, hint: `${token.slice(0, TOKEN_PREFIX.length + 4)}…`,
    createdAt: nowIso(), expiresAt: expiresInDays ? new Date(Date.now() + expiresInDays * 86_400_000).toISOString() : null, lastUsedAt: null, scope,
  };
  db.kvSet(KEY + hashToken(token), JSON.stringify(record));
  return { token, record };
}

export function listAccessTokens(db: Db, userId: string): TokenRecord[] {
  return db.all<{ v: string }>("SELECT v FROM kv WHERE k LIKE 'pat:%' AND json_extract(v, '$.userId') = ?", userId)
    .map((r) => parse(r.v)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** True when a token of this user was deleted. Another user's id looks the same as an unknown one. */
export function revokeAccessToken(db: Db, userId: string, id: string): boolean {
  const row = db.get<{ k: string }>("SELECT k FROM kv WHERE k LIKE 'pat:%' AND json_extract(v, '$.userId') = ? AND json_extract(v, '$.id') = ?", userId, id);
  if (!row) return false;
  db.run('DELETE FROM kv WHERE k = ?', row.k);
  return true;
}

/** Revoke everything a user holds (used when their account goes away). */
export function revokeAllAccessTokens(db: Db, userId: string): void {
  db.run("DELETE FROM kv WHERE k LIKE 'pat:%' AND json_extract(v, '$.userId') = ?", userId);
}

/** The user behind a raw token, or null when it is unknown, expired, revoked, or its account is gone or changed role. */
export function resolveAccessToken(db: Db, raw: string): { user: User; record: TokenRecord } | null {
  if (!raw.startsWith(TOKEN_PREFIX) || raw.length > 200) return null;
  const key = KEY + hashToken(raw);
  const stored = db.kvGet(key);
  if (!stored) return null;
  const record = parse(stored);
  if (record.expiresAt && Date.parse(record.expiresAt) < Date.now()) { db.run('DELETE FROM kv WHERE k = ?', key); return null; }
  const u = db.get<{ id: string; email: string; name: string; role: string; verified_at: string | null }>('SELECT id, email, name, role, verified_at FROM users WHERE id = ?', record.userId);
  if (!u) { db.run('DELETE FROM kv WHERE k = ?', key); return null; }
  if (u.role !== record.role) return null;
  if (!record.lastUsedAt || Date.now() - Date.parse(record.lastUsedAt) > TOUCH_EVERY_MS) {
    record.lastUsedAt = nowIso();
    db.kvSet(key, JSON.stringify(record));
  }
  return { user: { id: u.id, email: u.email, name: u.name, role: u.role as Role, verified: !!u.verified_at }, record };
}
