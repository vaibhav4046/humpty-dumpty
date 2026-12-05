// One notification path (digest + autopilot share a filter and never double-notify), posting checks, pre-drafted applications,
// liked jobs on the tracker, and follow-up reminders.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { CandidateProfile, Job, User } from '../../shared/types.ts';
import { runAutopilot } from './autopilot.ts';
import type { AutopilotDeps } from './autopilot.ts';
import { createUser } from './auth.ts';
import { emptyProfile } from './brain/profile.ts';
import { openDb } from './db.ts';
import type { Db } from './db.ts';
import { DAILY_DRAFT_CAP, listDrafts } from './drafts.ts';
import { matchJobs } from './matching.ts';
import * as repo from './repo.ts';
import { runCandidateDigest } from './services.ts';
import { patchUserSettings } from './settings.ts';
import type { UserSettingsPatch } from './settings.ts';
import { listTracker, saveTracker } from './tracker.ts';

process.env.HD_LLM = 'off';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 11, 4, 12, 0);

const profile: CandidateProfile = {
  ...emptyProfile(), headline: 'Frontend engineer', currentTitle: 'Frontend Engineer', yearsExperience: 6, seniority: 'senior',
  skills: ['TypeScript', 'React', 'Node.js', 'GraphQL'], location: 'London', remotePref: 'remote', goals: ['product engineering'], completeness: 0.8,
};
const GOOD = ['TypeScript', 'React', 'Node.js', 'GraphQL'];
const job = (id: string, over: Partial<Job> = {}): Job => ({
  id, company: `Co ${id}`, title: `Role ${id}`, description: 'Build the product.', skills: GOOD, seniority: 'senior', location: 'Remote (UK)', remote: 'remote',
  salaryMin: 90000, salaryMax: 120000, currency: 'GBP', source: 'seed', url: '', postedAt: new Date(T0 - 3 * DAY).toISOString(), ...over,
});

function setup(patch: UserSettingsPatch = {}): { db: Db; user: User } {
  const db = openDb(':memory:');
  const user = createUser(db, 'sam@mail.test', 'Sam Rivera', 'candidate', 'correct horse');
  repo.getOrCreateCandidate(db, user);
  repo.saveProfile(db, user.id, profile);
  patchUserSettings(db, user.id, patch, { emailAvailable: false });
  return { db, user };
}
function clock(over: Partial<AutopilotDeps> = {}): { deps: AutopilotDeps; set: (t: number) => void } {
  let t = T0;
  const deps: AutopilotDeps = {
    now: () => t, match: (_db, p, jobs, votes) => matchJobs(p, jobs, { votes, min: 0, limit: 60 }), emailAvailable: () => false,
    posting: async () => 'unknown', draft: () => null, ...over,
  };
  return { deps, set: (x) => { t = x; } };
}
const outbox = (db: Db, userId: string) => db.all<{ subject: string; body: string; kind: string; status: string }>('SELECT subject, body, kind, status FROM outbox WHERE user_id = ? ORDER BY rowid', userId);

test('regression: a job the candidate voted down never comes back in the digest (nor a tracked or no-sponsor one)', async () => {
  const { db, user } = setup();
  repo.saveProfile(db, user.id, { ...profile, needsSponsorship: true });
  for (const id of ['down', 'tracked', 'nosponsor', 'ok']) repo.upsertJob(db, job(id, id === 'nosponsor' ? { description: 'We are unable to sponsor visas for this role.' } : {}));
  db.run('INSERT INTO job_votes (user_id, job_id, vote) VALUES (?, ?, -1)', user.id, 'down');
  saveTracker(db, user.id, 'tracked', { status: 'saved' }, T0);
  assert.ok((await runCandidateDigest(db, user, false, T0)) > 0);
  const body = outbox(db, user.id).map((m) => m.body).join('\n');
  assert.match(body, /Role ok/);
  for (const id of ['down', 'tracked', 'nosponsor']) assert.doesNotMatch(body, new RegExp(`Role ${id}\\b`), `${id} must not be in the digest`);
  assert.equal(outbox(db, user.id)[0].status, 'local', 'in-app channel: stored locally, never queued for email');
});

