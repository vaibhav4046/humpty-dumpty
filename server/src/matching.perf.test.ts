// Regression guard for ranking at live-scan scale (~5,000 open jobs). Before the term-count and document-frequency caches,
// every request re-tokenized every posting three times (about 1 s per ranking here, 3+ s with longer texts), so five
// rankings took 5 s or more; now the first one tokenizes once and the rest reuse it (~0.1 s each). Bounds are generous on purpose.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { CandidateProfile, Job, Seniority } from '../../shared/types.ts';
import { matchJobs } from './matching.ts';
import { KNOWN_SKILLS } from './skills.ts';

const WORDS = 'build scale ship platform customers product data pipeline reliability latency services teams growth design review ownership impact deliver mentor roadmap quality testing deploy cloud infrastructure security payments analytics observability api frontend backend mobile models research metrics strategy hiring benefits pension equity flexible remote hybrid startup enterprise compliance health fintech climate logistics retail marketplace'.split(' ');

function syntheticJobs(n: number): Job[] {
  let seed = 42;
  const rnd = (): number => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
  const levels: Seniority[] = ['junior', 'mid', 'senior', 'staff', 'lead'];
  return Array.from({ length: n }, (_, i) => {
    const skills = Array.from({ length: 3 + Math.floor(rnd() * 5) }, () => pick(KNOWN_SKILLS));
    // 700 characters: the ingest cap on stored descriptions (ingest/common.ts)
    const description = `${Array.from({ length: 110 }, () => pick(WORDS)).join(' ')} We use ${skills.join(', ')}.`.slice(0, 700);
    return {
      id: `perf_${i}`, company: `Company ${i % 700}`, title: `${pick(['Backend', 'Frontend', 'Data', 'Platform'])} Engineer`, description, skills,
      seniority: pick(levels), location: pick(['London', 'Berlin', 'Remote (Global)', 'Leeds']), remote: pick(['remote', 'hybrid', 'onsite'] as const),
      salaryMin: rnd() < 0.4 ? 60000 : null, salaryMax: rnd() < 0.4 ? 90000 : null, currency: 'GBP', source: 'remotive', url: '', postedAt: '2026-11-20T00:00:00Z',
    };
  });
}

const profile: CandidateProfile = {
  headline: 'Senior Backend Engineer', summary: 'Go and PostgreSQL services for payments.', currentTitle: 'Senior Backend Engineer', currentCompany: 'Acme',
  yearsExperience: 8, seniority: 'senior', skills: ['Go', 'PostgreSQL', 'Kafka', 'AWS', 'Docker'], industries: ['Fintech'], location: 'London', remotePref: 'any',
  remoteModes: ['remote', 'hybrid'], salaryMin: 80000, salaryMax: null, currency: 'GBP', goals: ['own a critical system'], dealbreakers: ['no gambling'],
  openness: 'active', completeness: 1, needsSponsorship: false,
};

test('ranking 5,000 jobs: cold under 3 s, five warm rankings under 3 s in total, same order every time', async () => {
  const jobs = syntheticJobs(5000);
  let t = performance.now();
  const first = await matchJobs(profile, jobs, { min: 0, limit: jobs.length });
  const cold = performance.now() - t;
  assert.equal(first.length, 5000);
  assert.ok(cold < 3000, `cold ranking took ${cold.toFixed(0)} ms`);

  t = performance.now();
  for (let i = 0; i < 5; i++) {
    // fresh Job objects and strings each time, as every request parses them from SQLite again
    const again = await matchJobs(profile, jobs.map((j) => ({ ...j, description: ` ${j.description}`.slice(1) })), { min: 0, limit: jobs.length });
    assert.deepEqual(again.slice(0, 50).map((m) => `${m.job.id}:${m.score}`), first.slice(0, 50).map((m) => `${m.job.id}:${m.score}`));
  }
  const warm = performance.now() - t;
  assert.ok(warm < 3000, `five warm rankings took ${warm.toFixed(0)} ms`);
  if (process.env.HD_PERF_LOG) process.stdout.write(`cold ${cold.toFixed(0)} ms, five warm ${warm.toFixed(0)} ms
`);
});

test('a cache-only job embedder is used per job, the blocking one only for the profile', async () => {
  const jobs = syntheticJobs(300);
  let profileCalls = 0;
  let docCalls = 0;
  await matchJobs(profile, jobs, {
    embed: async () => { profileCalls++; return [1, 0, 0]; },
    embedDoc: async () => { docCalls++; return null; },
    min: 0, limit: 10,
  });
  assert.equal(profileCalls, 1);
  assert.equal(docCalls, 300);
});
