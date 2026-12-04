import { useEffect, useRef } from 'react';
import { ctx2d, drawRows, makeSurface } from '../../pixel/grid';
import type { Surface } from '../../pixel/grid';
import { useFrameLoop, useReducedMotion } from '../../pixel/hooks';
import { hexOf } from '../../pixel/palette';
import { CHARACTERS, ENVELOPE, PAD, SPARKLE_L, SPARKLE_S, SPRITE_FPS, canvasSize, computeFrame, renderFrame } from '../../pixel/sprites';
import type { Who } from '../../pixel/sprites';

/** Logical size of the scene. Shown at 4x on a 1000px column. */
export const SCENE_W = 250;
export const SCENE_H = 155;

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
  const H = SCENE_H;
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

const BLINK_OFFSET: Record<Who, number> = { humpty: 0, dumpty: 1300 };
const BOB = [0, -1, 0, 1] as const;

function makeActor(who: Who): { tmp: Surface; draw: (t: number, still: boolean) => Surface } {
  const def = CHARACTERS[who];
  const { width, height } = canvasSize(def, 1);
  const tmp = makeSurface(width, height);
  const tctx = ctx2d(tmp);
  return {
    tmp,
    draw: (t, still) => {
      renderFrame(tctx, def, computeFrame({ state: 'idle', t, defaultBrows: def.defaultBrows, blinkOffset: BLINK_OFFSET[who], still }), 1);
      return tmp;
    },
  };
}

/** Night office: backdrop is painted once, the two eggs blink and the envelope bobs at the sprite frame rate. */
export function NightOfficeScene({ label }: { label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  const parts = useRef<{ bg: Surface; humpty: ReturnType<typeof makeActor>; dumpty: ReturnType<typeof makeActor> } | null>(null);

  const draw = (t: number) => {
    const canvas = ref.current;
    if (!canvas) return;
    if (!parts.current) {
      const bg = makeSurface(SCENE_W, SCENE_H);
      drawNightBackdrop(ctx2d(bg));
      parts.current = { bg, humpty: makeActor('humpty'), dumpty: makeActor('dumpty') };
    }
    const { bg, humpty, dumpty } = parts.current;
    const x = ctx2d(canvas);
    x.drawImage(bg, 0, 0);
    x.drawImage(humpty.draw(t, reduced), 152 - PAD.l, 54 - PAD.t);
    // Dumpty faces left: mirror around his body box.
    x.save();
    x.translate(216 + CHARACTERS.dumpty.w, 46 - PAD.t);
    x.scale(-1, 1);
    x.drawImage(dumpty.draw(t, reduced), -PAD.l, 0);
    x.restore();
    const bob = reduced ? 0 : BOB[Math.floor(t / 250) % 4];
    drawRows(x, ENVELOPE, 189, 38 + bob, 1);
    drawRows(x, SPARKLE_L, 181, 32, 1);
    drawRows(x, SPARKLE_S, 206, 44, 1);
    drawRows(x, SPARKLE_S, 184, 50, 1);
    drawDeskFront(x);
  };

  useEffect(() => {
    draw(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced]);
  useFrameLoop(draw, SPRITE_FPS, !reduced);

  return <canvas ref={ref} className="night__scene" width={SCENE_W} height={SCENE_H} role="img" aria-label={label} />;
}
