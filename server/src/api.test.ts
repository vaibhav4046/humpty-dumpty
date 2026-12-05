import test from 'node:test';
import assert from 'node:assert/strict';
import type { Hono } from 'hono';
import type { AuthEnv } from './auth.ts';
import { createApp } from './app.ts';
import { openDb } from './db.ts';
import { seedDatabase } from './seed.ts';
import { processDueIntros } from './services.ts';
import { verifyRoleCompany } from './hiring.testkit.ts';

process.env.HD_LLM = 'off';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

class Client {
  cookie = '';
  private app: Hono<AuthEnv>;
  constructor(app: Hono<AuthEnv>) {
    this.app = app;
  }
  async req(method: string, path: string, json?: unknown): Promise<{ status: number; body: Json; text: string }> {
    const res = await this.app.request(path, {
      method,
      headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) },
      body: json !== undefined ? JSON.stringify(json) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const text = await res.text();
    let body: Json = null;
    try {
      body = JSON.parse(text);
    } catch {
      /* sse */
    }
    return { status: res.status, body, text };
  }
  async chat(path: string, json: unknown): Promise<Json[]> {
    const { text } = await this.req('POST', path, json);
    return text.split('\n').filter((l) => l.startsWith('data:')).map((l) => JSON.parse(l.slice(5)));
  }
}

test('full two-sided flow: candidate interview -> matches; company brief -> shortlist -> consent intro -> outbox', async () => {
  const db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  const cand = new Client(app);
  const boss = new Client(app);

  assert.equal((await cand.req('GET', '/api/humpty/history')).status, 401);
  const su = await cand.req('POST', '/api/auth/signup', { email: 'sam@example.com', name: 'Sam Rivera', password: 'correct horse', role: 'candidate' });
  assert.equal(su.status, 200);
  assert.equal((await cand.req('POST', '/api/auth/signup', { email: 'sam@example.com', name: 'x', password: 'correct horse', role: 'candidate' })).status, 409);
  assert.equal((await cand.req('GET', '/api/dumpty/roles')).status, 403, 'candidate cannot use hiring API');

  const hist = await cand.req('GET', '/api/humpty/history');
  assert.equal(hist.body.messages.length, 1);
  const answers = [
    "I'm a senior backend engineer at Acme Pay", '7 years', 'Go, PostgreSQL, Kafka, Kubernetes and distributed systems',
    'I want to own a critical system', 'London, hybrid', '£110-140k', 'nothing really', "I'm actively looking",
  ];
  for (const a of answers) {
    const evs = await cand.chat('/api/humpty/chat', { text: a });
    assert.ok(evs.some((e) => e.type === 'delta') && evs.at(-1).type === 'done', JSON.stringify(evs.at(-1)));
  }
  const prof = (await cand.req('GET', '/api/humpty/profile')).body.profile;
  assert.ok(prof.completeness >= 0.9, `completeness ${prof.completeness}`);

  const matches = (await cand.req('GET', '/api/humpty/matches')).body;
  assert.ok(matches.ready && matches.matches.length > 3);
  assert.ok(matches.matches[0].reasons.length > 0);
  const jobId = matches.matches[0].job.id;
  assert.equal((await cand.req('POST', `/api/humpty/jobs/${jobId}/vote`, { vote: -1 })).status, 200);
  assert.ok(!(await cand.req('GET', '/api/humpty/matches')).body.matches.some((m: Json) => m.job.id === jobId), 'disliked job hidden');
  assert.equal((await cand.req('PUT', `/api/humpty/tracker/${matches.matches[1].job.id}`, { status: 'applied' })).status, 200);
  assert.equal((await cand.req('GET', '/api/humpty/tracker')).body.items.length, 1);
  await cand.req('POST', '/api/humpty/network', { optIn: true });

  const fb = (await cand.req('POST', '/api/humpty/mock/feedback', { question: 'q', answer: 'I led a migration that cut p99 latency by 40% because we replaced the queue; as a result we saved two engineers a week and I learned to measure first.' })).body;
  assert.ok(fb.score >= 60 && fb.strengths.length, JSON.stringify(fb));
  assert.ok((await cand.req('GET', '/api/humpty/salary')).body.benchmark);

  // ---- company ----
  await boss.req('POST', '/api/auth/signup', { email: 'dana@example.com', name: 'Dana Kim', password: 'correct horse', role: 'company' });
  const role = (await boss.req('POST', '/api/dumpty/roles', { title: 'Backend Engineer', company: 'Crumb AI' })).body.role;
  const jd = 'We are hiring a senior backend engineer.\n- Must have 5+ years of backend experience in Go\n- Has scaled PostgreSQL in production\n- Experience with Kafka\nLondon, hybrid. £100-140k.';
  const evs = await boss.chat('/api/dumpty/chat', { roleId: role.id, text: jd });
  assert.ok(evs.some((e) => e.type === 'brief'));
  const cands = (await boss.req('GET', `/api/dumpty/roles/${role.id}/candidates`)).body.candidates;
  assert.ok(cands.length >= 3, `candidates ${cands.length}`);
  assert.ok(cands.every((c: Json) => c.stage === 'new'));
  const real = cands.find((c: Json) => c.candidateId === su.body.user.id);
  assert.ok(real, 'opted-in real candidate appears in the network');
  const seed = cands.find((c: Json) => c.source === 'seed');
  assert.ok(seed);

  await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/${seed.candidateId}/save`, {});
  let pipe = (await boss.req('GET', `/api/dumpty/roles/${role.id}/pipeline`)).body.items;
  assert.equal(pipe[0].stage, 'saved');
  assert.ok(!(await boss.req('GET', `/api/dumpty/roles/${role.id}/candidates`)).body.candidates.some((c: Json) => c.candidateId === seed.candidateId), 'saved candidate leaves the new list');

  assert.equal((await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/${seed.candidateId}/intro`, {})).status, 200);
  pipe = (await boss.req('GET', `/api/dumpty/roles/${role.id}/pipeline`)).body.items;
  assert.equal(pipe.find((p: Json) => p.candidateId === seed.candidateId).stage, 'intro_requested');
  assert.equal((await boss.req('PUT', `/api/dumpty/roles/${role.id}/pipeline/${seed.candidateId}`, { stage: 'intro_made' })).status, 409, 'cannot skip consent');
  await processDueIntros(db, Date.now() + 60_000);
  pipe = (await boss.req('GET', `/api/dumpty/roles/${role.id}/pipeline`)).body.items;
  assert.ok(['intro_made', 'archived'].includes(pipe.find((p: Json) => p.candidateId === seed.candidateId).stage));

  // real candidate: pitch goes to their Humpty; boss gets no contact until they say yes
  assert.equal((await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/${real.candidateId}/intro`, {})).status, 403, 'a real person is never contacted under an unverified company name');
  verifyRoleCompany(db, role.id);
  await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/${real.candidateId}/intro`, {});
  const mailBefore = (await boss.req('GET', '/api/outbox')).body.emails.filter((m: Json) => m.body.includes('sam@example.com'));
  assert.equal(mailBefore.length, 0, 'no contact info before consent');
  const intros = (await cand.req('GET', '/api/humpty/intros')).body.intros;
  assert.equal(intros.length, 1);
  assert.ok(intros[0].pitch.length > 10);
  await cand.req('POST', `/api/humpty/intros/${intros[0].id}/decide`, { accept: true });
  const mailAfter = (await boss.req('GET', '/api/outbox')).body.emails.filter((m: Json) => m.body.includes('sam@example.com'));
  assert.equal(mailAfter.length, 1, 'contact shared after yes');
  assert.equal((await boss.req('PUT', `/api/dumpty/roles/${role.id}/pipeline/${real.candidateId}`, { stage: 'hired' })).status, 200);

  const vers = (await boss.req('GET', `/api/dumpty/roles/${role.id}/brief/versions`)).body.versions;
  assert.ok(vers.length >= 2);
  assert.equal((await boss.req('POST', `/api/dumpty/roles/${role.id}/brief/restore`, { version: vers.at(-1).version })).status, 200);
  await boss.req('PATCH', `/api/dumpty/roles/${role.id}`, { blind: true });
  const blind = (await boss.req('GET', `/api/dumpty/roles/${role.id}/candidates`)).body;
  assert.ok(blind.candidates.every((c: Json) => c.name.startsWith('Candidate ')));
  const fair = (await boss.req('GET', `/api/dumpty/roles/${role.id}/fairness`)).body;
  assert.equal(fair.maxScoreDifferenceWhenNamesShuffled, 0);
});

