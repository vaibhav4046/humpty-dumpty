// The candidate's end-to-end job hunt: CV achievements (approved line by line), no invented seniority-years, the tracker
// timeline, an outreach note for board roles, and mock questions that stay on the job's own skills.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CandidateProfile, Job } from '../../../shared/types.ts';
import { emptyProfile, mergeProfile, summarize } from '../brain/profile.ts';
import { parseCv } from '../cv.ts';
import { pickQuestion } from '../mock.ts';
import { outreachDraft } from '../outreach.ts';
import { sourceParts, tailor } from '../tailor.ts';

process.env.HD_LLM = 'off';

const CV = `Jane Doe
Senior Backend Engineer, Acme  2021 - Present
- Cut checkout latency by 40% by moving payments to Go and PostgreSQL
- Led a team of four engineers through the Kafka migration
Backend Engineer, Globex  2017 - 2021
- Built the billing service handling 2 million invoices a month
Skills: Go, PostgreSQL, Kafka, Docker`;

async function setup() {
  const { createApp } = await import('../app.ts');
  const { openDb } = await import('../db.ts');
  const { seedDatabase } = await import('../seed.ts');
  const repo = await import('../repo.ts');
  const db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  let cookie = '';
  const call = async (method: string, path: string, json?: unknown) => {
    const res = await app.request(path, { method, headers: { 'sec-fetch-site': 'same-origin', ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, body: json !== undefined ? JSON.stringify(json) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let body: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any
    try { body = JSON.parse(text); } catch { body = text; }
    return { status: res.status, body };
  };
  await call('POST', '/api/auth/signup', { email: 'jane@example.com', name: 'Jane Doe', password: 'correct horse', role: 'candidate' });
  return { call, db, repo };
}

const board = (over: Partial<Job> = {}): Job => ({
  id: 'board1', company: 'Initech', title: 'Senior Go Engineer', description: 'We run payments.\n- Own the Kafka event pipeline end to end\n- Mentor engineers', skills: ['Go', 'Kafka'],
  seniority: 'senior', location: 'Remote', remote: 'remote', salaryMin: null, salaryMax: null, currency: 'GBP', source: 'remotive', url: 'https://jobs.example.com/initech/1',
  postedAt: '2026-12-01T00:00:00.000Z', ...over,
});

test('CV import: achievement lines are read per role and kept only when approved; raw text is never stored', async () => {
  const parsed = parseCv(CV, new Date('2026-12-05'));
  assert.deepEqual(parsed.patch.experience?.[0].bullets, ['Cut checkout latency by 40% by moving payments to Go and PostgreSQL', 'Led a team of four engineers through the Kafka migration']);
  assert.deepEqual(parsed.patch.experience?.[1].bullets, ['Built the billing service handling 2 million invoices a month']);

  const { call, db, repo } = await setup();
  repo.upsertJob(db, board());
  const preview = await call('POST', '/api/humpty/cv', { text: CV });
  assert.equal(preview.status, 200);
  assert.equal(preview.body.roles[0].bullets.length, 2);
  const keep = preview.body.roles[0].bullets[0];
  const applied = await call('POST', '/api/humpty/cv', { text: CV, apply: true, bullets: [keep] });
  assert.equal(applied.status, 200);
  const exp = applied.body.profile.experience as CandidateProfile['experience'];
  assert.deepEqual(exp?.[0].bullets, [keep], 'only the ticked line');
  assert.equal(exp?.[1].bullets, undefined, 'unticked lines are not kept');
  const stored = JSON.stringify(db.all('SELECT * FROM candidates')) + JSON.stringify(db.all('SELECT * FROM kv'));
  assert.ok(!stored.includes('Led a team of four engineers through the Kafka migration'), 'an unapproved line is stored nowhere');

  // tailored CV quotes the approved line under its role
  const t = await call('POST', '/api/humpty/tools/tailor', { jobId: 'board1' });
  assert.equal(t.status, 200);
  assert.match(t.body.cv, /Senior Backend Engineer - Acme \(2021 - Present\)\n- Cut checkout latency by 40%/);
  assert.doesNotMatch(t.body.cv, /through the Kafka migration/, "an unticked line is never printed");
});

test('profile edit: experience lines are editable and the candidate can write their own summary', async () => {
  const { call } = await setup();
  const r = await call('PATCH', '/api/humpty/profile', { experience: [{ title: 'Backend Engineer', company: 'Globex', period: '2017 - 2021', bullets: ['Built the billing service in Go'] }], summary: 'Backend engineer who likes boring, reliable systems.' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.profile.experience[0].bullets, ['Built the billing service in Go']);
  assert.equal(r.body.profile.summaryByUser, true);
  assert.equal(r.body.profile.summary, 'Backend engineer who likes boring, reliable systems.');
  const back = await call('PATCH', '/api/humpty/profile', { summary: null, currentTitle: 'Backend Engineer' });
  assert.equal(back.body.profile.summaryByUser, false);
  assert.doesNotMatch(back.body.profile.summary, /likes boring/, 'cleared: the generated summary is back');
  assert.equal((await call('PATCH', '/api/humpty/profile', { experience: [{ title: '', company: 'x' }] })).status, 400);
});

test('regression: the generated summary is never a tailoring source, so "N years as a <current title>" cannot appear', async () => {
  const p = mergeProfile(emptyProfile(), parseCv(CV, new Date('2026-12-05')).patch);
  assert.equal(p.yearsExperience, 9);
  assert.match(p.summary, /9 years' experience; currently senior backend engineer/i);
  assert.doesNotMatch(summarize(p), /years as a/);
  assert.ok(!sourceParts(p, 'Jane Doe').includes(p.summary), 'generated summary excluded');
  assert.ok(sourceParts({ ...p, summary: 'My own words.', summaryByUser: true }, 'Jane Doe').includes('My own words.'));

  // a model that repeats the old generated phrasing is caught: "senior" + years as one claim is not in any source line
  const old = { ...p, summary: '10 years as a senior backend engineer; strongest in Go.', yearsExperience: 10 };
  const r = await tailor({ profile: old, name: 'Jane Doe', job: board() });
  assert.doesNotMatch(r.cv, /10 years as a senior/i);
  assert.doesNotMatch(r.cv, /Senior Backend Engineer with \d+ years/i);
  assert.doesNotMatch(r.coverLetter, /with \d+ years of experience/i);
  assert.match(r.cv, /10 years' experience in total/);
});

test('outreach draft: honest, from profile facts only, with the apply link and a lookup hint; invented facts are stripped', async () => {
  const p: CandidateProfile = { ...mergeProfile(emptyProfile(), parseCv(CV, new Date('2026-12-05')).patch) };
  const d = outreachDraft(p, 'Jane Doe', board());
  assert.match(d.text, /^Hello Initech team,/);
  assert.match(d.text, /Senior Go Engineer role at Initech/);
  assert.match(d.text, /My work includes Go and Kafka/);
  assert.match(d.text, /For example: /);
  assert.match(d.text, /Jane Doe$/);
  assert.equal(d.applyUrl, 'https://jobs.example.com/initech/1');
  assert.match(d.lookupHint, /does not look people up or contact anyone/);
  assert.match(d.notice, /never contacts anyone/);
  assert.equal(d.removed.length, 0);

  const { call, repo, db } = await setup();
  repo.upsertJob(db, board());
  assert.equal((await call('POST', '/api/humpty/jobs/board1/outreach-draft')).status, 400, 'empty profile: nothing true to say');
  await call('POST', '/api/humpty/cv', { text: CV, apply: true });
  const ok = await call('POST', '/api/humpty/jobs/board1/outreach-draft');
  assert.equal(ok.status, 200);
  assert.match(ok.body.text, /Initech/);
  assert.equal((await call('POST', '/api/humpty/jobs/nope/outreach-draft')).status, 404);
  assert.equal(db.all('SELECT * FROM outbox').length, 0, 'nothing sent');
});

test('tracker API: applied date, default 7-day follow-up, own date, note, closed posting and a follow-up draft when due', async () => {
  const { call, repo, db } = await setup();
  repo.upsertJob(db, board());
  assert.equal((await call('PUT', '/api/humpty/tracker/board1', { status: 'applied', followUpNote: 'ask about team size' })).status, 200);
  let [it] = (await call('GET', '/api/humpty/tracker')).body.items;
  assert.ok(it.appliedAt);
  assert.equal(Date.parse(it.nextActionAt) - Date.parse(it.appliedAt), 7 * 86_400_000);
  assert.equal(it.followUpNote, 'ask about team size');
  assert.equal(it.followUpDue, false);
  assert.equal(it.followUpDraft, null);
  await call('PUT', '/api/humpty/tracker/board1', { status: 'applied', nextActionAt: '2020-01-01T00:00:00Z' });
  db.run("UPDATE jobs SET status = 'closed' WHERE id = 'board1'");
  [it] = (await call('GET', '/api/humpty/tracker')).body.items;
  assert.equal(it.followUpDue, true);
  assert.equal(it.postingClosed, true);
  assert.match(it.followUpDraft, /I applied for the Senior Go Engineer role at Initech/);
  assert.equal(it.followUpNote, 'ask about team size', 'kept when not sent');
  assert.equal((await call('PUT', '/api/humpty/tracker/board1', { status: 'applied', nextActionAt: 'next tuesday' })).status, 400);
  assert.equal((await call('GET', '/api/humpty/drafts')).body.drafts.length, 0);
  assert.equal((await call('DELETE', '/api/humpty/drafts/nope')).status, 404);
});

test('mock interview: a Go/Kafka job never gets a question about a skill it does not ask for', () => {
  const job = board();
  const asked = Array.from({ length: 30 }, (_, n) => pickQuestion(job, ['Python', 'React', 'Go', 'Kafka'], n));
  for (const q of asked) assert.doesNotMatch(q, /Python|React/, q);
  assert.ok(asked.some((q) => /\bGo\b/.test(q)));
  assert.ok(asked.some((q) => /Kafka/.test(q)));
  assert.ok(asked.some((q) => /Own the Kafka event pipeline end to end/.test(q)), 'a duty from the description');
  // a job skill with no hand-written question still gets a question about that skill
  const rare = pickQuestion(board({ id: 'r', skills: ['Elixir'], description: 'x' }), [], 0);
  assert.match(rare, /Elixir/);
  // no job: only the person's own skills
  for (let n = 0; n < 9; n++) assert.doesNotMatch(pickQuestion(undefined, ['Python'], n), /\bGo\b|Kafka|React/);
});
