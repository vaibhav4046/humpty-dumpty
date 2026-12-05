// Autopilot: a scheduled job that keeps each opted-in person's matches fresh and tells them, at most once per run, when new
// good matches appear.
//
// WHAT IT DOES: for every candidate who switched autopilot on and has a profile that is at least half complete, it re-matches
// the profile against the open jobs, finds matches at or above the person's minimum fit that it has not told them about yet,
// and writes ONE grouped notification (an entry in their in-app outbox; an email only when the server has mail configured AND
// the person chose the email channel). It respects quiet hours and the digest frequency, skips jobs the person already tracks
// or voted down, hides roles that refuse sponsorship for people who need it, and honours "hide jobs older than N days". The
// filter and the "already told" list are shared with the scheduled digest (candidateJobs.ts), and while autopilot is on the
// digest stays quiet, so one job is never announced twice.
//
// OPT-IN EXTRAS (Settings): checkLiveness = check (cached, public pages only) that a top match is still open before telling;
// tailorTop = pre-draft a tailored CV and cover letter for up to 3 top new matches (saved as drafts to review, DAILY_DRAFT_CAP a
// day); autoTrackSaved = put jobs the person liked on their tracker as "saved". For everyone, a follow-up date on the tracker
// that passes produces one reminder with a follow-up message the person can send THEMSELVES.
//
// WHAT IT NEVER DOES: apply, message an employer, request an introduction or share the profile. It only reads, scores, drafts for
// review and notifies the person themselves. The first run for a person is silent (it records what already exists), so
// switching autopilot on never starts with a flood.
//
// The notification names only a job's title, company, place and fit label (the same facts any candidate sees on the public job
// board), never a description, pay estimate, score breakdown or anything from an employer's private brief.
import type { CandidateProfile, Job, JobMatch, User } from '../../shared/types.ts';
import { candidateJobs, deliverNotice, markNotified, notifiable, notifiedSet } from './candidateJobs.ts';
import { config } from './config.ts';
import type { Db } from './db.ts';
import { parse } from './db.ts';
import { countDrafts, draftsLeftToday, saveDraft } from './drafts.ts';
import { embed, embedCached } from './embed.ts';
import { mailEnabled } from './mailer.ts';
import { matchJobs } from './matching.ts';
import { checkPosting } from './postings.ts';
import type { PostingState } from './postings.ts';
import { toolDeps } from './routes/candidate-tools.ts';
import { getUserSettings, inQuietHours } from './settings.ts';
import type { UserSettings } from './settings.ts';
import { tailor } from './tailor.ts';
import type { DraftFn } from './tailor.ts';
import { dueFollowUps, followUpDraft, markNudged, saveTracker } from './tracker.ts';
import { llmFor } from './userllm.ts';

export interface AutopilotDeps {
  now: () => number;
  match: (db: Db, profile: CandidateProfile, jobs: Job[], votes: Map<string, number>) => Promise<JobMatch[]>;
  emailAvailable: () => boolean;
  /** is the posting still open? Cached in postings.ts; only public addresses are ever contacted */
  posting: (db: Db, job: Job) => Promise<PostingState>;
  /** the person's model for phrasing a cover letter, or null for the rule-based draft */
  draft: (db: Db, userId: string) => DraftFn | null;
}

export const defaultDeps: AutopilotDeps = {
  now: Date.now,
  match: (db, profile, jobs, votes) => matchJobs(profile, jobs, { embed: (t) => embed(db, t), embedDoc: (t) => embedCached(db, t), votes, min: 50, limit: 60 }),
  emailAvailable: mailEnabled,
  posting: async (db, job) => (await checkPosting(db, { job }, { http: toolDeps.http, guard: toolDeps.guard })).state,
  draft: (db, userId) => toolDeps.draft(llmFor(db, userId)),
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
  /** new matches dropped because their posting turned out closed */
  closed: number;
  /** tailored drafts prepared for review (never sent) */
  drafted: number;
  /** follow-up reminders written */
  nudged: number;
  errors: number;
}

const HOUR = 3_600_000;
/** a little under the nominal period so a run that lands slightly early still counts as due */
const DIGEST_GAP_MS = { daily: 23 * HOUR, weekly: 6.9 * 24 * HOUR } as const;
const SHOWN = 3;
const MIN_COMPLETENESS = 0.5;
/** at most this many new matches get a liveness check per run (each answer is cached for hours) */
const LIVENESS_CHECKS = 6;

