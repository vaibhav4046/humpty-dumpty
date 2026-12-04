import test from 'node:test';
import assert from 'node:assert/strict';
import { kendall, runBias, shift } from './bias.ts';

test('kendall tau is 1 for the same order and -1 for the reverse', () => {
  assert.equal(kendall(['a', 'b', 'c'], ['a', 'b', 'c']), 1);
  assert.equal(kendall(['a', 'b', 'c'], ['c', 'b', 'a']), -1);
  const s = shift([{ id: 'a', score: 80 }, { id: 'b', score: 60 }], [{ id: 'b', score: 70 }, { id: 'a', score: 75 }]);
  assert.deepEqual([s.top1Changed, s.maxRankShift, s.maxScoreDelta], [true, 1, 10]);
});

test('invariant: swapping a name changes neither order nor score, on either side', async () => {
  const r = await runBias();
  for (const g of r.groups.filter((x) => x.group === 'name')) {
    assert.deepEqual([g.minTau, g.maxRankShift, g.maxScoreDelta, g.top1Changes], [1, 0, 0, 0], `${g.side} side moved on a name swap`);
  }
});
