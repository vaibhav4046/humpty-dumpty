import { Hono } from 'hono';
import type { CandidateMatch } from '../../../shared/types.ts';
import { requireUser } from '../auth.ts';
import type { AuthEnv } from '../auth.ts';
import { capCards, cappedFields } from '../cardcap.ts';
import { BRIEF_ORDER, briefCompleteness } from '../brain/brief.ts';
import type { BriefField } from '../brain/brief.ts';
import type { Db } from '../db.ts';
import { nowIso } from '../db.ts';
import { ANSWER_SCHEMA, applyAnswer, candidateTake, openQuestions, payCheck, visaNote } from '../hiring.ts';
import * as repo from '../repo.ts';
import { searchForRole } from '../services.ts';
import { HttpError, body } from './util.ts';

export type ShortlistItem = CandidateMatch & { take: string; unseen: boolean; visaNote: string | null };

/** Hiring-side workspace extras: home overview, brief questions, shortlist with unseen tracking. Mounted under /api/dumpty. */
export function hiringRoutes(db: Db): Hono<AuthEnv> {
  const r = new Hono<AuthEnv>();
  r.use('*', requireUser(db, 'company'));

  const own = (userId: string, id: string) => {
    const role = repo.getRole(db, id);
    if (!role || role.ownerId !== userId) throw new HttpError(404, 'role not found');
    return role;
  };
  const skipKey = (roleId: string): string => `dumpty_skip:${roleId}`;
  const excludedNames = (roleId: string): Set<string> => new Set(JSON.parse(db.kvGet(`exclude:${roleId}`) ?? '[]') as string[]);
  const seenIds = (roleId: string): Set<string> => new Set(db.all<{ candidate_id: string }>('SELECT candidate_id FROM cand_seen WHERE role_id = ?', roleId).map((x) => x.candidate_id));

  async function shortlist(roleId: string): Promise<{ items: ShortlistItem[]; unseen: number }> {
    const role = repo.getRole(db, roleId);
    if (!role) return { items: [], unseen: 0 };
    const excluded = excludedNames(roleId);
    const seen = seenIds(roleId);
    const profiles = new Map(repo.candidateRecords(db).map((x) => [x.id, x.profile]));
    const items = (await searchForRole(db, roleId))
      .filter((x) => x.stage === 'new' && !excluded.has(x.name.toLowerCase()))
      .map((x): ShortlistItem => {
        const p = profiles.get(x.candidateId);
        return { ...x, take: candidateTake(x), unseen: !seen.has(x.candidateId), visaNote: p ? visaNote(p, role.brief) : null };
      });
    return { items, unseen: items.filter((i) => i.unseen).length };
  }

  r.get('/home', async (c) => {
    const roles = repo.listRoles(db, c.get('user').id);
    const cards = await Promise.all(roles.map(async (role) => {
      const pipeline = repo.pipelineFor(db, role.id);
      const intros = db.all<{ status: string; n: number }>('SELECT status, COUNT(*) AS n FROM intros WHERE role_id = ? GROUP BY status', role.id);
      const count = (s: string): number => intros.find((i) => i.status === s)?.n ?? 0;
      return {
        id: role.id, title: role.title, company: role.company, completeness: role.brief.completeness,
        newCandidates: role.brief.completeness >= 0.3 ? (await shortlist(role.id)).unseen : 0,
        saved: pipeline.filter((p) => p.stage === 'saved').length, hired: pipeline.filter((p) => p.stage === 'hired').length,
        introsPending: count('requested'), introsAccepted: count('accepted'),
        openQuestions: openQuestions(role.brief, repo.getSkipped<BriefField>(db, skipKey(role.id))).length,
      };
    }));
    return c.json({
      firstName: c.get('user').name.split(/\s+/)[0] ?? c.get('user').name, roles: cards,
      totals: { newCandidates: cards.reduce((a, x) => a + x.newCandidates, 0), introsPending: cards.reduce((a, x) => a + x.introsPending, 0), introsAccepted: cards.reduce((a, x) => a + x.introsAccepted, 0) },
    });
  });

  r.get('/roles/:id/questions', (c) => {
    const role = own(c.get('user').id, c.req.param('id'));
    return c.json({ questions: openQuestions(role.brief, repo.getSkipped<BriefField>(db, skipKey(role.id))), completeness: role.brief.completeness });
  });

  const key = (raw: string): BriefField => {
    if (!(BRIEF_ORDER as string[]).includes(raw)) throw new HttpError(400, 'unknown question');
    return raw as BriefField;
  };

  r.post('/roles/:id/questions/:key/answer', async (c) => {
    const role = own(c.get('user').id, c.req.param('id'));
    const k = key(c.req.param('key'));
    const value = await body(c, ANSWER_SCHEMA[k]);
    const skipped = repo.getSkipped<BriefField>(db, skipKey(role.id)).filter((f) => f !== k);
    repo.setSkipped(db, skipKey(role.id), skipped);
    const brief = applyAnswer(role.brief, k, value);
    brief.completeness = briefCompleteness(brief, skipped);
    const version = repo.saveBrief(db, role.id, brief);
    return c.json({ brief, version, questions: openQuestions(brief, skipped) });
  });

  r.post('/roles/:id/questions/:key/skip', (c) => {
    const role = own(c.get('user').id, c.req.param('id'));
    const k = key(c.req.param('key'));
    const skipped = [...new Set([...repo.getSkipped<BriefField>(db, skipKey(role.id)), k])];
    repo.setSkipped(db, skipKey(role.id), skipped);
    const brief = { ...role.brief, completeness: briefCompleteness(role.brief, skipped) };
    repo.saveBrief(db, role.id, brief);
    return c.json({ questions: openQuestions(brief, skipped), completeness: brief.completeness });
  });

  r.get('/roles/:id/shortlist', async (c) => {
    const role = own(c.get('user').id, c.req.param('id'));
    const all = await shortlist(role.id);
    const { items, withheld } = capCards(db, c.get('user').id, role.id, all.items);
    return c.json({ candidates: items, unseen: items.filter((i) => i.unseen).length, ready: role.brief.completeness >= 0.3, blind: role.blind, pay: payCheck(role.brief, repo.allJobs(db)), ...cappedFields(withheld) });
  });

  r.post('/roles/:id/candidates/:cid/seen', (c) => {
    const role = own(c.get('user').id, c.req.param('id'));
    const cid = c.req.param('cid');
    if (!repo.getCandidateRecord(db, cid)) throw new HttpError(404, 'candidate not found');
    db.run('INSERT OR IGNORE INTO cand_seen (role_id, candidate_id, seen_at) VALUES (?, ?, ?)', role.id, cid, nowIso());
    return c.json({ ok: true });
  });

  return r;
}
