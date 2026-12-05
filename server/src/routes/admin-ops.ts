import { statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireUser } from '../auth.ts';
import type { AuthEnv } from '../auth.ts';
import { backupDb, backupStatus } from '../backup.ts';
import { config } from '../config.ts';
import type { Db } from '../db.ts';
import { scanLiveJobs } from '../ingest.ts';
import { isAdmin } from '../settings.ts';
import { HttpError } from './util.ts';

/** Tables the overview counts. A fixed list: nothing the caller sends ever becomes SQL. */
const COUNTED = ['users', 'candidates', 'roles', 'jobs', 'boards', 'companies', 'claims', 'intros', 'messages', 'pipeline', 'sessions'] as const;
const LIST_MAX = 100;
const listQuery = z.object({
  status: z.enum(['open', 'closed']).default('open'),
  q: z.string().max(100).default(''),
  limit: z.coerce.number().int().min(1).max(LIST_MAX).default(25),
});

let scanning = false; // one admin-started scan at a time

/**
 * Server-admin tools for looking after the instance: a status overview, a manual scan and backup, and closing or removing a bad
 * job. Mounted under /api. No route here takes SQL or a table name; every query is fixed and values are bound.
 */
export function adminOpsRoutes(db: Db): Hono<AuthEnv> {
  const r = new Hono<AuthEnv>();
  const admin = requireUser(db);
  const only = (c: { get: (k: 'user') => Parameters<typeof isAdmin>[1] }): void => {
    if (!isAdmin(db, c.get('user'))) throw new HttpError(403, 'only the server admin can do this');
  };
  const counts = (sql: string): Record<string, number> => Object.fromEntries(db.all<{ k: string; n: number }>(sql).map((x) => [x.k, x.n]));

  r.get('/admin/ops/overview', admin, (c) => {
    only(c);
    const present = new Set(db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map((t) => t.name));
    const rows: Record<string, number> = {};
    for (const t of COUNTED) if (present.has(t)) rows[t] = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`)?.n ?? 0;
    let dbBytes: number | null = null;
    try { dbBytes = statSync(resolve(config.dataDir, 'humpty.db')).size; } catch { /* in-memory or missing */ }
    return c.json({
      rows,
      usersByRole: counts('SELECT role AS k, COUNT(*) AS n FROM users GROUP BY role'),
      jobsByStatus: counts('SELECT status AS k, COUNT(*) AS n FROM jobs GROUP BY status'),
      jobsBySource: counts('SELECT source AS k, COUNT(*) AS n FROM jobs WHERE dup_of IS NULL GROUP BY source ORDER BY n DESC LIMIT 15'),
      boardsByStatus: counts('SELECT status AS k, COUNT(*) AS n FROM boards GROUP BY status'),
      dbBytes,
      memoryMb: Math.round(process.memoryUsage.rss() / 1048576),
      uptimeMin: Math.round(process.uptime() / 60),
      scanRunning: scanning,
      backup: backupStatus(),
    });
  });

  r.get('/admin/ops/jobs', admin, (c) => {
    only(c);
    const p = listQuery.safeParse(c.req.query());
    if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    const { status, q, limit } = p.data;
    const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const jobs = db.all<{ id: string; source: string; status: string; data: string }>(
      "SELECT id, source, status, data FROM jobs WHERE status = ? AND dup_of IS NULL AND (? = '' OR data LIKE ? ESCAPE '\\') ORDER BY created_at DESC LIMIT ?",
      status, q, like, limit);
    return c.json({
      jobs: jobs.map((j) => {
        const d = JSON.parse(j.data) as { title?: string; company?: string; url?: string };
        return { id: j.id, title: d.title ?? '', company: d.company ?? '', source: j.source, status: j.status, url: d.url ?? '' };
      }),
    });
  });

  r.post('/admin/ops/jobs/:id/close', admin, (c) => {
    only(c);
    const id = c.req.param('id');
    if (!db.get("SELECT 1 AS x FROM jobs WHERE id = ? AND status = 'open'", id)) throw new HttpError(404, 'no open job with that id');
    db.run("UPDATE jobs SET status = 'closed', closed_at = ? WHERE id = ?", new Date().toISOString(), id);
    return c.json({ ok: true });
  });

  r.delete('/admin/ops/jobs/:id', admin, (c) => {
    only(c);
    const id = c.req.param('id');
    if (!db.get('SELECT 1 AS x FROM jobs WHERE id = ?', id)) throw new HttpError(404, 'no job with that id');
    db.run('DELETE FROM jobs WHERE id = ?', id);
    return c.json({ ok: true });
  });

  r.post('/admin/ops/backup', admin, (c) => {
    only(c);
    return c.json({ ok: true, file: basename(backupDb(db)) });
  });

  r.post('/admin/ops/scan', admin, (c) => {
    only(c);
    if (!config.liveJobSources) throw new HttpError(400, 'live job sources are disabled (HD_LIVE_JOBS=off)');
    if (scanning) throw new HttpError(409, 'a scan is already running');
    scanning = true;
    scanLiveJobs(db).catch((e) => process.stderr.write(`[hd] admin scan failed: ${String(e)}\n`)).finally(() => { scanning = false; });
    return c.json({ started: true }, 202);
  });

  return r;
}
