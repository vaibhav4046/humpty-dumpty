import { randomBytes } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import type { InviteCreated, InviteInfo } from '../../../shared/types.ts';
import { clientIp, hashToken, rateLimit, requireUser } from '../auth.ts';
import type { AuthEnv } from '../auth.ts';
import { config } from '../config.ts';
import type { Db } from '../db.ts';
import * as repo from '../repo.ts';
import { HttpError, body } from './util.ts';

const DAY_MS = 86_400_000;
export const INVITE_TTL_MS = 14 * DAY_MS;
const INVITES_PER_DAY = 10;

interface Stored extends InviteInfo { exp: number }
const key = (raw: string): string => `invite:${hashToken(raw)}`; // like auth tokens: only the hash is stored

/** The invite behind a raw token, or null when unknown, used or expired. */
export function readInvite(db: Db, raw: string): InviteInfo | null {
  const v = db.kvGet(key(raw));
  if (!v) return null;
  const s = JSON.parse(v) as Stored;
  return s.exp >= Date.now() ? { company: s.company, boardIds: s.boardIds } : null;
}

/** One-time: the invite is spent when the invited employer adopts the board through it. */
export function burnInvite(db: Db, raw: string): void {
  db.run('DELETE FROM kv WHERE k = ?', key(raw));
}

/**
 * Employer invites. Anyone signed in can make a link for a company whose public roles are already here and hand it to a
 * real person there. The server never emails it: the sender chooses who gets it. Mounted under /api BEFORE the dumpty
 * routes, whose company-only guard would otherwise turn candidates away.
 */
export function inviteRoutes(db: Db): Hono<AuthEnv> {
  const r = new Hono<AuthEnv>();

  r.post('/dumpty/invites', requireUser(db), async (c) => {
    const b = await body(c, z.object({ company: z.string().trim().min(1).max(120) }));
    const found = repo.publicCompanyBoards(db, b.company);
    if (!found) throw new HttpError(404, 'no public roles from that company are on this server yet, so there is nothing to claim');
    if (!rateLimit(`invite:${c.get('user').id}`, INVITES_PER_DAY, DAY_MS)) throw new HttpError(429, `invites are limited to ${INVITES_PER_DAY} a day`);
    const raw = randomBytes(32).toString('hex');
    const exp = Date.now() + INVITE_TTL_MS;
    db.kvSet(key(raw), JSON.stringify({ ...found, exp } satisfies Stored));
    return c.json({ link: `${config.publicUrl}/join?invite=${raw}`, ...found, expiresAt: new Date(exp).toISOString() } satisfies InviteCreated);
  });

  r.get('/public/invites/:token', (c) => {
    if (!rateLimit(`pubinvite:${clientIp(c)}`, 60, 60_000)) throw new HttpError(429, 'slow down a little');
    const info = readInvite(db, c.req.param('token'));
    if (!info) throw new HttpError(404, 'this invite link is not valid any more');
    return c.json(info);
  });

  return r;
}
