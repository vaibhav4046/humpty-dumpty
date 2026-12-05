import type {
  CandidateProfile, ChatMessage, HiringBrief, Job, OutboxEmail, PipelineEntry, PipelineStage, PublicCompany, PublicJob, Role_, User,
} from '../../shared/types.ts';
import type { CandidateRecord } from './matching.ts';
import { config, demoMode } from './config.ts';
import type { Db } from './db.ts';
import { nowIso, parse } from './db.ts';
import { ATS_LABEL, dedupeKey, sourceLabel, sourceRank } from './ingest/sources.ts';
import { emptyProfile } from './brain/profile.ts';
import { emptyBrief } from './brain/brief.ts';
import { isDeliverable, mailEnabled } from './mailer.ts';
import { uid } from './text.ts';

// ---------- candidates / profiles ----------

interface CandRow { id: string; user_id: string | null; name: string; email: string | null; source: string; network_opt_in: number; profile: string }

export function getOrCreateCandidate(db: Db, user: User): { id: string; profile: CandidateProfile; networkOptIn: boolean } {
  const row = db.get<CandRow>('SELECT * FROM candidates WHERE user_id = ?', user.id);
  if (row) return { id: row.id, profile: parse<CandidateProfile>(row.profile), networkOptIn: !!row.network_opt_in };
  const id = user.id;
  const p = emptyProfile();
  db.run(
    'INSERT INTO candidates (id, user_id, name, email, source, network_opt_in, profile, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
    id, user.id, user.name, user.email, 'network', JSON.stringify(p), nowIso(),
  );
  return { id, profile: p, networkOptIn: false };
}

export function saveProfile(db: Db, userId: string, profile: CandidateProfile): void {
  db.run('UPDATE candidates SET profile = ?, updated_at = ? WHERE user_id = ?', JSON.stringify(profile), nowIso(), userId);
}

export function setNetworkOptIn(db: Db, userId: string, on: boolean): void {
  db.run('UPDATE candidates SET network_opt_in = ? WHERE user_id = ?', on ? 1 : 0, userId);
}

/** Fictional seed candidates are only visible when demo mode is on, and carry isDemo so every shape can label them. */
const noDemo = (): string => (demoMode() ? '' : " AND source <> 'seed'");

export function candidateRecords(db: Db, stages?: Map<string, PipelineStage>): Array<CandidateRecord & { isDemo: boolean }> {
  return db
    .all<CandRow>(`SELECT * FROM candidates WHERE network_opt_in = 1${noDemo()}`)
    .map((r) => ({
      id: r.id, name: r.name, source: r.source === 'seed' ? ('seed' as const) : ('network' as const), isDemo: r.source === 'seed',
      profile: parse<CandidateProfile>(r.profile), stage: stages?.get(r.id) ?? 'new',
    }));
}

export function getCandidateRecord(db: Db, id: string): (CandidateRecord & { email: string | null; userId: string | null }) | undefined {
  const r = db.get<CandRow>('SELECT * FROM candidates WHERE id = ?', id);
  if (!r || (r.source === 'seed' && !demoMode())) return undefined;
  return { id: r.id, name: r.name, source: r.source === 'seed' ? 'seed' : 'network', profile: parse<CandidateProfile>(r.profile), email: r.email, userId: r.user_id };
}

// ---------- jobs ----------

interface JobRow {
  id: string; source: string; data: string; created_at: string; first_seen_at: string | null; last_seen_at: string | null;
  status: string; links: string; claimed_by: string | null; domain_match?: number; dup_of: string | null; dedupe_key: string | null; miss_count: number;
}

/** The stored job plus provenance read from the row, so every API shape carries source, link-back and first/last seen. */
export function rowToJob(r: JobRow): Job {
  const j = parse<Job>(r.data);
  const links = parse<NonNullable<Job['sources']>>(r.links || '[]');
  const label = j.sourceLabel ?? sourceLabel(r.source);
  return {
    ...j, sourceLabel: label, sourceUrl: j.sourceUrl ?? j.url, firstSeenAt: r.first_seen_at ?? r.created_at, lastSeenAt: r.last_seen_at ?? r.created_at,
    payStated: !!(j.salaryMin && j.salaryMax), status: r.status === 'closed' ? 'closed' : 'open',
    sources: links.length ? links : [{ source: r.source, label, url: j.url }], claimedBy: r.claimed_by, domainMatch: !!r.domain_match,
    ...(r.source === 'seed' ? { isDemo: true } : {}),
  };
}

