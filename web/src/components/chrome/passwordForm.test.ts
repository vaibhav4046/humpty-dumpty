import { describe, expect, it } from 'vitest';
import { validatePasswordChange } from './passwordForm';

const ok = { current: 'old-password', next: 'new-password-1', confirm: 'new-password-1' };

describe('validatePasswordChange', () => {
  it('accepts a valid change', () => expect(validatePasswordChange(ok)).toEqual({}));
  it('requires the current password', () => expect(validatePasswordChange({ ...ok, current: '' }).current).toBeTruthy());
  it('enforces the 8 character minimum (7 fails, 8 passes)', () => {
    expect(validatePasswordChange({ ...ok, next: '1234567', confirm: '1234567' }).next).toMatch(/at least 8/);
    expect(validatePasswordChange({ ...ok, next: '12345678', confirm: '12345678' }).next).toBeUndefined();
  });
  it('rejects a mismatched confirmation', () => expect(validatePasswordChange({ ...ok, confirm: 'other-password' }).confirm).toMatch(/do not match/));
  it('rejects reusing the current password', () => expect(validatePasswordChange({ current: 'same-password', next: 'same-password', confirm: 'same-password' }).next).toMatch(/different/));
  it('caps the length at the server limit', () => {
    const long = 'x'.repeat(201);
    expect(validatePasswordChange({ ...ok, next: long, confirm: long }).next).toMatch(/at most 200/);
  });
});