test('digest respects quiet hours and minFit', async () => {
  const { db, user } = setup({ notifications: { quietHours: { enabled: true, start: '11:00', end: '13:00', timezone: 'UTC' } } });
  repo.upsertJob(db, job('ok'));
  assert.equal(await runCandidateDigest(db, user, false, T0), 0, 'inside quiet hours: wait');
  assert.ok((await runCandidateDigest(db, user, false, T0 + 2 * HOUR)) > 0, 'after quiet hours: sends');
  const weak = setup({ notifications: { minFit: 'Excellent' } });
  repo.upsertJob(weak.db, job('meh', { skills: ['TypeScript', 'Cobol', 'Fortran', 'SAP'], seniority: 'junior' }));
  assert.equal(await runCandidateDigest(weak.db, weak.user, false, T0), 0, 'below the minimum fit: nothing');
});

test('regression: digest and autopilot never both announce the same job', async () => {
  // autopilot on: the scheduled digest stays quiet
  const on = setup({ autopilot: { enabled: true } });
  repo.upsertJob(on.db, job('a'));
  assert.equal(await runCandidateDigest(on.db, on.user, false, T0), 0, 'autopilot on: no scheduled digest');
  // a job the digest announced is not announced again by autopilot later
  const { db, user } = setup({ autopilot: { enabled: true } });
  const c = clock();
  await runAutopilot(db, c.deps); // autopilot's silent first run: nothing exists yet
  patchUserSettings(db, user.id, { autopilot: { enabled: false } }, { emailAvailable: false });
  repo.upsertJob(db, job('old'));
  assert.ok((await runCandidateDigest(db, user, false, T0 + HOUR)) > 0, 'autopilot off: the digest announces "old"');
  patchUserSettings(db, user.id, { autopilot: { enabled: true } }, { emailAvailable: false });
  repo.upsertJob(db, job('new'));
  c.set(T0 + 30 * HOUR);
  const s = await runAutopilot(db, c.deps);
  assert.equal(s.notified, 1);
  const last = outbox(db, user.id).at(-1)!.body;
  assert.match(last, /Role new\b/);
  assert.doesNotMatch(last, /Role old\b/, 'already told by the digest');
});

test('checkLiveness: a closed posting is dropped before notifying and never announced', async () => {
  const { db, user } = setup({ autopilot: { enabled: true, checkLiveness: true } });
  const c = clock({ posting: async (_db, j) => (j.id === 'gone' ? 'closed' : 'unknown') });
  await runAutopilot(db, c.deps);
  repo.upsertJob(db, job('gone'));
  repo.upsertJob(db, job('live'));
  c.set(T0 + HOUR);
  const s = await runAutopilot(db, c.deps);
  assert.equal(s.closed, 1);
  const body = outbox(db, user.id).at(-1)!.body;
  assert.match(body, /Role live/);
  assert.doesNotMatch(body, /Role gone/);
  // switched off: no check at all
  const off = setup({ autopilot: { enabled: true, checkLiveness: false } });
  let calls = 0;
  const c2 = clock({ posting: async () => { calls++; return 'closed'; } });
  await runAutopilot(off.db, c2.deps);
  repo.upsertJob(off.db, job('x'));
  c2.set(T0 + HOUR);
  assert.equal((await runAutopilot(off.db, c2.deps)).notified, 1);
  assert.equal(calls, 0);
});

test('tailorTop: drafts the top new matches for review (never sent), within the daily cap', async () => {
  const { db, user } = setup({ autopilot: { enabled: true, tailorTop: 3 } });
  const c = clock();
  await runAutopilot(db, c.deps);
  for (const id of ['d1', 'd2']) repo.upsertJob(db, job(id));
  c.set(T0 + HOUR);
  assert.equal((await runAutopilot(db, c.deps)).drafted, 2);
  const drafts = listDrafts(db, user.id);
  assert.equal(drafts.length, 2);
  assert.match(drafts[0].cv, /SAM RIVERA/);
  assert.match(drafts[0].notice, /Draft only/);
  assert.match(outbox(db, user.id).at(-1)!.body, /Nothing was sent or submitted/);
  assert.equal(db.all("SELECT id FROM outbox WHERE to_addr <> 'sam@mail.test'").length, 0, 'nothing addressed to anyone else');
  // the cap: 3 a day in total
  for (const id of ['d3', 'd4', 'd5']) repo.upsertJob(db, job(id));
  c.set(T0 + 25 * HOUR); // next UTC day? T0 is 12:00, +25h is the next day: fresh cap
  const s = await runAutopilot(db, c.deps);
  assert.equal(s.drafted, DAILY_DRAFT_CAP);
  for (const id of ['d6', 'd7']) repo.upsertJob(db, job(id));
  c.set(T0 + 49 * HOUR + 1);
  assert.ok((await runAutopilot(db, c.deps)).drafted <= DAILY_DRAFT_CAP);
});

