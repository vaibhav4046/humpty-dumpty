// Extraction-layer regressions from the first-time-user audit (docs/research/humpty-user-audit.md: P1, P12, P13, P18, B1-B6, B9).
// Every repro text below is the audit's exact wording.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { CandidateProfile, ChatEvent, HeardChange, User } from '../../../shared/types.ts';
import { openDb } from '../db.ts';
import type { Db } from '../db.ts';
import * as repo from '../repo.ts';
import { extractSalary } from '../skills.ts';
import { ensureGreeting, humptyTurn } from './agents.ts';
import { completeness, emptyProfile, nextField } from './profile.ts';

process.env.HD_LLM = 'off';

let n = 0;
const mkUser = (): User => ({ id: `ut${++n}`, email: `ut${n}@example.com`, name: 'Marisol Quennell', role: 'candidate' });

async function say(db: Db, user: User, text: string): Promise<{ text: string; heard: HeardChange[]; events: ChatEvent[] }> {
  const events: ChatEvent[] = [];
  let out = '';
  for await (const e of humptyTurn({ db }, user, text)) { events.push(e); if (e.type === 'delta') out += e.text; }
  const heard = events.flatMap((e) => (e.type === 'heard' ? e.changes : []));
  return { text: out, heard, events };
}

async function fresh(seed?: Partial<CandidateProfile>): Promise<{ db: Db; user: User }> {
  const db = openDb(':memory:');
  const user = mkUser();
  await ensureGreeting(db, user, 'humpty', 'discover');
  if (seed) {
    const cur = repo.getOrCreateCandidate(db, user).profile;
    repo.saveProfile(db, user.id, { ...cur, ...seed });
  }
  return { db, user };
}

const profileOf = (db: Db, user: User): CandidateProfile => repo.getOrCreateCandidate(db, user).profile;

const FULL: Partial<CandidateProfile> = {
  currentTitle: 'Senior Frontend Engineer', currentCompany: 'Acme', yearsExperience: 9, seniority: 'senior',
  skills: ['TypeScript', 'React', 'CSS'], goals: ['lead a team'], location: 'Leeds', remotePref: 'hybrid',
  salaryMin: 75000, salaryMax: null, dealbreakers: ['no on-call'], openness: 'passive', opennessKnown: true,
};

// ---- 1. negation and goals ----

for (const phrase of ['I do not want to relocate', 'no relocating', 'never relocating', "I don't want to relocate", "I won't relocate"]) {
  test(`negation: "${phrase}" is a dealbreaker, never a goal`, async () => {
    const { db, user } = await fresh();
    await say(db, user, phrase);
    const p = profileOf(db, user);
    assert.ok(!p.goals.some((g) => /relocat/i.test(g)), `goals: ${p.goals}`);
    assert.ok(p.dealbreakers.includes('no relocation'), `dealbreakers: ${p.dealbreakers}`);
    assert.ok(!/wants? to relocate/i.test(p.summary), p.summary);
  });
}

test('audit P1 repro: "Remote or hybrid, I do not want to relocate" keeps BOTH work modes and inverts nothing', async () => {
  const { db, user } = await fresh();
  const r = await say(db, user, 'Remote or hybrid, I do not want to relocate');
  const p = profileOf(db, user);
  assert.deepEqual(p.remoteModes, ['remote', 'hybrid']);
  assert.equal(p.remotePref, 'any');
  assert.deepEqual(p.dealbreakers, ['no relocation']);
  assert.deepEqual(p.goals, []);
  assert.ok(r.heard.some((h) => h.field === 'remoteModes'), 'heard lists the work modes');
  assert.ok(r.heard.some((h) => h.field === 'dealbreakers'));
});

test('a single work mode is still a plain remotePref', async () => {
  const { db, user } = await fresh();
  await say(db, user, "I'm in London and hybrid is ideal");
  const p = profileOf(db, user);
  assert.equal(p.remotePref, 'hybrid');
  assert.equal(p.remoteModes, undefined);
});

