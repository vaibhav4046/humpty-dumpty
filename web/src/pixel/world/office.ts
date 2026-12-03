// Office scene: a cosy pixel study with shelves, a window, a hanging pipeline board and a lamp.
import { CLOUD_S } from '../sprites';
import { blit, blitSurface, compose, paint, rect, vignetteSurface } from './draw';
import type { Ctx, Pointer, SceneRenderer } from './draw';
import { bayer, mulberry32, wrap } from './math';
import {
  BOARD_H,
  BOARD_W,
  SHELF_H,
  SHELF_W,
  WINDOW_H,
  WINDOW_W,
  boardSurface,
  drawLampShade,
  drawTravellingCard,
  lampGlow,
  shelfSurface,
  windowFrame,
  windowView,
} from './officeParts';

const FLOOR_H = 46;
const CARD_LOOP_MS = 9000;

interface Layout {
  readonly floorY: number;
  readonly shelfL: number;
  readonly shelfR: number | null;
  readonly windowX: number;
  readonly boardX: number;
  readonly lampX: number | null;
}

/** Spread the pieces over the available width; small screens drop the right shelf and the lamp. */
export function officeLayout(w: number, h: number): Layout {
  const floorY = h - FLOOR_H;
  const wide = w >= 300;
  const left = 8 + SHELF_W + 8;
  const right = wide ? w - SHELF_W - 8 - 8 : w - 8;
  const free = right - left - WINDOW_W - BOARD_W;
  const gap = Math.max(6, Math.floor(free / (wide ? 4 : 3)));
  const windowX = left + gap;
  const boardX = windowX + WINDOW_W + gap;
  return {
    floorY,
    shelfL: 8,
    shelfR: wide ? w - SHELF_W - 8 : null,
    windowX,
    boardX,
    lampX: wide ? boardX + BOARD_W + Math.floor(gap / 2) + 2 : null,
  };
}

function wallpaper(w: number, h: number, floorY: number): ReturnType<typeof paint> {
  return paint(w, h, (x, y) => {
    if (y >= floorY) {
      const plank = Math.floor((y - floorY) / 7);
      if ((y - floorY) % 7 === 0) return 'B';
      const seam = (x + plank * 19) % 41 === 0;
      if (seam) return 'B';
      return bayer(x, y) < 0.12 ? 'C' : 'b';
    }
    const rail = floorY - 31;
    if (y >= rail) {
      if (y === rail) return 'k';
      if (y < rail + 4) return 'C';
      if (y < rail + 5) return 'b';
      const col = x % 20;
      if (col === 0 || col === 19) return 'u';
      if (y === rail + 9 && col > 2 && col < 17) return 'u';
      if (y === floorY - 3 && col > 2 && col < 17) return 'u';
      return y > floorY - 5 ? 'B' : 'B';
    }
    if (y < 6) return y === 5 ? 'k' : y > 2 ? 'B' : 'b';
    const stripe = x % 16;
    if (stripe < 2) return bayer(x, y) < 0.5 ? 'C' : 'c';
    if (stripe === 8 && y % 8 === 4) return 'w';
    return 'c';
  });
}

export function createOfficeScene(w: number, h: number): SceneRenderer {
  const L = officeLayout(w, h);
  const rnd = mulberry32(99);
  const bg = compose(w, h, (ctx) => {
    blitSurface(ctx, wallpaper(w, h, L.floorY), 0, 0);
    rect(ctx, 'u', 0, L.floorY, w, 2);
    blitSurface(ctx, shelfSurface(11), L.shelfL, L.floorY - SHELF_H);
    if (L.shelfR !== null) blitSurface(ctx, shelfSurface(23), L.shelfR, L.floorY - SHELF_H);
    const rugW = Math.min(150, Math.floor(w * 0.5));
    const rugX = Math.floor((w - rugW) / 2);
    const rugY = L.floorY + 18;
    rect(ctx, 'k', rugX - 1, rugY - 1, rugW + 2, 20);
    rect(ctx, 'R', rugX, rugY, rugW, 18);
    rect(ctx, 'r', rugX + 3, rugY + 3, rugW - 6, 12);
    rect(ctx, 'y', rugX + 5, rugY + 5, rugW - 10, 1);
    rect(ctx, 'y', rugX + 5, rugY + 12, rugW - 10, 1);
    for (let x = rugX + 8; x < rugX + rugW - 8; x += 8) rect(ctx, 'w', x, rugY + 8, 2, 2);
  });

  const winY = L.floorY - 118;
  const view = windowView();
  const frame = windowFrame();
  const board = boardSurface();
  const boardY = L.floorY - 100;
  const vignette = vignetteSurface(w, h);
  const glowStrong = lampGlow(70, 110, 0.5);
  const glowSoft = lampGlow(70, 110, 0.36);
  const motes = Array.from({ length: 9 }, () => ({ x: rnd() * 40, y: rnd() * 60, sp: 0.5 + rnd(), ph: rnd() * 6 }));
  const paneX = L.windowX + 3;
  const paneY = winY + 3;

  return {
    draw(ctx: Ctx, t: number, p: Pointer): void {
      const sx = Math.round(p.x * 3);
      blitSurface(ctx, bg, 0, 0);

      // window view with a slow cloud, clipped to the panes
      ctx.save();
      ctx.beginPath();
      ctx.rect(paneX, paneY, WINDOW_W - 6, WINDOW_H - 6);
      ctx.clip();
      blitSurface(ctx, view, paneX, paneY);
      blit(ctx, CLOUD_S, paneX + wrap((t / 1000) * 4, -CLOUD_S[0].length, WINDOW_W + CLOUD_S[0].length), paneY + 8);
      ctx.restore();
      blitSurface(ctx, frame, L.windowX - 8, winY);

      // pipeline board with one card that keeps moving down the funnel
      blitSurface(ctx, board, L.boardX - 4 - sx, boardY - 14);
      drawTravellingCard(ctx, L.boardX - 4 - sx, boardY - 14, (t % CARD_LOOP_MS) / CARD_LOOP_MS);

      // lamp: cord, swaying shade, flickering cone
      if (L.lampX !== null) {
        const sway = Math.round(Math.sin(t / 1300));
        rect(ctx, 'k', L.lampX + 8, 0, 1, 30);
        blitSurface(ctx, Math.floor(t / 2200) % 2 === 0 ? glowStrong : glowSoft, L.lampX - 26 + sway, 40);
        drawLampShade(ctx, L.lampX + sway, 30);
      }

      // dust in the window light
      for (const m of motes) {
        const x = L.windowX + 6 + m.x + Math.sin(t / 1800 + m.ph) * 5 + ((t / 1000) * m.sp * 2) % 18;
        const y = winY + 24 + m.y + Math.cos(t / 2300 + m.ph) * 3 + ((t / 1000) * m.sp) % 30;
        if (y < L.floorY + 20) rect(ctx, 'w', x, y, 1, 1);
      }
      blitSurface(ctx, vignette, 0, 0);
    },
  };
}

export const OFFICE_BOARD_SIZE = { w: BOARD_W, h: BOARD_H } as const;
