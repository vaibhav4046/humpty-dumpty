// Pure helpers for the world renderer: sizing, ordered dithering, hill profiles, seeded randomness.

export const BASE_W = 320;
export const BASE_H = 180;

export interface WorldSize {
  /** Device pixels per logical pixel (always an integer, so pixels stay square and crisp). */
  readonly deviceScale: number;
  /** CSS pixels per logical pixel (deviceScale / dpr). */
  readonly cssScale: number;
  /** Logical canvas size; always covers the viewport. */
  readonly w: number;
  readonly h: number;
}

/**
 * Pick an integer device-pixel scale so a 320x180 world fills the viewport, then size the logical
 * canvas to cover it exactly. Narrow viewports (phones) target ~200 logical px across instead.
 */
export function worldSize(vw: number, vh: number, dpr = 1): WorldSize {
  const ratio = dpr > 0 ? dpr : 1;
  const narrow = vw < 640;
  const fit = narrow ? (vw * ratio) / 200 : Math.min((vw * ratio) / BASE_W, (vh * ratio) / BASE_H);
  const deviceScale = Math.max(1, Math.floor(fit));
  const cssScale = deviceScale / ratio;
  return {
    deviceScale,
    cssScale,
    w: Math.max(1, Math.ceil(vw / cssScale)),
    h: Math.max(1, Math.ceil(vh / cssScale)),
  };
}

/** 4x4 Bayer matrix, values 0..15. */
export const BAYER4: readonly (readonly number[])[] = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

/** Ordered-dither threshold in (0,1) for a pixel. */
export function bayer(x: number, y: number): number {
  return (BAYER4[y & 3][x & 3] + 0.5) / 16;
}

/**
 * Colour key at row y of a vertical gradient from keys[0] (y=0) to keys[last] (y=end), blending
 * neighbouring colours with ordered dithering so only palette colours are ever produced.
 */
export function skyKeyAt(x: number, y: number, end: number, keys: readonly string[]): string {
  if (keys.length === 1 || end <= 0) return keys[0];
  const t = Math.min(1, Math.max(0, y / end)) * (keys.length - 1);
  const i = Math.min(keys.length - 2, Math.floor(t));
  const f = t - i;
  return f > bayer(x, y) ? keys[i + 1] : keys[i];
}

export interface HillSpec {
  /** Surface y of the hill at its average. */
  readonly base: number;
  readonly amp: number;
  /** Integer wave counts across the period so the layer tiles seamlessly. */
  readonly k1: number;
  readonly k2: number;
  readonly phase: number;
}

/** Hill top y for column x on a layer of width `period`. Periodic: hillY(0) === hillY(period). */
export function hillY(x: number, period: number, s: HillSpec): number {
  const a = (x / period) * Math.PI * 2;
  return Math.round(s.base + s.amp * (0.65 * Math.sin(a * s.k1 + s.phase) + 0.35 * Math.sin(a * s.k2 + s.phase * 2.3)));
}

/** Small deterministic PRNG so scenes look identical every load. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Wrap `v` into [min, min+span). */
export function wrap(v: number, min: number, span: number): number {
  return ((((v - min) % span) + span) % span) + min;
}

/** 0..1 vignette strength for a pixel: 0 in the middle, rising toward the corners. */
export function vignetteAt(x: number, y: number, w: number, h: number): number {
  const nx = (x + 0.5) / w - 0.5;
  const ny = (y + 0.5) / h - 0.5;
  const d = Math.sqrt(nx * nx * 1.1 + ny * ny * 1.5) / 0.75;
  return Math.min(1, Math.max(0, (d - 0.5) / 0.5)) ** 1.6;
}
