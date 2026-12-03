// Palette-indexed string grids: validate, parse, transform, and render to cached offscreen canvases.
import { PALETTE_RGB, TRANSPARENT } from './palette';

export type Rows = readonly string[];

export interface ParsedGrid {
  readonly w: number;
  readonly h: number;
  /** Row-major palette keys; TRANSPARENT for empty cells. */
  readonly cells: readonly string[];
}

/** Returns a list of human-readable problems (empty = valid). */
export function validateGrid(rows: Rows, name = 'grid'): string[] {
  const problems: string[] = [];
  if (rows.length === 0) return [`${name}: no rows`];
  const w = rows[0].length;
  if (w === 0) problems.push(`${name}: first row is empty`);
  rows.forEach((row, y) => {
    if (row.length !== w) problems.push(`${name}: row ${y} has width ${row.length}, expected ${w}`);
    [...row].forEach((ch, x) => {
      if (ch !== TRANSPARENT && !PALETTE_RGB.has(ch)) problems.push(`${name}: unknown char "${ch}" at ${x},${y}`);
    });
  });
  return problems;
}

export function parseGrid(rows: Rows, name = 'grid'): ParsedGrid {
  const problems = validateGrid(rows, name);
  if (problems.length > 0) throw new Error(problems.slice(0, 5).join('; '));
  return { w: rows[0].length, h: rows.length, cells: rows.flatMap((r) => [...r]) };
}

export function mirrorRows(rows: Rows): string[] {
  return rows.map((r) => [...r].reverse().join(''));
}

/** Swap palette keys, e.g. recolorRows(tree, { g: 'G', l: 'g' }) for a night version. */
export function recolorRows(rows: Rows, map: Readonly<Record<string, string>>): string[] {
  return rows.map((r) => [...r].map((c) => map[c] ?? c).join(''));
}

/** Pad with one transparent pixel on every side and fill the ring around opaque cells with `ch`. */
export function autoOutline(rows: Rows, ch = 'k'): string[] {
  const w = rows[0].length + 2;
  const h = rows.length + 2;
  const solid = (x: number, y: number) => y >= 1 && y <= rows.length && x >= 1 && x <= rows[0].length && rows[y - 1][x - 1] !== TRANSPARENT;
  const out: string[] = [];
  for (let y = 0; y < h; y++) {
    let line = '';
    for (let x = 0; x < w; x++) {
      if (solid(x, y)) line += rows[y - 1][x - 1];
      else if (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1)) line += ch;
      else line += TRANSPARENT;
    }
    out.push(line);
  }
  return out;
}

/** Fill an RGBA buffer from a parsed grid. Pure: used by the canvas path and by tests. */
export function gridToRgba(grid: ParsedGrid): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(grid.w * grid.h * 4);
  grid.cells.forEach((ch, i) => {
    const rgb = PALETTE_RGB.get(ch);
    if (!rgb) return;
    buf[i * 4] = rgb[0];
    buf[i * 4 + 1] = rgb[1];
    buf[i * 4 + 2] = rgb[2];
    buf[i * 4 + 3] = 255;
  });
  return buf;
}

export type Surface = HTMLCanvasElement | OffscreenCanvas;

export function makeSurface(w: number, h: number): Surface {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  return new OffscreenCanvas(w, h);
}

export function ctx2d(s: Surface): CanvasRenderingContext2D {
  const c = s.getContext('2d') as CanvasRenderingContext2D | null;
  if (!c) throw new Error('2D canvas context unavailable');
  c.imageSmoothingEnabled = false;
  return c;
}

const cache = new WeakMap<Rows, Surface>();

/** Render a grid to an offscreen canvas once; later calls with the same array return the cached surface. */
export function canvasOf(rows: Rows, name = 'grid'): Surface {
  const hit = cache.get(rows);
  if (hit) return hit;
  const parsed = parseGrid(rows, name);
  const surface = makeSurface(parsed.w, parsed.h);
  const ctx = ctx2d(surface);
  ctx.putImageData(new ImageData(gridToRgba(parsed) as Uint8ClampedArray<ArrayBuffer>, parsed.w, parsed.h), 0, 0);
  cache.set(rows, surface);
  return surface;
}

/** Draw a grid at logical (x, y), integer-scaled. */
export function drawRows(ctx: CanvasRenderingContext2D, rows: Rows, x: number, y: number, scale: number, name?: string): void {
  const src = canvasOf(rows, name);
  ctx.drawImage(src, 0, 0, src.width, src.height, Math.round(x) * scale, Math.round(y) * scale, src.width * scale, src.height * scale);
}

/** Draw only rows [sy, sy+sh) of a grid. Used for the breathing stretch. */
export function drawSlice(ctx: CanvasRenderingContext2D, rows: Rows, sy: number, sh: number, x: number, y: number, scale: number): void {
  const src = canvasOf(rows);
  ctx.drawImage(src, 0, sy, src.width, sh, Math.round(x) * scale, Math.round(y) * scale, src.width * scale, sh * scale);
}
