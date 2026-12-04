import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Hono } from 'hono';
import { createApp } from './app.ts';
import { clientIp, consumeToken, createToken } from './auth.ts';
import type { AuthEnv } from './auth.ts';
import { backupDb } from './backup.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { boardSource, fromAshby, fromGreenhouse, fromJobicy, fromLever, closeMissing } from './ingest.ts';
import { MAX_ATTEMPTS, buildMessage, deliverPending, isDeliverable, parseSmtpUrl, sendSmtp } from './mailer.ts';
import { emptyProfile } from './brain/profile.ts';
import * as repo from './repo.ts';
import { seedDatabase } from './seed.ts';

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

// ---------------- a tiny SMTP server, to prove the client speaks the protocol ----------------

interface Got { from: string; to: string[]; data: string; user: string }

function fakeSmtp(rejectRcpt = false): Promise<{ port: number; got: Got[]; close(): Promise<void> }> {
  const got: Got[] = [];
  const server = createServer((s) => {
    s.setEncoding('utf8');
    s.write('220 fake ESMTP\r\n');
    let buf = '';
    let inData = false;
    let user = '';
    let cur: Got = { from: '', to: [], data: '', user: '' };
    s.on('data', (d: string) => {
      buf += d;
      for (;;) {
        if (inData) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end < 0) return;
          cur.data = buf.slice(0, end);
          buf = buf.slice(end + 5);
          inData = false;
          got.push({ ...cur, user });
          cur = { from: '', to: [], data: '', user: '' };
          s.write('250 queued\r\n');
          continue;
        }
        const i = buf.indexOf('\r\n');
        if (i < 0) return;
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const up = line.toUpperCase();
        if (up.startsWith('EHLO')) s.write('250-fake\r\n250 AUTH PLAIN\r\n');
        else if (up.startsWith('AUTH PLAIN')) { user = Buffer.from(line.slice(11), 'base64').toString().split('\0')[1] ?? ''; s.write('235 ok\r\n'); }
        else if (up.startsWith('MAIL FROM')) { cur.from = line.slice(10); s.write('250 ok\r\n'); }
        else if (up.startsWith('RCPT TO')) { if (rejectRcpt) s.write('550 no such user\r\n'); else { cur.to.push(line.slice(8)); s.write('250 ok\r\n'); } }
        else if (up === 'DATA') { inData = true; s.write('354 go\r\n'); }
        else if (up === 'QUIT') { s.write('221 bye\r\n'); s.end(); }
        else s.write('500 ?\r\n');
      }
    });
  });
  return new Promise((res) => server.listen(0, '127.0.0.1', () => res({ port: (server.address() as AddressInfo).port, got, close: () => new Promise((r) => { server.close(() => r()); }) })));
}

