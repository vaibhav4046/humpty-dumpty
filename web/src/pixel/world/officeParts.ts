// Pre-rendered pieces of the office: shelves, window, hanging pipeline board, lamp glow.
import type { Surface } from '../grid';
import { BRIEFCASE, CROWN, COIN_FRAMES } from '../sprites';
import { blit, compose, paint, rect } from './draw';
import type { Ctx } from './draw';
import { bayer, hillY, mulberry32, skyKeyAt } from './math';

export const SHELF_W = 56;
export const SHELF_H = 112;
export const WINDOW_W = 52;
export const WINDOW_H = 66;
export const BOARD_W = 92;
export const BOARD_H = 46;
export const COLUMN_W = 21;
export const CARD_W = 17;
export const CARD_H = 7;

const BOOK_KEYS = ['r', 'a', 'g', 'y', 'n', 'R', 'G', 'o', 'p', 'S', 'm'] as const;
const COLUMN_KEYS = ['S', 'y', 'g', 'r'] as const;

/** Wooden bookcase with books, a crown, a briefcase and a plant. */
export function shelfSurface(seed: number): Surface {
  const rnd = mulberry32(seed);
  return compose(SHELF_W, SHELF_H, (ctx) => {
    rect(ctx, 'k', 0, 0, SHELF_W, SHELF_H);
    rect(ctx, 'B', 1, 1, SHELF_W - 2, SHELF_H - 2);
    rect(ctx, 'b', 1, 1, SHELF_W - 2, 1);
    const cells = 4;
    const cellH = Math.floor((SHELF_H - 6) / cells);
    for (let c = 0; c < cells; c++) {
      const top = 3 + c * cellH;
      rect(ctx, 'u', 3, top, SHELF_W - 6, cellH - 3);
      rect(ctx, 'k', 3, top, SHELF_W - 6, 1);
      rect(ctx, 'b', 2, top + cellH - 3, SHELF_W - 4, 2);
      let x = 4;
      const bottom = top + cellH - 3;
      while (x < SHELF_W - 12) {
        const bw = 3 + Math.floor(rnd() * 3);
        const bh = 11 + Math.floor(rnd() * (cellH - 15));
        const key = BOOK_KEYS[Math.floor(rnd() * BOOK_KEYS.length)];
        rect(ctx, 'k', x - 1, bottom - bh - 1, bw + 2, bh + 1);
        rect(ctx, key, x, bottom - bh, bw, bh);
        rect(ctx, 'w', x, bottom - bh + 3, bw, 1);
        rect(ctx, 'w', x + 1, bottom - 5, 1, 2);
        x += bw + 1;
      }
      if (c === 0) blit(ctx, CROWN, SHELF_W - 14, bottom - CROWN.length);
      if (c === 2) blit(ctx, BRIEFCASE, SHELF_W - 15, bottom - BRIEFCASE.length);
      if (c === 3) blit(ctx, COIN_FRAMES[0], SHELF_W - 14, bottom - COIN_FRAMES[0].length);
    }
  });
}

/** The scene seen through the window: sky, far hills, tiny tree. No clouds (they move). */
export function windowView(): Surface {
  const w = WINDOW_W - 6;
  const h = WINDOW_H - 6;
  return paint(w, h, (x, y) => {
    const hy = h - 16 + hillY(x, w, { base: 0, amp: 5, k1: 1, k2: 3, phase: 1.2 });
    if (y >= hy + 6) return 'g';
    if (y >= hy) return 'l';
    return skyKeyAt(x, y, h - 14, ['S', 's', 'w']);
  });
}

/** Window frame, mullions, sill and curtains; the panes are transparent. */
export function windowFrame(): Surface {
  return compose(WINDOW_W + 16, WINDOW_H + 8, (ctx) => {
    const ox = 8;
    rect(ctx, 'k', ox, 0, WINDOW_W, WINDOW_H);
    rect(ctx, 'e', ox + 1, 1, WINDOW_W - 2, WINDOW_H - 2);
    ctx.clearRect(ox + 3, 3, WINDOW_W - 6, WINDOW_H - 6);
    rect(ctx, 'e', ox + 3, 3 + Math.floor((WINDOW_H - 6) / 2) - 1, WINDOW_W - 6, 2);
    rect(ctx, 'e', ox + Math.floor(WINDOW_W / 2) - 1, 3, 2, WINDOW_H - 6);
    rect(ctx, 'E', ox + 1, WINDOW_H - 2, WINDOW_W - 2, 1);
    rect(ctx, 'k', ox - 3, WINDOW_H, WINDOW_W + 6, 5);
    rect(ctx, 'e', ox - 2, WINDOW_H, WINDOW_W + 4, 3);
    rect(ctx, 'E', ox - 2, WINDOW_H + 3, WINDOW_W + 4, 1);
    for (const cx of [0, ox + WINDOW_W - 6]) {
      rect(ctx, 'k', cx, 0, 14, WINDOW_H - 6);
      rect(ctx, 'r', cx + 1, 1, 12, WINDOW_H - 8);
      for (let y = 2; y < WINDOW_H - 8; y += 3) rect(ctx, 'R', cx + 3, y, 1, 3);
      for (let y = 2; y < WINDOW_H - 8; y += 3) rect(ctx, 'R', cx + 9, y, 1, 3);
      rect(ctx, 'y', cx + 1, WINDOW_H - 9, 12, 1);
    }
  });
}

