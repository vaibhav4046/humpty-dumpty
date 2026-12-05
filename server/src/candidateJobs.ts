// One filter and one delivery path for everything that tells a candidate about jobs (the scheduled digest and autopilot), so a
// job they voted down, already track, cannot take (sponsorship) or asked to hide never comes back through a second door, and a
// job told once is never told again by the other path.
import type { CandidateProfile, FitLabel, Job, JobMatch, OutboxEmail } from '../../shared/types.ts';
import type { Db } from './db.ts';
import { visaSignal } from './feed.ts';
import * as repo from './repo.ts';
import type { UserSettings } from './settings.ts';
import { uid } from './text.ts';

const DAY = 86_400_000;
export const FIT_RANK: Record<FitLabel, number> = { Partial: 0, Good: 1, Strong: 2, Excellent: 3 };

export interface CandidateJobs { jobs: Job[]; votes: Map<string, number>; tracked: Set<string> }

/** Open jobs this person may be told about: not tracked, not voted down, not older than they allow, not refusing a visa they need. */
export function candidateJobs(db: Db, userId: string, profile: CandidateProfile, s: UserSettings, now: number): CandidateJobs {
  const tracked = new Set(db.all<{ job_id: string }>('SELECT job_id FROM tracker WHERE user_id = ?', userId).map((r) => r.job_id));
  const votes = new Map(db.all<{ job_id: string; vote: number }>('SELECT job_id, vote FROM job_votes WHERE user_id = ?', userId).map((v) => [v.job_id, v.vote]));
  const cutoff = s.feed.hideOlderThanDays === null ? null : now - s.feed.hideOlderThanDays * DAY;
  const jobs = repo.allJobs(db).filter((j) => {
    if (tracked.has(j.id) || votes.get(j.id) === -1) return false;
    if (cutoff !== null) { const t = Date.parse(j.postedAt); if (Number.isFinite(t) && t < cutoff) return false; }
    return !(profile.needsSponsorship && visaSignal(j) === 'no_sponsor');
  });
  return { jobs, votes, tracked };
}

/** Matches worth a notification: at or above the person's minimum fit, never one they voted down. */
export const notifiable = (matches: JobMatch[], votes: Map<string, number>, minFit: FitLabel): JobMatch[] =>
  matches.filter((m) => FIT_RANK[m.fit] >= FIT_RANK[minFit] && votes.get(m.job.id) !== -1);

/** Jobs already told to this person by either path (the key predates autopilot, so old digests still count). */
const notifiedKey = (userId: string): string => `digest_jobs:${userId}`;
export const notifiedSet = (db: Db, userId: string): Set<string> => new Set(JSON.parse(db.kvGet(notifiedKey(userId)) ?? '[]') as string[]);
export function markNotified(db: Db, userId: string, ids: string[]): void {
  db.kvSet(notifiedKey(userId), JSON.stringify([...new Set([...notifiedSet(db, userId), ...ids])].slice(-2000)));
}

/** The person's chosen channel: email only when they chose it and the server can send; otherwise in-app (stored as 'local'). */
export function deliverNotice(
  db: Db, user: { id: string; email: string }, s: UserSettings, subject: string, body: string, emailAvailable: boolean, now: number, kind: OutboxEmail['kind'] = 'digest',
): void {
  if (s.notifications.channel === 'email' && emailAvailable) { repo.sendMail(db, user.id, user.email, subject, body, kind); return; }
  db.run('INSERT INTO outbox (id, user_id, to_addr, subject, body, kind, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', uid('mail_'), user.id, user.email, subject, body, kind, 'local', new Date(now).toISOString());
}
