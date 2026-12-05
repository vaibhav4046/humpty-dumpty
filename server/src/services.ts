import { createHmac } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { CandidateProfile, FitLabel, Job, PipelineStage, User } from '../../shared/types.ts';
import { config } from './config.ts';
import type { Db } from './db.ts';
import { draftPitch } from './brain/brief.ts';
import { embed, embedCached } from './embed.ts';
import { logSignal, learnedAdjust } from './learn.ts';
import { guardedFetch, isPrivateIp } from './netguard.ts';
import type { Resolver } from './netguard.ts';
import { matchCandidates, matchJobs } from './matching.ts';
import * as repo from './repo.ts';
import { getUserSettings, inQuietHours } from './settings.ts';
import { hash32, joinList, uid } from './text.ts';
import { VERIFY_FIRST, verifiedCompany } from './pipeline.ts';
import { candidateJobs, deliverNotice, markNotified, notifiable, notifiedSet } from './candidateJobs.ts';
import { mailEnabled } from './mailer.ts';

// ---------------- webhooks (SSRF-guarded) ----------------

/** Early, friendly check (used when a URL is saved). The real protection is guardedFetch, which re-checks at connect time so DNS rebinding cannot swap the address in between. */
export async function isPublicHttpUrl(raw: string, resolve: Resolver = (h) => lookup(h, { all: true })): Promise<boolean> {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host)) return !isPrivateIp(host);
    const addrs = await resolve(host);
    return addrs.length > 0 && addrs.every((a) => !isPrivateIp(a.address));
  } catch {
    return false;
  }
}

/** Waits between delivery attempts: up to 3 retries after the first try. Tests pass zeros. */
export const WEBHOOK_BACKOFF_MS = [1_000, 4_000, 16_000];
const retryable = (status: number): boolean => status >= 500 || status === 408 || status === 429;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** One signed delivery with retries, logged in webhook_deliveries (status delivered / failed / blocked, attempts, last HTTP status or error). */
const KEEP_DELIVERIES = 200;

async function deliverWebhook(db: Db, ownerId: string, h: { id: string; url: string; secret: string }, event: string, body: string, send: typeof guardedFetch, backoffMs: number[]): Promise<void> {
  const id = uid('whd_');
  const now = new Date().toISOString();
  db.run('INSERT INTO webhook_deliveries (id, webhook_id, owner_id, event, status, attempts, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)', id, h.id, ownerId, event, 'pending', now, now);
  // keep the log bounded: the newest KEEP_DELIVERIES per account (the API shows the last 50)
  db.run('DELETE FROM webhook_deliveries WHERE owner_id = ? AND id NOT IN (SELECT id FROM webhook_deliveries WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?)', ownerId, ownerId, KEEP_DELIVERIES);
  const done = (status: string, attempts: number, http: number | null, error: string): void =>
    db.run('UPDATE webhook_deliveries SET status = ?, attempts = ?, http_status = ?, error = ?, updated_at = ? WHERE id = ?', status, attempts, http, error.slice(0, 300), new Date().toISOString(), id);
  if (!(await isPublicHttpUrl(h.url))) return done('blocked', 0, null, 'not a public http(s) address');
  const sig = createHmac('sha256', h.secret).update(body).digest('hex');
  let http: number | null = null;
  let error = '';
  for (let attempt = 1; attempt <= backoffMs.length + 1; attempt++) {
    try {
      const res = await send(h.url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hd-signature': `sha256=${sig}`, 'x-hd-event': event, 'x-hd-delivery': id }, body, redirect: 'manual', signal: AbortSignal.timeout(5000) }); // guardedFetch checks the address again at connect time and never follows a redirect
      void res.body?.cancel();
      http = res.status;
      error = res.ok ? '' : `HTTP ${res.status}`;
      if (res.ok) return done('delivered', attempt, http, '');
      if (!retryable(res.status)) return done('failed', attempt, http, error);
    } catch (e) {
      http = null;
      error = e instanceof Error ? e.message : 'network error';
    }
    if (attempt <= backoffMs.length) await sleep(backoffMs[attempt - 1]);
  }
  done('failed', backoffMs.length + 1, http, error);
}

export async function fireWebhooks(db: Db, ownerId: string, event: string, payload: unknown, send: typeof guardedFetch = guardedFetch, backoffMs: number[] = WEBHOOK_BACKOFF_MS): Promise<void> {
  const hooks = db.all<{ id: string; url: string; secret: string }>('SELECT id, url, secret FROM webhooks WHERE owner_id = ?', ownerId);
  const body = JSON.stringify({ event, at: new Date().toISOString(), data: payload });
  await Promise.all(hooks.map((h) => deliverWebhook(db, ownerId, h, event, body, send, backoffMs).catch(() => undefined))); // never breaks the caller
  if (config.slackWebhook) {
    try {
      if (await isPublicHttpUrl(config.slackWebhook)) {
        void (await send(config.slackWebhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: `Humpty & Dumpty: ${event}` }), redirect: 'manual', signal: AbortSignal.timeout(5000) })).body?.cancel();
      }
    } catch {
      /* best-effort */
    }
  }
}

