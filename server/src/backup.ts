import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.ts';
import type { Db } from './db.ts';

/** Consistent online snapshot (VACUUM INTO works while the server is running). Keeps the newest `keep` files. */
export function backupDb(db: Db, dir = resolve(config.dataDir, 'backups'), keep = 7): string {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `humpty-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(2).toString('hex')}.db`);
  db.raw.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`);
  const old = readdirSync(dir).filter((f) => /^humpty-.*\.db$/.test(f)).sort().slice(0, -keep);
  for (const f of old) unlinkSync(join(dir, f));
  return file;
}

// ---------------------------------------------------------------------------------------------
// Off-host copy for ephemeral hosts (Render free, Hugging Face Spaces, a container without a volume).
// HD_BACKUP_URL is ONE object: an S3/R2/B2 presigned URL (PUT to upload, GET to download) or any HTTPS endpoint that
// accepts PUT and GET, with an optional `Authorization: Bearer HD_BACKUP_TOKEN`. Every upload overwrites that object, so
// restore returns the newest backup. This is a survival aid for a single SQLite file, not a substitute for real backups
// (no history unless your bucket is versioned, no encryption beyond the transport, whole file held in memory).
// The URL is a secret when presigned: it is never logged or put in error text.
// ---------------------------------------------------------------------------------------------
const SQLITE_MAGIC = 'SQLite format 3\0';
const REMOTE_TIMEOUT_MS = 60_000;

export interface RemoteOpts { url?: string; token?: string; fetchImpl?: typeof fetch }

const remoteTarget = (o: RemoteOpts): { url: string; headers: Record<string, string> } | null => {
  const url = o.url ?? config.backupUrl;
  if (!url) return null;
  const u = new URL(url); // throws on garbage: caught by callers and reported without the URL
  const loopback = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback)) throw new Error('HD_BACKUP_URL must be https');
  const token = o.token ?? config.backupToken;
  return { url, headers: token ? { authorization: `Bearer ${token}` } : {} };
};

/** Error text that cannot leak a presigned URL or token. */
function safeMessage(e: unknown, o: RemoteOpts): string {
  let m = e instanceof Error ? e.message : String(e);
  const cause = (e as { cause?: { code?: string } } | null)?.cause?.code;
  if (cause) m += ` (${cause})`;
  for (const secret of [o.url ?? config.backupUrl, o.token ?? config.backupToken]) if (secret) m = m.split(secret).join('[redacted]');
  return m.replace(/https?:\/\/\S+/g, '[url]').slice(0, 200);
}

async function remoteFetch(o: RemoteOpts, init: RequestInit): Promise<Response> {
  const t = remoteTarget(o);
  if (!t) throw new Error('HD_BACKUP_URL not set');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), REMOTE_TIMEOUT_MS);
  try {
    return await (o.fetchImpl ?? fetch)(t.url, { ...init, headers: { ...t.headers, ...(init.headers as Record<string, string> | undefined) }, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Upload one backup file. Resolves `{ ok:false, error }` instead of throwing so a failed upload never takes the server down. */
export async function uploadBackup(file: string, o: RemoteOpts = {}): Promise<{ ok: boolean; error?: string }> {
  try {
    if (!(o.url ?? config.backupUrl)) return { ok: false, error: 'HD_BACKUP_URL not set' };
    const res = await remoteFetch(o, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: readFileSync(file) });
    return res.ok ? { ok: true } : { ok: false, error: `upload HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, error: safeMessage(e, o) };
  }
}

/** Local snapshot, then (when configured) the off-host copy. Returns the local file. */
export async function backupAndUpload(db: Db, o: RemoteOpts & { dir?: string } = {}): Promise<{ file: string; remote: { ok: boolean; error?: string } | null }> {
  let file: string;
  try { file = backupDb(db, o.dir); } catch (e) { last = { at: new Date().toISOString(), ok: false }; throw e; }
  const remote = (o.url ?? config.backupUrl) ? await uploadBackup(file, o) : null;
  last = { at: new Date().toISOString(), ok: remote ? remote.ok : true };
  return { file, remote };
}

let last: { at: string; ok: boolean } | null = null;

/** For GET /api/health: whether automatic backups are on, when the last one ran in this process, and whether it worked (null = none yet since boot). */
export function backupStatus(): { enabled: boolean; lastAt: string | null; lastOk: boolean | null; remote: boolean } {
  return { enabled: config.backupEveryHours > 0, lastAt: last?.at ?? null, lastOk: last?.ok ?? null, remote: !!config.backupUrl };
}

/**
 * Boot-time restore: only when the database file is missing or empty AND a remote backup exists AND it is a healthy
 * SQLite file. Must run BEFORE the database is opened. Never overwrites an existing database.
 */
export async function restoreIfMissing(dbPath = resolve(config.dataDir, 'humpty.db'), o: RemoteOpts = {}): Promise<{ restored: boolean; reason: string }> {
  if (!(o.url ?? config.backupUrl)) return { restored: false, reason: 'HD_BACKUP_URL not set' };
  if (existsSync(dbPath) && statSync(dbPath).size > 0) return { restored: false, reason: 'database already present' };
  const tmp = `${dbPath}.restore`;
  try {
    const res = await remoteFetch(o, { method: 'GET' });
    if (res.status === 404 || res.status === 403) return { restored: false, reason: `no remote backup yet (HTTP ${res.status})` };
    if (!res.ok) return { restored: false, reason: `download HTTP ${res.status}` };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.subarray(0, 16).toString('latin1') !== SQLITE_MAGIC) return { restored: false, reason: 'remote object is not a SQLite database' };
    mkdirSync(dirname(dbPath), { recursive: true });
    writeFileSync(tmp, buf);
    const probe = new DatabaseSync(tmp);
    try {
      const row = probe.prepare('PRAGMA quick_check').get() as { quick_check?: string } | undefined;
      if (row?.quick_check !== 'ok') throw new Error('integrity check failed');
    } finally {
      probe.close();
    }
    for (const ext of ['-wal', '-shm']) rmSync(`${dbPath}${ext}`, { force: true }); // stale journals of the lost database
    renameSync(tmp, dbPath);
    return { restored: true, reason: `restored ${buf.length} bytes from remote backup` };
  } catch (e) {
    rmSync(tmp, { force: true });
    return { restored: false, reason: safeMessage(e, o) };
  }
}
