// Dumpty brief parsing regressions (audit P14, B13): must vs nice, atomic criteria, multiple locations, level, acknowledging form answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChatEvent, User } from '../../../shared/types.ts';
import { openDb } from '../db.ts';
import * as repo from '../repo.ts';
import { acknowledgeBriefChange, dumptyTurn, ensureGreeting } from './agents.ts';
import { briefFilled, draftPitch, emptyBrief, extractBriefPatch, mergeBrief, nextBriefField } from './brief.ts';

process.env.HD_LLM = 'off';

const JD1 = 'We are looking for someone senior with TypeScript and React, strong accessibility instincts, who has led or mentored engineers. Nice to have GraphQL and Playwright. Based in Leeds or Manchester.';
const JD2 = 'Must have Kubernetes and Terraform. Nice to have Go and Python. London or Leeds';

test('audit P14 role 1: must-haves and nice-to-haves are separated and every criterion is atomic', () => {
  const p = extractBriefPatch(JD1, 'role', emptyBrief('Senior Frontend Engineer'));
  const crit = p.criteria ?? [];
  const must = crit.filter((c) => c.must).map((c) => c.label);
  const nice = crit.filter((c) => !c.must).map((c) => c.label);
  for (const re of [/TypeScript/, /React/, /accessibility/i, /led or mentored/i]) assert.ok(must.some((l) => re.test(l)), `${re} in must: ${must}`);
  for (const re of [/GraphQL/, /Playwright/]) assert.ok(nice.some((l) => re.test(l)), `${re} in nice: ${nice}`);
  for (const c of crit) {
    assert.ok(c.label.length <= 70, `not atomic: "${c.label}"`);
    assert.doesNotMatch(c.label, /nice to have|based in|Leeds|Manchester|someone senior/i, c.label);
  }
  assert.ok(nice.every((l) => !/TypeScript|React/.test(l)));
  assert.equal(crit.find((c) => /GraphQL/.test(c.label))?.weight, 2);
  assert.equal(crit.find((c) => /TypeScript/.test(c.label))?.weight, 5);
});

test('audit P14 role 2: "Must have Kubernetes and Terraform. Nice to have Go and Python."', () => {
  const p = extractBriefPatch(JD2, 'role', emptyBrief('Platform Engineer'));
  const crit = p.criteria ?? [];
  assert.deepEqual(crit.filter((c) => c.must).map((c) => c.label.replace(/^Experience with /, '')).sort(), ['Kubernetes', 'Terraform']);
  assert.deepEqual(crit.filter((c) => !c.must).map((c) => c.label.replace(/^Experience with /, '')).sort(), ['Go', 'Python']);
});

test('audit B13: "Leeds or Manchester" and "London or Leeds" keep both cities', () => {
  const a = extractBriefPatch(JD1, 'role', emptyBrief('Senior Frontend Engineer'));
  assert.deepEqual(a.locations, ['Leeds', 'Manchester']);
  assert.equal(a.location, 'Leeds or Manchester');
  const b = extractBriefPatch(JD2, 'role', emptyBrief('Platform Engineer'));
  assert.deepEqual(b.locations, ['London', 'Leeds']);
  assert.ok(b.location?.toLowerCase().includes('leeds'), 'a Leeds candidate matches (location string contains the city)');
  const merged = mergeBrief(emptyBrief('X'), a);
  assert.deepEqual(merged.locations, ['Leeds', 'Manchester']);
});

test('a bulleted JD with headings keeps the section meaning', () => {
  const jd = `About the role
We build payments.

Must have
- Go
- PostgreSQL in production

Nice to have
- Kafka
- Terraform`;
  const crit = extractBriefPatch(jd, 'role', emptyBrief('Backend Engineer')).criteria ?? [];
  const find = (re: RegExp) => crit.find((c) => re.test(c.label));
  assert.equal(find(/^(?:Experience with )?Go$/)?.must, true, JSON.stringify(crit));
  assert.equal(find(/PostgreSQL/)?.must, true);
  assert.equal(find(/Kafka/)?.must, false);
  assert.equal(find(/Terraform/)?.must, false);
});

test('audit P14: a title that already says Senior/Staff/Junior is never asked about level again', () => {
  for (const title of ['Senior Frontend Engineer', 'Staff Data Engineer', 'Principal Designer', 'Junior Analyst', 'Mid-level Developer', 'Head of Product']) {
    const b = emptyBrief(title);
    assert.equal(briefFilled(b, 'level'), true, title);
  }
  assert.equal(briefFilled(emptyBrief('Frontend Engineer'), 'level'), false);
  const m = mergeBrief(emptyBrief('Junior Frontend Engineer'), {});
  assert.equal(m.seniority, 'junior');
  assert.equal(m.levelKnown, true);
  assert.notEqual(nextBriefField(mergeBrief(emptyBrief('Senior Frontend Engineer'), {})), 'level');
});

