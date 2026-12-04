// PATCH /api/humpty/profile: the web UI can set or clear any profile field. Shapes are documented in docs/API-PROFILE-EDIT.md.
import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.HD_LLM = 'off';

async function setup() {
  const { createApp } = await import('../app.ts');
  const { openDb } = await import('../db.ts');
  const { seedDatabase } = await import('../seed.ts');
  const db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  let cookie = '';
  const call = async (method: string, path: string, json?: unknown) => {
    const res = await app.request(path, { method, headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, body: json !== undefined ? JSON.stringify(json) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let body: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any
    try { body = JSON.parse(text); } catch { body = text; }
    return { status: res.status, body, text };
  };
  return { call, db };
}

test('PATCH /profile: needs a signed-in candidate, validates input', async () => {
  const { call } = await setup();
  assert.equal((await call('PATCH', '/api/humpty/profile', { location: 'Leeds' })).status, 401);
  await call('POST', '/api/auth/signup', { email: 'pe1@example.com', name: 'Pe One', password: 'correct horse', role: 'candidate' });
  assert.equal((await call('PATCH', '/api/humpty/profile', { remotePref: 'sometimes' })).status, 400);
  assert.equal((await call('PATCH', '/api/humpty/profile', { yearsExperience: -3 })).status, 400);
  assert.equal((await call('PATCH', '/api/humpty/profile', { skills: { add: 'react' } })).status, 400, 'list ops must be arrays');
  assert.equal((await call('PATCH', '/api/humpty/profile', { salaryMin: 90000, salaryMax: 70000 })).status, 400, 'max below min');
  const bad = await call('PATCH', '/api/humpty/profile', 'not json');
  assert.equal(bad.status, 400);
});

test('PATCH /profile: sets scalar fields and returns profile, completeness, missing and the changes', async () => {
  const { call } = await setup();
  await call('POST', '/api/auth/signup', { email: 'pe2@example.com', name: 'Pe Two', password: 'correct horse', role: 'candidate' });
  const r = await call('PATCH', '/api/humpty/profile', {
    currentTitle: 'Senior Frontend Engineer', currentCompany: 'Plaster & Co', yearsExperience: 9, location: 'Leeds', remotePref: 'hybrid',
    salaryMin: 75000, currency: 'GBP', openness: 'passive', needsSponsorship: false,
  });
  assert.equal(r.status, 200, r.text);
  const { profile, completeness, missing, changes } = r.body;
  assert.equal(profile.currentTitle, 'Senior Frontend Engineer');
  assert.equal(profile.seniority, 'senior', 'seniority follows title and years');
  assert.equal(profile.salaryMin, 75000);
  assert.equal(profile.salaryMax, null, 'no invented maximum');
  assert.equal(profile.opennessKnown, true);
  assert.equal(profile.needsSponsorship, false);
  assert.equal(profile.headline, 'Senior Frontend Engineer at Plaster & Co');
  assert.equal(typeof completeness, 'number');
  assert.deepEqual(missing.sort(), ['dealbreakers', 'goals', 'skills']);
  assert.ok(changes.some((c: any) => c.field === 'location' && c.before === null && c.after === 'Leeds')); // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.ok(changes.some((c: any) => c.field === 'salary')); // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.deepEqual((await call('GET', '/api/humpty/profile')).body.profile.location, 'Leeds');
});

test('PATCH /profile: add/remove/set on skills, goals and dealbreakers; null clears scalars', async () => {
  const { call } = await setup();
  await call('POST', '/api/auth/signup', { email: 'pe3@example.com', name: 'Pe Three', password: 'correct horse', role: 'candidate' });
  let r = await call('PATCH', '/api/humpty/profile', { skills: { add: ['react', 'TypeScript', 'CSS'] }, goals: { add: ['lead a team', 'relocate'] }, dealbreakers: { add: ['no on-call'] } });
  assert.deepEqual(r.body.profile.skills.sort(), ['CSS', 'React', 'TypeScript'], 'skills are normalised to the canonical name');
  assert.deepEqual(r.body.profile.goals, ['lead a team', 'relocate']);
  r = await call('PATCH', '/api/humpty/profile', { goals: { remove: ['relocate'] }, skills: { remove: ['css'] }, dealbreakers: { add: ['no crypto'] } });
  assert.deepEqual(r.body.profile.goals, ['lead a team']);
  assert.deepEqual(r.body.profile.skills.sort(), ['React', 'TypeScript']);
  assert.deepEqual(r.body.profile.dealbreakers, ['no on-call', 'no crypto']);
  const ch = r.body.changes.find((c: any) => c.field === 'goals'); // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.equal(ch.text, "Removed 'relocate' from your goals.");
  r = await call('PATCH', '/api/humpty/profile', { goals: { set: ['own a critical system'] } });
  assert.deepEqual(r.body.profile.goals, ['own a critical system']);

  await call('PATCH', '/api/humpty/profile', { location: 'Leeds', salaryMin: 70000, salaryMax: 85000, yearsExperience: 5, currentTitle: 'Engineer', openness: 'active', needsSponsorship: true });
  r = await call('PATCH', '/api/humpty/profile', { location: null, salaryMin: null, salaryMax: null, yearsExperience: null, currentTitle: null, openness: null, needsSponsorship: null });
  const p = r.body.profile;
  assert.equal(p.location, '');
  assert.equal(p.salaryMin, null);
  assert.equal(p.salaryMax, null);
  assert.equal(p.yearsExperience, 0);
  assert.equal(p.currentTitle, '');
  assert.equal(p.opennessKnown, false);
  assert.equal(p.needsSponsorship, undefined);
  assert.ok(r.body.missing.includes('salary') && r.body.missing.includes('openness') && r.body.missing.includes('role'));
});

test('PATCH /profile: explicit "prefer not to say" counts as pay answered; a skipped field comes back when cleared', async () => {
  const { call } = await setup();
  await call('POST', '/api/auth/signup', { email: 'pe4@example.com', name: 'Pe Four', password: 'correct horse', role: 'candidate' });
  const r = await call('PATCH', '/api/humpty/profile', { salaryDeclined: true });
  assert.equal(r.body.profile.salaryDeclined, true);
  assert.ok(!r.body.missing.includes('salary'));
  const r2 = await call('PATCH', '/api/humpty/profile', { salaryMin: 60000 });
  assert.equal(r2.body.profile.salaryDeclined, false, 'stating pay replaces the decline');
  const r3 = await call('PATCH', '/api/humpty/profile', { remoteModes: ['remote', 'hybrid'] });
  assert.deepEqual(r3.body.profile.remoteModes, ['remote', 'hybrid']);
  assert.equal(r3.body.profile.remotePref, 'any');
});

test('chat over HTTP streams a "heard" event with before/after', async () => {
  const { call } = await setup();
  await call('POST', '/api/auth/signup', { email: 'pe5@example.com', name: 'Pe Five', password: 'correct horse', role: 'candidate' });
  const r = await call('POST', '/api/humpty/chat', { text: 'Remote or hybrid, I do not want to relocate' });
  assert.equal(r.status, 200);
  const events = r.text.split('\n').filter((l) => l.startsWith('data:')).map((l) => JSON.parse(l.slice(5)));
  const heard = events.find((e) => e.type === 'heard');
  assert.ok(heard, r.text);
  assert.ok(heard.changes.some((c: any) => c.field === 'dealbreakers' && c.after.includes('no relocation'))); // eslint-disable-line @typescript-eslint/no-explicit-any
  const done = events.find((e) => e.type === 'done');
  assert.ok(Array.isArray(done.heard));
});
