import test from 'node:test';
import assert from 'node:assert/strict';
import type { Hono } from 'hono';
import { createApp } from './app.ts';
import type { AuthEnv } from './auth.ts';
import { openDb } from './db.ts';
import { fakeNet, ok, quickPolite, status } from './ingest-testkit.ts';
import { atsInPage, detectAts, detectFromInput, harvestHn, robotsAllows, urlsInHnComment } from './ingest/index.ts';
import { listBoards } from './ingest/boards.ts';
import * as repo from './repo.ts';
import { supplyDeps } from './routes/supply.ts';

process.env.HD_LLM = 'off';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

class Client {
  cookie = '';
  private app: Hono<AuthEnv>;
  constructor(app: Hono<AuthEnv>) { this.app = app; }
  async req(method: string, path: string, json?: unknown): Promise<{ status: number; body: Json }> {
    const res = await this.app.request(path, {
      method,
      headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) },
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

async function signup(app: Hono<AuthEnv>, email: string, role: 'candidate' | 'company'): Promise<Client> {
  const c = new Client(app);
  assert.equal((await c.req('POST', '/api/auth/signup', { email, name: 'Test Person', password: 'correct horse', role })).status, 200);
  return c;
}

// ---------------- detectAts (pure) ----------------

test('detectAts recognises the eight ATS hosts, api hosts and embeds; ignores everything else', () => {
  const t = (u: string) => detectAts(u);
  assert.deepEqual(t('https://boards.greenhouse.io/acme/jobs/123'), { provider: 'greenhouse', token: 'acme', supported: true });
  assert.deepEqual(t('https://job-boards.greenhouse.io/acme'), { provider: 'greenhouse', token: 'acme', supported: true });
  assert.deepEqual(t('https://boards.greenhouse.io/embed/job_board?for=acme'), { provider: 'greenhouse', token: 'acme', supported: true });
  assert.deepEqual(t('https://boards-api.greenhouse.io/v1/boards/acme/jobs'), { provider: 'greenhouse', token: 'acme', supported: true });
  assert.deepEqual(t('https://jobs.lever.co/acme/abc-123'), { provider: 'lever', token: 'acme', supported: true });
  assert.deepEqual(t('https://jobs.eu.lever.co/acme'), { provider: 'lever-eu', token: 'acme', supported: true });
  assert.deepEqual(t('https://api.lever.co/v0/postings/acme?mode=json'), { provider: 'lever', token: 'acme', supported: true });
  assert.deepEqual(t('jobs.ashbyhq.com/acme/uuid'), { provider: 'ashby', token: 'acme', supported: true });
  assert.deepEqual(t('https://careers.smartrecruiters.com/BoschGroup'), { provider: 'smartrecruiters', token: 'BoschGroup', supported: true });
  assert.deepEqual(t('https://bunq.recruitee.com/o/some-role'), { provider: 'recruitee', token: 'bunq', supported: true });
  assert.deepEqual(t('https://career.teamtailor.com/jobs'), { provider: 'teamtailor', token: 'career', supported: true });
  assert.deepEqual(t('https://acme.jobs.personio.de/job/1'), { provider: 'personio', token: 'acme', supported: true });
  assert.deepEqual(t('https://acme.jobs.personio.com/'), { provider: 'personio', token: 'acme', supported: true });
  assert.deepEqual(t('https://apply.workable.com/acme/'), { provider: 'workable', token: 'acme', supported: false });
  for (const no of ['https://www.recruitee.com/pricing', 'https://example.com/careers', 'https://boards.greenhouse.io/', 'not a url at all', 'https://evil.com/boards.greenhouse.io/acme']) assert.equal(t(no), null, no);
});

// ---------------- robots.txt ----------------

test('robots.txt: our agent, the wildcard group, longest rule wins, empty Disallow allows', () => {
  const robots = 'User-agent: *\nDisallow: /careers\nAllow: /careers/open\n\nUser-agent: badbot\nDisallow: /\n';
  assert.equal(robotsAllows(robots, '/careers'), false);
  assert.equal(robotsAllows(robots, '/careers/open/1'), true, 'the longer Allow beats the shorter Disallow');
  assert.equal(robotsAllows(robots, '/jobs'), true);
  assert.equal(robotsAllows('User-agent: humpty-dumpty\nDisallow: /\n\nUser-agent: *\nDisallow:\n', '/jobs'), false, 'a group naming us applies instead of the wildcard');
  assert.equal(robotsAllows('User-agent: *\nDisallow:\n', '/anything'), true);
  assert.equal(robotsAllows('', '/anything'), true);
});

// ---------------- reading a careers page ----------------

test('atsInPage finds a board in links, iframes and scripts, preferring one we can read', () => {
  const html = '<a href="https://apply.workable.com/acme/">x</a><script>var u = "https://boards.greenhouse.io/embed/job_board?for=acme"</script><iframe src="//jobs.lever.co/other"></iframe>';
  assert.deepEqual(atsInPage(html), { provider: 'greenhouse', token: 'acme', supported: true });
  assert.deepEqual(atsInPage('<a href="https://apply.workable.com/acme/">'), { provider: 'workable', token: 'acme', supported: false });
  assert.equal(atsInPage('<p>nothing here https://example.com/x</p>'), null);
});

test('careers-page detection obeys robots.txt, reads at most three paths, and a pasted ATS URL needs no request', async () => {
  const net = fakeNet({
    'acme.example/robots.txt': ok('User-agent: *\nDisallow: /careers\n'),
    'acme.example/jobs': ok('<html><iframe src="https://boards.greenhouse.io/embed/job_board?for=acme"></iframe></html>'),
  });
  const deps = { http: net.http, guard: async () => true };
  const d = await detectFromInput('https://www.acme.example', deps);
  assert.deepEqual(d.ats, { provider: 'greenhouse', token: 'acme', supported: true });
  assert.equal(d.via, 'careers-page');
  assert.equal(d.domain, 'acme.example');
  assert.equal(net.callsTo('/careers'), 0, 'a disallowed path is never fetched');

  const before = net.calls.length;
  assert.equal((await detectFromInput('https://jobs.lever.co/acme', deps)).via, 'url');
  assert.equal(net.calls.length, before, 'no request for a recognised URL');

  const none = await detectFromInput('blank.example', { http: fakeNet().http, guard: async () => true });
  assert.equal(none.ats, null);
  assert.ok(none.note);
});

test('careers-page detection will not follow a redirect into a private address', async () => {
  const net = fakeNet({
    'evil.example/robots.txt': status(404),
    'evil.example/careers': status(302, { location: 'http://169.254.169.254/latest/meta-data' }),
  });
  const d = await detectFromInput('evil.example', { http: net.http, guard: async (u) => !u.includes('169.254') });
  assert.equal(d.ats, null);
  assert.equal(net.callsTo('169.254'), 0, 'the private target was never requested');
});

// ---------------- HN "Who is hiring" ----------------

const hnComment = (id: number, text: string) => ok({ id, type: 'comment', text });

test('HN: only links are taken from a hiring comment', () => {
  const urls = urlsInHnComment({ text: 'Acme | Backend | Berlin<p>Apply: <a href="https:&#x2F;&#x2F;boards.greenhouse.io&#x2F;acme&#x2F;jobs&#x2F;1" rel="nofollow">https:&#x2F;&#x2F;boards.greenhouse.io&#x2F;acme&#x2F;jobs&#x2F;1</a>' });
  assert.deepEqual(urls, ['https://boards.greenhouse.io/acme/jobs/1']);
  assert.deepEqual(urlsInHnComment({ text: 'x', deleted: true }), []);
  assert.deepEqual(urlsInHnComment({}), []);
});

test('HN harvest: finds the latest hiring thread, walks its comments politely, returns distinct readable boards', async () => {
  const net = fakeNet({
    'v0/user/whoishiring.json': ok({ submitted: [3, 2, 1] }),
    'v0/item/3.json': ok({ id: 3, title: 'Ask HN: Who wants to be hired? (December 2026)', kids: [99] }),
    'v0/item/2.json': ok({ id: 2, title: 'Ask HN: Who is hiring? (December 2026)', kids: [10, 11, 12, 13] }),
    'v0/item/10.json': hnComment(10, 'Acme | Berlin | <a href="https:&#x2F;&#x2F;boards.greenhouse.io&#x2F;acme">careers</a>'),
    'v0/item/11.json': hnComment(11, 'Beta | https:&#x2F;&#x2F;jobs.lever.co&#x2F;beta and also https:&#x2F;&#x2F;boards.greenhouse.io&#x2F;acme&#x2F;jobs&#x2F;5'),
    'v0/item/12.json': ok({ id: 12, deleted: true }),
    'v0/item/13.json': hnComment(13, 'Gamma | https:&#x2F;&#x2F;gamma.example&#x2F;jobs | https:&#x2F;&#x2F;apply.workable.com&#x2F;gamma'),
  });
  const h = await harvestHn(quickPolite(net.http));
  assert.equal(h.thread.id, 2);
  assert.deepEqual(h.boards.map((b) => `${b.provider}:${b.token}`).sort(), ['greenhouse:acme', 'lever:beta'], 'distinct, supported only');
  assert.equal(net.callsTo('item/99'), 0, 'the "wants to be hired" thread is never read');
  const none = await harvestHn(quickPolite(fakeNet({ 'v0/user/whoishiring.json': ok({ submitted: [] }) }).http));
  assert.deepEqual(none.boards, []);
});

// ---------------- routes: detect, adopt, claim ----------------

const ghBody = (n: number) => ({ jobs: Array.from({ length: n }, (_, i) => ({ id: i + 1, title: `Engineer ${i + 1}`, company_name: 'Acme', location: { name: 'Berlin' }, absolute_url: `https://boards.greenhouse.io/acme/jobs/${i + 1}`, first_published: '2026-11-01T00:00:00Z', content: 'Python' })) });

function withNet(net: ReturnType<typeof fakeNet>): () => void {
  const saved = { ...supplyDeps };
  supplyDeps.http = net.http;
  supplyDeps.polite = quickPolite(net.http);
  supplyDeps.guard = async () => true;
  supplyDeps.resolveTxt = async () => { throw new Error('no txt'); };
  return () => Object.assign(supplyDeps, saved);
}

test('POST /api/boards/detect: sign-in required, previews the real board, unsupported and unknown handled, rate limited', async () => {
  const restore = withNet(fakeNet({ 'v1/boards/acme/': ok(ghBody(7)), 'smart.example/robots.txt': status(404) }));
  try {
    const db = openDb(':memory:');
    const app = createApp(db);
    assert.equal((await new Client(app).req('POST', '/api/boards/detect', { url: 'https://boards.greenhouse.io/acme' })).status, 401);
    const me = await signup(app, 'detect@example.com', 'candidate');
    const r = await me.req('POST', '/api/boards/detect', { url: 'https://boards.greenhouse.io/acme/jobs/3' });
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.found, r.body.provider, r.body.token, r.body.openRoles, r.body.company], [true, 'greenhouse', 'acme', 7, 'Acme']);
    assert.equal(r.body.message, 'We found 7 open roles');
    assert.equal(listBoards(db).length, 0, 'detecting writes nothing');

    const wk = await me.req('POST', '/api/boards/detect', { url: 'https://apply.workable.com/acme' });
    assert.deepEqual([wk.body.found, wk.body.supported], [true, false]);
    assert.equal((await me.req('POST', '/api/boards/detect', { url: 'https://boards.greenhouse.io/ghost' })).body.live, false, 'a board that 404s is reported as not live');
    assert.equal((await me.req('POST', '/api/boards/detect', { url: 'nonsense' })).body.found, false);
    let last = 0;
    for (let i = 0; i < 20; i++) last = (await me.req('POST', '/api/boards/detect', { url: 'nonsense' })).status;
    assert.equal(last, 429);
  } finally { restore(); }
});

