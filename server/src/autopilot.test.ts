import test from 'node:test';
import assert from 'node:assert/strict';
import type { CandidateProfile, FitLabel, Job, JobMatch } from '../../shared/types.ts';
import { autopilotTick, instanceCounts, runAutopilot } from './autopilot.ts';
import type { AutopilotDeps } from './autopilot.ts';
import { createUser } from './auth.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import type { Db } from './db.ts';
import { matchJobs } from './matching.ts';
import { emptyProfile } from './brain/profile.ts';
import * as repo from './repo.ts';
import { patchUserSettings } from './settings.ts';
import type { UserSettingsPatch } from './settings.ts';

process.env.HD_LLM = 'off';
const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 4, 12, 0); // 12:00 UTC, outside the default quiet hours

const profile: CandidateProfile = {
  ...emptyProfile(), headline: 'Frontend engineer', currentTitle: 'Frontend Engineer', yearsExperience: 6, seniority: 'senior',
  skills: ['TypeScript', 'React', 'Node.js', 'GraphQL'], location: 'London', remotePref: 'remote', goals: ['product engineering'], completeness: 0.8,
};

const job = (id: string, skills: string[], over: Partial<Job> = {}): Job => ({
  id, company: `Co ${id}`, title: `Role ${id}`, description: 'SECRET DESCRIPTION TEXT', skills, seniority: 'senior', location: 'Remote (UK)', remote: 'remote',
  salaryMin: 90000, salaryMax: 120000, currency: 'GBP', source: 'seed', url: '', postedAt: new Date(T0 - 3 * 24 * HOUR).toISOString(), ...over,
});
const GOOD = ['TypeScript', 'React', 'Node.js', 'GraphQL'];

function setup(opts: { email?: string; patch?: UserSettingsPatch; completeness?: number } = {}): { db: Db; userId: string } {
  const db = openDb(':memory:');
  const user = createUser(db, opts.email ?? 'sam@mail.test', 'Sam Rivera', 'candidate', 'correct horse');
  repo.getOrCreateCandidate(db, user);
  repo.saveProfile(db, user.id, { ...profile, completeness: opts.completeness ?? 0.8 });
  patchUserSettings(db, user.id, { autopilot: { enabled: true }, ...opts.patch }, { emailAvailable: true });
  return { db, userId: user.id };
}

function clock(start = T0): { deps: AutopilotDeps; set: (t: number) => void; advance: (ms: number) => void } {
  let t = start;
  const deps: AutopilotDeps = { now: () => t, match: (_db, p, jobs, votes) => matchJobs(p, jobs, { votes, min: 0, limit: 60 }), emailAvailable: () => false, posting: async () => 'unknown', draft: () => null };
  return { deps, set: (x) => { t = x; }, advance: (ms) => { t += ms; } };
}

const mails = (db: Db, userId: string): Array<{ subject: string; body: string; status: string }> =>
  db.all('SELECT subject, body, status FROM outbox WHERE user_id = ? ORDER BY rowid', userId);

test('sanity: the fixture job is an Excellent/Strong fit and the unrelated one is not', async () => {
  const [good, weak] = await matchJobs(profile, [job('g', GOOD), job('w', ['Cobol', 'Fortran'], { seniority: 'junior' })], { min: 0 }).then((r) => [r.find((m) => m.job.id === 'g'), r.find((m) => m.job.id === 'w')]);
  assert.ok(good && (good.fit === 'Excellent' || good.fit === 'Strong'), `good is ${good?.fit} ${good?.score}`);
  assert.ok(weak && (weak.fit === 'Partial' || weak.fit === 'Good'), `weak is ${weak?.fit} ${weak?.score}`);
});

