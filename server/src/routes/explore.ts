import { Hono } from 'hono';
import type { Job, JobMatch } from '../../../shared/types.ts';
import { assertVerified, requireUser } from '../auth.ts';
import type { AuthEnv } from '../auth.ts';
import type { Db } from '../db.ts';
import { nowIso } from '../db.ts';
import { embed, embedCached } from '../embed.ts';
import { pendingIntros } from '../consent.ts';
import { applyVisaFilter, companyCards, toFeedItem, visaSignal } from '../feed.ts';
import type { FeedItem } from '../feed.ts';
import { passesFilters, searchQuery, topPay } from '../jobSearch.ts';
import { learnedAdjust, shouldExplore } from '../learn.ts';
import { rememberShown, withChanges } from '../matchHistory.ts';
import { matchJobs } from '../matching.ts';
import * as repo from '../repo.ts';
import { expressInterest } from '../services.ts';
import { getUserSettings } from '../settings.ts';
import { hash32 as hash } from '../text.ts';
import { HttpError } from './util.ts';

const DAY_MS = 86_400_000;
const EXPLORE_MAX = 3;
const EXPLORE_SLOTS = [3, 6, 9];

/** The person's own "hide roles older than N days" setting. Tracked roles stay visible. Roles with no readable date stay too. */
function freshJobs(jobs: Job[], days: number | null, tracked: Set<string>): Job[] {
  if (days === null) return jobs;
  const cutoff = Date.now() - days * DAY_MS;
  return jobs.filter((j) => { const t = Date.parse(j.postedAt); return tracked.has(j.id) || !Number.isFinite(t) || t >= cutoff; });
}

/** A few off-profile roles (the ones the ranking hid as unrelated), picked deterministically, never ones that break a hard rule. At least one when any exist. */
function pickExploration<T extends { job: Job }>(userId: string, pool: T[]): T[] {
  const seed = new Date().toISOString().slice(0, 10);
  const picked = pool.filter((_, i) => shouldExplore(userId, i, seed)).slice(0, EXPLORE_MAX);
  return picked.length || !pool.length ? picked : [pool[hash(userId + seed) % pool.length]];
}

function mixIn<T>(items: T[], extras: T[]): T[] {
  const out = [...items];
  extras.forEach((x, i) => out.splice(Math.min(EXPLORE_SLOTS[i] ?? out.length, out.length), 0, x));
  return out;
}

const idSet = (db: Db, table: 'tracker' | 'job_seen', userId: string): Set<string> =>
  new Set(db.all<{ job_id: string }>(`SELECT job_id FROM ${table} WHERE user_id = ?`, userId).map((r) => r.job_id));

// One person's full ranking, reused while nothing it depends on changes: paging, sorting, filtering and moving between the
// feed, home and a job page then cost no re-ranking. The key holds every input (profile, votes, learned weights, the job table's
// version and the freshness setting); the TTL covers the rest (the day's date cutoff, job embeddings filled in the background).
const RANK_TTL_MS = 60_000;
const RANK_USERS_MAX = 500;
const rankCache = new Map<string, { key: string; at: number; ranked: Promise<JobMatch[]> }>();

function cachedRanking(slot: string, key: string, rank: () => Promise<JobMatch[]>): Promise<JobMatch[]> {
  const hit = rankCache.get(slot);
  if (hit && hit.key === key && Date.now() - hit.at < RANK_TTL_MS) return hit.ranked;
  const ranked = rank();
  ranked.catch(() => rankCache.delete(slot)); // never keep a failure
  rankCache.delete(slot);
  if (rankCache.size >= RANK_USERS_MAX) rankCache.delete(rankCache.keys().next().value as string);
  rankCache.set(slot, { key, at: Date.now(), ranked });
  return ranked;
}

