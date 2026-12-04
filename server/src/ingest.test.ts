import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { fakeNet, fixture, fixtureText, mkJob, ok, quickPolite, status } from './ingest-testkit.ts';
import {
  boardSource, closeMissing, dedupeJobs, fromAshby, fromGreenhouse, fromLever, fromPersonio, fromRecruitee, fromSmartRecruiters, fromTeamtailor,
  listBoards, loadBoardsFile, registerBoard, scanBoard, scanLiveJobs, upsertJob, userAgent,
} from './ingest/index.ts';
import { DEAD_AFTER_FAILS, DEAD_RECHECK_MS, dueBoards, parseBoardList } from './ingest/boards.ts';
import type { BoardRow } from './ingest/boards.ts';
import { toJob } from './ingest/common.ts';
import { Polite, realHttp } from './ingest/http.ts';
import { readSource } from './ingest/read.ts';
import { dedupeKey } from './ingest/sources.ts';
import { decodeEntities, kid, kids, parseXml, textOf } from './ingest/xml.ts';
import * as repo from './repo.ts';

process.env.HD_LLM = 'off';

// ---------------- mappers (saved real responses, trimmed) ----------------

test('Greenhouse, Lever, Ashby fixtures map to jobs with provenance on every row', () => {
  const all = [...fromGreenhouse(fixture('greenhouse.json'), 'gitlab'), ...fromLever(fixture('lever.json'), 'acme'), ...fromAshby(fixture('ashby.json'), 'acme')];
  assert.equal(all.length, 9);
  for (const j of all) {
    assert.ok(j.title && j.company && j.url.startsWith('https://'), `${j.id} has title, company and an https link`);
    assert.equal(j.sourceUrl, j.url, 'the apply link is the original posting');
    assert.ok(j.sourceLabel && j.extId && j.category, 'label, external id and category are stored');
    assert.ok(j.id.startsWith(`${j.source}_`));
  }
});

test('SmartRecruiters fixture: public URL, remote flag, and roles with no recognised skills are kept with a category', () => {
  const jobs = fromSmartRecruiters(fixture('smartrecruiters.json'), 'BoschGroup');
  assert.equal(jobs.length, 3);
  assert.equal(jobs[0].company, 'Bosch Group');
  assert.equal(jobs[0].url, 'https://jobs.smartrecruiters.com/BoschGroup/744000165262149');
  assert.equal(jobs[0].remote, 'remote');
  assert.equal(jobs[2].title, 'Team Leader Plant Controlling');
  assert.equal(jobs[0].category, 'sales');
  assert.ok(jobs[2].category, 'a role with no obvious category still gets one');
  assert.equal(jobs[2].remote, 'onsite');
  assert.ok(jobs.every((j) => j.description.length > 10), 'text is built from the labels the list returns');
});

test('Recruitee fixture and pay handling: monthly pay becomes yearly, empty pay stays unstated', () => {
  const jobs = fromRecruitee(fixture('recruitee.json'), 'bunq');
  assert.equal(jobs.length, 3);
  assert.equal(jobs[0].url, 'https://careers.bunq.com/o/product-owner-reporting');
  assert.equal(jobs[0].postedAt, '2026-12-03T13:26:40.000Z');
  assert.ok(jobs.every((j) => j.payStated === false && j.salaryMin === null));
  const paid = fromRecruitee({ offers: [{ id: 1, title: 'Support Agent', status: 'published', salary: { min: 3000, max: 4000, period: 'month', currency: 'eur' }, careers_url: 'https://x.recruitee.com/o/1' }] }, 'x');
  assert.deepEqual([paid[0].salaryMin, paid[0].salaryMax, paid[0].currency, paid[0].payStated], [36000, 48000, 'EUR', true]);
  assert.equal(fromRecruitee({ offers: [{ id: 2, title: 'Draft', status: 'draft' }] }, 'x').length, 0, 'unpublished offers are skipped');
});

