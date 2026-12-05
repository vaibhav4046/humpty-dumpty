import { Hono } from 'hono';
import { z } from 'zod';
import { rateLimit, requireUser } from '../auth.ts';
import type { AuthEnv } from '../auth.ts';
import type { Db } from '../db.ts';
import { MAX_TOKENS_PER_USER, createAccessToken, listAccessTokens, revokeAccessToken, tokenView } from '../tokens.ts';
import { HttpError, body } from './util.ts';

const create = z.object({ name: z.string().trim().min(1).max(60), expiresInDays: z.number().int().min(1).max(365).optional(), scope: z.enum(['read', 'write']).default('write') });

/**
 * Personal access tokens. Session (cookie) auth only: a token can never mint, list or revoke tokens, so a leaked one cannot
 * outlive its owner noticing it. Mounted under /api by routes/mcp.ts.
 */
export function tokenRoutes(db: Db): Hono<AuthEnv> {
  const r = new Hono<AuthEnv>();
  r.use('/tokens', requireUser(db));
  r.use('/tokens/*', requireUser(db));

  r.get('/tokens', (c) => c.json({ tokens: listAccessTokens(db, c.get('user').id).map(tokenView) }));

  r.post('/tokens', async (c) => {
    const u = c.get('user');
    const b = await body(c, create);
    if (!rateLimit(`tokens:${u.id}`, 20, 3600_000)) throw new HttpError(429, 'too many tokens created, try later');
    if (listAccessTokens(db, u.id).length >= MAX_TOKENS_PER_USER) throw new HttpError(409, `you already have ${MAX_TOKENS_PER_USER} tokens; revoke one first`);
    const { token, record } = createAccessToken(db, u, b.name, b.expiresInDays, b.scope);
    return c.json({ token, ...tokenView(record), note: `Copy the token now: it is shown once and only its hash is stored. It acts as you, with your role, on the MCP endpoint and the REST API (Authorization: Bearer)${b.scope === 'read' ? ', and can only read' : ''}. It can never manage tokens, model keys, your password or email, delete the account or use admin routes.` });
  });

  r.delete('/tokens/:id', (c) => {
    if (!revokeAccessToken(db, c.get('user').id, c.req.param('id'))) throw new HttpError(404, 'token not found');
    return c.json({ ok: true });
  });

  return r;
}
