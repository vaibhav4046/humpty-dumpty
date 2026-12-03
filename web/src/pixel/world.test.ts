import { describe, expect, it } from 'vitest';
import { BASE_H, BASE_W, bayer, hillY, mulberry32, skyKeyAt, vignetteAt, worldSize, wrap } from './world/math';

describe('worldSize', () => {
  it.each([
    [1280, 800, 1],
    [1920, 1080, 1],
    [1440, 900, 2],
    [390, 844, 3],
    [2560, 1440, 1.25],
  ])('covers the viewport with integer device scale (%ix%i @%f)', (vw, vh, dpr) => {
    const s = worldSize(vw, vh, dpr);
    expect(Number.isInteger(s.deviceScale)).toBe(true);
    expect(s.deviceScale).toBeGreaterThanOrEqual(1);
    expect(s.w * s.cssScale).toBeGreaterThanOrEqual(vw);
    expect(s.h * s.cssScale).toBeGreaterThanOrEqual(vh);
  });

  it('uses scale 4 for 1280x720 at dpr 1', () => {
    expect(worldSize(BASE_W * 4, BASE_H * 4, 1).deviceScale).toBe(4);
  });

  it('targets ~200 logical px across on narrow screens', () => {
    expect(worldSize(400, 800, 1).w).toBeLessThanOrEqual(200);
  });

  it('survives zero or invalid dpr', () => {
    expect(worldSize(800, 600, 0).deviceScale).toBeGreaterThanOrEqual(1);
  });
});

describe('bayer and skyKeyAt', () => {
  it('thresholds are unique, in (0,1), across the 4x4 matrix', () => {
    const seen = new Set<number>();
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) seen.add(bayer(x, y));
    expect(seen.size).toBe(16);
    for (const v of seen) {
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('only returns keys from the gradient and hits both ends', () => {
    const keys = ['a', 'b', 'c'];
    const used = new Set<string>();
    for (let y = 0; y <= 100; y++) for (let x = 0; x < 8; x++) used.add(skyKeyAt(x, y, 100, keys));
    expect([...used].sort()).toEqual(['a', 'b', 'c']);
    expect(skyKeyAt(0, 0, 100, keys)).toBe('a');
    expect(skyKeyAt(3, 100, 100, keys)).toBe('c');
  });

  it('handles a single key and a zero-length gradient', () => {
    expect(skyKeyAt(1, 5, 100, ['only'])).toBe('only');
    expect(skyKeyAt(1, 5, 0, ['a', 'b'])).toBe('a');
  });
});

describe('hillY', () => {
  const spec = { base: 100, amp: 12, k1: 2, k2: 5, phase: 1.3 };
  it('is periodic so layers tile seamlessly', () => {
    expect(hillY(0, 320, spec)).toBe(hillY(320, 320, spec));
    expect(hillY(77, 320, spec)).toBe(hillY(77 + 320, 320, spec));
  });
  it('stays within base +/- amp and returns integers', () => {
    for (let x = 0; x < 320; x++) {
      const y = hillY(x, 320, spec);
      expect(Number.isInteger(y)).toBe(true);
      expect(Math.abs(y - spec.base)).toBeLessThanOrEqual(spec.amp);
    }
  });
});

describe('mulberry32', () => {
  it('is deterministic per seed and stays in [0,1)', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 50; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
  it('differs between seeds', () => {
    expect(mulberry32(1)()).not.toBe(mulberry32(2)());
  });
});

describe('wrap', () => {
  it('wraps into [min, min+span) in both directions', () => {
    expect(wrap(5, 0, 10)).toBe(5);
    expect(wrap(12, 0, 10)).toBe(2);
    expect(wrap(-3, 0, 10)).toBe(7);
    expect(wrap(-40, -50, 100)).toBe(-40);
    expect(wrap(60, -50, 100)).toBe(-40);
  });
});

describe('vignetteAt', () => {
  it('is 0 in the centre, strongest in corners, always 0..1', () => {
    expect(vignetteAt(160, 90, 320, 180)).toBe(0);
    expect(vignetteAt(0, 0, 320, 180)).toBeGreaterThan(0.5);
    for (let y = 0; y < 180; y += 9) {
      for (let x = 0; x < 320; x += 16) {
        const v = vignetteAt(x, y, 320, 180);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });
});
