import type { Job } from '../../../shared/types.ts';
import { config } from '../config.ts';
import type { Db } from '../db.ts';
import { closeMissing, closeSource, dedupeJobs, upsertJob } from '../repo.ts';
import { FEEDS } from './aggregators.ts';
import type { Feed } from './aggregators.ts';
import { boardSource } from './ats.ts';
import { dueBoards, loadBoardsFile, loadBoardsUrl, neverChecked, recordBoardGone, recordBoardOk, recordBoardSoftFail, registerBoard } from './boards.ts';
import type { BoardRow } from './boards.ts';
import { realHttp, sharedPolite } from './http.ts';
import { getInstanceSettings } from '../settings.ts';
import { readSource } from './read.ts';
import type { Reader } from './read.ts';
import type { HttpFn, Polite } from './http.ts';

export interface ScanResult { source: string; fetched: number; added: number; removed: number; error?: string; truncated?: boolean; cached?: boolean }

export interface ScanDeps {
  polite?: Polite;
  /** plain fetch used only for the optional HD_BOARDS_URL list */
  http?: HttpFn;
  now?: () => number;
  /** how many due boards to scan this run (default HD_SCAN_BATCH) */
  limit?: number;
}

const HOUR = 3_600_000;

function storeAll(db: Db, jobs: Job[]): number {
  let added = 0;
  db.tx(() => { for (const j of jobs) if (upsertJob(db, j)) added++; });
  return added;
}

const feedReader = (f: Feed): Reader => ({ url: f.url, accept: 'application/json', parse: (t) => JSON.parse(t) as unknown, map: f.map });

/**
 * An aggregator feed is fetched at most once per `minIntervalMs` no matter how many scans are requested (Remotive: once per
 * 6 hours). A scan inside that window reuses the last result: the jobs are already stored, nothing is fetched. The attempt
 * is recorded before the request so a failure also counts against the cadence.
 */
export async function scanFeed(db: Db, f: Feed, polite: Polite, nowMs: number): Promise<ScanResult> {
  const key = `feed:${f.name}`;
  const last = JSON.parse(db.kvGet(key) ?? 'null') as { at: number; count: number } | null;
  if (last && nowMs - last.at < f.minIntervalMs) return { source: f.name, fetched: last.count, added: 0, removed: 0, cached: true };
  db.kvSet(key, JSON.stringify({ at: nowMs, count: last?.count ?? 0 }));
  try {
    const r = await readSource(polite, feedReader(f), 500, 0);
    if (r.status !== 200) return { source: f.name, fetched: 0, added: 0, removed: 0, error: `HTTP ${r.status}` };
    const added = storeAll(db, r.jobs);
    const removed = closeMissing(db, f.name, r.jobs.map((j) => j.id), f.closeAfter);
    db.kvSet(key, JSON.stringify({ at: nowMs, count: r.jobs.length }));
    return { source: f.name, fetched: r.jobs.length, added, removed };
  } catch (e) {
    return { source: f.name, fetched: 0, added: 0, removed: 0, error: e instanceof Error ? e.message : String(e) };
  }
}

