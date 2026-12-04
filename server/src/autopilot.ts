// Autopilot: a scheduled job that keeps each opted-in person's matches fresh and tells them, at most once per run, when new
// good matches appear.
//
// WHAT IT DOES: for every candidate who switched autopilot on and has a profile that is at least half complete, it re-matches
// the profile against the open jobs, finds matches at or above the person's minimum fit that it has not told them about yet,
// and writes ONE grouped notification (an entry in their in-app outbox; an email only when the server has mail configured AND
// the person chose the email channel). It respects quiet hours and the digest frequency, skips jobs the person already tracks
// or voted down, hides roles that refuse sponsorship for people who need it, and honours "hide jobs older than N days".
//
// WHAT IT NEVER DOES: apply, message an employer, request an introduction, share the profile or change anything on the
// person's behalf. It only reads, scores and notifies the person themselves. The first run for a person is silent (it records what
// already exists), so switching autopilot on never starts with a flood.
//
// The notification names only a job's title, company, place and fit label (the same facts any candidate sees on the public job
// board), never a description, pay estimate, score breakdown or anything from an employer's private brief.
import type { CandidateProfile, FitLabel, Job, JobMatch, User } from '../../shared/types.ts';
import { config } from './config.ts';
import type { Db } from './db.ts';
import { embed } from './embed.ts';
import { visaSignal } from './feed.ts';
import { matchJobs } from './matching.ts';
import { mailEnabled } from './mailer.ts';
import * as repo from './repo.ts';
import { getUserSettings, inQuietHours } from './settings.ts';
import type { UserSettings } from './settings.ts';
import { parse } from './db.ts';
import { uid } from './text.ts';

export interface AutopilotDeps {
  now: () => number;
  match: (db: Db, profile: CandidateProfile, jobs: Job[], votes: Map<string, number>) => Promise<JobMatch[]>;
  emailAvailable: () => boolean;
}

export const defaultDeps: AutopilotDeps = {
  now: Date.now,
  match: (db, profile, jobs, votes) => matchJobs(profile, jobs, { embed: (t) => embed(db, t), votes, min: 50, limit: 60 }),
  emailAvailable: mailEnabled,
};

export interface AutopilotSummary {
  /** people with autopilot on */
  users: number;
  /** grouped notifications written */
  notified: number;
  /** first run for a person: current matches recorded, nothing sent */
  baselined: number;
  /** new matches exist but quiet hours or the digest frequency say wait */
  waiting: number;
  /** people skipped because their profile is less than half complete */
  incomplete: number;
  errors: number;
}

const HOUR = 3_600_000;
/** a little under the nominal period so a run that lands slightly early still counts as due */
const DIGEST_GAP_MS = { daily: 23 * HOUR, weekly: 6.9 * 24 * HOUR } as const;
const FIT_RANK: Record<FitLabel, number> = { Partial: 0, Good: 1, Strong: 2, Excellent: 3 };
const SHOWN = 3;
const MIN_COMPLETENESS = 0.5;

interface State { seen: string[]; lastNotifiedAt: number | null; lastRunAt: number }
const stateKey = (userId: string): string => `autopilot:${userId}`;
const loadState = (db: Db, userId: string): State | null => { const v = db.kvGet(stateKey(userId)); return v ? (JSON.parse(v) as State) : null; };
const saveState = (db: Db, userId: string, s: State): void => db.kvSet(stateKey(userId), JSON.stringify(s));

/** Candidate-visible jobs this person has not hidden for themselves. */
function eligibleJobs(db: Db, userId: string, profile: CandidateProfile, s: UserSettings, now: number): Job[] {
  const tracked = new Set(db.all<{ job_id: string }>('SELECT job_id FROM tracker WHERE user_id = ?', userId).map((r) => r.job_id));
  const cutoff = s.feed.hideOlderThanDays === null ? null : now - s.feed.hideOlderThanDays * 24 * HOUR;
  return repo.allJobs(db).filter((j) => {
    if (tracked.has(j.id)) return false;
    if (cutoff !== null) { const t = Date.parse(j.postedAt); if (Number.isFinite(t) && t < cutoff) return false; }
    return !(profile.needsSponsorship && visaSignal(j) === 'no_sponsor');
  });
}

function compose(user: Pick<User, 'name'>, fresh: JobMatch[]): { subject: string; body: string } {
  const top = fresh.slice(0, SHOWN);
  const lines = top.map((m) => `- ${m.job.title} at ${m.job.company}${m.job.location ? `, ${m.job.location}` : ''} (${m.fit} fit)`).join('\n');
  const more = fresh.length > top.length ? `\n...and ${fresh.length - top.length} more.` : '';
  return {
    subject: `Humpty found ${fresh.length} new role${fresh.length > 1 ? 's' : ''} for you`,
    body: `Hi ${user.name.split(' ')[0] || 'there'},\n\nNew since I last looked:\n${lines}${more}\n\nOpen your matches to see why they fit. Autopilot only looks and tells you; it never applies, messages anyone or shares your profile for you. You can change or switch it off in Settings.`,
  };
}

