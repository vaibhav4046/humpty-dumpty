import { verifyRoleCompany } from './hiring.testkit.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Hono } from 'hono';
import type { CandidateProfile } from '../../shared/types.ts';
import type { AuthEnv } from './auth.ts';
import { createApp } from './app.ts';
import { openDb } from './db.ts';
import * as repo from './repo.ts';
import { seedDatabase } from './seed.ts';

process.env.HD_LLM = 'off';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

class Client {
  cookie = '';
  app: Hono<AuthEnv>;
  constructor(app: Hono<AuthEnv>) { this.app = app; }
  async req(method: string, path: string, json?: unknown): Promise<{ status: number; body: Json }> {
    const res = await this.app.request(path, {
      method, headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) },
      body: json !== undefined ? JSON.stringify(json) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const text = await res.text();
    let body: Json = null;
    try { body = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, body };
  }
}

const marisol: CandidateProfile = {
  headline: 'Senior Frontend Engineer', summary: 'Frontend engineer, React and TypeScript, accessibility.', currentTitle: 'Senior Frontend Engineer',
  currentCompany: 'Northgate Retail', yearsExperience: 9, seniority: 'senior', skills: ['React', 'TypeScript', 'CSS', 'Accessibility', 'Testing', 'GraphQL', 'Performance'],
  industries: [], location: 'Leeds', remotePref: 'any', remoteModes: ['remote', 'hybrid'], salaryMin: 70000, salaryMax: null, currency: 'GBP',
  goals: ['craft excellent UX'], dealbreakers: ['no gambling'], openness: 'active', completeness: 1, needsSponsorship: false,
  leadsPeople: 4, leadershipEvidence: ['Led a team of four'],
};

async function setup() {
  const db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  const cand = new Client(app);
  const boss = new Client(app);
  const su = await cand.req('POST', '/api/auth/signup', { email: 'marisol@example.com', name: 'Marisol Quennell', password: 'correct horse', role: 'candidate' });
  repo.saveProfile(db, su.body.user.id, marisol);
  await cand.req('POST', '/api/humpty/network', { optIn: true });
  await boss.req('POST', '/api/auth/signup', { email: 'odalys@example.com', name: 'Odalys Brennock', password: 'correct horse', role: 'company' });
  const role = (await boss.req('POST', '/api/dumpty/roles', { title: 'Senior Frontend Engineer', company: 'Thistlefold Labs' })).body.role;
  await boss.req('PUT', `/api/dumpty/roles/${role.id}/brief`, {
    roleTitle: 'Senior Frontend Engineer', roleSummary: 'Own our design system and the web app.', seniority: 'senior',
    criteria: [{ id: 'c1', label: 'TypeScript', weight: 4, must: true }, { id: 'c2', label: 'React', weight: 4, must: true }, { id: 'c3', label: 'has led or mentored engineers', weight: 2, must: false }],
    skills: ['TypeScript', 'React'], location: 'Leeds', remote: 'hybrid', salaryMin: 70000, salaryMax: 85000, currency: 'GBP',
    pitch: 'Small team, real ownership of the design system, hybrid in Leeds. Come and build it with us.',
  });
  verifyRoleCompany(db, role.id);
  return { db, cand, boss, role, userId: su.body.user.id as string };
}

