import { describe, expect, it } from 'vitest';
import type { HeardChange } from '../../../../shared/types';
import { completenessNote, modesText, parseMoney, parseSalaryText, payLine, undoPatch } from './profileLogic';

const change = (field: string, before: HeardChange['before'], after: HeardChange['after'] = null): HeardChange => ({ field, label: field, before, after, text: '' });

describe('undoPatch', () => {
  it('restores a list to its before value with set', () => {
    expect(undoPatch(change('goals', ['relocate'], []))).toEqual({ goals: { set: ['relocate'] } });
    expect(undoPatch(change('dealbreakers', null, ['no on-call']))).toEqual({ dealbreakers: { set: [] } });
  });
  it('restores scalars and clears when there was no before', () => {
    expect(undoPatch(change('currentTitle', 'Engineer', 'Staff'))).toEqual({ currentTitle: 'Engineer' });
    expect(undoPatch(change('yearsExperience', null, 9))).toEqual({ yearsExperience: null });
    expect(undoPatch(change('needsSponsorship', null, true))).toEqual({ needsSponsorship: null });
    expect(undoPatch(change('openness', null, 'active'))).toEqual({ openness: null });
  });
  it('parses the pay display strings', () => {
    expect(undoPatch(change('salary', 'GBP 70,000 to 85,000', 'GBP 75,000+'))).toEqual({ salaryMin: 70000, salaryMax: 85000, currency: 'GBP' });
    expect(undoPatch(change('salary', 'GBP 75,000+'))).toEqual({ salaryMin: 75000, salaryMax: null, currency: 'GBP' });
    expect(undoPatch(change('salary', 'prefer not to say'))).toEqual({ salaryMin: null, salaryMax: null, salaryDeclined: true });
    expect(undoPatch(change('salary', null, 'GBP 75,000+'))).toEqual({ salaryMin: null, salaryMax: null, salaryDeclined: false });
  });
  it('splits remote modes and refuses what it cannot undo', () => {
    expect(undoPatch(change('remoteModes', 'remote or hybrid', 'hybrid'))).toEqual({ remoteModes: ['remote', 'hybrid'] });
    expect(undoPatch(change('remoteModes', null, 'hybrid'))).toEqual({ remoteModes: null, remotePref: 'any' });
    expect(undoPatch(change('remotePref', null, 'hybrid'))).toEqual({ remoteModes: null, remotePref: 'any' });
    expect(undoPatch(change('leadership', null, 4))).toBeNull();
  });
});

describe('pay and money', () => {
  it('shows a minimum without inventing a maximum', () => {
    expect(payLine({ salaryMin: 75000, salaryMax: null, currency: 'GBP' })).toBe('GBP 75,000 or more (you gave a minimum only)');
    expect(payLine({ salaryMin: null, salaryMax: null, currency: 'GBP' })).toBeNull();
    expect(payLine({ salaryMin: null, salaryMax: null, currency: 'GBP', salaryDeclined: true })).toMatch(/not to say/);
  });
  it('parses typed money', () => {
    expect(parseMoney('75k')).toBe(75000);
    expect(parseMoney('£75,000')).toBe(75000);
    expect(parseMoney('about 75k')).toBeNull();
    expect(parseSalaryText('up to GBP 90,000')).toEqual({ salaryMin: null, salaryMax: 90000, currency: 'GBP' });
  });
});

describe('wording', () => {
  it('explains what is missing', () => {
    expect(completenessNote(['salary', 'openness'])).toContain('pay');
    expect(completenessNote([])).toMatch(/everything/);
    expect(modesText({ remotePref: 'any', remoteModes: ['remote', 'hybrid'] })).toBe('remote or hybrid');
  });
});
