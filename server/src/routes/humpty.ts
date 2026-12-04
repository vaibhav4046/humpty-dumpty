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
import { embed } from '../embed.ts';
import { matchJobs } from '../matching.ts';
import { evaluateAnswer, pickQuestion } from '../mock.ts';
import * as repo from '../repo.ts';
import { decideIntro, runCandidateDigest, salaryBenchmark } from '../services.ts';
import { uid } from '../text.ts';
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
    const { text, apply } = await body(c, z.object({ text: z.string().min(80, 'Paste more of your CV (at least a few lines).').max(30000), apply: z.boolean().default(false) }));
    const result = parseCv(text);
    if (!result.found.length) throw new HttpError(400,'Could not find a job title, skills or dates in that text. Paste the experience and skills sections.');
    if (!apply) return c.json({ found: result.found, ignored: result.ignored, applied: false });
    const u = c.get('user');
    const merged = mergeProfile(repo.getOrCreateCandidate(db, u).profile, result.patch);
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
    const matches = await matchJobs(profile, repo.allJobs(db), { embed: (t) => embed(db, t), votes, min: 45, limit: 30 });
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

  r.get('/tracker', (c) => {
    const rows = db.all<{ id: string; job_id: string; status: string; note: string; updated_at: string }>('SELECT * FROM tracker WHERE user_id = ? ORDER BY updated_at DESC', c.get('user').id);
    return c.json({ items: rows.flatMap((t) => { const job = repo.getJob(db, t.job_id); return job ? [{ id: t.id, job, status: t.status, note: t.note, updatedAt: t.updated_at }] : []; }) });
  });

  r.put('/tracker/:jobId', async (c) => {
    const b = await body(c, z.object({ status: z.enum(['saved', 'applied', 'interviewing', 'offer', 'rejected']), note: z.string().max(500).optional() }));
    const jobId = c.req.param('jobId');
    if (!repo.getJob(db, jobId)) throw new HttpError(404, 'job not found');
    const u = c.get('user');
    db.run('INSERT INTO tracker (id, user_id, job_id, status, note, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, job_id) DO UPDATE SET status = excluded.status, note = excluded.note, updated_at = excluded.updated_at', uid('tr_'), u.id, jobId, b.status, b.note ?? '', nowIso());
    return c.json({ ok: true });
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
    return c.json(await evaluateAnswer(b.question, b.answer));
  });

  r.get('/salary', (c) => {
    const { profile } = repo.getOrCreateCandidate(db, c.get('user'));
    const bench = salaryBenchmark(repo.allJobs(db), profile);
    return c.json({ benchmark: bench, yours: profile.salaryMin ? { min: profile.salaryMin, max: profile.salaryMax, currency: profile.currency } : null });
  });

  r.post('/digest', async (c) => c.json({ sent: await runCandidateDigest(db, c.get('user'), true) }));

  return r;
}
