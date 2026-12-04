import { describe, expect, it } from 'vitest';
import { SITE_NAME, formatTitle } from './useDocumentTitle';

describe('formatTitle', () => {
  it('puts the page first and the site last', () => {
    expect(formatTitle('Outbox')).toBe(`Outbox · ${SITE_NAME}`);
  });
  it('falls back to the site name for no or blank page title', () => {
    expect(formatTitle(null)).toBe(SITE_NAME);
    expect(formatTitle(undefined)).toBe(SITE_NAME);
    expect(formatTitle('   ')).toBe(SITE_NAME);
  });
});