interface State { seen: string[]; lastNotifiedAt: number | null; lastRunAt: number }
const stateKey = (userId: string): string => `autopilot:${userId}`;
const loadState = (db: Db, userId: string): State | null => { const v = db.kvGet(stateKey(userId)); return v ? (JSON.parse(v) as State) : null; };
const saveState = (db: Db, userId: string, s: State): void => db.kvSet(stateKey(userId), JSON.stringify(s));

function compose(user: Pick<User, 'name'>, fresh: JobMatch[], drafted: string[]): { subject: string; body: string } {
  const top = fresh.slice(0, SHOWN);
  const lines = top.map((m) => `- ${m.job.title} at ${m.job.company}${m.job.location ? `, ${m.job.location}` : ''} (${m.fit} fit)`).join('\n');
  const more = fresh.length > top.length ? `\n...and ${fresh.length - top.length} more.` : '';
  const drafts = drafted.length ? `\n\nI drafted a tailored CV and cover letter for: ${drafted.join('; ')}. They are under Apply tools > Drafts for you to read and correct. Nothing was sent or submitted.` : '';
  return {
    subject: `Humpty found ${fresh.length} new role${fresh.length > 1 ? 's' : ''} for you`,
    body: `Hi ${user.name.split(' ')[0] || 'there'},\n\nNew since I last looked:\n${lines}${more}${drafts}\n\nOpen your matches to see why they fit. Autopilot only looks, drafts for you to review and tells you; it never applies, messages anyone or shares your profile for you. You can change or switch it off in Settings.`,
  };
}

/** Drop new matches whose posting is closed. Unknown stays in (only a clear "closed" removes a role). */
async function dropClosed(db: Db, fresh: JobMatch[], deps: AutopilotDeps): Promise<{ open: JobMatch[]; closed: JobMatch[] }> {
  const closed: JobMatch[] = [];
  for (const m of fresh.slice(0, LIVENESS_CHECKS)) {
    try { if ((await deps.posting(db, m.job)) === 'closed') closed.push(m); } catch { /* a failed check never hides a role */ }
  }
  return { open: fresh.filter((m) => !closed.includes(m)), closed };
}

/** Pre-draft up to `tailorTop` applications (within the daily cap). Returns "Title at Company" for each draft saved. */
async function draftTop(db: Db, u: { id: string; name: string }, profile: CandidateProfile, s: UserSettings, fresh: JobMatch[], deps: AutopilotDeps, now: number): Promise<string[]> {
  const n = Math.min(s.autopilot.tailorTop, draftsLeftToday(db, u.id, now), fresh.length);
  if (n <= 0 || (!profile.currentTitle && !profile.skills.length)) return [];
  const done: string[] = [];
  for (const m of fresh.slice(0, n)) {
    try {
      saveDraft(db, u.id, m.job, await tailor({ profile, name: u.name, job: m.job, draft: deps.draft(db, u.id) }), now);
      done.push(`${m.job.title} at ${m.job.company}`);
    } catch { /* one failed draft never stops the notification */ }
  }
  countDrafts(db, u.id, done.length, now);
  return done;
}

/** autoTrackSaved: jobs the person liked go on their tracker as "saved" (only adds; never changes an existing entry). */
function trackLiked(db: Db, userId: string, now: number): void {
  const liked = db.all<{ job_id: string }>('SELECT v.job_id FROM job_votes v LEFT JOIN tracker t ON t.user_id = v.user_id AND t.job_id = v.job_id WHERE v.user_id = ? AND v.vote = 1 AND t.id IS NULL', userId);
  for (const { job_id } of liked) saveTracker(db, userId, job_id, { status: 'saved' }, now);
}

