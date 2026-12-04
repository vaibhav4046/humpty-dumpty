import { describe, expect, it } from 'vitest';
import { afterAuthPath, cleanToken, clearInvite, countLine, pageCount, pageParam, payText, readInvite, safeHttpUrl, saveInvite } from './publicLogic';

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
};

describe('safeHttpUrl', () => {
  it('keeps http and https links', () => {
    expect(safeHttpUrl(' https://boards.example.com/jobs/1 ')).toBe('https://boards.example.com/jobs/1');
    expect(safeHttpUrl('http://example.com')).toBe('http://example.com/');
  });
  it('refuses script, data and junk links', () => {
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,hi')).toBeNull();
    expect(safeHttpUrl('not a url')).toBeNull();
    expect(safeHttpUrl('')).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
  });
});

describe('payText', () => {
  it('shows a range only when the posting states both ends', () => {
    expect(payText({ salaryMin: 60000, salaryMax: 80000, currency: 'GBP', payStated: true })).toBe('£60k–£80k');
    expect(payText({ salaryMin: 60000, salaryMax: null, currency: 'GBP', payStated: false })).toBe('Pay not stated');
    expect(payText({ salaryMin: null, salaryMax: null, currency: 'USD', payStated: false })).toBe('Pay not stated');
  });
});

describe('paging', () => {
  it('counts pages and never returns zero', () => {
    expect(pageCount(0, 20)).toBe(1);
    expect(pageCount(20, 20)).toBe(1);
    expect(pageCount(21, 20)).toBe(2);
  });
  it('reads the page from the URL, falling back to 1', () => {
    expect(pageParam('3')).toBe(3);
    expect(pageParam(null)).toBe(1);
    expect(pageParam('0')).toBe(1);
    expect(pageParam('abc')).toBe(1);
    expect(pageParam('2.9')).toBe(2);
  });
  it('writes an honest count line', () => {
    expect(countLine(0, 1, 20, '')).toBe('No open roles are listed yet.');
    expect(countLine(0, 1, 20, 'rust')).toBe('No open roles match "rust".');
    expect(countLine(1, 1, 20, '')).toBe('1 open role');
    expect(countLine(7, 1, 20, 'leeds')).toBe('7 open roles matching "leeds"');
    expect(countLine(57, 2, 20, '')).toBe('Roles 21 to 40 of 57');
    expect(countLine(57, 3, 20, '')).toBe('Roles 41 to 57 of 57');
  });
});

describe('invite', () => {
  it('accepts opaque tokens and refuses broken ones', () => {
    expect(cleanToken(' inv_Abc-123 ')).toBe('inv_Abc-123');
    expect(cleanToken('')).toBeNull();
    expect(cleanToken('a b')).toBeNull();
    expect(cleanToken('../x')).toBeNull();
    expect(cleanToken('x'.repeat(201))).toBeNull();
  });
  it('round-trips through storage and clears', () => {
    const s = mem();
    expect(readInvite(s)).toBeNull();
    saveInvite(s, { token: 'tok_1234', company: 'Thistlefold', boardIds: ['greenhouse:thistlefold'] });
    expect(readInvite(s)).toEqual({ token: 'tok_1234', company: 'Thistlefold', boardIds: ['greenhouse:thistlefold'] });
    clearInvite(s);
    expect(readInvite(s)).toBeNull();
  });
  it('survives corrupt or half-filled storage', () => {
    expect(readInvite({ getItem: () => '{oops' })).toBeNull();
    expect(readInvite({ getItem: () => JSON.stringify({ token: 'tok_1234' }) })).toBeNull();
    expect(readInvite({ getItem: () => JSON.stringify({ token: 'tok_1234', company: 'A', boardIds: 'nope' }) })).toEqual({ token: 'tok_1234', company: 'A', boardIds: [] });
  });
  it('sends an invited employer to the claim screen after sign-in', () => {
    expect(afterAuthPath('company', true)).toBe('/dumpty/bring');
    expect(afterAuthPath('company', false)).toBe('/dumpty');
    expect(afterAuthPath('candidate', true)).toBe('/humpty');
  });
});
