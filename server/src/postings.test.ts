import assert from 'node:assert/strict';
import test from 'node:test';
import { openDb } from './db.ts';
import { fakeNet, mkJob, ok, status } from './ingest-testkit.ts';
import { checkPosting, POSTING_TTL_MS, POSTING_UNKNOWN_TTL_MS, postingIdFromUrl } from './postings.ts';
import type { PostingDeps } from './postings.ts';

const NOW = Date.parse('2026-12-01T10:00:00Z');
const GH = 'boards-api.greenhouse.io/v1/boards/acme/jobs/1';
const ghJob = mkJob({ id: 'j1', extId: 'greenhouse:acme:1' });
const setup = (routes = {}, guard: PostingDeps['guard'] = async () => true) => {
  const net = fakeNet(routes);
  let t = NOW;
  const deps: PostingDeps = { http: net.http, guard, now: () => t };
  return { db: openDb(':memory:'), net, deps, advance: (ms: number) => { t += ms; } };
};
const page = (body: string) => ok(`<html><body>${body}</body></html>`);

test('known ATS job: the provider endpoint answers open (strong), with evidence, and is cached', async () => {
  const { db, net, deps, advance } = setup({ [GH]: ok({ id: 1 }) });
  const a = await checkPosting(db, { job: ghJob }, deps);
  assert.equal(a.state, 'open'); assert.equal(a.confidence, 'strong'); assert.equal(a.method, 'ats-api'); assert.equal(a.cached, false);
  assert.match(a.evidence[0], /greenhouse API still serves/); assert.equal(a.jobId, 'j1'); assert.equal(a.checkedAt, new Date(NOW).toISOString());
  advance(POSTING_TTL_MS - 1);
  assert.equal((await checkPosting(db, { job: ghJob }, deps)).cached, true);
  assert.equal(net.callsTo('greenhouse'), 1, 'cache hit makes no request');
  advance(2);
  assert.equal((await checkPosting(db, { job: ghJob }, deps)).cached, false, 'checked again after the TTL');
});

test('404 and 410 from the provider mean closed; 500 and 429 mean unknown and are re-checked sooner', async () => {
  const c = setup({ [GH]: status(404) });
  assert.equal((await checkPosting(c.db, { job: ghJob }, c.deps)).state, 'closed');
  const g = setup({ [GH]: status(410) });
  assert.equal((await checkPosting(g.db, { job: ghJob }, g.deps)).state, 'closed');
  for (const code of [500, 429, 503]) {
    const u = setup({ [GH]: status(code) });
    const r = await checkPosting(u.db, { job: ghJob }, u.deps);
    assert.equal(r.state, 'unknown', `HTTP ${code}`); assert.equal(r.confidence, 'none');
    u.advance(POSTING_UNKNOWN_TTL_MS + 1);
    assert.equal((await checkPosting(u.db, { job: ghJob }, u.deps)).cached, false, 'unknown is cached only 15 minutes');
  }
});

test('a network failure is unknown, never closed', async () => {
  const boom = () => { throw new Error('boom'); };
  const { db, deps } = setup({ [GH]: boom, 'boards.greenhouse.io': boom });
  const r = await checkPosting(db, { job: ghJob }, deps);
  assert.equal(r.state, 'unknown');
});

test('Ashby has no single-job endpoint: the public board is read and the id looked up', async () => {
  const board = 'api.ashbyhq.com/posting-api/job-board/acme';
  const job = mkJob({ id: 'a1', source: 'ashby:acme', extId: 'ashby:acme:abc-1' });
  const open = setup({ [board]: ok({ jobs: [{ id: 'abc-1', isListed: true }, { id: 'zzz' }] }) });
  const o = await checkPosting(open.db, { job }, open.deps);
  assert.deepEqual([o.state, o.confidence, o.method], ['open', 'strong', 'ats-board']);
  const gone = setup({ [board]: ok({ jobs: [{ id: 'zzz' }] }) });
  const g = await checkPosting(gone.db, { job }, gone.deps);
  assert.equal(g.state, 'closed'); assert.match(g.evidence[0], /lists 1 open roles and this one is not among them/);
  const unlisted = setup({ [board]: ok({ jobs: [{ id: 'abc-1', isListed: false }] }) });
  assert.equal((await checkPosting(unlisted.db, { job }, unlisted.deps)).state, 'closed');
});

test('a pasted ATS URL is resolved to the provider endpoint without needing a known job', async () => {
  const { db, net, deps } = setup({ 'api.lever.co/v0/postings/acme/abc-def': ok({}) });
  const r = await checkPosting(db, { url: 'https://jobs.lever.co/acme/abc-def' }, deps);
  assert.equal(r.state, 'open'); assert.equal(r.method, 'ats-api'); assert.equal(r.jobId, null);
  assert.equal(net.callsTo('api.lever.co'), 1);
  assert.equal(postingIdFromUrl('https://boards.greenhouse.io/acme/jobs/77', 'greenhouse'), '77');
  assert.equal(postingIdFromUrl('https://acme.com/careers?gh_jid=88', 'greenhouse'), '88');
});