test('Teamtailor RSS fixture', () => {
  const jobs = fromTeamtailor(fixtureText('teamtailor.xml'), 'career');
  assert.equal(jobs.length, 3);
  assert.equal(jobs[0].title, 'Customer Success Manager - Danish Speaking');
  assert.equal(jobs[0].company, 'Teamtailor');
  assert.match(jobs[0].location, /Denmark/);
  assert.equal(jobs[0].url, 'https://career.teamtailor.com/jobs/8843334-customer-success-manager-danish-speaking');
  assert.equal(jobs[0].category, 'customer');
  assert.deepEqual(fromTeamtailor({ not: 'xml' }, 'x'), []);
});

test('Personio XML fixture: structured descriptions, a lone minimum is not a range, comments are ignored', () => {
  const jobs = fromPersonio(fixtureText('personio.xml'), 'acme');
  assert.equal(jobs.length, 3);
  assert.equal(jobs[0].salaryMin, null, 'a minimum without a maximum is not shown as a stated range');
  assert.equal(jobs[0].payStated, false);
  assert.equal(jobs[2].title, 'Senior Backend Engineer (Python)');
  assert.ok(jobs[2].skills.includes('Python') && jobs[2].skills.includes('Kubernetes'), 'CDATA descriptions are read');
  assert.equal(jobs[2].url, 'https://acme.jobs.personio.de/job/9000001');
  assert.equal(jobs[2].seniority, 'senior');
});

test('Lever EU is the same shape on its own host', () => {
  const jobs = fromLever(fixture('lever.json'), 'acme', 'lever-eu');
  assert.ok(jobs.every((j) => j.source === 'lever-eu:acme' && j.extId?.startsWith('lever-eu:acme:')));
  assert.match(boardSource('lever-eu:acme')?.url ?? '', /^https:\/\/api\.eu\.lever\.co\/v0\/postings\/acme\?mode=json$/);
});

test('roles with no recognised skills are kept, with a category', () => {
  const j = toJob({ source: 'x:y', extId: 'e1', title: 'Account Manager', company: 'Z', desc: 'Looking after clients.', location: 'Leeds', remote: 'onsite', url: 'https://z.example/1', postedAt: '2026-11-01T00:00:00Z' });
  assert.deepEqual(j.skills, []);
  assert.equal(j.category, 'sales');
});

// ---------------- the tiny XML reader ----------------

test('xml reader: CDATA, entities, comments, prefixed names; DTD entities are never expanded', () => {
  const root = parseXml('<?xml version="1.0"?><!-- c --><r xmlns:t="u"><t:a>1 &amp; 2</t:a><b><![CDATA[<p>hi</p>]]></b><b>second</b></r>');
  assert.equal(textOf(kid(root, 'r'), 't:a'), '1 & 2');
  assert.deepEqual(kids(kid(root, 'r'), 'b').map((n) => n.text), ['<p>hi</p>', 'second']);
  assert.equal(decodeEntities('&#65;&lt;'), 'A<');
  const evil = parseXml('<!DOCTYPE r [<!ENTITY boom "BOOM">]><r><x>&boom;</x></r>');
  assert.ok(!textOf(kid(evil, 'r'), 'x').includes('BOOM'), 'a declared entity is not expanded');
});

// ---------------- polite HTTP ----------------

function clock() {
  const s = { t: 1_000_000, sleeps: [] as number[] };
  return { s, opts: { gapMs: 1000, jitterMs: 400, random: () => 0.5, now: () => s.t, sleep: async (ms: number) => { s.sleeps.push(ms); s.t += ms; } } };
}

test('polite: 1 request a second per host with jitter, other hosts do not wait', async () => {
  const { s, opts } = clock();
  const p = new Polite(async () => ok('{}'), opts);
  await p.get('https://a.example/1');
  assert.deepEqual(s.sleeps, [], 'the first request to a host does not wait');
  await p.get('https://a.example/2');
  assert.deepEqual(s.sleeps, [1200], '1000 ms gap plus jitter before the second request to the same host');
  await p.get('https://b.example/1');
  assert.deepEqual(s.sleeps, [1200], 'a different host is independent');
});

