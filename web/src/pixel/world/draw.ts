// Canvas helpers shared by scenes: per-pixel painting to offscreen surfaces, blitting grids.
import { canvasOf, ctx2d, makeSurface } from '../grid';
import type { Rows, Surface } from '../grid';
import { PALETTE, PALETTE_RGB } from '../palette';
import { vignetteAt, bayer } from './math';

export type Ctx = CanvasRenderingContext2D;

/** Build an offscreen surface by asking `pick` for a palette key (or null = transparent) per pixel. */
export function paint(w: number, h: number, pick: (x: number, y: number) => string | null): Surface {
  const surface = makeSurface(w, h);
  const ctx = ctx2d(surface);
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const key = pick(x, y);
      const rgb = key ? PALETTE_RGB.get(key) : undefined;
      if (!rgb) continue;
      const i = (y * w + x) * 4;
      img.data[i] = rgb[0];
      img.data[i + 1] = rgb[1];
      img.data[i + 2] = rgb[2];
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return surface;
}

/** Draw into a fresh surface with a normal 2D context (for rects and stamped grids). */
export function compose(w: number, h: number, fn: (ctx: Ctx) => void): Surface {
  const surface = makeSurface(w, h);
  fn(ctx2d(surface));
  return surface;
}

export function blit(ctx: Ctx, rows: Rows, x: number, y: number): void {
  ctx.drawImage(canvasOf(rows), Math.round(x), Math.round(y));
}

export function blitSurface(ctx: Ctx, s: Surface, x: number, y: number): void {
  ctx.drawImage(s, Math.round(x), Math.round(y));
}

/** Draw a layer that tiles horizontally with period equal to its width, shifted by `offset` px. */
export function blitTiled(ctx: Ctx, s: Surface, offset: number, viewW: number, y = 0): void {
  const period = s.width;
  let x = -(((Math.round(offset) % period) + period) % period);
  for (; x < viewW; x += period) ctx.drawImage(s, x, y);
}

export const HEX: Readonly<Record<string, string>> = Object.fromEntries(PALETTE.map((p) => [p.key, p.hex]));

/** Fill a rect with a palette key. */
export function rect(ctx: Ctx, key: string, x: number, y: number, w: number, h: number): void {
  ctx.fillStyle = HEX[key];
  ctx.fillRect(Math.round(x), Math.round(y), w, h);
}

export function fill(ctx: Ctx, color: string, x: number, y: number, w: number, h: number): void {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), w, h);
}

/** Dithered corner darkening, pre-rendered once per size. Opaque ink pixels only, so the scene stays inside the palette. */
export function vignetteSurface(w: number, h: number): Surface {
  const surface = makeSurface(w, h);
  const ctx = ctx2d(surface);
  const img = ctx.createImageData(w, h);
  const rgb = PALETTE_RGB.get('K') ?? [0, 0, 0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (vignetteAt(x, y, w, h) * 0.2 <= bayer(x, y)) continue;
      const i = (y * w + x) * 4;
      img.data[i] = rgb[0];
      img.data[i + 1] = rgb[1];
      img.data[i + 2] = rgb[2];
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return surface;
}

export interface Pointer {
  /** -1..1, smoothed. */
  readonly x: number;
  readonly y: number;
}

export interface SceneRenderer {
  draw(ctx: Ctx, tMs: number, pointer: Pointer): void;
}
