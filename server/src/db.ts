import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { config, ensureDataDir } from './config.ts';
import { PHASE5_SCHEMA } from './phase5.schema.ts';
import { PIPELINE_SCHEMA } from './pipeline.schema.ts';
import { USER_LLM_SCHEMA } from './userllm.schema.ts';

/**
 * What the sessions table stores for a cookie value: its sha-256 behind an `h:` marker (a raw token is plain hex, so the marker is how the
 * migration tells the two apart). A copy of the database or a backup therefore holds nothing that can be put in a cookie.
 */
export const sessionKey = (token: string): string => `h:${createHash('sha256').update(token).digest('hex')}`;

type Param = string | number | bigint | null | Uint8Array;

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL,
  pw_hash TEXT NOT NULL, salt TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS candidates (
  id TEXT PRIMARY KEY, user_id TEXT, name TEXT NOT NULL, email TEXT, source TEXT NOT NULL,
  network_opt_in INTEGER NOT NULL DEFAULT 1, profile TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, source TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, title TEXT NOT NULL, company TEXT NOT NULL,
  brief TEXT NOT NULL, brief_version INTEGER NOT NULL DEFAULT 1, blind INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS brief_versions (
  role_id TEXT NOT NULL, version INTEGER NOT NULL, brief TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (role_id, version)
);
CREATE TABLE IF NOT EXISTS pipeline (
  id TEXT PRIMARY KEY, role_id TEXT NOT NULL, candidate_id TEXT NOT NULL, stage TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL, UNIQUE (role_id, candidate_id)
);
CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY, role_id TEXT NOT NULL, candidate_id TEXT NOT NULL, action TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS intros (
  id TEXT PRIMARY KEY, role_id TEXT NOT NULL, candidate_id TEXT NOT NULL, status TEXT NOT NULL,
  pitch TEXT NOT NULL, decide_at INTEGER, created_at TEXT NOT NULL, UNIQUE (role_id, candidate_id)
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, agent TEXT NOT NULL, scope TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL, text TEXT NOT NULL, ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages ON messages (user_id, agent, scope, ts);
CREATE TABLE IF NOT EXISTS tracker (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, job_id TEXT NOT NULL, status TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL, UNIQUE (user_id, job_id)
);
CREATE TABLE IF NOT EXISTS job_votes (user_id TEXT NOT NULL, job_id TEXT NOT NULL, vote INTEGER NOT NULL, PRIMARY KEY (user_id, job_id));
CREATE TABLE IF NOT EXISTS outbox (
  id TEXT PRIMARY KEY, user_id TEXT, to_addr TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL,
  kind TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS job_seen (user_id TEXT NOT NULL, job_id TEXT NOT NULL, seen_at TEXT NOT NULL, PRIMARY KEY (user_id, job_id));
CREATE TABLE IF NOT EXISTS cand_seen (role_id TEXT NOT NULL, candidate_id TEXT NOT NULL, seen_at TEXT NOT NULL, PRIMARY KEY (role_id, candidate_id));
CREATE TABLE IF NOT EXISTS embeddings (key TEXT PRIMARY KEY, model TEXT NOT NULL, vec TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS webhooks (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, url TEXT NOT NULL, secret TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS card_views (owner_id TEXT NOT NULL, candidate_id TEXT NOT NULL, seen_at INTEGER NOT NULL, PRIMARY KEY (owner_id, candidate_id));
CREATE TABLE IF NOT EXISTS auth_tokens (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, expires_at INTEGER NOT NULL
);
`;

export class Db {
  readonly raw: DatabaseSync;

  constructor(path: string) {
    this.raw = new DatabaseSync(path);
    this.raw.exec(SCHEMA);
    this.migrate();
  }

  /** CREATE TABLE IF NOT EXISTS never alters an existing table, so new columns are added here. */
  private migrate(): void {
    const add = (table: string, column: string, ddl: string): void => {
      const cols = this.all<{ name: string }>(`PRAGMA table_info(${table})`).map((c) => c.name);
      if (!cols.includes(column)) this.raw.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
    };
    add('outbox', 'status', "TEXT NOT NULL DEFAULT 'local'");
    add('outbox', 'attempts', 'INTEGER NOT NULL DEFAULT 0');
    add('outbox', 'last_error', "TEXT NOT NULL DEFAULT ''");
    add('users', 'verified_at', 'TEXT');
    add('roles', 'listed', 'INTEGER NOT NULL DEFAULT 0');
    add('roles', 'scheduling_url', "TEXT NOT NULL DEFAULT ''");
    // candidate tracker timeline (tracker.ts): when they applied, when to follow up, their own note, when we last reminded them
    add('tracker', 'applied_at', 'TEXT');
    add('tracker', 'next_action_at', 'TEXT');
    add('tracker', 'follow_up_note', "TEXT NOT NULL DEFAULT ''");
    add('tracker', 'nudged_at', 'TEXT');
    // job supply: provenance, liveness, dedupe (see ingest/) and the board / company / claim registries
    add('jobs', 'first_seen_at', 'TEXT');
    add('jobs', 'last_seen_at', 'TEXT');
    add('jobs', 'status', "TEXT NOT NULL DEFAULT 'open'");
    add('jobs', 'miss_count', 'INTEGER NOT NULL DEFAULT 0');
    add('jobs', 'closed_at', 'TEXT');
    add('jobs', 'dedupe_key', 'TEXT');
    add('jobs', 'dup_of', 'TEXT');
    add('jobs', 'links', "TEXT NOT NULL DEFAULT '[]'");
    add('jobs', 'claimed_by', 'TEXT');
    add('jobs', 'domain_match', 'INTEGER NOT NULL DEFAULT 0');
    this.raw.exec(`
CREATE TABLE IF NOT EXISTS boards (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, token TEXT NOT NULL, company TEXT NOT NULL DEFAULT '', domain TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending', job_count INTEGER NOT NULL DEFAULT 0, last_ok_at TEXT, last_checked_at TEXT,
  fail_count INTEGER NOT NULL DEFAULT 0, origin TEXT NOT NULL DEFAULT 'seed', UNIQUE (provider, token)
);
CREATE TABLE IF NOT EXISTS companies (
  id TEXT PRIMARY KEY, domain TEXT UNIQUE NOT NULL, name TEXT NOT NULL, board_id TEXT, claimed_by TEXT, claimed_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS claims (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL, user_id TEXT NOT NULL, secret TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  method TEXT, created_at TEXT NOT NULL, verified_at TEXT, UNIQUE (company_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs (status, dup_of);
CREATE INDEX IF NOT EXISTS idx_jobs_dedupe ON jobs (dedupe_key);
CREATE TABLE IF NOT EXISTS match_scores (
  user_id TEXT NOT NULL, job_id TEXT NOT NULL, score INTEGER NOT NULL, fit TEXT NOT NULL, sig TEXT NOT NULL,
  prev_score INTEGER, prev_fit TEXT, PRIMARY KEY (user_id, job_id)
);
CREATE TABLE IF NOT EXISTS signals (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, subject_id TEXT NOT NULL, position INTEGER,
  features TEXT NOT NULL DEFAULT '{}', note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_signals_user ON signals (user_id);
CREATE TABLE IF NOT EXISTS user_settings (user_id TEXT PRIMARY KEY, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS instance_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- bumped by every write to jobs, whoever makes it, so repo.ts can keep the parsed job list in memory between writes
CREATE TABLE IF NOT EXISTS jobs_version (id INTEGER PRIMARY KEY CHECK (id = 1), v INTEGER NOT NULL);
INSERT OR IGNORE INTO jobs_version (id, v) VALUES (1, 0);
CREATE TRIGGER IF NOT EXISTS jobs_v_ins AFTER INSERT ON jobs BEGIN UPDATE jobs_version SET v = v + 1; END;
CREATE TRIGGER IF NOT EXISTS jobs_v_upd AFTER UPDATE ON jobs BEGIN UPDATE jobs_version SET v = v + 1; END;
CREATE TRIGGER IF NOT EXISTS jobs_v_del AFTER DELETE ON jobs BEGIN UPDATE jobs_version SET v = v + 1; END;`);
    // Phase 5: opt-in to being listed on other instances, plus the federation / review / audit tables (see phase5.schema.ts)
    add('candidates', 'federation_share', 'INTEGER NOT NULL DEFAULT 0');
    this.raw.exec(PHASE5_SCHEMA);
    add('companies', 'domain_match', 'INTEGER NOT NULL DEFAULT 0');
    this.raw.exec(USER_LLM_SCHEMA); // bring-your-own model (userllm.ts)
    add('roles', 'company_id', 'TEXT'); // the verified company (companies.id) the role is hiring for; null = unverified free-text name
    this.raw.exec(PIPELINE_SCHEMA); // pipeline events + webhook delivery log (pipeline.schema.ts)
    migrateSessions(this);
  }

  run(sql: string, ...params: Param[]): void {
    this.raw.prepare(sql).run(...params);
  }

  get<T>(sql: string, ...params: Param[]): T | undefined {
    return this.raw.prepare(sql).get(...params) as T | undefined;
  }

  all<T>(sql: string, ...params: Param[]): T[] {
    return this.raw.prepare(sql).all(...params) as T[];
  }

  tx<T>(fn: () => T): T {
    this.raw.exec('BEGIN');
    try {
      const out = fn();
      this.raw.exec('COMMIT');
      return out;
    } catch (e) {
      this.raw.exec('ROLLBACK');
      throw e;
    }
  }

  kvGet(k: string): string | undefined {
    return this.get<{ v: string }>('SELECT v FROM kv WHERE k = ?', k)?.v;
  }

  kvSet(k: string, v: string): void {
    this.run('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, v);
  }

  close(): void {
    this.raw.close();
  }
}

/** Hashes session tokens written by older versions, in place, so nobody is signed out. Safe to run any number of times. */
export function migrateSessions(db: Db): void {
  const raw = db.all<{ token: string }>("SELECT token FROM sessions WHERE token NOT LIKE 'h:%'");
  if (!raw.length) return;
  db.tx(() => { for (const { token } of raw) db.run('UPDATE sessions SET token = ? WHERE token = ?', sessionKey(token), token); });
}

export function openDb(path?: string): Db {
  if (path === ':memory:') return new Db(path);
  const dir = ensureDataDir();
  return new Db(path ?? resolve(dir, 'humpty.db'));
}

export const nowIso = (): string => new Date().toISOString();
export const parse = <T>(s: string): T => JSON.parse(s) as T;
export { config };
