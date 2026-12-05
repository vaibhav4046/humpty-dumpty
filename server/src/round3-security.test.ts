import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.ts';
import { openDb } from './db.ts';
import { seedDatabase } from './seed.ts';
import { isLinkLocalOrMetadata } from './netguard.ts';
import { resetSecretKey, seal } from './secrets.ts';
import { eraseUser } from './routes/account.ts';

process.env.HD_LLM = 'off';

async function signup(role: 'candidate' | 'company' = 'candidate') {
  const db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  const res = await app.request('/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: `${role}@example.com`, name: 'Sec Test', password: 'correct horse', role }) });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  const user = ((await res.json()) as { user: { id: string } }).user;
  return { db, app, cookie, user };
}

test('security: access tokens cannot download the personal data export', async () => {
  const s = await signup();
  const mint = await s.app.request('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json', cookie: s.cookie }, body: JSON.stringify({ name: 'r', scope: 'read' }) });
  const { token } = (await mint.json()) as { token: string };
  for (const p of ['/api/me/export', '/api/me/decisions', '/api/me/decisions/export']) {
    const r = await s.app.request(p, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(r.status, 403, p);
  }
  assert.equal((await s.app.request('/api/me/export', { headers: { cookie: s.cookie } })).status, 200, 'the signed-in person still can');
});

test('security: link-local and cloud metadata addresses stay blocked when private model servers are allowed', () => {
  for (const ip of ['169.254.169.254', '100.100.100.200', 'fe80::1', 'fd00:ec2::254', '::ffff:169.254.169.254']) assert.equal(isLinkLocalOrMetadata(ip), true, ip);
  for (const ip of ['10.0.0.5', '192.168.1.2', '127.0.0.1', '8.8.8.8', '::1']) assert.equal(isLinkLocalOrMetadata(ip), false, ip);
});

test('security: a model base URL must be https unless private model servers are allowed', async () => {
  const s = await signup();
  const r = await s.app.request('/api/me/llm', {
    method: 'PUT', headers: { 'content-type': 'application/json', cookie: s.cookie, 'sec-fetch-site': 'same-origin' },
    body: JSON.stringify({ provider: 'openai', baseUrl: 'http://api.example.com/v1', model: 'm', apiKey: 'sk-test-12345678' }),
  });
  assert.equal(r.status, 400);
  assert.match(((await r.json()) as { error: string }).error, /https/);
});

test('security: HD_SECRET_KEY must be strict base64 of 32 non-zero bytes', () => {
  const prev = process.env.HD_SECRET_KEY;
  try {
    for (const bad of ['short', 'A'.repeat(43) + '=', Buffer.alloc(32).toString('base64'), '!!' + Buffer.alloc(32, 7).toString('base64').slice(2)]) {
      process.env.HD_SECRET_KEY = bad;
      resetSecretKey();
      assert.throws(() => seal('x', 'u|llm'), /HD_SECRET_KEY/, bad);
    }
    process.env.HD_SECRET_KEY = Buffer.alloc(32, 7).toString('base64');
    resetSecretKey();
    assert.ok(seal('x', 'u|llm'));
  } finally {
    if (prev === undefined) delete process.env.HD_SECRET_KEY; else process.env.HD_SECRET_KEY = prev;
    resetSecretKey();
  }
});

test('security: erasing a person removes their pipeline history and webhook delivery log', async () => {
  const s = await signup('company');
  const now = new Date().toISOString();
  s.db.run('INSERT INTO pipeline_events (id, role_id, candidate_id, from_stage, to_stage, note, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', 'e1', 'r_x', s.user.id, null, 'saved', 'private note', 'employer', now);
  s.db.run('INSERT INTO webhook_deliveries (id, webhook_id, owner_id, event, status, attempts, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', 'd1', 'w1', s.user.id, 'intro.accepted', 'ok', 1, now, now);
  eraseUser(s.db, s.user.id);
  assert.equal(s.db.all('SELECT id FROM pipeline_events WHERE candidate_id = ?', s.user.id).length, 0);
  assert.equal(s.db.all('SELECT id FROM webhook_deliveries WHERE owner_id = ?', s.user.id).length, 0);
});

test('security: an account can hold at most MAX_WEBHOOKS_PER_USER webhooks', async () => {
  const { MAX_WEBHOOKS_PER_USER } = await import('./routes/dumpty.ts');
  const s = await signup('company');
  const now = new Date().toISOString();
  for (let i = 0; i < MAX_WEBHOOKS_PER_USER; i++) s.db.run('INSERT INTO webhooks (id, owner_id, url, secret, created_at) VALUES (?, ?, ?, ?, ?)', `wh_${i}`, s.user.id, `https://hooks.example.com/${i}`, 's', now);
  const r = await s.app.request('/api/dumpty/webhooks', {
    method: 'POST', headers: { 'content-type': 'application/json', cookie: s.cookie, 'sec-fetch-site': 'same-origin' }, body: JSON.stringify({ url: 'https://hooks.example.com/more' }),
  });
  assert.equal(r.status, 400);
  assert.match(((await r.json()) as { error: string }).error, /at most/);
});

test('brief: a one-line pasted job description gives a clean title, remote option, team, reports-to, salary and interview steps', async () => {
  const { briefFromText } = await import('./brain/brief.ts');
  const b = briefFromText('Senior Backend Engineer at Walk Co. Go, PostgreSQL, Kafka. Team of 6, reports to the CTO. Salary 90000-120000 GBP. Interview: screen, take-home, onsite. London or remote UK.');
  assert.equal(b.roleTitle, 'Senior Backend Engineer');
  assert.equal(b.remote, 'hybrid', 'an onsite interview step is not the work arrangement; "or remote UK" means either');
  assert.equal(b.remoteOk, true);
  assert.equal(b.team, 'Team of 6');
  assert.equal(b.reportsTo, 'CTO');
  assert.deepEqual([b.salaryMin, b.salaryMax, b.currency], [90000, 120000, 'GBP']);
  assert.deepEqual(b.interviewSteps, ['screen', 'take-home', 'onsite']);
  assert.deepEqual(b.skills, ['Go', 'PostgreSQL', 'Kafka']);
});