// Reading and parsing every job row was most of a search request (thousands of rows on a live instance). The parsed lists are
// kept per database until the jobs table changes: triggers bump jobs_version on any insert, update or delete (db.ts).
// Jobs are frozen because they are shared between requests; callers get a fresh array.
const jobCache = new WeakMap<Db, Map<string, Job[]>>();

/** Changes whenever any job row is written (and when demo mode flips). */
export const jobsVersion = (db: Db): string => `${demoMode()}:${db.get<{ v: number }>('SELECT v FROM jobs_version')?.v ?? 0}`;

function cachedJobs(db: Db, status: 'open' | 'closed', max: number): Job[] {
  const seed = demoMode() ? '' : " AND source <> 'seed'";
  const cap = max > 0 ? ` LIMIT ${Math.floor(max)}` : '';
  const sql = `SELECT * FROM jobs WHERE status = '${status}' AND dup_of IS NULL${seed} ORDER BY created_at DESC${cap}`;
  const key = `${status}:${max}:${jobsVersion(db)}`;
  let byKey = jobCache.get(db);
  if (!byKey) jobCache.set(db, (byKey = new Map()));
  let jobs = byKey.get(key);
  if (!jobs) {
    jobs = db.all<JobRow>(sql).map((r) => Object.freeze(rowToJob(r)));
    for (const k of byKey.keys()) if (k.startsWith(`${status}:`)) byKey.delete(k); // keep only the current version
    byKey.set(key, jobs);
  }
  return [...jobs];
}

/**
 * Jobs candidates may see: open, one canonical row per role, no fictional seed jobs unless demo mode is on, and only the newest
 * `max` of them (HD_SEARCH_MAX_JOBS, newest first seen) so memory stays bounded however much the importer finds.
 */
export function allJobs(db: Db, max = config.searchMaxJobs): Job[] {
  return cachedJobs(db, 'open', max);
}

/** Any job by id, including closed ones (a candidate may be tracking it). Seed jobs are invisible when demo mode is off. */
export function getJob(db: Db, id: string): Job | undefined {
  const r = db.get<JobRow>('SELECT * FROM jobs WHERE id = ?', id);
  return r && (r.source !== 'seed' || demoMode()) ? rowToJob(r) : undefined;
}

/**
 * Insert a new posting, or refresh an existing one: changed title, pay, description and location flow in, last_seen_at moves,
 * the miss counter resets and a posting that came back is reopened. Returns true only when the row is new.
 */
export function upsertJob(db: Db, job: Job, now = nowIso()): boolean {
  const key = dedupeKey(job);
  if (!db.get('SELECT 1 FROM jobs WHERE id = ?', job.id)) {
    db.run('INSERT INTO jobs (id, source, data, created_at, first_seen_at, last_seen_at, status, miss_count, dedupe_key) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)', job.id, job.source, JSON.stringify(job), now, now, now, 'open', key);
    return true;
  }
  db.run("UPDATE jobs SET data = ?, last_seen_at = ?, status = 'open', miss_count = 0, closed_at = NULL, dedupe_key = ? WHERE id = ?", JSON.stringify(job), now, key, job.id);
  return false;
}

/**
 * Call after a SUCCESSFUL, non-truncated read of `source`, with the ids it still lists. Anything else open from that source
 * misses once more; after `closeAfter` misses it is marked closed (hidden from feeds, still readable by trackers).
 * An empty id list never closes anything: an empty or failed fetch must not wipe a board.
 */
export function closeMissing(db: Db, source: string, seenIds: string[], closeAfter = 2, now = nowIso()): number {
  if (!seenIds.length) return 0;
  const marks = seenIds.map(() => '?').join(',');
  db.run(`UPDATE jobs SET miss_count = miss_count + 1 WHERE source = ? AND status = 'open' AND id NOT IN (${marks})`, source, ...seenIds);
  const gone = db.all<{ id: string }>("SELECT id FROM jobs WHERE source = ? AND status = 'open' AND miss_count >= ?", source, closeAfter);
  for (const g of gone) db.run("UPDATE jobs SET status = 'closed', closed_at = ? WHERE id = ?", now, g.id);
  return gone.length;
}

