import { Hono } from 'hono';
import { z } from 'zod';
import type { HiringBrief, PipelineStage, User } from '../../../shared/types.ts';
import { assertVerified, rateLimit, requireUser } from '../auth.ts';
import type { AuthEnv } from '../auth.ts';
import { dumptyTurn, ensureGreeting } from '../brain/agents.ts';
import { briefCompleteness, briefFromText } from '../brain/brief.ts';
import type { Db } from '../db.ts';
import { companiesFor } from '../claims.ts';
import { groupBoard, pipelineItems, relevantNote, seenCandidate } from '../consent.ts';
import { checkSchedulingUrl } from '../hiring.ts';
import { logSignal } from '../learn.ts';
import { matchCandidates } from '../matching.ts';
import * as repo from '../repo.ts';
import { capCards, cappedFields } from '../cardcap.ts';
import { IntroBlocked, isPublicHttpUrl, requestIntro, runRoleDigest, searchForRole } from '../services.ts';
import { EMPLOYER_STAGES, MoveError, claimedCompany, employerMove, roleFunnel } from '../pipeline.ts';
import { getUserSettings } from '../settings.ts';
import { uid } from '../text.ts';
import { HttpError, body, sse } from './util.ts';
import { randomBytes } from 'node:crypto';

/** Each request emails a real person with text the employer wrote, so one account cannot fire them off without limit. */
export const INTROS_PER_DAY = 40;
/** Every event goes to every hook with up to 3 retries, so the hook count is the amplification factor. */
export const MAX_WEBHOOKS_PER_USER = 5;

const briefEdit = z.object({
  roleTitle: z.string().max(120).optional(), roleSummary: z.string().max(1500).optional(),
  seniority: z.enum(['junior', 'mid', 'senior', 'staff', 'lead']).optional(),
  criteria: z.array(z.object({ id: z.string().max(40), label: z.string().min(2).max(200), weight: z.number().int().min(1).max(5), must: z.boolean() })).max(12).optional(),
  skills: z.array(z.string().min(1).max(40)).max(15).optional(),
  signals: z.array(z.string().max(160)).max(8).optional(), antiSignals: z.array(z.string().max(160)).max(8).optional(),
  location: z.string().max(80).optional(), remote: z.enum(['remote', 'hybrid', 'onsite', 'any']).optional(),
  salaryMin: z.number().min(0).nullable().optional(), salaryMax: z.number().min(0).nullable().optional(),
  currency: z.string().length(3).optional(), equity: z.string().max(40).optional(), pitch: z.string().max(800).optional(),
  visa: z.boolean().optional(),
  team: z.string().max(120).optional(), reportsTo: z.string().max(120).optional(), whyOpen: z.string().max(300).optional(),
  interviewSteps: z.array(z.string().trim().min(1).max(120)).max(8).optional(), niceToHaves: z.array(z.string().trim().min(1).max(160)).max(8).optional(),
  dealbreakers: z.array(z.string().trim().min(1).max(160)).max(8).optional(),
  locations: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
});

