import { existsSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { Hono } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { z } from 'zod';
import type { Role } from '../../shared/types.ts';
import { clientIp, createUser, endSession, findUserByLogin, isHttps, rateLimit, requireJson, requireUser, startSession, userFromRequest } from './auth.ts';
import type { AuthEnv } from './auth.ts';
import { config, demoMode } from './config.ts';
import type { Db } from './db.ts';
import { embedStatus } from './embed.ts';
import { scanLiveJobs } from './ingest.ts';
import { getLlmStatus, probeLlm } from './llm.ts';
import { EMAIL_NOT_CONFIGURED, mailEnabled, mailMode } from './mailer.ts';
import * as repo from './repo.ts';
import { accountRoutes, sendVerification } from './routes/account.ts';
import { candidateRoutes } from './routes/candidate.ts';
import { dumptyRoutes } from './routes/dumpty.ts';
import { exploreRoutes } from './routes/explore.ts';
import { hiringRoutes } from './routes/hiring.ts';
import { humptyRoutes } from './routes/humpty.ts';
import { settingsRoutes } from './routes/settings.ts';
import { supplyRoutes } from './routes/supply.ts';
import { isAdmin, registrationOpen } from './settings.ts';
import { HttpError, body } from './routes/util.ts';
import { runAllDigests } from './services.ts';

const signup = z.object({
  email: z.email().max(200), name: z.string().min(1).max(80), password: z.string().min(8).max(200),
  role: z.enum(['candidate', 'company']),
});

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

  app.use('/api/*', requireJson);
  app.use('*', async (c, next) => {
    await next();
    c.header('x-content-type-options', 'nosniff');
    c.header('referrer-policy', 'strict-origin-when-cross-origin');
    c.header('permissions-policy', 'camera=(), geolocation=(), microphone=(self)');
    c.header('x-frame-options', 'DENY');
    if (isHttps(c)) c.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
  });

  app.get('/api/health', (c) =>
    c.json({
      ok: true,
      llm: getLlmStatus(),
      embeddings: embedStatus(),
      mail: { delivery: mailMode() === 'none' ? 'local-outbox' : mailMode(), emailConfigured: mailEnabled(), ...(mailEnabled() ? {} : { notice: EMAIL_NOT_CONFIGURED }) },
      emailConfigured: mailEnabled(),
      demoMode: demoMode(),
      jobs: db.get<{ n: number }>('SELECT COUNT(*) AS n FROM jobs')?.n ?? 0,
      candidates: db.get<{ n: number }>('SELECT COUNT(*) AS n FROM candidates')?.n ?? 0,
    }),
  );

  app.post('/api/auth/signup', async (c) => {
    if (!rateLimit(`signup:${clientIp(c)}`, 20, 3600_000)) throw new HttpError(429, 'too many sign-ups, try later');
    const b = await body(c, signup);
    if (!registrationOpen(db)) throw new HttpError(403, 'sign-ups are closed on this server');
    if (db.get('SELECT 1 FROM users WHERE email = ?', b.email.toLowerCase())) throw new HttpError(409, 'We could not create that account. If you already have one, log in or reset your password.');
    const user = createUser(db, b.email, b.name.trim(), b.role as Role, b.password);
    if (b.role === 'candidate') repo.getOrCreateCandidate(db, user);
    sendVerification(db, user);
    startSession(db, c, user.id);
    return c.json({ user });
  });

  app.post('/api/auth/login', async (c) => {
    const b = await body(c, z.object({ email: z.string().max(200), password: z.string().max(200) }));
    if (!rateLimit(`login:${b.email.toLowerCase()}`, 10, 900_000)) throw new HttpError(429, 'too many attempts, wait 15 minutes');
    const user = findUserByLogin(db, b.email, b.password);
    if (!user) throw new HttpError(401, 'wrong email or password');
    startSession(db, c, user.id);
    return c.json({ user });
  });

  app.post('/api/auth/logout', (c) => {
    endSession(db, c);
    return c.json({ ok: true });
  });

  app.get('/api/me', (c) => c.json({ user: userFromRequest(db, c) }));

  app.route('/api', accountRoutes(db));
  app.route('/api/humpty', candidateRoutes(db)); // before humptyRoutes on purpose: its GET /matches and /intros take precedence
  app.route('/api/humpty', humptyRoutes(db));
  app.route('/api/humpty', exploreRoutes(db));
  app.route('/api/dumpty', dumptyRoutes(db));
  app.route('/api/dumpty', hiringRoutes(db));
  app.route('/api', supplyRoutes(db));
  app.route('/api', settingsRoutes(db));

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