/** A whole board is gone (repeated 404s): close everything it had open. */
export function closeSource(db: Db, source: string, now = nowIso()): number {
  const n = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM jobs WHERE source = ? AND status = 'open'", source)?.n ?? 0;
  db.run("UPDATE jobs SET status = 'closed', closed_at = ? WHERE source = ? AND status = 'open'", now, source);
  return n;
}

/**
 * Collapse the same role found in several places into one canonical row (employer ATS beats direct listing beats aggregator,
 * then the oldest sighting). The canonical row keeps every source link; the others point at it and drop out of feeds.
 * Recomputed from scratch each call, so it is idempotent. Returns how many rows are currently hidden as duplicates.
 */
export function dedupeJobs(db: Db): number {
  const rows = db.all<{ id: string; source: string; dedupe_key: string; first: string; dup_of: string | null; links: string; url: string }>(
    "SELECT id, source, dedupe_key, COALESCE(first_seen_at, created_at) AS first, dup_of, links, json_extract(data, '$.url') AS url FROM jobs WHERE status = 'open' AND dedupe_key IS NOT NULL AND source NOT IN ('seed', 'company')");
  const groups = new Map<string, typeof rows>();
  for (const r of rows) groups.set(r.dedupe_key, [...(groups.get(r.dedupe_key) ?? []), r]);
  let hidden = 0;
  db.tx(() => {
    db.run("UPDATE jobs SET dup_of = NULL WHERE status <> 'open' AND dup_of IS NOT NULL");
    for (const g of groups.values()) {
      const [canon, ...rest] = [...g].sort((a, b) => sourceRank(a.source) - sourceRank(b.source) || a.first.localeCompare(b.first) || a.id.localeCompare(b.id));
      const links = JSON.stringify(rest.length ? [canon, ...rest].map((r) => ({ source: r.source, label: sourceLabel(r.source), url: r.url ?? '' })) : []);
      if (canon.dup_of !== null || canon.links !== links) db.run('UPDATE jobs SET dup_of = NULL, links = ? WHERE id = ?', links, canon.id);
      for (const d of rest) {
        hidden++;
        if (d.dup_of !== canon.id) db.run('UPDATE jobs SET dup_of = ?, links = ? WHERE id = ?', canon.id, '[]', d.id);
      }
    }
  });
  return hidden;
}

/** The employer's verified claim marks all of that board's roles. */
export function markClaimed(db: Db, source: string, userId: string | null, domainMatch = false): void {
  db.run('UPDATE jobs SET claimed_by = ?, domain_match = ? WHERE source = ?', userId, userId && domainMatch ? 1 : 0, source);
}

/** Guest-safe job view: no personal data, a short excerpt instead of the full text, and always the original link. */
export function toPublicJob(j: Job): PublicJob {
  return {
    id: j.id, title: j.title, company: j.company, location: j.location, remote: j.remote, seniority: j.seniority, category: j.category ?? 'other',
    skills: j.skills, salaryMin: j.salaryMin, salaryMax: j.salaryMax, currency: j.currency, payStated: !!(j.salaryMin && j.salaryMax),
    postedAt: j.postedAt, firstSeenAt: j.firstSeenAt ?? j.postedAt, lastSeenAt: j.lastSeenAt ?? j.postedAt,
    source: j.source, sourceLabel: j.sourceLabel ?? sourceLabel(j.source), sourceUrl: j.sourceUrl ?? j.url, excerpt: j.description.slice(0, 240), claimed: !!j.claimedBy, domainMatch: !!j.claimedBy && !!j.domainMatch,
  };
}

export const PUBLIC_PAGE_SIZE = 20;

/** Open roles from employers' own ATS boards and direct employer listings only (never aggregator rows). */
const PUBLIC_WHERE = `status = 'open' AND dup_of IS NULL AND (${["source = 'company'", ...Object.keys(ATS_LABEL).map((p) => `source LIKE '${p}:%'`)].join(' OR ')})`;
const likeText = (q: string): string => q.trim().slice(0, 60).replace(/[\\%_]/g, (c) => `\\${c}`);
const COMPANY = "json_extract(data, '$.company')";

