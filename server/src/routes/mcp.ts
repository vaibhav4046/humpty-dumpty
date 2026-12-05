import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { Hono } from 'hono';
import { clientIp, rateLimit } from '../auth.ts';
import type { AuthEnv } from '../auth.ts';
import { config } from '../config.ts';
import type { Db } from '../db.ts';
import { sessionKey } from '../db.ts';
import { isAdmin } from '../settings.ts';
import { buildMcpServer } from '../mcp/server.ts';
import type { Call } from '../mcp/tools.ts';
import { FAILED_TOKEN_AUTH_PER_MINUTE, TOKEN_CALLS_PER_MINUTE, resolveAccessToken, tokenScope } from '../tokens.ts';
import { uid } from '../text.ts';
import { tokenRoutes } from './tokens.ts';

/** Calls one token may make per minute (one budget with bearer REST calls, see auth.requireUser). */
export const MCP_CALLS_PER_MINUTE = TOKEN_CALLS_PER_MINUTE;
/** The only API paths a tool may reach. Tools live in mcp/tools.ts; this is the belt to their braces. */
const REACHABLE = /^\/api\/((humpty|dumpty)\/|settings$|admin\/(ops\/|settings$|domain-reviews))/;
/** A read-only token's tools may still POST here: these routes only read and draft (liveness, fit, tailor). */
const READ_ONLY_POSTS = /^\/api\/humpty\/tools\//;

/**
 * Lets tools call the app's own routes as the token's owner. A short-lived session row (never sent to the client, deleted when the
 * request ends, expires on its own after two minutes if the process dies) makes the real cookie auth and role checks apply unchanged.
 */
function loopback(db: Db, app: Hono<AuthEnv>, userId: string, readOnly: boolean): { call: Call; end: () => void } {
  let token: string | null = null;
  const call: Call = async (method, path, body) => {
    if (!REACHABLE.test(path.split('?')[0])) throw new Error(`blocked path ${path}`);
    if (readOnly && method !== 'GET' && !READ_ONLY_POSTS.test(path)) throw new Error('this access token is read-only');
    if (!token) {
      token = uid('mcp') + uid();
      db.run('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)', sessionKey(token), userId, Date.now() + 120_000);
    }
    const res = await app.request(path, {
      method,
      headers: { cookie: `${config.cookieName}=${token}`, 'content-type': 'application/json' }, // always JSON: the CSRF check (auth.requireJson) wants it on body-less writes too
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    return { status: res.status, data };
  };
  return { call, end: () => { if (token) db.run('DELETE FROM sessions WHERE token = ?', sessionKey(token)); } };
}

/**
 * Personal access tokens (/api/tokens, cookie auth) and the MCP endpoint (/api/mcp, bearer token). Stateless streamable HTTP:
 * each POST is answered with JSON. GET and DELETE answer 405 (no server-initiated stream and no session to close), which the
 * MCP spec allows. `app` is the full app, so tool calls pass through exactly the middleware and routes the web client uses.
 */
export function mcpRoutes(db: Db, app: Hono<AuthEnv>): Hono<AuthEnv> {
  const r = new Hono<AuthEnv>();
  r.route('/', tokenRoutes(db));

  r.all('/mcp', async (c) => {
    if (c.req.method !== 'POST') return c.json({ error: 'this MCP endpoint is stateless: send JSON-RPC with POST' }, 405, { allow: 'POST' });
    const raw = /^Bearer\s+(\S+)$/i.exec(c.req.header('authorization') ?? '')?.[1];
    const found = raw ? resolveAccessToken(db, raw) : null;
    if (!found) {
      if (!rateLimit(`mcp:fail:${clientIp(c)}`, FAILED_TOKEN_AUTH_PER_MINUTE, 60_000)) return c.json({ error: 'too many failed attempts, wait a minute' }, 429);
      return c.json({ error: 'missing, invalid, expired or revoked access token' }, 401, { 'www-authenticate': 'Bearer realm="humpty-dumpty"' });
    }
    if (!rateLimit(`mcp:${found.record.id}`, MCP_CALLS_PER_MINUTE, 60_000)) return c.json({ error: 'rate limit reached for this token, wait a minute' }, 429, { 'retry-after': '60' });

    const readOnly = tokenScope(found.record) === 'read';
    const gate = loopback(db, app, found.user.id, readOnly);
    const server = buildMcpServer(found.user.role, gate.call, readOnly, isAdmin(db, found.user));
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    try {
      await server.connect(transport);
      return await transport.handleRequest(c.req.raw);
    } finally {
      gate.end();
      await server.close();
    }
  });

  return r;
}
