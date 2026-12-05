// The candidate's own application tracker: status, when they applied, when to follow up, and a follow-up message they can copy.
// Nothing here contacts an employer: the follow-up text is a draft for the candidate to send themselves, if they want to.
import type { Job } from '../../shared/types.ts';
import type { Db } from './db.ts';
import * as repo from './repo.ts';
import { uid } from './text.ts';

export type TrackerStatus = 'saved' | 'applied' | 'interviewing' | 'offer' | 'rejected';
export const TRACKER_STATUSES: TrackerStatus[] = ['saved', 'applied', 'interviewing', 'offer', 'rejected'];
export const FOLLOW_UP_DAYS = 7;
const DAY = 86_400_000;
/** statuses that mean "I have applied" (the first one stamps applied_at) and that still want a follow-up */
const APPLIED: TrackerStatus[] = ['applied', 'interviewing', 'offer'];
const FOLLOW_UP: TrackerStatus[] = ['applied', 'interviewing'];

interface Row {
  id: string; user_id: string; job_id: string; status: TrackerStatus; note: string; updated_at: string;
  applied_at: string | null; next_action_at: string | null; follow_up_note: string; nudged_at: string | null;
}

export interface TrackerItem {
  id: string; job: Job; status: TrackerStatus; note: string; updatedAt: string;
  appliedAt: string | null; nextActionAt: string | null; followUpNote: string;
  /** the follow-up date has passed (shown in the tracker; autopilot also reminds the person) */
  followUpDue: boolean;
  /** the job scan saw the posting disappear */
  postingClosed: boolean;
}

export interface TrackerUpdate { status: TrackerStatus; note?: string; nextActionAt?: string | null; followUpNote?: string }

/** Insert or update one tracked job. Marking it applied stamps the date and, unless a date is given, a follow-up 7 days later. */
export function saveTracker(db: Db, userId: string, jobId: string, u: TrackerUpdate, now = Date.now()): void {
  const cur = db.get<Row>('SELECT * FROM tracker WHERE user_id = ? AND job_id = ?', userId, jobId);
  const iso = new Date(now).toISOString();
  const appliedAt = cur?.applied_at ?? (APPLIED.includes(u.status) ? iso : null);
  let next = cur?.next_action_at ?? null;
  if (u.nextActionAt !== undefined) next = u.nextActionAt;
  else if (!FOLLOW_UP.includes(u.status)) next = null; // saved, offer or rejected: nothing to chase
  else if (!next && !cur?.applied_at && appliedAt) next = new Date(Date.parse(appliedAt) + FOLLOW_UP_DAYS * DAY).toISOString();
  const nudged = next === (cur?.next_action_at ?? null) ? cur?.nudged_at ?? null : null; // a new date means a new reminder
  db.run(
    `INSERT INTO tracker (id, user_id, job_id, status, note, updated_at, applied_at, next_action_at, follow_up_note, nudged_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, job_id) DO UPDATE SET status = excluded.status, note = excluded.note, updated_at = excluded.updated_at, applied_at = excluded.applied_at,
     next_action_at = excluded.next_action_at, follow_up_note = excluded.follow_up_note, nudged_at = excluded.nudged_at`,
    cur?.id ?? uid('tr_'), userId, jobId, u.status, u.note ?? cur?.note ?? '', iso, appliedAt, next, u.followUpNote ?? cur?.follow_up_note ?? '', nudged,
  );
}

export function listTracker(db: Db, userId: string, now = Date.now()): TrackerItem[] {
  return db.all<Row>('SELECT * FROM tracker WHERE user_id = ? ORDER BY updated_at DESC', userId).flatMap((t) => {
    const job = repo.getJob(db, t.job_id);
    if (!job) return [];
    return [{
      id: t.id, job, status: t.status, note: t.note, updatedAt: t.updated_at, appliedAt: t.applied_at ?? null, nextActionAt: t.next_action_at ?? null,
      followUpNote: t.follow_up_note ?? '', followUpDue: !!t.next_action_at && Date.parse(t.next_action_at) <= now, postingClosed: job.status === 'closed',
    }];
  });
}

const day = (iso: string | null): string => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');

/** A short, honest follow-up the candidate can send themselves. Only the job title, company, their application date and their name. */
export function followUpDraft(job: Pick<Job, 'title' | 'company'>, name: string, appliedAt: string | null): string {
  const when = appliedAt ? ` on ${day(appliedAt)}` : '';
  return `Subject: Following up on my application for ${job.title}\n\nHello,\n\nI applied for the ${job.title} role at ${job.company}${when} and wanted to ask whether there is any update on next steps. I remain interested in the role and am happy to share anything else that would help.\n\nThank you for your time,\n${name}`;
}

export interface DueFollowUp { userId: string; jobId: string; job: Job; appliedAt: string | null; nextActionAt: string }

/** Follow-ups whose date has passed and that have not been reminded about since that date was set. */
export function dueFollowUps(db: Db, userId: string, now: number): DueFollowUp[] {
  const rows = db.all<Row>(
    `SELECT * FROM tracker WHERE user_id = ? AND next_action_at IS NOT NULL AND next_action_at <= ? AND nudged_at IS NULL AND status IN (${FOLLOW_UP.map(() => '?').join(', ')})`,
    userId, new Date(now).toISOString(), ...FOLLOW_UP,
  );
  return rows.flatMap((r) => { const job = repo.getJob(db, r.job_id); return job ? [{ userId, jobId: r.job_id, job, appliedAt: r.applied_at, nextActionAt: r.next_action_at as string }] : []; });
}

export const markNudged = (db: Db, userId: string, jobIds: string[], now: number): void => {
  for (const id of jobIds) db.run('UPDATE tracker SET nudged_at = ? WHERE user_id = ? AND job_id = ?', new Date(now).toISOString(), userId, id);
};
