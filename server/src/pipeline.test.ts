// The hiring pipeline after the shortlist: verified company gate, stage rules (and the archived -> hired regression), outcomes the
// candidate always hears, the event log and funnel, roles from a job description or an ATS job, webhook retries, salary ranges.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Hono } from 'hono';
import type { HiringBrief, Job } from '../../shared/types.ts';
import type { AuthEnv } from './auth.ts';
import { createApp } from './app.ts';
import { openDb, nowIso } from './db.ts';
import { verifyRoleCompany } from './hiring.testkit.ts';
import { allowedMoves, computeFunnel, moveError } from './pipeline.ts';
import * as repo from './repo.ts';
import { seedDatabase } from './seed.ts';
import { fireWebhooks } from './services.ts';
import { extractSalary } from './skills.ts';
import { briefCompleteness, briefFromText, confirmInferred, emptyBrief, extractBriefPatch, mergeBrief, nextBriefField } from './brain/brief.ts';

process.env.HD_LLM = 'off';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

class Client {
  cookie = '';
  private readonly app: Hono<AuthEnv>;
  constructor(app: Hono<AuthEnv>) { this.app = app; }
  async req(method: string, path: string, json?: unknown): Promise<{ status: number; body: Json }> {
    const res = await this.app.request(path, { method, headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) }, body: json !== undefined ? JSON.stringify(json) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const text = await res.text();
    try { return { status: res.status, body: JSON.parse(text) }; } catch { return { status: res.status, body: text }; }
  }
}

async function world() {
  const db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  const boss = new Client(app);
  const cand = new Client(app);
  await boss.req('POST', '/api/auth/signup', { email: 'boss@pipe.dev', name: 'Bea Boss', password: 'correct horse', role: 'company' });
  const cu = (await cand.req('POST', '/api/auth/signup', { email: 'cara@pipe.dev', name: 'Cara Cand', password: 'correct horse', role: 'candidate' })).body.user;
  await cand.req('GET', '/api/humpty/history'); // creates the candidate record
  const role = (await boss.req('POST', '/api/dumpty/roles', { title: 'Senior Backend Engineer', company: 'Pipe Co' })).body.role;
  return { db, boss, cand, role, candId: cu.id as string };
}

const decide = async (cand: Client, accept: boolean): Promise<void> => {
  const intro = (await cand.req('GET', '/api/humpty/intros')).body.intros[0];
  assert.equal((await cand.req('POST', `/api/humpty/intros/${intro.id}/decide`, { accept })).status, 200);
};
const stageOf = (db: ReturnType<typeof openDb>, roleId: string, cid: string) => repo.pipelineFor(db, roleId).find((e) => e.candidateId === cid)?.stage;

test('transition table: hire only after a yes and from intro made / screen / interview / offer; consent stages are never hand-set', () => {
  assert.equal(moveError('archived', 'hired', 'declined') !== null, true, 'the reproduced bug: a decliner cannot be hired');
  assert.ok(moveError('saved', 'hired', null));
  assert.ok(moveError('intro_requested', 'screen', 'requested'), 'nothing past the request without a yes');
  assert.equal(moveError('intro_made', 'hired', 'accepted'), null);
  assert.equal(moveError('intro_made', 'screen', 'accepted'), null);
  assert.equal(moveError('offer', 'interview', 'accepted'), null, 'moving back inside the process is fine');
  assert.equal(moveError('archived', 'interview', 'accepted'), null, 'an archived yes can be picked up again');
  assert.ok(moveError('archived', 'hired', 'accepted'), 'but not hired straight from archived');
  assert.ok(moveError('withdrawn', 'hired', 'withdrawn'));
  assert.equal(moveError('withdrawn', 'archived', 'withdrawn'), null);
  assert.ok(moveError('saved', 'intro_made', null), 'consent flow only');
  assert.ok(moveError('hired', 'saved', 'accepted'));
  assert.equal(moveError('withdrawn', 'withdrawn', 'withdrawn'), null, 'no-op stays allowed');
  assert.deepEqual(allowedMoves('intro_made', 'accepted'), ['intro_made', 'screen', 'interview', 'offer', 'hired', 'archived']);
  assert.deepEqual(allowedMoves('archived', 'declined'), ['archived', 'saved']);
});

