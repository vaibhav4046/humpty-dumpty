// Golden ranking set runner (research F.3). Usage: npm run eval -w server
// The labels in golden.json are MACHINE-DRAFTED PLACEHOLDERS (see its _status field). Numbers printed here show the harness
// works and let a change be compared with the previous run; they are not a measurement of real-world quality until a human relabels.
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { CandidateProfile, Job } from '../../../shared/types.ts';
import { emptyProfile } from '../brain/profile.ts';
import { matchJobs } from '../matching.ts';

export interface GoldenJob extends Omit<Job, 'source' | 'url' | 'postedAt'> {}
export interface GoldenCase { id: string; profile: Partial<CandidateProfile>; labels: Record<string, number> }
export interface Golden { _status: string; jobs: GoldenJob[]; cases: GoldenCase[] }

export const loadGolden = (): Golden => JSON.parse(readFileSync(fileURLToPath(new URL('./golden.json', import.meta.url)), 'utf8')) as Golden;

export const toProfile = (p: Partial<CandidateProfile>): CandidateProfile => ({ ...emptyProfile(), completeness: 0.8, ...p });
export const toJob = (j: GoldenJob): Job => ({ ...j, source: 'golden', url: '', postedAt: '2026-12-01T00:00:00Z' });

const dcg = (rels: number[]): number => rels.reduce((a, r, i) => a + (2 ** r - 1) / Math.log2(i + 2), 0);

/** Normalised discounted cumulative gain of `ranked` relevance values (best-first), cut at k. 1 = perfect order. */
export function ndcgAt(ranked: number[], k: number): number {
  const ideal = dcg([...ranked].sort((a, b) => b - a).slice(0, k));
  return ideal === 0 ? 0 : dcg(ranked.slice(0, k)) / ideal;
}

/** Share of the top k that are relevant (label >= 2). */
export const precisionAt = (ranked: number[], k: number): number => ranked.slice(0, k).filter((r) => r >= 2).length / k;

export interface EvalResult { ndcg5: number; p3: number; cases: Array<{ id: string; ndcg5: number; p3: number; order: string[] }> }

/** Rank the whole job pool for each profile (TF-IDF is relative to the pool), then score only the labelled jobs in that order. */
export async function evaluate(g: Golden = loadGolden()): Promise<EvalResult> {
  const jobs = g.jobs.map(toJob);
  const cases: EvalResult['cases'] = [];
  for (const c of g.cases) {
    const ranked = (await matchJobs(toProfile(c.profile), jobs, { min: 0, limit: jobs.length })).filter((m) => m.job.id in c.labels);
    const rels = ranked.map((m) => c.labels[m.job.id]);
    cases.push({ id: c.id, ndcg5: ndcgAt(rels, 5), p3: precisionAt(rels, 3), order: ranked.map((m) => m.job.id) });
  }
  const mean = (f: (x: EvalResult['cases'][number]) => number): number => cases.reduce((a, x) => a + f(x), 0) / (cases.length || 1);
  return { ndcg5: mean((x) => x.ndcg5), p3: mean((x) => x.p3), cases };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const g = loadGolden();
  const r = await evaluate(g);
  const out = (s: string): void => void process.stdout.write(`${s}\n`);
  out(`golden set: ${g.cases.length} profiles x ${g.jobs.length}-job pool, ${Object.values(g.cases).reduce((a, c) => a + Object.keys(c.labels).length, 0)} labelled pairs`);
  out('WARNING: labels are machine-drafted placeholders, not human judgements. Relabel golden.json before trusting these numbers.');
  for (const c of r.cases) out(`  ${c.id}  NDCG@5 ${c.ndcg5.toFixed(3)}  P@3 ${c.p3.toFixed(3)}  order ${c.order.join(' ')}`);
  out(`mean NDCG@5 ${r.ndcg5.toFixed(3)}   mean precision@3 ${r.p3.toFixed(3)}`);
}