async function runOne(db: Db, u: { id: string; email: string; name: string }, s: UserSettings, deps: AutopilotDeps, sum: AutopilotSummary): Promise<void> {
  const row = db.get<{ profile: string }>('SELECT profile FROM candidates WHERE user_id = ?', u.id);
  const profile = row ? parse<CandidateProfile>(row.profile) : null;
  if (!profile || profile.completeness < MIN_COMPLETENESS) { sum.incomplete++; return; }
  const now = deps.now();
  if (s.autopilot.autoTrackSaved) trackLiked(db, u.id, now);
  const { jobs, votes } = candidateJobs(db, u.id, profile, s, now);
  const matches = notifiable(await deps.match(db, profile, jobs, votes), votes, s.notifications.minFit);
  const state = loadState(db, u.id);
  if (!state) { saveState(db, u.id, { seen: matches.map((m) => m.job.id), lastNotifiedAt: null, lastRunAt: now }); sum.baselined++; return; }

  const seen = new Set(state.seen);
  const told = notifiedSet(db, u.id); // also covers jobs the digest already announced
  let fresh = matches.filter((m) => !seen.has(m.job.id) && !told.has(m.job.id));
  const open = new Set(jobs.map((j) => j.id));
  const next: State = { seen: [...seen].filter((id) => open.has(id)), lastNotifiedAt: state.lastNotifiedAt, lastRunAt: now };
  const remember = (ms: JobMatch[]): void => void next.seen.push(...ms.map((m) => m.job.id));

  if (fresh.length) {
    const { digest, quietHours } = s.notifications;
    const gap = digest === 'off' ? 0 : DIGEST_GAP_MS[digest];
    if (digest === 'off') remember(fresh); // they asked for no notifications: record quietly so turning it on later does not dump a backlog
    else if (inQuietHours(quietHours, now) || (state.lastNotifiedAt !== null && now - state.lastNotifiedAt < gap)) sum.waiting++; // not marked as seen: it is told later
    else {
      if (s.autopilot.checkLiveness) {
        const r = await dropClosed(db, fresh, deps);
        remember(r.closed); // a closed role is never announced
        sum.closed += r.closed.length;
        fresh = r.open;
      }
      if (fresh.length) {
        const drafted = await draftTop(db, u, profile, s, fresh, deps, now);
        sum.drafted += drafted.length;
        const { subject, body } = compose(u, fresh, drafted);
        deliverNotice(db, u, s, subject, body, deps.emailAvailable(), now);
        markNotified(db, u.id, fresh.map((m) => m.job.id));
        remember(fresh); next.lastNotifiedAt = now; sum.notified++;
      }
    }
  }
  saveState(db, u.id, next);
}

/**
 * Follow-up reminders for one person: every tracked application whose follow-up date has passed, in one message, each with a
 * draft the person can send themselves. Waits out quiet hours; respects the channel. Runs whether or not autopilot is on, because
 * the date is the person's own reminder (set when they marked a job applied, editable and clearable in the tracker).
 */
function nudgeOne(db: Db, u: { id: string; email: string; name: string }, s: UserSettings, deps: AutopilotDeps, sum: AutopilotSummary): void {
  const now = deps.now();
  const due = dueFollowUps(db, u.id, now);
  if (!due.length || inQuietHours(s.notifications.quietHours, now)) return;
  const parts = due.map((d) => `${d.job.title} at ${d.job.company}\nA follow-up you could send (copy, edit, send it yourself):\n\n${followUpDraft(d.job, u.name, d.appliedAt)}`);
  const subject = due.length === 1 ? `Time to follow up: ${due[0].job.title} at ${due[0].job.company}` : `Time to follow up on ${due.length} applications`;
  const body = `Hi ${u.name.split(' ')[0] || 'there'},\n\nThe follow-up date you have on your tracker has passed for:\n\n${parts.join('\n\n---\n\n')}\n\nHumpty never sends this for you. Change or clear the date in your tracker.`;
  deliverNotice(db, u, s, subject, body, deps.emailAvailable(), now, 'system');
  markNudged(db, u.id, due.map((d) => d.jobId), now);
  sum.nudged++;
}

/** One pass over every candidate: follow-up reminders for anyone due, matches for people with autopilot on. One failure never stops the others. */
export async function runAutopilot(db: Db, deps: AutopilotDeps = defaultDeps): Promise<AutopilotSummary> {
  const sum: AutopilotSummary = { users: 0, notified: 0, baselined: 0, waiting: 0, incomplete: 0, closed: 0, drafted: 0, nudged: 0, errors: 0 };
  for (const u of db.all<{ id: string; email: string; name: string }>("SELECT id, email, name FROM users WHERE role = 'candidate' ORDER BY created_at, rowid")) {
    const s = getUserSettings(db, u.id);
    try { nudgeOne(db, u, s, deps, sum); } catch { sum.errors++; }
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
    log(`autopilot: ${sum.users} on, ${sum.notified} notified, ${sum.waiting} waiting, ${sum.baselined} baselined, ${sum.closed} closed, ${sum.drafted} drafted, ${sum.nudged} nudged, ${sum.errors} errors | ${Object.entries(c).map(([k, v]) => `${k} ${v}`).join(', ')}`);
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
