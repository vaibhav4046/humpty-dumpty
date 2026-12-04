import { describe, expect, it } from 'vitest';
import { EMPTY_FILTERS, activeFilterCount, changeLine, filtersFromParams, filtersToParams, filtersToQuery, hiddenSummary } from './exploreFilters';

describe('filters <-> URL', () => {
  it('round-trips and drops defaults', () => {
    const f = { ...EMPTY_FILTERS, q: 'react', remote: 'hybrid' as const, minSalary: '60000', seniority: ['senior', 'staff'], source: ['boards'], sort: 'pay' as const };
    const params = filtersToParams(f);
    const sp = new URLSearchParams(Object.entries(params).filter(([, v]) => v).map(([k, v]) => [k, v as string]));
    expect(filtersFromParams(sp)).toEqual(f);
    expect(filtersToParams(EMPTY_FILTERS)).toEqual({ q: null, loc: null, remote: null, min: null, lvl: null, src: null, sort: null });
  });
  it('ignores junk in the URL instead of sending it to the server', () => {
    const f = filtersFromParams(new URLSearchParams('remote=moon&lvl=wizard,senior&min=abc&sort=chaos&src=nope,demo'));
    expect(f).toEqual({ ...EMPTY_FILTERS, seniority: ['senior'], source: ['demo'] });
  });
  it('builds the API query with source groups expanded', () => {
    const q = filtersToQuery({ ...EMPTY_FILTERS, q: ' react ', source: ['demo', 'employers'], remote: 'remote' });
    expect(q).toMatchObject({ q: 'react', remote: 'remote', source: 'seed,company', sort: 'match', limit: 100 });
    expect(q.minSalary).toBeUndefined();
    expect(activeFilterCount({ ...EMPTY_FILTERS, q: 'x', source: ['demo'] })).toBe(2);
  });
});

describe('wording', () => {
  it('summarises hidden roles without zeros', () => {
    expect(hiddenSummary({ visa: 3, dealbreaker: 2, seniority: 4, unrelated: 0, passed: 0, closed: 0 })).toBe('9 roles hidden: visa 3, dealbreakers 2, below your level 4');
    expect(hiddenSummary({ visa: 0, dealbreaker: 0, seniority: 0, unrelated: 0, passed: 1, closed: 0 })).toBe('1 role hidden: you passed 1');
    expect(hiddenSummary({ visa: 0, dealbreaker: 0, seniority: 0, unrelated: 0, passed: 0, closed: 0 })).toBe('');
  });
  it('explains why a fit moved', () => {
    expect(changeLine({ delta: -7, previousScore: 88, previousFit: 'Excellent', reason: 'Because you removed GraphQL from your skills.' })).toBe('Moved down 7 (was Excellent, 88%). Because you removed GraphQL from your skills.');
  });
});