test('generic page: closure wording, redirect to the listing and an expired validThrough all say closed (weak)', async () => {
  const url = 'https://careers.example.com/jobs/42';
  const words = setup({ [url]: page('<h1>Engineer</h1><p>Sorry, this position has been filled.</p>') });
  const w = await checkPosting(words.db, { url }, words.deps);
  assert.deepEqual([w.state, w.confidence, w.method], ['closed', 'weak', 'http']); assert.match(w.evidence[0], /position has been filled/);

  const moved = setup({ [url]: status(302, { location: '/jobs' }), 'careers.example.com/jobs': page('<h1>All jobs</h1>') });
  const m = await checkPosting(moved.db, { url }, moved.deps);
  assert.equal(m.state, 'closed'); assert.match(m.evidence[0], /redirects to the listing page/);

  const ld = JSON.stringify({ '@type': 'JobPosting', title: 'x', validThrough: '2026-01-01T00:00:00Z' });
  const exp = setup({ [url]: page(`<script type="application/ld+json">${ld}</script><p>Apply now</p>`) });
  const e = await checkPosting(exp.db, { url }, exp.deps);
  assert.equal(e.state, 'closed'); assert.match(e.evidence[0], /validThrough/);

  const gone = setup({ [url]: status(404) });
  assert.equal((await checkPosting(gone.db, { url }, gone.deps)).state, 'closed');
});

test('generic page: still-offered roles are open (weak); a page that says nothing stays unknown', async () => {
  const url = 'https://careers.example.com/jobs/42';
  const ld = JSON.stringify({ '@type': 'JobPosting', title: 'x', validThrough: '2027-01-01T00:00:00Z' });
  const live = setup({ [url]: page(`<script type="application/ld+json">${ld}</script>`) });
  const l = await checkPosting(live.db, { url }, live.deps);
  assert.deepEqual([l.state, l.confidence], ['open', 'weak']);
  const apply = setup({ [url]: page('<h1>Engineer</h1><button>Apply now</button>') });
  assert.equal((await checkPosting(apply.db, { url }, apply.deps)).state, 'open');
  const silent = setup({ [url]: page('<h1>Welcome</h1>') });
  const s = await checkPosting(silent.db, { url }, silent.deps);
  assert.deepEqual([s.state, s.confidence], ['unknown', 'none']);
});

test('never behind a login: sign-in redirects, 401 and 403 are unknown and nothing beyond them is read', async () => {
  const url = 'https://careers.example.com/jobs/42';
  const redirect = setup({ [url]: status(302, { location: 'https://careers.example.com/login?next=/jobs/42' }), '/login': page('Please sign in. This job is no longer available') });
  const r = await checkPosting(redirect.db, { url }, redirect.deps);
  assert.equal(r.state, 'unknown'); assert.match(r.evidence[0], /sign-in page/);
  for (const code of [401, 403]) {
    const x = setup({ [url]: status(code) });
    assert.equal((await checkPosting(x.db, { url }, x.deps)).state, 'unknown');
  }
});

test('robots.txt is obeyed: a disallowed page is not fetched', async () => {
  const url = 'https://careers.example.com/jobs/42';
  const { db, net, deps } = setup({ 'robots.txt': ok('User-agent: *\nDisallow: /jobs/'), [url]: page('closed') });
  const r = await checkPosting(db, { url }, deps);
  assert.equal(r.state, 'unknown'); assert.match(r.evidence[0], /robots\.txt/);
  assert.equal(net.calls.some((c) => c.endsWith('/jobs/42')), false);
});

test('SSRF: the guard runs before every request and every redirect hop; private targets are never contacted', async () => {
  const guard = async (u: string): Promise<boolean> => !/10\.0\.0\.|localhost|127\./.test(u);
  const direct = setup({}, guard);
  const d = await checkPosting(direct.db, { url: 'http://10.0.0.5/jobs/1' }, direct.deps);
  assert.equal(d.state, 'unknown'); assert.match(d.evidence[0], /not a public web address/); assert.equal(direct.net.calls.length, 0);
  const url = 'https://careers.example.com/jobs/42';
  const hop = setup({ [url]: status(302, { location: 'http://127.0.0.1:8080/admin' }), '127.0.0.1': ok('secret') }, guard);
  const h = await checkPosting(hop.db, { url }, hop.deps);
  assert.equal(h.state, 'unknown'); assert.equal(hop.net.callsTo('127.0.0.1'), 0, 'the redirect to loopback was refused');
  assert.equal((await checkPosting(direct.db, { url: 'file:///etc/passwd' }, direct.deps)).state, 'unknown');
});

test('fictional demo jobs and jobs with no public address make no request', async () => {
  const { db, net, deps } = setup();
  const seed = await checkPosting(db, { job: mkJob({ id: 's', source: 'seed', url: '' }) }, deps);
  assert.equal(seed.state, 'unknown'); assert.match(seed.evidence[0], /fictional/);
  const none = await checkPosting(db, { job: mkJob({ id: 'n', source: 'remotive', url: '' }) }, deps);
  assert.equal(none.state, 'unknown');
  assert.equal(net.calls.length, 0);
});