test('job search: keyword, filters, sort, paging, validation and the why-not counts', async () => {
  const { cand } = await setup();
  const all = (await cand.req('GET', '/api/humpty/jobs?limit=100')).body;
  assert.ok(all.total > 5 && all.items.length === Math.min(100, all.total));
  assert.equal(all.hiddenCount, Object.values(all.hiddenReasons as Record<string, number>).reduce((a, b) => a + b, 0));
  assert.ok(all.hiddenReasons.seniority >= 1, 'junior roles are counted as hidden for a senior');
  assert.ok(all.hiddenReasons.unrelated >= 1);
  assert.ok(all.items.every((i: Json) => i.fitNote === 'Your fit for this role'));
  assert.ok(!all.items.some((i: Json) => i.job.title === 'Junior Software Engineer'));
  assert.ok(!JSON.stringify(all).includes('no gambling'), "the person's own dealbreaker text is never echoed in counts or items");

  const q = (await cand.req('GET', '/api/humpty/jobs?q=REACT%20typescript')).body;
  assert.ok(q.items.length > 0 && q.items.every((i: Json) => /react/i.test(JSON.stringify(i.job)) && /typescript/i.test(JSON.stringify(i.job))));
  assert.ok((await cand.req('GET', '/api/humpty/jobs?location=manchester')).body.items.every((i: Json) => /manchester/i.test(i.job.location)));
  assert.ok((await cand.req('GET', '/api/humpty/jobs?remote=hybrid')).body.items.every((i: Json) => i.job.remote === 'hybrid'));
  assert.ok((await cand.req('GET', '/api/humpty/jobs?seniority=senior,staff')).body.items.every((i: Json) => ['senior', 'staff'].includes(i.job.seniority)));
  assert.ok((await cand.req('GET', '/api/humpty/jobs?source=seed')).body.total > 0);
  assert.equal((await cand.req('GET', '/api/humpty/jobs?source=remotive')).body.total, 0);
  const paid = (await cand.req('GET', '/api/humpty/jobs?minSalary=100000&currency=GBP')).body;
  assert.ok(paid.items.every((i: Json) => i.job.salaryMax >= 100000 * 0.85 / 1 || i.job.currency !== 'GBP' || i.job.salaryMax >= 100000));
  assert.equal(typeof paid.unpricedExcluded, 'number');

  const byPay = (await cand.req('GET', '/api/humpty/jobs?sort=pay&currency=GBP&limit=100')).body.items;
  const gbp = (i: Json) => i.job.salaryMax * ({ GBP: 1, EUR: 0.85, USD: 0.78 } as Record<string, number>)[i.job.currency];
  for (let i = 1; i < byPay.length; i++) assert.ok(gbp(byPay[i - 1]) >= gbp(byPay[i]) - 1);
  const recent = (await cand.req('GET', '/api/humpty/jobs?sort=recent&limit=100')).body.items;
  for (let i = 1; i < recent.length; i++) assert.ok(Date.parse(recent[i - 1].job.postedAt) >= Date.parse(recent[i].job.postedAt));

  const p1 = (await cand.req('GET', '/api/humpty/jobs?limit=3&offset=0')).body;
  const p2 = (await cand.req('GET', '/api/humpty/jobs?limit=3&offset=3')).body;
  assert.equal(p1.items.length, 3);
  assert.ok(!p1.items.some((a: Json) => p2.items.some((b: Json) => a.job.id === b.job.id)));
  assert.equal(p1.total, p2.total);

  const withHidden = (await cand.req('GET', '/api/humpty/jobs?includeHidden=true')).body;
  assert.ok(withHidden.hidden.some((h: Json) => h.hiddenReason === 'seniority'));
  for (const bad of ['remote=moon', 'seniority=wizard', 'limit=1000', 'minSalary=abc']) assert.equal((await cand.req('GET', `/api/humpty/jobs?${bad}`)).status, 400, bad);
});

test('visa and dealbreaker hides are counted, never listed', async () => {
  const { db, cand, userId } = await setup();
  const jobs = repo.allJobs(db);
  const sponsor = jobs.find((j) => j.source === 'seed')!;
  repo.upsertJob(db, { ...sponsor, id: 'x_nosponsor', title: 'Senior Frontend Engineer', skills: ['React', 'TypeScript', 'GraphQL'], description: 'We are unable to offer visa sponsorship.', source: 'seed' });
  repo.upsertJob(db, { ...sponsor, id: 'x_gamble', title: 'Senior Frontend Engineer', skills: ['React', 'TypeScript', 'GraphQL'], description: 'Frontend for a gambling site.', source: 'seed' });
  repo.saveProfile(db, userId, { ...marisol, needsSponsorship: true });
  const r = (await cand.req('GET', '/api/humpty/jobs?limit=100')).body;
  assert.ok(r.hiddenReasons.visa >= 1 && r.hiddenReasons.dealbreaker >= 1, JSON.stringify(r.hiddenReasons));
  assert.ok(!r.items.some((i: Json) => ['x_nosponsor', 'x_gamble'].includes(i.job.id)));
  const feed = (await cand.req('GET', '/api/humpty/feed')).body;
  assert.ok(!feed.top.some((i: Json) => i.job.id === 'x_gamble'));
});

