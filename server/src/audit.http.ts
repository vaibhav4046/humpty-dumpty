import type { Context, MiddlewareHandler } from 'hono';
import { Hono } from 'hono';
import { requireUser } from './auth.ts';
import type { AuthEnv } from './auth.ts';
import { MATCH_BASIS, OVERRIDE, decisionsFor, logDecision, verifyAuditChain } from './audit.ts';
import type { Db } from './db.ts';
import { nowIso } from './db.ts';
import { HttpError } from './routes/util.ts';
import { isAdmin } from './settings.ts';

// HTTP side of the audit log: a middleware that records the automated decisions the existing routes already make (so no route file
// has to change), and the endpoints a person uses to see and export what was decided about them.

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

const TOP_N = 5;

/** Candidate side: what the ranking showed this person. */
function logJobMatches(db: Db, userId: string, surface: string, body: Json): void {
  const items = ['matches', 'top', 'topPicks'].flatMap((k) => (Array.isArray(body[k]) ? (body[k] as unknown[]) : [])).filter(isObj);
  if (!items.length) return;
  const top = items.slice(0, TOP_N).map((m) => ({ jobId: isObj(m.job) ? str(m.job.id) : '', score: num(m.score), fit: str(m.fit) }));
  const first = items[0];
  logDecision(db, {
    kind: 'match.scored', subject: userId, actor: 'system', ref: surface, dedupe: true,
    inputs: { surface, basis: MATCH_BASIS, shown: items.length, federatedRolesShown: items.filter((m) => isObj(m.job) && str(m.job.id).startsWith('fed_')).length, top },
    reasons: strings(first.reasons),
    outcome: { ranked: items.length, topScore: num(first.score), topFit: str(first.fit) },
  });
}

/** Employer side: one row per real person on the shortlist, with their rank and the reasons the employer saw. Demo candidates are skipped. */
function logShortlist(db: Db, employerId: string, roleId: string, body: Json): void {
  const people = Array.isArray(body.candidates) ? body.candidates.filter(isObj) : [];
  people.forEach((c, i) => {
    if (c.isDemo === true || c.source === 'seed' || !str(c.candidateId)) return;
    logDecision(db, {
      kind: 'shortlist.produced', subject: str(c.candidateId), actor: employerId, ref: roleId, dedupe: true,
      inputs: { basis: MATCH_BASIS, rank: i + 1, of: people.length, blindToEmployer: c.blind === true, criteriaScored: Array.isArray(c.criteria) ? c.criteria.length : 0, mustHavesMet: str(c.mustHavesMet) },
      reasons: [...strings(c.topReasons), ...strings(c.gaps).map((g) => `gap: ${g}`)],
      outcome: { score: num(c.score), fit: str(c.fit), stage: str(c.stage) },
    });
  });
}

type Rule = { method: string; re: RegExp; run: (db: Db, c: Context<AuthEnv>, m: RegExpMatchArray, body: Json) => void | Promise<void> };

