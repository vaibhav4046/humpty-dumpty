import test from 'node:test';
import assert from 'node:assert/strict';
import type { Job } from '../../shared/types.ts';
import { createApp } from './app.ts';
import { openDb } from './db.ts';
import * as repo from './repo.ts';
import { seedDatabase } from './seed.ts';

process.env.HD_LLM = 'off';
process.env.HD_EMBED = 'off';

const job = (id: string, title: string, skills: string[]): Job => ({
  id, company: 'Cache Co', title, description: `${title}. We use ${skills.join(', ')}.`, skills, seniority: 'senior', location: 'London', remote: 'hybrid',
  salaryMin: null, salaryMax: null, currency: 'GBP', source: 'remotive', url: '', postedAt: new Date().toISOString(),
});

test('search cache: the job list follows every write to the jobs table, whoever makes it', () => {
  const db = openDb(':memory:');
  repo.upsertJob(db, job('c1', 'Go Engineer', ['Go']));
  const before = repo.allJobs(db).length;
  repo.upsertJob(db, job('c2', 'Rust Engineer', ['Rust']));
  assert.equal(repo.allJobs(db).length, before + 1, 'insert seen');
  db.run("UPDATE jobs SET status = 'closed' WHERE id = 'c2'"); // a raw write, not through repo
  assert.equal(repo.allJobs(db).length, before, 'close seen');
  assert.ok(repo.closedJobs(db).some((j) => j.id === 'c2'));
  repo.upsertJob(db, { ...job('c1', 'Go Engineer', ['Go']), title: 'Staff Go Engineer' });
  assert.equal(repo.allJobs(db).find((j) => j.id === 'c1')?.title, 'Staff Go Engineer', 'update seen');
  assert.ok(Object.isFrozen(repo.allJobs(db)[0]), 'shared jobs are frozen');
  const a = repo.allJobs(db);
  a.pop();
  assert.notEqual(repo.allJobs(db).length, a.length, 'callers get their own array');
});

test('search cap: only the newest N open (and closed) roles are read, so memory stays bounded', () => {
  const db = openDb(':memory:');
  for (let i = 0; i < 5; i++) repo.upsertJob(db, job(`n${i}`, 'Go Engineer', ['Go']), `2026-12-0${i + 1}T00:00:00.000Z`);
  assert.deepEqual(repo.allJobs(db, 2).map((j) => j.id), ['n4', 'n3'], 'newest first seen');
  assert.equal(repo.allJobs(db, 0).length, 5, '0 = no cap');
  db.run("UPDATE jobs SET status = 'closed' WHERE id IN ('n0', 'n1', 'n2')");
  assert.equal(repo.closedJobs(db, 2).length, 2);
  assert.deepEqual(repo.allJobs(db, 2).map((j) => j.id), ['n4', 'n3']);
});

test('search cache: a vote or a profile change re-ranks at once', async () => {
  const db = openDb(':memory:');
  seedDatabase(db);
  for (let i = 0; i < 5; i++) repo.upsertJob(db, job(`go${i}`, 'Senior Go Engineer', ['Go', 'PostgreSQL', 'Kafka']));
  const app = createApp(db);
  const res = await app.request('/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'cache@example.com', name: 'Cache', password: 'correct horse', role: 'candidate' }) });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  const userId = ((await res.json()) as { user: { id: string } }).user.id;
  const search = async () => (await (await app.request('/api/humpty/jobs?q=go', { headers: { cookie } })).json()) as { items: Array<{ job: { id: string }; score: number }>; hiddenReasons: { passed: number } };

  const p = repo.getOrCreateCandidate(db, { id: userId } as never).profile;
  repo.saveProfile(db, userId, { ...p, currentTitle: 'Senior Backend Engineer', seniority: 'senior', skills: ['Python', 'Django'], completeness: 1 });
  const first = await search();
  const scoreOf = (r: typeof first, id: string) => r.items.find((i) => i.job.id === id)?.score ?? -1;

  repo.saveProfile(db, userId, { ...p, currentTitle: 'Senior Backend Engineer', seniority: 'senior', skills: ['Go', 'PostgreSQL', 'Kafka'], completeness: 1 });
  const second = await search();
  assert.ok(scoreOf(second, 'go0') > scoreOf(first, 'go0'), 'profile edit changes scores right away');

  db.run('INSERT INTO job_votes (user_id, job_id, vote) VALUES (?, ?, ?)', userId, 'go1', -1);
  const third = await search();
  assert.equal(third.items.some((i) => i.job.id === 'go1'), false, 'a passed job leaves the list right away');
  assert.equal(third.hiddenReasons.passed, 1);
});
