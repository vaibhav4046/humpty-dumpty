import { describe, expect, it } from 'vitest';
import type { OutboxEmail } from '../../../../shared/types';
import { checkHttpsUrl, consentState, friendlyMoveError, introContactFor, joinLocations, loadCompanies, locationChips, orderCriteria, saveCompany } from './employerLogic';

const mail = (subject: string, body: string, kind: OutboxEmail['kind'] = 'intro'): OutboxEmail => ({ id: subject, to: 'a@b.c', subject, body, kind, createdAt: '' });

describe('consentState', () => {
  it('maps pipeline stages to the candidate consent state', () => {
    expect(consentState('intro_requested', '')).toBe('requested');
    expect(consentState('intro_made', '')).toBe('accepted');
    expect(consentState('withdrawn', '')).toBe('withdrawn');
    expect(consentState('archived', 'candidate declined intro')).toBe('declined');
  });
  it('shows nothing for stages the candidate has no say in', () => {
    expect(consentState('saved', '')).toBeNull();
    expect(consentState('archived', 'not a fit')).toBeNull();
    expect(consentState('new', '')).toBeNull();
  });
});

describe('checkHttpsUrl', () => {
  it('accepts empty (clears the link) and a public https link', () => {
    expect(checkHttpsUrl('')).toBeNull();
    expect(checkHttpsUrl(' https://cal.example.com/me/30min ')).toBeNull();
  });
  it('rejects http, credentials, junk and single-label hosts', () => {
    expect(checkHttpsUrl('http://cal.example.com')).toMatch(/https/);
    expect(checkHttpsUrl('https://me:pw@cal.example.com')).toMatch(/username/);
    expect(checkHttpsUrl('not a url')).toMatch(/web address/);
    expect(checkHttpsUrl('https://localhost')).toMatch(/public/);
  });
});

describe('locations', () => {
  it('splits and de-duplicates', () => {
    expect(locationChips('Leeds or Manchester')).toEqual(['Leeds', 'Manchester']);
    expect(locationChips('London, london; Leeds')).toEqual(['London', 'Leeds']);
    expect(locationChips('')).toEqual([]);
  });
  it('joins back the way the server reads it', () => {
    expect(joinLocations(['Leeds', 'Manchester'])).toBe('Leeds or Manchester');
  });
});

describe('orderCriteria', () => {
  it('puts must-haves first and keeps relative order', () => {
    const c = (id: string, must: boolean) => ({ id, label: id, weight: 3, must });
    expect(orderCriteria([c('a', false), c('b', true), c('c', false), c('d', true)]).map((x) => x.id)).toEqual(['b', 'd', 'a', 'c']);
  });
});

describe('introContactFor', () => {
  const emails = [mail('Introduction: Dev Mbeki <> Thistlefold', 'Dumpty here.\n\nSkills: React, TypeScript\nContact: dev@example.com\n\nFrom here it is yours.')];
  it('reads contact and skills for the named candidate', () => {
    expect(introContactFor(emails, 'Dev Mbeki')).toEqual({ contact: 'dev@example.com', skills: 'React, TypeScript' });
  });
  it('returns null when there is no matching intro or the name is hidden', () => {
    expect(introContactFor(emails, 'Someone Else')).toBeNull();
    expect(introContactFor(emails, 'Candidate D.M.')).toBeNull();
    expect(introContactFor(emails, '')).toBeNull();
  });
});

describe('friendlyMoveError', () => {
  it('rewrites the known refusals', () => {
    expect(friendlyMoveError('a hired candidate cannot move back to saved; archive them instead')).toMatch(/Archived/);
    expect(friendlyMoveError('intro stages change only through the consent flow')).toMatch(/candidate answers/);
  });
  it('passes unknown errors through', () => {
    expect(friendlyMoveError('boom')).toBe('boom');
  });
});

describe('remembered companies', () => {
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };
  it('keeps the newest first, one row per company, per user', () => {
    const s = mem();
    saveCompany('u1', s, { id: 'a', name: 'A', domain: 'a.com' });
    saveCompany('u1', s, { id: 'b', name: 'B', domain: 'b.com' });
    saveCompany('u1', s, { id: 'a', name: 'A2', domain: 'a.com' });
    expect(loadCompanies('u1', s).map((c) => c.id)).toEqual(['a', 'b']);
    expect(loadCompanies('u2', s)).toEqual([]);
  });
  it('survives corrupt storage', () => {
    expect(loadCompanies('u', { getItem: () => '{oops', setItem: () => undefined })).toEqual([]);
  });
});