// ---------------- consent-based introductions ----------------

/** The introduction may not be sent (403): the role is not tied to a company its owner verified. */
export class IntroBlocked extends Error {}

export const SEED_INTRO_DELAY_MS = Number(process.env.HD_SEED_INTRO_MS ?? 4000);

export async function requestIntro(db: Db, owner: User, roleId: string, candidateId: string): Promise<repo.IntroRow> {
  const role = repo.getRole(db, roleId);
  const cand = repo.getCandidateRecord(db, candidateId);
  if (!role || role.ownerId !== owner.id) throw new Error('role not found');
  if (!cand) throw new Error('candidate not found');
  const existing = repo.getIntro(db, roleId, candidateId);
  if (existing) return existing;
  const isReal = !!cand.userId;
  // a real person is only ever contacted under a company name the employer has proved they control; demo people need no proof
  if (isReal && !verifiedCompany(db, role)) throw new IntroBlocked(VERIFY_FIRST);
  const pitch = role.brief.pitch || draftPitch(role.brief, role.company);
  // simulated Humpty for seeded demo people decides after a short delay; real candidates decide themselves
  const decideAt = isReal ? null : Date.now() + SEED_INTRO_DELAY_MS + (hash32(candidateId) % 2000);
  const intro = repo.createIntro(db, roleId, candidateId, pitch, decideAt);
  repo.setStage(db, roleId, candidateId, 'intro_requested');
  if (isReal && cand.email) {
    repo.sendMail(db, cand.userId, cand.email, `Dumpty has an introduction for you: ${role.title} at ${role.company}`,
      `Humpty here. ${role.company} (a verified company) would like to meet you for a ${role.title} role.\n\nWhat they said:\n${pitch}\n\nOpen Humpty's intros to say yes or no. Nothing about you is shared unless you say yes.`, 'pitch');
  }
  void fireWebhooks(db, owner.id, 'intro.requested', { roleId, candidateId });
  return intro;
}

export async function decideIntro(db: Db, intro: repo.IntroRow, accept: boolean, log = true): Promise<void> {
  if (intro.status !== 'requested') return;
  const role = repo.getRole(db, intro.roleId);
  const cand = repo.getCandidateRecord(db, intro.candidateId);
  if (!role || !cand) return;
  const owner = db.get<{ id: string; email: string; name: string }>('SELECT id, email, name FROM users WHERE id = ?', role.ownerId);
  repo.setIntroStatus(db, intro.id, accept ? 'accepted' : 'declined');
  if (log && cand.userId) logSignal(db, { userId: cand.userId, kind: accept ? 'intro_accepted' : 'intro_declined', subjectId: intro.roleId });
  const book = role.schedulingUrl ? `\n\nBook a time: ${role.schedulingUrl}` : '';
  if (accept) {
    repo.setStage(db, intro.roleId, intro.candidateId, 'intro_made');
    if (owner) {
      const contact = cand.email ?? `${cand.name.toLowerCase().replace(/\s+/g, '.')}@demo.invalid (simulated demo candidate)`;
      repo.sendMail(db, owner.id, owner.email, `Introduction: ${cand.name} <> ${role.company}`,
        `Dumpty here. ${cand.name} said yes.\n\n${cand.profile.headline}\nSkills: ${joinList(cand.profile.skills, 6)}\nContact: ${contact}\n\nFrom here it is yours: book a call and run whatever process works for you.${book}`, 'intro');
      if (cand.userId && cand.email) {
        repo.sendMail(db, cand.userId, cand.email, `You are connected with ${role.company}`, `Humpty here. I have shared your details with ${owner.name} at ${role.company}. Good luck!${book}`, 'intro');
      }
      void fireWebhooks(db, owner.id, 'intro.accepted', { roleId: intro.roleId, candidateId: intro.candidateId });
    }
  } else {
    repo.setStage(db, intro.roleId, intro.candidateId, 'archived', 'candidate declined intro');
    if (owner) {
      repo.sendMail(db, owner.id, owner.email, `${cand.name} passed on ${role.title}`, 'Dumpty here. The candidate is not interested right now. No contact details were shared.', 'decline');
      void fireWebhooks(db, owner.id, 'intro.declined', { roleId: intro.roleId, candidateId: intro.candidateId });
    }
  }
}