test('negated work mode: "I do not want fully remote" excludes remote instead of choosing it', async () => {
  const { db, user } = await fresh();
  await say(db, user, 'I do not want fully remote, I like people around me');
  const p = profileOf(db, user);
  assert.ok(p.remoteModes && !p.remoteModes.includes('remote'), String(p.remoteModes));
  assert.ok(!p.dealbreakers.some((d) => /remote/.test(d)), String(p.dealbreakers));
});

test('"I am not actively looking but open to the right thing" is passive, not active', async () => {
  const { db, user } = await fresh();
  await say(db, user, "I'm not actively looking but open to the right thing");
  assert.equal(profileOf(db, user).openness, 'passive');
});

// ---- 2. several dealbreakers in one message ----

test('audit P13 repro: "No crypto or gambling companies, no on-call rotas" stores all three', async () => {
  const { db, user } = await fresh();
  await say(db, user, 'No crypto or gambling companies, no on-call rotas');
  assert.deepEqual([...profileOf(db, user).dealbreakers].sort(), ['no crypto', 'no gambling', 'no on-call']);
});

test('audit P13 repro 2: "I do not want on-call and I will not work in gambling" stores both', async () => {
  const { db, user } = await fresh();
  await say(db, user, 'I do not want on-call and I will not work in gambling');
  assert.deepEqual([...profileOf(db, user).dealbreakers].sort(), ['no gambling', 'no on-call']);
});

test('ordinary words with "no" are not dealbreakers', async () => {
  const { db, user } = await fresh();
  await say(db, user, 'no idea, honestly, no problem either way, not sure');
  assert.deepEqual(profileOf(db, user).dealbreakers, []);
});

// ---- 3. pay ----

test('pay parsing: accepts the common phrasings with currency and never invents a maximum', () => {
  const cases: Array<[string, number | null, number | null, string]> = [
    ['75000 pounds', 75000, null, 'GBP'],
    ['Around 75000 pounds', 75000, null, 'GBP'],
    ['75k', 75000, null, 'GBP'],
    ['£75,000', 75000, null, 'GBP'],
    ['£80,000', 80000, null, 'GBP'],
    ['GBP 70k', 70000, null, 'GBP'],
    ['at least 70k', 70000, null, 'GBP'],
    ['I would want at least 70k GBP', 70000, null, 'GBP'],
    ['70-85k', 70000, 85000, 'GBP'],
    ['£70k to £85k', 70000, 85000, 'GBP'],
    ['$90k', 90000, null, 'USD'],
    ['90 thousand', 90000, null, 'GBP'],
    ['110000 USD', 110000, null, 'USD'],
    ['€65,000', 65000, null, 'EUR'],
    ['up to 90k', null, 90000, 'GBP'],
  ];
  for (const [text, min, max, currency] of cases) assert.deepEqual(extractSalary(text), { min, max, currency }, text);
});

test('pay parsing: years, counts and dates are not pay', () => {
  for (const t of ['I have 10 years of experience', 'we served 120000 users', 'from 2016 to 2021', 'a team of 12', '5-10 years']) assert.equal(extractSalary(t), null, t);
});

test('audit P12 repro: "I would want at least 70k GBP" stores min only, no invented max, and no goal', async () => {
  const { db, user } = await fresh();
  await say(db, user, 'I would want at least 70k GBP');
  const p = profileOf(db, user);
  assert.equal(p.salaryMin, 70000);
  assert.equal(p.salaryMax, null);
  assert.equal(p.currency, 'GBP');
  assert.deepEqual(p.goals, []);
});

test('audit P12 repro: "Around 75000 pounds" is understood and acknowledged', async () => {
  const { db, user } = await fresh();
  const r = await say(db, user, 'Around 75000 pounds');
  assert.equal(profileOf(db, user).salaryMin, 75000);
  assert.ok(r.heard.some((h) => h.field === 'salary' && /75,000/.test(String(h.after))), JSON.stringify(r.heard));
});