/** Explore: feed, job detail, companies and home digest. Mounted under /api/humpty. */
export function exploreRoutes(db: Db): Hono<AuthEnv> {
  const r = new Hono<AuthEnv>();
  r.use('*', requireUser(db, 'candidate'));

  async function context(userId: string, user: Parameters<typeof repo.getOrCreateCandidate>[1]) {
    const { profile } = repo.getOrCreateCandidate(db, user);
    const votes = new Map(db.all<{ job_id: string; vote: number }>('SELECT job_id, vote FROM job_votes WHERE user_id = ?', userId).map((v) => [v.job_id, v.vote]));
    const everything = repo.allJobs(db);
    const tracked = idSet(db, 'tracker', userId);
    const settings = getUserSettings(db, userId);
    const corpus = freshJobs(everything, settings.feed.hideOlderThanDays, tracked);
    const ctx = { corpus: everything, tracked, seen: idSet(db, 'job_seen', userId), needsSponsorship: profile.needsSponsorship };
    const learned = learnedAdjust(db, userId);
    /** Every open role this person may see (or, with 'all', ignoring their freshness setting), best first, nothing dropped. */
    const ranking = (which: 'fresh' | 'all' = 'fresh'): Promise<JobMatch[]> => {
      const jobs = which === 'all' ? everything : corpus;
      const key = JSON.stringify([repo.jobsVersion(db), settings.feed.hideOlderThanDays, profile, [...votes], learned, [...tracked].sort()]);
      return cachedRanking(`${userId}:${which}`, key, () =>
        matchJobs(profile, jobs, { embed: (t) => embed(db, t), embedDoc: (t) => embedCached(db, t), votes, learned, min: 0, limit: jobs.length }));
    };
    return { profile, votes, corpus, everything, ctx, learned, ranking, exploration: settings.feed.exploration };
  }

  r.get('/feed', async (c) => {
    const u = c.get('user');
    const { profile, votes, ctx, ranking, exploration } = await context(u.id, u);
    const ranked = await ranking();
    const matches = ranked.filter((m) => m.score >= 35).slice(0, 80);
    const live = withChanges(db, u.id, profile, matches.filter((m: JobMatch) => votes.get(m.job.id) !== -1));
    rememberShown(db, u.id, live);
    const all = applyVisaFilter(live.map((m) => toFeedItem(m, ctx)), profile);
    const off = exploration
      ? applyVisaFilter(pickExploration(u.id, ranked.filter((m) => m.hidden === 'unrelated' && votes.get(m.job.id) !== -1)).map((m) => ({ ...toFeedItem(m, ctx), exploration: true as const })), profile).items
      : [];
    const top = mixIn(all.items.slice(0, 10), off);
    const recent = [...all.items].sort((a, b) => Date.parse(b.job.postedAt) - Date.parse(a.job.postedAt) || b.score - a.score).slice(0, 40);
    return c.json({
      ready: profile.completeness >= 0.4, top, recent,
      unseen: all.items.filter((i) => i.unseen).length, hiddenForVisa: all.hidden, needsSponsorship: profile.needsSponsorship ?? null,
    });
  });

  /** Keyword search and filters over open roles, with a "why not" count of what the rules hid. See docs/API-MATCHING.md. */
  r.get('/jobs', async (c) => {
    const u = c.get('user');
    const parsed = searchQuery.safeParse(c.req.query());
    if (!parsed.success) throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join('.') || 'query'}: ${i.message}`).join('; '));
    const f = parsed.data;
    const { profile, votes, ctx, ranking } = await context(u.id, u);
    const currency = f.currency ?? profile.currency;
    const all = await ranking();
    const matched = all.filter((m) => passesFilters(m.job, f, currency));
    const hiddenReasons = { visa: 0, dealbreaker: 0, seniority: 0, unrelated: 0, passed: 0, closed: repo.closedJobs(db).filter((j) => passesFilters(j, f, currency)).length };
    const visible: JobMatch[] = [];
    const hiddenList: Array<{ m: JobMatch; why: keyof typeof hiddenReasons }> = [];
    for (const m of matched) {
      const why = m.hidden === 'dealbreaker' ? 'dealbreaker'
        : profile.needsSponsorship && visaSignal(m.job) === 'no_sponsor' ? 'visa'
          : m.hidden === 'seniority' ? 'seniority' : m.hidden === 'unrelated' ? 'unrelated' : votes.get(m.job.id) === -1 ? 'passed' : null;
      if (why) { hiddenReasons[why]++; hiddenList.push({ m, why }); } else visible.push(m);
    }
    const sorters = {
      match: (a: JobMatch, b: JobMatch) => b.score - a.score || a.job.id.localeCompare(b.job.id),
      recent: (a: JobMatch, b: JobMatch) => (Date.parse(b.job.postedAt) || 0) - (Date.parse(a.job.postedAt) || 0) || b.score - a.score,
      pay: (a: JobMatch, b: JobMatch) => (topPay(b.job, currency) ?? -1) - (topPay(a.job, currency) ?? -1) || b.score - a.score,
    };
    visible.sort(sorters[f.sort]);
    const page = withChanges(db, u.id, profile, visible.slice(f.offset, f.offset + f.limit));
    const unpriced = f.minSalary == null ? undefined : all.filter((m) => passesFilters(m.job, { ...f, minSalary: undefined }, currency) && topPay(m.job, currency) == null).length;
    return c.json({
      items: page.map((m) => toFeedItem(m, ctx)), total: visible.length, limit: f.limit, offset: f.offset, sort: f.sort,
      hiddenCount: hiddenList.length + hiddenReasons.closed, hiddenReasons,
      ...(unpriced === undefined ? {} : { unpricedExcluded: unpriced }),
      ...(f.includeHidden ? { hidden: hiddenList.slice(0, 50).map(({ m, why }) => ({ ...toFeedItem(m, ctx), hiddenReason: why })) } : {}),
      ready: profile.completeness >= 0.4, needsSponsorship: profile.needsSponsorship ?? null,
    });
  });

  r.get('/jobs/:id', async (c) => {
    const u = c.get('user');
    const job = repo.getJob(db, c.req.param('id'));
    if (!job) throw new HttpError(404, 'job not found');
    const { profile, everything: corpus, ctx, ranking } = await context(u.id, u);
    // Score against the whole corpus (TF-IDF is relative), so the number matches the list the user clicked from.
    const found = (await ranking('all')).find((x) => x.job.id === job.id);
    if (!found) throw new HttpError(404, 'job not found');
    const m = withChanges(db, u.id, profile, [found])[0];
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
    const { profile, corpus, ranking } = await context(u.id, u);
    const matches = (await ranking()).slice(0, 500);
    const cards = companyCards(corpus, new Map(matches.map((m) => [m.job.id, m.score])));
    return c.json({ companies: cards.slice(0, 60), ready: profile.completeness >= 0.4 });
  });

  r.get('/home', async (c) => {
    const u = c.get('user');
    const { profile, votes, corpus, ctx, ranking } = await context(u.id, u);
    const matches = (await ranking()).filter((m) => m.score >= 35).slice(0, 80);
    const visible = matches.filter((m) => votes.get(m.job.id) !== -1);
    const items = applyVisaFilter(withChanges(db, u.id, profile, visible).map((m) => toFeedItem(m, ctx)), profile).items;
    const pending = pendingIntros(db, u.id);
    const tracked = db.all<{ job_id: string; status: string; updated_at: string }>('SELECT job_id, status, updated_at FROM tracker WHERE user_id = ? ORDER BY updated_at DESC LIMIT 3', u.id)
      .flatMap((t) => { const job = repo.getJob(db, t.job_id); return job ? [{ job, status: t.status, updatedAt: t.updated_at }] : []; });
    const scoreById = new Map(matches.map((m) => [m.job.id, m.score]));
    return c.json({
      firstName: u.name.split(/\s+/)[0] ?? u.name, ready: profile.completeness >= 0.4,
      newForYou: items.filter((i) => i.unseen).length, topPicks: items.slice(0, 3), recentlyTracked: tracked,
      topCompanies: companyCards(corpus, scoreById).slice(0, 3), askSponsorship: profile.needsSponsorship === undefined,
      pendingIntros: pending.length, pendingIntroIds: pending.map((i) => i.id),
    });
  });

  return r;
}
