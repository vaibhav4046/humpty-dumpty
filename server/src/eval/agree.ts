// Compare the two label sets and score the ranker against the second one. Usage: node --experimental-sqlite src/eval/agree.ts
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { evaluate, loadGolden } from './run.ts';

const g = loadGolden();
const second = JSON.parse(readFileSync(fileURLToPath(new URL('./golden.second.json', import.meta.url)), 'utf8')) as { labels: Record<string, Record<string, number>> };
let n = 0, exact = 0, within1 = 0, sameSide = 0;
for (const c of g.cases) for (const [job, a] of Object.entries(c.labels)) {
  const b = second.labels[c.id]?.[job];
  if (b === undefined) continue;
  n++; if (a === b) exact++; if (Math.abs(a - b) <= 1) within1++; if ((a >= 2) === (b >= 2)) sameSide++;
}
const r = await evaluate({ ...g, cases: g.cases.map((c) => ({ ...c, labels: second.labels[c.id] ?? c.labels })) });
const pct = (x: number): string => `${((100 * x) / n).toFixed(0)}%`;
process.stdout.write(`pairs ${n}  exact agreement ${pct(exact)}  within one step ${pct(within1)}  same relevant/not side ${pct(sameSide)}\n`);
process.stdout.write(`ranker vs second labels: mean NDCG@5 ${r.ndcg5.toFixed(3)}  mean precision@3 ${r.p3.toFixed(3)}\n`);
process.stdout.write('Both label sets are machine-made. This shows the two agree and the ranker holds on both; it is not a human judgement.\n');