test('stated ranges are stored as stated', async () => {
  const { db, user } = await fresh();
  await say(db, user, 'My salary expectation is 70-85k');
  const p = profileOf(db, user);
  assert.equal(p.salaryMin, 70000);
  assert.equal(p.salaryMax, 85000);
});

test('audit B6: a profile without pay is NOT complete; stating or declining pay completes it', () => {
  const base: CandidateProfile = { ...emptyProfile(), ...FULL, salaryMin: null, salaryMax: null } as CandidateProfile;
  assert.ok(completeness(base) < 1, `completeness ${completeness(base)}`);
  assert.equal(nextField(base), 'salary');
  assert.equal(completeness({ ...base, salaryMin: 70000 }), 1);
  assert.equal(completeness({ ...base, salaryDeclined: true }), 1);
  assert.ok(completeness({ ...base, salaryMin: 70000, opennessKnown: false }) < 1, 'openness must be known');
});

test('"prefer not to say" is an explicit answer to the pay question', async () => {
  const { db, user } = await fresh({ ...FULL, salaryMin: null });
  await db.kvSet(`humpty_last:${user.id}:discover`, 'salary');
  await say(db, user, 'I would rather not say');
  const p = profileOf(db, user);
  assert.equal(p.salaryDeclined, true);
  assert.equal(p.completeness, 1);
});

