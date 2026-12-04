import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ApplyTools } from './ApplyTools';
import { CV_TEXT_MAX, cvTextError, livenessLine, stars } from './toolsLogic';

describe('before-you-apply tools', () => {
  it('says how sure the liveness answer is', () => {
    const base = { evidence: [], checkedAt: '', cached: false };
    expect(livenessLine({ ...base, state: 'open', confidence: 'strong' })).toBe('Still open');
    expect(livenessLine({ ...base, state: 'open', confidence: 'weak' })).toBe('Still open (a best guess from the page)');
    expect(livenessLine({ ...base, state: 'closed', confidence: 'strong' })).toBe('Looks closed');
    expect(livenessLine({ ...base, state: 'unknown', confidence: 'none' })).toBe('Could not tell if it is still open');
  });
  it('draws the 1-5 score', () => {
    expect(stars(4)).toBe('★★★★☆');
    expect(stars(1)).toBe('★☆☆☆☆');
  });
  it('flags a pasted CV over the server limit', () => {
    expect(cvTextError('x'.repeat(CV_TEXT_MAX))).toBe('');
    expect(cvTextError('x'.repeat(CV_TEXT_MAX + 5))).toMatch(/5 characters too long/);
  });
  it('renders the section with its three actions and the no-auto-submit promise', () => {
    const html = renderToStaticMarkup(<ApplyTools jobId="j1" />);
    expect(html).toContain('Is it still open?');
    expect(html).toContain('Should I apply?');
    expect(html).toContain('Make a draft');
    expect(html).toMatch(/Nothing is applied for, emailed or submitted for you/);
    expect(html).toMatch(/never stored/);
  });
});
