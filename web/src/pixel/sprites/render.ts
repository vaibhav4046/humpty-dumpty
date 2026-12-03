import { drawRows, drawSlice } from '../grid';
import type { FrameSpec } from './animate';
import { BUBBLE, BUBBLE_DOT_X, BUBBLE_DOT_Y, DOT, SPARKLE_L, SPARKLE_S, WAVES, ZEE } from './extras';
import { BROWS, CHEEK, CHEEK_BIG, EYES, MOUTHS } from './faces';
import type { Bitmap } from './faces';
import type { CharacterDef, Layer } from './types';

/** Transparent margin (logical px) around a character for bubbles, jumps and sparkles. */
export const PAD = { l: 8, r: 12, t: 14, b: 2 } as const;
const BROW = ['uuu'];
const WAVE_OFFSETS: readonly (readonly [number, number])[] = [
  [0, -2],
  [3, -3],
  [7, -4],
];

export function canvasSize(def: CharacterDef, scale: number): { width: number; height: number } {
  return { width: (def.w + PAD.l + PAD.r) * scale, height: (def.h + PAD.t + PAD.b) * scale };
}

function bitmap(ctx: CanvasRenderingContext2D, b: Bitmap, x: number, y: number, s: number): void {
  drawRows(ctx, b.rows, x + b.dx, y + b.dy, s);
}

function layer(ctx: CanvasRenderingContext2D, l: Layer, ox: number, oy: number, s: number): void {
  drawRows(ctx, l.rows, ox + l.x, oy + l.y, s);
}

function drawBody(ctx: CanvasRenderingContext2D, def: CharacterDef, spec: FrameSpec, ox: number, oy: number, s: number): void {
  if (!spec.stretch) {
    drawRows(ctx, def.body, ox, oy, s);
    return;
  }
  const split = def.splitY;
  drawSlice(ctx, def.body, 0, split, ox, oy - 1, s);
  drawSlice(ctx, def.body, split, 1, ox, oy + split - 1, s); // repeat one row to fill the gap
  drawSlice(ctx, def.body, split, def.h - split, ox, oy + split, s);
}

function sparkleSpots(w: number): readonly (readonly [number, number])[] {
  return [
    [-6, 6],
    [w + 2, 4],
    [-5, 20],
    [w + 3, 18],
    [Math.floor(w / 2), -7],
  ];
}

function drawExtras(ctx: CanvasRenderingContext2D, def: CharacterDef, spec: FrameSpec, s: number): void {
  for (const ex of spec.extras) {
    if (ex.kind === 'bubble') {
      const bx = PAD.l + def.bubble.x;
      const by = PAD.t + def.bubble.y;
      drawRows(ctx, BUBBLE, bx, by, s);
      for (let i = 0; i < ex.dots; i++) drawRows(ctx, DOT, bx + BUBBLE_DOT_X[i], by + BUBBLE_DOT_Y, s);
    } else if (ex.kind === 'waves') {
      const x = PAD.l + def.waves.x;
      // far arc first, so the wave appears to travel toward the face
      for (let i = 0; i < ex.count; i++) {
        const idx = 2 - i;
        drawRows(ctx, WAVES[idx], x + WAVE_OFFSETS[idx][0] - 1, PAD.t + def.waves.y + WAVE_OFFSETS[idx][1] - 1, s);
      }
    } else if (ex.kind === 'sparkle') {
      const spots = sparkleSpots(def.w);
      for (let i = 0; i < 3; i++) {
        const [sx, sy] = spots[(ex.phase + i * 2) % spots.length];
        const big = (ex.phase + i) % 2 === 0;
        drawRows(ctx, big ? SPARKLE_L : SPARKLE_S, PAD.l + sx, PAD.t + sy, s);
      }
    } else {
      const spots = [
        [def.w - 3, 0],
        [def.w + 1, -5],
        [def.w + 3, -12],
      ] as const;
      for (let i = 0; i < ex.count; i++) drawRows(ctx, ZEE[i], PAD.l + spots[i][0], PAD.t + spots[i][1], s);
    }
  }
}

/** Compose one frame of a character onto `ctx`. The canvas must be canvasSize(def, scale). */
export function renderFrame(ctx: CanvasRenderingContext2D, def: CharacterDef, spec: FrameSpec, scale: number): void {
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  const ox = PAD.l + spec.dx;
  const oy = PAD.t + spec.dy;
  const fy = oy - spec.stretch; // everything above the split rides up with the stretch
  drawBody(ctx, def, spec, ox, oy, scale);
  const cheek = spec.bigCheeks ? CHEEK_BIG : CHEEK;
  for (const c of def.cheeks) drawRows(ctx, cheek, ox + c.x, fy + c.y, scale);
  const eye = EYES[spec.eyes];
  bitmap(ctx, eye, ox + def.eyeL.x, fy + def.eyeL.y, scale);
  bitmap(ctx, eye, ox + def.eyeR.x, fy + def.eyeR.y, scale);
  const brows = BROWS[spec.brows];
  if (brows) {
    drawRows(ctx, BROW, ox + def.eyeL.x, fy + def.eyeL.y + brows[0], scale);
    drawRows(ctx, BROW, ox + def.eyeR.x, fy + def.eyeR.y + brows[1], scale);
  }
  bitmap(ctx, MOUTHS[spec.mouth], ox + def.mouth.x, fy + def.mouth.y, scale);
  for (const l of def.statics) layer(ctx, l, ox, fy, scale);
  for (const l of def.arms[spec.arms]) layer(ctx, l, ox, fy, scale);
  drawExtras(ctx, def, spec, scale);
}
