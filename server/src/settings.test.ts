import test from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import type { AuthEnv } from './auth.ts';
import { createApp } from './app.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import type { Db } from './db.ts';
import { logSignal } from './learn.ts';
import { exportUser, eraseUser } from './routes/account.ts';
import { settingsRoutes } from './routes/settings.ts';
import {
  DEFAULT_USER_SETTINGS, SettingsError, SETTINGS_VERSION, deepMerge, getInstanceSettings, getUserSettings, inQuietHours, isAdmin, patchInstanceSettings,
  patchUserSettings, registrationOpen,
} from './settings.ts';

process.env.HD_LLM = 'off';
const NO_MAIL = { emailAvailable: false };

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
  async signup(email: string, role: 'candidate' | 'company' = 'candidate'): Promise<string> {
    const r = await this.req('POST', '/api/auth/signup', { email, name: 'Test Person', password: 'correct horse', role });
    assert.equal(r.status, 200);
    return r.body.user.id as string;
  }
}

test('defaults: autopilot is opt-in and every group is present', () => {
  const db = openDb(':memory:');
  const s = getUserSettings(db, 'nobody');
  assert.deepEqual(s, DEFAULT_USER_SETTINGS);
  assert.equal(s.version, SETTINGS_VERSION);
  assert.equal(s.autopilot.enabled, false);
  assert.equal(s.notifications.digest, 'daily');
  assert.equal(s.notifications.minFit, 'Strong');
  assert.equal(s.notifications.channel, 'in-app');
  assert.equal(s.feed.exploration, true);
  assert.equal(s.feed.learnedRanking, true);
  assert.equal(s.feed.hideOlderThanDays, null);
  assert.equal(s.hiring.blindFirst, true);
});

test('a patch changes only what it names, validates, and does not mutate the defaults', () => {
  const db = openDb(':memory:');
  const a = patchUserSettings(db, 'u1', { autopilot: { enabled: true }, notifications: { quietHours: { enabled: true, start: '23:30' } } }, NO_MAIL);
  assert.equal(a.autopilot.enabled, true);
  assert.deepEqual(a.notifications.quietHours, { enabled: true, start: '23:30', end: '08:00', timezone: 'UTC' });
  assert.equal(a.notifications.digest, 'daily', 'untouched keys keep their value');
  assert.equal(DEFAULT_USER_SETTINGS.autopilot.enabled, false);
  assert.deepEqual(getUserSettings(db, 'u1'), a, 'stored');
  assert.deepEqual(getUserSettings(db, 'u2'), DEFAULT_USER_SETTINGS, 'another person is unaffected');
  const b = patchUserSettings(db, 'u1', { feed: { hideOlderThanDays: 30 } }, NO_MAIL);
  assert.equal(b.feed.hideOlderThanDays, 30);
  assert.equal(patchUserSettings(db, 'u1', { feed: { hideOlderThanDays: null } }, NO_MAIL).feed.hideOlderThanDays, null);
});

test('invalid patches are refused with a readable reason and change nothing', () => {
  const db = openDb(':memory:');
  const bad: unknown[] = [
    { autopilot: { enabled: 'yes' } },
    { notifications: { digest: 'hourly' } },
    { notifications: { minFit: 'Partial' } },
    { notifications: { quietHours: { start: '25:00' } } },
    { notifications: { quietHours: { timezone: 'Mars/Olympus' } } },
    { feed: { hideOlderThanDays: 0 } },
    { feed: { hideOlderThanDays: 400 } },
    { somethingElse: true },
    { feed: { unknownKey: 1 } },
    'nope',
  ];
  for (const p of bad) assert.throws(() => patchUserSettings(db, 'u1', p, NO_MAIL), SettingsError, JSON.stringify(p));
  assert.deepEqual(getUserSettings(db, 'u1'), DEFAULT_USER_SETTINGS);
});

test('email channel is refused when the server has no mail, accepted when it has', () => {
  const db = openDb(':memory:');
  assert.throws(() => patchUserSettings(db, 'u1', { notifications: { channel: 'email' } }, NO_MAIL), /not configured/);
  assert.equal(patchUserSettings(db, 'u1', { notifications: { channel: 'email' } }, { emailAvailable: true }).notifications.channel, 'email');
});