test('consent card, pending badge data, schedule link, blind default, revoke and the pipeline board', async () => {
  const { db, cand, boss, role, userId } = await setup();

  // blind by default; link validation
  const list0 = (await boss.req('GET', `/api/dumpty/roles/${role.id}/candidates`)).body;
  assert.equal(list0.blind, true);
  const mine = list0.candidates.find((c: Json) => c.candidateId === userId);
  assert.ok(mine, 'the opted-in candidate is on the shortlist');
  assert.equal(mine.name, 'Candidate M.Q.');
  assert.equal(mine.currentCompany, '');
  assert.ok(!JSON.stringify(mine).includes('Northgate') && !JSON.stringify(mine).includes('Quennell'));
  assert.equal(mine.isDemo, false);
  assert.ok(list0.candidates.some((c: Json) => c.isDemo === true));
  for (const bad of ['http://cal.example.com/x', 'https://user:pw@cal.example.com', 'https://127.0.0.1/x', 'javascript:alert(1)', 'nonsense']) {
    assert.equal((await boss.req('PATCH', `/api/dumpty/roles/${role.id}`, { schedulingUrl: bad })).status, 400, bad);
  }
  const set = await boss.req('PATCH', `/api/dumpty/roles/${role.id}`, { schedulingUrl: 'https://cal.example.com/odalys/30min' });
  assert.equal(set.body.schedulingUrl, 'https://cal.example.com/odalys/30min');

  // intro request -> card
  assert.equal((await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/${userId}/intro`, {})).status, 200);
  const sum = (await cand.req('GET', '/api/humpty/summary')).body;
  assert.equal(sum.pendingIntros, 1);
  assert.equal((await cand.req('GET', '/api/humpty/home')).body.pendingIntros, 1);
  const intros = (await cand.req('GET', '/api/humpty/intros')).body.intros;
  assert.deepEqual(sum.pendingIntroIds, [intros[0].id]);
  const card = intros[0].card;
  assert.equal(intros[0].role.company, 'Thistlefold Labs');
  assert.equal(card.roleTitle, 'Senior Frontend Engineer');
  assert.equal(card.pay.label, 'stated');
  assert.match(card.pay.text, /70,000 to GBP 85,000|GBP 70,000 to GBP 85,000/);
  assert.equal(card.location, 'Leeds');
  assert.equal(card.workMode, 'hybrid');
  assert.ok(['Excellent', 'Strong', 'Good', 'Partial'].includes(card.fit.label) && Array.isArray(card.fit.reasons) && Array.isArray(card.fit.gaps));
  assert.match(card.pitch, /design system/);
  assert.deepEqual(card.willShare, ['name', 'email', 'skills summary']);
  assert.ok(card.willNotShare.includes('salary expectations'));
  assert.equal(card.canRevoke, false);
  assert.equal((await cand.req('POST', `/api/humpty/intros/${intros[0].id}/revoke`, {})).status, 409, 'cannot revoke before saying yes');

  // yes -> employer email has contact and the booking link; names appear only now
  await cand.req('POST', `/api/humpty/intros/${intros[0].id}/decide`, { accept: true });
  const mail = (await boss.req('GET', '/api/outbox')).body.emails.find((m: Json) => m.kind === 'intro');
  assert.match(mail.body, /marisol@example\.com/);
  assert.match(mail.body, /Book a time: https:\/\/cal\.example\.com\/odalys\/30min/);
  const candMail = (await cand.req('GET', '/api/outbox')).body.emails.find((m: Json) => m.subject.startsWith('You are connected'));
  assert.match(candMail.body, /Book a time: https:\/\/cal\.example\.com/);
  const board = (await boss.req('GET', `/api/dumpty/roles/${role.id}/pipeline/board`)).body;
  assert.equal(board.counts.intro_made, 1);
  assert.equal(board.stages.intro_made[0].candidate.name, 'Marisol Quennell', 'name shown after consent');
  assert.equal((await cand.req('GET', '/api/humpty/summary')).body.pendingIntros, 0);
  assert.equal((await cand.req('GET', '/api/humpty/intros')).body.intros[0].card.canRevoke, true);

  // revoke
  const rv = await cand.req('POST', `/api/humpty/intros/${intros[0].id}/revoke`, {});
  assert.equal(rv.status, 200);
  assert.equal(rv.body.status, 'withdrawn');
  assert.match(rv.body.message, /cannot be taken back/);
  assert.equal((await cand.req('POST', `/api/humpty/intros/${intros[0].id}/revoke`, {})).status, 409);
  const withdrawnMail = (await boss.req('GET', '/api/outbox')).body.emails.find((m: Json) => /withdrew/.test(m.subject));
  assert.ok(withdrawnMail);
  const board2 = (await boss.req('GET', `/api/dumpty/roles/${role.id}/pipeline/board`)).body;
  assert.equal(board2.counts.withdrawn, 1);
  assert.equal((await boss.req('PUT', `/api/dumpty/roles/${role.id}/pipeline/${userId}`, { stage: 'hired' })).status, 409, 'a withdrawn candidate cannot be hired');
  assert.equal((await boss.req('PUT', `/api/dumpty/roles/${role.id}/pipeline/${userId}`, { stage: 'withdrawn' })).status, 200, 'no-op stays allowed');
  assert.equal(repo.getIntro(db, role.id, userId)?.status, 'withdrawn');
  assert.equal((await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/${userId}/intro`, {})).body.intro.status, 'withdrawn', 'no second request after a withdrawal');
});

