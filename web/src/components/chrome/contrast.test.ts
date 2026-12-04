import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(process.cwd(), 'src/styles/pixel.css'), 'utf8');
const hex = (name: string): string => {
  const m = new RegExp(String.raw`--px-${name}:\s*(#[0-9a-fA-F]{6})`).exec(css);
  if (!m) throw new Error(`token ${name} not found`);
  return m[1];
};
const lum = (h: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string): number => {
  const [hi, lo] = [lum(hex(a)), lum(hex(b))].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('WCAG AA (4.5:1) for the text colours chrome.css assigns', () => {
  it('Log in (ivory) on the ink header, and on its hover background', () => {
    expect(ratio('ivory', 'ink')).toBeGreaterThanOrEqual(4.5);
    expect(ratio('ivory', 'indigo')).toBeGreaterThanOrEqual(4.5);
  });
  it('Switch to daylight (ivory) on the night hero, and on hover', () => {
    expect(ratio('ivory', 'night')).toBeGreaterThanOrEqual(4.5);
    expect(ratio('ivory', 'indigo')).toBeGreaterThanOrEqual(4.5);
  });
  it('shows the bug this fixes: ink text on the ink header was 1:1', () => {
    expect(ratio('ink', 'ink')).toBe(1);
    expect(ratio('ink', 'night')).toBeLessThan(2);
  });
});