test('security: ownership, content-type, webhook SSRF guard, cross-tenant isolation', async () => {
  const db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  const a = new Client(app);
  const b = new Client(app);
  await a.req('POST', '/api/auth/signup', { email: 'a@example.com', name: 'A', password: 'correct horse', role: 'company' });
  await b.req('POST', '/api/auth/signup', { email: 'b@example.com', name: 'B', password: 'correct horse', role: 'company' });
  const role = (await a.req('POST', '/api/dumpty/roles', { title: 'Eng', company: 'A Co' })).body.role;
  assert.equal((await b.req('GET', `/api/dumpty/roles/${role.id}`)).status, 404, 'other tenant cannot read role');
  assert.equal((await b.req('GET', `/api/dumpty/roles/${role.id}/candidates`)).status, 404);
  assert.equal((await b.req('POST', `/api/dumpty/roles/${role.id}/candidates/seed_cand_001/intro`, {})).status, 404);
  const res = await app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{"email":"a@example.com","password":"x"}' });
  assert.equal(res.status, 415);
  assert.equal((await a.req('POST', '/api/dumpty/webhooks', { url: 'http://127.0.0.1:9999/hook' })).status, 400);
  assert.equal((await a.req('POST', '/api/dumpty/webhooks', { url: 'http://169.254.169.254/latest' })).status, 400);
  assert.equal((await a.req('POST', '/api/auth/login', { email: 'a@example.com', password: 'wrong password' })).status, 401);
  assert.equal((await a.req('POST', '/api/auth/signup', { email: 'bad', name: 'x', password: 'short', role: 'candidate' })).status, 400);
});
