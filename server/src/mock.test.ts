// Mock interview feedback honesty (audit B11, B12): score content signals, show the breakdown, never score by length alone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { heuristicFeedback } from './mock.ts';

const Q = 'Tell me about a time you shipped something under real pressure. What was your role and what happened?';
const PG = 'Walk me through how you would debug a slow Postgres query in production.';

const STRONG = `Last year our checkout API started timing out during a sale and I was the engineer on call. First I profiled the Postgres queries and found a missing index on orders, so I added it and rewrote the N+1 query in our Node service. I also set up a Grafana alert and wrote the runbook. Because the fix was risky I rolled it out to 10% of traffic first and measured p95 latency. As a result p95 latency fell from 2.4s to 310ms, checkouts rose 6%, and I learned to load test before every sale.`;

const TEAM_ONLY = `It was a big project for the whole company and the team was under a lot of pressure to deliver on time. We had meetings every day and the team worked very hard together. The team found some problems and the team fixed them over a few weeks. Everyone on the team was happy with how it went and the management said it was good for the business overall in the end.`;

test('"idk" and one-word answers score very low and say why', () => {
  for (const a of ['idk', 'I do not know', 'Kubernetes', 'no idea', 'pass']) {
    const f = heuristicFeedback(Q, a);
    assert.ok(f.score <= 10, `${a}: ${f.score}`);
    assert.match(f.tip + f.improvements.join(' '), /not an answer|too short|one word|nothing to score/i, `${a}: ${f.tip}`);
  }
});

test('a long, quantified, first-person answer scores high', () => {
  const f = heuristicFeedback(Q, STRONG);
  assert.ok(f.score >= 80, `score ${f.score}`);
  assert.ok(f.strengths.length >= 2);
});

test('length alone does not buy a score: long vague team-only text scores low, short specific text beats it', () => {
  const vague = heuristicFeedback(Q, TEAM_ONLY);
  assert.ok(vague.score <= 40, `vague ${vague.score}`);
  const short = heuristicFeedback(PG, 'I cut p95 latency from 2.4s to 310ms by running EXPLAIN ANALYZE, adding a Postgres index and rewriting the N+1 query.');
  assert.ok(short.score > vague.score, `short ${short.score} vs vague ${vague.score}`);
  const padded = heuristicFeedback(Q, 'very good '.repeat(70));
  assert.ok(padded.score <= 25, `padded ${padded.score}`);
  assert.match(padded.improvements.join(' ') + padded.tip, /repeat/i);
});

test('audit B11: the "say what YOU did" hint appears only when the answer lacks first-person ownership', () => {
  const owned = heuristicFeedback(Q, STRONG);
  assert.ok(!/say what you did/i.test(owned.improvements.join(' ') + owned.tip), 'answer full of "I" must not get the hint');
  const midOwned = heuristicFeedback(Q, 'I led the incident response and I decided to roll back the release, then I wrote the post-mortem.');
  assert.ok(!/say what you did/i.test(midOwned.improvements.join(' ') + midOwned.tip));
  const teamOnly = heuristicFeedback(Q, TEAM_ONLY);
  assert.match(teamOnly.improvements.join(' '), /say what YOU did/i);
});

test('every score has a visible per-signal breakdown that adds up', () => {
  for (const a of [STRONG, TEAM_ONLY, 'idk', 'I fixed it by adding an index and it got 3x faster because the scan was sequential.']) {
    const f = heuristicFeedback(Q, a);
    assert.ok(f.signals.length >= 6, `${f.signals.length} signals`);
    for (const s of f.signals) {
      assert.ok(s.key && s.label && typeof s.points === 'number' && typeof s.max === 'number' && s.note, JSON.stringify(s));
      assert.ok(s.points >= 0 && s.points <= s.max);
    }
    const sum = f.signals.reduce((t, s) => t + s.points, 0);
    assert.ok(Math.abs(sum - f.score) <= 1 || f.score <= 10, `sum ${sum} vs score ${f.score}`);
  }
  const keys: string[] = heuristicFeedback(Q, STRONG).signals.map((s) => s.key);
  for (const k of ['specifics', 'numbers', 'ownership', 'structure', 'relevance']) assert.ok(keys.includes(k), k);
});

test('relevance to the question is a signal: an on-topic answer outscores an off-topic one of equal quality', () => {
  const on = heuristicFeedback(PG, 'I would run EXPLAIN ANALYZE on the Postgres query, check for a sequential scan, then add an index and compare timings.');
  const off = heuristicFeedback(PG, 'I would book a meeting with the marketing team, draft a roadmap in Notion and then present the slides to our directors.');
  const rel = (f: typeof on) => f.signals.find((s) => s.key === 'relevance')!.points;
  assert.ok(rel(on) > rel(off), `${rel(on)} vs ${rel(off)}`);
});

test('the feedback is labelled honestly as a rule-based check when no model is connected', () => {
  process.env.HD_LLM = 'off';
  const f = heuristicFeedback(Q, STRONG);
  assert.equal(f.engine, 'heuristic');
  assert.match(f.label, /rule-based/i);
  assert.match(f.label, /no (?:AI )?model/i);
});
