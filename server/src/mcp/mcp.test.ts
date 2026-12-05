import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { Hono } from 'hono';
import type { AuthEnv } from '../auth.ts';
import { createApp } from '../app.ts';
import { openDb } from '../db.ts';
import { seedDatabase } from '../seed.ts';
import { verifyRoleCompany } from '../hiring.testkit.ts';
import { MCP_CALLS_PER_MINUTE } from '../routes/mcp.ts';

process.env.HD_LLM = 'off';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/** A browser-like session client (cookie) for the web API, used to sign up and to mint tokens. */
class Web {
  cookie = '';
  private app: Hono<AuthEnv>;
  constructor(app: Hono<AuthEnv>) { this.app = app; }
  async req(method: string, path: string, json?: unknown): Promise<{ status: number; body: Json }> {
    const res = await this.app.request(path, {
      method,
      headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : { 'sec-fetch-site': 'same-origin' }), ...(this.cookie ? { cookie: this.cookie } : {}) },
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

async function world() {
  const db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  const signup = async (role: 'candidate' | 'company', email: string, name: string) => {
    const w = new Web(app);
    assert.equal((await w.req('POST', '/api/auth/signup', { email, name, password: 'correct horse', role })).status, 200);
    return w;
  };
  const mint = async (w: Web, name = 'test token', expiresInDays?: number) => {
    const r = await w.req('POST', '/api/tokens', { name, ...(expiresInDays ? { expiresInDays } : {}) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body as { token: string; id: string; hint: string };
  };
  /** An MCP SDK client speaking streamable HTTP to the in-process app (no sockets). */
  const connect = async (token: string): Promise<Client> => {
    const transport = new StreamableHTTPClientTransport(new URL('http://localhost/api/mcp'), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
      fetch: (input, init) => Promise.resolve(app.request(String(input), init)),
    });
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(transport);
    return client;
  };
  return { db, app, signup, mint, connect };
}

const textOf = (r: CallToolResult): string => (r.content as Array<{ type: string; text?: string }>).map((c) => c.text ?? '').join('\n');
/** Runs a tool and reports failure whether the SDK threw or the tool answered isError. */
async function run(client: Client, name: string, args: Record<string, unknown> = {}): Promise<{ ok: boolean; text: string; data: Json }> {
  try {
    const r = (await client.callTool({ name, arguments: args })) as CallToolResult;
    return { ok: !r.isError, text: textOf(r), data: r.structuredContent };
  } catch (e) {
    return { ok: false, text: e instanceof Error ? e.message : String(e), data: undefined };
  }
}
const names = async (c: Client): Promise<string[]> => (await c.listTools()).tools.map((t) => t.name);

test('mcp: no token, a bad token and a revoked token are all refused; GET is 405', async () => {
  const w = await world();
  const post = (token?: string) => w.app.request('/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal((await post()).status, 401);
  assert.equal((await post('hdp_notarealtoken')).status, 401);
  assert.equal((await post('not-even-prefixed')).status, 401);
  assert.equal((await w.app.request('/api/mcp', { method: 'GET', headers: { authorization: 'Bearer x' } })).status, 405);

  const cand = await w.signup('candidate', 'a@example.com', 'Ann Auth');
  const t = await w.mint(cand);
  assert.equal((await post(t.token)).status, 200);
  assert.equal((await cand.req('DELETE', `/api/tokens/${t.id}`)).status, 200);
  assert.equal((await post(t.token)).status, 401, 'a revoked token stops working at once');
});

test('tokens: shown once, stored hashed, session-only, scoped to the owner, expiry and listing', async () => {
  const w = await world();
  const ann = await w.signup('candidate', 'ann@example.com', 'Ann');
  const bob = await w.signup('candidate', 'bob@example.com', 'Bob');
  assert.equal((await new Web(w.app).req('GET', '/api/tokens')).status, 401, 'signed-out users cannot list tokens');
  assert.equal((await new Web(w.app).req('POST', '/api/tokens', { name: 'x' })).status, 401);

  const t = await w.mint(ann, 'laptop');
  assert.match(t.token, /^hdp_[A-Za-z0-9_-]{40,}$/);
  const rows = w.db.all<{ k: string; v: string }>("SELECT k, v FROM kv WHERE k LIKE 'pat:%'");
  assert.equal(rows.length, 1);
  assert.ok(!rows[0].k.includes(t.token) && !rows[0].v.includes(t.token), 'the raw token is never stored');

  const list = (await ann.req('GET', '/api/tokens')).body.tokens as Json[];
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'laptop');
  assert.ok(!JSON.stringify(list).includes(t.token) && !('token' in list[0]) && !('userId' in list[0]));
  assert.equal(((await bob.req('GET', '/api/tokens')).body.tokens as Json[]).length, 0, 'tokens are per user');
  assert.equal((await bob.req('DELETE', `/api/tokens/${t.id}`)).status, 404, 'cannot revoke someone else\'s token');

  // a token cannot manage tokens, even though it opens the rest of the REST API (rest-bearer.test.ts)
  const viaBearer = await w.app.request('/api/tokens', { method: 'GET', headers: { authorization: `Bearer ${t.token}` } });
  assert.equal(viaBearer.status, 403);
  // GET /api/me stays a session question (the web app's "am I signed in")
  const me = (await (await w.app.request('/api/me', { headers: { authorization: `Bearer ${t.token}` } })).json()) as Json;
  assert.equal(me.user, null);

  assert.equal((await ann.req('POST', '/api/tokens', { name: '' })).status, 400);
  assert.equal((await ann.req('POST', '/api/tokens', { name: 'x', expiresInDays: 0 })).status, 400);

  // expiry
  const short = await w.mint(ann, 'short', 1);
  const key = w.db.all<{ k: string; v: string }>("SELECT k, v FROM kv WHERE k LIKE 'pat:%'").find((r) => (JSON.parse(r.v) as Json).id === short.id);
  assert.ok(key);
  w.db.kvSet(key.k, JSON.stringify({ ...JSON.parse(key.v), expiresAt: new Date(Date.now() - 1000).toISOString() }));
  const r = await w.app.request('/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${short.token}` }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' });
  assert.equal(r.status, 401, 'an expired token is refused');

  // at most 10 per user (the expired one was dropped when it was refused, so 1 + 9)
  for (let i = 0; i < 9; i++) await w.mint(ann, `t${i}`);
  assert.equal((await ann.req('POST', '/api/tokens', { name: 'one too many' })).status, 409);
});

test('mcp: a candidate token sees and can call only candidate tools; a company token only company tools', async () => {
  const w = await world();
  await w.signup('candidate', 'owner@example.com', 'Ola Owner'); // the first account is the server admin and sees admin tools too (admin-mcp.test.ts)
  const cand = await w.connect((await w.mint(await w.signup('candidate', 'c@example.com', 'Cy Cand'))).token);
  const boss = await w.connect((await w.mint(await w.signup('company', 'b@example.com', 'Bo Boss'))).token);

  const candTools = await names(cand);
  const bossTools = await names(boss);
  assert.deepEqual(candTools.sort(), ['add_to_tracker', 'answer_intro', 'check_posting_open', 'explain_match', 'fit_advice', 'get_job', 'get_profile', 'get_settings', 'list_intros', 'list_tracker', 'remove_from_tracker', 'run_digest', 'search_jobs', 'set_autopilot', 'tailor_cv', 'update_profile']);
  assert.deepEqual(bossTools.sort(), ['answer_role_question', 'create_role', 'employer_home', 'get_brief', 'get_settings', 'list_roles', 'move_stage', 'pipeline_board', 'request_intro', 'role_questions', 'run_digest', 'set_autopilot', 'shortlist', 'triage_candidate', 'update_brief']);

  assert.equal((await run(cand, 'create_role', { title: 'Sneaky', company: 'Acme' })).ok, false, 'candidate cannot create a role');
  assert.equal((await run(cand, 'list_roles')).ok, false);
  assert.equal((await run(boss, 'search_jobs', { q: 'rust' })).ok, false, 'company cannot use candidate tools');
  assert.equal((await run(boss, 'update_profile', { currentTitle: 'x' })).ok, false);

  // annotations are set honestly
  const byName = new Map((await cand.listTools()).tools.map((t) => [t.name, t]));
  assert.equal(byName.get('search_jobs')?.annotations?.readOnlyHint, true);
  assert.equal(byName.get('update_profile')?.annotations?.readOnlyHint, false);
  assert.equal(byName.get('answer_intro')?.annotations?.destructiveHint, true);
  await cand.close(); await boss.close();
});

test('mcp: candidate flow profile -> search -> explain match -> tracker, plus resources', async () => {
  const w = await world();
  const cand = await w.connect((await w.mint(await w.signup('candidate', 'sam@example.com', 'Sam Rivera'))).token);

  const before = await run(cand, 'get_profile');
  assert.equal(before.ok, true);
  assert.ok(before.data.missing.length > 0, 'a new profile is missing things');

  const up = await run(cand, 'update_profile', {
    currentTitle: 'Senior Backend Engineer', currentCompany: 'Acme Pay', yearsExperience: 7, location: 'London', remotePref: 'remote', openness: 'active',
    skills: { add: ['Python', 'PostgreSQL', 'Kubernetes', 'TypeScript', 'AWS'] }, goals: { add: ['lead a small team'] }, salaryMin: 90000, salaryMax: 120000, currency: 'GBP',
  });
  assert.equal(up.ok, true, up.text);
  assert.ok(up.data.completeness > 0.4);
  assert.ok(up.data.profile.skills.includes('Python'));

  // same validation as the web route: the route's own refusal comes back as a tool error
  const bad = await run(cand, 'update_profile', { salaryMin: 200000, salaryMax: 100000 });
  assert.equal(bad.ok, false);
  assert.match(bad.text, /salary|minimum|maximum|range/i);
  const tooLong = await run(cand, 'update_profile', { currentTitle: 'x'.repeat(500) });
  assert.equal(tooLong.ok, false);

  const found = await run(cand, 'search_jobs', { limit: 5 });
  assert.equal(found.ok, true, found.text);
  const jobs = found.data.jobs as Json[];
  assert.ok(jobs.length > 0 && jobs.length <= 5);
  assert.ok(jobs[0].fit && typeof jobs[0].score === 'number' && jobs[0].applyUrl !== undefined);
  assert.ok(jobs.every((j, i) => i === 0 || j.score <= jobs[i - 1].score), 'best match first');
  const kw = await run(cand, 'search_jobs', { q: 'zzzzqqqq-no-such-thing' });
  assert.equal(kw.data.jobs.length, 0);

  const jobId = jobs[0].id as string;
  const why = await run(cand, 'explain_match', { jobId });
  assert.equal(why.ok, true, why.text);
  assert.equal(why.data.jobId, jobId);
  assert.ok(Array.isArray(why.data.reasons) && Array.isArray(why.data.gaps));
  const detail = await run(cand, 'get_job', { jobId });
  assert.equal(detail.ok, true);
  assert.ok(detail.data.description.length > 0);
  assert.equal((await run(cand, 'explain_match', { jobId: 'no-such-job' })).ok, false);

  assert.equal((await run(cand, 'list_tracker')).data.items.length, 0);
  assert.equal((await run(cand, 'add_to_tracker', { jobId, status: 'saved', note: 'looks good' })).ok, true);
  assert.equal((await run(cand, 'add_to_tracker', { jobId: 'no-such-job' })).ok, false);
  const tracked = (await run(cand, 'list_tracker')).data.items as Json[];
  assert.equal(tracked.length, 1);
  assert.deepEqual([tracked[0].jobId, tracked[0].status, tracked[0].note], [jobId, 'saved', 'looks good']);
  assert.equal((await run(cand, 'search_jobs', { limit: 25 })).data.jobs.find((j: Json) => j.id === jobId)?.tracked, true);

  const res = await cand.listResources();
  assert.deepEqual(res.resources.map((r) => r.uri).sort(), ['humpty://matches', 'humpty://profile']);
  const prof = JSON.parse(((await cand.readResource({ uri: 'humpty://profile' })).contents[0] as { text: string }).text);
  assert.equal(prof.profile.currentTitle, 'Senior Backend Engineer');
  const matches = JSON.parse(((await cand.readResource({ uri: 'humpty://matches' })).contents[0] as { text: string }).text);
  assert.ok(Array.isArray(matches.matches));

  assert.equal(w.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM sessions')?.n, 1, 'only the web sign-up session remains; tool calls leave none behind');
  await cand.close();
});

test('mcp: company flow ends in an intro REQUEST that still needs the candidate\'s yes (blind-first, no contact before)', async () => {
  const w = await world();
  const candWeb = await w.signup('candidate', 'sam@example.com', 'Sam Rivera');
  const bossWeb = await w.signup('company', 'boss@example.com', 'Bo Boss');
  const cand = await w.connect((await w.mint(candWeb)).token);
  const boss = await w.connect((await w.mint(bossWeb)).token);

  assert.equal((await run(cand, 'update_profile', {
    currentTitle: 'Senior Backend Engineer', currentCompany: 'Acme Pay', yearsExperience: 7, location: 'London', remotePref: 'remote', openness: 'active',
    skills: { add: ['Python', 'PostgreSQL', 'Kubernetes', 'AWS', 'Go'] }, goals: { add: ['own a platform'] },
  })).ok, true);

  // candidates are invisible to employers until they opt in on the web (no MCP tool can flip this)
  assert.equal((await candWeb.req('POST', '/api/humpty/network', { optIn: true })).status, 200);

  const made = await run(boss, 'create_role', { title: 'Senior Backend Engineer', company: 'Globex' });
  assert.equal(made.ok, true, made.text);
  const roleId = made.data.role.id as string;
  verifyRoleCompany(w.db, roleId); // real people are only introduced under a verified company
  assert.equal(made.data.role.blind, true, 'blind-first is the default');
  assert.equal((await run(boss, 'list_roles')).data.roles.length, 1);

  const ub = await run(boss, 'update_brief', {
    roleId, roleSummary: 'Own our payments backend.', seniority: 'senior', skills: ['Python', 'PostgreSQL', 'Kubernetes', 'AWS'], location: 'London', remote: 'remote',
    criteria: [{ id: 'c1', label: 'Production Python services', weight: 5, must: true }, { id: 'c2', label: 'PostgreSQL at scale', weight: 4, must: false }],
  });
  assert.equal(ub.ok, true, ub.text);
  assert.ok(ub.data.version >= 2);
  const brief = await run(boss, 'get_brief', { roleId });
  assert.equal(brief.data.brief.skills.includes('Kubernetes'), true);
  assert.equal((await run(boss, 'update_brief', { roleId, roleTitle: 'y'.repeat(500) })).ok, false, 'route validation applies');
  assert.equal((await run(boss, 'get_brief', { roleId: 'nope' })).ok, false);

  const list = await run(boss, 'shortlist', { roleId, limit: 40 });
  assert.equal(list.ok, true, list.text);
  assert.equal(list.data.blind, true);
  const real = (list.data.candidates as Json[]).find((c) => !c.isDemo);
  assert.ok(real, 'the real candidate is on the shortlist');
  assert.equal(real.blind, true);
  assert.ok(!JSON.stringify(list.data).includes('Sam Rivera') && !JSON.stringify(list.data).includes('sam@example.com'), 'blind: no name, no email');
  assert.ok(!('email' in real));

  // the employer must confirm; the candidate cannot be introduced to a stranger's role by a bad id
  assert.equal((await run(boss, 'request_intro', { roleId, candidateId: real.candidateId })).ok, false, 'userHasConfirmed is required');
  assert.equal((await run(boss, 'request_intro', { roleId, candidateId: real.candidateId, userHasConfirmed: false })).ok, false);
  assert.equal((await run(boss, 'request_intro', { roleId: 'nope', candidateId: real.candidateId, userHasConfirmed: true })).ok, false);
  const intro = await run(boss, 'request_intro', { roleId, candidateId: real.candidateId, userHasConfirmed: true });
  assert.equal(intro.ok, true, intro.text);
  assert.equal(intro.data.status, 'requested');

  // nothing shared yet: pipeline carries no contact; the employer's mailbox has no candidate address; the candidate has not been named
  const pipe = (await bossWeb.req('GET', `/api/dumpty/roles/${roleId}/pipeline`)).body.items as Json[];
  const entry = pipe.find((p) => p.candidateId === real.candidateId);
  assert.equal(entry.stage, 'intro_requested');
  assert.equal(entry.contact, null);
  assert.equal(entry.candidate.blind, true);
  const bossMail = JSON.stringify((await bossWeb.req('GET', '/api/outbox')).body);
  assert.ok(!bossMail.includes('sam@example.com'));
  assert.equal((await run(boss, 'shortlist', { roleId })).data.candidates.some((c: Json) => c.candidateId === real.candidateId && c.name === 'Sam Rivera'), false);

  // the candidate sees the request and decides; the agent must be told yes
  const intros = (await run(cand, 'list_intros')).data.intros as Json[];
  assert.equal(intros.length, 1);
  assert.equal(intros[0].status, 'requested');
  assert.ok(intros[0].card.willShare.includes('email') && intros[0].card.willNotShare.length > 0);
  const introId = intros[0].id as string;
  assert.equal((await run(cand, 'answer_intro', { introId, accept: true })).ok, false, 'userHasConfirmed is required');
  assert.equal((await run(cand, 'answer_intro', { introId, accept: true, userHasConfirmed: false })).ok, false);
  assert.equal((await run(cand, 'answer_intro', { introId: 'nope', accept: true, userHasConfirmed: true })).ok, false);
  assert.equal((await run(boss, 'answer_intro', { introId, accept: true, userHasConfirmed: true })).ok, false, 'an employer cannot answer for the candidate');
  assert.equal((await bossWeb.req('GET', `/api/dumpty/roles/${roleId}/pipeline`)).body.items.find((p: Json) => p.candidateId === real.candidateId).contact, null, 'still no contact after refused answers');

  const yes = await run(cand, 'answer_intro', { introId, accept: true, userHasConfirmed: true });
  assert.equal(yes.ok, true, yes.text);
  assert.equal(yes.data.status, 'accepted');
  assert.equal((await run(cand, 'answer_intro', { introId, accept: false, userHasConfirmed: true })).ok, false, 'an answered intro cannot be answered again');
  const after = (await bossWeb.req('GET', `/api/dumpty/roles/${roleId}/pipeline`)).body.items.find((p: Json) => p.candidateId === real.candidateId);
  assert.equal(after.stage, 'intro_made');
  assert.equal(after.contact.email, 'sam@example.com', 'contact is shared only after the yes');

  await cand.close(); await boss.close();
});

test('mcp: a declined intro shares nothing', async () => {
  const w = await world();
  const candWeb = await w.signup('candidate', 'dee@example.com', 'Dee Decline');
  const bossWeb = await w.signup('company', 'boss2@example.com', 'Bo Two');
  const cand = await w.connect((await w.mint(candWeb)).token);
  const boss = await w.connect((await w.mint(bossWeb)).token);
  await run(cand, 'update_profile', { currentTitle: 'Backend Engineer', yearsExperience: 5, location: 'Leeds', remotePref: 'remote', openness: 'active', skills: { add: ['Python', 'PostgreSQL', 'AWS'] }, goals: { add: ['grow'] } });
  await candWeb.req('POST', '/api/humpty/network', { optIn: true });
  const roleId = (await run(boss, 'create_role', { title: 'Backend Engineer', company: 'Initech' })).data.role.id as string;
  verifyRoleCompany(w.db, roleId);
  await run(boss, 'update_brief', { roleId, seniority: 'mid', skills: ['Python', 'PostgreSQL', 'AWS'], location: 'Leeds', remote: 'remote', roleSummary: 'Build APIs.' });
  const real = ((await run(boss, 'shortlist', { roleId, limit: 40 })).data.candidates as Json[]).find((c) => !c.isDemo);
  assert.ok(real);
  assert.equal((await run(boss, 'request_intro', { roleId, candidateId: real.candidateId, userHasConfirmed: true })).ok, true);
  const introId = ((await run(cand, 'list_intros')).data.intros as Json[])[0].id as string;
  assert.equal((await run(cand, 'answer_intro', { introId, accept: false, userHasConfirmed: true })).data.status, 'declined');
  const mail = JSON.stringify((await bossWeb.req('GET', '/api/outbox')).body);
  assert.ok(!mail.includes('dee@example.com'));
  await cand.close(); await boss.close();
});

test('mcp: a token is rate limited', async () => {
  const w = await world();
  const t = await w.mint(await w.signup('candidate', 'rl@example.com', 'Rate Limit'));
  const call = () => w.app.request('/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${t.token}` }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' });
  let last = 200;
  for (let i = 0; i < MCP_CALLS_PER_MINUTE + 1; i++) last = (await call()).status;
  assert.equal(last, 429);
});

test('mcp stdio entry: a real server, a real child process, a real client (HD_URL + HD_TOKEN)', async () => {
  const w = await world();
  const t = await w.mint(await w.signup('candidate', 'stdio@example.com', 'Stu Dio'));
  const server = serve({ fetch: w.app.fetch, port: 0, hostname: '127.0.0.1' });
  await new Promise<void>((ok) => server.once('listening', ok));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const entry = fileURLToPath(new URL('../mcp-stdio.ts', import.meta.url));
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  try {
    const client = new Client({ name: 'stdio-test', version: '1' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: ['--experimental-sqlite', entry], env: { ...env, HD_URL: url, HD_TOKEN: t.token } }));
    assert.ok((await names(client)).includes('search_jobs'));
    assert.equal((await run(client, 'update_profile', { currentTitle: 'Engineer', yearsExperience: 3, skills: { add: ['Go'] } })).ok, true);
    assert.equal((await run(client, 'get_profile')).data.profile.currentTitle, 'Engineer');
    await client.close();

    const bad = new Client({ name: 'stdio-bad', version: '1' });
    await assert.rejects(bad.connect(new StdioClientTransport({ command: process.execPath, args: ['--experimental-sqlite', entry], env: { ...env, HD_URL: url, HD_TOKEN: 'hdp_wrong' } })), /401|token|Unauthorized|closed/i);
  } finally {
    server.close();
  }
});

test('mcp: new candidate tools (fit, open check, tailor, untrack, settings) run through the real routes', async () => {
  const w = await world();
  const cand = await w.connect((await w.mint(await w.signup('candidate', 'nt@example.com', 'Nia Tools'))).token);
  assert.equal((await run(cand, 'update_profile', { currentTitle: 'Backend Engineer', yearsExperience: 5, skills: { add: ['Python', 'PostgreSQL'] } })).ok, true);
  const jobId = (await run(cand, 'search_jobs', { limit: 1 })).data.jobs[0].id as string;

  const fit = await run(cand, 'fit_advice', { jobId });
  assert.equal(fit.ok, true, fit.text);
  const draft = await run(cand, 'tailor_cv', { jobId });
  assert.equal(draft.ok, true, draft.text);
  assert.equal(typeof draft.data.cv, 'string');
  assert.equal((await run(cand, 'check_posting_open', {})).ok, false, 'needs exactly one of jobId or url');

  assert.equal((await run(cand, 'add_to_tracker', { jobId })).ok, true);
  assert.equal((await run(cand, 'remove_from_tracker', { jobId })).ok, true);
  assert.equal((await run(cand, 'list_tracker')).data.items.length, 0);

  assert.equal((await run(cand, 'get_settings')).data.settings.autopilot.enabled, false);
  assert.equal((await run(cand, 'set_autopilot', { enabled: true })).data.settings.autopilot.enabled, true);
  await cand.close();
});

test('mcp: company pipeline tools (home, questions, triage, board, move stage)', async () => {
  const w = await world();
  const boss = await w.connect((await w.mint(await w.signup('company', 'pt@example.com', 'Pat Pipe'))).token);
  const roleId = (await run(boss, 'create_role', { title: 'Data Engineer', company: 'Initech' })).data.role.id as string;
  assert.equal((await run(boss, 'employer_home')).data.roles.length, 1);

  const qs = await run(boss, 'role_questions', { roleId });
  assert.equal(qs.ok, true, qs.text);
  assert.ok(qs.data.questions.length > 0);
  const ans = await run(boss, 'answer_role_question', { roleId, key: 'skills', answer: { text: 'Python, SQL, Airflow' } });
  assert.equal(ans.ok, true, ans.text);
  assert.equal((await run(boss, 'answer_role_question', { roleId, key: 'level', skip: true })).ok, true);
  assert.equal((await run(boss, 'answer_role_question', { roleId, key: 'nonsense', answer: { text: 'x' } })).ok, false, 'unknown keys are refused by the route');

  const cid = (await run(boss, 'shortlist', { roleId, limit: 5 })).data.candidates[0]?.candidateId as string | undefined;
  assert.ok(cid, 'the seed gives at least one candidate');
  assert.equal((await run(boss, 'triage_candidate', { roleId, candidateId: cid, action: 'save' })).ok, true);
  const board = await run(boss, 'pipeline_board', { roleId });
  assert.equal(board.ok, true, board.text);
  const moved = await run(boss, 'move_stage', { roleId, candidateId: cid, stage: 'archived' });
  assert.equal(moved.ok, true, moved.text);
  assert.equal((await run(boss, 'move_stage', { roleId, candidateId: cid, stage: 'intro_made' })).ok, false, 'intro stages only move through consent');
  await boss.close();
});

test('mcp: a read-only token sees only read tools and cannot write through the loopback', async () => {
  const w = await world();
  const web = await w.signup('candidate', 'ro@example.com', 'Rho Only');
  const r = await web.req('POST', '/api/tokens', { name: 'reader', scope: 'read' });
  assert.equal(r.status, 200);
  assert.equal(r.body.scope, 'read');
  const cand = await w.connect(r.body.token);
  const tools = await names(cand);
  assert.ok(tools.includes('search_jobs') && tools.includes('tailor_cv') && tools.includes('get_settings'));
  for (const t of ['update_profile', 'add_to_tracker', 'answer_intro', 'set_autopilot', 'remove_from_tracker']) assert.ok(!tools.includes(t), `${t} is hidden`);
  assert.equal((await run(cand, 'update_profile', { currentTitle: 'x' })).ok, false);
  await cand.close();
});

test('mcp: prompts daily_job_hunt (candidate) and fill_role (company)', async () => {
  const w = await world();
  const cand = await w.connect((await w.mint(await w.signup('candidate', 'pr@example.com', 'Pro Mpt'))).token);
  const boss = await w.connect((await w.mint(await w.signup('company', 'pb@example.com', 'Pro Boss'))).token);
  assert.deepEqual((await cand.listPrompts()).prompts.map((p) => p.name), ['daily_job_hunt']);
  assert.deepEqual((await boss.listPrompts()).prompts.map((p) => p.name), ['fill_role']);
  const hunt = (await cand.getPrompt({ name: 'daily_job_hunt', arguments: { focus: 'rust' } })).messages[0].content as { text: string };
  assert.match(hunt.text, /rust/);
  assert.match(hunt.text, /Never apply/);
  const fill = (await boss.getPrompt({ name: 'fill_role', arguments: {} })).messages[0].content as { text: string };
  assert.match(fill.text, /userHasConfirmed true/);
  await cand.close(); await boss.close();
});
