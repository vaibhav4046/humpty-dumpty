import { describe, expect, it } from 'vitest';
import { COMPANIES_KEY, STAGE_NAME, briefLocations, checkHttpsUrl, claimMissText, consentState, daysText, detectedRoles, friendlyMoveError, funnelSteps, loadCompanies, locationChips, orderCriteria, splitBoardId } from './employerLogic';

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
  it('prefers the saved list and falls back to the single string', () => {
    expect(briefLocations({ location: 'Leeds or Manchester', locations: ['Leeds', 'Manchester', 'York'] })).toEqual(['Leeds', 'Manchester', 'York']);
    expect(briefLocations({ location: 'Leeds or Manchester' })).toEqual(['Leeds', 'Manchester']);
    expect(briefLocations({ location: '', locations: [] })).toEqual([]);
  });
});

describe('orderCriteria', () => {
  it('puts must-haves first and keeps relative order', () => {
    const c = (id: string, must: boolean) => ({ id, label: id, weight: 3, must });
    expect(orderCriteria([c('a', false), c('b', true), c('c', false), c('d', true)]).map((x) => x.id)).toEqual(['b', 'd', 'a', 'c']);
  });
});

describe('bring your roles', () => {
  it('shows the server note for a failed claim check, or the plain miss text', () => {
    expect(claimMissText('a.com', 'We could not reach DNS, try again')).toBe('We could not reach DNS, try again');
    expect(claimMissText('a.com', '  ')).toMatch(/found neither/);
    expect(claimMissText('a.com')).toMatch(/a\.com/);
  });
  it('reads role locations from the board preview, falling back to bare titles', () => {
    expect(detectedRoles({ titles: ['A', 'B'], roles: [{ title: 'A', location: ' Leeds ' }, { title: 'B', location: null }] })).toEqual([{ title: 'A', location: 'Leeds' }, { title: 'B', location: '' }]);
    expect(detectedRoles({ titles: ['A'] })).toEqual([{ title: 'A', location: '' }]);
    expect(detectedRoles({ titles: ['A'], roles: [] })).toEqual([{ title: 'A', location: '' }]);
  });
  it('splits a board id into provider and token', () => {
    expect(splitBoardId('greenhouse:acme')).toEqual({ provider: 'greenhouse', token: 'acme' });
    expect(splitBoardId('lever:a:b')).toEqual({ provider: 'lever', token: 'a:b' });
    expect(splitBoardId('nocolon')).toBeNull();
    expect(splitBoardId(':x')).toBeNull();
    expect(splitBoardId('x:')).toBeNull();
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
  it('reads what an older version stored, per user, dropping broken rows', () => {
    const stored = JSON.stringify([{ id: 'a', name: 'A', domain: 'a.com' }, { id: 7 }, null, { id: 'b', name: 'B', domain: 'b.com' }]);
    const s = { getItem: (k: string) => (k === COMPANIES_KEY('u1') ? stored : null) };
    expect(loadCompanies('u1', s).map((c) => c.id)).toEqual(['a', 'b']);
    expect(loadCompanies('u2', s)).toEqual([]);
  });
  it('survives corrupt storage', () => {
    expect(loadCompanies('u', { getItem: () => '{oops' })).toEqual([]);
  });
});

describe('hiring stages and the funnel', () => {
  it('treats screen, interview and offer as after the yes, and names every stage', () => {
    for (const s of ['screen', 'interview', 'offer'] as const) expect(consentState(s, '')).toBe('accepted');
    expect(STAGE_NAME.interview).toBe('Interview');
  });
  it('explains the new refusals in plain words', () => {
    expect(friendlyMoveError('nothing past an intro request without the candidate saying yes to the introduction')).toMatch(/after the candidate says yes/);
    expect(friendlyMoveError('verify your company before introducing real candidates')).toMatch(/claim its domain/);
  });
  it('turns the funnel into labelled steps and days', () => {
    const steps = funnelSteps({ reached: { saved: 4, intro_requested: 3, hired: 1 }, current: {}, conversion: [{ from: 'saved', to: 'intro_requested', pct: 75 }, { from: 'offer', to: 'hired', pct: null }], medianDaysIntroToHire: 4.5, hires: 1, total: 4 });
    expect(steps).toEqual([{ stage: 'intro_requested', label: 'Intro requested', reached: 3, pct: 75 }, { stage: 'hired', label: 'Hired', reached: 1, pct: null }]);
    expect(daysText(4.5)).toBe('4.5 days');
    expect(daysText(1)).toBe('1 day');
    expect(daysText(null)).toBe('—');
  });
});
