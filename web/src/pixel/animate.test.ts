import { describe, expect, it } from 'vitest';
import { computeFrame, frameKey } from './sprites/animate';
import { mouthForOpening } from './sprites/faces';
import type { SpriteState } from './sprites/types';

const base = { defaultBrows: 'none' as const };

describe('mouth mapping', () => {
  it('maps 0..1 to four increasing shapes and clamps junk', () => {
    expect(mouthForOpening(0)).toBe('smile');
    expect(mouthForOpening(0.15)).toBe('small');
    expect(mouthForOpening(0.45)).toBe('mid');
    expect(mouthForOpening(1)).toBe('wide');
    expect(mouthForOpening(5)).toBe('wide');
    expect(mouthForOpening(-3)).toBe('smile');
    expect(mouthForOpening(Number.NaN)).toBe('smile');
  });
});

describe('computeFrame', () => {
  it('talking follows the mouth prop', () => {
    expect(computeFrame({ ...base, state: 'talking', t: 0, mouth: 0.9 }).mouth).toBe('wide');
    expect(computeFrame({ ...base, state: 'talking', t: 0, mouth: 0 }).mouth).toBe('smile');
  });

  it('blinks briefly and then opens again', () => {
    expect(computeFrame({ ...base, state: 'idle', t: 100 }).eyes).toBe('closed');
    expect(computeFrame({ ...base, state: 'idle', t: 1000 }).eyes).toBe('open');
  });

  it('idle breathes with a two-frame cycle', () => {
    expect(computeFrame({ ...base, state: 'idle', t: 0 }).stretch).toBe(0);
    expect(computeFrame({ ...base, state: 'idle', t: 800 }).stretch).toBe(1);
  });

  it('thinking cycles 1..3 ellipsis dots', () => {
    const dots = [0, 400, 800, 1200].map((t) => {
      const ex = computeFrame({ ...base, state: 'thinking', t }).extras[0];
      return ex.kind === 'bubble' ? ex.dots : -1;
    });
    expect(dots).toEqual([1, 2, 3, 1]);
  });

  it('happy bounces and sparkles; sleepy shows zzz; listening shows waves', () => {
    const ys = new Set(Array.from({ length: 12 }, (_, i) => computeFrame({ ...base, state: 'happy', t: i * 84 }).dy));
    expect(ys.size).toBeGreaterThan(3);
    expect(computeFrame({ ...base, state: 'happy', t: 0 }).extras[0].kind).toBe('sparkle');
    expect(computeFrame({ ...base, state: 'sleepy', t: 0 }).extras[0].kind).toBe('zzz');
    expect(computeFrame({ ...base, state: 'listening', t: 0 }).extras[0].kind).toBe('waves');
  });

  it('still mode is time independent for every state', () => {
    const states: SpriteState[] = ['idle', 'listening', 'thinking', 'talking', 'happy', 'sleepy'];
    for (const state of states) {
      expect(frameKey(computeFrame({ ...base, state, t: 12345, still: true }))).toBe(frameKey(computeFrame({ ...base, state, t: 0, still: true })));
    }
  });

  it('keeps the default brows when idle', () => {
    expect(computeFrame({ state: 'idle', t: 0, defaultBrows: 'think' }).brows).toBe('think');
  });
});

describe('time never goes backwards (first rAF frame can precede performance.now())', () => {
  it('advance ignores a negative delta', async () => {
    const { advance } = await import('./hooks');
    expect(advance(0, 100, 103)).toBe(0);
    expect(advance(50, 120, 100)).toBe(70);
  });
  it('every state yields a complete frame even for t < 0', () => {
    const states: SpriteState[] = ['idle', 'listening', 'thinking', 'talking', 'happy', 'sleepy'];
    for (const state of states) {
      for (const t of [-5000, -1, 0]) {
        const f = computeFrame({ state, t, defaultBrows: 'none' });
        expect(Array.isArray(f.extras), `${state} t=${t}`).toBe(true);
        expect(Number.isFinite(f.dy)).toBe(true);
        for (const ex of f.extras) for (const v of Object.values(ex)) if (typeof v === 'number') expect(v).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