test('pipeline: reachable by PUT and POST, returns the board, refuses hired -> saved, takes a note, logs signals', async () => {
  const { db, boss, role, userId } = await setup();
  const list = (await boss.req('GET', `/api/dumpty/roles/${role.id}/candidates`)).body.candidates;
  const seed = list.find((c: Json) => c.isDemo)!;
  assert.equal((await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/${seed.candidateId}/save`, { note: 'good TypeScript' })).status, 200);
  const board = (await boss.req('GET', `/api/dumpty/roles/${role.id}/pipeline/board`)).body;
  assert.equal(board.counts.saved, 1);
  assert.equal(board.total, 1);
  // saved -> hired skips the consent: refused (a hire needs the candidate's yes to an introduction)
  assert.equal((await boss.req('POST', `/api/dumpty/roles/${role.id}/pipeline/${seed.candidateId}`, { stage: 'hired' })).status, 409);
  repo.createIntro(db, role.id, seed.candidateId, 'pitch', null);
  db.run("UPDATE intros SET status = 'accepted' WHERE role_id = ? AND candidate_id = ?", role.id, seed.candidateId);
  repo.setStage(db, role.id, seed.candidateId, 'intro_made');
  const hire = await boss.req('POST', `/api/dumpty/roles/${role.id}/pipeline/${seed.candidateId}`, { stage: 'hired', note: 'starts in March' });
  assert.equal(hire.status, 200, JSON.stringify(hire.body));
  assert.equal(hire.body.entry.note, 'starts in March');
  assert.equal(hire.body.board.counts.hired, 1);
  const back = await boss.req('PUT', `/api/dumpty/roles/${role.id}/pipeline/${seed.candidateId}`, { stage: 'saved' });
  assert.equal(back.status, 409);
  assert.match(back.body.error, /hired/);
  assert.equal((await boss.req('PUT', `/api/dumpty/roles/${role.id}/pipeline/${seed.candidateId}`, { stage: 'archived' })).status, 200);
  assert.equal((await boss.req('PUT', `/api/dumpty/roles/${role.id}/pipeline/${seed.candidateId}`, { stage: 'bogus' })).status, 400);

  // pass note: only a note that names a skill or place from the role is forwarded to the learning log
  const other = list.find((c: Json) => c.isDemo && c.candidateId !== seed.candidateId)!;
  await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/${other.candidateId}/pass`, { note: 'no React depth' });
  const third = list.find((c: Json) => c.isDemo && ![seed.candidateId, other.candidateId].includes(c.candidateId))!;
  await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/${third.candidateId}/pass`, { note: 'seems too expensive' });
  const sigs = db.all<{ kind: string; subject_id: string; note: string; position: number | null; features: string }>('SELECT kind, subject_id, note, position, features FROM signals');
  const bySubject = new Map(sigs.map((s) => [s.subject_id + s.kind, s]));
  assert.ok(bySubject.get(`${seed.candidateId}save`), 'save logged');
  assert.equal(bySubject.get(`${other.candidateId}pass`)?.note, 'no React depth');
  assert.equal(bySubject.get(`${third.candidateId}pass`)?.note, '', 'unrelated note is not forwarded');
  assert.ok((bySubject.get(`${other.candidateId}pass`)?.position ?? 0) >= 1, 'rank position logged');
  assert.ok(JSON.parse(bySubject.get(`${other.candidateId}pass`)!.features).score > 0);
  assert.equal(repo.pipelineFor(db, role.id).filter((e) => e.candidateId === userId).length, 0);
});

test('candidate signals: vote and track log the rank position the person saw; matches carry change fields', async () => {
  const { db, cand, userId } = await setup();
  const m1 = (await cand.req('GET', '/api/humpty/matches')).body;
  assert.ok(m1.matches.length > 3 && m1.matches.every((m: Json) => m.fitNote === 'Your fit for this role'));
  assert.ok(!m1.matches.some((m: Json) => m.job.title === 'Junior Software Engineer'));
  const target = m1.matches[2].job.id;
  assert.equal((await cand.req('POST', `/api/humpty/jobs/${target}/vote`, { vote: 1 })).status, 200);
  assert.equal((await cand.req('PUT', `/api/humpty/tracker/${m1.matches[0].job.id}`, { status: 'saved' })).status, 200);
  assert.equal((await cand.req('PUT', `/api/humpty/tracker/${m1.matches[1].job.id}`, { status: 'applied' })).status, 200);
  const sigs = db.all<{ kind: string; subject_id: string; position: number | null; features: string }>('SELECT kind, subject_id, position, features FROM signals WHERE user_id = ?', userId);
  const vote = sigs.find((s) => s.kind === 'vote_up')!;
  assert.equal(vote.subject_id, target);
  assert.equal(vote.position, 3);
  assert.ok('skills' in JSON.parse(vote.features));
  assert.ok(sigs.some((s) => s.kind === 'track' && s.position === 1));
  assert.ok(sigs.some((s) => s.kind === 'apply' && s.position === 2));

  // change profile -> next fetch explains the move
  await cand.req('PATCH', '/api/humpty/profile', { skills: { add: ['Kubernetes', 'Terraform'], remove: ['GraphQL'] } });
  const m2 = (await cand.req('GET', '/api/humpty/matches')).body.matches;
  const moved = m2.filter((m: Json) => m.change);
  assert.ok(moved.length > 0, 'at least one score moved');
  assert.match(moved[0].change.reason, /^Because you (added|removed)/);
  assert.equal(moved[0].change.delta, moved[0].score - moved[0].change.previousScore);
  const home = (await cand.req('GET', '/api/humpty/feed')).body;
  const inFeed = [...home.top, ...home.recent].find((i: Json) => i.change);
  assert.ok(inFeed && inFeed.change.reason.startsWith('Because'));
});
