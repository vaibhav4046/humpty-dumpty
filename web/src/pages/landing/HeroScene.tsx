import { useEffect, useRef } from 'react';
import { ctx2d, drawRows, makeSurface } from '../../pixel/grid';
import type { Surface } from '../../pixel/grid';
import { useFrameLoop, useReducedMotion } from '../../pixel/hooks';
import { hexOf } from '../../pixel/palette';
import { BUSH, CHARACTERS, CLOUD_M, CLOUD_S, ENVELOPE, FLOWER_R, GRASS_0, PAD, SPARKLE_L, SPARKLE_S, SPRITE_FPS, TREE, WALL_TILE, canvasSize, computeFrame, renderFrame } from '../../pixel/sprites';
import type { FrameSpec } from '../../pixel/sprites';
import type { Who } from '../../pixel/sprites';

export type HeroVariant = 'night' | 'day';

/** Logical size of each scene. Shown at 4x on a 1000px column. */
export const SCENE_W = 250;
export const SCENE_H: Record<HeroVariant, number> = { night: 155, day: 160 };

type Ctx = CanvasRenderingContext2D;

function rect(x: Ctx, key: string, a: number, b: number, w: number, h: number): void {
  x.fillStyle = hexOf(key);
  x.fillRect(a, b, w, h);
}

function dith(x: Ctx, key: string, a: number, b: number, w: number, h: number, phase = 0): void {
  x.fillStyle = hexOf(key);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (((i + j + phase) & 1) === 0) x.fillRect(a + i, b + j, 1, 1);
}

function disc(x: Ctx, key: string, cx: number, cy: number, r: number): void {
  x.fillStyle = hexOf(key);
  for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (i * i + j * j <= r * r + r * 0.6) x.fillRect(cx + i, cy + j, 1, 1);
}

