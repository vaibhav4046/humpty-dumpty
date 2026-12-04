import test from 'node:test';
import assert from 'node:assert/strict';
import { criteriaFromText } from './criteria.ts';

test('pay and place in a one-line brief are not must-have criteria', () => {
  const labels = criteriaFromText('We need a senior backend engineer, Go and Postgres, Leeds or remote UK, up to 110k GBP').map((c) => c.label);
  assert.deepEqual(labels, ['Experience with Go', 'Experience with PostgreSQL']);
});

test('real requirements that merely mention a place or number survive', () => {
  const labels = criteriaFromText('Requirements:\n- 5 years of Go\n- Experience running Postgres in production\n- Strong communication').map((c) => c.label.toLowerCase());
  assert.ok(labels.some((l) => l.includes('5 years')));
  assert.ok(labels.some((l) => l.includes('postgres')));
  assert.ok(labels.some((l) => l.includes('communication')));
});