test('an unparseable pay answer is asked again with a hint, never silently skipped to 100%', async () => {
  const { db, user } = await fresh({ ...FULL, salaryMin: null });
  await db.kvSet(`humpty_last:${user.id}:discover`, 'salary');
  const r = await say(db, user, 'a fair amount I suppose');
  const p = profileOf(db, user);
  assert.ok(p.completeness < 1);
  assert.match(r.text, /did not catch|didn't catch/i);
  assert.match(r.text, /prefer not to say/i);
});

// ---- 4. corrections in chat ----

test('audit B2: "remove relocate from my goals" removes it and says exactly what changed', async () => {
  const { db, user } = await fresh({ ...FULL, goals: ['relocate', 'lead a team'] });
  const r = await say(db, user, 'remove relocate from my goals');
  assert.deepEqual(profileOf(db, user).goals, ['lead a team']);
  assert.ok(r.text.includes("Removed 'relocate' from your goals."), r.text);
  const h = r.heard.find((x) => x.field === 'goals');
  assert.deepEqual(h?.before, ['relocate', 'lead a team']);
  assert.deepEqual(h?.after, ['lead a team']);
});

test('audit B2: "That is wrong, I do not want to relocate. Please remove relocate from my goals." fixes goals and records the dealbreaker', async () => {
  const { db, user } = await fresh({ ...FULL, goals: ['relocate'] });
  const r = await say(db, user, 'That is wrong, I do NOT want to relocate. Please remove relocate from my goals.');
  const p = profileOf(db, user);
  assert.ok(!p.goals.some((g) => /relocat/.test(g)), String(p.goals));
  assert.ok(p.dealbreakers.includes('no relocation'));
  assert.ok(r.text.includes("Removed 'relocate' from your goals."), r.text);
});

test('audit B2: "Never relocating." with a wrong stored goal drops the goal and adds the dealbreaker', async () => {
  const { db, user } = await fresh({ ...FULL, goals: ['relocate'] });
  await say(db, user, 'Never relocating.');
  const p = profileOf(db, user);
  assert.ok(!p.goals.some((g) => /relocat/.test(g)));
  assert.deepEqual(p.dealbreakers.filter((d) => /relocat/.test(d)), ['no relocation']);
});

test('"forget on-call" removes a dealbreaker; forgetting something not saved says nothing changed', async () => {
  const { db, user } = await fresh({ ...FULL, dealbreakers: ['no on-call', 'no crypto'] });
  const r1 = await say(db, user, 'forget on-call');
  assert.deepEqual(profileOf(db, user).dealbreakers, ['no crypto']);
  assert.ok(r1.text.includes("Removed 'no on-call' from your dealbreakers."), r1.text);
  const r2 = await say(db, user, 'forget kubernetes');
  assert.match(r2.text, /nothing (?:has )?changed/i);
});

test('"actually I am looking for a staff role instead" replaces the goals', async () => {
  const { db, user } = await fresh({ ...FULL, goals: ['relocate', 'lead a team'] });
  const r = await say(db, user, "actually I'm looking for a staff engineering role instead");
  const p = profileOf(db, user);
  assert.equal(p.goals.length, 1, String(p.goals));
  assert.match(p.goals[0], /staff engineering role/);
  assert.match(r.text, /Changed your goals/);
});

test('"clear my pay" and "remove my location" clear those fields', async () => {
  const { db, user } = await fresh({ ...FULL });
  const r1 = await say(db, user, 'clear my pay');
  assert.equal(profileOf(db, user).salaryMin, null);
  assert.match(r1.text, /Cleared your pay/);
  await say(db, user, 'remove my location');
  assert.equal(profileOf(db, user).location, '');
});

// ---- 8. offline conversation quality ----

test('audit B9/P18: after completion "That is the full picture" is said once, and unrelated messages get an honest "did not catch"', async () => {
  const { db, user } = await fresh({ ...FULL, salaryMin: null });
  await db.kvSet(`humpty_last:${user.id}:discover`, 'salary');
  const done = await say(db, user, '£75k please');
  assert.match(done.text, /full picture/i, 'the transition turn says it once');
  const a = await say(db, user, 'what is the weather like in paris');
  const b = await say(db, user, 'tell me a joke');
  const c = await say(db, user, 'lol ok');
  for (const r of [a, b, c]) assert.doesNotMatch(r.text, /full picture/i, r.text);
  assert.match(a.text, /did not catch|didn't catch/i);
  assert.match(a.text, /Explore/);
  assert.match(a.text, /pay|goals|skills|location/i, 'offers an edit');
  assert.notEqual(a.text, b.text, 'does not repeat itself');
  assert.equal(profileOf(db, user).completeness, 1, 'junk does not damage the profile');
});

test('after completion a real change is acknowledged precisely', async () => {
  const { db, user } = await fresh({ ...FULL });
  const r = await say(db, user, 'I am based in Manchester now');
  assert.equal(profileOf(db, user).location, 'Manchester');
  assert.match(r.text, /Manchester/);
  assert.doesNotMatch(r.text, /full picture/i);
});

test('out-of-order answers fill whichever field they answer and the unanswered question is asked again', async () => {
  const { db, user } = await fresh();
  await say(db, user, "I'm a data engineer");
  await db.kvSet(`humpty_last:${user.id}:discover`, 'years');
  const r = await say(db, user, 'I would like about £80k');
  const p = profileOf(db, user);
  assert.equal(p.salaryMin, 80000, 'pay filled although years was asked');
  assert.match(r.text, /how many years|how long|years/i, `asks the unanswered question again: ${r.text}`);
  assert.equal(p.yearsExperience, 0);
  const r2 = await say(db, user, '6 years');
  assert.equal(profileOf(db, user).yearsExperience, 6);
  assert.ok(r2.text.length > 10);
});

test('a heard event is sent before done and mirrored on done', async () => {
  const { db, user } = await fresh();
  const r = await say(db, user, "I'm a senior backend engineer at Acme Pay");
  const types = r.events.map((e) => e.type);
  assert.ok(types.indexOf('heard') > -1 && types.indexOf('heard') < types.indexOf('done'), types.join());
  const done = r.events.find((e) => e.type === 'done');
  assert.ok(done && done.type === 'done' && Array.isArray(done.heard) && done.heard.length > 0);
  const title = r.heard.find((h) => h.field === 'currentTitle');
  assert.equal(title?.before, null);
  assert.equal(title?.after, 'Senior Backend Engineer');
});