test('POST /api/boards/adopt: employers only; the board is read now, registered, and tied to a company', async () => {
  const net = fakeNet({ 'boards-api.greenhouse.io/v1/boards/acme': ok(ghBody(4)) });
  const restore = withNet(net);
  try {
    const db = openDb(':memory:');
    const app = createApp(db);
    const cand = await signup(app, 'cand@example.com', 'candidate');
    const boss = await signup(app, 'boss@example.com', 'company');
    const input = { provider: 'greenhouse', token: 'acme', domain: 'acme.example' };
    assert.equal((await cand.req('POST', '/api/boards/adopt', input)).status, 403);
    assert.equal((await boss.req('POST', '/api/boards/adopt', { ...input, token: '../x' })).status, 400);
    assert.equal((await boss.req('POST', '/api/boards/adopt', { ...input, token: 'ghost' })).status, 400, 'a board that does not answer is not added');
    assert.equal(listBoards(db).length, 0);

    const r = await boss.req('POST', '/api/boards/adopt', input);
    assert.equal(r.status, 200);
    assert.equal(r.body.scan.added, 4);
    assert.equal(r.body.company.domain, 'acme.example');
    assert.equal(repo.allJobs(db).filter((j) => j.source === 'greenhouse:acme').length, 4);
    const [b] = listBoards(db);
    assert.deepEqual([b.id, b.origin, b.status, b.domain], ['greenhouse:acme', 'owner', 'ok', 'acme.example']);
    assert.equal((await boss.req('POST', '/api/boards/adopt', input)).status, 200, 'adopting twice is harmless');
    assert.equal(listBoards(db).length, 1);
    assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM companies')?.n, 1);
  } finally { restore(); }
});

