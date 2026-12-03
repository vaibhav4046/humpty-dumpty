// Meadow (day) and night: the same landscape, two palettes. Layers are pre-rendered once per size;
// each frame only blits them with a little parallax and moves clouds, horse, stars, fireflies and grass.
import type { Rows } from '../grid';
import { mirrorRows, recolorRows } from '../grid';
import { hexOf } from '../palette';
import {
  BUSH,
  CLOUD_L,
  CLOUD_M,
  CLOUD_S,
  FIREFLY_FRAMES,
  FLOWER_R,
  FLOWER_Y,
  GRASS_0,
  GRASS_1,
  GRASS_2,
  HORSE_FRAMES,
  TREE,
  WALL_TILE,
} from '../sprites';
import { blit, blitSurface, blitTiled, compose, fill, paint, vignetteSurface } from './draw';
import type { Ctx, Pointer, SceneRenderer } from './draw';
import { bayer, hillY, mulberry32, skyKeyAt, wrap } from './math';
import type { HillSpec } from './math';

export type OutdoorMode = 'day' | 'night';

interface HillStyle {
  readonly fill: string;
  readonly edge: string;
  readonly shade: string;
}

interface Theme {
  readonly sky: readonly string[];
  readonly far: HillStyle;
  readonly mid: HillStyle;
  readonly ground: HillStyle;
  readonly recolor: Readonly<Record<string, string>>;
  readonly cloudRecolor: Readonly<Record<string, string>>;
}

const THEMES: Readonly<Record<OutdoorMode, Theme>> = {
  day: {
    sky: ['S', 's', 'w', 'c'],
    far: { fill: 'l', edge: 'w', shade: 'g' },
    mid: { fill: 'g', edge: 'l', shade: 'G' },
    ground: { fill: 'G', edge: 'g', shade: 'D' },
    recolor: {},
    cloudRecolor: {},
  },
  night: {
    sky: ['K', 'N', 'n', 'a'],
    far: { fill: 'n', edge: 'a', shade: 'N' },
    mid: { fill: 'D', edge: 'G', shade: 'K' },
    ground: { fill: 'D', edge: 'G', shade: 'K' },
    recolor: { g: 'G', l: 'g', G: 'D', D: 'K', r: 'R', R: 'u', o: 'r', b: 'B', h: 'e', e: 'E', E: 'm', y: 'Y', w: 'e', c: 'E', B: 'u', C: 'B', Y: 'B' },
    cloudRecolor: { h: 'm', e: 'n', E: 'N' },
  },
};

const WALL_H = WALL_TILE.length;
const HORSE_START_MS = 4000;
const HORSE_CYCLE_MS = 45000;
const HORSE_SPEED = 20; // logical px per second

function hillLayer(w: number, h: number, spec: HillSpec, st: HillStyle, fade: number): ReturnType<typeof paint> {
  return paint(w, h, (x, y) => {
    const top = hillY(x, w, spec);
    if (y < top) return null;
    const d = y - top;
    if (d === 0) return st.edge;
    if (d < 3 && (x + y) % 2 === 0) return st.edge;
    if (d > fade && bayer(x, y) < Math.min(0.85, (d - fade) / 34)) return st.shade;
    return st.fill;
  });
}

interface Cloud {
  readonly rows: Rows;
  readonly x0: number;
  readonly y: number;
  readonly speed: number;
  readonly depth: number;
}

interface Star {
  readonly x: number;
  readonly y: number;
  readonly big: boolean;
  readonly phase: number;
}

interface Tuft {
  readonly frames: readonly [Rows, Rows];
  readonly x: number;
  readonly y: number;
  readonly phase: number;
}

