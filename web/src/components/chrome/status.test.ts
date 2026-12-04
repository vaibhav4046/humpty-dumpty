import { describe, expect, it } from 'vitest';
import type { Health } from '../../api';
import { demoNotice, emailConfigured, emailIsOff, emailStatusLabel, routeInfo } from './status';

const base: Health = { ok: true, llm: { provider: 'off', model: '', available: false, note: '' }, embeddings: { model: '', available: null }, jobs: 0, candidates: 0 };
const withMail = (over: Partial<Health>): Health => ({ ...base, ...over });

describe('emailConfigured / emailIsOff', () => {
  it('is unknown (never "off") until health arrives', () => {
    expect(emailConfigured(null)).toBeNull();
    expect(emailIsOff(null)).toBe(false);
  });
  it('trusts the explicit flag, top level first, then mail.emailConfigured', () => {
    expect(emailIsOff(withMail({ emailConfigured: false }))).toBe(true);
    expect(emailIsOff(withMail({ emailConfigured: true }))).toBe(false);
    expect(emailIsOff(withMail({ mail: { delivery: 'smtp', emailConfigured: false } }))).toBe(true);
    expect(emailIsOff(withMail({ emailConfigured: true, mail: { delivery: 'local-outbox', emailConfigured: false } }))).toBe(false);
  });
  it('falls back to the delivery mode for an older server', () => {
    expect(emailIsOff(withMail({ mail: { delivery: 'local-outbox' } }))).toBe(true);
    expect(emailIsOff(withMail({ mail: { delivery: 'smtp' } }))).toBe(false);
    expect(emailConfigured(base)).toBeNull();
  });
});

describe('demoNotice', () => {
  it('shows only when the server says demo mode is on', () => {
    expect(demoNotice(withMail({ demoMode: true }))).toBe('Demo mode: sample people and jobs are fictional.');
    expect(demoNotice(withMail({ demoMode: false }))).toBeNull();
    expect(demoNotice(base)).toBeNull();
    expect(demoNotice(null)).toBeNull();
  });
});

describe('emailStatusLabel', () => {
  it('says confirmed only when mail can really be sent', () => {
    expect(emailStatusLabel(true, true)).toBe('(confirmed)');
    expect(emailStatusLabel(true, false)).toMatch(/not checked/);
    expect(emailStatusLabel(true, null)).toBe('');
    expect(emailStatusLabel(false, true)).toBe('(not confirmed)');
    expect(emailStatusLabel(undefined, false)).toBe('(not confirmed)');
  });
});

describe('routeInfo', () => {
  it('gives every known page a distinct title and one heading', () => {
    const paths = ['/login', '/signup', '/forgot', '/reset', '/verify', '/outbox', '/account', '/humpty', '/dumpty', '/dumpty/abc'];
    const titles = paths.map((p) => routeInfo(p).title);
    expect(new Set(titles).size).toBe(paths.length);
    for (const p of paths) expect(routeInfo(p).h1).toBeTruthy();
  });
  it('lets the landing and docs pages keep their own h1', () => {
    expect(routeInfo('/')).toEqual({ title: null, h1: null });
    expect(routeInfo('/docs').h1).toBeNull();
  });
  it('names the public pages, which render their own h1', () => {
    expect(routeInfo('/jobs')).toEqual({ title: 'Open roles', h1: null });
    expect(routeInfo('/jobs/job_1')).toEqual({ title: 'Open role', h1: null });
    expect(routeInfo('/join', '?invite=abc')).toEqual({ title: 'Invitation', h1: null });
  });
  it('follows the tab query on the app pages', () => {
    expect(routeInfo('/humpty', '?tab=explore').title).toBe('Explore · Humpty');
    expect(routeInfo('/humpty', '?tab=nope').title).toBe('Humpty');
    expect(routeInfo('/dumpty/abc', '?tab=pipeline').h1).toContain('Pipeline');
  });
  it('treats an unknown URL as the 404 page', () => {
    expect(routeInfo('/nothing-here')).toEqual({ title: 'Page not found', h1: null });
    expect(routeInfo('/login/').title).toBe('Log in');
  });
});