test('stored settings that are stale or damaged fall back to defaults key by key', () => {
  const db = openDb(':memory:');
  db.run('INSERT INTO user_settings (user_id, json) VALUES (?, ?)', 'old', JSON.stringify({ version: 0, autopilot: { enabled: true } }));
  const old = getUserSettings(db, 'old');
  assert.equal(old.autopilot.enabled, true);
  assert.equal(old.version, SETTINGS_VERSION);
  assert.equal(old.notifications.digest, 'daily');
  db.run('INSERT INTO user_settings (user_id, json) VALUES (?, ?)', 'junk', '{not json');
  assert.deepEqual(getUserSettings(db, 'junk'), DEFAULT_USER_SETTINGS);
  db.run('INSERT INTO user_settings (user_id, json) VALUES (?, ?)', 'wrongtype', JSON.stringify({ notifications: { digest: 'hourly' } }));
  assert.deepEqual(getUserSettings(db, 'wrongtype'), DEFAULT_USER_SETTINGS);
});

test('deepMerge returns a new object and leaves its inputs alone', () => {
  const base = { a: { b: 1, c: 2 }, d: 1 };
  const out = deepMerge(base, { a: { b: 9 } });
  assert.deepEqual(out, { a: { b: 9, c: 2 }, d: 1 });
  assert.deepEqual(base, { a: { b: 1, c: 2 }, d: 1 });
});

test('quiet hours: wraps midnight, respects the time zone, off by default', () => {
  const q = { enabled: true, start: '22:00', end: '08:00', timezone: 'UTC' };
  const at = (h: number, m = 0): number => Date.UTC(2026, 11, 4, h, m);
  assert.equal(inQuietHours({ ...q, enabled: false }, at(23)), false);
  assert.equal(inQuietHours(q, at(23)), true);
  assert.equal(inQuietHours(q, at(3)), true);
  assert.equal(inQuietHours(q, at(8)), false, 'end is exclusive');
  assert.equal(inQuietHours(q, at(12)), false);
  assert.equal(inQuietHours(q, at(21, 59)), false);
  assert.equal(inQuietHours(q, at(22)), true, 'start is inclusive');
  // 20:00 UTC is 01:30 the next day in India (UTC+5:30): inside 22:00-08:00 there, outside it in UTC
  assert.equal(inQuietHours({ ...q, timezone: 'Asia/Kolkata' }, at(20)), true);
  assert.equal(inQuietHours(q, at(20)), false);
  assert.equal(inQuietHours({ ...q, start: '09:00', end: '17:00' }, at(12)), true, 'a same-day window');
  assert.equal(inQuietHours({ ...q, start: '09:00', end: '09:00' }, at(9)), false, 'start equals end means no window');
});

test('instance settings: validated, stored, applied to config; unknown source refused', () => {
  const db = openDb(':memory:');
  const before = { demo: config.demoData, scan: config.jobScanEveryHours, live: config.liveJobSources };
  try {
    const d = getInstanceSettings(db);
    assert.equal(d.registrationOpen, true);
    assert.ok(d.enabledSources.includes('boards'));
    const s = patchInstanceSettings(db, { demoMode: 'off', scanEveryHours: 6, enabledSources: ['boards'] });
    assert.deepEqual([s.demoMode, s.scanEveryHours, s.enabledSources], ['off', 6, ['boards']]);
    assert.equal(config.demoData, 'off');
    assert.equal(config.jobScanEveryHours, 6);
    assert.deepEqual(getInstanceSettings(db), s, 'persisted');
    assert.throws(() => patchInstanceSettings(db, { enabledSources: ['nope'] }), SettingsError);
    assert.throws(() => patchInstanceSettings(db, { scanEveryHours: -1 }), SettingsError);
    assert.throws(() => patchInstanceSettings(db, { demoMode: 'maybe' }), SettingsError);
    assert.throws(() => patchInstanceSettings(db, { extra: 1 }), SettingsError);
    assert.equal(patchInstanceSettings(db, { enabledSources: [] }).enabledSources.length, 0);
    assert.equal(config.liveJobSources, false, 'no sources enabled means no live scan');
  } finally {
    config.demoData = before.demo;
    config.jobScanEveryHours = before.scan;
    config.liveJobSources = before.live;
  }
});

