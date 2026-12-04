import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from './db.ts';
import type { Db } from './db.ts';
import {
  MAX_SKILL_POINTS, MAX_TOTAL_POINTS, MIN_SIGNALS, SIGNAL_CAP, exportSignals, learnedAdjust, learnedPoints, learningReport, logSignal, shouldExplore,
  trimSignals, wipeSignals,
} from './learn.ts';
import type { SignalKind } from './learn.ts';
import { patchUserSettings } from './settings.ts';

const addJob = (db: Db, id: string, skills: string[]): void =>
  db.run('INSERT INTO jobs (id, source, data, created_at) VALUES (?, ?, ?, ?)', id, 'seed', JSON.stringify({ id, skills }), '2026-12-01T00:00:00Z');

/** 10 TypeScript jobs and 10 Java jobs; the person saves the first kind and passes the second, interleaved so a time split sees both. */
function preferenceFixture(): Db {
  const db = openDb(':memory:');
  for (let i = 0; i < 10; i++) { addJob(db, `ts${i}`, ['TypeScript', 'React', `X${i % 3}`]); addJob(db, `jv${i}`, ['Java', 'Kafka', `X${i % 3}`]); }
  for (let i = 0; i < 10; i++) {
    logSignal(db, { userId: 'u1', kind: 'save', subjectId: `ts${i}` });
    logSignal(db, { userId: 'u1', kind: 'pass', subjectId: `jv${i}` });
  }
  return db;
}

test('logSignal stores a row with position, features and a capped note', () => {
  const db = openDb(':memory:');
  logSignal(db, { userId: 'u1', kind: 'save', subjectId: 'j1', position: 3, features: { skills: 0.8 }, note: 'x'.repeat(900) });
  const rows = exportSignals(db, 'u1');
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].kind, rows[0].subjectId, rows[0].position, rows[0].features.skills], ['save', 'j1', 3, 0.8]);
  assert.equal(rows[0].note.length, 500);
});

test('logSignal never throws, even when the database is closed', () => {
  const db = openDb(':memory:');
  db.close();
  assert.doesNotThrow(() => logSignal(db, { userId: 'u1', kind: 'save', subjectId: 'j1' }));
  assert.deepEqual(learnedAdjust(db, 'u1'), { skillBias: {}, weight: 0 });
});

test('trimSignals keeps the newest rows only, per person', () => {
  const db = openDb(':memory:');
  for (let i = 0; i < 12; i++) logSignal(db, { userId: 'u1', kind: 'save', subjectId: `j${i}` });
  logSignal(db, { userId: 'u2', kind: 'save', subjectId: 'other' });
  assert.equal(trimSignals(db, 'u1', 5), 7);
  assert.deepEqual(exportSignals(db, 'u1').map((r) => r.subjectId), ['j7', 'j8', 'j9', 'j10', 'j11']);
  assert.equal(exportSignals(db, 'u2').length, 1, 'another person is untouched');
  assert.equal(SIGNAL_CAP, 5000);
});

test('logSignal enforces the cap by itself', () => {
  const db = openDb(':memory:');
  db.tx(() => { for (let i = 0; i < SIGNAL_CAP; i++) db.run("INSERT INTO signals (id, user_id, kind, subject_id, created_at) VALUES (?, 'u1', 'save', ?, '2026-01-01')", `s${i}`, `j${i}`); });
  logSignal(db, { userId: 'u1', kind: 'pass', subjectId: 'newest' });
  const rows = exportSignals(db, 'u1');
  assert.equal(rows.length, SIGNAL_CAP);
  assert.equal(rows[rows.length - 1].subjectId, 'newest');
  assert.equal(rows[0].subjectId, 'j1', 'the oldest row was dropped');
});

test('learning is exactly zero below the signal threshold', () => {
  const db = openDb(':memory:');
  for (let i = 0; i < 7; i++) { addJob(db, `a${i}`, ['TypeScript']); addJob(db, `b${i}`, ['Java']); logSignal(db, { userId: 'u1', kind: 'save', subjectId: `a${i}` }); logSignal(db, { userId: 'u1', kind: 'pass', subjectId: `b${i}` }); }
  assert.equal(exportSignals(db, 'u1').length, 14);
  assert.deepEqual(learnedAdjust(db, 'u1'), { skillBias: {}, weight: 0 });
  assert.match(learningReport(db, 'u1').reason, /at least 15/);
});

test('a consistent preference is learned: positive for saved skills, negative for passed ones, inside every clamp', () => {
  const db = preferenceFixture();
  const adj = learnedAdjust(db, 'u1');
  const expected = 20 / (20 + MIN_SIGNALS);
  assert.ok(Math.abs(adj.weight - expected) < 1e-9, `weight ${adj.weight} should be ${expected}`);
  assert.ok(adj.skillBias.TypeScript > 0.3, `TypeScript ${adj.skillBias.TypeScript}`);
  assert.ok(adj.skillBias.Java < -0.3, `Java ${adj.skillBias.Java}`);
  for (const v of Object.values(adj.skillBias)) assert.ok(Math.abs(v) <= MAX_SKILL_POINTS);
  const everything = Object.keys(adj.skillBias);
  assert.ok(Math.abs(learnedPoints(adj, everything)) <= MAX_TOTAL_POINTS);
  assert.ok(learnedPoints(adj, ['TypeScript', 'React']) > 0 && learnedPoints(adj, ['Java', 'Kafka']) < 0);
  const rep = learningReport(db, 'u1');
  assert.equal(rep.active, true);
  assert.equal(rep.topPositive[0].skill === 'TypeScript' || rep.topPositive[0].skill === 'React', true);
  assert.ok(rep.topNegative.some((t) => t.skill === 'Java'));
});

