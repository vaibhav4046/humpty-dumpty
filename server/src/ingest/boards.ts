import { existsSync, readFileSync } from 'node:fs';
import type { Db } from '../db.ts';
import { nowIso } from '../db.ts';
import { boardSource } from './ats.ts';
import type { HttpFn } from './http.ts';

// The board registry: which employer ATS boards we know about and how healthy each one is.

export type BoardOrigin = 'seed' | 'discovered' | 'owner' | 'peer';
export type BoardStatus = 'pending' | 'ok' | 'dead';

export interface BoardRow {
  id: string; provider: string; token: string; company: string; domain: string; status: BoardStatus;
  job_count: number; last_ok_at: string | null; last_checked_at: string | null; fail_count: number; origin: BoardOrigin;
}
export interface BoardSpec { provider: string; token: string; company?: string; domain?: string }

/** Three 404s in a row and the board is considered gone. */
export const DEAD_AFTER_FAILS = 3;
export const DEAD_RECHECK_MS = 30 * 86_400_000;

export const boardId = (provider: string, token: string): string => `${provider}:${token}`;
const DOMAIN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/i;
export const cleanDomain = (d: string): string => (DOMAIN.test(d.trim().toLowerCase()) ? d.trim().toLowerCase() : '');

/** Adds a board unless it is already known (the first origin sticks). Provider and token are validated like HD_BOARDS entries. */
export function registerBoard(db: Db, b: BoardSpec, origin: BoardOrigin): boolean {
  if (!boardSource(boardId(b.provider, b.token))) return false;
  const id = boardId(b.provider, b.token);
  if (db.get('SELECT 1 FROM boards WHERE id = ?', id)) {
    db.run("UPDATE boards SET company = CASE WHEN company = '' THEN ? ELSE company END, domain = CASE WHEN domain = '' THEN ? ELSE domain END WHERE id = ?", (b.company ?? '').slice(0, 80), cleanDomain(b.domain ?? ''), id);
    return false;
  }
  db.run('INSERT INTO boards (id, provider, token, company, domain, status, origin) VALUES (?, ?, ?, ?, ?, ?, ?)', id, b.provider, b.token, (b.company ?? '').slice(0, 80), cleanDomain(b.domain ?? ''), 'pending', origin);
  return true;
}

/** Accepts `[{provider, token, company, domain}]` or `{boards: [...]}`; skips anything malformed. */
export function parseBoardList(raw: unknown): BoardSpec[] {
  const arr = Array.isArray(raw) ? raw : Array.isArray((raw as { boards?: unknown } | null)?.boards) ? (raw as { boards: unknown[] }).boards : [];
  return arr.flatMap((x) => {
    const o = x as Record<string, unknown> | null;
    if (!o || typeof o.provider !== 'string' || typeof o.token !== 'string') return [];
    return [{ provider: o.provider, token: o.token, company: typeof o.company === 'string' ? o.company : '', domain: typeof o.domain === 'string' ? o.domain : '' }];
  });
}

/** Loads the bundled/seed file (HD_BOARDS_FILE). A missing or broken file is not fatal: the registry just stays as it is. */
export function loadBoardsFile(db: Db, file: string, origin: BoardOrigin = 'seed'): number {
  if (!file || !existsSync(file)) return 0;
  try {
    return db.tx(() => parseBoardList(JSON.parse(readFileSync(file, 'utf8'))).filter((b) => registerBoard(db, b, origin)).length);
  } catch {
    return 0;
  }
}

/** Optional community-maintained list (HD_BOARDS_URL, https only). Only facts are taken: provider, token, company, domain. */
export async function loadBoardsUrl(db: Db, url: string, http: HttpFn): Promise<number> {
  if (!/^https:\/\//i.test(url)) return 0;
  try {
    const res = await http(url, { accept: 'application/json', timeoutMs: 15_000 });
    if (res.status !== 200) return 0;
    return db.tx(() => parseBoardList(JSON.parse(res.body)).slice(0, 5000).filter((b) => registerBoard(db, b, 'peer')).length);
  } catch {
    return 0;
  }
}

/** Boards to scan next: never-checked first, then the longest-unchecked; dead boards only come back once a month. */
export function dueBoards(db: Db, limit: number, now: number, dueAfterMs: number): BoardRow[] {
  const due = new Date(now - dueAfterMs).toISOString();
  const deadDue = new Date(now - DEAD_RECHECK_MS).toISOString();
  return db.all<BoardRow>(
    `SELECT * FROM boards WHERE (status <> 'dead' AND (last_checked_at IS NULL OR last_checked_at < ?)) OR (status = 'dead' AND (last_checked_at IS NULL OR last_checked_at < ?))
     ORDER BY (last_checked_at IS NOT NULL), last_checked_at, id LIMIT ?`, due, deadDue, Math.max(0, limit));
}

export const neverChecked = (db: Db): number => db.get<{ n: number }>("SELECT COUNT(*) AS n FROM boards WHERE last_checked_at IS NULL")?.n ?? 0;

export function recordBoardOk(db: Db, id: string, jobCount: number, now = nowIso()): void {
  db.run("UPDATE boards SET status = 'ok', job_count = ?, fail_count = 0, last_ok_at = ?, last_checked_at = ? WHERE id = ?", jobCount, now, now, id);
}

/** A 404 / 410: counts toward 'dead'. Returns true when this call just marked the board dead. */
export function recordBoardGone(db: Db, id: string, now = nowIso()): boolean {
  db.run('UPDATE boards SET fail_count = fail_count + 1, last_checked_at = ? WHERE id = ?', now, id);
  const row = db.get<{ fail_count: number; status: string }>('SELECT fail_count, status FROM boards WHERE id = ?', id);
  if (row && row.fail_count >= DEAD_AFTER_FAILS && row.status !== 'dead') {
    db.run("UPDATE boards SET status = 'dead', job_count = 0 WHERE id = ?", id);
    return true;
  }
  return false;
}

/** Throttled or errored (429/5xx/network): checked now so the scan moves on, but the board is not blamed. */
export function recordBoardSoftFail(db: Db, id: string, now = nowIso()): void {
  db.run('UPDATE boards SET last_checked_at = ? WHERE id = ?', now, id);
}

export const listBoards = (db: Db): BoardRow[] => db.all<BoardRow>('SELECT * FROM boards ORDER BY id');