/** A candidate applies to a directly listed role. Applying is the consent, so contact details are shared at once. */
export async function expressInterest(db: Db, user: User, jobId: string): Promise<{ status: repo.IntroRow['status']; company: string }> {
  const job = repo.getJob(db, jobId);
  const role = job?.source === 'company' ? repo.getRole(db, jobId.slice(3)) : undefined;
  if (!job || !role || !role.listed) throw new Error('this role is not open for direct applications');
  const cand = repo.getOrCreateCandidate(db, user);
  const existing = repo.getIntro(db, role.id, cand.id);
  if (existing) return { status: existing.status, company: role.company };
  const intro = repo.createIntro(db, role.id, cand.id, 'Applied through Humpty (candidate-initiated).', null);
  repo.setStage(db, role.id, cand.id, 'intro_requested');
  await decideIntro(db, intro, true, false);
  logSignal(db, { userId: user.id, kind: 'apply', subjectId: jobId });
  return { status: 'accepted', company: role.company };
}

/** Simulated-candidate decisions: active people say yes more often. Deterministic per candidate+role. */
export async function processDueIntros(db: Db, now = Date.now()): Promise<number> {
  const due = repo.dueIntros(db, now);
  for (const i of due) {
    const cand = repo.getCandidateRecord(db, i.candidateId);
    const h = hash32(`${i.candidateId}${i.roleId}`) % 100;
    const yes = cand?.profile.openness === 'active' ? h < 80 : h < 50;
    await decideIntro(db, i, yes);
  }
  return due.length;
}

// ---------------- digests ----------------

function sentSet(db: Db, key: string): Set<string> {
  const v = db.kvGet(key);
  return new Set(v ? (JSON.parse(v) as string[]) : []);
}

const HOUR_MS = 3_600_000;
/** Least time between two scheduled digests. A little under a day / a week, so a daily timer that fires a few minutes early still sends. */
const DIGEST_GAP_MS = { daily: 23 * HOUR_MS, weekly: 6.9 * 24 * HOUR_MS } as const;

/** May a scheduled digest go out now? `off` never; otherwise only when the gap since the last one sent (kv `lastKey`) has passed. */
function digestDue(db: Db, digest: 'off' | 'daily' | 'weekly', lastKey: string, now: number): boolean {
  if (digest === 'off') return false;
  return now - Number(db.kvGet(lastKey) ?? 0) >= DIGEST_GAP_MS[digest];
}

export async function runCandidateDigest(db: Db, user: User, force = false, now = Date.now()): Promise<number> {
  const cand = repo.getOrCreateCandidate(db, user);
  if (cand.profile.completeness < 0.5) return 0;
  const s = getUserSettings(db, user.id);
  // with autopilot on, autopilot is the one notification path; the digest only runs when asked for ("send me one now")
  if (!force && s.autopilot.enabled) return 0;
  const lastKey = `digest_last:${user.id}`;
  if (!force && (!digestDue(db, s.notifications.digest, lastKey, now) || inQuietHours(s.notifications.quietHours, now))) return 0;
  const sent = notifiedSet(db, user.id);
  // the same filter autopilot uses: no voted-down, tracked, too-old or sponsorship-refusing jobs, and the person's minimum fit
  const { jobs, votes } = candidateJobs(db, user.id, cand.profile, s, now);
  const ms = await matchJobs(cand.profile, jobs, { embed: (t) => embed(db, t), embedDoc: (t) => embedCached(db, t), votes, learned: learnedAdjust(db, user.id), min: 60, limit: 20 });
  const fresh = notifiable(ms, votes, s.notifications.minFit).filter((m) => force || !sent.has(m.job.id)).slice(0, 3);
  if (!fresh.length) return 0;
  const lines = fresh.map((m) => `- ${m.job.title} at ${m.job.company} (${m.fit}, ${m.score}%): ${m.reasons[0] ?? ''}`).join('\n');
  deliverNotice(db, user, s, `Humpty found ${fresh.length} role${fresh.length > 1 ? 's' : ''} worth your time`, `Hi ${user.name.split(' ')[0]},\n\n${lines}\n\nOpen your matches to say yes or no. I get sharper with every answer.`, mailEnabled(), now);
  markNotified(db, user.id, fresh.map((m) => m.job.id));
  db.kvSet(lastKey, String(now));
  return fresh.length;
}

const FIT_RANK: Record<FitLabel, number> = { Partial: 0, Good: 1, Strong: 2, Excellent: 3 };

