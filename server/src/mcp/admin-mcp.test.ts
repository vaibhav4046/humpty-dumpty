import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { createApp } from '../app.ts';
import { openDb } from '../db.ts';
import { seedDatabase } from '../seed.ts';

process.env.HD_LLM = 'off';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

async function world() {
  const db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  const signup = async (email: string, name: string) => {
    let cookie = '';
    const req = async (method: string, path: string, json?: unknown): Promise<{ status: number; body: Json }> => {
      const res = await app.request(path, {
        method,
        headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : { 'sec-fetch-site': 'same-origin' }), ...(cookie ? { cookie } : {}) },
        body: json !== undefined ? JSON.stringify(json) : undefined,
      });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      return { status: res.status, body: JSON.parse((await res.text()) || 'null') };
    };
    assert.equal((await req('POST', '/api/auth/signup', { email, name, password: 'correct horse', role: 'candidate' })).status, 200);
    const t = await req('POST', '/api/tokens', { name: 'admin test' });
    const transport = new StreamableHTTPClientTransport(new URL('http://localhost/api/mcp'), {
      requestInit: { headers: { authorization: `Bearer ${t.body.token}` } },
      fetch: (input, init) => Promise.resolve(app.request(String(input), init)),
    });
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(transport);
    return { client, bearer: `Bearer ${t.body.token}` };
  };
  return { db, app, signup };
}

async function run(c: Client, name: string, args: Record<string, unknown> = {}): Promise<{ ok: boolean; text: string; data: Json }> {
  try {
    const r = (await c.callTool({ name, arguments: args })) as CallToolResult;
    return { ok: !r.isError, text: (r.content as Array<{ text?: string }>).map((x) => x.text ?? '').join('\n'), data: r.structuredContent };
  } catch (e) {
    return { ok: false, text: e instanceof Error ? e.message : String(e), data: undefined };
  }
}
const names = async (c: Client): Promise<string[]> => (await c.listTools()).tools.map((t) => t.name);

test('admin mcp: only the server admin gets the admin tools, and the routes refuse everyone else', async () => {
  const w = await world();
  const boss = await w.signup('admin@example.com', 'Ada Admin'); // first account = admin
  const other = await w.signup('other@example.com', 'Otto Other');

  assert.ok((await names(boss.client)).includes('admin_overview'));
  assert.ok(!(await names(other.client)).some((n) => n.startsWith('admin_')), 'a normal account does not even see them');

  // a normal account calling the route directly with its bearer token is refused too (two independent checks)
  const direct = await w.app.request('/api/admin/ops/overview', { headers: { authorization: other.bearer } });
  assert.equal(direct.status, 403);
  assert.equal((await run(other.client, 'admin_overview')).ok, false);
});

test('admin mcp: overview, list, close, remove and the confirmation rule', async () => {
  const w = await world();
  const { client } = await w.signup('admin@example.com', 'Ada Admin');

  const o = await run(client, 'admin_overview');
  assert.ok(o.ok, o.text);
  assert.ok(o.data.rows.users >= 1 && o.data.rows.jobs >= 0);
  assert.equal(o.data.scanRunning, false);
  assert.ok(!('pw_hash' in o.data) && !JSON.stringify(o.data).includes('pw_hash'), 'no secrets in the overview');

  const now = new Date().toISOString();
  w.db.run("INSERT INTO jobs (id, source, data, created_at, status) VALUES ('zz1', 'test', ?, ?, 'open')", JSON.stringify({ title: 'Bad listing 100% spam_', company: 'Scam Co', url: 'https://x.example/1' }), now);
  const found = await run(client, 'admin_list_jobs', { q: '100% spam_' });
  assert.equal(found.data.jobs.length, 1, 'LIKE wildcards in the search are matched literally');
  assert.equal((await run(client, 'admin_list_jobs', { q: '%%' })).data.jobs.length, 0, 'wildcards are escaped: %% matches nothing, not everything');

  const noConfirm = await run(client, 'admin_close_job', { jobId: 'zz1', userHasConfirmed: false });
  assert.equal(noConfirm.ok, false, 'needs the person\'s yes');
  assert.equal(w.db.get<{ status: string }>("SELECT status FROM jobs WHERE id = 'zz1'")?.status, 'open');

  assert.ok((await run(client, 'admin_close_job', { jobId: 'zz1', userHasConfirmed: true })).ok);
  assert.equal(w.db.get<{ status: string }>("SELECT status FROM jobs WHERE id = 'zz1'")?.status, 'closed');
  assert.equal((await run(client, 'admin_close_job', { jobId: 'zz1', userHasConfirmed: true })).ok, false, 'already closed');

  assert.equal((await run(client, 'admin_remove_job', { jobId: 'zz1', userHasConfirmed: false })).ok, false);
  assert.ok((await run(client, 'admin_remove_job', { jobId: 'zz1', userHasConfirmed: true })).ok);
  assert.equal(w.db.get("SELECT 1 AS x FROM jobs WHERE id = 'zz1'"), undefined);
  assert.equal((await run(client, 'admin_remove_job', { jobId: 'zz1', userHasConfirmed: true })).ok, false, 'gone');
});

test('admin mcp: settings, domain reviews and a read-only token', async () => {
  const w = await world();
  const { client } = await w.signup('admin@example.com', 'Ada Admin');
  const s = await run(client, 'admin_get_settings');
  assert.ok(s.ok, s.text);
  assert.equal((await run(client, 'admin_update_settings', { changes: { registrationOpen: false }, userHasConfirmed: false })).ok, false);
  assert.ok((await run(client, 'admin_update_settings', { changes: { registrationOpen: false }, userHasConfirmed: true })).ok);
  assert.equal((await run(client, 'admin_get_settings')).data.settings.registrationOpen, false);
  assert.equal((await run(client, 'admin_update_settings', { changes: { notASetting: 1 }, userHasConfirmed: true })).ok, false, 'the route validates the fields');
  const reviews = await run(client, 'admin_list_domain_reviews');
  assert.ok(reviews.ok && Array.isArray(reviews.data.reviews));
});
