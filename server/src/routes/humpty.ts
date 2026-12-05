import { Hono } from 'hono';
import { z } from 'zod';
import type { CandidateProfile } from '../../../shared/types.ts';
import { requireUser } from '../auth.ts';
import type { AuthEnv } from '../auth.ts';
import { ensureGreeting, humptyTurn } from '../brain/agents.ts';
import { diffProfile } from '../brain/heard.ts';
import { completeness, mergeProfile, missingFields } from '../brain/profile.ts';
import type { ProfileField } from '../brain/profile.ts';
import { applyProfileEdit, profileEditSchema, salaryRangeError, touchedQuestions } from '../brain/profileEdit.ts';
import { parseCv } from '../cv.ts';
import type { Db } from '../db.ts';
import { nowIso } from '../db.ts';
import { embed, embedCached } from '../embed.ts';
import { matchJobs } from '../matching.ts';
import { evaluateAnswer, pickQuestion } from '../mock.ts';
import * as repo from '../repo.ts';
import { decideIntro, runCandidateDigest, salaryBenchmark } from '../services.ts';
import { uid } from '../text.ts';
import { llmFor } from '../userllm.ts';
import { rateLimit } from '../auth.ts';
import { deleteDraft, listDrafts } from '../drafts.ts';
import { outreachDraft } from '../outreach.ts';
import { TRACKER_STATUSES, followUpDraft, listTracker, saveTracker } from '../tracker.ts';
import type { TrackerStatus } from '../tracker.ts';
import { HttpError, body, sse } from './util.ts';

const profileEdit = z.object({
  currentTitle: z.string().max(100).optional(), currentCompany: z.string().max(100).optional(),
  yearsExperience: z.number().min(0).max(50).optional(), skills: z.array(z.string().max(40)).max(40).optional(),
  location: z.string().max(80).optional(), remotePref: z.enum(['remote', 'hybrid', 'onsite', 'any']).optional(),
  salaryMin: z.number().min(0).nullable().optional(), salaryMax: z.number().min(0).nullable().optional(),
  currency: z.string().length(3).optional(), goals: z.array(z.string().max(160)).max(8).optional(),
  dealbreakers: z.array(z.string().max(120)).max(8).optional(), openness: z.enum(['active', 'passive', 'not_looking']).optional(),
  seniority: z.enum(['junior', 'mid', 'senior', 'staff', 'lead']).optional(),
  needsSponsorship: z.boolean().optional(),
});