/** Tiny deterministic generator so the skyline and stars are the same on every visit. */
function seeded(n: number): () => number {
  let s = n >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Everything that does not move: wall, window with moon and skyline, desk, lamp glow. */
export function drawNightBackdrop(x: Ctx): void {
  const W = SCENE_W;
  const H = SCENE_H.night;
  const r = seeded(5);
  rect(x, 'N', 0, 0, W, H);
  dith(x, 'n', 0, 40, W, 52);
  rect(x, 'k', 0, 92, W, 2);
  rect(x, 'B', 0, 94, W, 3);
  rect(x, 'u', 0, 97, W, H - 97);
  for (let y = 97; y < H; y += 10) {
    rect(x, 'K', 0, y, W, 1);
    for (let px = (((y - 97) / 10) % 2) * 17 + 6; px < W; px += 34) rect(x, 'K', px, y, 1, 10);
  }
  const wx = 146;
  const wy = 4;
  const ww = 76;
  const wh = 48;
  rect(x, 'k', wx - 3, wy - 3, ww + 6, wh + 6);
  rect(x, 'B', wx - 2, wy - 2, ww + 4, wh + 4);
  rect(x, 'K', wx, wy, ww, wh);
  rect(x, 'N', wx, wy + 14, ww, wh - 14);
  dith(x, 'n', wx, wy + 28, ww, wh - 28);
  for (let s = 0; s < 24; s++) rect(x, s % 4 === 0 ? 'h' : 'y', wx + 2 + Math.floor(r() * (ww - 4)), wy + 1 + Math.floor(r() * 26), 1, 1);
  disc(x, 'w', wx + 58, wy + 13, 6);
  disc(x, 'N', wx + 61, wy + 11, 5);
  let bx = wx;
  while (bx < wx + ww) {
    const bw = Math.min(5 + Math.floor(r() * 6), wx + ww - bx);
    const bh = 8 + Math.floor(r() * 16);
    rect(x, 'K', bx, wy + wh - bh, bw, bh);
    for (let q = 0; q < bh / 4; q++) if (r() > 0.5) rect(x, 'Y', bx + 1 + Math.floor(r() * Math.max(1, bw - 2)), wy + wh - bh + 2 + q * 4, 1, 1);
    bx += bw + 1;
  }
  rect(x, 'B', wx + ww / 2 - 1, wy, 2, wh);
  rect(x, 'B', wx, wy + wh / 2 - 1, ww, 2);
  rect(x, 'b', wx - 6, wy + wh + 3, ww + 12, 3);
  rect(x, 'B', wx - 6, wy + wh + 6, ww + 12, 1);
  dith(x, 'Y', 182, 66, 26, 18, 0);
  dith(x, 'y', 187, 68, 16, 14, 1);
}

/** Desk, laptop and lamp: drawn after the eggs so it covers their feet. */
function drawDeskFront(x: Ctx): void {
  // desk, laptop, lamp
  rect(x, 'k', 132, 84, 118, 2);
  rect(x, 'b', 132, 86, 118, 2);
  rect(x, 'B', 132, 88, 118, 4);
  rect(x, 'k', 132, 92, 118, 1);
  rect(x, 'B', 132, 93, 118, 9);
  rect(x, 'u', 134, 95, 50, 5);
  rect(x, 'u', 190, 95, 56, 5);
  rect(x, 'k', 132, 102, 118, 1);
  rect(x, 'K', 132, 103, 118, 2);
  rect(x, 'k', 152, 76, 16, 10);
  rect(x, 'm', 153, 77, 14, 8);
  rect(x, 'E', 156, 80, 6, 1);
  rect(x, 'k', 190, 81, 12, 3);
  rect(x, 'Y', 195, 68, 2, 13);
  rect(x, 'k', 188, 62, 16, 2);
  rect(x, 'y', 189, 64, 14, 5);
  rect(x, 'Y', 189, 69, 14, 1);
  rect(x, 'k', 188, 70, 16, 1);
}

/** Daylight twin of the scene: Humpty on the nursery wall, Dumpty on the lawn, apple tree behind. */
export function drawMeadowBackdrop(x: Ctx): void {
  const W = SCENE_W;
  const H = SCENE_H.day;
  rect(x, 'S', 0, 0, W, H);
  rect(x, 's', 0, 40, W, 60);
  dith(x, 'S', 0, 36, W, 8);
  drawRows(x, CLOUD_M, 138, 6, 1);
  drawRows(x, CLOUD_S, 208, 22, 1);
  drawRows(x, CLOUD_S, 100, 30, 1);
  for (let i = 0; i < W; i++) {
    const y = 88 + Math.round(5 * Math.sin(i / 15) + 2 * Math.sin(i / 6));
    rect(x, 'G', i, y, 1, H - y);
  }
  drawRows(x, TREE, 142, 58, 1);
  drawRows(x, BUSH, 228, 88, 1);
  for (let t = 96; t < W; t += 16) drawRows(x, WALL_TILE, t, 100, 1);
  rect(x, 'g', 0, 119, W, H - 119);
  dith(x, 'l', 0, 119, W, H - 119, 1);
  for (let gy = 124; gy < H; gy += 9) dith(x, 'G', 0, gy, W, 1, gy);
  const r = seeded(11);
  for (let k = 0; k < 22; k++) {
    const gx = Math.floor(r() * W);
    const gy = 121 + Math.floor(r() * (H - 128));
    drawRows(x, k % 5 === 0 ? FLOWER_R : GRASS_0, gx, gy, 1);
  }
}

const BLINK_OFFSET: Record<Who, number> = { humpty: 0, dumpty: 1300 };
const BOB = [0, -1, 0, 1] as const;
const NO_TWEAK = (s: FrameSpec): FrameSpec => s;
/** Daylight Humpty waves with a grin. */
const WAVE = (s: FrameSpec): FrameSpec => ({ ...s, arms: 'up', mouth: 'grin' });

function makeActor(who: Who, tweak: (s: FrameSpec) => FrameSpec = NO_TWEAK): (t: number, still: boolean) => Surface {
  const def = CHARACTERS[who];
  const { width, height } = canvasSize(def, 1);
  const tmp = makeSurface(width, height);
  const tctx = ctx2d(tmp);
  return (t, still) => {
    const spec = computeFrame({ state: 'idle', t, defaultBrows: def.defaultBrows, blinkOffset: BLINK_OFFSET[who], still });
    renderFrame(tctx, def, tweak(spec), 1);
    return tmp;
  };
}

type Actor = (t: number, still: boolean) => Surface;
interface Parts { bg: Surface; humpty: Actor; dumpty: Actor }

/** Dumpty faces left: mirror around his body box. */
function drawFlipped(x: Ctx, src: Surface, bodyX: number, bodyY: number): void {
  x.save();
  x.translate(bodyX + CHARACTERS.dumpty.w, bodyY - PAD.t);
  x.scale(-1, 1);
  x.drawImage(src, -PAD.l, 0);
  x.restore();
}

function paintNight(x: Ctx, p: Parts, t: number, reduced: boolean): void {
  x.drawImage(p.bg, 0, 0);
  x.drawImage(p.humpty(t, reduced), 152 - PAD.l, 54 - PAD.t);
  drawFlipped(x, p.dumpty(t, reduced), 216, 46);
  const bob = reduced ? 0 : BOB[Math.floor(t / 250) % 4];
  drawRows(x, ENVELOPE, 189, 38 + bob, 1);
  drawRows(x, SPARKLE_L, 181, 32, 1);
  drawRows(x, SPARKLE_S, 206, 44, 1);
  drawRows(x, SPARKLE_S, 184, 50, 1);
  drawDeskFront(x); // after the eggs, so the desk covers their feet
}

function paintDay(x: Ctx, p: Parts, t: number, reduced: boolean): void {
  x.drawImage(p.bg, 0, 0);
  x.drawImage(p.humpty(t, reduced), 176 - PAD.l, 68 - PAD.t);
  drawFlipped(x, p.dumpty(t, reduced), 204, 110);
}

function buildParts(variant: HeroVariant): Parts {
  const bg = makeSurface(SCENE_W, SCENE_H[variant]);
  if (variant === 'night') drawNightBackdrop(ctx2d(bg));
  else drawMeadowBackdrop(ctx2d(bg));
  return { bg, humpty: makeActor('humpty', variant === 'day' ? WAVE : NO_TWEAK), dumpty: makeActor('dumpty') };
}

/** The hero picture. The backdrop is painted once per variant; the eggs blink at the sprite frame rate. */
export function HeroScene({ variant, label }: { variant: HeroVariant; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  const parts = useRef<Parts | null>(null);

  const draw = (t: number) => {
    const canvas = ref.current;
    if (!canvas) return;
    parts.current ??= buildParts(variant);
    (variant === 'night' ? paintNight : paintDay)(ctx2d(canvas), parts.current, t, reduced);
  };

  // Resizing a canvas wipes it and the backdrop differs per variant, so rebuild and repaint on change.
  useEffect(() => {
    parts.current = null;
    draw(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variant, reduced]);
  useFrameLoop(draw, SPRITE_FPS, !reduced);

  return <canvas ref={ref} className="night__scene" width={SCENE_W} height={SCENE_H[variant]} role="img" aria-label={label} />;
}