export async function runRoleDigest(db: Db, owner: User, roleId: string, force = false, now = Date.now()): Promise<number> {
  const role = repo.getRole(db, roleId);
  if (!role || role.brief.completeness < 0.5) return 0;
  const { digest, minFit } = getUserSettings(db, owner.id).notifications;
  const lastKey = `digest_last_role:${roleId}`; // per role: two roles of one owner each keep their own rhythm
  if (!force && !digestDue(db, digest, lastKey, now)) return 0;
  const key = `digest_cands:${roleId}`;
  const sent = sentSet(db, key);
  const res = await searchForRole(db, roleId);
  const fresh = res.filter((c) => (force || !sent.has(c.candidateId)) && FIT_RANK[c.fit] >= FIT_RANK[minFit]).slice(0, 3);
  if (!fresh.length) return 0;
  const lines = fresh.map((c) => `- ${c.name}: ${c.fit} fit. ${c.summary}`).join('\n');
  repo.sendMail(db, owner.id, owner.email, `Dumpty found ${fresh.length} candidate${fresh.length > 1 ? 's' : ''} for ${role.title}`, `Hello ${owner.name.split(' ')[0]},\n\n${lines}\n\nOpen the role to save, pass or request an introduction.`, 'digest');
  db.kvSet(key, JSON.stringify([...sent, ...fresh.map((c) => c.candidateId)]));
  db.kvSet(lastKey, String(now));
  return fresh.length;
}

export async function runAllDigests(db: Db): Promise<{ candidates: number; roles: number }> {
  let candidates = 0;
  let roles = 0;
  for (const u of db.all<{ id: string; email: string; name: string; role: string }>("SELECT id, email, name, role FROM users WHERE role = 'candidate'")) {
    candidates += await runCandidateDigest(db, { id: u.id, email: u.email, name: u.name, role: 'candidate' });
  }
  for (const r of db.all<{ id: string; owner_id: string }>('SELECT id, owner_id FROM roles')) {
    const o = db.get<{ id: string; email: string; name: string }>('SELECT id, email, name FROM users WHERE id = ?', r.owner_id);
    if (o) roles += await runRoleDigest(db, { id: o.id, email: o.email, name: o.name, role: 'company' }, r.id);
  }
  return { candidates, roles };
}

// ---------------- search / salary ----------------

export async function searchForRole(db: Db, roleId: string) {
  const role = repo.getRole(db, roleId);
  if (!role) return [];
  const pipeline = repo.pipelineFor(db, roleId);
  const stages = new Map<string, PipelineStage>(pipeline.map((p) => [p.candidateId, p.stage]));
  const recs = repo.candidateRecords(db, stages);
  const fb = repo.feedbackFor(db, roleId);
  const byId = new Map(recs.map((r) => [r.id, r.profile]));
  const feedback = fb.flatMap((f) => { const p = byId.get(f.candidateId); return p ? [{ candidate: p as CandidateProfile, action: f.action }] : []; });
  return matchCandidates(role.brief, recs, {
    embed: (t) => embed(db, t), embedDoc: (t) => embedCached(db, t), feedback, blind: role.blind, reveal: consentedIds(db, roleId), exclude: excludedNames(db, roleId), min: 38, limit: 40,
  });
}

/** Candidates who said yes (even if they later withdrew, the details were shared): their names may show in blind mode. */
export function consentedIds(db: Db, roleId: string): Set<string> {
  return new Set(db.all<{ candidate_id: string }>("SELECT candidate_id FROM intros WHERE role_id = ? AND status IN ('accepted', 'withdrawn')", roleId).map((r) => r.candidate_id));
}

export function excludedNames(db: Db, roleId: string): Set<string> {
  return new Set(JSON.parse(db.kvGet(`exclude:${roleId}`) ?? '[]') as string[]);
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo));
}

export interface SalaryBenchmark { n: number; currency: string; p25: number; median: number; p75: number; basis: string }

export function salaryBenchmark(jobs: Job[], profile: Pick<CandidateProfile, 'currentTitle' | 'seniority' | 'skills' | 'location' | 'currency'>): SalaryBenchmark | null {
  const cur = profile.currency;
  const withPay = jobs.filter((j) => j.salaryMin && j.salaryMax && j.currency === cur);
  const skillSet = new Set(profile.skills.map((s) => s.toLowerCase()));
  const scored = (strict: boolean) =>
    withPay.filter((j) => (!strict || j.seniority === profile.seniority) && j.skills.some((s) => skillSet.has(s.toLowerCase())));
  let pool = scored(true);
  let basis = `${profile.seniority}-level roles sharing your skills`;
  if (pool.length < 3) { pool = scored(false); basis = 'roles sharing your skills (any level)'; }
  if (pool.length < 3) { pool = withPay.filter((j) => j.seniority === profile.seniority); basis = `${profile.seniority}-level roles in ${cur}`; }
  if (pool.length < 2) return null;
  const mids = pool.map((j) => ((j.salaryMin as number) + (j.salaryMax as number)) / 2).sort((a, b) => a - b);
  return { n: pool.length, currency: cur, p25: percentile(mids, 0.25), median: percentile(mids, 0.5), p75: percentile(mids, 0.75), basis: `${basis} from the job corpus (${pool.length} postings; directional, not a market survey)` };
}