test('tailorTop: the daily cap holds within one day', async () => {
  const { db, user } = setup({ autopilot: { enabled: true, tailorTop: 3 }, notifications: { digest: 'daily' } });
  const c = clock();
  await runAutopilot(db, c.deps);
  for (const id of ['a1', 'a2', 'a3']) repo.upsertJob(db, job(id));
  c.set(T0 + HOUR);
  assert.equal((await runAutopilot(db, c.deps)).drafted, 3);
  db.run('DELETE FROM kv WHERE k = ?', `autopilot:${user.id}`);
  c.set(T0 + 2 * HOUR);
  await runAutopilot(db, c.deps);
  repo.upsertJob(db, job('a4'));
  c.set(T0 + 3 * HOUR);
  assert.equal((await runAutopilot(db, c.deps)).drafted, 0, 'cap reached for today');
});

test('autoTrackSaved: liked jobs land on the tracker as saved; off by default', async () => {
  const { db, user } = setup({ autopilot: { enabled: true } });
  repo.upsertJob(db, job('liked'));
  db.run('INSERT INTO job_votes (user_id, job_id, vote) VALUES (?, ?, 1)', user.id, 'liked');
  await runAutopilot(db, clock().deps);
  assert.equal(listTracker(db, user.id).length, 0);
  patchUserSettings(db, user.id, { autopilot: { autoTrackSaved: true } }, { emailAvailable: false });
  await runAutopilot(db, clock().deps);
  const t = listTracker(db, user.id);
  assert.deepEqual(t.map((i) => [i.job.id, i.status]), [['liked', 'saved']]);
});

test('follow-up: applied sets a 7-day reminder; once due, ONE nudge with a follow-up draft to the candidate only', async () => {
  const { db, user } = setup();
  repo.upsertJob(db, job('app'));
  saveTracker(db, user.id, 'app', { status: 'applied' }, T0);
  const [item] = listTracker(db, user.id, T0);
  assert.equal(item.appliedAt, new Date(T0).toISOString());
  assert.equal(item.nextActionAt, new Date(T0 + 7 * DAY).toISOString());
  assert.equal(item.followUpDue, false);
  const c = clock();
  c.set(T0 + 6 * DAY);
  assert.equal((await runAutopilot(db, c.deps)).nudged, 0, 'not due yet');
  c.set(T0 + 7 * DAY + HOUR);
  assert.equal((await runAutopilot(db, c.deps)).nudged, 1, 'due: reminded even with autopilot off (it is their own date)');
  const m = outbox(db, user.id).at(-1)!;
  assert.match(m.subject, /follow up/i);
  assert.match(m.body, /I applied for the Role app role at Co app on 4 December 2026/);
  assert.match(m.body, /never sends this for you/);
  assert.equal(m.kind, 'system');
  c.set(T0 + 8 * DAY);
  assert.equal((await runAutopilot(db, c.deps)).nudged, 0, 'one reminder per date');
  // a new date means a new reminder; clearing it means none
  saveTracker(db, user.id, 'app', { status: 'applied', nextActionAt: new Date(T0 + 9 * DAY).toISOString() }, T0 + 8 * DAY);
  c.set(T0 + 9 * DAY + HOUR);
  assert.equal((await runAutopilot(db, c.deps)).nudged, 1);
  saveTracker(db, user.id, 'app', { status: 'rejected' }, T0 + 10 * DAY);
  assert.equal(listTracker(db, user.id)[0].nextActionAt, null, 'rejected: nothing to chase');
});

test('follow-up waits out quiet hours', async () => {
  const { db, user } = setup({ notifications: { quietHours: { enabled: true, start: '00:00', end: '23:59', timezone: 'UTC' } } });
  repo.upsertJob(db, job('q'));
  saveTracker(db, user.id, 'q', { status: 'applied' }, T0);
  const c = clock();
  c.set(T0 + 8 * DAY);
  assert.equal((await runAutopilot(db, c.deps)).nudged, 0);
  assert.equal(outbox(db, user.id).length, 0);
});

test('tracker shows a closed posting', () => {
  const { db, user } = setup();
  repo.upsertJob(db, job('c'));
  saveTracker(db, user.id, 'c', { status: 'saved' }, T0);
  db.run("UPDATE jobs SET status = 'closed' WHERE id = 'c'");
  assert.equal(listTracker(db, user.id)[0].postingClosed, true);
});