const RULES: Rule[] = [
  { method: 'GET', re: /^\/api\/humpty\/(matches|feed|home)$/, run: (db, c, m, body) => logJobMatches(db, c.get('user').id, m[1], body) },
  { method: 'GET', re: /^\/api\/dumpty\/roles\/([^/]+)\/candidates$/, run: (db, c, m, body) => logShortlist(db, c.get('user').id, m[1], body) },
  {
    method: 'POST', re: /^\/api\/dumpty\/roles\/([^/]+)\/candidates\/([^/]+)\/intro$/,
    run: (db, c, m) => void logDecision(db, { kind: 'intro.requested', subject: m[2], actor: c.get('user').id, ref: m[1], automated: false, inputs: { by: 'employer', consentNeeded: 'candidate' }, outcome: { status: 'requested' } }),
  },
  {
    method: 'POST', re: /^\/api\/humpty\/intros\/([^/]+)\/decide$/,
    run: (db, c, m, body) => void logDecision(db, { kind: 'intro.answered', subject: c.get('user').id, actor: c.get('user').id, ref: m[1], automated: false, inputs: { by: 'candidate' }, outcome: { status: str(body.status) } }),
  },
  {
    method: 'POST', re: /^\/api\/humpty\/intros\/([^/]+)\/revoke$/,
    run: (db, c, m) => void logDecision(db, { kind: 'intro.withdrawn', subject: c.get('user').id, actor: c.get('user').id, ref: m[1], automated: false, inputs: { by: 'candidate' }, outcome: { status: 'withdrawn' } }),
  },
  {
    method: 'POST', re: /^\/api\/humpty\/jobs\/([^/]+)\/vote$/,
    run: async (db, c, m) => {
      const v = num(((await c.req.json().catch(() => ({}))) as Json).vote);
      logDecision(db, { kind: 'override.job_vote', subject: c.get('user').id, actor: c.get('user').id, ref: m[1], automated: false, inputs: { by: 'candidate' }, outcome: { vote: v } });
    },
  },
];

/** Mount with app.use('/api/*', auditMiddleware(db)). Runs after the route, only for a 200 answer, and swallows its own errors. */
export function auditMiddleware(db: Db): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    await next();
    if (c.res.status !== 200) return;
    const rule = RULES.find((r) => r.method === c.req.method && r.re.test(c.req.path));
    if (!rule || !c.get('user')) return;
    try {
      const ct = c.res.headers.get('content-type') ?? '';
      const body = ct.includes('json') ? ((await c.res.clone().json()) as unknown) : {};
      await rule.run(db, c, c.req.path.match(rule.re) as RegExpMatchArray, isObj(body) ? body : {});
    } catch (e) {
      process.stderr.write(`[audit] ${c.req.method} ${c.req.path}: ${e instanceof Error ? e.message : String(e)}\n`);
    }
  };
}

const NOTE = 'Automated decisions this server logged about you (as=subject) or that you triggered (as=actor). This is audit groundwork, not a conformity certification. A human can always override: hide, skip, vote or decline.';

export function auditRoutes(db: Db): Hono<AuthEnv> {
  const r = new Hono<AuthEnv>();

  const view = (userId: string, q: { as?: string; limit?: string; before?: string }) => {
    const as = q.as === 'actor' ? 'actor' : 'subject';
    const before = q.before ? Number(q.before) : undefined;
    return decisionsFor(db, userId, { as, limit: q.limit ? Number(q.limit) : 100, before: Number.isFinite(before) ? before : undefined })
      .map((d) => ({ ...d, yourPart: as, howToOverride: OVERRIDE[d.kind] }));
  };

  /** Decisions about me (default) or ones I triggered (?as=actor). Ids and numbers only; see docs/COMPLIANCE.md. */
  r.get('/me/decisions', requireUser(db), (c) => {
    const q = c.req.query();
    if (q.as && q.as !== 'subject' && q.as !== 'actor') throw new HttpError(400, 'as must be subject or actor');
    const decisions = view(c.get('user').id, q);
    return c.json({ note: NOTE, decisions, next: decisions.length ? decisions[decisions.length - 1].id : null });
  });

  r.get('/me/decisions/export', requireUser(db), (c) => {
    const id = c.get('user').id;
    c.header('content-disposition', 'attachment; filename="humpty-dumpty-decisions.json"');
    return c.json({
      exportedAt: nowIso(),
      note: 'Every automated decision this server logged about you, and the ones you triggered. Ids, scores and the reasons shown at the time. No names, emails or CV text.',
      aboutMe: view(id, { limit: '1000' }),
      triggeredByMe: view(id, { as: 'actor', limit: '1000' }),
    });
  });

  r.get('/admin/audit/verify', requireUser(db), (c) => {
    if (!isAdmin(db, c.get('user'))) throw new HttpError(403, 'only the server admin can do this');
    return c.json(verifyAuditChain(db));
  });

  return r;
}