test('first run is silent; the next run sends ONE grouped in-app notice for several new matches', async () => {
  const { db, userId } = setup();
  const c = clock();
  repo.upsertJob(db, job('old1', GOOD));
  assert.deepEqual(await runAutopilot(db, c.deps), { users: 1, notified: 0, baselined: 1, waiting: 0, incomplete: 0, closed: 0, drafted: 0, nudged: 0, errors: 0 });
  assert.equal(mails(db, userId).length, 0, 'switching autopilot on never starts with a flood');

  c.advance(HOUR);
  repo.upsertJob(db, job('new1', GOOD));
  repo.upsertJob(db, job('new2', ['TypeScript', 'React', 'GraphQL', 'Node.js']));
  repo.upsertJob(db, job('weak', ['Cobol', 'Fortran'], { seniority: 'junior' }));
  const s = await runAutopilot(db, c.deps);
  assert.equal(s.notified, 1);
  const m = mails(db, userId);
  assert.equal(m.length, 1, 'one grouped notification, not one per job');
  assert.equal(m[0].status, 'local', 'in-app');
  assert.match(m[0].subject, /2 new roles/);
  assert.match(m[0].body, /Role new1 at Co new1/);
  assert.match(m[0].body, /Role new2/);
  assert.doesNotMatch(m[0].body, /old1|weak/, 'already-seen and below-threshold jobs are not listed');
  assert.doesNotMatch(m[0].body, /SECRET DESCRIPTION|90000|120000|GBP/, 'only public headline facts are named');
  assert.match(m[0].body, /never applies, messages anyone or shares/);
});