test('admin: the first account when HD_ADMIN_EMAIL is unset, otherwise the (verified) account with that email', () => {
  const db = openDb(':memory:');
  db.run("INSERT INTO users (id, email, name, role, pw_hash, salt, created_at) VALUES ('u1', 'first@example.com', 'A', 'candidate', 'x', 'y', '2026-01-01T00:00:00Z')");
  db.run("INSERT INTO users (id, email, name, role, pw_hash, salt, created_at) VALUES ('u2', 'second@example.com', 'B', 'company', 'x', 'y', '2026-02-01T00:00:00Z')");
  const prev = config.adminEmail;
  try {
    config.adminEmail = '';
    assert.equal(isAdmin(db, { id: 'u1', email: 'first@example.com' }), true);
    assert.equal(isAdmin(db, { id: 'u2', email: 'second@example.com' }), false);
    config.adminEmail = 'second@example.com';
    assert.equal(isAdmin(db, { id: 'u2', email: 'Second@Example.com', verified: true }), true);
    assert.equal(isAdmin(db, { id: 'u1', email: 'first@example.com' }), false, 'once set, the first account is no longer special');
    assert.equal(isAdmin(db, { id: 'u2', email: 'second@example.com', verified: false }), false, 'an unconfirmed address cannot claim admin');
  } finally { config.adminEmail = prev; }
});

test('registration: closing it blocks sign-ups but never the very first account', () => {
  const db = openDb(':memory:');
  patchInstanceSettings(db, { registrationOpen: false });
  assert.equal(registrationOpen(db), true, 'no users yet');
  db.run("INSERT INTO users (id, email, name, role, pw_hash, salt, created_at) VALUES ('u1', 'a@example.com', 'A', 'candidate', 'x', 'y', '2026-01-01T00:00:00Z')");
  assert.equal(registrationOpen(db), false);
});

test('routes: settings read/patch, validation errors, auth, learning view and wipe', async () => {
  const db = openDb(':memory:');
  const app = createApp(db);
  const anon = new Client(app);
  assert.equal((await anon.req('GET', '/api/settings')).status, 401);
  assert.equal((await anon.req('PATCH', '/api/settings', {})).status, 401);
  assert.equal((await anon.req('GET', '/api/settings/learning')).status, 401);
  assert.equal((await anon.req('GET', '/api/admin/settings')).status, 401);

  const me = new Client(app);
  const id = await me.signup('first@example.com');
  const got = await me.req('GET', '/api/settings');
  assert.equal(got.status, 200);
  assert.deepEqual(got.body.settings, DEFAULT_USER_SETTINGS);
  assert.equal(got.body.meta.isAdmin, true);
  assert.equal(got.body.meta.emailAvailable, false);

  const p = await me.req('PATCH', '/api/settings', { autopilot: { enabled: true }, feed: { hideOlderThanDays: 45 } });
  assert.equal(p.status, 200);
  assert.equal(p.body.settings.autopilot.enabled, true);
  assert.equal(p.body.settings.feed.hideOlderThanDays, 45);
  assert.equal(p.body.settings.notifications.digest, 'daily', 'the reply is the full settings object');

  const bad = await me.req('PATCH', '/api/settings', { notifications: { digest: 'hourly' } });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /notifications\.digest/);
  const email = await me.req('PATCH', '/api/settings', { notifications: { channel: 'email' } });
  assert.equal(email.status, 400);
  assert.match(email.body.error, /not configured/);
  assert.equal((await me.req('GET', '/api/settings')).body.settings.feed.hideOlderThanDays, 45, 'a refused patch changes nothing');

  const lr = await me.req('GET', '/api/settings/learning');
  assert.equal(lr.status, 200);
  assert.deepEqual([lr.body.enabled, lr.body.active, lr.body.signalCount, lr.body.minSignals], [true, false, 0, 15]);
  assert.equal(typeof lr.body.reason, 'string');
  for (let i = 0; i < 3; i++) logSignal(db, { userId: id, kind: 'save', subjectId: `j${i}` });
  assert.equal((await me.req('GET', '/api/settings/learning')).body.signalCount, 3);
  const del = await me.req('DELETE', '/api/settings/learning');
  assert.deepEqual(del.body, { ok: true, deleted: 3 });
  assert.equal((await me.req('GET', '/api/settings/learning')).body.signalCount, 0);
});