function discLayer(size: number, r: number, body: string, light: string, halo: string, haloR: number): ReturnType<typeof paint> {
  const c = size / 2;
  return paint(size, size, (x, y) => {
    const d = Math.hypot(x + 0.5 - c, y + 0.5 - c);
    if (d <= r) return Math.hypot(x + 0.5 - c + 3, y + 0.5 - c + 3) < r * 0.45 ? light : body;
    if (d <= haloR && bayer(x, y) < ((haloR - d) / (haloR - r)) * 0.55) return halo;
    return null;
  });
}

export function createOutdoorScene(mode: OutdoorMode, w: number, h: number): SceneRenderer {
  const theme = THEMES[mode];
  const night = mode === 'night';
  const rnd = mulberry32(night ? 4242 : 1337);
  const wallTop = h - 40;
  const skyEnd = h - 62;
  const tint = (rows: Rows): Rows => (night ? recolorRows(rows, theme.recolor) : rows);

  const sky = paint(w, h, (x, y) => skyKeyAt(x, y, skyEnd, theme.sky));
  const farSpec: HillSpec = { base: h - 86, amp: 10, k1: 2, k2: 5, phase: 0.8 };
  const midSpec: HillSpec = { base: h - 60, amp: 7, k1: 3, k2: 7, phase: 2.1 };
  const far = hillLayer(w, h, farSpec, theme.far, 6);
  const midBase = hillLayer(w, h, midSpec, theme.mid, 14);

  const tree = tint(TREE);
  const bush = tint(BUSH);
  const mid = compose(w, h, (ctx) => {
    ctx.drawImage(midBase, 0, 0);
    const trees = Math.max(3, Math.round(w / 64));
    for (let i = 0; i < trees; i++) {
      const x = Math.round(24 + ((w - 48) * (i + 0.15 + rnd() * 0.7)) / trees);
      const y = hillY(x, w, midSpec) + 4;
      blit(ctx, i % 3 === 1 ? bush : tree, i % 3 === 1 ? x - 9 : x - 15, i % 3 === 1 ? y - 10 : y - 39);
    }
  });

  const stripW = Math.ceil(w / WALL_TILE[0].length) * WALL_TILE[0].length;
  const wallRows = tint(WALL_TILE);
  const g = theme.ground;
  const groundPaint = paint(stripW, h - wallTop, (x, y) => {
    const d = y - WALL_H;
    if (d < 0) return null;
    if (d === 0) return g.edge;
    if (d < 3 && (x + y) % 2 === 0) return g.edge;
    return d > 8 && bayer(x, y) < (d - 8) / 18 ? g.shade : g.fill;
  });
  const wallStrip = compose(stripW, h - wallTop, (ctx) => {
    ctx.drawImage(groundPaint, 0, 0);
    for (let x = 0; x < stripW; x += wallRows[0].length) blit(ctx, wallRows, x, 0);
  });

  const cloudSets: Rows[] = [CLOUD_L, CLOUD_M, CLOUD_S].map((r) => (night ? recolorRows(r, theme.cloudRecolor) : r));
  const clouds: Cloud[] = Array.from({ length: Math.max(4, Math.round(w / 80)) }, (_, i) => {
    const rows = cloudSets[i % 3];
    return { rows, x0: rnd() * (w + 60), y: 6 + rnd() * Math.max(10, skyEnd * 0.5), speed: 3 + rnd() * 7 + (2 - (i % 3)) * 2, depth: 1 + (i % 3) };
  });

  const bodyPos = { x: w * (night ? 0.76 : 0.8) - 16, y: Math.max(8, skyEnd * 0.2) };
  const celestial = night ? discLayer(40, 8, 'w', 'h', 'a', 19) : discLayer(40, 9, 'y', 'w', 'w', 19);

  const stars: Star[] = night
    ? Array.from({ length: Math.round((w * skyEnd) / 300) }, (_, i) => ({ x: Math.floor(rnd() * w), y: Math.floor(rnd() * skyEnd * 0.85), big: i % 11 === 0, phase: rnd() * 6 }))
    : [];

  const horse = HORSE_FRAMES.map(tint);
  const grass: Rows[] = [GRASS_0, GRASS_1, GRASS_2, FLOWER_R, FLOWER_Y].map(tint);
  const tufts: Tuft[] = [];
  for (let x = 2; x < w; x += 8 + Math.floor(rnd() * 6)) {
    const pick = rnd() < 0.18 ? 3 + Math.floor(rnd() * 2) : Math.floor(rnd() * 3);
    const rows = grass[pick];
    tufts.push({ frames: [rows, mirrorRows(rows)], x, y: wallTop + WALL_H - 3 + Math.floor(rnd() * (h - wallTop - WALL_H)), phase: Math.floor(rnd() * 2) });
  }
  tufts.sort((a, b) => a.y - b.y);

  const flies = night
    ? Array.from({ length: 16 }, () => ({ x: rnd() * w, y: h - 95 + rnd() * 70, ax: 6 + rnd() * 14, ay: 3 + rnd() * 8, sp: 0.4 + rnd() * 0.7, ph: rnd() * 6.28 }))
    : [];
  const vignette = vignetteSurface(w, h);
  const starHex = { w: hexOf('w'), e: hexOf('E'), y: hexOf('y') };

  const drawStars = (ctx: Ctx, t: number, shift: number): void => {
    for (const s of stars) {
      const x = wrap(s.x + shift, 0, w);
      const lit = s.big ? Math.sin(t / 700 + s.phase) > -0.2 : true;
      if (s.big) {
        if (!lit) continue;
        fill(ctx, starHex.y, x - 1, s.y, 3, 1);
        fill(ctx, starHex.y, x, s.y - 1, 1, 3);
      } else {
        const dim = Math.sin(t / 900 + s.phase) < -0.6;
        fill(ctx, dim ? starHex.e : starHex.w, x, s.y, 1, 1);
      }
    }
  };

  const drawHorse = (ctx: Ctx, t: number, shift: number): void => {
    const local = (t - HORSE_START_MS) % HORSE_CYCLE_MS;
    const travel = ((w + 90) / HORSE_SPEED) * 1000;
    if (t < HORSE_START_MS || local < 0 || local > travel) return;
    blit(ctx, horse[Math.floor(local / 140) % horse.length], -45 + (local * HORSE_SPEED) / 1000 + shift, wallTop - 20);
  };

  const drawFlies = (ctx: Ctx, t: number, shift: number): void => {
    flies.forEach((f, i) => {
      const a = (t / 1000) * f.sp + f.ph;
      const glow = [0, 1, 2, 1][Math.floor(t / 220 + i * 1.7) % 4];
      blit(ctx, FIREFLY_FRAMES[glow], f.x + Math.sin(a) * f.ax + shift - 2, f.y + Math.cos(a * 1.3) * f.ay - 2);
    });
  };

  return {
    draw(ctx: Ctx, t: number, p: Pointer): void {
      const sx = Math.round(p.x);
      blitSurface(ctx, sky, 0, 0);
      blitSurface(ctx, celestial, bodyPos.x - sx, bodyPos.y);
      drawStars(ctx, t, -sx);
      for (const c of clouds) {
        const span = w + c.rows[0].length + 8;
        blit(ctx, c.rows, wrap(c.x0 + (c.speed * t) / 1000 - p.x * c.depth, -c.rows[0].length, span), c.y);
      }
      blitTiled(ctx, far, p.x * 2, w);
      blitTiled(ctx, mid, p.x * 4, w);
      drawHorse(ctx, t, -p.x * 4);
      blitTiled(ctx, wallStrip, p.x * 7, w, wallTop);
      for (const tf of tufts) blit(ctx, tf.frames[(Math.floor(t / 550) + tf.phase) % 2], wrap(tf.x - p.x * 8, -8, w + 8), tf.y);
      if (night) drawFlies(ctx, t, -p.x * 5);
      blitSurface(ctx, vignette, 0, 0);
    },
  };
}
