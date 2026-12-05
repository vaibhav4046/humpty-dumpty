import { isIP } from 'node:net';
import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { z } from 'zod';
import { rateLimit, requireUser } from '../auth.ts';
import type { AuthEnv } from '../auth.ts';
import { logDecision } from '../audit.ts';
import { config } from '../config.ts';
import type { Db } from '../db.ts';
import { getLlmStatus } from '../llm.ts';
import { isPrivateIp } from '../netguard.ts';
import { CLAUDE_MODELS, LOST_KEY, deleteUserLlm, getUserLlmRow, saveUserLlm, testUserLlm, userKey } from '../userllm.ts';
import { HttpError, body } from './util.ts';

const HOUR = 3600_000;

/** Is a literal address or localhost name the server would refuse anyway (gives the person the answer at save time, not at test time). */
function privateLiteral(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  return h === 'localhost' || h.endsWith('.localhost') || (isIP(h) !== 0 && isPrivateIp(h));
}

const baseUrl = z.string().trim().max(300).refine((s) => {
  try {
    const u = new URL(s);
    return (u.protocol === 'https:' || (u.protocol === 'http:' && config.allowPrivateLlm)) && !u.username && !u.password;
  } catch { return false; }
}, 'must be an https address (plain http only when the operator allows private model servers), without a user name or password in it');

const saveBody = z.discriminatedUnion('provider', [
  z.object({ provider: z.literal('claude'), model: z.enum(CLAUDE_MODELS), apiKey: z.string().trim().min(8).max(400).optional() }),
  z.object({
    provider: z.literal('openai'), baseUrl, model: z.string().trim().min(1).max(200),
    apiKey: z.string().trim().min(1).max(400).optional(),
  }),
]);

/**
 * Keys are cookie-session only: an API or MCP access token must never read or replace someone's model key.
 * requireUser reads the cookie; refusing any Authorization header also covers bearer auth added to requireUser later.
 */
const cookieOnly: MiddlewareHandler<AuthEnv> = async (c, next) => {
  if (c.req.header('authorization')) return c.json({ error: 'your model settings can only be changed from the signed-in web app' }, 403);
  await next();
};

/** GET/PUT/DELETE /api/me/llm and POST /api/me/llm/test: a person's own model for their agent. The key is never sent back. */
export function modelRoutes(db: Db): Hono<AuthEnv> {
  const r = new Hono<AuthEnv>();
  const guard = [cookieOnly, requireUser(db)] as const;

  const describe = (userId: string) => {
    const s = getLlmStatus();
    const operator = { provider: s.available ? s.provider : 'offline', model: s.available ? s.model : '' };
    const row = getUserLlmRow(db, userId);
    if (!row) return { provider: null, model: null, baseUrl: null, keyHint: null, lastOkAt: null, lastError: null, active: s.available ? 'operator' : 'offline', operator };
    const readable = userKey(row) !== null;
    return {
      provider: row.provider, model: row.model, baseUrl: row.base_url || null, keyHint: row.key_hint, lastOkAt: row.last_ok_at,
      lastError: readable ? row.last_error || null : LOST_KEY,
      active: readable ? 'user' : s.available ? 'operator' : 'offline', operator,
    };
  };

  r.get('/me/llm', ...guard, (c) => c.json(describe(c.get('user').id)));

  r.put('/me/llm', ...guard, async (c) => {
    const u = c.get('user');
    if (!rateLimit(`llm:save:${u.id}`, 10, HOUR)) throw new HttpError(429, 'too many changes, try again in an hour');
    const b = await body(c, saveBody);
    if (b.provider === 'openai') {
      const host = new URL(b.baseUrl).hostname;
      if (!config.allowPrivateLlm && privateLiteral(host)) throw new HttpError(400, 'baseUrl: that address is on a private network; this server only connects to public addresses');
      const prev = getUserLlmRow(db, u.id);
      // a stored key goes only to the address it was saved for: changing the address needs the key again
      if (!b.apiKey && prev && (prev.provider !== 'openai' || prev.base_url !== b.baseUrl)) throw new HttpError(400, 'apiKey: enter the key again when you change the provider or address');
    } else if (!b.apiKey && getUserLlmRow(db, u.id)?.provider !== 'claude') throw new HttpError(400, 'apiKey: enter your Claude API key');
    if (!saveUserLlm(db, u.id, b)) throw new HttpError(400, 'apiKey: enter your API key');
    logDecision(db, {
      kind: 'model.set', subject: u.id, actor: u.id, automated: false,
      inputs: { provider: b.provider, model: b.model, ...(b.provider === 'openai' ? { host: new URL(b.baseUrl).host } : {}), newKey: !!b.apiKey }, outcome: { saved: true },
    });
    return c.json(describe(u.id));
  });

  r.delete('/me/llm', ...guard, (c) => {
    const u = c.get('user');
    if (!rateLimit(`llm:save:${u.id}`, 10, HOUR)) throw new HttpError(429, 'too many changes, try again in an hour');
    const had = !!getUserLlmRow(db, u.id);
    deleteUserLlm(db, u.id);
    if (had) logDecision(db, { kind: 'model.removed', subject: u.id, actor: u.id, automated: false, inputs: {}, outcome: { removed: true } });
    return c.json(describe(u.id));
  });

  r.post('/me/llm/test', ...guard, async (c) => {
    const u = c.get('user');
    if (!rateLimit(`llm:test:${u.id}`, 20, HOUR)) throw new HttpError(429, 'too many tests, try again in an hour');
    if (!getUserLlmRow(db, u.id)) throw new HttpError(404, 'save a model first');
    const result = await testUserLlm(db, u.id);
    logDecision(db, { kind: 'model.tested', subject: u.id, actor: u.id, automated: false, inputs: {}, outcome: { ok: result.ok, message: result.message } });
    return c.json({ ...result, ...describe(u.id) });
  });

  return r;
}
