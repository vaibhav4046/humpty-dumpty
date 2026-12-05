import { existsSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { serveStatic } from '@hono/node-server/serve-static';
import { z } from 'zod';
import type { Role } from '../../shared/types.ts';
import { clientIp, createUser, endSession, findUserByLogin, hashPassword, isHttps, pendingKey, rateLimit, requireJson, requireUser, startSession, userFromRequest } from './auth.ts';
import type { AuthEnv } from './auth.ts';
import { config, demoMode } from './config.ts';
import type { Db } from './db.ts';
import { backupStatus } from './backup.ts';
import { embedStatus } from './embed.ts';
import { scanLiveJobs } from './ingest.ts';
import { getLlmStatus, probeLlm } from './llm.ts';
import { EMAIL_NOT_CONFIGURED, mailEnabled, mailMode } from './mailer.ts';
import * as repo from './repo.ts';
import { auditMiddleware, auditRoutes } from './audit.http.ts';
import { accountRoutes, eraseUser, sendAlreadyRegistered, sendVerification } from './routes/account.ts';
import { candidateRoutes } from './routes/candidate.ts';
import { candidateToolRoutes } from './routes/candidate-tools.ts';
import { dumptyRoutes } from './routes/dumpty.ts';
import { adminOpsRoutes } from './routes/admin-ops.ts';
import { adminQueueRoutes } from './routes/admin-queue.ts';
import { exploreRoutes } from './routes/explore.ts';
import { federationRoutes } from './routes/federation.ts';
import { hiringRoutes } from './routes/hiring.ts';
import { humptyRoutes } from './routes/humpty.ts';
import { inviteRoutes } from './routes/invites.ts';
import { mcpRoutes } from './routes/mcp.ts';
import { modelRoutes } from './routes/model.ts';
import { settingsRoutes } from './routes/settings.ts';
import { supplyRoutes } from './routes/supply.ts';
import { isAdmin, registrationOpen } from './settings.ts';
import { HttpError, body } from './routes/util.ts';
import { runAllDigests } from './services.ts';

const signup = z.object({
  email: z.email().max(200), name: z.string().min(1).max(80), password: z.string().min(8).max(200),
  role: z.enum(['candidate', 'company']),
});

export const MAX_BODY_BYTES = 1024 * 1024;
export const OPENAPI_PATH = resolve(import.meta.dirname, '../../docs/openapi.json');

/**
 * Content-Security-Policy for the built app. Scripts come only from this origin (no inline, no eval; 'wasm-unsafe-eval' is for the
 * on-device speech models). The voice models download from Hugging Face (huggingface.co, which redirects to *.hf.co storage); that is the
 * only third-party host and it is connect-src only: it cannot supply script, style, image or frame. Workers get their policy from their own
 * response, which is why this is set on every response and not just the HTML page. Inline style attributes are not used by the build
 * (React sets styles through the DOM, which style-src does not govern).
 */
export const CSP = [
  "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self'", "img-src 'self' data:", "font-src 'self'",
  "connect-src 'self' https://huggingface.co https://*.huggingface.co https://hf.co https://*.hf.co",
  "media-src 'self' blob:", "worker-src 'self' blob:", "manifest-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');

/** How many "address already taken" answers one IP gets per hour on a mail-less instance (see the sign-up route). */
export const TAKEN_ANSWERS_PER_HOUR = 5;

/** The sitemap protocol allows 50,000 URLs a file; this server stops far earlier so one request stays cheap. */
export const SITEMAP_MAX_URLS = 5000;
const xmlEscape = (s: string): string => s.replace(/[<>&'"]/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** What POST /api/auth/signup answers when mail is configured, for a new address and for a taken one alike. */
export const SIGNUP_CHECK_EMAIL = {
  ok: true, user: null, checkEmail: true,
  message: 'Check your inbox. We sent an email to that address with the next step: open it to finish, then log in.',
} as const;

/** serveStatic resolves `root` against the process cwd, so derive it from the real dist path instead of assuming the cwd. */
export function staticRoot(cwd: string, dist: string): string {
  return relative(cwd, dist).replaceAll('\\', '/') || '.';
}

export function createApp(db: Db): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
    process.stderr.write(`[error] ${c.req.method} ${c.req.path}: ${err instanceof Error ? err.stack : String(err)}\n`);
    return c.json({ error: 'internal error' }, 500);
  });

  // Nothing in this API takes more than pasted text (a CV, a job description): refuse anything bigger before it is read into memory.
  app.use('/api/*', bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json({ error: 'request body too large' }, 413) }));
  app.use('/api/*', requireJson);
  app.use('/api/*', auditMiddleware(db)); // logs the automated decisions the routes below make (audit.http.ts)
  app.use('*', async (c, next) => {
    await next();
    c.header('x-content-type-options', 'nosniff');
    c.header('referrer-policy', 'strict-origin-when-cross-origin');
    c.header('permissions-policy', 'camera=(), geolocation=(), microphone=(self)');
    c.header('x-frame-options', 'DENY');
    c.header('cross-origin-opener-policy', 'same-origin');
    c.header('cross-origin-resource-policy', 'same-origin');
    // no Cross-Origin-Embedder-Policy on purpose: it would block the model downloads from Hugging Face
    if (config.csp === 'on') c.header('content-security-policy', CSP);
    else if (config.csp === 'report-only') c.header('content-security-policy-report-only', CSP);
    if (isHttps(c)) c.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
  });

  app.get('/api/health', (c) =>
    c.json({
      ok: true,
      llm: getLlmStatus(),
      embeddings: embedStatus(),
      mail: { delivery: mailMode() === 'none' ? 'local-outbox' : mailMode(), emailConfigured: mailEnabled(), ...(mailEnabled() ? {} : { notice: EMAIL_NOT_CONFIGURED }) },
      emailConfigured: mailEnabled(),
      adminConfigured: config.adminEmail !== '',
      backup: backupStatus(),
      demoMode: demoMode(),
      jobs: db.get<{ n: number }>('SELECT COUNT(*) AS n FROM jobs')?.n ?? 0,
      candidates: db.get<{ n: number }>('SELECT COUNT(*) AS n FROM candidates')?.n ?? 0,
    }),
  );

  app.post('/api/auth/signup', async (c) => {
    if (!rateLimit(`signup:${clientIp(c)}`, 20, 3600_000)) throw new HttpError(429, 'too many sign-ups, try later');
    const b = await body(c, signup);
    if (!registrationOpen(db)) throw new HttpError(403, 'sign-ups are closed on this server');
    const email = b.email.toLowerCase();
    let existing = db.get<{ id: string; email: string; name: string }>('SELECT id, email, name FROM users WHERE email = ?', email);
    if (!mailEnabled()) {
      // No mail: the 409 stays. A neutral "check your inbox" would strand a local user, because no inbox will ever get the
      // note or a confirmation link. The cost (this answer shows the address is taken) is accepted only for mail-less installs.
      // At most a few of those per address and hour, so the answer cannot be used to test a list of emails (a local single user never hits it).
      if (existing && !rateLimit(`signup:taken:${clientIp(c)}`, TAKEN_ANSWERS_PER_HOUR, 3600_000)) throw new HttpError(429, 'too many sign-up attempts, try later');
      if (existing) throw new HttpError(409, 'We could not create that account. If you already have one, log in or reset your password.');
      const user = createUser(db, b.email, b.name.trim(), b.role as Role, b.password);
      if (b.role === 'candidate') repo.getOrCreateCandidate(db, user);
      startSession(db, c, user.id);
      return c.json({ user });
    }
    // Mail is configured: the answer, the cookies and the work done are the same whether or not the address has an account.
    // Nobody is signed in here; the next step always arrives by email (a confirmation link, or a note to the existing owner).
    const mayMail = rateLimit(`signup:mail:${email}`, 3, 3600_000); // a stranger must not be able to flood someone's inbox
    if (existing && mayMail && db.kvGet(pendingKey(existing.id))) {
      // never confirmed and never signed in, so it holds nothing: the newest sign-up replaces it (and its old link dies)
      eraseUser(db, existing.id);
      existing = undefined;
    }
    if (existing || !mayMail) {
      hashPassword(b.password); // same scrypt cost as creating an account, so timing does not tell the cases apart
      if (existing && mayMail) sendAlreadyRegistered(db, existing);
    } else {
      const user = createUser(db, b.email, b.name.trim(), b.role as Role, b.password);
      if (b.role === 'candidate') repo.getOrCreateCandidate(db, user);
      db.kvSet(pendingKey(user.id), '1');
      sendVerification(db, user);
    }
    return c.json(SIGNUP_CHECK_EMAIL);
  });

  app.post('/api/auth/login', async (c) => {
    const b = await body(c, z.object({ email: z.string().max(200), password: z.string().max(200) }));
    // Per (address, email): a stranger cannot lock someone out from another address. Per address and per account as wider nets
    // for spraying many emails from one place, or one account from many places.
    const ip = clientIp(c);
    const email = b.email.toLowerCase();
    if (!rateLimit(`login:${ip}:${email}`, 10, 900_000) || !rateLimit(`login:ip:${ip}`, 100, 900_000) || !rateLimit(`login:acct:${email}`, 60, 900_000)) throw new HttpError(429, 'too many attempts, wait 15 minutes');
    const user = findUserByLogin(db, b.email, b.password);
    // an address that signed up but has not confirmed yet answers exactly like a wrong password (see pendingKey)
    if (!user || (mailEnabled() && db.kvGet(pendingKey(user.id)))) {
      throw new HttpError(401, mailEnabled() ? 'wrong email or password (if you have just signed up, open the confirmation link we emailed you first)' : 'wrong email or password');
    }
    startSession(db, c, user.id);
    return c.json({ user });
  });

  app.post('/api/auth/logout', (c) => {
    endSession(db, c);
    return c.json({ ok: true });
  });

  app.get('/api/me', (c) => c.json({ user: userFromRequest(db, c) }));

  // the hand-written API description (docs/openapi.json), public like /api/health; read per request so an edit shows without a restart
  app.get('/api/openapi.json', (c) => {
    if (!existsSync(OPENAPI_PATH)) return c.json({ error: 'openapi.json is not part of this build' }, 404);
    return c.body(readFileSync(OPENAPI_PATH, 'utf8'), 200, { 'content-type': 'application/json; charset=utf-8' });
  });

  app.route('/api', accountRoutes(db));
  app.route('/api/humpty/tools', candidateToolRoutes(db)); // draft/read-only candidate tools (liveness, fit, tailor, pdf)
  app.route('/api/humpty', candidateRoutes(db)); // before humptyRoutes on purpose: its GET /matches and /intros take precedence
  app.route('/api/humpty', humptyRoutes(db));
  app.route('/api/humpty', exploreRoutes(db));
  app.route('/api', inviteRoutes(db)); // before the dumpty routes: POST /api/dumpty/invites is open to candidates too
  app.route('/api/dumpty', dumptyRoutes(db));
  app.route('/api/dumpty', hiringRoutes(db));
  app.route('/api', supplyRoutes(db));
  app.route('/api', settingsRoutes(db));
  app.route('/api', adminQueueRoutes(db)); // admin review queue for refused domain claims
  app.route('/api', adminOpsRoutes(db)); // server admin: overview, scan, backup, close or remove a job
  app.route('/api', auditRoutes(db)); // GET /api/me/decisions, export, chain check
  app.route('/api', modelRoutes(db)); // /api/me/llm: a person's own model key (cookie session only), see docs/BYO-MODEL.md
  app.route('/', federationRoutes(db)); // /.well-known/humpty-federation.json, /api/federation/*, /api/admin/federation/*
  app.route('/api', mcpRoutes(db, app)); // /api/tokens (cookie auth) and /api/mcp (bearer token), see docs/MCP.md

  app.get('/api/outbox', requireUser(db), (c) => c.json({ emails: repo.outboxFor(db, c.get('user').id) }));

  app.get('/api/jobs', requireUser(db), (c) => {
    const q = (c.req.query('q') ?? '').toLowerCase();
    const jobs = repo.allJobs(db).filter((j) => !q || `${j.title} ${j.company} ${j.skills.join(' ')}`.toLowerCase().includes(q));
    return c.json({ jobs: jobs.slice(0, 100), total: jobs.length });
  });

  app.post('/api/jobs/scan', requireUser(db), async (c) => {
    if (!config.liveJobSources) throw new HttpError(400, 'live job sources are disabled (HD_LIVE_JOBS=off)');
    if (!rateLimit('scan', 4, 6 * 3600_000)) throw new HttpError(429, 'live scan is limited to a few times a day to respect source rate limits');
    return c.json({ results: await scanLiveJobs(db) });
  });

  // instance-wide actions: the server admin only (digest/run mails every user)
  const adminOnly = (u: Parameters<typeof isAdmin>[1]): void => { if (!isAdmin(db, u)) throw new HttpError(403, 'only the server admin can do this'); };
  app.post('/api/admin/reprobe', requireUser(db), async (c) => { adminOnly(c.get('user')); return c.json(await probeLlm()); });
  app.post('/api/digest/run', requireUser(db), async (c) => { adminOnly(c.get('user')); return c.json(await runAllDigests(db)); });

  // ----- crawlable supply: only what a guest may already see (open, employer-sourced, never demo or aggregator rows) -----
  app.get('/robots.txt', (c) => c.text(`User-agent: *\nAllow: /api/public/\nDisallow: /api/\nSitemap: ${config.publicUrl}/sitemap.xml\n`));
  app.get('/sitemap.xml', (c) => {
    if (!rateLimit(`sitemap:${clientIp(c)}`, 30, 60_000)) throw new HttpError(429, 'slow down a little');
    const paths = [
      '/', '/jobs',
      ...repo.publicCompanies(db, '', SITEMAP_MAX_URLS).companies.map((co) => `/jobs?q=${encodeURIComponent(co.name)}`),
      ...repo.publicJobIds(db, SITEMAP_MAX_URLS).map((id) => `/jobs/${encodeURIComponent(id)}`),
    ].slice(0, SITEMAP_MAX_URLS);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((p) => `<url><loc>${xmlEscape(config.publicUrl + p)}</loc></url>`).join('\n')}\n</urlset>\n`;
    return c.body(xml, 200, { 'content-type': 'application/xml; charset=utf-8' });
  });

  // ----- static web app (production build) -----
  const index = resolve(config.webDist, 'index.html');
  if (existsSync(index)) {
    const html = readFileSync(index, 'utf8');
    app.use('/*', serveStatic({ root: staticRoot(process.cwd(), config.webDist), rewriteRequestPath: (p) => p }));
    app.get('*', (c) => (c.req.path.startsWith('/api/') ? c.json({ error: 'not found' }, 404) : c.html(html)));
  }
  app.notFound((c) => c.json({ error: 'not found' }, 404));
  return app;
}