function deliver(db: Db, user: { id: string; email: string; name: string }, s: UserSettings, fresh: JobMatch[], deps: AutopilotDeps): void {
  const { subject, body } = compose(user, fresh);
  if (s.notifications.channel === 'email' && deps.emailAvailable()) {
    repo.sendMail(db, user.id, user.email, subject, body, 'digest');
    return;
  }
  // in-app only: stored as 'local' so the mailer never tries to send it, even when mail is configured
  db.run('INSERT INTO outbox (id, user_id, to_addr, subject, body, kind, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', uid('mail_'), user.id, user.email, subject, body, 'digest', 'local', new Date(deps.now()).toISOString());
}

async function runOne(db: Db, u: { id: string; email: string; name: string }, s: UserSettings, deps: AutopilotDeps, sum: AutopilotSummary): Promise<void> {
  const row = db.get<{ profile: string }>('SELECT profile FROM candidates WHERE user_id = ?', u.id);
  const profile = row ? parse<CandidateProfile>(row.profile) : null;
  if (!profile || profile.completeness < MIN_COMPLETENESS) { sum.incomplete++; return; }
  const now = deps.now();
  const jobs = eligibleJobs(db, u.id, profile, s, now);
  const votes = new Map(db.all<{ job_id: string; vote: number }>('SELECT job_id, vote FROM job_votes WHERE user_id = ?', u.id).map((v) => [v.job_id, v.vote]));
  const matches = (await deps.match(db, profile, jobs, votes)).filter((m) => FIT_RANK[m.fit] >= FIT_RANK[s.notifications.minFit] && votes.get(m.job.id) !== -1);
  const state = loadState(db, u.id);
  if (!state) { saveState(db, u.id, { seen: matches.map((m) => m.job.id), lastNotifiedAt: null, lastRunAt: now }); sum.baselined++; return; }

  const seen = new Set(state.seen);
  const fresh = matches.filter((m) => !seen.has(m.job.id));
  const open = new Set(jobs.map((j) => j.id));
  const next: State = { seen: [...seen].filter((id) => open.has(id)), lastNotifiedAt: state.lastNotifiedAt, lastRunAt: now };
  const remember = (): void => void next.seen.push(...fresh.map((m) => m.job.id));

  if (fresh.length) {
    const { digest, quietHours } = s.notifications;
    const gap = digest === 'off' ? 0 : DIGEST_GAP_MS[digest];
    if (digest === 'off') remember(); // they asked for no notifications: record quietly so turning it on later does not dump a backlog
    else if (inQuietHours(quietHours, now) || (state.lastNotifiedAt !== null && now - state.lastNotifiedAt < gap)) sum.waiting++; // not marked as seen: it is told later
    else { deliver(db, u, s, fresh, deps); remember(); next.lastNotifiedAt = now; sum.notified++; }
  }
  saveState(db, u.id, next);
}

/** One pass over every person with autopilot on. A failure for one person never stops the others. */
export async function runAutopilot(db: Db, deps: AutopilotDeps = defaultDeps): Promise<AutopilotSummary> {
  const sum: AutopilotSummary = { users: 0, notified: 0, baselined: 0, waiting: 0, incomplete: 0, errors: 0 };
  for (const u of db.all<{ id: string; email: string; name: string }>("SELECT id, email, name FROM users WHERE role = 'candidate' ORDER BY created_at, rowid")) {
    const s = getUserSettings(db, u.id);
    if (!s.autopilot.enabled) continue;
    sum.users++;
    try { await runOne(db, u, s, deps, sum); } catch { sum.errors++; }
  }
  return sum;
}

/** Cheap housekeeping view: counts only, no personal data. */
export function instanceCounts(db: Db): Record<string, number> {
  const n = (sql: string): number => db.get<{ n: number }>(sql)?.n ?? 0;
  return {
    users: n('SELECT COUNT(*) AS n FROM users'), candidates: n('SELECT COUNT(*) AS n FROM candidates'),
    openJobs: n("SELECT COUNT(*) AS n FROM jobs WHERE status = 'open' AND dup_of IS NULL"), signals: n('SELECT COUNT(*) AS n FROM signals'),
    outboxPending: n("SELECT COUNT(*) AS n FROM outbox WHERE status = 'pending'"),
  };
}

const running = new WeakSet<Db>();

/** One scheduled tick: never overlaps itself, never throws. Returns null when a previous run is still going. */
export async function autopilotTick(db: Db, log: (m: string) => void, deps: AutopilotDeps = defaultDeps): Promise<AutopilotSummary | null> {
  if (running.has(db)) return null;
  running.add(db);
  try {
    const sum = await runAutopilot(db, deps);
    const c = instanceCounts(db);
    log(`autopilot: ${sum.users} on, ${sum.notified} notified, ${sum.waiting} waiting, ${sum.baselined} baselined, ${sum.errors} errors | ${Object.entries(c).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    return sum;
  } catch (e) {
    log(`autopilot failed: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  } finally {
    running.delete(db);
  }
}

/** For index.ts: first run a minute after boot (the job scanner gets a head start), then every HD_AUTOPILOT_HOURS. */
export function startAutopilot(db: Db, log: (m: string) => void, deps: AutopilotDeps = defaultDeps): NodeJS.Timeout[] {
  if (!(config.autopilotEveryHours > 0)) return [];
  const tick = (): void => void autopilotTick(db, log, deps);
  return [setTimeout(tick, 60_000), setInterval(tick, config.autopilotEveryHours * HOUR)];
}