test('learnedPoints caps the total at +/-6 however many skills match', () => {
  const adj = { skillBias: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`s${i}`, 2])), weight: 1 };
  assert.equal(learnedPoints(adj, Object.keys(adj.skillBias)), MAX_TOTAL_POINTS);
  assert.equal(learnedPoints({ skillBias: { a: -2, b: -2, c: -2, d: -2 }, weight: 1 }, ['a', 'b', 'c', 'd']), -MAX_TOTAL_POINTS);
  assert.equal(learnedPoints({ skillBias: { a: 2 }, weight: 0 }, ['a']), 0, 'weight 0 means ignore');
});

test('the gate rejects a model that cannot beat "no skill information" on newer signals', () => {
  const db = openDb(':memory:');
  for (let i = 0; i < 20; i++) {
    addJob(db, `n${i}`, ['A', 'B']); // identical skills for every job: skills carry no information
    logSignal(db, { userId: 'u1', kind: (i % 2 ? 'pass' : 'save') as SignalKind, subjectId: `n${i}` });
  }
  assert.deepEqual(learnedAdjust(db, 'u1'), { skillBias: {}, weight: 0 });
  assert.match(learningReport(db, 'u1').reason, /chance/);
});

test('only yes answers (or only no answers) never produce biases', () => {
  const db = openDb(':memory:');
  for (let i = 0; i < 25; i++) { addJob(db, `p${i}`, ['A', `B${i % 4}`]); logSignal(db, { userId: 'u1', kind: 'save', subjectId: `p${i}` }); }
  assert.equal(learnedAdjust(db, 'u1').weight, 0);
  assert.match(learningReport(db, 'u1').reason, /mix of yes and no/);
});

test('signals about unknown jobs and mock feedback are stored but do not count towards learning', () => {
  const db = openDb(':memory:');
  for (let i = 0; i < 30; i++) logSignal(db, { userId: 'u1', kind: i % 2 ? 'mock_helpful' : 'save', subjectId: `gone${i}` });
  const rep = learningReport(db, 'u1');
  assert.equal(rep.signalCount, 30);
  assert.equal(rep.usableSignals, 0);
  assert.equal(rep.active, false);
});

test('learning off: nothing is recorded and nothing is applied; wiping removes the data and clears the cache', () => {
  const db = preferenceFixture();
  assert.equal(learningReport(db, 'u1').active, true);
  patchUserSettings(db, 'u1', { feed: { learnedRanking: false } }, { emailAvailable: false });
  assert.equal(learnedAdjust(db, 'u1').weight, 0, 'the toggle is honoured even from the cache');
  // cache is per person per db: force a fresh read with a later clock
  assert.equal(learnedAdjust(db, 'u1', Date.now() + 10 * 60_000).weight, 0);
  const before = exportSignals(db, 'u1').length;
  logSignal(db, { userId: 'u1', kind: 'save', subjectId: 'ts1' });
  assert.equal(exportSignals(db, 'u1').length, before, 'not recorded while learning is off');
  assert.equal(wipeSignals(db, 'u1'), before);
  assert.equal(exportSignals(db, 'u1').length, 0);
});

test('learned biases are private to the person: another user with no signals gets zero', () => {
  const db = preferenceFixture();
  assert.equal(learnedAdjust(db, 'u1').weight > 0, true);
  assert.deepEqual(learnedAdjust(db, 'u2'), { skillBias: {}, weight: 0 });
});

test('results are cached for a few minutes and refreshed after a new signal', () => {
  const db = preferenceFixture();
  const t0 = Date.now();
  const a = learningReport(db, 'u1', t0);
  assert.equal(learningReport(db, 'u1', t0 + 60_000), a, 'same object within the window');
  logSignal(db, { userId: 'u1', kind: 'save', subjectId: 'ts1' });
  assert.notEqual(learningReport(db, 'u1', t0 + 61_000), a, 'a new signal clears the cache');
});

test('shouldExplore picks about one in ten, deterministically', () => {
  let n = 0;
  for (let i = 0; i < 2000; i++) if (shouldExplore('u1', i, 'feed-1')) n++;
  assert.ok(n > 140 && n < 260, `${n} of 2000`);
  assert.equal(shouldExplore('u1', 17, 's'), shouldExplore('u1', 17, 's'));
  const other = Array.from({ length: 200 }, (_, i) => shouldExplore('u1', i, 'other-seed')).join();
  const first = Array.from({ length: 200 }, (_, i) => shouldExplore('u1', i, 'feed-1')).join();
  assert.notEqual(other, first, 'a different seed gives a different pattern');
});