test('SMTP client delivers a UTF-8 message with auth, and a subject cannot inject headers', async () => {
  const smtp = await fakeSmtp();
  try {
    const target = { host: '127.0.0.1', port: smtp.port, secure: false, user: 'bot', pass: 'pw' };
    await sendSmtp(target, { from: 'Humpty <no-reply@hd.test>', to: 'ana@real.dev', subject: 'Héllo\r\nBcc: evil@x.com', body: 'Line one\n.starts with a dot\nnaïve café' });
    assert.equal(smtp.got.length, 1);
    const m = smtp.got[0];
    assert.equal(m.user, 'bot');
    assert.match(m.to[0], /ana@real\.dev/);
    assert.match(m.from, /no-reply@hd\.test/);
    const [head, body] = m.data.split('\r\n\r\n');
    assert.ok(!/^Bcc:/im.test(head), 'no injected header');
    assert.match(head, /Subject: =\?UTF-8\?B\?/);
    assert.equal(Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8').replace(/\r\n/g, '\n'), 'Line one\n.starts with a dot\nnaïve café');
  } finally {
    await smtp.close();
  }
});

test('outbox: local by default, pending with SMTP, demo addresses never leave, failures retry then stop', async () => {
  const smtp = await fakeSmtp();
  const db = openDb(':memory:');
  const saved = config.smtpUrl;
  try {
    assert.equal(repo.sendMail(db, null, 'first@real.dev', 's', 'b', 'system').status, 'local', 'no SMTP configured');
    config.smtpUrl = `smtp://bot:pw@127.0.0.1:${smtp.port}`;
    const target = parseSmtpUrl(config.smtpUrl);
    assert.ok(target);
    assert.equal(repo.sendMail(db, null, 'a@real.dev', 'Hi', 'body', 'intro').status, 'pending');
    assert.equal(repo.sendMail(db, null, 'ghost@demo.invalid', 'Hi', 'body', 'intro').status, 'local', 'simulated candidates are never emailed');
    assert.deepEqual(await deliverPending(db, sendSmtp, target), { sent: 1, failed: 0 });
    assert.equal(smtp.got.length, 1);
    assert.equal(db.get<{ status: string }>("SELECT status FROM outbox WHERE to_addr = 'a@real.dev'")?.status, 'sent');
    assert.deepEqual(await deliverPending(db, sendSmtp, target), { sent: 0, failed: 0 }, 'nothing is sent twice');

    const bad = await fakeSmtp(true);
    try {
      const badTarget = { host: '127.0.0.1', port: bad.port, secure: false, user: '', pass: '' };
      repo.sendMail(db, null, 'nobody@real.dev', 'Hi', 'body', 'intro');
      for (let i = 0; i < MAX_ATTEMPTS; i++) await deliverPending(db, sendSmtp, badTarget);
      const row = db.get<{ status: string; attempts: number; last_error: string }>("SELECT status, attempts, last_error FROM outbox WHERE to_addr = 'nobody@real.dev'");
      assert.equal(row?.status, 'failed');
      assert.equal(row?.attempts, MAX_ATTEMPTS);
      assert.match(row?.last_error ?? '', /550/);
      assert.deepEqual(await deliverPending(db, sendSmtp, badTarget), { sent: 0, failed: 0 }, 'gives up after the limit');
    } finally {
      await bad.close();
    }
  } finally {
    config.smtpUrl = saved;
    await smtp.close();
  }
});

test('mail helpers: url parsing, deliverable check, message shape', () => {
  assert.deepEqual(parseSmtpUrl('smtps://u%40x:p%3Aw@mail.example.org'), { host: 'mail.example.org', port: 465, secure: true, user: 'u@x', pass: 'p:w' });
  assert.equal(parseSmtpUrl('smtp://h:2525')?.port, 2525);
  assert.equal(parseSmtpUrl('http://nope'), null);
  assert.equal(parseSmtpUrl(''), null);
  assert.ok(isDeliverable('ana@company.io'));
  for (const a of ['x@demo.invalid', 'x@example.com', 'x@host.test', 'not-an-address']) assert.ok(!isDeliverable(a), a);
  const msg = buildMessage({ from: 'A <a@h.io>', to: 'b@h.io', subject: 'S', body: 'x' }, new Date('2026-12-04T10:00:00Z'));
  assert.match(msg, /^From: A <a@h\.io>\r\nTo: b@h\.io\r\nSubject: S\r\nDate: Fri, 04 Dec 2026 10:00:00 GMT\r\n/);
});

// ---------------- accounts ----------------

const SIGNUP = (email: string, role: 'candidate' | 'company') => ({ email, name: 'Ana Test', password: 'correct horse', role });
const tokenFromOutbox = async (c: Client, kind: 'reset' | 'verify'): Promise<string> => {
  const { body } = await c.req('GET', '/api/outbox');
  const mail = body.emails.find((e: { body: string }) => e.body.includes(`/${kind}?token=`));
  assert.ok(mail, `${kind} mail present`);
  return /token=([a-f0-9]{64})/.exec(mail.body)?.[1] ?? '';
};

test('password reset: neutral answer, one-time link, kills old sessions, old password stops working', async () => {
  const db = openDb(':memory:');
  const app = createApp(db);
  const ana = new Client(app);
  assert.equal((await ana.req('POST', '/api/auth/signup', SIGNUP('ana@real.dev', 'candidate'))).status, 200);
  const unknown = await new Client(app).req('POST', '/api/auth/forgot', { email: 'ghost@real.dev' });
  const known = await ana.req('POST', '/api/auth/forgot', { email: 'ana@real.dev' });
  assert.equal(unknown.status, 200);
  assert.deepEqual(unknown.body, known.body, 'does not reveal which emails have accounts');
  const token = await tokenFromOutbox(ana, 'reset');

  const fresh = new Client(app);
  assert.equal((await fresh.req('POST', '/api/auth/reset', { token: 'a'.repeat(64), password: 'new password 1' })).status, 400);
  assert.equal((await fresh.req('POST', '/api/auth/reset', { token, password: 'short' })).status, 400, 'weak password rejected and the token is not burned');
  assert.equal((await fresh.req('POST', '/api/auth/reset', { token, password: 'new password 1' })).status, 200);
  assert.equal((await fresh.req('POST', '/api/auth/reset', { token, password: 'new password 2' })).status, 400, 'link works once');
  assert.equal((await ana.req('GET', '/api/me')).body.user, null, 'old session is gone');
  assert.equal((await fresh.req('POST', '/api/auth/login', { email: 'ana@real.dev', password: 'correct horse' })).status, 401);
  assert.equal((await fresh.req('POST', '/api/auth/login', { email: 'ana@real.dev', password: 'new password 1' })).status, 200);
});

test('tokens: expire, are single-kind, and only the hash is stored', () => {
  const db = openDb(':memory:');
  const t = createToken(db, 'u1', 'reset', 60_000);
  assert.equal(db.all('SELECT * FROM auth_tokens WHERE token_hash = ?', t).length, 0, 'raw token is not stored');
  assert.equal(consumeToken(db, t, 'verify'), null, 'wrong kind');
  const t2 = createToken(db, 'u1', 'reset', -1);
  assert.equal(consumeToken(db, t2, 'reset'), null, 'expired');
  const t3 = createToken(db, 'u1', 'verify', 60_000);
  assert.equal(consumeToken(db, t3, 'verify'), 'u1');
  assert.equal(consumeToken(db, t3, 'verify'), null, 'burned');
});

test('email verification gates contacting people when SMTP is on, and is automatic when it is off', async () => {
  const db = openDb(':memory:');
  const app = createApp(db);
  const local = new Client(app);
  assert.equal((await local.req('POST', '/api/auth/signup', SIGNUP('local@real.dev', 'company'))).body.user.verified, true, 'local mode: nobody could receive a mail');

  const saved = config.smtpUrl;
  config.smtpUrl = 'smtp://127.0.0.1:1';
  try {
    const boss = new Client(app);
    const su = await boss.req('POST', '/api/auth/signup', SIGNUP('boss@real.dev', 'company'));
    assert.equal(su.body.checkEmail, true, 'with mail on, sign-up answers "check your inbox" and signs nobody in');
    // an account from before sign-up required confirmation first: signed in but unconfirmed, which is who the gate below is for
    db.run("DELETE FROM kv WHERE k LIKE 'pending:%'");
    assert.equal((await boss.req('POST', '/api/auth/login', { email: 'boss@real.dev', password: 'correct horse' })).body.user.verified, false);
    const role = (await boss.req('POST', '/api/dumpty/roles', { title: 'Platform Engineer', company: 'Acme' })).body.role;
    assert.equal((await boss.req('PATCH', `/api/dumpty/roles/${role.id}`, { listed: true })).status, 403);
    assert.equal((await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/x/intro`)).status, 403);
    const token = await tokenFromOutbox(boss, 'verify');
    assert.equal((await boss.req('POST', '/api/auth/verify', { token })).status, 200);
    assert.equal((await boss.req('GET', '/api/me')).body.user.verified, true);
    assert.equal((await boss.req('POST', `/api/dumpty/roles/${role.id}/candidates/x/intro`)).status, 404, 'verified now: reaches the real check');
  } finally {
    config.smtpUrl = saved;
  }
});

test('rate limit keys use the socket, and X-Forwarded-For only behind a trusted proxy', () => {
  const ctx = (fwd: string) => ({ req: { header: (n: string) => (n === 'x-forwarded-for' ? fwd : undefined) }, env: { incoming: { socket: { remoteAddress: '9.9.9.9' } } } }) as never;
  assert.equal(clientIp(ctx('1.2.3.4, 5.6.7.8')), '9.9.9.9', 'spoofed header ignored by default');
  config.trustProxy = true;
  try {
    assert.equal(clientIp(ctx('1.2.3.4, 5.6.7.8')), '1.2.3.4');
  } finally {
    config.trustProxy = false;
  }
});

test('export gives a person everything; delete removes it all, including a listed role', async () => {
  const db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  const ana = new Client(app);
  const su = await ana.req('POST', '/api/auth/signup', SIGNUP('ana@real.dev', 'candidate'));
  repo.saveProfile(db, su.body.user.id, { ...emptyProfile(), headline: 'Backend dev', skills: ['Go'], completeness: 0.9 });
  await ana.req('PUT', `/api/humpty/tracker/${repo.allJobs(db)[0].id}`, { status: 'applied' });
  const ex = await ana.req('GET', '/api/me/export');
  assert.equal(ex.status, 200);
  assert.equal(ex.body.account.email, 'ana@real.dev');
  assert.equal(ex.body.profile.headline, 'Backend dev');
  assert.ok(!JSON.stringify(ex.body).includes('pw_hash'));

  assert.equal((await ana.req('DELETE', '/api/me', { password: 'wrong password' })).status, 403);
  assert.equal((await ana.req('DELETE', '/api/me', { password: 'correct horse' })).status, 200);
  assert.equal(db.get('SELECT 1 FROM users WHERE email = ?', 'ana@real.dev'), undefined);
  assert.equal(db.get('SELECT 1 FROM candidates WHERE user_id = ?', su.body.user.id), undefined);
  assert.equal((await ana.req('POST', '/api/auth/login', { email: 'ana@real.dev', password: 'correct horse' })).status, 401);

  const boss = new Client(app);
  await boss.req('POST', '/api/auth/signup', SIGNUP('boss@real.dev', 'company'));
  const role = (await boss.req('POST', '/api/dumpty/roles', { title: 'Rust Engineer', company: 'Acme' })).body.role;
  await boss.req('PUT', `/api/dumpty/roles/${role.id}/brief`, BRIEF);
  assert.equal((await boss.req('PATCH', `/api/dumpty/roles/${role.id}`, { listed: true })).body.listed, true);
  assert.ok(repo.getJob(db, repo.roleJobId(role.id)));
  assert.equal((await boss.req('DELETE', '/api/me', { password: 'correct horse' })).status, 200);
  assert.equal(repo.getJob(db, repo.roleJobId(role.id)), undefined, 'listing disappears with its owner');
  assert.equal(db.get('SELECT 1 FROM roles WHERE id = ?', role.id), undefined);
});

// ---------------- employer listings and direct applications ----------------

const BRIEF = {
  roleTitle: 'Rust Engineer', roleSummary: 'Build the storage engine behind our database.', seniority: 'senior', skills: ['Rust', 'PostgreSQL'],
  location: 'Remote (EU)', remote: 'remote', salaryMin: 100000, salaryMax: 140000, currency: 'EUR', pitch: 'Small team, real ownership.',
  signals: ['writes design docs'], antiSignals: ['job hopper'], criteria: [{ id: 'c1', label: 'Rust in production', weight: 5, must: true }],
};

test('a listed role reaches candidates without leaking the private brief; applying shares details once', async () => {
  const db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  const boss = new Client(app);
  const cand = new Client(app);
  await boss.req('POST', '/api/auth/signup', SIGNUP('boss@real.dev', 'company'));
  const cu = (await cand.req('POST', '/api/auth/signup', { ...SIGNUP('sam@real.dev', 'candidate'), name: 'Sam Rivera' })).body.user;

  const role = (await boss.req('POST', '/api/dumpty/roles', { title: 'Rust Engineer', company: 'Acme Test' })).body.role;
  assert.equal((await boss.req('PATCH', `/api/dumpty/roles/${role.id}`, { listed: true })).status, 400, 'an empty brief cannot be listed');
  const put = await boss.req('PUT', `/api/dumpty/roles/${role.id}/brief`, BRIEF);
  assert.ok(put.body.brief.completeness >= 0.5, `completeness ${put.body.brief.completeness}`);
  assert.equal((await boss.req('PATCH', `/api/dumpty/roles/${role.id}`, { listed: true })).body.listed, true);

  const jobId = repo.roleJobId(role.id);
  const seen = await cand.req('GET', `/api/humpty/jobs/${jobId}`);
  assert.equal(seen.status, 200);
  assert.equal(seen.body.item.job.source, 'company');
  const text = JSON.stringify(seen.body.item.job);
  assert.ok(!text.includes('job hopper') && !text.includes('writes design docs') && !text.includes('Rust in production'), 'criteria and signals stay private');

  assert.equal((await cand.req('POST', `/api/humpty/jobs/${jobId}/interest`)).status, 400, 'needs a usable profile first');
  repo.saveProfile(db, cu.id, { ...emptyProfile(), headline: 'Rust dev', skills: ['Rust'], seniority: 'senior', completeness: 0.8 });
  const applied = await cand.req('POST', `/api/humpty/jobs/${jobId}/interest`);
  assert.equal(applied.status, 200);
  assert.equal(applied.body.status, 'accepted');
  const before = (await boss.req('GET', '/api/outbox')).body.emails.length;
  assert.equal((await cand.req('POST', `/api/humpty/jobs/${jobId}/interest`)).status, 200);
  assert.equal((await boss.req('GET', '/api/outbox')).body.emails.length, before, 'second click sends nothing');

  const boxes = (await boss.req('GET', '/api/outbox')).body.emails as Array<{ subject: string; body: string }>;
  assert.ok(boxes.some((e) => e.subject.startsWith('Introduction:') && e.body.includes('sam@real.dev')), 'employer gets the contact after the candidate applied');
  const pipe = await boss.req('GET', `/api/dumpty/roles/${role.id}/pipeline`);
  assert.equal(pipe.body.items.length, 1, 'applicant shows even though they never opted into the network');
  assert.equal(pipe.body.items[0].stage, 'intro_made');

  await boss.req('PUT', `/api/dumpty/roles/${role.id}/brief`, { ...BRIEF, roleSummary: 'Now with a new summary.' });
  assert.match(repo.getJob(db, jobId)?.description ?? '', /new summary/, 'edits flow to the listing');
  assert.equal((await boss.req('PATCH', `/api/dumpty/roles/${role.id}`, { listed: false })).body.listed, false);
  assert.equal((await cand.req('GET', `/api/humpty/jobs/${jobId}`)).status, 404);
  assert.equal((await cand.req('POST', '/api/humpty/jobs/seed_1/interest')).status, 404, 'only company listings take direct applications');
});

// ---------------- job feeds ----------------

test('feed mappers: Greenhouse (escaped HTML), Lever, Ashby (structured pay), Jobicy; bad tokens refused', () => {
  const gh = fromGreenhouse({ jobs: [{ id: 1, title: 'Backend Engineer', location: { name: 'Remote, Canada' }, absolute_url: 'https://job-boards.greenhouse.io/acme/jobs/1', first_published: '2026-10-23T18:47:07-04:00', content: '&lt;div&gt;&lt;p&gt;We use Python, PostgreSQL and Kubernetes.&lt;/p&gt;&lt;/div&gt;' }] }, 'acme-co');
  assert.equal(gh.length, 1);
  assert.ok(!gh[0].description.includes('<'), 'tags stripped after unescaping');
  assert.equal(gh[0].company, 'Acme Co');
  assert.equal(gh[0].remote, 'remote');
  assert.equal(gh[0].source, 'greenhouse:acme-co');

  const lv = fromLever([{ id: 'abc', text: 'Senior Python Engineer', categories: { location: 'Berlin' }, workplaceType: 'hybrid', descriptionPlain: 'Python and AWS everywhere.', hostedUrl: 'https://jobs.lever.co/acme/abc', createdAt: 1792767640768 }], 'acme');
  assert.equal(lv[0].remote, 'hybrid');
  assert.equal(lv[0].url, 'https://jobs.lever.co/acme/abc');
  assert.equal(lv[0].seniority, 'senior');

  const ab = fromAshby({ jobs: [
    { id: 'j1', title: 'Platform Engineer', location: 'Remote - EU', isRemote: true, isListed: true, descriptionPlain: 'Kubernetes, Terraform and AWS.', jobUrl: 'https://jobs.ashbyhq.com/acme/j1', publishedAt: '2026-03-04T14:29:08.532+00:00', compensation: { summaryComponents: [{ compensationType: 'Salary', minValue: 150000, maxValue: 250000, currencyCode: 'EUR' }] } },
    { id: 'j2', title: 'Hidden Engineer', isListed: false, descriptionPlain: 'Python.' },
  ] }, 'acme');
  assert.equal(ab.length, 1, 'unlisted postings are skipped');
  assert.deepEqual([ab[0].salaryMin, ab[0].salaryMax, ab[0].currency], [150000, 250000, 'EUR']);

  const jb = fromJobicy({ jobs: [{ id: 9, jobTitle: 'Data Engineer', companyName: 'Belkins', url: 'https://jobicy.com/jobs/9', jobGeo: 'Europe,  USA', jobDescription: '<p>Python and SQL pipelines.</p>', pubDate: '2026-12-03T16:35:28+00:00' }] });
  assert.equal(jb[0].location, 'Remote (Europe, USA)');
  assert.equal(fromJobicy({}).length + fromLever('nope', 'x').length + fromGreenhouse({ jobs: 'x' }, 'x').length, 0, 'garbage in, nothing out');

  assert.equal(boardSource('greenhouse:../../etc/passwd'), null);
  assert.equal(boardSource('mystery:acme'), null);
  assert.equal(boardSource('lever:'), null);
  assert.match(boardSource('lever:acme-co')?.url ?? '', /^https:\/\/api\.lever\.co\/v0\/postings\/acme-co\?mode=json$/);
});

test('closeMissing closes postings that left the feed after two misses, keeps them readable, and never closes on an empty fetch', () => {
  const db = openDb(':memory:');
  const mk = (id: string) => ({ id, company: 'Acme', title: id, description: 'd', skills: ['Python'], seniority: 'mid' as const, location: '', remote: 'remote' as const, salaryMin: null, salaryMax: null, currency: 'USD', source: 'lever:acme', url: '', postedAt: new Date().toISOString() });
  for (const id of ['a', 'b', 'c']) repo.upsertJob(db, mk(id));
  db.run("INSERT INTO tracker (id, user_id, job_id, status, updated_at) VALUES ('t', 'u', 'c', 'applied', 'x')");
  assert.equal(closeMissing(db, 'lever:acme', []), 0, 'an empty or failed fetch closes nothing');
  assert.equal(repo.allJobs(db).length, 3);
  assert.equal(closeMissing(db, 'lever:acme', ['a']), 0, 'one miss is not enough');
  assert.equal(closeMissing(db, 'lever:acme', ['a']), 2, 'second miss closes b and c');
  assert.deepEqual(repo.allJobs(db).map((j) => j.id), ['a']);
  assert.equal(repo.getJob(db, 'c')?.status, 'closed', 'a tracked job stays readable, marked closed');
});

test('backup writes a readable copy and keeps only the newest few', () => {
  const db = openDb(':memory:');
  seedDatabase(db);
  const dir = mkdtempSync(join(tmpdir(), 'hd-backup-'));
  let last = '';
  for (let i = 0; i < 4; i++) last = backupDb(db, dir, 2);
  assert.equal(readdirSync(dir).length, 2);
  const copy = new DatabaseSync(last, { readOnly: true });
  assert.ok((copy.prepare('SELECT COUNT(*) AS n FROM jobs').get() as { n: number }).n > 10);
  copy.close();
});
