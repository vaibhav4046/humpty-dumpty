import { describe, expect, it } from 'vitest';
import { COLOR, MAX_COLOURS, PALETTE, PALETTE_RGB, contrastRatio, hexOf, hexToRgb, parsePalette } from './palette';

describe('palette', () => {
  it('stays within the colour budget with unique keys and colours', () => {
    expect(PALETTE.length).toBeLessThanOrEqual(MAX_COLOURS);
    expect(new Set(PALETTE.map((p) => p.key)).size).toBe(PALETTE.length);
    expect(new Set(PALETTE.map((p) => p.hex.toLowerCase())).size).toBe(PALETTE.length);
  });

  it('parses hex to rgb', () => {
    expect(hexToRgb('#ff8000')).toEqual([255, 128, 0]);
    expect(PALETTE_RGB.get('k')).toEqual(hexToRgb(hexOf('k')));
  });

  it('rejects malformed hex, long keys, duplicates and the transparent key', () => {
    expect(() => hexToRgb('red')).toThrow();
    expect(() => hexToRgb('#fff')).toThrow();
    expect(() => parsePalette([{ key: 'ab', name: 'x', hex: '#000000' }])).toThrow(/one character/);
    expect(() => parsePalette([{ key: '.', name: 'x', hex: '#000000' }])).toThrow(/reserved/);
    expect(() =>
      parsePalette([
        { key: 'a', name: 'x', hex: '#000000' },
        { key: 'a', name: 'y', hex: '#111111' },
      ]),
    ).toThrow(/Duplicate palette key/);
    expect(() =>
      parsePalette([
        { key: 'a', name: 'x', hex: '#000000' },
        { key: 'b', name: 'y', hex: '#000000' },
      ]),
    ).toThrow(/Duplicate palette colour/);
  });

  it('rejects palettes over the budget', () => {
    const many = Array.from({ length: MAX_COLOURS + 1 }, (_, i) => ({
      key: String.fromCharCode(65 + i),
      name: `c${i}`,
      hex: `#${(i + 1).toString(16).padStart(6, '0')}`,
    }));
    expect(() => parsePalette(many)).toThrow(/max/);
  });

  it('exposes camelCase named colours', () => {
    expect(COLOR.ink).toBe('#2b1d3f');
    expect(COLOR.brickDark).toBe('#93312f');
    expect(COLOR.skyLight).toBe('#8fd4f5');
  });

  it('meets WCAG AA (4.5:1) for the text pairs the UI kit uses', () => {
    const pairs: [string, string][] = [
      [COLOR.ink, COLOR.ivory],
      [COLOR.ink, COLOR.cream],
      [COLOR.ink, COLOR.butter],
      [COLOR.ink, COLOR.skyLight],
      [COLOR.ink, COLOR.leaf],
      [COLOR.ink, COLOR.gold],
      [COLOR.ink, COLOR.blush],
      [COLOR.ivory, COLOR.night],
      [COLOR.ivory, COLOR.indigo],
      [COLOR.white, COLOR.brickDark],
      [COLOR.white, COLOR.pine],
      [COLOR.ivory, COLOR.ink],
      [COLOR.brickDark, COLOR.ivory],
      [COLOR.pine, COLOR.ivory],
      [COLOR.indigo, COLOR.ivory],
      [COLOR.slate, COLOR.ivory],
    ];
    for (const [fg, bg] of pairs) expect(contrastRatio(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });

  it('contrast is symmetric and 21 for black on white', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5);
  });
});