/** One board: store its jobs, close what vanished, and book-keep the registry row (404s count toward dead, throttling does not). */
export async function scanBoard(db: Db, row: BoardRow, polite: Polite, cap = config.boardMaxJobs): Promise<ScanResult> {
  const s = boardSource(row.id);
  if (!s) return { source: row.id, fetched: 0, added: 0, removed: 0, error: 'unsupported provider' };
  try {
    const r = await readSource(polite, s, cap);
    if (r.status === 200) {
      const added = storeAll(db, r.jobs);
      // a truncated read does not see every posting, so it must not close the ones it did not reach
      const removed = r.truncated ? 0 : closeMissing(db, s.name, r.jobs.map((j) => j.id));
      recordBoardOk(db, row.id, r.jobs.length);
      if (!row.company && r.jobs[0]) db.run('UPDATE boards SET company = ? WHERE id = ?', r.jobs[0].company, row.id);
      db.run('UPDATE jobs SET claimed_by = (SELECT claimed_by FROM companies WHERE board_id = ? AND claimed_by IS NOT NULL), domain_match = COALESCE((SELECT domain_match FROM companies WHERE board_id = ? AND claimed_by IS NOT NULL), 0) WHERE source = ?', row.id, row.id, s.name);
      return { source: s.name, fetched: r.jobs.length, added, removed, truncated: r.truncated || undefined };
    }
    if (r.status === 404 || r.status === 410) {
      const removed = recordBoardGone(db, row.id) ? closeSource(db, s.name) : 0;
      return { source: s.name, fetched: 0, added: 0, removed, error: `HTTP ${r.status}` };
    }
    recordBoardSoftFail(db, row.id);
    return { source: s.name, fetched: 0, added: 0, removed: 0, error: `HTTP ${r.status}` };
  } catch (e) {
    recordBoardSoftFail(db, row.id);
    return { source: s.name, fetched: 0, added: 0, removed: 0, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Hosts differ per provider, so providers scan in parallel lanes while each lane stays polite and sequential. */
async function scanBoards(db: Db, rows: BoardRow[], polite: Polite): Promise<ScanResult[]> {
  const lanes = new Map<string, BoardRow[]>();
  for (const r of rows) lanes.set(r.provider, [...(lanes.get(r.provider) ?? []), r]);
  const out = await Promise.all([...lanes.values()].map(async (lane) => {
    const res: ScanResult[] = [];
    for (const r of lane) res.push(await scanBoard(db, r, polite));
    return res;
  }));
  return out.flat();
}

const REMOTE_LIST_EVERY_MS = 6 * HOUR;

/**
 * One scan cycle: registry top-up (seed file, HD_BOARDS, optional HD_BOARDS_URL), the aggregator feeds (each on its own
 * cadence), then the next batch of due boards, then dedupe across sources.
 */
export async function scanLiveJobs(db: Db, deps: ScanDeps = {}): Promise<ScanResult[]> {
  const polite = deps.polite ?? sharedPolite;
  const now = deps.now ?? Date.now;
  loadBoardsFile(db, config.boardsFile);
  for (const spec of config.boards) { const [provider, token] = spec.split(':').map((x) => x.trim()); if (provider && token) registerBoard(db, { provider, token }, 'owner'); }
  if (config.boardsUrl) {
    const at = Number(db.kvGet('boards:url:at') ?? 0);
    if (now() - at > REMOTE_LIST_EVERY_MS) { db.kvSet('boards:url:at', String(now())); await loadBoardsUrl(db, config.boardsUrl, deps.http ?? realHttp); }
  }
  // Operator settings are read on every scan, so switching a source off or changing the cadence needs no restart.
  const { enabledSources, scanEveryHours } = getInstanceSettings(db);
  const results: ScanResult[] = [];
  for (const f of FEEDS) if (enabledSources.includes(f.name)) results.push(await scanFeed(db, f, polite, now()));
  if (enabledSources.includes('boards')) {
    const dueMs = Math.max(HOUR, scanEveryHours * HOUR * 0.8);
    results.push(...await scanBoards(db, dueBoards(db, deps.limit ?? config.scanBatch, now(), dueMs), polite));
  }
  dedupeJobs(db);
  return results;
}

const summary = (r: ScanResult[]): string => {
  const live = r.filter((x) => !x.cached);
  const errs = live.filter((x) => x.error).length;
  return `${live.length} sources, +${live.reduce((a, x) => a + x.added, 0)} new, -${live.reduce((a, x) => a + x.removed, 0)} closed${errs ? `, ${errs} errors` : ''}`;
};

/** Is a regular scan cycle due? Reads the operator settings on every call: a new cadence or source list applies on the next tick. */
export function cycleDue(db: Db, lastAt: number, now: number): boolean {
  const s = getInstanceSettings(db);
  return s.enabledSources.length > 0 && s.scanEveryHours > 0 && now - lastAt >= s.scanEveryHours * HOUR;
}

const TICK_MS = 60_000;

/**
 * Background scanner for index.ts. The first batch (HD_SCAN_FIRST_BATCH boards plus the feeds) starts immediately without
 * blocking startup; boards that were never checked keep being drained every 10 minutes; then a normal cycle every
 * `scanEveryHours`, checked once a minute against the stored operator settings (so the admin screen applies without a restart).
 */
export function startJobScanner(db: Db, log: (m: string) => void): NodeJS.Timeout[] {
  let running = false;
  let last = Date.now();
  const anySource = (): boolean => getInstanceSettings(db).enabledSources.length > 0;
  const run = (limit: number): void => {
    if (running || !anySource()) return;
    running = true;
    last = Date.now();
    scanLiveJobs(db, { limit }).then((r) => log(`job scan: ${summary(r)}`)).catch((e) => log(`job scan failed: ${String(e)}`)).finally(() => { running = false; });
  };
  run(config.scanFirstBatch);
  return [
    setInterval(() => { if (getInstanceSettings(db).enabledSources.includes('boards') && neverChecked(db) > 0) run(config.scanBatch); }, 10 * 60_000),
    setInterval(() => { if (cycleDue(db, last, Date.now())) run(config.scanBatch); }, TICK_MS),
  ];
}
