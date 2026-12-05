// Audit log of automated decisions: what is recorded, who can read it, that it cannot be edited, and that erasure keeps it honest.
import { verifyRoleCompany } from './hiring.testkit.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Hono } from 'hono';
import type { AuthEnv } from './auth.ts';
import { createApp } from './app.ts';
import { decisionsFor, logDecision, verifyAuditChain } from './audit.ts';
import { emptyBrief } from './brain/brief.ts';
import { emptyProfile } from './brain/profile.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import * as repo from './repo.ts';

process.env.HD_LLM = 'off';
config.trustProxy = true;
let ipSeq = 200;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
class Client {
  cookie = '';
  private ip = `10.8.${ipSeq++}.1`;
  private app: Hono<AuthEnv>;
  constructor(app: Hono<AuthEnv>) { this.app = app; }
  async req(method: string, path: string, json?: unknown): Promise<{ status: number; body: Json; text: string; headers: Headers }> {
    const res = await this.app.request(path, {
      method, headers: { 'x-forwarded-for': this.ip, ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) },
      body: json !== undefined ? JSON.stringify(json) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const text = await res.text();
    let body: Json = null;
    try { body = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, body, text, headers: res.headers };
  }
}

function world() {
  const db = openDb(':memory:');
  const app = createApp(db);
  const signup = async (email: string, name: string, role: 'candidate' | 'company') => {
    const c = new Client(app);
    assert.equal((await c.req('POST', '/api/auth/signup', { email, name, password: 'correct horse', role })).status, 200);
    return { c, id: db.get<{ id: string }>('SELECT id FROM users WHERE email = ?', email)!.id, email, name };
  };
  return { db, app, signup };
}

const profile = () => ({
  ...emptyProfile(), headline: 'Go engineer', summary: 'Backend', currentTitle: 'Backend Engineer', yearsExperience: 7, seniority: 'senior' as const,
  skills: ['Go', 'PostgreSQL', 'Kafka'], location: 'London, United Kingdom', remotePref: 'hybrid' as const, openness: 'active' as const, opennessKnown: true, completeness: 0.9,
});

async function scenario() {
  const w = world();
  const admin = await w.signup('admin@example.com', 'Admin', 'company');
  const boss = await w.signup('boss@example.com', 'Boss', 'company');
  const alice = await w.signup('alice@example.com', 'Alice Wonder', 'candidate');
  repo.saveProfile(w.db, alice.id, profile());
  await alice.c.req('POST', '/api/humpty/network', { optIn: true });
  const role = repo.createRole(w.db, { id: boss.id, email: boss.email, name: boss.name, role: 'company' }, 'Senior Backend Engineer', 'Crumb AI');
  repo.saveBrief(w.db, role.id, { ...emptyBrief('Senior Backend Engineer'), seniority: 'senior', levelKnown: true, skills: ['Go', 'PostgreSQL'], criteria: [{ id: 'c1', label: 'Go', weight: 5, must: true }], location: 'London', remote: 'hybrid', completeness: 0.9 });
  repo.setRoleListed(w.db, role.id, true);
  verifyRoleCompany(w.db, role.id);
  return { ...w, admin, boss, alice, roleId: role.id };
}

test('matches, shortlist, intro request and answer each leave a row, readable by the person they are about', async () => {
  const s = await scenario();
  assert.equal((await s.alice.c.req('GET', '/api/humpty/matches')).status, 200);
  const cands = (await s.boss.c.req('GET', `/api/dumpty/roles/${s.roleId}/candidates`)).body.candidates as Json[];
  const real = cands.find((c) => c.isDemo !== true && c.candidateId)!;
  assert.ok(real, 'Alice is shortlisted');
  const intro = await s.boss.c.req('POST', `/api/dumpty/roles/${s.roleId}/candidates/${real.candidateId}/intro`, { note: 'hello' });
  assert.equal(intro.status, 200, JSON.stringify(intro.body));
  const pending = (await s.alice.c.req('GET', '/api/humpty/intros')).body.intros as Json[];
  assert.equal((await s.alice.c.req('POST', `/api/humpty/intros/${pending[0].id}/decide`, { accept: false })).status, 200);

  const mine = (await s.alice.c.req('GET', '/api/me/decisions')).body;
  const kinds = (mine.decisions as Json[]).map((d) => d.kind);
  for (const k of ['match.scored', 'shortlist.produced', 'intro.requested', 'intro.answered']) assert.ok(kinds.includes(k), `${k} in ${kinds.join(',')}`);
  for (const d of mine.decisions as Json[]) {
    assert.equal(d.automated, d.kind === 'intro.answered' || d.kind === 'intro.requested' ? d.automated : true);
    assert.ok(Array.isArray(d.reasons) && d.howToOverride, `${d.kind} carries reasons and how to override`);
  }
  assert.match(mine.note, /groundwork|not a certification|human/i);

  // the employer sees the decisions they took part in under ?as=actor, and not Alice's match rows
  const theirs = (await s.boss.c.req('GET', '/api/me/decisions?as=actor')).body.decisions as Json[];
  assert.ok(theirs.some((d) => d.kind === 'intro.requested'));
  assert.equal(((await s.boss.c.req('GET', '/api/me/decisions')).body.decisions as Json[]).some((d) => d.kind === 'match.scored'), false);

  // no raw personal data: ids and summaries only
  const all = JSON.stringify(s.db.all('SELECT * FROM audit_log'));
  for (const leak of ['alice@example.com', 'Alice Wonder', 'boss@example.com']) assert.ok(!all.includes(leak), `audit_log must not contain ${leak}`);
  assert.equal((await s.alice.c.req('GET', '/api/me/decisions?as=nonsense')).status, 400);
});

test('export is a download, chain verifies for the admin only', async () => {
  const s = await scenario();
  await s.alice.c.req('GET', '/api/humpty/matches');
  const ex = await s.alice.c.req('GET', '/api/me/decisions/export');
  assert.equal(ex.status, 200);
  assert.match(ex.headers.get('content-disposition') ?? '', /attachment/);
  assert.ok(ex.body.aboutMe.length >= 1);
  assert.ok(Array.isArray(ex.body.triggeredByMe));
  assert.equal((await new Client(s.app).req('GET', '/api/me/decisions')).status, 401);
  const v = await s.admin.c.req('GET', '/api/admin/audit/verify');
  assert.equal(v.body.ok, true);
  assert.ok(v.body.rows >= 1);
  assert.equal((await s.boss.c.req('GET', '/api/admin/audit/verify')).status, 403);
});

test('the log is append-only: UPDATE and DELETE are refused, and a doctored row breaks the chain', async () => {
  const s = await scenario();
  await s.alice.c.req('GET', '/api/humpty/matches');
  logDecision(s.db, { kind: 'match.scored', subject: s.alice.id, ref: 'x', inputs: { a: 1 }, reasons: ['r'], outcome: { o: 1 } });
  assert.throws(() => s.db.run('DELETE FROM audit_log'), /append-only/i);
  assert.throws(() => s.db.run("UPDATE audit_log SET outcome = 'tampered'"), /append-only/i);
  assert.throws(() => s.db.run("UPDATE audit_log SET hash = 'x'"), /append-only/i);
  assert.equal(verifyAuditChain(s.db).ok, true);
  // someone with raw file access drops the triggers and edits a row: the hash chain still shows it
  s.db.raw.exec('DROP TRIGGER audit_no_update');
  s.db.run("UPDATE audit_log SET outcome = 'doctored' WHERE id = (SELECT MIN(id) FROM audit_log)");
  const broken = verifyAuditChain(s.db);
  assert.equal(broken.ok, false);
  assert.ok(broken.brokenAt !== null);
});

test('logDecision never throws and can skip an identical repeat', async () => {
  const s = await scenario();
  const row = { kind: 'match.scored' as const, subject: s.alice.id, ref: 'same', inputs: { n: 1 }, reasons: ['why'], outcome: { o: 1 }, dedupe: true };
  logDecision(s.db, row);
  logDecision(s.db, row);
  assert.equal(decisionsFor(s.db, s.alice.id, {}).filter((d) => d.ref === 'same').length, 1);
  logDecision(s.db, { ...row, outcome: { o: 2 } });
  assert.equal(decisionsFor(s.db, s.alice.id, {}).filter((d) => d.ref === 'same').length, 2);
  s.db.raw.exec('DROP TABLE audit_log');
  assert.doesNotThrow(() => logDecision(s.db, row), 'a logging failure must never break the decision itself');
});

test('erasing a person blanks them in the log without breaking the chain', async () => {
  const s = await scenario();
  await s.alice.c.req('GET', '/api/humpty/matches');
  await s.boss.c.req('GET', `/api/dumpty/roles/${s.roleId}/candidates`);
  const before = s.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log WHERE subject = ?', s.alice.id)!.n;
  assert.ok(before >= 1);
  assert.equal((await s.alice.c.req('DELETE', '/api/me', { password: 'correct horse' })).status, 200);
  assert.equal(s.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log WHERE subject = ?', s.alice.id)!.n, 0);
  assert.equal(s.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log WHERE subject = 'erased'")!.n, before, 'rows stay, the person goes');
  assert.equal(verifyAuditChain(s.db).ok, true);
});