test('regression: a candidate who declined (archived) cannot be moved to hired, and nothing is sent', async () => {
  const { db, boss, cand, role, candId } = await world();
  verifyRoleCompany(db, role.id);
  assert.equal((await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/${candId}/intro`, {})).status, 200);
  await decide(cand, false);
  assert.equal(stageOf(db, role.id, candId), 'archived');
  const res = await boss.req('PUT', `/api/dumpty/roles/${role.id}/pipeline/${candId}`, { stage: 'hired' });
  assert.equal(res.status, 409);
  assert.match(res.body.error, /saying yes/);
  assert.equal(stageOf(db, role.id, candId), 'archived');
  assert.equal(repo.pipelineEvents(db, role.id).filter((e) => e.to === 'hired').length, 0);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM outbox WHERE subject LIKE '%hired%'")?.n, 0);
  assert.equal((await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/${candId}/save`, {})).status, 200, 'saving a decliner again is harmless');
});

test('verified company: real people need it (403 before), demo people do not, and the candidate sees the badge and the stage', async () => {
  const { db, boss, cand, role, candId } = await world();
  const blocked = await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/${candId}/intro`, {});
  assert.equal(blocked.status, 403);
  assert.match(blocked.body.error, /verify your company/);
  assert.equal((await cand.req('GET', '/api/humpty/intros')).body.intros.length, 0, 'nothing reached the candidate');
  const seedId = db.get<{ id: string }>("SELECT id FROM candidates WHERE source = 'seed' LIMIT 1")!.id;
  assert.equal((await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/${seedId}/intro`, {})).status, 200, 'the demo flow still works');

  verifyRoleCompany(db, role.id, 'pipeco.example');
  assert.equal((await boss.req('GET', `/api/dumpty/roles/${role.id}`)).body.role.companyVerified, true);
  assert.equal((await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/${candId}/intro`, {})).status, 200);
  const card = (await cand.req('GET', '/api/humpty/intros')).body.intros[0].card;
  assert.deepEqual(card.verifiedCompany, { name: 'Pipe Co', domain: 'pipeco.example', domainMatch: true });
  assert.equal(card.stage, 'intro_requested');

  // a claim that moves to another account stops counting
  db.run("UPDATE companies SET claimed_by = 'someone-else' WHERE id = ?", repo.getRole(db, role.id)!.companyId!);
  assert.equal(repo.getRole(db, role.id)!.companyVerified, false);
});

test('creating a role for a claimed company links it; a company id that is not yours is refused', async () => {
  const { db, boss } = await world();
  const me = db.get<{ id: string }>("SELECT id FROM users WHERE email = 'boss@pipe.dev'")!.id;
  db.run('INSERT INTO companies (id, domain, name, claimed_by, claimed_at, created_at) VALUES (?, ?, ?, ?, ?, ?)', 'co_mine', 'mine.example', 'Mine Ltd', me, nowIso(), nowIso());
  db.run('INSERT INTO companies (id, domain, name, claimed_by, claimed_at, created_at) VALUES (?, ?, ?, ?, ?, ?)', 'co_theirs', 'theirs.example', 'Theirs', 'u_other', nowIso(), nowIso());
  const byName = (await boss.req('POST', '/api/dumpty/roles', { title: 'Data Engineer', company: 'mine ltd' })).body.role;
  assert.equal(byName.companyId, 'co_mine');
  assert.equal(byName.company, 'Mine Ltd');
  assert.equal(byName.companyVerified, true);
  assert.equal((await boss.req('POST', '/api/dumpty/roles', { title: 'Data Engineer', company: 'x', companyId: 'co_theirs' })).status, 403);
  assert.equal((await boss.req('POST', '/api/dumpty/roles', { title: 'Data Engineer', company: 'Someone Else Inc' })).body.role.companyVerified, false);
});

test('full process: screen -> interview -> offer -> hired, the candidate is told, events are logged and the funnel adds up', async () => {
  const { db, boss, cand, role, candId } = await world();
  verifyRoleCompany(db, role.id);
  await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/${candId}/intro`, {});
  assert.equal((await boss.req('PUT', `/api/dumpty/roles/${role.id}/pipeline/${candId}`, { stage: 'screen' })).status, 409, 'no screen before the yes');
  await decide(cand, true);
  for (const stage of ['screen', 'interview', 'offer']) {
    const r = await boss.req('PUT', `/api/dumpty/roles/${role.id}/pipeline/${candId}`, { stage, note: `private ${stage} note` });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.board.counts[stage], 1);
  }
  const board = (await boss.req('GET', `/api/dumpty/roles/${role.id}/pipeline/board`)).body;
  assert.deepEqual(board.stages.offer[0].moves, ['offer', 'screen', 'interview', 'hired', 'archived']);
  const hire = await boss.req('PUT', `/api/dumpty/roles/${role.id}/pipeline/${candId}`, { stage: 'hired', note: 'private', candidateNote: 'Welcome aboard!' });
  assert.equal(hire.status, 200);
  assert.equal(hire.body.notified, true);
  const mail = (await cand.req('GET', '/api/outbox')).body.emails.find((m: Json) => /hired/.test(m.subject));
  assert.ok(mail, 'the candidate got the outcome by email');
  assert.match(mail.body, /Welcome aboard!/);
  assert.ok(!mail.body.includes('private'), 'the employer note stays private');
  const humpty = repo.recentMessages(db, candId, 'humpty', 'discover', 50).map((m) => m.text).join('\n');
  assert.match(humpty, /marked you as hired/, 'and in-app, in their Humpty chat');
  assert.equal((await cand.req('GET', '/api/humpty/intros')).body.intros[0].card.stage, 'hired');

  const ev = repo.pipelineEvents(db, role.id).filter((e) => e.candidateId === candId);
  assert.deepEqual(ev.map((e) => [e.from, e.to]), [[null, 'intro_requested'], ['intro_requested', 'intro_made'], ['intro_made', 'screen'], ['screen', 'interview'], ['interview', 'offer'], ['offer', 'hired']]);
  assert.ok(ev.slice(2).every((e) => e.actor !== 'system'), 'employer moves carry the employer as actor');
  assert.equal(ev[2].note, 'private screen note');

  const f = (await boss.req('GET', `/api/dumpty/roles/${role.id}/funnel`)).body;
  assert.equal(f.reached.intro_requested, 1);
  assert.equal(f.reached.hired, 1);
  assert.equal(f.current.hired, 1);
  assert.deepEqual(f.conversion.find((c: Json) => c.to === 'hired'), { from: 'offer', to: 'hired', pct: 100 });
  assert.equal(typeof f.medianDaysIntroToHire, 'number');
  assert.equal(f.hires, 1);
});