export function humptyRoutes(db: Db): Hono<AuthEnv> {
  const r = new Hono<AuthEnv>();
  r.use('*', requireUser(db, 'candidate'));

  r.get('/history', async (c) => {
    const u = c.get('user');
    const messages = await ensureGreeting(db, u, 'humpty', 'discover');
    const cand = repo.getOrCreateCandidate(db, u);
    return c.json({ messages, profile: cand.profile, networkOptIn: cand.networkOptIn });
  });

  r.post('/chat', async (c) => {
    const { text } = await body(c, z.object({ text: z.string().min(1).max(4000) }));
    return sse(c, humptyTurn({ db }, c.get('user'), text));
  });

  // `missing` uses the same field names and skip list as PATCH /profile, so the UI never has to guess what is still empty.
  r.get('/profile', (c) => {
    const u = c.get('user');
    const cand = repo.getOrCreateCandidate(db, u);
    return c.json({ ...cand, missing: missingFields(cand.profile, repo.getSkipped<ProfileField>(db, `humpty_skip:${u.id}`)) });
  });

  r.put('/profile', async (c) => {
    const edit = await body(c, profileEdit);
    const u = c.get('user');
    const cur = repo.getOrCreateCandidate(db, u).profile;
    const next = mergeProfile({ ...cur, skills: edit.skills ?? cur.skills, goals: edit.goals ?? cur.goals, dealbreakers: edit.dealbreakers ?? cur.dealbreakers }, {
      ...edit, skills: undefined, goals: undefined, dealbreakers: undefined, ...(edit.openness ? { opennessKnown: true } : {}),
    });
    const final: CandidateProfile = { ...next, skills: edit.skills ?? next.skills, goals: edit.goals ?? next.goals, dealbreakers: edit.dealbreakers ?? next.dealbreakers };
    if (edit.needsSponsorship !== undefined) final.needsSponsorship = edit.needsSponsorship;
    final.completeness = completeness(final);
    repo.saveProfile(db, u.id, final);
    return c.json({ profile: final });
  });

  // Set or clear any field, add/remove list items. Returns the new profile, its completeness, what is still missing and what changed.
  r.patch('/profile', async (c) => {
    const edit = await body(c, profileEditSchema);
    const u = c.get('user');
    const skey = `humpty_skip:${u.id}`;
    const touched = touchedQuestions(edit);
    const skipped = repo.getSkipped<ProfileField>(db, skey).filter((f) => !touched.includes(f));
    const before = repo.getOrCreateCandidate(db, u).profile;
    const profile = applyProfileEdit(before, edit, skipped);
    const rangeError = salaryRangeError(profile);
    if (rangeError) throw new HttpError(400, rangeError);
    repo.setSkipped(db, skey, skipped);
    repo.saveProfile(db, u.id, profile);
    return c.json({ profile, completeness: profile.completeness, missing: missingFields(profile, skipped), changes: diffProfile(before, profile) });
  });

  // Paste a CV: preview what would be read, then apply. The text is parsed and dropped, never stored.
  r.post('/cv', async (c) => {
    const { text, apply, bullets } = await body(c, z.object({
      text: z.string().min(80, 'Paste more of your CV (at least a few lines).').max(30000), apply: z.boolean().default(false),
      /** achievement lines the person ticked in the preview; only these are kept (none when omitted) */
      bullets: z.array(z.string().max(400)).max(60).optional(),
    }));
    const result = parseCv(text);
    if (!result.found.length) throw new HttpError(400,'Could not find a job title, skills or dates in that text. Paste the experience and skills sections.');
    const roles = result.patch.experience ?? [];
    if (!apply) return c.json({ found: result.found, ignored: result.ignored, applied: false, roles });
    const u = c.get('user');
    const approved = new Set(bullets ?? []);
    const experience = roles.map((r) => { const kept = (r.bullets ?? []).filter((x) => approved.has(x)); return kept.length ? { ...r, bullets: kept } : { title: r.title, company: r.company, period: r.period }; });
    const merged = mergeProfile(repo.getOrCreateCandidate(db, u).profile, { ...result.patch, ...(roles.length ? { experience } : {}) });
    repo.saveProfile(db, u.id, merged);
    return c.json({ found: result.found, ignored: result.ignored, applied: true, profile: merged });
  });

  r.post('/network', async (c) => {
    const { optIn } = await body(c, z.object({ optIn: z.boolean() }));
    repo.setNetworkOptIn(db, c.get('user').id, optIn);
    return c.json({ networkOptIn: optIn });
  });

  r.get('/matches', async (c) => {
    const u = c.get('user');
    const { profile } = repo.getOrCreateCandidate(db, u);
    const votes = new Map(db.all<{ job_id: string; vote: number }>('SELECT job_id, vote FROM job_votes WHERE user_id = ?', u.id).map((v) => [v.job_id, v.vote]));
    const matches = await matchJobs(profile, repo.allJobs(db), { embed: (t) => embed(db, t), embedDoc: (t) => embedCached(db, t), votes, min: 45, limit: 30 });
    const tracked = new Set(db.all<{ job_id: string }>('SELECT job_id FROM tracker WHERE user_id = ?', u.id).map((t) => t.job_id));
    return c.json({ matches: matches.filter((m) => votes.get(m.job.id) !== -1).map((m) => ({ ...m, tracked: tracked.has(m.job.id) })), ready: profile.completeness >= 0.4 });
  });

  r.post('/jobs/:id/vote', async (c) => {
    const { vote } = await body(c, z.object({ vote: z.union([z.literal(1), z.literal(-1), z.literal(0)]) }));
    const u = c.get('user');
    const id = c.req.param('id');
    if (!repo.getJob(db, id)) throw new HttpError(404, 'job not found');
    if (vote === 0) db.run('DELETE FROM job_votes WHERE user_id = ? AND job_id = ?', u.id, id);
    else db.run('INSERT OR REPLACE INTO job_votes (user_id, job_id, vote) VALUES (?, ?, ?)', u.id, id, vote);
    return c.json({ ok: true });
  });

  // items carry appliedAt, nextActionAt (follow-up date), followUpNote, followUpDue, postingClosed and, when due, a follow-up draft
  r.get('/tracker', (c) => {
    const u = c.get('user');
    return c.json({ items: listTracker(db, u.id).map((t) => ({ ...t, followUpDraft: t.followUpDue ? followUpDraft(t.job, u.name, t.appliedAt) : null })) });
  });

  r.put('/tracker/:jobId', async (c) => {
    const b = await body(c, z.object({
      status: z.enum(TRACKER_STATUSES as [TrackerStatus, ...TrackerStatus[]]), note: z.string().max(500).optional(),
      nextActionAt: z.string().datetime({ offset: true }).nullable().optional(), followUpNote: z.string().max(500).optional(),
    }));
    const jobId = c.req.param('jobId');
    if (!repo.getJob(db, jobId)) throw new HttpError(404, 'job not found');
    saveTracker(db, c.get('user').id, jobId, { ...b, nextActionAt: b.nextActionAt === undefined || b.nextActionAt === null ? b.nextActionAt : new Date(b.nextActionAt).toISOString() });
    return c.json({ ok: true });
  });

  // Application drafts autopilot prepared (tailorTop). Read and delete only: they are never sent anywhere.
  r.get('/drafts', (c) => c.json({ drafts: listDrafts(db, c.get('user').id) }));
  r.delete('/drafts/:id', (c) => {
    if (!deleteDraft(db, c.get('user').id, c.req.param('id'))) throw new HttpError(404, 'draft not found');
    return c.json({ ok: true });
  });

  // A note the candidate can send the hiring team themselves (board roles have no employer here to introduce them to).
  r.post('/jobs/:id/outreach-draft', (c) => {
    const u = c.get('user');
    if (!rateLimit(`outreach:${u.id}`, 30, 3600_000)) throw new HttpError(429, 'outreach drafts are limited to 30 an hour');
    const job = repo.getJob(db, c.req.param('id'));
    if (!job) throw new HttpError(404, 'job not found');
    const { profile } = repo.getOrCreateCandidate(db, u);
    if (!profile.currentTitle && !profile.skills.length) throw new HttpError(400, 'your profile has no title or skills yet; add them (or import your CV) first, so the note has something true to say');
    return c.json({ jobId: job.id, job: { title: job.title, company: job.company }, ...outreachDraft(profile, u.name, job) });
  });

  r.delete('/tracker/:jobId', (c) => {
    db.run('DELETE FROM tracker WHERE user_id = ? AND job_id = ?', c.get('user').id, c.req.param('jobId'));
    return c.json({ ok: true });
  });

  r.get('/intros', (c) => {
    const u = c.get('user');
    const intros = repo.introsForCandidate(db, u.id).map((i) => {
      const role = repo.getRole(db, i.roleId);
      return { id: i.id, status: i.status, pitch: i.pitch, createdAt: i.createdAt, role: role ? { title: role.title, company: role.company } : null };
    });
    return c.json({ intros });
  });

  r.post('/intros/:id/decide', async (c) => {
    const { accept } = await body(c, z.object({ accept: z.boolean() }));
    const u = c.get('user');
    const intro = repo.introsForCandidate(db, u.id).find((i) => i.id === c.req.param('id'));
    if (!intro) throw new HttpError(404, 'intro not found');
    // a withdrawn request (the employer passed, or you withdrew) cannot be answered: answering would share details nobody is waiting for
    if (intro.status !== 'requested') throw new HttpError(409, `this introduction is already ${intro.status}`);
    await decideIntro(db, intro, accept);
    return c.json({ ok: true, status: accept ? 'accepted' : 'declined' });
  });

  r.post('/mock/question', async (c) => {
    const b = await body(c, z.object({ jobId: z.string().optional(), n: z.number().int().min(0).max(50).default(0) }));
    const { profile } = repo.getOrCreateCandidate(db, c.get('user'));
    const job = b.jobId ? repo.getJob(db, b.jobId) : undefined;
    return c.json({ question: pickQuestion(job, profile.skills, b.n), job: job ? { id: job.id, title: job.title, company: job.company } : null });
  });

  r.post('/mock/feedback', async (c) => {
    const b = await body(c, z.object({ question: z.string().max(500), answer: z.string().min(1).max(4000) }));
    return c.json(await evaluateAnswer(b.question, b.answer, llmFor(db, c.get('user').id)));
  });

  r.get('/salary', (c) => {
    const { profile } = repo.getOrCreateCandidate(db, c.get('user'));
    const bench = salaryBenchmark(repo.allJobs(db), profile);
    return c.json({ benchmark: bench, yours: profile.salaryMin ? { min: profile.salaryMin, max: profile.salaryMax, currency: profile.currency } : null });
  });

  r.post('/digest', async (c) => c.json({ sent: await runCandidateDigest(db, c.get('user'), true) }));

  return r;
}