test('claims: DNS TXT or well-known file proves control; only then do the roles carry the claim; one owner per company', async () => {
  const net = fakeNet({ 'boards-api.greenhouse.io/v1/boards/acme': ok(ghBody(2)) });
  const restore = withNet(net);
  try {
    const db = openDb(':memory:');
    const app = createApp(db);
    const boss = await signup(app, 'boss@example.com', 'company');
    const rival = await signup(app, 'rival@example.com', 'company');
    const adopt = await boss.req('POST', '/api/boards/adopt', { provider: 'greenhouse', token: 'acme', domain: 'acme.example' });
    const id = adopt.body.company.id as string;

    const start = await boss.req('POST', `/api/companies/${id}/claim`, {});
    assert.equal(start.status, 200);
    assert.match(start.body.proof, /^humpty-verify=[0-9a-f]{32}$/);
    assert.equal((await boss.req('POST', `/api/companies/${id}/claim`, {})).body.proof, start.body.proof, 'the same proof every time');

    const miss = await boss.req('POST', `/api/companies/${id}/claim/verify`, {});
    assert.equal(miss.body.verified, false);
    assert.ok(repo.allJobs(db).every((j) => !j.claimedBy), 'nothing is claimed without proof');

    net.set('acme.example/.well-known/humpty-verify.txt', ok(`something else\n${start.body.proof}\n`));
    const viaFile = await boss.req('POST', `/api/companies/${id}/claim/verify`, {});
    assert.deepEqual([viaFile.body.verified, viaFile.body.method], [true, 'file']);
    assert.ok(repo.allJobs(db).filter((j) => j.source === 'greenhouse:acme').every((j) => !!j.claimedBy), 'its ATS roles now carry the claim');
    assert.equal(db.get<{ c: number }>("SELECT COUNT(*) AS c FROM jobs WHERE claimed_by IS NOT NULL")?.c, 2);

    assert.equal((await rival.req('POST', `/api/companies/${id}/claim`, {})).status, 409, 'already claimed by someone else');
    assert.equal((await rival.req('POST', `/api/companies/${id}/claim/verify`, {})).status, 409);
    assert.equal((await boss.req('POST', '/api/companies/nope/claim', {})).status, 404);

    // DNS path on a second company
    const second = await boss.req('POST', '/api/boards/adopt', { provider: 'greenhouse', token: 'acme', domain: 'second.example' });
    assert.equal(second.status, 200);
    const id2 = second.body.company.id as string;
    const s2 = await boss.req('POST', `/api/companies/${id2}/claim`, {});
    supplyDeps.resolveTxt = async (d) => (d === 'second.example' ? [['v=spf1 -all'], [s2.body.proof.slice(0, 20), s2.body.proof.slice(20)]] : []);
    assert.deepEqual((await boss.req('POST', `/api/companies/${id2}/claim/verify`, {})).body.method, 'dns', 'TXT strings that DNS split in two are joined');
  } finally { restore(); }
});