const boss: User = { id: 'bp1', email: 'odalys@example.com', name: 'Odalys Brennock', role: 'company' };

async function run(gen: AsyncGenerator<ChatEvent>): Promise<string> {
  let t = '';
  for await (const e of gen) if (e.type === 'delta') t += e.text;
  return t;
}

test('the chat reply for a pasted JD says how many must-haves and nice-to-haves it understood', async () => {
  const db = openDb(':memory:');
  const role = repo.createRole(db, boss, 'Senior Frontend Engineer', 'Thistlefold Labs');
  await ensureGreeting(db, boss, 'dumpty', role.id);
  const text = await run(dumptyTurn({ db }, boss, role.id, JD1));
  assert.match(text, /\d+ must-haves?/i, text);
  assert.match(text, /\d+ nice-to-haves?/i, text);
  assert.doesNotMatch(text, /1 criteria down/);
  assert.doesNotMatch(text, /how senior|what level/i, 'level is known from the title');
});

test('audit P14: after the side forms complete the brief, the chat shows an updated message, not the stale one', async () => {
  const db = openDb(':memory:');
  const role = repo.createRole(db, boss, 'Senior Frontend Engineer', 'Thistlefold Labs');
  await ensureGreeting(db, boss, 'dumpty', role.id);
  await run(dumptyTurn({ db }, boss, role.id, JD1));
  const before = repo.recentMessages(db, boss.id, 'dumpty', role.id, 50);
  assert.equal(acknowledgeBriefChange(db, boss, role.id), null, 'nothing changed since the last chat turn');
  assert.equal(repo.recentMessages(db, boss.id, 'dumpty', role.id, 50).length, before.length);

  const cur = repo.getRole(db, role.id)!.brief;
  const done = mergeBrief({ ...cur, roleSummary: 'Own the checkout front end end to end.', salaryMin: 70000, salaryMax: 85000, signals: ['has built a design system'], pitch: 'Own the front end of a checkout used by two million shoppers, with real autonomy.', pitchDrafted: false, remote: 'hybrid', team: 'Checkout', reportsTo: 'the CTO', whyOpen: 'new product', interviewSteps: ['call', 'pairing'], niceToHaves: ['none'] }, {});
  assert.equal(done.completeness, 1, `completeness ${done.completeness}`);
  repo.saveBrief(db, role.id, done);

  const ack = acknowledgeBriefChange(db, boss, role.id);
  assert.ok(ack, 'an acknowledgement is produced');
  assert.match(ack.text, /100%|complete|ready/i, ack.text);
  assert.doesNotMatch(ack.text, /criteria down/);
  assert.equal(acknowledgeBriefChange(db, boss, role.id), null, 'not repeated');
  const hist = await ensureGreeting(db, boss, 'dumpty', role.id);
  assert.equal(hist[hist.length - 1].id, ack.id, 'the history shows the new message last');
});

test('history alone also catches up when a form changed the brief', async () => {
  const db = openDb(':memory:');
  const role = repo.createRole(db, boss, 'Senior Frontend Engineer', 'Thistlefold Labs');
  await ensureGreeting(db, boss, 'dumpty', role.id);
  await run(dumptyTurn({ db }, boss, role.id, JD1));
  const cur = repo.getRole(db, role.id)!.brief;
  repo.saveBrief(db, role.id, mergeBrief({ ...cur, salaryMin: 60000, salaryMax: 70000 }, {}));
  const hist = await ensureGreeting(db, boss, 'dumpty', role.id);
  assert.match(hist[hist.length - 1].text, /saved|thanks|noted|%/i, hist[hist.length - 1].text);
});

test('"Leeds or remote UK" is hybrid (either), and the pitch says "Leeds or remote", not "Fully remote"', () => {
  const p = extractBriefPatch('Based in Leeds or remote UK.', 'where', emptyBrief('Senior Backend Engineer'));
  assert.equal(p.remote, 'hybrid');
  assert.equal(p.remoteOk, true);
  const b = mergeBrief({ ...emptyBrief('Backend Engineer'), roleSummary: 'Build the payments core for our platform.', criteria: [{ id: 'a', label: 'Go', weight: 5, must: true }, { id: 'b', label: 'SQL', weight: 3, must: false }] }, p);
  assert.match(draftPitch(b, 'Acme'), /Leeds or remote/);
  assert.doesNotMatch(draftPitch(b, 'Acme'), /Fully remote|\(hybrid\)/);
  // plain remote and plain hybrid are unchanged
  assert.equal(extractBriefPatch('Fully remote role.', 'where', emptyBrief('X')).remote, 'remote');
  assert.equal(extractBriefPatch('Leeds, hybrid.', 'where', emptyBrief('X')).remoteOk, undefined);
  assert.equal(extractBriefPatch('Remote or hybrid, Leeds.', 'where', emptyBrief('X')).remote, 'any');
});