export function dumptyRoutes(db: Db): Hono<AuthEnv> {
  const r = new Hono<AuthEnv>();
  r.use('*', requireUser(db, 'company'));

  const own = (userId: string, id: string) => {
    const role = repo.getRole(db, id);
    if (!role || role.ownerId !== userId) throw new HttpError(404, 'role not found');
    return role;
  };

  /** The employer's companies: adopted/claimed boards and their own roles, grouped by company. */
  r.get('/companies', (c) => c.json({ companies: companiesFor(db, c.get('user').id) }));

  r.get('/roles', (c) => c.json({ roles: repo.listRoles(db, c.get('user').id).map((x) => ({ ...x, pipelineCount: repo.pipelineFor(db, x.id).length })) }));

  /** The claimed company for a new role: by id (must be this user's verified claim), else by matching name. Null = unverified free text. */
  const companyFor = (u: User, companyId: string | undefined, name: string) => {
    const co = claimedCompany(db, u.id, { companyId, name });
    if (companyId && !co) throw new HttpError(403, 'that company is not one you have verified; claim its domain first');
    return co;
  };
  const newRole = (u: User, title: string, company: string, companyId: string | undefined, brief?: HiringBrief) => {
    const co = companyFor(u, companyId, company);
    return repo.createRole(db, u, title, co?.name || company, getUserSettings(db, u.id).hiring.blindFirst, { companyId: co?.id ?? null, brief });
  };

  r.post('/roles', async (c) => {
    const b = await body(c, z.object({ title: z.string().min(2).max(120), company: z.string().min(1).max(120), companyId: z.string().max(60).optional() }));
    return c.json({ role: newRole(c.get('user'), b.title, b.company, b.companyId) });
  });

  /** A role and its brief from a pasted job description: everything it states is filled in, the rest is asked in the chat. */
  r.post('/roles/from-text', async (c) => {
    const b = await body(c, z.object({ text: z.string().trim().min(40).max(20000), title: z.string().trim().min(2).max(120).optional(), company: z.string().trim().min(1).max(120).optional(), companyId: z.string().max(60).optional() })
      .refine((x) => x.company || x.companyId, 'company or companyId is required'));
    const u = c.get('user');
    const brief = briefFromText(b.text, b.title ?? '');
    const title = (brief.roleTitle || b.text.split('\n')[0]).trim().slice(0, 120);
    if (title.length < 2) throw new HttpError(400, 'could not find a role title; send one as title');
    const role = newRole(u, title, b.company ?? '', b.companyId, { ...brief, roleTitle: title });
    return c.json({ role, brief: role.brief });
  });

  /** A role from a posting on a job board of a company this user has claimed (domain-verified). */
  r.post('/roles/from-job/:jobId', async (c) => {
    const u = c.get('user');
    const job = repo.getJob(db, c.req.param('jobId'));
    if (!job) throw new HttpError(404, 'job not found');
    const co = db.get<{ id: string; name: string }>('SELECT id, name FROM companies WHERE board_id = ? AND claimed_by = ?', job.source, u.id);
    if (!co) throw new HttpError(403, 'import works for roles on a job board of a company you have claimed (Bring your roles, then verify the domain)');
    const fromText = briefFromText(`${job.title}\n${job.description}`, job.title);
    const brief: HiringBrief = {
      ...fromText,
      skills: [...new Set([...job.skills, ...fromText.skills])].slice(0, 15),
      seniority: job.seniority, levelKnown: fromText.levelKnown || !!job.seniority,
      location: fromText.location || job.location, remote: job.remote !== 'any' ? job.remote : fromText.remote,
      salaryMin: fromText.salaryMin ?? job.salaryMin, salaryMax: fromText.salaryMax ?? job.salaryMax, currency: fromText.salaryMin ? fromText.currency : job.currency || fromText.currency,
    };
    brief.completeness = briefCompleteness(brief);
    const role = repo.createRole(db, u, job.title.slice(0, 120), job.company || co.name, getUserSettings(db, u.id).hiring.blindFirst, { companyId: co.id, brief });
    return c.json({ role, brief: role.brief, fromJob: { id: job.id, url: job.sourceUrl ?? job.url } });
  });

  r.get('/roles/:id', (c) => c.json({ role: own(c.get('user').id, c.req.param('id')) }));

  r.patch('/roles/:id', async (c) => {
    const b = await body(c, z.object({ blind: z.boolean().optional(), listed: z.boolean().optional(), schedulingUrl: z.string().max(300).nullable().optional() }).refine((x) => x.blind !== undefined || x.listed !== undefined || x.schedulingUrl !== undefined, 'nothing to change'));
    const u = c.get('user');
    const role = own(u.id, c.req.param('id'));
    if (b.blind !== undefined) repo.setRoleBlind(db, role.id, b.blind);
    if (b.schedulingUrl !== undefined) {
      try { repo.setRoleSchedulingUrl(db, role.id, checkSchedulingUrl(b.schedulingUrl ?? '')); } catch (e) { throw new HttpError(400, e instanceof Error ? e.message : 'invalid schedulingUrl'); }
    }
    if (b.listed !== undefined) {
      if (b.listed) {
        assertVerified(u);
        if (!repo.listingFor(role)) throw new HttpError(400, 'finish the brief first: add at least one skill and reach 50% completeness');
      }
      repo.setRoleListed(db, role.id, b.listed);
    }
    const now = own(u.id, role.id);
    return c.json({ blind: now.blind, listed: !!now.listed, schedulingUrl: now.schedulingUrl ?? '' });
  });

  r.get('/roles/:id/history', async (c) => {
    const u = c.get('user');
    const role = own(u.id, c.req.param('id'));
    return c.json({ messages: await ensureGreeting(db, u, 'dumpty', role.id), role });
  });

  r.post('/chat', async (c) => {
    const b = await body(c, z.object({ roleId: z.string(), text: z.string().min(1).max(8000) }));
    return sse(c, dumptyTurn({ db }, c.get('user'), b.roleId, b.text));
  });

  r.put('/roles/:id/brief', async (c) => {
    const edit = await body(c, briefEdit);
    const role = own(c.get('user').id, c.req.param('id'));
    const brief: HiringBrief = { ...role.brief, ...edit, ...(edit.pitch !== undefined ? { pitchDrafted: false } : {}), ...(edit.locations && !edit.location ? { location: edit.locations.join(' or ') } : {}), levelKnown: edit.seniority ? true : role.brief.levelKnown, salaryMin: edit.salaryMin === undefined ? role.brief.salaryMin : edit.salaryMin, salaryMax: edit.salaryMax === undefined ? role.brief.salaryMax : edit.salaryMax };
    brief.completeness = briefCompleteness(brief);
    const version = repo.saveBrief(db, role.id, brief);
    return c.json({ brief, version });
  });

  r.get('/roles/:id/brief/versions', (c) => {
    own(c.get('user').id, c.req.param('id'));
    return c.json({ versions: repo.briefVersions(db, c.req.param('id')) });
  });

  r.post('/roles/:id/brief/restore', async (c) => {
    const { version } = await body(c, z.object({ version: z.number().int().min(1) }));
    const role = own(c.get('user').id, c.req.param('id'));
    const v = repo.briefVersions(db, role.id).find((x) => x.version === version);
    if (!v) throw new HttpError(404, 'version not found');
    return c.json({ brief: v.brief, version: repo.saveBrief(db, role.id, v.brief) });
  });

  r.get('/roles/:id/candidates', async (c) => {
    const role = own(c.get('user').id, c.req.param('id'));
    const excluded = new Set((JSON.parse(db.kvGet(`exclude:${role.id}`) ?? '[]') as string[]));
    const all = await searchForRole(db, role.id);
    const { items: candidates, withheld } = capCards(db, c.get('user').id, role.id, all.filter((x) => x.stage === 'new' && !excluded.has(x.name.toLowerCase())));
    return c.json({ candidates, ready: role.brief.completeness >= 0.3, blind: role.blind, ...cappedFields(withheld) });
  });

  const act = (name: 'save' | 'pass') => async (c: import('hono').Context<AuthEnv>) => {
    const b = await body(c, z.object({ note: z.string().max(500).optional(), candidateNote: z.string().max(300).optional() }).default({}));
    const role = own(c.get('user').id, c.req.param('id') as string);
    const cid = c.req.param('cid') as string;
    if (!repo.getCandidateRecord(db, cid)) throw new HttpError(404, 'candidate not found');
    const seen = await seenCandidate(db, role.id, cid);
    logSignal(db, { userId: c.get('user').id, kind: name, subjectId: cid, ...(seen ?? {}), note: relevantNote(b.note, role.brief) });
    try {
      employerMove(db, c.get('user'), role, cid, name === 'save' ? 'saved' : 'archived', b.note, b.candidateNote);
    } catch (e) {
      if (e instanceof MoveError) throw new HttpError(e.status, e.message);
      throw e;
    }
    repo.addFeedback(db, role.id, cid, name, b.note ?? '');
    return c.json({ ok: true });
  };
  r.post('/roles/:id/candidates/:cid/save', act('save'));
  r.post('/roles/:id/candidates/:cid/pass', act('pass'));

  r.post('/roles/:id/candidates/:cid/intro', async (c) => {
    const u = c.get('user');
    own(u.id, c.req.param('id'));
    assertVerified(u);
    if (!rateLimit(`intro:${u.id}`, INTROS_PER_DAY, 24 * 3600_000)) throw new HttpError(429, `intro requests are limited to ${INTROS_PER_DAY} a day per account`);
    try {
      const seen = await seenCandidate(db, c.req.param('id'), c.req.param('cid'));
      const intro = await requestIntro(db, u, c.req.param('id'), c.req.param('cid'));
      logSignal(db, { userId: u.id, kind: 'intro_requested', subjectId: c.req.param('cid'), ...(seen ?? {}) });
      return c.json({ intro });
    } catch (e) {
      throw new HttpError(e instanceof IntroBlocked ? 403 : 404, e instanceof Error ? e.message : 'failed');
    }
  });

  r.get('/roles/:id/pipeline', async (c) => {
    const role = own(c.get('user').id, c.req.param('id'));
    return c.json({ items: await pipelineItems(db, role) });
  });

  /** The board grouped by stage, with counts. Names stay hidden in blind mode until the candidate said yes. */
  r.get('/roles/:id/pipeline/board', async (c) => {
    const role = own(c.get('user').id, c.req.param('id'));
    return c.json({ ...groupBoard(await pipelineItems(db, role)), blind: role.blind });
  });

  const STAGES = ['saved', 'intro_requested', 'intro_made', 'screen', 'interview', 'offer', 'archived', 'hired', 'withdrawn'] as const;
  /** candidateNote: an optional kind word passed on to the candidate when they are archived or hired. note stays private to the employer. */
  const moveStage = async (c: import('hono').Context<AuthEnv>) => {
    const b = await body(c, z.object({ stage: z.enum(STAGES), note: z.string().max(500).optional(), candidateNote: z.string().max(300).optional() }));
    const u = c.get('user');
    const role = own(u.id, c.req.param('id') as string);
    const cid = c.req.param('cid') as string;
    if (!repo.pipelineFor(db, role.id).some((e) => e.candidateId === cid)) throw new HttpError(404, 'not in pipeline');
    let moved: ReturnType<typeof employerMove>;
    try {
      moved = employerMove(db, u, role, cid, b.stage, b.note, b.candidateNote);
    } catch (e) {
      if (e instanceof MoveError) throw new HttpError(e.status, `${e.message} (you can move this candidate to: ${EMPLOYER_STAGES.join(', ')} where the rules allow)`);
      throw e;
    }
    if (moved.from !== b.stage && (b.stage === 'saved' || b.stage === 'archived' || b.stage === 'hired')) {
      logSignal(db, { userId: u.id, kind: b.stage === 'archived' ? 'pass' : 'save', subjectId: cid, note: relevantNote(b.note, role.brief) });
    }
    const entry = repo.pipelineFor(db, role.id).find((e) => e.candidateId === cid);
    return c.json({ entry, notified: moved.notified, board: { ...groupBoard(await pipelineItems(db, role)), blind: role.blind } });
  };
  r.put('/roles/:id/pipeline/:cid', moveStage);
  r.post('/roles/:id/pipeline/:cid', moveStage);

  /** Funnel analytics from the stage-change log: reached per stage, conversion between stages, median days from intro to hire. */
  r.get('/roles/:id/funnel', (c) => {
    const role = own(c.get('user').id, c.req.param('id'));
    return c.json({ roleId: role.id, ...roleFunnel(db, role.id) });
  });

  r.post('/roles/:id/exclude', async (c) => {
    const b = await body(c, z.object({ names: z.array(z.string().max(120)).max(500) }));
    own(c.get('user').id, c.req.param('id'));
    db.kvSet(`exclude:${c.req.param('id')}`, JSON.stringify(b.names.map((n) => n.toLowerCase())));
    return c.json({ excluded: b.names.length });
  });

  r.post('/roles/:id/digest', async (c) => {
    const u = c.get('user');
    return c.json({ sent: await runRoleDigest(db, u, own(u.id, c.req.param('id')).id, true) }); // own(): a digest of someone else's role would mail its candidates to the caller
  });

  /** Fairness audit: proves the ranking is invariant to names and lists exactly which fields drive it. */
  r.get('/roles/:id/fairness', async (c) => {
    const role = own(c.get('user').id, c.req.param('id'));
    const recs = repo.candidateRecords(db).slice(0, 60);
    const a = await matchCandidates(role.brief, recs, { min: 0, limit: 200 });
    const shuffled = recs.map((x, i) => ({ ...x, name: recs[(i + 7) % recs.length].name }));
    const b = await matchCandidates(role.brief, shuffled, { min: 0, limit: 200 });
    const bm = new Map(b.map((x) => [x.candidateId, x.score]));
    const maxDiff = Math.max(0, ...a.map((x) => Math.abs(x.score - (bm.get(x.candidateId) ?? x.score))));
    return c.json({
      checked: a.length, maxScoreDifferenceWhenNamesShuffled: maxDiff,
      usedFields: ['skills', 'years of experience', 'seniority', 'location & remote preference', 'pay expectations', 'goals & industries', 'summary text'],
      neverUsed: ['name', 'photo', 'age', 'gender', 'ethnicity', 'school name', 'visa status (shown as information only, never scored)'],
      blindMode: role.blind,
      note: 'Name invariance is tested here. Proxy bias in free-text fields is not eliminated; review shortlists critically.',
    });
  });

  // ----- webhooks ----- (capped per account: every event is sent to every hook with retries, so many hooks would amplify one event)
  r.get('/webhooks', (c) => c.json({ webhooks: db.all<{ id: string; url: string; created_at: string }>('SELECT id, url, created_at FROM webhooks WHERE owner_id = ?', c.get('user').id) }));

  r.post('/webhooks', async (c) => {
    const b = await body(c, z.object({ url: z.url().max(300) }));
    const owner = c.get('user').id;
    if (!rateLimit(`webhook:create:${owner}`, 10, 60 * 60 * 1000)) throw new HttpError(429, 'too many webhooks created, try again later');
    const count = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM webhooks WHERE owner_id = ?', owner)?.n ?? 0;
    if (count >= MAX_WEBHOOKS_PER_USER) throw new HttpError(400, `at most ${MAX_WEBHOOKS_PER_USER} webhooks per account: delete one first`);
    if (!(await isPublicHttpUrl(b.url))) throw new HttpError(400, 'webhook must be a public http(s) URL');
    const secret = randomBytes(24).toString('hex');
    const id = uid('wh_');
    db.run('INSERT INTO webhooks (id, owner_id, url, secret, created_at) VALUES (?, ?, ?, ?, ?)', id, c.get('user').id, b.url, secret, new Date().toISOString());
    return c.json({ id, secret, note: 'Store the secret now: it is shown once. Deliveries carry x-hd-signature: sha256=HMAC(body).' });
  });

  /** The last 50 deliveries: event, status (delivered / failed / blocked / pending), attempts, last HTTP status or error. */
  r.get('/webhooks/deliveries', (c) => c.json({
    deliveries: db.all('SELECT id, webhook_id AS webhookId, event, status, attempts, http_status AS httpStatus, error, created_at AS createdAt, updated_at AS updatedAt FROM webhook_deliveries WHERE owner_id = ? ORDER BY created_at DESC LIMIT 50', c.get('user').id),
  }));

  r.delete('/webhooks/:id', (c) => {
    db.run('DELETE FROM webhooks WHERE id = ? AND owner_id = ?', c.req.param('id'), c.get('user').id);
    return c.json({ ok: true });
  });

  return r;
}