test('polite: never more than one request in flight per host', async () => {
  let active = 0, max = 0, maxAll = 0, all = 0;
  const http = async () => { active++; all++; max = Math.max(max, active); maxAll = Math.max(maxAll, all); await new Promise((r) => setTimeout(r, 5)); active--; all--; return ok('{}'); };
  const p = new Polite(http, { gapMs: 0, jitterMs: 0 });
  await Promise.all([1, 2, 3, 4].map((i) => p.get(`https://same.example/${i}`)));
  assert.equal(max, 1);
  max = 0; active = 0;
  await Promise.all([p.get('https://one.example/'), p.get('https://two.example/')]);
  assert.equal(max, 2, 'different hosts may overlap');
});

test('polite: 429 waits for Retry-After, 5xx backs off then gives up, 404 and retries:0 are not retried', async () => {
  const { s, opts } = clock();
  const seq = [status(429, { retryAfterMs: 7000 }), ok('{}')];
  const p1 = new Polite(async () => seq.shift()!, opts);
  assert.equal((await p1.get('https://a.example/')).status, 200);
  assert.deepEqual(s.sleeps, [7000], 'Retry-After is honoured');

  const c2 = clock();
  let n = 0;
  const p2 = new Polite(async () => { n++; return status(503); }, c2.opts);
  assert.equal((await p2.get('https://a.example/')).status, 503);
  assert.equal(n, 4, 'one try and three retries');
  assert.deepEqual(c2.s.sleeps, [2000, 4000, 8000], 'exponential back-off');

  let m = 0;
  const p3 = new Polite(async () => { m++; return status(404); }, clock().opts);
  assert.equal((await p3.get('https://a.example/')).status, 404);
  assert.equal(m, 1);
  const p4 = new Polite(async () => { m++; return status(429); }, clock().opts);
  assert.equal((await p4.get('https://a.example/', { retries: 0 })).status, 429);
  assert.equal(m, 2, 'a capped feed is not retried');
});

