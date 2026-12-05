// Application drafts autopilot prepared for the candidate to review (tailored CV + cover letter). Drafts only: nothing here is ever
// sent, submitted or shared. Kept in kv under the person's id, so deleting the account deletes them too.
import type { Db } from './db.ts';
import type { TailorResult } from './tailor.ts';
import { uid } from './text.ts';

export const MAX_DRAFTS = 10;
/** drafts autopilot may prepare per person per UTC day */
export const DAILY_DRAFT_CAP = 3;

export interface SavedDraft {
  id: string; jobId: string; title: string; company: string; createdAt: string;
  cv: string; coverLetter: string; matchedSkills: string[]; notOnYourProfile: string[]; notice: string;
}

const key = (userId: string): string => `drafts:${userId}`;
const dayKey = (userId: string): string => `drafts_day:${userId}`;

export const listDrafts = (db: Db, userId: string): SavedDraft[] => JSON.parse(db.kvGet(key(userId)) ?? '[]') as SavedDraft[];

/** Newest first; one draft per job (a newer one replaces the older), at most MAX_DRAFTS. */
export function saveDraft(db: Db, userId: string, job: { id: string; title: string; company: string }, r: TailorResult, now: number): SavedDraft {
  const d: SavedDraft = {
    id: uid('dr_'), jobId: job.id, title: job.title, company: job.company, createdAt: new Date(now).toISOString(),
    cv: r.cv, coverLetter: r.coverLetter, matchedSkills: r.matchedSkills, notOnYourProfile: r.notOnYourProfile, notice: r.notice,
  };
  db.kvSet(key(userId), JSON.stringify([d, ...listDrafts(db, userId).filter((x) => x.jobId !== job.id)].slice(0, MAX_DRAFTS)));
  return d;
}

export function deleteDraft(db: Db, userId: string, id: string): boolean {
  const all = listDrafts(db, userId);
  const keep = all.filter((d) => d.id !== id);
  db.kvSet(key(userId), JSON.stringify(keep));
  return keep.length !== all.length;
}

/** How many more drafts autopilot may prepare today for this person. */
export function draftsLeftToday(db: Db, userId: string, now: number): number {
  const today = new Date(now).toISOString().slice(0, 10);
  const v = JSON.parse(db.kvGet(dayKey(userId)) ?? 'null') as { day: string; n: number } | null;
  return Math.max(0, DAILY_DRAFT_CAP - (v?.day === today ? v.n : 0));
}

export function countDrafts(db: Db, userId: string, n: number, now: number): void {
  const today = new Date(now).toISOString().slice(0, 10);
  const v = JSON.parse(db.kvGet(dayKey(userId)) ?? 'null') as { day: string; n: number } | null;
  db.kvSet(dayKey(userId), JSON.stringify({ day: today, n: (v?.day === today ? v.n : 0) + n }));
}