test('autopilot never applies, messages or shares: only the outbox grows', async () => {
  const { db, userId } = setup();
  const c = clock();
  await runAutopilot(db, c.deps);
  repo.upsertJob(db, job('n', GOOD));
  c.advance(HOUR);
  await runAutopilot(db, c.deps);
  for (const t of ['tracker', 'intros', 'pipeline', 'feedback', 'job_votes', 'webhooks']) assert.equal(db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`)?.n, 0, t);
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM outbox WHERE user_id = ?', userId)?.n, 1);
});

test('already-notified jobs are never repeated; later arrivals respect the daily gap and then go out alone', async () => {
  const { db, userId } = setup();
  const c = clock();
  await runAutopilot(db, c.deps);
  repo.upsertJob(db, job('a', GOOD));
  c.advance(HOUR);
  assert.equal((await runAutopilot(db, c.deps)).notified, 1);
  c.advance(HOUR);
  const again = await runAutopilot(db, c.deps);
  assert.equal(again.notified, 0, 'nothing new');
  assert.equal(again.waiting, 0);
  repo.upsertJob(db, job('b', GOOD));
  c.advance(HOUR);
  const early = await runAutopilot(db, c.deps);
  assert.deepEqual([early.notified, early.waiting], [0, 1], 'daily frequency: too soon after the last notice');
  assert.equal(mails(db, userId).length, 1);
  c.advance(23 * HOUR);
  assert.equal((await runAutopilot(db, c.deps)).notified, 1);
  const m = mails(db, userId);
  assert.equal(m.length, 2);
  assert.match(m[1].body, /Role b/);
  assert.doesNotMatch(m[1].body, /Role a at/, 'the first job was already told');
});

test('weekly frequency waits a week; off never notifies and does not build a backlog', async () => {
  const w = setup({ patch: { notifications: { digest: 'weekly' } } });
  const c = clock();
  await runAutopilot(w.db, c.deps);
  repo.upsertJob(w.db, job('a', GOOD));
  c.advance(HOUR);
  assert.equal((await runAutopilot(w.db, c.deps)).notified, 1);
  repo.upsertJob(w.db, job('b', GOOD));
  c.advance(3 * 24 * HOUR);
  assert.equal((await runAutopilot(w.db, c.deps)).waiting, 1);
  c.advance(4 * 24 * HOUR);
  assert.equal((await runAutopilot(w.db, c.deps)).notified, 1);

  const o = setup({ patch: { notifications: { digest: 'off' } } });
  const c2 = clock();
  await runAutopilot(o.db, c2.deps);
  repo.upsertJob(o.db, job('a', GOOD));
  c2.advance(HOUR);
  const s = await runAutopilot(o.db, c2.deps);
  assert.deepEqual([s.notified, s.waiting], [0, 0]);
  patchUserSettings(o.db, o.userId, { notifications: { digest: 'daily' } }, { emailAvailable: false });
  c2.advance(HOUR);
  assert.equal((await runAutopilot(o.db, c2.deps)).notified, 0, 'matches that arrived while off are not dumped later');
  assert.equal(mails(o.db, o.userId).length, 0);
});

test('quiet hours hold the notice back, then it goes out with the held matches', async () => {
  const { db, userId } = setup({ patch: { notifications: { quietHours: { enabled: true, start: '22:00', end: '08:00', timezone: 'UTC' } } } });
  const c = clock(Date.UTC(2026, 11, 4, 20, 0));
  await runAutopilot(db, c.deps);
  repo.upsertJob(db, job('night', GOOD));
  c.set(Date.UTC(2026, 11, 4, 23, 0));
  const during = await runAutopilot(db, c.deps);
  assert.deepEqual([during.notified, during.waiting], [0, 1]);
  assert.equal(mails(db, userId).length, 0);
  c.set(Date.UTC(2026, 11, 5, 3, 0));
  assert.equal((await runAutopilot(db, c.deps)).waiting, 1, 'still quiet at 03:00');
  c.set(Date.UTC(2026, 11, 5, 8, 0));
  const after = await runAutopilot(db, c.deps);
  assert.equal(after.notified, 1);
  assert.match(mails(db, userId)[0].body, /Role night/);
});

test('minimum fit is respected', async () => {
  const fit = (id: string, f: FitLabel): JobMatch => ({ job: job(id, GOOD), score: 70, fit: f, reasons: [], gaps: [], breakdown: { skills: 1, seniority: 1, location: 1, salary: 1, semantic: 1, goals: 1 } });
  for (const [min, expected] of [['Excellent', ['ex']], ['Strong', ['ex', 'st']], ['Good', ['ex', 'st', 'go']]] as const) {
    const { db, userId } = setup({ patch: { notifications: { minFit: min } } });
    for (const id of ['ex', 'st', 'go', 'pa']) repo.upsertJob(db, job(id, GOOD));
    const c = clock();
    const deps: AutopilotDeps = { ...c.deps, match: async (_d, _p, jobs) => jobs.map((j) => fit(j.id, ({ ex: 'Excellent', st: 'Strong', go: 'Good', pa: 'Partial' } as const)[j.id as 'ex'])).sort((a, b) => b.fit.localeCompare(a.fit)) };
    // record an empty baseline first: the jobs above only count as new afterwards
    await runAutopilot(db, { ...deps, match: async () => [] });
    c.advance(HOUR);
    await runAutopilot(db, deps);
    const body = mails(db, userId)[0]?.body ?? '';
    for (const id of ['ex', 'st', 'go', 'pa']) assert.equal(body.includes(`Role ${id} `), (expected as readonly string[]).includes(id), `${min}: ${id}`);
  }
});

test('jobs the person tracks, voted down, or that are older than their cut-off are not offered; sponsorship refusals are hidden for people who need it', async () => {
  const { db, userId } = setup({ patch: { feed: { hideOlderThanDays: 10 } } });
  patchUserSettings(db, userId, {}, { emailAvailable: false });
  repo.saveProfile(db, userId, { ...profile, needsSponsorship: true, completeness: 0.8 });
  const c = clock();
  await runAutopilot(db, c.deps);
  repo.upsertJob(db, job('tracked', GOOD));
  repo.upsertJob(db, job('down', GOOD));
  repo.upsertJob(db, job('stale', GOOD, { postedAt: new Date(T0 - 30 * 24 * HOUR).toISOString() }));
  repo.upsertJob(db, job('nosponsor', GOOD, { description: 'Unfortunately we are unable to provide visa sponsorship.' }));
  repo.upsertJob(db, job('ok', GOOD));
  db.run("INSERT INTO tracker (id, user_id, job_id, status, updated_at) VALUES ('t1', ?, 'tracked', 'saved', '2026-12-01')", userId);
  db.run("INSERT INTO job_votes (user_id, job_id, vote) VALUES (?, 'down', -1)", userId);
  c.advance(HOUR);
  await runAutopilot(db, c.deps);
  const body = mails(db, userId)[0].body;
  assert.match(body, /Role ok /);
  for (const id of ['tracked', 'down', 'stale', 'nosponsor']) assert.doesNotMatch(body, new RegExp(`Role ${id} `), id);
});

test('email path: used only when the person chose email AND the server has mail; otherwise the notice stays in-app', async () => {
  const saved = config.smtpUrl;
  try {
    config.smtpUrl = 'smtp://user:pass@smtp.example.net:587';
    const deliverable = 'sam@gmail.com';
    const on = setup({ email: deliverable, patch: { notifications: { channel: 'email' } } });
    const c = clock();
    await runAutopilot(on.db, { ...c.deps, emailAvailable: () => true });
    repo.upsertJob(on.db, job('x', GOOD));
    c.advance(HOUR);
    await runAutopilot(on.db, { ...c.deps, emailAvailable: () => true });
    assert.equal(mails(on.db, on.userId)[0].status, 'pending', 'queued for real delivery');

    const inApp = setup({ email: deliverable });
    const c2 = clock();
    await runAutopilot(inApp.db, { ...c2.deps, emailAvailable: () => true });
    repo.upsertJob(inApp.db, job('x', GOOD));
    c2.advance(HOUR);
    await runAutopilot(inApp.db, { ...c2.deps, emailAvailable: () => true });
    assert.equal(mails(inApp.db, inApp.userId)[0].status, 'local', 'in-app channel is never emailed even when mail is on');
  } finally { config.smtpUrl = saved; }

  config.smtpUrl = '';
  const off = setup({ email: 'sam@gmail.com', patch: { notifications: { channel: 'email' } } });
  const c3 = clock();
  await runAutopilot(off.db, c3.deps);
  repo.upsertJob(off.db, job('x', GOOD));
  c3.advance(HOUR);
  assert.equal((await runAutopilot(off.db, c3.deps)).notified, 1);
  assert.equal(mails(off.db, off.userId)[0].status, 'local', 'no mail configured: falls back to in-app, nothing is lost');
});

test('autopilot off, incomplete profile, and non-candidates are skipped', async () => {
  const off = setup();
  patchUserSettings(off.db, off.userId, { autopilot: { enabled: false } }, { emailAvailable: false });
  assert.equal((await runAutopilot(off.db, clock().deps)).users, 0);
  const thin = setup({ completeness: 0.3 });
  assert.deepEqual(await runAutopilot(thin.db, clock().deps), { users: 1, notified: 0, baselined: 0, waiting: 0, incomplete: 1, closed: 0, drafted: 0, nudged: 0, errors: 0 });
  const boss = openDb(':memory:');
  const u = createUser(boss, 'boss@mail.test', 'Boss', 'company', 'correct horse');
  patchUserSettings(boss, u.id, { autopilot: { enabled: true } }, { emailAvailable: false });
  assert.equal((await runAutopilot(boss, clock().deps)).users, 0);
});

test('a failure for one person does not stop the others', async () => {
  const { db } = setup();
  const second = createUser(db, 'kim@mail.test', 'Kim Lee', 'candidate', 'correct horse');
  repo.getOrCreateCandidate(db, second);
  repo.saveProfile(db, second.id, { ...profile, completeness: 0.8 });
  patchUserSettings(db, second.id, { autopilot: { enabled: true } }, { emailAvailable: false });
  const c = clock();
  let calls = 0;
  const flaky: AutopilotDeps = { ...c.deps, match: async (d, p, jobs, v) => { if (calls++ === 0) throw new Error('boom'); return c.deps.match(d, p, jobs, v); } };
  const s = await runAutopilot(db, flaky);
  assert.deepEqual([s.users, s.errors, s.baselined], [2, 1, 1]);
});

test('ticks never overlap and the log line carries counts only', async () => {
  const { db } = setup({ email: 'private.person@mail.test' });
  const c = clock();
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => { release = r; });
  const slow: AutopilotDeps = { ...c.deps, match: async (d, p, j, v) => { await gate; return c.deps.match(d, p, j, v); } };
  const lines: string[] = [];
  const first = autopilotTick(db, (m) => lines.push(m), slow);
  const second = await autopilotTick(db, (m) => lines.push(m), slow);
  assert.equal(second, null, 'a run is already in progress');
  release();
  assert.ok(await first);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^autopilot: 1 on, 0 notified/);
  assert.doesNotMatch(lines[0], /private\.person|Sam Rivera/);
  assert.ok(await autopilotTick(db, () => undefined, c.deps), 'a later tick runs normally');
  assert.deepEqual(Object.keys(instanceCounts(db)), ['users', 'candidates', 'openJobs', 'signals', 'outboxPending']);
});
