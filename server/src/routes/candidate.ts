import { Hono } from 'hono';
import type { Context } from 'hono';
import { requireUser } from '../auth.ts';
import type { AuthEnv } from '../auth.ts';
import { REVOKE_NOTE, introCards, pendingIntros, revokeIntro } from '../consent.ts';
import type { Db } from '../db.ts';
import { embed, embedCached } from '../embed.ts';
import { forgetSignals, learnedAdjust, logSignal } from '../learn.ts';
import { rememberShown, shownFor, withChanges } from '../matchHistory.ts';
import { matchJobs } from '../matching.ts';
import * as repo from '../repo.ts';
import { HttpError } from './util.ts';

/**
 * Candidate-side endpoints that need data the older humpty routes do not carry. Mounted BEFORE humptyRoutes in app.ts, so
 * GET /matches and GET /intros here take precedence (same shapes, extra fields); vote and tracker writes fall through to
 * humpty.ts and are only observed here to log the learning signal with the rank the person saw.
 */
export function candidateRoutes(db: Db): Hono<AuthEnv> {
  const r = new Hono<AuthEnv>();
  r.use('*', requireUser(db, 'candidate'));

  r.get('/matches', async (c) => {
    const u = c.get('user');
    const { profile } = repo.getOrCreateCandidate(db, u);
    const votes = new Map(db.all<{ job_id: string; vote: number }>('SELECT job_id, vote FROM job_votes WHERE user_id = ?', u.id).map((v) => [v.job_id, v.vote]));
    const raw = await matchJobs(profile, repo.allJobs(db), { embed: (t) => embed(db, t), embedDoc: (t) => embedCached(db, t), votes, learned: learnedAdjust(db, u.id), min: 45, limit: 30 });
    const matches = withChanges(db, u.id, profile, raw.filter((m) => votes.get(m.job.id) !== -1));
    rememberShown(db, u.id, matches);
    const tracked = new Set(db.all<{ job_id: string }>('SELECT job_id FROM tracker WHERE user_id = ?', u.id).map((t) => t.job_id));
    return c.json({ matches: matches.map((m) => ({ ...m, tracked: tracked.has(m.job.id) })), ready: profile.completeness >= 0.4 });
  });

  r.get('/intros', async (c) => {
    const u = c.get('user');
    const rows = repo.introsForCandidate(db, u.id);
    const cards = await introCards(db, u, rows);
    return c.json({
      intros: rows.map((i) => {
        const role = repo.getRole(db, i.roleId);
        return { id: i.id, status: i.status, pitch: i.pitch, createdAt: i.createdAt, role: role ? { title: role.title, company: role.company } : null, card: cards.get(i.id) ?? null };
      }),
    });
  });

  r.get('/summary', (c) => {
    const pending = pendingIntros(db, c.get('user').id);
    const latest = pending[0];
    const role = latest ? repo.getRole(db, latest.roleId) : undefined;
    return c.json({
      pendingIntros: pending.length, pendingIntroIds: pending.map((i) => i.id),
      latest: latest && role ? { id: latest.id, company: role.company, roleTitle: role.title, createdAt: latest.createdAt } : null,
    });
  });

  r.post('/intros/:id/revoke', async (c) => {
    const u = c.get('user');
    const intro = repo.introsForCandidate(db, u.id).find((i) => i.id === c.req.param('id'));
    if (!intro) throw new HttpError(404, 'intro not found');
    if (intro.status === 'withdrawn') throw new HttpError(409, 'you already withdrew from this introduction');
    if (intro.status !== 'accepted') throw new HttpError(409, 'only an introduction you accepted can be withdrawn');
    await revokeIntro(db, intro);
    return c.json({ ok: true, status: 'withdrawn', message: REVOKE_NOTE });
  });

  // ---- observers: log what the person did, with the rank and breakdown they saw ----
  const observe = (fn: (c: Context<AuthEnv>) => Promise<void>) => async (c: Context<AuthEnv>, next: () => Promise<void>): Promise<void> => {
    await next();
    if (c.res.status !== 200) return;
    try { await fn(c); } catch { /* a logging failure must never break the request */ }
  };

  r.post('/jobs/:id/vote', observe(async (c) => {
    const { vote } = await c.req.json() as { vote: number };
    const id = c.req.param('id') as string;
    // one vote per job: an undo (0) or a changed mind removes the earlier signal instead of leaving it to contradict the new one
    forgetSignals(db, c.get('user').id, id, ['vote_up', 'vote_down']);
    if (vote !== 1 && vote !== -1) return;
    logSignal(db, { userId: c.get('user').id, kind: vote === 1 ? 'vote_up' : 'vote_down', subjectId: id, ...(shownFor(db, c.get('user').id, id) ?? {}) });
  }));

  r.put('/tracker/:jobId', observe(async (c) => {
    const { status } = await c.req.json() as { status: string };
    const id = c.req.param('jobId') as string;
    if (status !== 'saved' && status !== 'applied') return;
    logSignal(db, { userId: c.get('user').id, kind: status === 'applied' ? 'apply' : 'track', subjectId: id, ...(shownFor(db, c.get('user').id, id) ?? {}) });
  }));

  return r;
}
