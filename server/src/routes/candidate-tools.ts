import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import { rateLimit, requireUser } from '../auth.ts';
import type { AuthEnv } from '../auth.ts';
import type { Db } from '../db.ts';
import { embed } from '../embed.ts';
import { fitAdvice } from '../fit.ts';
import { guardedHttp } from '../ingest/http.ts';
import type { HttpFn } from '../ingest/http.ts';
import { learnedAdjust } from '../learn.ts';
import { completeChat, llmReadyFor } from '../llm.ts';
import type { LlmTarget } from '../llm.ts';
import { llmFor } from '../userllm.ts';
import { checkPosting } from '../postings.ts';
import { textToPdf } from '../pdf.ts';
import * as repo from '../repo.ts';
import { isPublicHttpUrl } from '../services.ts';
import { tailor } from '../tailor.ts';
import type { DraftFn } from '../tailor.ts';
import { HttpError, body } from './util.ts';

/** Everything that touches the network or a model, swappable so tests never do. */
export interface ToolDeps { http: HttpFn; guard: (url: string) => Promise<boolean>; draft: (target?: LlmTarget) => DraftFn | null }
const modelDraft = (target?: LlmTarget): DraftFn | null => (llmReadyFor(target) ? (p) => completeChat([{ role: 'system', content: p.system }, { role: 'user', content: p.user }], { temperature: 0.2, maxTokens: 450, target }) : null);
export const toolDeps: ToolDeps = { http: guardedHttp, guard: isPublicHttpUrl, draft: modelDraft };

const httpUrl = z.string().min(8).max(600).refine((s) => /^https?:\/\//i.test(s), 'must be an http(s) address');
const livenessBody = z.object({ jobId: z.string().min(1).max(120).optional(), url: httpUrl.optional() })
  .refine((b) => !!b.jobId !== !!b.url, 'send exactly one of jobId or url');
const jobBody = z.object({ jobId: z.string().min(1).max(120) });
const tailorBody = jobBody.extend({ cvText: z.string().max(30000).optional() });
const pdfBody = tailorBody.extend({ document: z.enum(['cv', 'cover-letter']) });

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'draft';

/**
 * Candidate tools, mounted at /api/humpty/tools. Every one is a draft or a read: nothing is applied, submitted or emailed.
 * A pasted CV (`cvText`) is used for this one request and dropped; it is never stored.
 */
export function candidateToolRoutes(db: Db, deps: ToolDeps = toolDeps): Hono<AuthEnv> {
  const r = new Hono<AuthEnv>();
  r.use('*', requireUser(db, 'candidate'));
  const limit = (key: string, max: number, ms: number, msg: string): void => { if (!rateLimit(key, max, ms)) throw new HttpError(429, msg); };
  const jobOr404 = (id: string) => repo.getJob(db, id) ?? (() => { throw new HttpError(404, 'unknown job'); })();

  r.post('/liveness', async (c) => {
    const u = c.get('user');
    const b = await body(c, livenessBody);
    limit(`tools:live:${u.id}`, 30, 600_000, 'too many checks, wait a few minutes');
    if (b.url) limit(`tools:liveurl:${u.id}`, 10, 3600_000, 'address checks are limited to 10 an hour');
    const check = await checkPosting(db, b.jobId ? { job: jobOr404(b.jobId) } : { url: b.url! }, { http: deps.http, guard: deps.guard });
    return c.json({ ...check, notice: 'Read only: public pages and public job-board endpoints, never behind a login.' });
  });

  r.post('/fit', async (c) => {
    const u = c.get('user');
    const { jobId } = await body(c, jobBody);
    limit(`tools:fit:${u.id}`, 60, 600_000, 'too many fit checks, wait a few minutes');
    const job = jobOr404(jobId);
    const { profile } = repo.getOrCreateCandidate(db, u);
    const votes = new Map(db.all<{ job_id: string; vote: number }>('SELECT job_id, vote FROM job_votes WHERE user_id = ?', u.id).map((v) => [v.job_id, v.vote]));
    return c.json(await fitAdvice(profile, job, repo.allJobs(db), { embed: (t) => embed(db, t), votes, learned: learnedAdjust(db, u.id) }));
  });

  const draftFor = async (c: Context<AuthEnv>, b: z.infer<typeof tailorBody>) => {
    const u = c.get('user');
    limit(`tools:tailor:${u.id}`, 20, 3600_000, 'tailoring is limited to 20 drafts an hour');
    const job = jobOr404(b.jobId);
    const { profile } = repo.getOrCreateCandidate(db, u);
    if (!profile.currentTitle && !profile.experience?.length && !profile.skills.length) throw new HttpError(400, 'your profile has no experience or skills yet; add them (or import your CV) first, so there is something true to tailor');
    return { job, result: await tailor({ profile, name: u.name, job, cvText: b.cvText, draft: deps.draft(llmFor(db, u.id)) }) };
  };

  r.post('/tailor', async (c) => {
    const { job, result } = await draftFor(c, await body(c, tailorBody));
    return c.json({ jobId: job.id, job: { title: job.title, company: job.company }, ...result });
  });

  r.post('/pdf', async (c) => {
    const b = await body(c, pdfBody);
    const { job, result } = await draftFor(c, b);
    const text = b.document === 'cv' ? result.cv : result.coverLetter;
    const pdf = textToPdf(text, `${b.document === 'cv' ? 'CV' : 'Cover letter'} - ${job.title} at ${job.company}`);
    return c.body(new Uint8Array(pdf), 200, {
      'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${slug(c.get('user').name)}-${slug(job.company)}-${b.document}.pdf"`,
      'x-humpty-draft': 'true', 'cache-control': 'no-store',
    });
  });

  return r;
}