function boardCard(ctx: Ctx, x: number, y: number, key: string, hot = false): void {
  rect(ctx, hot ? 'y' : 'k', x - 1, y - 1, CARD_W + 2, CARD_H + 2);
  rect(ctx, 'w', x, y, CARD_W, CARD_H);
  rect(ctx, key, x, y, 3, CARD_H);
  rect(ctx, 'E', x + 5, y + 2, 8, 1);
  rect(ctx, 'E', x + 5, y + 4, 5, 1);
}

/** Cork-dark pipeline board with four columns and a few resting cards. */
export function boardSurface(): Surface {
  return compose(BOARD_W + 8, BOARD_H + 18, (ctx) => {
    const ox = 4;
    const oy = 14;
    const mid = ox + Math.floor(BOARD_W / 2);
    for (let y = 0; y < oy; y++) {
      const t = y / oy;
      rect(ctx, 'm', Math.round(mid + (ox + 6 - mid) * t), y, 1, 1);
      rect(ctx, 'm', Math.round(mid + (ox + BOARD_W - 7 - mid) * t), y, 1, 1);
    }
    rect(ctx, 'k', mid - 1, 0, 3, 2);
    rect(ctx, 'k', ox, oy, BOARD_W, BOARD_H);
    rect(ctx, 'B', ox + 1, oy + 1, BOARD_W - 2, BOARD_H - 2);
    rect(ctx, 'N', ox + 3, oy + 3, BOARD_W - 6, BOARD_H - 6);
    COLUMN_KEYS.forEach((key, i) => {
      const cx = ox + 4 + i * COLUMN_W;
      rect(ctx, key, cx, oy + 4, COLUMN_W - 2, 3);
      if (i > 0) rect(ctx, 'n', cx - 1, oy + 8, 1, BOARD_H - 14);
      const cards = [3, 2, 2, 1][i];
      for (let c = 0; c < cards; c++) if (!(i === 0 && c === 0)) boardCard(ctx, cx, oy + 9 + c * 10, key);
    });
    rect(ctx, 'r', ox + 5, oy - 1, 2, 2);
    rect(ctx, 'r', ox + BOARD_W - 7, oy - 1, 2, 2);
  });
}

/** Where the travelling card sits on the board (relative to the board surface) at progress 0..1. */
export function travellingCardPos(progress: number): { x: number; y: number; key: string } {
  const eased = Math.min(1, Math.max(0, progress));
  const stages = [0, 1, 2, 3];
  const stage = Math.min(stages.length - 2, Math.floor(eased * (stages.length - 1)));
  const local = eased * (stages.length - 1) - stage;
  const step = local < 0.5 ? 0 : 1; // card jumps between columns instead of sliding
  const col = stage + step;
  return { x: 4 + 4 + col * COLUMN_W, y: 14 + 9, key: COLUMN_KEYS[col] };
}

export function drawTravellingCard(ctx: Ctx, boardX: number, boardY: number, progress: number): void {
  const p = travellingCardPos(progress);
  boardCard(ctx, boardX + p.x, boardY + p.y, p.key, true);
}

/** Dithered cone of lamp light. `strength` 0..1 sets how dense the pattern is. */
export function lampGlow(width: number, height: number, strength: number): Surface {
  const cx = width / 2;
  return paint(width, height, (x, y) => {
    const spread = 6 + (y / height) * (width / 2 - 6);
    const dx = Math.abs(x + 0.5 - cx);
    if (dx > spread) return null;
    const falloff = (1 - dx / spread) * (1 - y / height);
    return falloff * strength > bayer(x, y) ? 'y' : null;
  });
}

export function drawLampShade(ctx: Ctx, x: number, y: number): void {
  rect(ctx, 'k', x + 2, y, 14, 1);
  rect(ctx, 'k', x, y + 8, 18, 1);
  rect(ctx, 'y', x + 3, y + 1, 12, 7);
  rect(ctx, 'Y', x + 12, y + 1, 3, 7);
  rect(ctx, 'w', x + 4, y + 2, 2, 4);
  rect(ctx, 'k', x + 1, y + 4, 1, 4);
  rect(ctx, 'k', x + 16, y + 4, 1, 4);
  rect(ctx, 'w', x + 7, y + 9, 4, 2);
}
