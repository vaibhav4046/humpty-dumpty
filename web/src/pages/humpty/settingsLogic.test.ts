import { describe, expect, it } from 'vitest';
import type { UserSettings } from '../../api.candidate';
import { adminProblem, diffSettings, parseHideDays, settingsProblem } from './settingsLogic';

const base: UserSettings = {
  version: 1, autopilot: { enabled: false, tailorTop: 0, checkLiveness: true, autoTrackSaved: false },
  notifications: { digest: 'daily', minFit: 'Strong', channel: 'in-app', quietHours: { enabled: false, start: '22:00', end: '08:00', timezone: 'UTC' } },
  feed: { hideOlderThanDays: null, exploration: true, learnedRanking: true }, hiring: { blindFirst: false },
};
const edit = (f: (s: UserSettings) => void): UserSettings => { const c = structuredClone(base); f(c); return c; };

describe('diffSettings', () => {
  it('is empty when nothing changed', () => expect(diffSettings(base, structuredClone(base))).toEqual({}));
  it('sends only changed keys, nested', () => {
    const next = edit((s) => { s.autopilot.enabled = true; s.notifications.quietHours.enabled = true; s.notifications.quietHours.timezone = 'Europe/London'; s.feed.hideOlderThanDays = 30; });
    expect(diffSettings(base, next)).toEqual({
      autopilot: { enabled: true },
      notifications: { quietHours: { enabled: true, timezone: 'Europe/London' } },
      feed: { hideOlderThanDays: 30 },
    });
  });
  it('sends the autopilot actions that changed', () => {
    expect(diffSettings(base, edit((s) => { s.autopilot.tailorTop = 2; s.autopilot.checkLiveness = false; }))).toEqual({ autopilot: { tailorTop: 2, checkLiveness: false } });
  });
});

describe('validation', () => {
  it('parses the hide-days box', () => {
    expect(parseHideDays('')).toBeNull();
    expect(parseHideDays(' 30 ')).toBe(30);
    expect(parseHideDays('0')).toBeUndefined();
    expect(parseHideDays('400')).toBeUndefined();
    expect(parseHideDays('abc')).toBeUndefined();
  });
  it('flags bad quiet hours and hide days', () => {
    expect(settingsProblem(edit((s) => { s.notifications.quietHours.enabled = true; s.notifications.quietHours.start = '25:00'; }), '')).toMatch(/Quiet hours/);
    expect(settingsProblem(edit((s) => { s.notifications.quietHours.enabled = true; s.notifications.quietHours.end = '22:00'; }), '')).toMatch(/same/);
    expect(settingsProblem(base, '9999')).toMatch(/Hide jobs/);
    expect(settingsProblem(base, '')).toBe('');
  });
  it('checks the scan interval', () => {
    expect(adminProblem({ enabledSources: [], scanEveryHours: 200, demoMode: 'auto', registrationOpen: true })).toMatch(/168/);
    expect(adminProblem({ enabledSources: [], scanEveryHours: 24, demoMode: 'auto', registrationOpen: true })).toBe('');
  });
});