export function publicJobs(db: Db, page: number, q = ''): { jobs: PublicJob[]; total: number; page: number; pageSize: number } {
  const text = likeText(q);
  const where = `${PUBLIC_WHERE}${text ? " AND data LIKE ? ESCAPE '\\'" : ''}`;
  const args = text ? [`%${text}%`] : [];
  const p = Math.max(1, Math.min(10_000, Math.floor(page) || 1));
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM jobs WHERE ${where}`, ...args)?.n ?? 0;
  const rows = db.all<JobRow>(`SELECT * FROM jobs WHERE ${where} ORDER BY created_at DESC, id LIMIT ? OFFSET ?`, ...args, PUBLIC_PAGE_SIZE, (p - 1) * PUBLIC_PAGE_SIZE);
  return { jobs: rows.map(rowToJob).map(toPublicJob), total, page: p, pageSize: PUBLIC_PAGE_SIZE };
}

/** One public role by id; undefined for anything a guest may not see (closed, duplicate, aggregator or demo rows). */
export function publicJob(db: Db, id: string): PublicJob | undefined {
  const r = db.get<JobRow>(`SELECT * FROM jobs WHERE id = ? AND ${PUBLIC_WHERE}`, id);
  return r ? toPublicJob(rowToJob(r)) : undefined;
}

export const PUBLIC_COMPANIES_MAX = 500;

/** Companies with public open roles, most roles first. `claimed` = the company proved its domain for at least one of them. */
export function publicCompanies(db: Db, q = '', limit = PUBLIC_COMPANIES_MAX): { companies: PublicCompany[]; total: number } {
  const text = likeText(q);
  const where = `${PUBLIC_WHERE} AND ${COMPANY} <> ''${text ? ` AND ${COMPANY} LIKE ? ESCAPE '\\'` : ''}`;
  const args = text ? [`%${text}%`] : [];
  const total = db.get<{ n: number }>(`SELECT COUNT(DISTINCT ${COMPANY}) AS n FROM jobs WHERE ${where}`, ...args)?.n ?? 0;
  const rows = db.all<{ name: string; n: number; claimed: number }>(
    `SELECT ${COMPANY} AS name, COUNT(*) AS n, MAX(claimed_by IS NOT NULL) AS claimed FROM jobs WHERE ${where} GROUP BY name ORDER BY n DESC, name LIMIT ?`, ...args, limit);
  return { companies: rows.map((r) => ({ name: r.name, openJobs: r.n, claimed: !!r.claimed })), total };
}

/** Ids of public roles, newest first (for the sitemap). */
export const publicJobIds = (db: Db, limit: number): string[] =>
  db.all<{ id: string }>(`SELECT id FROM jobs WHERE ${PUBLIC_WHERE} ORDER BY created_at DESC, id LIMIT ?`, limit).map((r) => r.id);

/** A company as its public roles spell it, with the ATS boards those roles were read from; null when it has none here. */
export function publicCompanyBoards(db: Db, name: string): { company: string; boardIds: string[] } | null {
  const rows = db.all<{ name: string; source: string }>(`SELECT DISTINCT ${COMPANY} AS name, source FROM jobs WHERE ${PUBLIC_WHERE} AND ${COMPANY} = ? COLLATE NOCASE ORDER BY source`, name.trim());
  if (!rows.length) return null;
  return { company: rows[0].name, boardIds: rows.map((r) => r.source).filter((s) => s !== 'company') };
}

// ---------- roles / briefs ----------

interface RoleRow { id: string; owner_id: string; title: string; company: string; brief: string; brief_version: number; blind: number; listed: number; scheduling_url?: string; created_at: string; company_id?: string | null; verified?: number | null }

const toRole = (r: RoleRow): Role_ & { blind: boolean; ownerId: string } => ({
  id: r.id, title: r.title, company: r.company, brief: parse<HiringBrief>(r.brief), briefVersion: r.brief_version, createdAt: r.created_at,
  blind: !!r.blind, listed: !!r.listed, schedulingUrl: r.scheduling_url ?? '', ownerId: r.owner_id, companyId: r.company_id ?? null, companyVerified: !!r.verified,
});

/** A role row plus whether its linked company is claimed by the role's own owner (a claim that moved to someone else stops counting). */
const ROLE_SELECT = 'SELECT r.*, (c.claimed_by IS NOT NULL AND c.claimed_by = r.owner_id) AS verified FROM roles r LEFT JOIN companies c ON c.id = r.company_id';

export function createRole(db: Db, owner: User, title: string, company: string, blind = true, opts: { companyId?: string | null; brief?: HiringBrief } = {}): Role_ & { blind: boolean; ownerId: string } {
  const id = uid('role_');
  const brief = opts.brief ?? emptyBrief(title);
  const now = nowIso();
  db.tx(() => {
    db.run('INSERT INTO roles (id, owner_id, title, company, brief, brief_version, blind, created_at, company_id) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)', id, owner.id, title, company, JSON.stringify(brief), blind ? 1 : 0, now, opts.companyId ?? null);
    db.run('INSERT INTO brief_versions (role_id, version, brief, created_at) VALUES (?, 1, ?, ?)', id, JSON.stringify(brief), now);
  });
  return getRole(db, id)!;
}

export function listRoles(db: Db, ownerId: string): Array<Role_ & { blind: boolean; ownerId: string }> {
  return db.all<RoleRow>(`${ROLE_SELECT} WHERE r.owner_id = ? ORDER BY r.created_at DESC`, ownerId).map(toRole);
}

export function getRole(db: Db, id: string): (Role_ & { blind: boolean; ownerId: string }) | undefined {
  const r = db.get<RoleRow>(`${ROLE_SELECT} WHERE r.id = ?`, id);
  return r ? toRole(r) : undefined;
}

/** Saves a new brief version only when content changed. */
export function saveBrief(db: Db, roleId: string, brief: HiringBrief): number {
  const row = db.get<RoleRow>('SELECT * FROM roles WHERE id = ?', roleId);
  if (!row) throw new Error('role not found');
  const sameSubstance = JSON.stringify({ ...parse<HiringBrief>(row.brief), completeness: 0 }) === JSON.stringify({ ...brief, completeness: 0 });
  if (sameSubstance) return row.brief_version;
  const v = row.brief_version + 1;
  db.tx(() => {
    db.run('UPDATE roles SET brief = ?, brief_version = ?, title = ? WHERE id = ?', JSON.stringify(brief), v, brief.roleTitle || row.title, roleId);
    db.run('INSERT INTO brief_versions (role_id, version, brief, created_at) VALUES (?, ?, ?, ?)', roleId, v, JSON.stringify(brief), nowIso());
  });
  if (row.listed) syncRoleListing(db, roleId);
  return v;
}

export function briefVersions(db: Db, roleId: string): Array<{ version: number; createdAt: string; brief: HiringBrief }> {
  return db
    .all<{ version: number; created_at: string; brief: string }>('SELECT version, created_at, brief FROM brief_versions WHERE role_id = ? ORDER BY version DESC', roleId)
    .map((r) => ({ version: r.version, createdAt: r.created_at, brief: parse<HiringBrief>(r.brief) }));
}

// ---------- employer listings: a role the owner chose to publish becomes a job candidates can see ----------

export const roleJobId = (roleId: string): string => `co_${roleId}`;
export const LISTING_MIN_COMPLETENESS = 0.5;

/** Candidates see only what the owner wrote for them (summary + pitch), never criteria, signals or anti-signals. */
export function listingFor(role: Role_ & { blind: boolean; ownerId: string }): Job | null {
  const b = role.brief;
  if (b.skills.length === 0 || b.completeness < LISTING_MIN_COMPLETENESS) return null;
  return {
    id: roleJobId(role.id), company: role.company, title: role.title,
    description: [b.roleSummary, b.pitch].filter(Boolean).join('\n\n').slice(0, 700) || role.title,
    skills: b.skills.slice(0, 10), seniority: b.seniority, location: b.location, remote: b.remote,
    salaryMin: b.salaryMin, salaryMax: b.salaryMax, currency: b.currency, source: 'company', url: '', postedAt: role.createdAt,
  };
}

/** Insert or refresh the job for a listed role; remove it when the role is unlisted or no longer qualifies. */
export function syncRoleListing(db: Db, roleId: string): boolean {
  const row = db.get<RoleRow>('SELECT * FROM roles WHERE id = ?', roleId);
  const job = row && row.listed ? listingFor(toRole(row)) : null;
  if (!job) { db.run('DELETE FROM jobs WHERE id = ?', roleJobId(roleId)); return false; }
  db.run('INSERT INTO jobs (id, source, data, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data', job.id, 'company', JSON.stringify(job), nowIso());
  return true;
}

export function setRoleListed(db: Db, roleId: string, listed: boolean): boolean {
  db.run('UPDATE roles SET listed = ? WHERE id = ?', listed ? 1 : 0, roleId);
  return syncRoleListing(db, roleId);
}

export function setRoleSchedulingUrl(db: Db, roleId: string, url: string): void {
  db.run('UPDATE roles SET scheduling_url = ? WHERE id = ?', url, roleId);
}

/** Closed postings that are still on record (hidden from feeds), for the "why not" counts. */
export function closedJobs(db: Db, max = config.searchMaxJobs): Job[] {
  return cachedJobs(db, 'closed', max);
}

export function candidatesByIds(db: Db, ids: string[]): CandidateRecord[] {
  if (!ids.length) return [];
  return db.all<CandRow>(`SELECT * FROM candidates WHERE id IN (${ids.map(() => '?').join(',')})${noDemo()}`, ...ids).map((r) => ({
    id: r.id, name: r.name, source: r.source === 'seed' ? ('seed' as const) : ('network' as const), isDemo: r.source === 'seed', profile: parse<CandidateProfile>(r.profile), stage: 'new' as const,
  }));
}

export function setRoleBlind(db: Db, roleId: string, blind: boolean): void {
  db.run('UPDATE roles SET blind = ? WHERE id = ?', blind ? 1 : 0, roleId);
}

// ---------- pipeline / feedback / intros ----------

interface PipeRow { id: string; role_id: string; candidate_id: string; stage: string; note: string; updated_at: string }
const toPipe = (r: PipeRow): PipelineEntry => ({ id: r.id, roleId: r.role_id, candidateId: r.candidate_id, stage: r.stage as PipelineStage, note: r.note, updatedAt: r.updated_at });

export function pipelineFor(db: Db, roleId: string): PipelineEntry[] {
  return db.all<PipeRow>('SELECT * FROM pipeline WHERE role_id = ? ORDER BY updated_at DESC', roleId).map(toPipe);
}

/**
 * Moves a pipeline entry and records the change in pipeline_events (from, to, note, actor), which the funnel is computed from.
 * No transition rules here: the consent flow calls this directly; employer moves are checked first in pipeline.ts (employerMove).
 */
export function setStage(db: Db, roleId: string, candidateId: string, stage: PipelineStage, note?: string, actor = 'system'): PipelineEntry {
  const now = nowIso();
  const ex = db.get<PipeRow>('SELECT * FROM pipeline WHERE role_id = ? AND candidate_id = ?', roleId, candidateId);
  db.tx(() => {
    if (ex) db.run('UPDATE pipeline SET stage = ?, note = ?, updated_at = ? WHERE id = ?', stage, note ?? ex.note, now, ex.id);
    else db.run('INSERT INTO pipeline (id, role_id, candidate_id, stage, note, updated_at) VALUES (?, ?, ?, ?, ?, ?)', uid('pl_'), roleId, candidateId, stage, note ?? '', now);
    if (ex?.stage !== stage) {
      db.run('INSERT INTO pipeline_events (id, role_id, candidate_id, from_stage, to_stage, note, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', uid('pe_'), roleId, candidateId, ex?.stage ?? null, stage, note ?? '', actor, now);
    }
  });
  return toPipe(db.get<PipeRow>('SELECT * FROM pipeline WHERE role_id = ? AND candidate_id = ?', roleId, candidateId) as PipeRow);
}

export interface PipelineEvent { candidateId: string; from: PipelineStage | null; to: PipelineStage; note: string; actor: string; at: string }

export function pipelineEvents(db: Db, roleId: string): PipelineEvent[] {
  return db.all<{ candidate_id: string; from_stage: string | null; to_stage: string; note: string; actor: string; at: string }>(
    'SELECT candidate_id, from_stage, to_stage, note, actor, at FROM pipeline_events WHERE role_id = ? ORDER BY at, rowid', roleId)
    .map((r) => ({ candidateId: r.candidate_id, from: r.from_stage as PipelineStage | null, to: r.to_stage as PipelineStage, note: r.note, actor: r.actor, at: r.at }));
}

export function addFeedback(db: Db, roleId: string, candidateId: string, action: 'save' | 'pass', note = ''): void {
  db.run('INSERT INTO feedback (id, role_id, candidate_id, action, note, created_at) VALUES (?, ?, ?, ?, ?, ?)', uid('fb_'), roleId, candidateId, action, note, nowIso());
}

export function feedbackFor(db: Db, roleId: string): Array<{ candidateId: string; action: 'save' | 'pass' }> {
  return db.all<{ candidate_id: string; action: string }>('SELECT candidate_id, action FROM feedback WHERE role_id = ? ORDER BY created_at', roleId)
    .map((r) => ({ candidateId: r.candidate_id, action: r.action as 'save' | 'pass' }));
}

export interface IntroRow { id: string; roleId: string; candidateId: string; status: 'requested' | 'accepted' | 'declined' | 'withdrawn'; pitch: string; decideAt: number | null; createdAt: string }
const toIntro = (r: { id: string; role_id: string; candidate_id: string; status: string; pitch: string; decide_at: number | null; created_at: string }): IntroRow => ({
  id: r.id, roleId: r.role_id, candidateId: r.candidate_id, status: r.status as IntroRow['status'], pitch: r.pitch, decideAt: r.decide_at, createdAt: r.created_at,
});

export function createIntro(db: Db, roleId: string, candidateId: string, pitch: string, decideAt: number | null): IntroRow {
  db.run('INSERT OR IGNORE INTO intros (id, role_id, candidate_id, status, pitch, decide_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', uid('in_'), roleId, candidateId, 'requested', pitch, decideAt, nowIso());
  return getIntro(db, roleId, candidateId) as IntroRow;
}

export function getIntro(db: Db, roleId: string, candidateId: string): IntroRow | undefined {
  const r = db.get<Parameters<typeof toIntro>[0]>('SELECT * FROM intros WHERE role_id = ? AND candidate_id = ?', roleId, candidateId);
  return r ? toIntro(r) : undefined;
}

export function introsForCandidate(db: Db, candidateId: string): IntroRow[] {
  return db.all<Parameters<typeof toIntro>[0]>('SELECT * FROM intros WHERE candidate_id = ? ORDER BY created_at DESC', candidateId).map(toIntro);
}

export function dueIntros(db: Db, now: number): IntroRow[] {
  return db.all<Parameters<typeof toIntro>[0]>("SELECT * FROM intros WHERE status = 'requested' AND decide_at IS NOT NULL AND decide_at <= ?", now).map(toIntro);
}

export function setIntroStatus(db: Db, id: string, status: IntroRow['status']): void {
  db.run('UPDATE intros SET status = ? WHERE id = ?', status, id);
}

// ---------- messages ----------

export function addMessage(db: Db, userId: string, agent: string, scope: string, role: 'user' | 'agent', text: string): ChatMessage {
  const m: ChatMessage = { id: uid('m_'), role, text, ts: Date.now() };
  db.run('INSERT INTO messages (id, user_id, agent, scope, role, text, ts) VALUES (?, ?, ?, ?, ?, ?, ?)', m.id, userId, agent, scope, role, text, m.ts);
  return m;
}

export function recentMessages(db: Db, userId: string, agent: string, scope: string, limit = 12): ChatMessage[] {
  return db
    .all<{ id: string; role: string; text: string; ts: number }>('SELECT id, role, text, ts FROM messages WHERE user_id = ? AND agent = ? AND scope = ? ORDER BY ts DESC LIMIT ?', userId, agent, scope, limit)
    .reverse()
    .map((r) => ({ id: r.id, role: r.role as 'user' | 'agent', text: r.text, ts: r.ts }));
}

// ---------- outbox ----------

export function sendMail(db: Db, userId: string | null, to: string, subject: string, body: string, kind: OutboxEmail['kind']): OutboxEmail {
  const status = mailEnabled() && isDeliverable(to) ? 'pending' : 'local';
  const m: OutboxEmail = { id: uid('mail_'), to, subject, body, kind, status, createdAt: nowIso() };
  db.run('INSERT INTO outbox (id, user_id, to_addr, subject, body, kind, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', m.id, userId, to, subject, body, kind, status, m.createdAt);
  return m;
}

export function outboxFor(db: Db, userId: string, limit = 50): OutboxEmail[] {
  return db
    .all<{ id: string; to_addr: string; subject: string; body: string; kind: string; status: string; created_at: string }>('SELECT * FROM outbox WHERE user_id = ? ORDER BY created_at DESC LIMIT ?', userId, limit)
    .map((r) => ({ id: r.id, to: r.to_addr, subject: r.subject, body: r.body, kind: r.kind as OutboxEmail['kind'], status: r.status as OutboxEmail['status'], createdAt: r.created_at }));
}

// ---------- kv helpers for agent state ----------

export function getSkipped<T extends string>(db: Db, key: string): T[] {
  const v = db.kvGet(key);
  return v ? (JSON.parse(v) as T[]) : [];
}

export function setSkipped<T extends string>(db: Db, key: string, list: T[]): void {
  db.kvSet(key, JSON.stringify(list));
}
