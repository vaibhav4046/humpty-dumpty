import { describe, expect, it } from 'vitest';
import { autoOutline, gridToRgba, mirrorRows, parseGrid, recolorRows, validateGrid } from './grid';
import type { Rows } from './grid';
import { hexOf, hexToRgb } from './palette';
import { CHARACTERS } from './sprites';
import * as extras from './sprites/extras';
import { HORSE_FRAMES } from './sprites/horse';
import * as props from './sprites/props';
import * as world from './sprites/world';

describe('grid validation', () => {
  it('accepts a rectangular grid of palette chars', () => {
    expect(validateGrid(['k.k', '.k.'])).toEqual([]);
    const g = parseGrid(['kw', '.k']);
    expect([g.w, g.h]).toEqual([2, 2]);
    expect(g.cells).toEqual(['k', 'w', '.', 'k']);
  });

  it('flags ragged rows and unknown characters', () => {
    expect(validateGrid(['kk', 'k'])[0]).toMatch(/row 1 has width 1/);
    expect(validateGrid(['k?'])[0]).toMatch(/unknown char "\?"/);
    expect(validateGrid([])[0]).toMatch(/no rows/);
    expect(() => parseGrid(['kk', 'k'])).toThrow();
  });

  it('turns cells into rgba with transparency', () => {
    const rgba = gridToRgba(parseGrid(['k.']));
    expect([...rgba.slice(0, 4)]).toEqual([...hexToRgb(hexOf('k')), 255]);
    expect([...rgba.slice(4, 8)]).toEqual([0, 0, 0, 0]);
  });

  it('mirrors, recolours and outlines', () => {
    expect(mirrorRows(['kw.'])).toEqual(['.wk']);
    expect(recolorRows(['gl'], { g: 'G' })).toEqual(['Gl']);
    expect(autoOutline(['y'])).toEqual(['.k.', 'kyk', '.k.']);
  });
});

function allGrids(): [string, Rows][] {
  const out: [string, Rows][] = [];
  for (const def of Object.values(CHARACTERS)) {
    out.push([`${def.id}.body`, def.body]);
    for (const [pose, layers] of Object.entries(def.arms)) layers.forEach((l, i) => out.push([`${def.id}.arms.${pose}.${i}`, l.rows]));
    def.statics.forEach((l, i) => out.push([`${def.id}.static.${i}`, l.rows]));
  }
  const walk = (ns: Record<string, unknown>, prefix: string) => {
    for (const [k, v] of Object.entries(ns)) {
      if (Array.isArray(v) && typeof v[0] === 'string') out.push([`${prefix}.${k}`, v as Rows]);
      else if (Array.isArray(v) && Array.isArray(v[0])) (v as Rows[]).forEach((f, i) => out.push([`${prefix}.${k}[${i}]`, f]));
    }
  };
  walk(props, 'props');
  walk(extras, 'extras');
  walk(world, 'world');
  HORSE_FRAMES.forEach((f, i) => out.push([`horse[${i}]`, f]));
  return out;
}

describe('every shipped sprite grid', () => {
  it('has uniform row width and only palette characters', () => {
    const grids = allGrids();
    expect(grids.length).toBeGreaterThan(30);
    for (const [name, rows] of grids) expect(validateGrid(rows, name), name).toEqual([]);
  });

  it('characters meet the minimum size and their bodies match the declared size', () => {
    for (const def of Object.values(CHARACTERS)) {
      expect(def.w).toBeGreaterThanOrEqual(24);
      expect(def.h).toBeGreaterThanOrEqual(32);
      expect(def.body.length).toBe(def.h);
      expect(def.body[0].length).toBe(def.w);
      expect(def.splitY).toBeGreaterThan(0);
      expect(def.splitY).toBeLessThan(def.h);
    }
  });

  it('horse frames share one size and actually differ', () => {
    expect(new Set(HORSE_FRAMES.map((f) => `${f.length}x${f[0].length}`)).size).toBe(1);
    expect(new Set(HORSE_FRAMES.map((f) => f.join('\n'))).size).toBe(HORSE_FRAMES.length);
  });

  it('coin and firefly frames share a size within their set', () => {
    for (const set of [props.COIN_FRAMES, props.FIREFLY_FRAMES]) {
      expect(new Set(set.map((f) => `${f.length}x${f[0].length}`)).size).toBe(1);
    }
  });
});
