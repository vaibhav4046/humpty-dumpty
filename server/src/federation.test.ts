// Federation: two in-process instances wired through a fake fetch. Nothing here touches the real network.
import { verifyRoleCompany } from './hiring.testkit.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Hono } from 'hono';
import type { AuthEnv } from './auth.ts';
import { createApp } from './app.ts';
import { config } from './config.ts';
import { emptyBrief } from './brain/brief.ts';
import { emptyProfile } from './brain/profile.ts';
import { openDb } from './db.ts';
import type { Db } from './db.ts';
import { PROTOCOL, cardIdFor, getIdentity, newNonce, signDoc } from './federation.crypto.ts';
import { checkUrl, makeNet } from './federation.net.ts';
import { fedDeps } from './federation.ts';
import * as repo from './repo.ts';

process.env.HD_LLM = 'off';
// every Client gets its own forwarded IP so the per-IP signup limit (20/h) does not trip across the many accounts these tests create
config.trustProxy = true;
let ipSeq = 0;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

class Client {
  cookie = '';
  private app: Hono<AuthEnv>;
  private ip = `10.${(ipSeq >> 8) & 255}.${ipSeq & 255}.1`;
  constructor(app: Hono<AuthEnv>) { this.app = app; ipSeq++; }
  async req(method: string, path: string, json?: unknown): Promise<{ status: number; body: Json; text: string }> {
    const res = await this.app.request(path, {
      method, headers: { 'x-forwarded-for': this.ip, ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) },
      body: json !== undefined ? JSON.stringify(json) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const text = await res.text();
    let body: Json = null;
    try { body = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, body, text };
  }
}

interface Node { host: string; db: Db; app: Hono<AuthEnv>; url: string }
const hosts = new Map<string, Hono<AuthEnv>>();
const node = (host: string): Node => {
  const db = openDb(':memory:');
  const app = createApp(db);
  hosts.set(host, app);
  return { host, db, app, url: `https://${host}` };
};

const routeByHost: typeof fetch = async (input, init) => {
  const u = new URL(String(input));
  const app = hosts.get(u.host);
  if (!app) throw new Error(`no such host ${u.host}`);
  return app.request(u.pathname + u.search, init);
};
const wire = (fetchImpl: typeof fetch = routeByHost): void => {
  fedDeps.net = makeNet({ fetchImpl, guard: async () => true, gapMs: 0 });
  fedDeps.netOpts = { guard: async () => true };
  fedDeps.now = () => Date.now();
};

async function signup(n: Node, email: string, name: string, role: 'candidate' | 'company'): Promise<{ c: Client; id: string }> {
  const c = new Client(n.app);
  assert.equal((await c.req('POST', '/api/auth/signup', { email, name, password: 'correct horse', role })).status, 200);
  return { c, id: n.db.get<{ id: string }>('SELECT id FROM users WHERE email = ?', email)!.id };
}

const ALICE = { name: 'Alice Wonder', email: 'alice@example.com', company: 'Secret Corp' };
async function addCandidate(n: Node, o: { email: string; name: string; discoverable: boolean; share: boolean; company?: string }): Promise<{ c: Client; id: string }> {
  const u = await signup(n, o.email, o.name, 'candidate');
  repo.saveProfile(n.db, u.id, {
    ...emptyProfile(), headline: `${o.name}, Go engineer at ${o.company ?? 'Secret Corp'}`, summary: `Reach me at ${o.email}`, currentTitle: 'Backend Engineer', currentCompany: o.company ?? 'Secret Corp',
    yearsExperience: 7, seniority: 'senior', skills: ['Go', 'PostgreSQL', 'Kafka', 'Distributed Systems'], industries: ['fintech'], location: 'London, United Kingdom', remotePref: 'hybrid',
    salaryMin: 111111, salaryMax: 140000, currency: 'GBP', goals: ['payments infrastructure'], dealbreakers: ['crypto'], openness: 'active', opennessKnown: true, completeness: 0.9,
  });
  assert.equal((await u.c.req('POST', '/api/humpty/network', { optIn: o.discoverable })).status, 200);
  assert.equal((await u.c.req('POST', '/api/federation/consent', { share: o.share })).status, 200);
  return u;
}

/** A listed role with a finished brief, made straight through the repo (the chat flow is not what is under test). */
function listedRole(n: Node, owner: { id: string; email: string; name: string }, title = 'Senior Backend Engineer', company = 'Crumb AI'): string {
  const role = repo.createRole(n.db, { ...owner, role: 'company' }, title, company);
  repo.saveBrief(n.db, role.id, {
    ...emptyBrief(title), roleSummary: 'Build the ledger behind a challenger bank.', seniority: 'senior', levelKnown: true, skills: ['Go', 'PostgreSQL', 'Kafka'],
    criteria: [{ id: 'c1', label: 'Go', weight: 5, must: true }, { id: 'c2', label: 'PostgreSQL', weight: 4, must: false }, { id: 'c3', label: 'Kafka', weight: 3, must: false }],
    location: 'London', remote: 'hybrid', salaryMin: 100000, salaryMax: 140000, pitch: 'Small team, real ownership, a ledger that moves real money every day.', completeness: 0.9,
  });
  repo.setRoleListed(n.db, role.id, true);
  return role.id;
}

/** Two instances that know each other, Alice discoverable and sharing on A, a listed role on B. */
async function pair() {
  wire();
  const a = node('a.example');
  const b = node('b.example');
  const adminA = await signup(a, 'admin-a@example.com', 'Admin A', 'company');
  const boss = await signup(b, 'boss@example.com', 'Boss B', 'company'); // first account on B = admin
  const alice = await addCandidate(a, { email: ALICE.email, name: ALICE.name, discoverable: true, share: true });
  const bob = await addCandidate(a, { email: 'bob@example.com', name: 'Bob Builder', discoverable: true, share: false });
  const carol = await addCandidate(a, { email: 'carol@example.com', name: 'Carol Hidden', discoverable: false, share: true });
  const roleId = listedRole(b, { id: boss.id, email: 'boss@example.com', name: 'Boss B' });
  verifyRoleCompany(b.db, roleId);
  return { a, b, adminA, boss, alice, bob, carol, roleId };
}
const link = async (admin: Client, url: string): Promise<Json> => admin.req('POST', '/api/admin/federation/peers', { url });

test('feed: signed, paged, carries roles and only doubly-consented anonymised cards', async () => {
  const { a, b, alice } = await pair();
  const feed = await (await a.app.request('/.well-known/humpty-federation.json')).json() as Json;
  assert.equal(feed.protocol, PROTOCOL);
  assert.equal(feed.instance.id, getIdentity(a.db).id);
  assert.equal(feed.cards.length, 1, 'Alice only: Bob is not sharing, Carol is not discoverable');
  assert.deepEqual(Object.keys(feed.cards[0]).sort(), ['id', 'industries', 'location', 'openness', 'remotePref', 'seniority', 'skills', 'yearsExperience']);
  assert.equal(feed.cards[0].location, 'United Kingdom', 'coarse');
  assert.equal(feed.cards[0].id, cardIdFor(getIdentity(a.db), alice.id), 'opaque id derived from the instance secret');
  const text = JSON.stringify(feed);
  for (const leak of ['Alice', 'Wonder', 'alice@example.com', 'Secret Corp', 'Bob', 'Carol', '111111', 'payments infrastructure', 'crypto', alice.id]) assert.ok(!text.includes(leak), `feed must not contain ${leak}`);
  assert.equal(feed.roles.length, 0, 'A has no published roles');
  const bFeed = await (await b.app.request('/.well-known/humpty-federation.json?page=0')).json() as Json;
  assert.equal(bFeed.roles.length, 1);
  assert.equal(bFeed.roles[0].title, 'Senior Backend Engineer');
  assert.equal(bFeed.cards.length, 0);
  assert.equal((await b.app.request('/.well-known/humpty-federation.json?page=-1')).status, 400);
});

test('end to end: sync roles, match, cross-instance intro, candidate accepts, contact released only after the yes', async () => {
  const { a, b, adminA, boss, alice, roleId } = await pair();

  // A pulls B's roles; Alice sees B's role in her matches, marked remote-origin, never editable here
  const added = await link(adminA.c, b.url);
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.equal(added.body.sync.ok, true);
  const matches = (await alice.c.req('GET', '/api/humpty/matches')).body.matches as Json[];
  const remote = matches.find((m) => m.job.id.startsWith('fed_'));
  assert.ok(remote, 'the federated role is matched like any other');
  assert.match(remote.job.source, /^fed:/);
  assert.equal(remote.job.sourceLabel, 'Shared by b.example');
  assert.equal(remote.job.title, 'Senior Backend Engineer');
  assert.match(remote.job.sourceUrl, /^https:\/\/b\.example\/jobs\//, 'links back to the home instance');
  assert.equal(a.db.get('SELECT 1 FROM roles WHERE id = ?', remote.job.id), undefined, 'no local role row, so nothing to edit');
  assert.equal((await adminA.c.req('PATCH', `/api/dumpty/roles/${remote.job.id}`, { listed: false })).status, 404);
  const aFeed = await (await a.app.request('/.well-known/humpty-federation.json')).json() as Json;
  assert.equal(aFeed.roles.length, 0, 'imported roles are never re-published');

  // B pulls A's cards and matches them against its role
  assert.equal((await link(boss.c, a.url)).status, 200);
  const cands = (await boss.c.req('GET', `/api/federation/roles/${roleId}/candidates`)).body.candidates as Json[];
  assert.equal(cands.length, 1);
  assert.equal(cands[0].home.host, 'a.example');
  assert.ok(['Excellent', 'Strong', 'Good'].includes(cands[0].fit), `fit ${cands[0].fit}`);
  assert.equal(JSON.stringify(cands).includes('Alice'), false, 'blind: no name');

  // intro request: B -> A (only under a verified company)
  b.db.run('UPDATE roles SET company_id = NULL WHERE id = ?', roleId);
  assert.equal((await boss.c.req('POST', `/api/federation/roles/${roleId}/candidates/${cands[0].cardId}/intro`, {})).status, 403);
  verifyRoleCompany(b.db, roleId);
  const sent = await boss.c.req('POST', `/api/federation/roles/${roleId}/candidates/${cands[0].cardId}/intro`, {});
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.intro.status, 'requested');
  assert.equal(sent.body.intro.contact, null);
  const again = await boss.c.req('POST', `/api/federation/roles/${roleId}/candidates/${cands[0].cardId}/intro`, {});
  assert.equal(again.body.intro.id, sent.body.intro.id, 'asking twice is the same request');

  // Alice's home instance shows a request; nothing is shared yet
  const incoming = (await alice.c.req('GET', '/api/federation/intros')).body.intros as Json[];
  assert.equal(incoming.length, 1);
  assert.equal(incoming[0].status, 'requested');
  assert.equal(incoming[0].role.company, 'Crumb AI');
  assert.deepEqual(incoming[0].willShare, ['your name', 'your email']);
  assert.equal(incoming[0].peer.host, 'b.example');
  assert.ok(repo.outboxFor(a.db, alice.id).some((m) => m.kind === 'pitch'), 'she is told by email');
  const before = (await boss.c.req('GET', '/api/federation/intros')).body.intros as Json[];
  assert.equal(before[0].status, 'requested');
  assert.equal(before[0].contact, null, 'no contact before the yes');
  const bossId = b.db.get<{ id: string }>('SELECT id FROM users WHERE email = ?', 'boss@example.com')!.id;
  assert.equal(repo.outboxFor(b.db, bossId).some((m) => m.kind === 'intro' || JSON.stringify(m).includes('alice@example.com')), false, 'no email with her address yet');
  assert.equal(JSON.stringify(before).includes('alice@example.com'), false);

  // she says yes
  const yes = await alice.c.req('POST', `/api/federation/intros/${incoming[0].id}/decide`, { accept: true });
  assert.equal(yes.status, 200, JSON.stringify(yes.body));
  assert.equal(yes.body.delivered, true);
  assert.equal((await alice.c.req('POST', `/api/federation/intros/${incoming[0].id}/decide`, { accept: false })).status, 409, 'one answer only');

  // only now does B hold her contact
  const after = (await boss.c.req('GET', '/api/federation/intros')).body.intros as Json[];
  assert.equal(after[0].status, 'accepted');
  assert.deepEqual(after[0].contact, { name: 'Alice Wonder', email: 'alice@example.com' });
  const mail = repo.outboxFor(b.db, bossId).find((m) => m.kind === 'intro');
  assert.ok(mail?.body.includes('alice@example.com'));

  // the decisions are on record for the people they are about
  const aliceLog = (await alice.c.req('GET', '/api/me/decisions')).body.decisions as Json[];
  const kinds = aliceLog.map((d) => d.kind);
  for (const k of ['federated.intro.received', 'federated.intro.answered', 'match.scored']) assert.ok(kinds.includes(k), `Alice's log has ${k}: ${kinds.join(',')}`);
  assert.ok(aliceLog.find((d) => d.kind === 'match.scored').inputs.federatedRolesShown >= 1);
  assert.ok(aliceLog.every((d) => d.howToOverride));
  assert.equal(JSON.stringify(aliceLog).includes('alice@example.com'), false, 'no contact data in the log');
});

test('a no releases nothing', async () => {
  const { a, b, adminA, boss, alice, roleId } = await pair();
  await link(adminA.c, b.url);
  await link(boss.c, a.url);
  const card = ((await boss.c.req('GET', `/api/federation/roles/${roleId}/candidates`)).body.candidates as Json[])[0];
  await boss.c.req('POST', `/api/federation/roles/${roleId}/candidates/${card.cardId}/intro`, {});
  const id = ((await alice.c.req('GET', '/api/federation/intros')).body.intros as Json[])[0].id as string;
  assert.equal((await alice.c.req('POST', `/api/federation/intros/${id}/decide`, { accept: false })).body.status, 'declined');
  const out = (await boss.c.req('GET', '/api/federation/intros')).body.intros as Json[];
  assert.equal(out[0].status, 'declined');
  assert.equal(out[0].contact, null);
  assert.equal(JSON.stringify(out).includes('alice@example.com'), false);
});

test('withdrawing either consent removes the card from the feed at once and refuses intro requests', async () => {
  const { a, b, adminA, boss, alice, roleId } = await pair();
  await link(boss.c, a.url);
  const card = ((await boss.c.req('GET', `/api/federation/roles/${roleId}/candidates`)).body.candidates as Json[])[0];
  await link(adminA.c, b.url);
  assert.equal((await alice.c.req('POST', '/api/federation/consent', { share: false })).body.active, false);
  assert.equal(((await (await a.app.request('/.well-known/humpty-federation.json')).json()) as Json).cards.length, 0);
  const res = await boss.c.req('POST', `/api/federation/roles/${roleId}/candidates/${card.cardId}/intro`, {});
  assert.notEqual(res.status, 200, 'the stale copy on B cannot be used to reach her');
  assert.match(res.body.error, /gone|404/);
  assert.equal(((await alice.c.req('GET', '/api/federation/intros')).body.intros as Json[]).length, 0);
  // discoverable off has the same effect
  await alice.c.req('POST', '/api/federation/consent', { share: true });
  assert.equal(((await (await a.app.request('/.well-known/humpty-federation.json')).json()) as Json).cards.length, 1);
  await alice.c.req('POST', '/api/humpty/network', { optIn: false });
  assert.equal(((await (await a.app.request('/.well-known/humpty-federation.json')).json()) as Json).cards.length, 0);
  // the next pull on B drops its copy
  await boss.c.req('POST', '/api/admin/federation/sync', {});
  assert.equal(b.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM fed_cards')!.n, 0);
});

test('a role that disappears from the feed closes here at the next pull', async () => {
  const { b, adminA, boss, a, roleId } = await pair();
  void boss;
  await link(adminA.c, b.url);
  assert.equal(repo.allJobs(a.db).filter((j) => j.id.startsWith('fed_')).length, 1);
  repo.setRoleListed(b.db, roleId, false);
  const res = (await adminA.c.req('POST', '/api/admin/federation/sync', {})).body.results as Json[];
  assert.equal(res[0].ok, true);
  assert.equal(repo.allJobs(a.db).filter((j) => j.id.startsWith('fed_')).length, 0);
});

// ---------------------------------------------------------------- inbox: signatures, replay, peers

async function inboxSetup() {
  const p = await pair();
  await link(p.adminA.c, p.b.url);
  await link(p.boss.c, p.a.url);
  const idB = getIdentity(p.b.db);
  const idA = getIdentity(p.a.db);
  const request = (over: Json = {}, sign = idB, ts = Date.now()) => signDoc(sign, {
    protocol: PROTOCOL, type: 'intro.request', from: idB.id, to: idA.id, nonce: newNonce(), ts,
    body: { requestId: 'req_0123456789', cardId: cardIdFor(idA, p.alice.id), role: { ref: 'r1', title: 'Backend Engineer', company: 'Crumb AI' }, pitch: 'Hello there, we would like to talk.' }, ...over,
  });
  const post = (p2: Node, doc: unknown): Promise<{ status: number; body: Json }> => Promise.resolve(p2.app.request('/api/federation/inbox', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(doc) }))
    .then(async (r: Response) => ({ status: r.status, body: await r.json() }));
  return { ...p, idA, idB, request, post };
}

test('inbox accepts a correctly signed request once, and refuses a replay', async () => {
  const s = await inboxSetup();
  const env = s.request();
  assert.equal((await s.post(s.a, env)).status, 200);
  const replay = await s.post(s.a, env);
  assert.equal(replay.status, 409);
  assert.match(replay.body.error, /replay/);
  assert.equal(((await s.alice.c.req('GET', '/api/federation/intros')).body.intros as Json[]).length, 1, 'the replay did not create a second request');
});

test('inbox refuses a bad signature, a tampered body, an unknown peer, a stale message and the wrong addressee', async () => {
  const s = await inboxSetup();
  const stranger = getIdentity(openDb(':memory:')); // a key nobody added
  const forged = s.request({}, stranger);
  assert.equal((await s.post(s.a, forged)).status, 401, 'B\'s id with a stranger\'s signature');
  const tampered = { ...s.request(), body: { ...s.request().body, pitch: 'changed after signing' } };
  assert.equal((await s.post(s.a, tampered)).status, 401);
  const tamperedOwn = s.request();
  assert.equal((await s.post(s.a, { ...tamperedOwn, body: { ...tamperedOwn.body, cardId: 'f'.repeat(24) } })).status, 401, 'a signed body cannot be edited');
  const unknown = signDoc(stranger, { protocol: PROTOCOL, type: 'intro.request', from: stranger.id, to: s.idA.id, nonce: newNonce(), ts: Date.now(), body: {} });
  assert.equal((await s.post(s.a, unknown)).status, 403);
  assert.equal((await s.post(s.a, s.request({}, s.idB, Date.now() - 3600_000))).status, 400, 'an hour-old message');
  assert.equal((await s.post(s.a, s.request({ to: 'hdf_' + 'a'.repeat(32) }))).status, 400);
  assert.equal((await s.post(s.a, { hello: 'world' })).status, 400);
  assert.equal(((await s.alice.c.req('GET', '/api/federation/intros')).body.intros as Json[]).length, 0, 'none of that created a request');
  // a request for a candidate who never consented looks the same as an unknown card
  const bob = s.a.db.get<{ id: string }>('SELECT id FROM users WHERE email = ?', 'bob@example.com')!.id;
  const res = await s.post(s.a, s.request({ body: { requestId: 'req_bobbobbob1', cardId: cardIdFor(s.idA, bob), role: { ref: 'r', title: 't', company: 'c' }, pitch: 'hi' } }));
  assert.equal(res.status, 404);
  assert.match(res.body.error, /gone/);
});

test('an answer needs a known request, and cannot be forged by another peer', async () => {
  const s = await inboxSetup();
  const answer = (id: typeof s.idA, body: Json, from = s.idA, to = s.idB) => signDoc(id, { protocol: PROTOCOL, type: 'intro.answer', from: from.id, to: to.id, nonce: newNonce(), ts: Date.now(), body });
  assert.equal((await s.post(s.b, answer(s.idA, { requestId: 'req_unknown123', decision: 'decline' }))).status, 404);
  const card = ((await s.boss.c.req('GET', `/api/federation/roles/${s.roleId}/candidates`)).body.candidates as Json[])[0];
  const sent = (await s.boss.c.req('POST', `/api/federation/roles/${s.roleId}/candidates/${card.cardId}/intro`, {})).body.intro as Json;
  const stranger = getIdentity(openDb(':memory:'));
  assert.equal((await s.post(s.b, answer(stranger, { requestId: sent.id, decision: 'accept', contact: { name: 'Mallory', email: 'm@evil.example' } }))).status, 401);
  assert.equal((await s.post(s.b, answer(s.idA, { requestId: sent.id, decision: 'accept' }))).status, 400, 'a yes without contact details is malformed');
  const out = (await s.boss.c.req('GET', '/api/federation/intros')).body.intros as Json[];
  assert.equal(out[0].status, 'requested');
  assert.equal(out[0].contact, null);
});

// ---------------------------------------------------------------- feed pulling

test('a tampered feed is rejected and changes nothing', async () => {
  const { b, adminA } = await pair();
  wire(async (input, init) => {
    const res = await routeByHost(input, init);
    const doc = JSON.parse(await res.text()) as Json;
    if (doc.roles?.length) doc.roles[0].title = 'Totally Different Job';
    return new Response(JSON.stringify(doc), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  const r = await link(adminA.c, b.url);
  assert.equal(r.status, 400);
  assert.match(r.body.error, /signature/);
  assert.equal(adminA.c && (await adminA.c.req('GET', '/api/admin/federation')).body.peers.length, 0);
});

test('a feed signed by a different key than the pinned one is refused, and a stale feed too', async () => {
  const { a, b, adminA } = await pair();
  assert.equal((await link(adminA.c, b.url)).status, 200);
  // b.example now answers with another instance's validly signed feed
  hosts.set('b.example', a.app);
  const swapped = await adminA.c.req('POST', '/api/admin/federation/sync', {});
  assert.equal(swapped.body.results[0].ok, false);
  assert.match(swapped.body.results[0].error, /different key|pinned/);
  hosts.set('b.example', b.app);
  assert.equal((await adminA.c.req('POST', '/api/admin/federation/sync', {})).body.results[0].ok, true);
  // replay of an old signed page
  const old = await (await b.app.request('/.well-known/humpty-federation.json?page=0')).text();
  wire(async () => new Response(old, { status: 200 }));
  fedDeps.now = () => Date.now() + 3600_000;
  const stale = (await adminA.c.req('POST', '/api/admin/federation/sync', {})).body.results[0];
  assert.equal(stale.ok, false);
  assert.match(stale.error, /stale/);
});

test('an oversized or non-JSON feed is refused', async () => {
  const { b, adminA } = await pair();
  wire(async () => new Response('x'.repeat(1_100_000), { status: 200 }));
  const big = await link(adminA.c, b.url);
  assert.equal(big.status, 502);
  assert.match(big.body.error, /too large/);
  wire(async () => new Response('<html>not json</html>', { status: 200 }));
  assert.match((await link(adminA.c, b.url)).body.error, /not JSON/);
  wire(async () => new Response('', { status: 302, headers: { location: 'http://169.254.169.254/' } }));
  const redirected = await link(adminA.c, b.url);
  assert.equal(redirected.status, 502, 'redirects are not followed');
  assert.match(redirected.body.error, /302/);
});

test('peer addresses: https only, public hosts only, localhost only when the test switch is on, admin only', async () => {
  const { adminA, alice, boss } = await pair();
  assert.equal((await link(adminA.c, 'http://peer.example')).status, 400);
  assert.match((await link(adminA.c, 'http://peer.example')).body.error, /https/);
  assert.equal((await link(adminA.c, 'https://user:pw@peer.example')).status, 400);
  assert.equal((await link(alice.c, 'https://b.example')).status, 403, 'a candidate is not the admin');
  assert.equal((await link(boss.c, 'https://a.example')).status, 200, 'but the admin of the other instance is, on their own');
  await assert.rejects(() => checkUrl('http://localhost:8787', {}), /https/);
  assert.equal((await checkUrl('http://localhost:8787', { allowLocalhost: true })).hostname, 'localhost');
  await assert.rejects(() => checkUrl('https://127.0.0.1/', {}), /public host/, 'the real guard refuses loopback');
  await assert.rejects(() => checkUrl('https://10.0.0.5/', {}), /public host/);
  await assert.rejects(() => checkUrl('ftp://example.com/', {}), /https/);
  const unreachable = makeNet({ fetchImpl: async () => { throw new Error('connection refused'); }, guard: async () => true, gapMs: 0 });
  await assert.rejects(() => unreachable.post('https://x.example/api/federation/inbox', {}), /connection refused/);
});

test('HD_FEDERATION=off turns the feed and the inbox off', async () => {
  const { a } = await pair();
  process.env.HD_FEDERATION = 'off';
  try {
    assert.equal((await a.app.request('/.well-known/humpty-federation.json')).status, 404);
    assert.equal((await a.app.request('/api/federation/inbox', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 404);
  } finally { delete process.env.HD_FEDERATION; }
});

test('erasing a person removes their federated intros and blanks them in the audit log', async () => {
  const { a, b, adminA, boss, alice, roleId } = await pair();
  await link(adminA.c, b.url);
  await link(boss.c, a.url);
  const card = ((await boss.c.req('GET', `/api/federation/roles/${roleId}/candidates`)).body.candidates as Json[])[0];
  await boss.c.req('POST', `/api/federation/roles/${roleId}/candidates/${card.cardId}/intro`, {});
  assert.equal(a.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM fed_intros')!.n, 1);
  assert.equal((await alice.c.req('DELETE', '/api/me', { password: 'correct horse' })).status, 200);
  assert.equal(a.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM fed_intros')!.n, 0, 'cascade');
  assert.equal(a.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM audit_log WHERE subject = ?', alice.id)!.n, 0, 'no row still points at the erased id');
  assert.ok(a.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log WHERE subject = 'erased'")!.n >= 1);
  assert.equal((await adminA.c.req('GET', '/api/admin/audit/verify')).body.ok, true, 'erasure does not break the hash chain');
});
