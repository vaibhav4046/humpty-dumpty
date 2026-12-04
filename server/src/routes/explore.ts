import { Hono } from 'hono';
import type { Job, JobMatch } from '../../../shared/types.ts';
import { assertVerified, requireUser } from '../auth.ts';
import type { AuthEnv } from '../auth.ts';
import type { Db } from '../db.ts';
import { nowIso } from '../db.ts';
import { embed } from '../embed.ts';
import { applyVisaFilter, companyCards, toFeedItem } from '../feed.ts';
import type { FeedItem } from '../feed.ts';
import { matchJobs } from '../matching.ts';
import * as repo from '../repo.ts';
import { expressInterest } from '../services.ts';
import { HttpError } from './util.ts';

const idSet = (db: Db, table: 'tracker' | 'job_seen', userId: string): Set<string> =>
  new Set(db.all<{ job_id: string }>(`SELECT job_id FROM ${table} WHERE user_id = ?`, userId).map((r) => r.job_id));

/** Explore: feed, job detail, companies and home digest. Mounted under /api/humpty. */
export function exploreRoutes(db: Db): Hono<AuthEnv> {
  const r = new Hono<AuthEnv>();
  r.use('*', requireUser(db, 'candidate'));

  async function context(userId: string, user: Parameters<typeof repo.getOrCreateCandidate>[1]) {
    const { profile } = repo.getOrCreateCandidate(db, user);
    const votes = new Map(db.all<{ job_id: string; vote: number }>('SELECT job_id, vote FROM job_votes WHERE user_id = ?', userId).map((v) => [v.job_id, v.vote]));
    const corpus = repo.allJobs(db);
    const ctx = { corpus, tracked: idSet(db, 'tracker', userId), seen: idSet(db, 'job_seen', userId), needsSponsorship: profile.needsSponsorship };
    return { profile, votes, corpus, ctx };
  }

  r.get('/feed', async (c) => {
    const u = c.get('user');
    const { profile, votes, corpus, ctx } = await context(u.id, u);
    const matches = await matchJobs(profile, corpus, { embed: (t) => embed(db, t), votes, min: 35, limit: 80 });
    const live = matches.filter((m: JobMatch) => votes.get(m.job.id) !== -1);
    const all = applyVisaFilter(live.map((m) => toFeedItem(m, ctx)), profile);
    const top = all.items.slice(0, 10);
    const recent = [...all.items].sort((a, b) => Date.parse(b.job.postedAt) - Date.parse(a.job.postedAt) || b.score - a.score).slice(0, 40);
    return c.json({
      ready: profile.completeness >= 0.4, top, recent,
      unseen: all.items.filter((i) => i.unseen).length, hiddenForVisa: all.hidden, needsSponsorship: profile.needsSponsorship ?? null,
    });
  });

  r.get('/jobs/:id', async (c) => {
    const u = c.get('user');
    const job = repo.getJob(db, c.req.param('id'));
    if (!job) throw new HttpError(404, 'job not found');
    const { profile, votes, corpus, ctx } = await context(u.id, u);
    // Score against the whole corpus (TF-IDF is relative), so the number matches the list the user clicked from.
    const m = (await matchJobs(profile, corpus, { embed: (t) => embed(db, t), votes, min: 0, limit: corpus.length })).find((x) => x.job.id === job.id);
    if (!m) throw new HttpError(404, 'job not found');
    const item: FeedItem = toFeedItem(m, ctx);
    const similar = corpus.filter((j) => j.company === job.company && j.id !== job.id).slice(0, 5).map((j: Job) => ({ id: j.id, title: j.title, location: j.location }));
    return c.json({ item, similar });
  });

  /** Apply to a directly listed role. Applying is the consent: Dumpty's owner receives the profile summary and contact details. */
  r.post('/jobs/:id/interest', async (c) => {
    const u = c.get('user');
    assertVerified(u);
    const { profile } = repo.getOrCreateCandidate(db, u);
    if (profile.completeness < 0.4) throw new HttpError(400, 'finish a bit more of your Humpty interview first, so the employer gets a useful profile');
    try {
      return c.json(await expressInterest(db, u, c.req.param('id')));
    } catch (e) {
      throw new HttpError(404, e instanceof Error ? e.message : 'failed');
    }
  });

  r.post('/jobs/:id/seen', (c) => {
    const id = c.req.param('id');
    if (!repo.getJob(db, id)) throw new HttpError(404, 'job not found');
    db.run('INSERT OR IGNORE INTO job_seen (user_id, job_id, seen_at) VALUES (?, ?, ?)', c.get('user').id, id, nowIso());
    return c.json({ ok: true });
  });

  r.get('/companies', async (c) => {
    const u = c.get('user');
    const { profile, votes, corpus } = await context(u.id, u);
    const matches = await matchJobs(profile, corpus, { embed: (t) => embed(db, t), votes, min: 0, limit: 500 });
    const cards = companyCards(corpus, new Map(matches.map((m) => [m.job.id, m.score])));
    return c.json({ companies: cards.slice(0, 60), ready: profile.completeness >= 0.4 });
  });

  r.get('/home', async (c) => {
    const u = c.get('user');
    const { profile, votes, corpus, ctx } = await context(u.id, u);
    const matches = await matchJobs(profile, corpus, { embed: (t) => embed(db, t), votes, min: 35, limit: 80 });
    const items = applyVisaFilter(matches.filter((m) => votes.get(m.job.id) !== -1).map((m) => toFeedItem(m, ctx)), profile).items;
    const tracked = db.all<{ job_id: string; status: string; updated_at: string }>('SELECT job_id, status, updated_at FROM tracker WHERE user_id = ? ORDER BY updated_at DESC LIMIT 3', u.id)
      .flatMap((t) => { const job = repo.getJob(db, t.job_id); return job ? [{ job, status: t.status, updatedAt: t.updated_at }] : []; });
    const scoreById = new Map(matches.map((m) => [m.job.id, m.score]));
    return c.json({
      firstName: u.name.split(/\s+/)[0] ?? u.name, ready: profile.completeness >= 0.4,
      newForYou: items.filter((i) => i.unseen).length, topPicks: items.slice(0, 3), recentlyTracked: tracked,
      topCompanies: companyCards(corpus, scoreById).slice(0, 3), askSponsorship: profile.needsSponsorship === undefined,
    });
  });

  return r;
}