test('a pass after the intro tells the candidate kindly (with only the note meant for them); a quiet pass on a stranger stays quiet', async () => {
  const { db, boss, cand, role, candId } = await world();
  verifyRoleCompany(db, role.id);
  await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/${candId}/intro`, {});
  await decide(cand, true);
  await boss.req('PUT', `/api/dumpty/roles/${role.id}/pipeline/${candId}`, { stage: 'screen' });
  const pass = await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/${candId}/pass`, { note: 'weak Go, internal only', candidateNote: 'We went with someone with more payments experience. Thank you!' });
  assert.equal(pass.status, 200);
  const mail = (await cand.req('GET', '/api/outbox')).body.emails.find((m: Json) => m.subject.startsWith('An update on'));
  assert.ok(mail);
  assert.match(mail.body, /more payments experience/);
  assert.ok(!mail.body.includes('weak Go'));
  assert.equal(stageOf(db, role.id, candId), 'archived');

  const seedId = db.get<{ id: string }>("SELECT id FROM candidates WHERE source = 'seed' LIMIT 1")!.id;
  const before = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM outbox')!.n;
  assert.equal((await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/${seedId}/pass`, {})).status, 200);
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM outbox')!.n, before, 'nobody heard of this role, nothing to tell');
});

test('regression: a pass (or archive) while the intro is pending withdraws it; a later accept is 409 and shares nothing', async () => {
  for (const how of ['pass', 'archive'] as const) {
    const { db, boss, cand, role, candId } = await world();
    verifyRoleCompany(db, role.id);
    assert.equal((await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/${candId}/intro`, {})).status, 200);
    const moved = how === 'pass'
      ? await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/${candId}/pass`, {})
      : await boss.req('PUT', `/api/dumpty/roles/${role.id}/pipeline/${candId}`, { stage: 'archived' });
    assert.equal(moved.status, 200, how);
    const intro = (await cand.req('GET', '/api/humpty/intros')).body.intros[0];
    assert.equal(intro.status, 'withdrawn', `${how}: the candidate sees it withdrawn`);
    assert.equal(intro.card.alreadyShared, false, `${how}: nothing was shared`);
    const accept = await cand.req('POST', `/api/humpty/intros/${intro.id}/decide`, { accept: true });
    assert.equal(accept.status, 409, how);
    assert.equal(repo.getIntro(db, role.id, candId)?.status, 'withdrawn');
    assert.equal(stageOf(db, role.id, candId), 'archived');
    const introMails = (await boss.req('GET', '/api/outbox')).body.emails.filter((m: Json) => m.subject.startsWith('Introduction:'));
    assert.equal(introMails.length, 0, `${how}: no contact details reached the employer`);
  }
});

test('funnel math: reached is cumulative, entries from before the log count, median days intro -> hire', () => {
  const ev = (cid: string, to: string, at: string) => ({ candidateId: cid, from: null, to: to as never, note: '', actor: 'x', at });
  const f = computeFunnel([
    ev('a', 'intro_requested', '2026-01-01T00:00:00Z'), ev('a', 'intro_made', '2026-01-02T00:00:00Z'), ev('a', 'interview', '2026-01-05T00:00:00Z'), ev('a', 'hired', '2026-01-12T00:00:00Z'),
    ev('b', 'intro_requested', '2026-01-01T00:00:00Z'), ev('b', 'intro_made', '2026-01-03T00:00:00Z'), ev('b', 'hired', '2026-01-07T00:00:00Z'),
    ev('c', 'intro_requested', '2026-01-01T00:00:00Z'), ev('c', 'archived', '2026-01-02T00:00:00Z'),
  ], [{ candidateId: 'a', stage: 'hired' }, { candidateId: 'b', stage: 'hired' }, { candidateId: 'c', stage: 'archived' }, { candidateId: 'old', stage: 'saved' }]);
  assert.equal(f.reached.saved, 4);
  assert.equal(f.reached.intro_requested, 3);
  assert.equal(f.reached.intro_made, 2);
  assert.equal(f.reached.screen, 2, 'reaching interview counts as having passed screen');
  assert.equal(f.reached.hired, 2);
  assert.equal(f.conversion.find((c) => c.to === 'intro_made')?.pct, 67);
  assert.equal(f.medianDaysIntroToHire, 7, 'median of 10 and 4 days');
  assert.equal(computeFunnel([], []).medianDaysIntroToHire, null);
});

test('role from a pasted job description: title, criteria, pay range and the briefing slots are filled; company is required', async () => {
  const { boss } = await world();
  const jd = 'We are hiring a Senior Backend Engineer to own our payments ledger.\nYou will join the Payments team of 6 engineers and report to the CTO.\nRequirements: Go, PostgreSQL, Kafka.\nNice to have: fintech experience, open source.\nSalary 90000-120000 GBP. Hybrid in Leeds.\nOur process: intro call, take-home, team interview.';
  assert.equal((await boss.req('POST', '/api/dumpty/roles/from-text', { text: jd })).status, 400, 'company needed');
  const r = await boss.req('POST', '/api/dumpty/roles/from-text', { text: jd, company: 'Pipe Co' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const b: HiringBrief = r.body.brief;
  assert.equal(r.body.role.title, 'Senior Backend Engineer');
  assert.equal(b.salaryMin, 90000);
  assert.equal(b.salaryMax, 120000);
  assert.equal(b.reportsTo, 'CTO');
  assert.match(b.team ?? '', /Payments team of 6/);
  assert.deepEqual(b.interviewSteps, ['intro call', 'take-home', 'team interview']);
  assert.deepEqual(b.niceToHaves, ['fintech experience', 'open source']);
  assert.ok(b.skills.includes('Go'));
  assert.ok(b.completeness < 1, 'why it is open, signals and the pitch are still asked');
});

test('role from an ATS job: only for a board of a company this user claimed', async () => {
  const { db, boss } = await world();
  const me = db.get<{ id: string }>("SELECT id FROM users WHERE email = 'boss@pipe.dev'")!.id;
  const job: Job = { id: 'gh_acme_1', company: 'Acme', title: 'Staff Data Engineer', description: 'Build our data platform. Must have: Python, Spark, Airflow. Remote in the UK.', skills: ['Python', 'Spark'], seniority: 'staff', location: 'London', remote: 'remote', salaryMin: 110000, salaryMax: 140000, currency: 'GBP', source: 'greenhouse:acme', url: 'https://boards.greenhouse.io/acme/jobs/1', postedAt: nowIso() };
  repo.upsertJob(db, job);
  assert.equal((await boss.req('POST', '/api/dumpty/roles/from-job/gh_acme_1', {})).status, 403, 'board not claimed by this user');
  db.run('INSERT INTO companies (id, domain, name, board_id, claimed_by, claimed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', 'co_acme', 'acme.example', 'Acme', 'greenhouse:acme', me, nowIso(), nowIso());
  const r = await boss.req('POST', '/api/dumpty/roles/from-job/gh_acme_1', {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.role.companyId, 'co_acme');
  assert.equal(r.body.role.companyVerified, true);
  assert.equal(r.body.brief.salaryMax, 140000);
  assert.equal(r.body.brief.seniority, 'staff');
  assert.ok(r.body.brief.skills.includes('Spark'));
  assert.equal((await boss.req('POST', '/api/dumpty/roles/from-job/nope', {})).status, 404);
});

test('webhooks: signed, retried on 5xx and network errors with backoff, not on 4xx, and every delivery is logged', async () => {
  const db = openDb(':memory:');
  db.run('INSERT INTO webhooks (id, owner_id, url, secret, created_at) VALUES (?, ?, ?, ?, ?)', 'wh1', 'u1', 'https://93.184.216.34/hook', 's3cret', nowIso());
  const script = (codes: Array<number | 'boom'>) => {
    const seen: Array<{ sig: string | null }> = [];
    const send = (async (_url: string, init: RequestInit) => {
      seen.push({ sig: new Headers(init.headers).get('x-hd-signature') });
      const c = codes[Math.min(seen.length - 1, codes.length - 1)];
      if (c === 'boom') throw new Error('socket hang up');
      return new Response('', { status: c });
    }) as unknown as Parameters<typeof fireWebhooks>[4];
    return { send, seen };
  };
  const last = () => db.get<{ status: string; attempts: number; http_status: number | null; error: string }>('SELECT status, attempts, http_status, error FROM webhook_deliveries ORDER BY rowid DESC LIMIT 1')!;

  let s = script([500, 'boom', 200]);
  await fireWebhooks(db, 'u1', 'candidate.hired', { x: 1 }, s.send, [0, 0, 0]);
  assert.equal(s.seen.length, 3);
  assert.ok(s.seen.every((x) => /^sha256=[0-9a-f]{64}$/.test(x.sig ?? '')), 'every attempt is signed');
  assert.deepEqual({ ...last() }, { status: 'delivered', attempts: 3, http_status: 200, error: '' });

  s = script([404]);
  await fireWebhooks(db, 'u1', 'intro.requested', {}, s.send, [0, 0, 0]);
  assert.equal(s.seen.length, 1, 'a 4xx is not retried');
  assert.equal(last().status, 'failed');

  s = script([503]);
  await fireWebhooks(db, 'u1', 'intro.requested', {}, s.send, [0, 0, 0]);
  assert.equal(s.seen.length, 4, 'first try + 3 retries');
  assert.deepEqual({ ...last() }, { status: 'failed', attempts: 4, http_status: 503, error: 'HTTP 503' });

  db.run("INSERT INTO webhooks (id, owner_id, url, secret, created_at) VALUES ('wh2', 'u2', 'https://127.0.0.1/x', 's', ?)", nowIso());
  s = script([200]);
  await fireWebhooks(db, 'u2', 'intro.requested', {}, s.send, [0, 0, 0]);
  assert.equal(s.seen.length, 0);
  assert.equal(last().status, 'blocked');
});

test('salary ranges: every common way of writing a range keeps both ends (regression: "90000-120000 GBP" read as 120000-120000)', () => {
  const cases: Array<[string, number, number, string]> = [
    ['90000-120000 GBP', 90000, 120000, 'GBP'],
    ['90-120k GBP', 90000, 120000, 'GBP'],
    ['£90k–£120k', 90000, 120000, 'GBP'],
    ['90,000 - 120,000 GBP', 90000, 120000, 'GBP'],
    ['$150k-$180k', 150000, 180000, 'USD'],
    ['90000 to 120000', 90000, 120000, 'GBP'],
    ['salary 90000 - 120000', 90000, 120000, 'GBP'],
    ['€70,000 to €85,000 a year', 70000, 85000, 'EUR'],
  ];
  for (const [text, min, max, cur] of cases) assert.deepEqual(extractSalary(text), { min, max, currency: cur }, text);
  assert.equal(extractSalary('we serve 20000 to 50000 users a day'), null, 'not pay');
  assert.deepEqual(extractSalary('up to £120k'), { min: null, max: 120000, currency: 'GBP' });
  const p = extractBriefPatch('Pay is 90000-120000 GBP', 'comp', emptyBrief('x'));
  assert.equal(p.salaryMin, 90000);
  assert.equal(p.salaryMax, 120000);
});

test('briefing: one rich message is not "done"; guessed must-haves and a drafted pitch need the manager to confirm', () => {
  const rich = mergeBrief(emptyBrief(''), extractBriefPatch('Hiring a Senior Backend Engineer in London, hybrid. Must have Go, PostgreSQL and Kafka. Salary £90k-£120k. Ideally has built a team.', 'role', emptyBrief('')));
  assert.ok(rich.completeness < 1, `one message -> ${rich.completeness}`);
  assert.ok(nextBriefField(rich), 'there is still a follow-up');
  assert.equal(rich.pitchDrafted, true, 'Dumpty drafted a pitch on its own');
  assert.ok(nextBriefField({ ...rich, team: 't', whyOpen: 'w', interviewSteps: ['a'], niceToHaves: ['none'] }) === 'pitch', 'the drafted pitch is still asked about');

  // the skills fallback only guesses: those must-haves wait for a yes
  const guessed = mergeBrief(emptyBrief('Engineer'), extractBriefPatch('Go, Rust and Python', 'skills', emptyBrief('Engineer')));
  const withThird = { ...guessed, criteria: [...guessed.criteria, { id: 'c3', label: 'Ships often', weight: 3, must: false }] };
  assert.equal(nextBriefField(withThird), 'role');
  assert.ok(withThird.criteria.some((c) => c.inferred), 'marked as inferred');
  const before = briefCompleteness({ ...withThird, roleSummary: 'Own the platform end to end.' });
  const yes = confirmInferred(withThird, 'yes, that is right')!;
  assert.ok(yes.criteria.every((c) => !c.inferred));
  assert.ok(briefCompleteness({ ...yes, roleSummary: 'Own the platform end to end.' }) > before, 'confirmed must-haves count');
  const no = confirmInferred(withThird, 'no, Python is only a nice to have')!;
  assert.equal(no.criteria.find((c) => /python/i.test(c.label))?.must, false);
  assert.equal(no.criteria.find((c) => /go$/i.test(c.label))?.must, true);
  assert.equal(confirmInferred(withThird, 'Leeds, hybrid'), null, 'not an answer to the question');
});

test('brief from text never invents: a short description leaves the rest to the chat', () => {
  const b = briefFromText('We need a designer for our app. Figma.', '');
  assert.equal(b.salaryMin, null);
  assert.equal(b.team, undefined);
  assert.ok(b.completeness < 0.6);
});