test('every request carries a descriptive User-Agent with the contact URL from config', async () => {
  assert.match(userAgent(), /^humpty-dumpty-oss\/\S+ \(\+https:\/\/github\.com\/vaibhav4046\/humpty-dumpty;/);
  assert.ok(userAgent().includes(config.contactUrl));
  const real = globalThis.fetch;
  let seen: Record<string, string> = {};
  globalThis.fetch = (async (_u: unknown, init?: RequestInit) => { seen = init?.headers as Record<string, string>; return new Response('{}', { status: 200 }); }) as typeof fetch;
  try {
    const prev = config.contactUrl;
    (config as { contactUrl: string }).contactUrl = 'https://example.org/contact';
    await realHttp('https://api.example/jobs');
    (config as { contactUrl: string }).contactUrl = prev;
  } finally { globalThis.fetch = real; }
  assert.match(seen['user-agent'], /\+https:\/\/example\.org\/contact/);
});

// ---------------- board sources and reading ----------------

test('boardSource builds each documented URL and refuses odd tokens', () => {
  const u = (s: string) => boardSource(s)?.url;
  assert.equal(u('greenhouse:acme'), 'https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true');
  assert.equal(u('ashby:acme'), 'https://api.ashbyhq.com/posting-api/job-board/acme?includeCompensation=true');
  assert.equal(u('smartrecruiters:BoschGroup'), 'https://api.smartrecruiters.com/v1/companies/BoschGroup/postings?limit=100');
  assert.equal(u('recruitee:bunq'), 'https://bunq.recruitee.com/api/offers/');
  assert.equal(u('teamtailor:career'), 'https://career.teamtailor.com/jobs.rss?per_page=100');
  assert.equal(u('personio:acme'), 'https://acme.jobs.personio.de/xml');
  for (const bad of ['greenhouse:../x', 'greenhouse:a b', 'recruitee:evil.com/x', 'workable:acme', 'greenhouse:', '']) assert.equal(boardSource(bad), null, bad);
});

test('readSource pages through a long board (no silent 100 cap), flags truncation, and a failed later page throws', async () => {
  const page = (offset: number, n: number, total: number) => {
    const sr = fixture('smartrecruiters.json') as { content: unknown[] };
    return ok({ offset, limit: 100, totalFound: total, content: Array.from({ length: n }, (_, i) => ({ ...(sr.content[0] as object), id: `id${offset + i}` })) });
  };
  const net = fakeNet({ 'api.smartrecruiters.com': (url) => { const off = Number(/offset=(\d+)/.exec(url)?.[1] ?? 0); return page(off, Math.min(100, 250 - off), 250); } });
  const src = boardSource('smartrecruiters:BoschGroup')!;
  const r = await readSource(quickPolite(net.http), src, 1000);
  assert.equal(r.jobs.length, 250, 'all three pages read');
  assert.equal(r.truncated, false);
  assert.equal(net.calls.length, 3);

  const cut = await readSource(quickPolite(net.http), src, 120);
  assert.equal(cut.jobs.length, 120);
  assert.equal(cut.truncated, true, 'a cap that stops early says so');

  net.set('api.smartrecruiters.com', (url) => (url.includes('offset=100') ? status(500) : page(0, 100, 250)));
  await assert.rejects(readSource(new Polite(net.http, { gapMs: 0, jitterMs: 0, maxRetries: 0, sleep: async () => undefined }), src, 1000), /HTTP 500 on page 2/);
});

// ---------------- board registry ----------------

test('the shipped seed list is large, valid, unique and spread over providers', () => {
  const db = openDb(':memory:');
  const specs = parseBoardList(JSON.parse(readFileSync(config.boardsFile, 'utf8')));
  assert.ok(specs.length >= 150, `${specs.length} seed boards`);
  assert.equal(new Set(specs.map((s) => `${s.provider}:${s.token}`)).size, specs.length, 'no duplicates');
  assert.ok(specs.every((s) => boardSource(`${s.provider}:${s.token}`)), 'every entry is a readable provider and a safe token');
  assert.ok(new Set(specs.map((s) => s.provider)).size >= 5);
  assert.equal(loadBoardsFile(db, config.boardsFile), specs.length);
  assert.equal(loadBoardsFile(db, config.boardsFile), 0, 'loading twice adds nothing');
  assert.equal(loadBoardsFile(db, '/no/such/file.json'), 0, 'a missing file is not fatal');
});


test('registry: validation, first origin sticks, blanks get filled', () => {
  const db = openDb(':memory:');
  assert.equal(registerBoard(db, { provider: 'greenhouse', token: 'acme' }, 'seed'), true);
  assert.equal(registerBoard(db, { provider: 'greenhouse', token: 'acme', company: 'Acme Inc', domain: 'ACME.com' }, 'owner'), false);
  assert.equal(registerBoard(db, { provider: 'nope', token: 'acme' }, 'seed'), false);
  const [row] = listBoards(db);
  assert.deepEqual([row.origin, row.company, row.domain, row.status], ['seed', 'Acme Inc', 'acme.com', 'pending']);
});

const ghBody = (n: number) => ({ jobs: Array.from({ length: n }, (_, i) => ({ id: i + 1, title: `Engineer ${i + 1}`, company_name: 'Acme', location: { name: 'Berlin' }, absolute_url: `https://boards.greenhouse.io/acme/jobs/${i + 1}`, first_published: '2026-11-01T00:00:00Z', content: 'Python' })) });
const row = (db: ReturnType<typeof openDb>, id: string): BoardRow => listBoards(db).find((b) => b.id === id)!;

test('scanning a board: stores, closes only after two misses, never on empty or failed reads', async () => {
  const db = openDb(':memory:');
  registerBoard(db, { provider: 'greenhouse', token: 'acme' }, 'seed');
  const net = fakeNet({ 'boards-api.greenhouse.io': ok(ghBody(3)) });
  const polite = quickPolite(net.http);
  const scan = () => scanBoard(db, row(db, 'greenhouse:acme'), polite);

  const first = await scan();
  assert.deepEqual([first.fetched, first.added, first.removed], [3, 3, 0]);
  assert.equal(row(db, 'greenhouse:acme').status, 'ok');
  assert.equal(row(db, 'greenhouse:acme').job_count, 3);
  assert.equal((await scan()).added, 0, 'a second scan adds nothing');

  net.set('boards-api.greenhouse.io', ok(ghBody(2)));
  assert.equal((await scan()).removed, 0, 'one missed scan does not close a role');
  assert.equal(repo.allJobs(db).length, 3);
  assert.equal((await scan()).removed, 1, 'the second miss closes it');
  assert.equal(repo.allJobs(db).length, 2);

  net.set('boards-api.greenhouse.io', ok({ jobs: [] }));
  assert.equal((await scan()).removed, 0, 'an empty answer never wipes a board');
  net.set('boards-api.greenhouse.io', status(500));
  const failed = await scan();
  assert.equal(failed.removed, 0);
  assert.equal(repo.allJobs(db).length, 2, 'a failed fetch closes nothing');
  assert.notEqual(row(db, 'greenhouse:acme').status, 'dead', 'a server error does not kill a board');
});

test('a board is dead after three 404s in a row (its roles close), and is only re-checked monthly', async () => {
  const db = openDb(':memory:');
  registerBoard(db, { provider: 'greenhouse', token: 'acme' }, 'seed');
  const net = fakeNet({ 'boards-api.greenhouse.io': ok(ghBody(2)) });
  const polite = quickPolite(net.http);
  await scanBoard(db, row(db, 'greenhouse:acme'), polite);
  net.set('boards-api.greenhouse.io', status(404));
  for (let i = 1; i < DEAD_AFTER_FAILS; i++) {
    await scanBoard(db, row(db, 'greenhouse:acme'), polite);
    assert.notEqual(row(db, 'greenhouse:acme').status, 'dead', `${i} miss`);
  }
  const last = await scanBoard(db, row(db, 'greenhouse:acme'), polite);
  assert.equal(row(db, 'greenhouse:acme').status, 'dead');
  assert.equal(last.removed, 2, 'its open roles are closed');
  assert.equal(repo.allJobs(db).length, 0);

  const checkedAt = Date.parse(row(db, 'greenhouse:acme').last_checked_at!);
  assert.equal(dueBoards(db, 10, checkedAt + 2 * 86_400_000, 3_600_000).length, 0, 'a dead board is left alone for a month');
  assert.equal(dueBoards(db, 10, checkedAt + DEAD_RECHECK_MS + 1000, 3_600_000).length, 1, 'then it is checked again');
  net.set('boards-api.greenhouse.io', ok(ghBody(1)));
  await scanBoard(db, row(db, 'greenhouse:acme'), polite);
  assert.equal(row(db, 'greenhouse:acme').status, 'ok', 'a revived board comes back');
  assert.equal(repo.allJobs(db).length, 1, 'and its roles reopen');
});

test('scan cycle: the first batch is limited, the next cycle continues, and feeds are not blocked on the registry', async () => {
  const db = openDb(':memory:');
  for (const t of ['a1', 'a2', 'a3', 'a4', 'a5']) registerBoard(db, { provider: 'greenhouse', token: t }, 'seed');
  const prev = config.boardsFile;
  (config as { boardsFile: string }).boardsFile = '';
  try {
    const net = fakeNet({ 'boards-api.greenhouse.io': ok(ghBody(1)), 'remotive.com': ok({ jobs: [] }), 'arbeitnow.com': ok({ data: [] }), 'jobicy.com': ok({ jobs: [] }) });
    const polite = quickPolite(net.http);
    await scanLiveJobs(db, { polite, limit: 2 });
    assert.equal(net.callsTo('boards-api.greenhouse.io'), 2, 'only the first batch of boards');
    assert.equal(listBoards(db).filter((b) => b.last_checked_at).length, 2);
    await scanLiveJobs(db, { polite, limit: 2 });
    assert.equal(listBoards(db).filter((b) => b.last_checked_at).length, 4, 'never-checked boards come first');
  } finally { (config as { boardsFile: string }).boardsFile = prev; }
});

// ---------------- refresh, dedupe ----------------

test('upsert refreshes changed fields and bumps last seen, keeping first seen', () => {
  const db = openDb(':memory:');
  assert.equal(upsertJob(db, mkJob(), '2026-11-01T00:00:00.000Z'), true);
  assert.equal(upsertJob(db, mkJob({ title: 'Staff Backend Engineer', salaryMin: 90000, salaryMax: 120000, description: 'new text', location: 'Munich' }), '2026-11-05T00:00:00.000Z'), false);
  const j = repo.getJob(db, 'j1')!;
  assert.deepEqual([j.title, j.salaryMin, j.salaryMax, j.description, j.location], ['Staff Backend Engineer', 90000, 120000, 'new text', 'Munich']);
  assert.equal(j.firstSeenAt, '2026-11-01T00:00:00.000Z');
  assert.equal(j.lastSeenAt, '2026-11-05T00:00:00.000Z');
  assert.equal(j.payStated, true);
});

test('dedupe: one canonical row, employer ATS beats aggregator, every source link kept, idempotent', () => {
  const db = openDb(':memory:');
  upsertJob(db, mkJob({ id: 'agg', source: 'remotive', url: 'https://remotive.com/job/1', company: 'Acme Inc.', title: 'Backend Engineer', location: 'Berlin' }), '2026-11-01T00:00:00.000Z');
  upsertJob(db, mkJob({ id: 'ats', source: 'greenhouse:acme', url: 'https://boards.greenhouse.io/acme/jobs/1', company: 'ACME', title: 'Backend  Engineer', location: 'berlin' }), '2026-11-02T00:00:00.000Z');
  upsertJob(db, mkJob({ id: 'other', source: 'greenhouse:acme', url: 'https://boards.greenhouse.io/acme/jobs/2', title: 'Designer', location: 'Berlin' }), '2026-11-02T00:00:00.000Z');
  upsertJob(db, mkJob({ id: 'elsewhere', source: 'lever:acme', url: 'https://jobs.lever.co/acme/3', title: 'Backend Engineer', location: 'Paris' }), '2026-11-02T00:00:00.000Z');
  assert.equal(dedupeKey(mkJob({ company: 'Acme Inc.' })), dedupeKey(mkJob({ company: 'ACME', title: 'backend  engineer', location: 'BERLIN' })));
  assert.equal(dedupeJobs(db), 1);
  assert.equal(dedupeJobs(db), 1, 'running again changes nothing');
  assert.deepEqual(repo.allJobs(db).map((j) => j.id).sort(), ['ats', 'elsewhere', 'other'], 'the aggregator copy is hidden, other cities and titles are not merged');
  const canon = repo.getJob(db, 'ats')!;
  assert.deepEqual(canon.sources!.map((s) => s.source).sort(), ['greenhouse:acme', 'remotive']);
  assert.equal(canon.url, 'https://boards.greenhouse.io/acme/jobs/1', 'the apply link is the employer ATS');
  assert.ok(canon.sources!.some((s) => s.url === 'https://remotive.com/job/1'), 'the aggregator link-back is kept');
});

test('closed rows drop out of the feed but stay readable, and closing a duplicate group member promotes nothing silently', () => {
  const db = openDb(':memory:');
  upsertJob(db, mkJob({ id: 'a', source: 'greenhouse:acme' }));
  upsertJob(db, mkJob({ id: 'b', source: 'remotive' }));
  dedupeJobs(db);
  assert.deepEqual(repo.allJobs(db).map((j) => j.id), ['a']);
  closeMissing(db, 'greenhouse:acme', ['zzz'], 1);
  dedupeJobs(db);
  assert.deepEqual(repo.allJobs(db).map((j) => j.id), ['b'], 'with the employer copy closed, the surviving copy shows again');
  assert.equal(repo.getJob(db, 'a')?.status, 'closed');
});
