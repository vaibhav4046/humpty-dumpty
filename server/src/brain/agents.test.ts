import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChatEvent, User } from '../../../shared/types.ts';
import { openDb } from '../db.ts';
import * as repo from '../repo.ts';
import { dumptyTurn, ensureGreeting, humptyTurn } from './agents.ts';
import { applyBriefEdits } from './edits.ts';
import { emptyBrief } from './brief.ts';

process.env.HD_LLM = 'off';

async function run(gen: AsyncGenerator<ChatEvent>): Promise<{ text: string; events: ChatEvent[] }> {
  const events: ChatEvent[] = [];
  let text = '';
  for await (const e of gen) { events.push(e); if (e.type === 'delta') text += e.text; }
  return { text, events };
}

const user: User = { id: 'u1', email: 'sam@example.com', name: 'Sam Rivera', role: 'candidate' };

test('Humpty interviews a candidate (offline brain) and builds a complete profile', async () => {
  const db = openDb(':memory:');
  await ensureGreeting(db, user, 'humpty', 'discover');
  const answers = [
    "I'm a senior backend engineer at Acme Pay",
    'about 7 years',
    'Go, PostgreSQL, Kafka and a lot of Kubernetes',
    'I want to own a critical system and mentor people',
    "I'm in London and hybrid is ideal",
    '£110-140k would do it',
    'no on-call rota please',
    "I'm open to the right thing",
  ];
  let last = 0;
  for (const a of answers) {
    const { events, text } = await run(humptyTurn({ db }, user, a));
    assert.ok(text.length > 10, 'agent replied');
    assert.ok(text.includes('?') || a === answers[answers.length - 1], `question in: ${text}`);
    const prof = [...events].reverse().find((e) => e.type === 'profile');
    assert.ok(prof && prof.type === 'profile');
    assert.ok(prof.profile.completeness >= last, 'completeness never drops');
    last = prof.profile.completeness;
  }
  const p = repo.getOrCreateCandidate(db, user).profile;
  assert.equal(p.currentTitle, 'Senior Backend Engineer');
  assert.equal(p.yearsExperience, 7);
  assert.equal(p.seniority, 'senior');
  for (const s of ['Go', 'PostgreSQL', 'Kafka', 'Kubernetes']) assert.ok(p.skills.includes(s), `skill ${s}: ${p.skills}`);
  assert.equal(p.location, 'London');
  assert.equal(p.remotePref, 'hybrid');
  assert.equal(p.salaryMin, 110000);
  assert.equal(p.salaryMax, 140000);
  assert.ok(p.dealbreakers.some((d) => /on-?call/.test(d)));
  assert.equal(p.openness, 'passive');
  assert.ok(p.completeness >= 0.99, `completeness ${p.completeness}`);
});

test('Humpty skips a question the user cannot answer instead of looping forever', async () => {
  const db = openDb(':memory:');
  await ensureGreeting(db, user, 'humpty', 'discover');
  await run(humptyTurn({ db }, user, "I'm a data engineer"));
  const r1 = await run(humptyTurn({ db }, user, 'hmm not sure'));
  const r2 = await run(humptyTurn({ db }, user, 'no idea'));
  assert.notEqual(r1.text, r2.text, 'moves on to a new question');
});

test('Dumpty builds a brief from a pasted job description and records brief versions', async () => {
  const db = openDb(':memory:');
  const boss: User = { id: 'u2', email: 'dana@example.com', name: 'Dana Kim', role: 'company' };
  const role = repo.createRole(db, boss, 'Founding Engineer', 'Crumb AI');
  await ensureGreeting(db, boss, 'dumpty', role.id);
  const jd = `We are hiring a senior founding engineer who has scaled Postgres.
- Must have 5+ years of backend experience in Go or Python
- Has scaled PostgreSQL in production
- Comfortable in a seed-stage startup
Based in London, hybrid. £100-140k plus 0.5% equity.`;
  const { events } = await run(dumptyTurn({ db }, boss, role.id, jd));
  const be = [...events].reverse().find((e) => e.type === 'brief');
  assert.ok(be && be.type === 'brief');
  const b = be.brief;
  assert.ok(b.criteria.length >= 3, `criteria ${b.criteria.length}`);
  assert.equal(b.salaryMin, 100000);
  assert.equal(b.location, 'London');
  assert.equal(b.remote, 'hybrid');
  assert.equal(b.equity, '0.5%');
  assert.equal(b.seniority, 'senior');
  assert.ok(b.skills.includes('PostgreSQL'));
  assert.ok(repo.briefVersions(db, role.id).length >= 2, 'new version stored');
});

test('Dumpty refuses a role the user does not own', async () => {
  const db = openDb(':memory:');
  const boss: User = { id: 'u2', email: 'd@example.com', name: 'Dana', role: 'company' };
  const other: User = { id: 'u3', email: 'e@example.com', name: 'Eve', role: 'company' };
  const role = repo.createRole(db, boss, 'X', 'Y');
  const { events } = await run(dumptyTurn({ db }, other, role.id, 'hi'));
  assert.equal(events[0].type, 'error');
});

test('natural-language brief edits: demote must-have, level up', () => {
  let b = emptyBrief('Eng');
  b = { ...b, seniority: 'senior', criteria: [{ id: 'a', label: 'Strong React experience', weight: 5, must: true }, { id: 'b', label: 'Has scaled PostgreSQL', weight: 5, must: true }] };
  const d = applyBriefEdits(b, "React experience isn't a must-have anymore");
  assert.equal(d.criteria[0].must, false);
  assert.equal(d.criteria[1].must, true);
  assert.equal(applyBriefEdits(b, 'we decided to make it staff').seniority, 'staff');
  assert.equal(applyBriefEdits(b, 'make it more senior').seniority, 'staff');
});

test('mergeBrief collapses near-duplicate criteria and strips the title clause from "we need ..."', async () => {
  const { extractBriefPatch, mergeBrief, emptyBrief } = await import('./brief.ts');
  const cur = emptyBrief('Founding Engineer');
  const p = extractBriefPatch('We need a founding backend engineer, senior, who has scaled PostgreSQL in production.', 'role', cur);
  const once = mergeBrief(cur, p);
  const twice = mergeBrief(once, { criteria: [{ id: 'x', label: 'scaled PostgreSQL in production', weight: 5, must: true }] });
  assert.equal(twice.criteria.length, 1, JSON.stringify(twice.criteria));
  assert.ok(twice.criteria[0].label.length < 50);
});

test('dedupePhrases collapses restated goals and dealbreakers', async () => {
  const { dedupePhrases } = await import('./profile.ts');
  assert.deepEqual(dedupePhrases(['no on-call heavy roles', 'crypto', 'on-call heavy roles']), ['no on-call heavy roles', 'crypto']);
  assert.deepEqual(dedupePhrases(['own a critical system and work on distributed systems', 'Own a critical system', 'Work on distributed systems']).length, 1);
  assert.equal(dedupePhrases(['remote only', 'visa sponsorship']).length, 2);
});
