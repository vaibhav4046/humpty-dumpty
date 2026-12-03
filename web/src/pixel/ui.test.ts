import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from './palette';
import { filledSegments } from './ui/PixelMeter';
import { initialsOf } from './ui/PixelAvatar';
import { nextEnabledIndex } from './ui/PixelTabs';

describe('filledSegments', () => {
  it('rounds to the nearest segment and clamps', () => {
    expect(filledSegments(0, 100, 10)).toBe(0);
    expect(filledSegments(93, 100, 10)).toBe(9);
    expect(filledSegments(100, 100, 10)).toBe(10);
    expect(filledSegments(250, 100, 10)).toBe(10);
    expect(filledSegments(-5, 100, 10)).toBe(0);
  });
  it('is 0 for NaN, zero max or zero segments', () => {
    expect(filledSegments(Number.NaN, 100, 10)).toBe(0);
    expect(filledSegments(5, 0, 10)).toBe(0);
    expect(filledSegments(5, 100, 0)).toBe(0);
  });
});

describe('nextEnabledIndex', () => {
  const tabs = [{}, {}, {}, { disabled: true }];
  it('moves and wraps', () => {
    expect(nextEnabledIndex(tabs, 0, 1)).toBe(1);
    expect(nextEnabledIndex(tabs, 2, 1)).toBe(0);
    expect(nextEnabledIndex(tabs, 0, -1)).toBe(2);
  });
  it('returns -1 when nothing is enabled', () => {
    expect(nextEnabledIndex([{ disabled: true }, { disabled: true }], 0, 1)).toBe(-1);
  });
});

describe('initialsOf', () => {
  it('uses first and last word initials', () => {
    expect(initialsOf('Ada Lovelace')).toBe('AL');
    expect(initialsOf('  grace   brewster  hopper ')).toBe('GH');
  });
  it('uses two letters for one word, ? for empty', () => {
    expect(initialsOf('Linus')).toBe('LI');
    expect(initialsOf('   ')).toBe('?');
  });
});

/** Read the real tokens out of pixel.css so the test fails if the stylesheet drifts. */
function tokens(scope: ':root' | '.px-dark'): Map<string, string> {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/pixel.css'), 'utf8');
  const raw = new Map<string, string>();
  const root = css.slice(css.indexOf(':root'), css.indexOf('.px-dark {'));
  const dark = css.slice(css.indexOf('.px-dark {'), css.indexOf('}', css.indexOf('.px-dark {')));
  const read = (block: string) => {
    for (const m of block.matchAll(/--(px-[a-z0-9-]+):\s*([^;]+);/g)) raw.set(m[1], m[2].trim());
  };
  read(root);
  if (scope === '.px-dark') read(dark);
  const deref = (v: string): string => {
    const m = /^var\(--(px-[a-z0-9-]+)\)$/.exec(v);
    return m ? deref(raw.get(m[1]) ?? v) : v;
  };
  return new Map([...raw].map(([k, v]) => [k, deref(v)]));
}

describe('colour contrast (WCAG AA 4.5:1 for text pairs) from real CSS tokens', () => {
  const pairs: [string, string][] = [
    ['px-text', 'px-surface'],
    ['px-text', 'px-surface-2'],
    ['px-text-soft', 'px-surface'],
    ['px-text-soft', 'px-surface-2'],
  ];
  for (const scope of [':root', '.px-dark'] as const) {
    it.each(pairs)(`${scope}: %s on %s`, (fg, bg) => {
      const t = tokens(scope);
      const a = t.get(fg);
      const b = t.get(bg);
      expect(a).toMatch(/^#[0-9a-f]{6}$/i);
      expect(b).toMatch(/^#[0-9a-f]{6}$/i);
      expect(contrastRatio(a as string, b as string)).toBeGreaterThanOrEqual(4.5);
    });
  }

  it('focus ring is at least 3:1 against the surface (non-text UI)', () => {
    for (const scope of [':root', '.px-dark'] as const) {
      const t = tokens(scope);
      expect(contrastRatio(t.get('px-focus') as string, t.get('px-surface') as string)).toBeGreaterThanOrEqual(3);
    }
  });
});
