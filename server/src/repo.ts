import type {
  CandidateProfile, ChatMessage, HiringBrief, Job, OutboxEmail, PipelineEntry, PipelineStage, Role_, User,
} from '../../shared/types.ts';
import type { CandidateRecord } from './matching.ts';
import type { Db } from './db.ts';
import { nowIso, parse } from './db.ts';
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

export function candidateRecords(db: Db, stages?: Map<string, PipelineStage>): CandidateRecord[] {
  return db
    .all<CandRow>('SELECT * FROM candidates WHERE network_opt_in = 1')
    .map((r) => ({
      id: r.id, name: r.name, source: r.source === 'seed' ? ('seed' as const) : ('network' as const),
      profile: parse<CandidateProfile>(r.profile), stage: stages?.get(r.id) ?? 'new',
    }));
}

export function getCandidateRecord(db: Db, id: string): (CandidateRecord & { email: string | null; userId: string | null }) | undefined {
  const r = db.get<CandRow>('SELECT * FROM candidates WHERE id = ?', id);
  if (!r) return undefined;
  return { id: r.id, name: r.name, source: r.source === 'seed' ? 'seed' : 'network', profile: parse<CandidateProfile>(r.profile), email: r.email, userId: r.user_id };
}

// ---------- jobs ----------

export function allJobs(db: Db): Job[] {
  return db.all<{ data: string }>('SELECT data FROM jobs ORDER BY created_at DESC').map((r) => parse<Job>(r.data));
}

export function getJob(db: Db, id: string): Job | undefined {
  const r = db.get<{ data: string }>('SELECT data FROM jobs WHERE id = ?', id);
  return r ? parse<Job>(r.data) : undefined;
}

export function upsertJob(db: Db, job: Job): boolean {
  if (db.get('SELECT 1 FROM jobs WHERE id = ?', job.id)) return false;
  db.run('INSERT INTO jobs (id, source, data, created_at) VALUES (?, ?, ?, ?)', job.id, job.source, JSON.stringify(job), nowIso());
  return true;
}

// ---------- roles / briefs ----------

interface RoleRow { id: string; owner_id: string; title: string; company: string; brief: string; brief_version: number; blind: number; listed: number; created_at: string }

const toRole = (r: RoleRow): Role_ & { blind: boolean; ownerId: string } => ({
  id: r.id, title: r.title, company: r.company, brief: parse<HiringBrief>(r.brief), briefVersion: r.brief_version, createdAt: r.created_at,
  blind: !!r.blind, listed: !!r.listed, ownerId: r.owner_id,
});

export function createRole(db: Db, owner: User, title: string, company: string): Role_ & { blind: boolean; ownerId: string } {
  const id = uid('role_');
  const brief = emptyBrief(title);
  const now = nowIso();
  db.tx(() => {
    db.run('INSERT INTO roles (id, owner_id, title, company, brief, brief_version, blind, created_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?)', id, owner.id, title, company, JSON.stringify(brief), now);
    db.run('INSERT INTO brief_versions (role_id, version, brief, created_at) VALUES (?, 1, ?, ?)', id, JSON.stringify(brief), now);
  });
  return toRole(db.get<RoleRow>('SELECT * FROM roles WHERE id = ?', id) as RoleRow);
}

export function listRoles(db: Db, ownerId: string): Array<Role_ & { blind: boolean; ownerId: string }> {
  return db.all<RoleRow>('SELECT * FROM roles WHERE owner_id = ? ORDER BY created_at DESC', ownerId).map(toRole);
}

export function getRole(db: Db, id: string): (Role_ & { blind: boolean; ownerId: string }) | undefined {
  const r = db.get<RoleRow>('SELECT * FROM roles WHERE id = ?', id);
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

export function candidatesByIds(db: Db, ids: string[]): CandidateRecord[] {
  if (!ids.length) return [];
  return db.all<CandRow>(`SELECT * FROM candidates WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids).map((r) => ({
    id: r.id, name: r.name, source: r.source === 'seed' ? ('seed' as const) : ('network' as const), profile: parse<CandidateProfile>(r.profile), stage: 'new' as const,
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

export function setStage(db: Db, roleId: string, candidateId: string, stage: PipelineStage, note?: string): PipelineEntry {
  const now = nowIso();
  const ex = db.get<PipeRow>('SELECT * FROM pipeline WHERE role_id = ? AND candidate_id = ?', roleId, candidateId);
  if (ex) db.run('UPDATE pipeline SET stage = ?, note = ?, updated_at = ? WHERE id = ?', stage, note ?? ex.note, now, ex.id);
  else db.run('INSERT INTO pipeline (id, role_id, candidate_id, stage, note, updated_at) VALUES (?, ?, ?, ?, ?, ?)', uid('pl_'), roleId, candidateId, stage, note ?? '', now);
  return toPipe(db.get<PipeRow>('SELECT * FROM pipeline WHERE role_id = ? AND candidate_id = ?', roleId, candidateId) as PipeRow);
}

export function addFeedback(db: Db, roleId: string, candidateId: string, action: 'save' | 'pass', note = ''): void {
  db.run('INSERT INTO feedback (id, role_id, candidate_id, action, note, created_at) VALUES (?, ?, ?, ?, ?, ?)', uid('fb_'), roleId, candidateId, action, note, nowIso());
}

export function feedbackFor(db: Db, roleId: string): Array<{ candidateId: string; action: 'save' | 'pass' }> {
  return db.all<{ candidate_id: string; action: string }>('SELECT candidate_id, action FROM feedback WHERE role_id = ? ORDER BY created_at', roleId)
    .map((r) => ({ candidateId: r.candidate_id, action: r.action as 'save' | 'pass' }));
}

export interface IntroRow { id: string; roleId: string; candidateId: string; status: 'requested' | 'accepted' | 'declined'; pitch: string; decideAt: number | null; createdAt: string }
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
