import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { OPENAPI_PATH, createApp } from './app.ts';
import { openDb } from './db.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
type Spec = { openapi: string; paths: Record<string, Record<string, unknown>>; components: { securitySchemes: Record<string, unknown> } };
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

test('openapi.json: every documented method+path exists in the router', () => {
  const spec = JSON.parse(readFileSync(OPENAPI_PATH, 'utf8')) as Spec;
  assert.equal(spec.openapi, '3.1.0');
  assert.ok(spec.components.securitySchemes.bearerAuth);
  const app = createApp(openDb(':memory:'));
  // Hono path params are :name, OpenAPI's are {name}; compare with every parameter name blanked
  const norm = (p: string): string => p.replace(/\{[^}]+\}|:[^/]+/g, ':');
  // ALL entries are mostly middleware (use()), which would hide a missing route; /api/mcp is the one real all() route
  const known = new Set(app.routes.filter((r) => r.method !== 'ALL' || r.path === '/api/mcp').map((r) => `${r.method} ${norm(r.path)}`));
  const missing: string[] = [];
  let count = 0;
  for (const [path, ops] of Object.entries(spec.paths)) {
    for (const m of Object.keys(ops).filter((k) => METHODS.includes(k))) {
      count++;
      const key = `${m.toUpperCase()} ${norm(path)}`;
      if (!known.has(key) && !known.has(`ALL ${norm(path)}`)) missing.push(key);
    }
  }
  assert.deepEqual(missing, [], 'documented but not routed');
  assert.ok(count >= 30, `covers the main routes (${count} operations)`);
});

test('openapi.json is served at GET /api/openapi.json without auth', async () => {
  const res = await createApp(openDb(':memory:')).request('/api/openapi.json');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /application\/json/);
  assert.equal(((await res.json()) as Spec).openapi, '3.1.0');
});

test('openapi.json documents this round: employer imports, funnel, deliveries, candidate drafts/outreach/CV, candidateNote, cookie-only model routes', async () => {
  const spec = JSON.parse(readFileSync(OPENAPI_PATH, 'utf8')) as Spec & { components: { requestBodies: Record<string, Json> } };
  const has = (m: string, p: string) => assert.ok(spec.paths[p]?.[m], `${m.toUpperCase()} ${p}`);
  has('post', '/api/dumpty/roles/from-text'); has('post', '/api/dumpty/roles/from-job/{jobId}');
  has('get', '/api/dumpty/roles/{id}/funnel'); has('get', '/api/dumpty/webhooks/deliveries');
  has('post', '/api/humpty/jobs/{id}/outreach-draft'); has('get', '/api/humpty/drafts'); has('delete', '/api/humpty/drafts/{id}'); has('post', '/api/humpty/cv');
  const bodies = spec.components.requestBodies;
  assert.ok(bodies.StageMove.content['application/json'].schema.properties.candidateNote);
  assert.ok(bodies.Note.content['application/json'].schema.properties.candidateNote);
  assert.ok((spec.paths['/api/humpty/tracker/{jobId}'].put as Json).requestBody.content['application/json'].schema.properties.nextActionAt);
  assert.ok((spec.paths['/api/humpty/cv'].post as Json).requestBody.content['application/json'].schema.properties.bullets);
  // model routes: documented as cookie only, and the server really refuses a bearer token there
  const app = createApp(openDb(':memory:'));
  for (const [m, p] of [['get', '/api/me/llm'], ['put', '/api/me/llm'], ['delete', '/api/me/llm'], ['post', '/api/me/llm/test']] as const) {
    assert.deepEqual((spec.paths[p][m] as Json).security, [{ cookieAuth: [] }], `${m} ${p}`);
    const res = await app.request(p, { method: m.toUpperCase(), headers: { authorization: 'Bearer hdp_x', 'content-type': 'application/json' }, body: m === 'get' ? undefined : '{}' });
    assert.equal(res.status, 403, `${m} ${p} refuses bearer`);
  }
});