test('email channel works through the route when the server has mail', async () => {
  const db = openDb(':memory:');
  const app = createApp(db); // real app for sign-up and sessions
  const mail = new Hono<AuthEnv>().route('/api', settingsRoutes(db, { emailAvailable: () => true }));
  const c = new Client(app);
  await c.signup('first@example.com');
  const res = await mail.request('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: c.cookie }, body: JSON.stringify({ notifications: { channel: 'email' } }) });
  assert.equal(res.status, 200);
  assert.equal(((await res.json()) as Json).settings.notifications.channel, 'email');
});

test('routes: admin settings are admin only (403 otherwise) and every PATCH returns the full object', async () => {
  const db = openDb(':memory:');
  const app = createApp(db);
  const boss = new Client(app);
  const other = new Client(app);
  const before = { demo: config.demoData, scan: config.jobScanEveryHours, live: config.liveJobSources, admin: config.adminEmail };
  config.adminEmail = '';
  try {
    await boss.signup('boss@example.com', 'company');
    await other.signup('other@example.com');
    assert.equal((await other.req('GET', '/api/admin/settings')).status, 403);
    assert.equal((await other.req('PATCH', '/api/admin/settings', { registrationOpen: false })).status, 403);
    assert.equal((await other.req('GET', '/api/settings')).body.meta.isAdmin, false);

    const g = await boss.req('GET', '/api/admin/settings');
    assert.equal(g.status, 200);
    assert.equal(g.body.settings.registrationOpen, true);
    assert.equal(typeof g.body.readOnly.llm.provider, 'string');
    assert.equal(g.body.readOnly.mail.configured, false);
    assert.equal(typeof g.body.readOnly.boards.total, 'number');
    assert.ok(g.body.appliesWhen.demoMode);

    const p = await boss.req('PATCH', '/api/admin/settings', { registrationOpen: false, demoMode: 'off' });
    assert.equal(p.status, 200);
    assert.deepEqual(Object.keys(p.body.settings).sort(), ['demoMode', 'enabledSources', 'registrationOpen', 'scanEveryHours']);
    assert.equal(p.body.settings.registrationOpen, false);
    assert.equal((await boss.req('PATCH', '/api/admin/settings', { scanEveryHours: 1000 })).status, 400);

    const late = new Client(app);
    const r = await late.req('POST', '/api/auth/signup', { email: 'late@example.com', name: 'Late', password: 'correct horse', role: 'candidate' });
    assert.equal(r.status, 403, 'sign-ups are closed');
  } finally {
    config.demoData = before.demo; config.jobScanEveryHours = before.scan; config.liveJobSources = before.live; config.adminEmail = before.admin;
  }
});

function userRow(db: Db, id: string): void {
  db.run("INSERT INTO users (id, email, name, role, pw_hash, salt, created_at) VALUES (?, ?, 'N', 'candidate', 'x', 'y', '2026-01-01T00:00:00Z')", id, `${id}@example.com`);
}

test('export includes settings and signals; erase removes them (and the autopilot state)', () => {
  const db = openDb(':memory:');
  userRow(db, 'u1');
  userRow(db, 'u2');
  patchUserSettings(db, 'u1', { autopilot: { enabled: true } }, NO_MAIL);
  logSignal(db, { userId: 'u1', kind: 'pass', subjectId: 'j9', position: 2, features: { skills: 0.4 } });
  logSignal(db, { userId: 'u2', kind: 'save', subjectId: 'j1' });
  db.kvSet('autopilot:u1', '{"seen":[],"lastNotifiedAt":null,"lastRunAt":0}');
  const out = exportUser(db, { id: 'u1', email: 'u1@example.com', name: 'N', role: 'candidate' }) as { signals: Array<{ subjectId: string; features: Record<string, number> }>; settings: { autopilot: { enabled: boolean } } };
  assert.equal(out.signals.length, 1);
  assert.deepEqual([out.signals[0].subjectId, out.signals[0].features.skills], ['j9', 0.4]);
  assert.equal(out.settings.autopilot.enabled, true);
  eraseUser(db, 'u1');
  assert.equal(db.get('SELECT 1 FROM signals WHERE user_id = ?', 'u1'), undefined);
  assert.equal(db.get('SELECT 1 FROM user_settings WHERE user_id = ?', 'u1'), undefined);
  assert.equal(db.kvGet('autopilot:u1'), undefined);
  assert.ok(db.get('SELECT 1 FROM signals WHERE user_id = ?', 'u2'), 'other people keep their signals');
});
