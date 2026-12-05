// The MCP tools. Every tool is a thin wrapper over one of the app's own HTTP routes, reached through `Call`: the real route runs
// (same validation, same role check, same consent rules, same repo/service functions), so a tool can never do more than the web
// app lets that user do. Nothing here composes or sends a message to a person: an intro request goes through the same consent
// flow as the web app (the candidate gets the employer's stored pitch and must say yes before any contact detail moves).
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { Role } from '../../../shared/types.ts';
import { profileEditSchema } from '../brain/profileEdit.ts';
import type { FeedItem } from '../feed.ts';

export type Call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown) => Promise<{ status: number; data: unknown }>;

/** What a tool returns: a one-line summary and the structured data (both are sent; see `toResult`). */
interface Out { summary: string; data: Record<string, unknown> }
type Shape = Record<string, z.ZodType>;
export interface ToolDef { name: string; title: string; description: string; role: Role; /** Only the server admin sees it (the route behind it checks too). */ admin?: boolean; input: Shape; annotations: ToolAnnotations; run: (args: Record<string, unknown>, call: Call) => Promise<Out> }

/** A refusal or failure the person should read as is (the route's own message, e.g. a consent rule). */
export class ToolError extends Error {}

const TEXT_CAP = 8000;

export function toResult(out: Out): CallToolResult {
  const json = JSON.stringify(out.data);
  const body = json.length > TEXT_CAP ? `${json.slice(0, TEXT_CAP)}... (cut here; the full data is in structuredContent)` : json;
  return { content: [{ type: 'text', text: `${out.summary}\n${body}` }], structuredContent: out.data };
}

export const toError = (e: unknown): CallToolResult => ({ isError: true, content: [{ type: 'text', text: e instanceof Error ? e.message : 'tool failed' }] });

async function api<T>(call: Call, method: Parameters<Call>[0], path: string, body?: unknown): Promise<T> {
  const r = await call(method, path, body);
  if (r.status >= 200 && r.status < 300) return r.data as T;
  throw new ToolError(`${(r.data as { error?: string } | null)?.error ?? 'request failed'} (HTTP ${r.status})`);
}

const tool = <S extends Shape>(d: Omit<ToolDef, 'input' | 'run'> & { input: S; run: (a: z.infer<z.ZodObject<S>>, call: Call) => Promise<Out> }): ToolDef => d as unknown as ToolDef;
const enc = encodeURIComponent;
const id = (what: string) => z.string().min(1).max(200).describe(what);
const READ: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };
const WRITE: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const confirmed = (what: string) => z.boolean().describe(`Must be true, and only after the person you are helping has explicitly told you to ${what}. Never infer it.`);
const need = (ok: boolean, what: string): void => { if (!ok) throw new ToolError(`Not done: ${what}. Ask the person first, then call again with userHasConfirmed true.`); };

const SENIORITY = z.enum(['junior', 'mid', 'senior', 'staff', 'lead']);
const REMOTE = z.enum(['remote', 'hybrid', 'onsite', 'any']);

// ---------------------------------------------------------------- candidate (Humpty)

const shapeItem = (i: FeedItem) => ({
  id: i.job.id, title: i.job.title, company: i.job.company, location: i.job.location, remote: i.job.remote, seniority: i.job.seniority,
  salary: i.salary, fit: i.fit, score: i.score, take: i.take, visaSignal: i.visa, reasons: i.reasons.slice(0, 3), gaps: i.gaps.slice(0, 3),
  postedAt: i.job.postedAt, applyUrl: i.job.sourceUrl || i.job.url, source: i.job.sourceLabel ?? i.job.source, tracked: i.tracked,
});

const searchJobs = tool({
  name: 'search_jobs', title: 'Search jobs', role: 'candidate', annotations: READ,
  description: 'Search open jobs and rank them for the signed-in candidate\'s profile. Returns the best matches with a fit label, a plain reason, gaps, pay and whether the posting mentions visa sponsorship, plus how many roles the candidate\'s own rules hid and why. Use get_job or explain_match for one role.',
  input: {
    q: z.string().max(120).optional().describe('Keywords, e.g. "rust backend"'), location: z.string().max(80).optional(),
    remote: z.enum(['remote', 'hybrid', 'onsite']).optional(), minSalary: z.number().min(0).optional().describe('Top of the stated pay range must reach this, in `currency`'),
    currency: z.string().length(3).optional(), seniority: z.array(SENIORITY).max(5).optional(),
    sort: z.enum(['match', 'recent', 'pay']).optional(), limit: z.number().int().min(1).max(25).default(10), offset: z.number().int().min(0).max(1000).optional(),
    includeHidden: z.boolean().optional().describe('Also list roles the candidate\'s own rules hid (dealbreakers, seniority, visa)'),
  },
  async run(a, call) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries({ q: a.q, location: a.location, remote: a.remote, minSalary: a.minSalary, currency: a.currency, sort: a.sort, limit: a.limit, offset: a.offset, includeHidden: a.includeHidden })) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    if (a.seniority?.length) qs.set('seniority', a.seniority.join(','));
    const r = await api<{ items: FeedItem[]; total: number; hiddenCount: number; hiddenReasons: Record<string, number>; hidden?: unknown[]; ready: boolean; needsSponsorship: boolean | null }>(call, 'GET', `/api/humpty/jobs?${qs}`);
    const jobs = r.items.map(shapeItem);
    const note = r.ready ? undefined : 'The profile is still thin, so rankings are rough. Fill it in with update_profile (see get_profile.missing).';
    return {
      summary: `${jobs.length} of ${r.total} matching jobs${r.hiddenCount ? `, ${r.hiddenCount} hidden by the candidate's own rules` : ''}.`,
      data: { jobs, total: r.total, hiddenCount: r.hiddenCount, hiddenReasons: r.hiddenReasons, ...(r.hidden ? { hidden: r.hidden } : {}), needsSponsorship: r.needsSponsorship, ...(note ? { note } : {}) },
    };
  },
});

const getJob = tool({
  name: 'get_job', title: 'Get one job', role: 'candidate', annotations: READ,
  description: 'Full detail for one job (description, skills, pay, apply link) with this candidate\'s fit score. The apply link goes to the original posting; nothing is submitted for the candidate.',
  input: { jobId: id('Job id from search_jobs') },
  async run(a, call) {
    const r = await api<{ item: FeedItem; similar: unknown[] }>(call, 'GET', `/api/humpty/jobs/${enc(a.jobId)}`);
    const j = r.item.job;
    return {
      summary: `${j.title} at ${j.company}: ${r.item.fit} fit (${r.item.score}/100).`,
      data: { ...shapeItem(r.item), description: j.description.slice(0, 4000), skills: j.skills, sources: j.sources ?? [], similar: r.similar },
    };
  },
});

const explainMatch = tool({
  name: 'explain_match', title: 'Explain a match', role: 'candidate', annotations: READ,
  description: 'Why a job does or does not fit this candidate: the score breakdown (skills, seniority, location, salary, semantic, goals), the reasons, the gaps, and how the fit changed since the profile last changed.',
  input: { jobId: id('Job id from search_jobs') },
  async run(a, call) {
    const { item } = await api<{ item: FeedItem }>(call, 'GET', `/api/humpty/jobs/${enc(a.jobId)}`);
    const j = item.job;
    return {
      summary: `${j.title} at ${j.company}: ${item.fit} fit (${item.score}/100). ${item.take}`,
      data: { jobId: j.id, title: j.title, company: j.company, fit: item.fit, score: item.score, fitNote: item.fitNote, take: item.take, reasons: item.reasons, gaps: item.gaps, visaSignal: item.visa, ...(item.change ? { change: item.change } : {}) },
    };
  },
});

const getProfile = tool({
  name: 'get_profile', title: 'Get my profile', role: 'candidate', annotations: READ,
  description: 'The candidate\'s own profile as Humpty holds it, how complete it is, what is still missing, and whether employers can discover it.',
  input: {},
  async run(_a, call) {
    const r = await api<{ profile: { completeness: number }; networkOptIn: boolean; missing: string[] }>(call, 'GET', '/api/humpty/profile');
    return { summary: `Profile ${Math.round(r.profile.completeness * 100)}% complete${r.missing.length ? `, missing: ${r.missing.join(', ')}` : ''}.`, data: { profile: r.profile, missing: r.missing, discoverableByEmployers: r.networkOptIn } };
  },
});

const updateProfile = tool({
  name: 'update_profile', title: 'Update my profile', role: 'candidate', annotations: WRITE,
  description: 'Edit the candidate\'s profile (same rules as the web editor). Scalars: set a value or null to clear. Lists (skills, goals, dealbreakers): {add, remove} or {set}. Only state facts the candidate gave you; never invent skills, years or pay.',
  input: profileEditSchema.shape,
  async run(a, call) {
    const r = await api<{ profile: unknown; completeness: number; missing: string[]; changes: unknown }>(call, 'PATCH', '/api/humpty/profile', a);
    return { summary: `Profile saved, ${Math.round(r.completeness * 100)}% complete.`, data: { profile: r.profile, completeness: r.completeness, missing: r.missing, changes: r.changes } };
  },
});

const listTracker = tool({
  name: 'list_tracker', title: 'List my tracker', role: 'candidate', annotations: READ,
  description: 'The jobs the candidate is tracking, with their own status (saved, applied, interviewing, offer, rejected) and notes.',
  input: {},
  async run(_a, call) {
    const r = await api<{ items: Array<{ job: { id: string; title: string; company: string; sourceUrl?: string; url: string }; status: string; note: string; updatedAt: string }> }>(call, 'GET', '/api/humpty/tracker');
    const items = r.items.map((t) => ({ jobId: t.job.id, title: t.job.title, company: t.job.company, status: t.status, note: t.note, updatedAt: t.updatedAt, url: t.job.sourceUrl || t.job.url }));
    return { summary: `${items.length} tracked job${items.length === 1 ? '' : 's'}.`, data: { items } };
  },
});

const addToTracker = tool({
  name: 'add_to_tracker', title: 'Track a job', role: 'candidate', annotations: WRITE,
  description: 'Save a job to the candidate\'s tracker, or update its status or note. This only records what the candidate says: setting "applied" does not apply to anything and sends nothing to the employer.',
  input: { jobId: id('Job id'), status: z.enum(['saved', 'applied', 'interviewing', 'offer', 'rejected']).default('saved'), note: z.string().max(500).optional() },
  async run(a, call) {
    await api(call, 'PUT', `/api/humpty/tracker/${enc(a.jobId)}`, { status: a.status, note: a.note });
    return { summary: `Tracked as ${a.status}.`, data: { jobId: a.jobId, status: a.status, note: a.note ?? '' } };
  },
});

interface IntroOut { id: string; status: string; pitch: string; createdAt: string; role: { title: string; company: string } | null; card: unknown }

const listIntros = tool({
  name: 'list_intros', title: 'List introduction requests', role: 'candidate', annotations: READ,
  description: 'Employers who asked to be introduced, newest first. Status "requested" is waiting for the candidate\'s decision. Each carries a card: pay, fit, the employer\'s pitch, and exactly what would be shared if the candidate accepts.',
  input: {},
  async run(_a, call) {
    const r = await api<{ intros: IntroOut[] }>(call, 'GET', '/api/humpty/intros');
    const waiting = r.intros.filter((i) => i.status === 'requested').length;
    return { summary: `${r.intros.length} introduction${r.intros.length === 1 ? '' : 's'}, ${waiting} waiting for a decision.`, data: { intros: r.intros } };
  },
});

const answerIntro = tool({
  name: 'answer_intro', title: 'Accept or decline an introduction', role: 'candidate',
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  description: 'Record the candidate\'s yes or no to a pending introduction. Accepting is the consent that shares their name, email and skills summary with that employer; it cannot be undone. Declining tells the employer no details. Read the intro with list_intros and put it to the candidate first.',
  input: { introId: id('Intro id from list_intros'), accept: z.boolean().describe('true = yes, share my details; false = no'), userHasConfirmed: confirmed('accept or decline this exact introduction') },
  async run(a, call) {
    need(a.userHasConfirmed === true, 'the candidate has not confirmed this decision');
    const { intros } = await api<{ intros: IntroOut[] }>(call, 'GET', '/api/humpty/intros');
    const intro = intros.find((i) => i.id === a.introId);
    if (!intro) throw new ToolError('intro not found (HTTP 404)');
    if (intro.status !== 'requested') throw new ToolError(`This introduction is already ${intro.status}; it cannot be answered again.`);
    await api(call, 'POST', `/api/humpty/intros/${enc(a.introId)}/decide`, { accept: a.accept });
    const status = a.accept ? 'accepted' : 'declined';
    return { summary: a.accept ? 'Accepted. The employer now receives the candidate\'s name, email and skills summary.' : 'Declined. The employer is told no, and gets no details.', data: { introId: a.introId, status } };
  },
});

const removeFromTracker = tool({
  name: 'remove_from_tracker', title: 'Stop tracking a job', role: 'candidate',
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  description: 'Remove a job from the candidate\'s tracker (and its note). Tells nobody anything.',
  input: { jobId: id('Job id from list_tracker') },
  async run(a, call) {
    await api(call, 'DELETE', `/api/humpty/tracker/${enc(a.jobId)}`);
    return { summary: 'Removed from the tracker.', data: { jobId: a.jobId, removed: true } };
  },
});

const checkPostingOpen = tool({
  name: 'check_posting_open', title: 'Is this posting still open?', role: 'candidate', annotations: { readOnlyHint: true, openWorldHint: true },
  description: 'Check whether a job posting is still accepting applications, by reading its public page or job-board endpoint (never behind a login). Give a jobId from search_jobs, or a posting url.',
  input: { jobId: z.string().min(1).max(120).optional(), url: z.string().min(8).max(600).optional().describe('An http(s) posting address, if the job is not on Humpty') },
  async run(a, call) {
    if (!a.jobId === !a.url) throw new ToolError('Give exactly one of jobId or url.');
    const r = await api<Record<string, unknown>>(call, 'POST', '/api/humpty/tools/liveness', a.jobId ? { jobId: a.jobId } : { url: a.url });
    return { summary: `Posting check: ${String(r.status ?? r.state ?? 'done')}.`, data: r };
  },
});

const fitAdvice = tool({
  name: 'fit_advice', title: 'Fit advice for one job', role: 'candidate', annotations: READ,
  description: 'Honest advice on one job for this candidate: whether to apply, what is strong, what is missing and what to stress. Reads only.',
  input: { jobId: id('Job id from search_jobs') },
  async run(a, call) {
    const r = await api<Record<string, unknown>>(call, 'POST', '/api/humpty/tools/fit', { jobId: a.jobId });
    return { summary: `Fit advice for ${a.jobId}${typeof r.verdict === 'string' ? `: ${r.verdict}` : ''}.`, data: r };
  },
});

const tailorCv = tool({
  name: 'tailor_cv', title: 'Draft a tailored CV and cover letter', role: 'candidate', annotations: { readOnlyHint: true, openWorldHint: false },
  description: 'Draft a CV and cover letter for one job from the candidate\'s own profile (or a CV they paste). A draft only: nothing is stored, submitted or sent, and nothing is invented beyond the profile. The candidate reviews it and applies on the employer\'s page themselves.',
  input: { jobId: id('Job id from search_jobs'), cvText: z.string().max(30000).optional().describe('The candidate\'s CV text, if they pasted one; used for this draft only') },
  async run(a, call) {
    const r = await api<Record<string, unknown>>(call, 'POST', '/api/humpty/tools/tailor', a);
    return { summary: 'Draft ready (not sent anywhere). Show it to the candidate to review.', data: r };
  },
});

const runDigest = tool({
  name: 'run_digest', title: 'Send me my digest now', role: 'candidate', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  description: 'Send the candidate their own match digest now (to their in-app outbox, or email if they chose it). Goes only to the candidate.',
  input: {},
  async run(_a, call) {
    const r = await api<{ sent: unknown }>(call, 'POST', '/api/humpty/digest');
    return { summary: r.sent ? 'Digest sent to you.' : 'Nothing new to send.', data: { sent: r.sent } };
  },
});

// ---------------------------------------------------------------- both roles: settings

const settingsTools = (['candidate', 'company'] as const).flatMap((role) => [
  tool({
    name: 'get_settings', title: 'Get my settings', role, annotations: READ,
    description: 'The person\'s own settings: autopilot, notifications (digest, minimum fit, channel, quiet hours), feed and hiring defaults.',
    input: {},
    async run(_a, call) {
      const r = await api<{ settings: Record<string, unknown> }>(call, 'GET', '/api/settings');
      return { summary: 'Your settings.', data: { settings: r.settings } };
    },
  }),
  tool({
    name: 'set_autopilot', title: 'Switch autopilot on or off', role, annotations: WRITE,
    description: 'Switch autopilot on or off. Autopilot only re-matches and notifies the person themselves: it never applies, messages anyone or requests an introduction.',
    input: { enabled: z.boolean() },
    async run(a, call) {
      const r = await api<{ settings: Record<string, unknown> }>(call, 'PATCH', '/api/settings', { autopilot: { enabled: a.enabled } });
      return { summary: `Autopilot is ${a.enabled ? 'on' : 'off'}.`, data: { settings: r.settings } };
    },
  }),
]);

// ---------------------------------------------------------------- company (Dumpty)

const briefFields = {
  roleTitle: z.string().max(120).optional(), roleSummary: z.string().max(1500).optional(), seniority: SENIORITY.optional(),
  criteria: z.array(z.object({ id: z.string().max(40), label: z.string().min(2).max(200), weight: z.number().int().min(1).max(5), must: z.boolean() })).max(12).optional()
    .describe('What a good candidate must or should show. weight 1-5; must=true makes it a hard requirement'),
  skills: z.array(z.string().min(1).max(40)).max(15).optional(), signals: z.array(z.string().max(160)).max(8).optional(), antiSignals: z.array(z.string().max(160)).max(8).optional(),
  location: z.string().max(80).optional(), locations: z.array(z.string().trim().min(1).max(80)).max(10).optional(), remote: REMOTE.optional(),
  salaryMin: z.number().min(0).nullable().optional(), salaryMax: z.number().min(0).nullable().optional(), currency: z.string().length(3).optional(),
  equity: z.string().max(40).optional(), visa: z.boolean().optional().describe('true = the role can sponsor a visa'),
};

interface RoleOut { id: string; title: string; company: string; blind: boolean; listed?: boolean; briefVersion: number; schedulingUrl?: string; brief: { completeness: number; pitch?: string } & Record<string, unknown>; pipelineCount?: number }
const roleLine = (r: RoleOut) => ({ id: r.id, title: r.title, company: r.company, blind: r.blind, listed: !!r.listed, briefVersion: r.briefVersion, briefCompleteness: r.brief.completeness, ...(r.pipelineCount === undefined ? {} : { pipelineCount: r.pipelineCount }) });

const listRoles = tool({
  name: 'list_roles', title: 'List my roles', role: 'company', annotations: READ,
  description: 'The signed-in employer\'s own roles with how complete each brief is and how many candidates are in its pipeline.',
  input: {},
  async run(_a, call) {
    const r = await api<{ roles: RoleOut[] }>(call, 'GET', '/api/dumpty/roles');
    return { summary: `${r.roles.length} role${r.roles.length === 1 ? '' : 's'}.`, data: { roles: r.roles.map(roleLine) } };
  },
});

const createRole = tool({
  name: 'create_role', title: 'Create a role', role: 'company', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  description: 'Create a new, private role with an empty brief. It is not shown to candidates: listing on the job board is a separate step in the web app. Fill the brief with update_brief.',
  input: { title: z.string().min(2).max(120), company: z.string().min(1).max(120) },
  async run(a, call) {
    const { role } = await api<{ role: RoleOut }>(call, 'POST', '/api/dumpty/roles', { title: a.title, company: a.company });
    return { summary: `Created role "${role.title}" (${role.id}). Blind-first is ${role.blind ? 'on' : 'off'}.`, data: { role: roleLine(role) } };
  },
});

const getBrief = tool({
  name: 'get_brief', title: 'Get a role brief', role: 'company', annotations: READ,
  description: 'The hiring brief for one of the employer\'s roles: criteria, skills, pay, location, visa, and the pitch candidates will see. Also whether candidates are shown blind (no names) until they say yes.',
  input: { roleId: id('Role id from list_roles') },
  async run(a, call) {
    const { role } = await api<{ role: RoleOut }>(call, 'GET', `/api/dumpty/roles/${enc(a.roleId)}`);
    return { summary: `Brief for "${role.title}" is ${Math.round(role.brief.completeness * 100)}% complete.`, data: { ...roleLine(role), schedulingUrl: role.schedulingUrl ?? '', brief: role.brief } };
  },
});

const updateBrief = tool({
  name: 'update_brief', title: 'Update a role brief', role: 'company', annotations: WRITE,
  description: 'Change fields of a role\'s brief; fields you leave out stay as they are, and every save keeps a version. Use only facts the employer gave you. The candidate-facing pitch is not editable here: it is written in the web app.',
  input: { roleId: id('Role id'), ...briefFields },
  async run(a, call) {
    const { roleId, ...edit } = a;
    const r = await api<{ brief: { completeness: number }; version: number }>(call, 'PUT', `/api/dumpty/roles/${enc(roleId)}/brief`, edit);
    return { summary: `Brief saved as version ${r.version}, ${Math.round(r.brief.completeness * 100)}% complete.`, data: { roleId, version: r.version, brief: r.brief } };
  },
});

interface CandOut { candidateId: string; name: string; headline: string; currentTitle: string; currentCompany: string; seniority: string; yearsExperience: number; location: string; skills: string[]; openness: string; fit: string; summary: string; mustHavesMet?: string; topReasons?: string[]; gaps?: string[]; blind?: boolean; stage: string; isDemo?: boolean }

const shortlist = tool({
  name: 'shortlist', title: 'Shortlist candidates for a role', role: 'company', annotations: READ,
  description: 'Candidates ranked for one role, best first, with a fit label and the reasons. If the role is blind-first (the default), names and employers are hidden until a candidate accepts an introduction. No contact details are ever returned here.',
  input: { roleId: id('Role id from list_roles'), limit: z.number().int().min(1).max(40).default(10) },
  async run(a, call) {
    const r = await api<{ candidates: CandOut[]; ready: boolean; blind: boolean }>(call, 'GET', `/api/dumpty/roles/${enc(a.roleId)}/candidates`);
    const candidates = r.candidates.slice(0, a.limit).map((c) => ({
      candidateId: c.candidateId, name: c.name, blind: !!c.blind, headline: c.headline, currentTitle: c.currentTitle, currentCompany: c.currentCompany, seniority: c.seniority, yearsExperience: c.yearsExperience,
      location: c.location, skills: c.skills, openness: c.openness, fit: c.fit, mustHavesMet: c.mustHavesMet, reasons: c.topReasons ?? [], gaps: c.gaps ?? [], summary: c.summary, isDemo: !!c.isDemo,
    }));
    const note = r.ready ? undefined : 'The brief is still thin, so the ranking is rough. Improve it with update_brief.';
    return { summary: `${candidates.length} candidate${candidates.length === 1 ? '' : 's'} for this role${r.blind ? ' (blind: names hidden)' : ''}.`, data: { candidates, blind: r.blind, ...(note ? { note } : {}) } };
  },
});

const requestIntro = tool({
  name: 'request_intro', title: 'Request an introduction', role: 'company',
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  description: 'Ask to be introduced to one shortlisted candidate. This only creates a request: the candidate is shown the role\'s stored pitch and must say yes themselves before any name or contact detail is shared. It does not message anyone with text you write. Needs the employer\'s email to be confirmed. Put it to the employer first.',
  input: { roleId: id('Role id'), candidateId: id('candidateId from shortlist'), userHasConfirmed: confirmed('request an introduction to this candidate for this role') },
  async run(a, call) {
    need(a.userHasConfirmed === true, 'the employer has not confirmed this request');
    const { intro } = await api<{ intro: { id: string; status: string } }>(call, 'POST', `/api/dumpty/roles/${enc(a.roleId)}/candidates/${enc(a.candidateId)}/intro`, {});
    return {
      summary: `Introduction ${intro.status}. Nothing is shared until the candidate says yes.`,
      data: { introId: intro.id, status: intro.status, nextStep: 'Wait for the candidate to accept in Humpty. Only then do their contact details reach the employer.' },
    };
  },
});

const employerHome = tool({
  name: 'employer_home', title: 'My hiring overview', role: 'company', annotations: READ,
  description: 'One overview of every role: brief completeness, new candidates not yet seen, saved and hired counts, introductions pending or accepted, and open brief questions.',
  input: {},
  async run(_a, call) {
    const r = await api<{ roles: unknown[]; totals: Record<string, number> }>(call, 'GET', '/api/dumpty/home');
    return { summary: `${r.roles.length} role${r.roles.length === 1 ? '' : 's'}; ${r.totals.newCandidates ?? 0} new candidates, ${r.totals.introsPending ?? 0} intros pending.`, data: r as unknown as Record<string, unknown> };
  },
});

const pipelineBoard = tool({
  name: 'pipeline_board', title: 'Pipeline board for a role', role: 'company', annotations: READ,
  description: 'The role\'s pipeline grouped by stage with counts. Names stay hidden on a blind role until the candidate said yes.',
  input: { roleId: id('Role id from list_roles') },
  async run(a, call) {
    const r = await api<Record<string, unknown>>(call, 'GET', `/api/dumpty/roles/${enc(a.roleId)}/pipeline/board`);
    return { summary: `Pipeline for ${a.roleId}.`, data: r };
  },
});

const triageCandidate = tool({
  name: 'triage_candidate', title: 'Save or pass on a candidate', role: 'company', annotations: WRITE,
  description: 'Save a shortlisted candidate to the role\'s pipeline, or pass on them (archived). Private to the employer: the candidate is not told.',
  input: { roleId: id('Role id'), candidateId: id('candidateId from shortlist'), action: z.enum(['save', 'pass']), note: z.string().max(500).optional() },
  async run(a, call) {
    await api(call, 'POST', `/api/dumpty/roles/${enc(a.roleId)}/candidates/${enc(a.candidateId)}/${a.action}`, { note: a.note });
    return { summary: a.action === 'save' ? 'Saved to the pipeline.' : 'Passed (archived).', data: { roleId: a.roleId, candidateId: a.candidateId, action: a.action } };
  },
});

const moveStage = tool({
  name: 'move_stage', title: 'Move a candidate to a pipeline stage', role: 'company', annotations: WRITE,
  description: 'Move a candidate already in the role\'s pipeline to another stage (for example saved, archived, hired; the server lists what it accepts if a stage is refused). Intro stages change only through the consent flow, never here. Moving to hired may notify the employer\'s own webhooks.',
  input: { roleId: id('Role id'), candidateId: id('candidateId from pipeline_board'), stage: z.string().min(2).max(40), note: z.string().max(500).optional() },
  async run(a, call) {
    const r = await api<{ entry: unknown }>(call, 'POST', `/api/dumpty/roles/${enc(a.roleId)}/pipeline/${enc(a.candidateId)}`, { stage: a.stage, note: a.note });
    return { summary: `Moved to ${a.stage}.`, data: { entry: r.entry } };
  },
});

const roleQuestions = tool({
  name: 'role_questions', title: 'Open questions on a brief', role: 'company', annotations: READ,
  description: 'The questions still open on a role\'s brief (role, skills, level, where, comp, signals, pitch), each with what a good answer looks like. Answer one with answer_role_question.',
  input: { roleId: id('Role id') },
  async run(a, call) {
    const r = await api<{ questions: unknown[]; completeness: number }>(call, 'GET', `/api/dumpty/roles/${enc(a.roleId)}/questions`);
    return { summary: `${r.questions.length} open question${r.questions.length === 1 ? '' : 's'}, brief ${Math.round(r.completeness * 100)}% complete.`, data: r as unknown as Record<string, unknown> };
  },
});

const answerRoleQuestion = tool({
  name: 'answer_role_question', title: 'Answer or skip a brief question', role: 'company', annotations: WRITE,
  description: 'Answer one open brief question with the employer\'s own words, or skip it. Answer shapes by key: role/skills/signals/pitch {text}, level {seniority}, where {location, remote}, comp {min, max, currency}. Only use facts the employer gave you.',
  input: {
    roleId: id('Role id'), key: z.string().min(2).max(20).describe('Question key from role_questions'),
    answer: z.record(z.string(), z.unknown()).optional().describe('The answer object for this key'), skip: z.boolean().optional(),
  },
  async run(a, call) {
    const base = `/api/dumpty/roles/${enc(a.roleId)}/questions/${enc(a.key)}`;
    if (a.skip) {
      const r = await api<{ questions: unknown[] }>(call, 'POST', `${base}/skip`);
      return { summary: `Skipped ${a.key}.`, data: r as unknown as Record<string, unknown> };
    }
    if (!a.answer) throw new ToolError('Give an answer object, or skip: true.');
    const r = await api<{ version: number; questions: unknown[] }>(call, 'POST', `${base}/answer`, a.answer);
    return { summary: `Answered ${a.key}; brief saved as version ${r.version}.`, data: r as unknown as Record<string, unknown> };
  },
});

const runRoleDigest = tool({
  name: 'run_digest', title: 'Send me a role digest now', role: 'company', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  description: 'Send the employer their own digest of new candidates for one role now. Goes only to the employer; candidates are not contacted.',
  input: { roleId: id('Role id') },
  async run(a, call) {
    const r = await api<{ sent: unknown }>(call, 'POST', `/api/dumpty/roles/${enc(a.roleId)}/digest`);
    return { summary: r.sent ? 'Digest sent to you.' : 'Nothing new to send.', data: { roleId: a.roleId, sent: r.sent } };
  },
});

// ---------------------------------------------------------------- server admin (the routes refuse anyone but the admin; the tools are only listed for them)

const DESTRUCTIVE: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };
const ACT: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

const adminTools = (['candidate', 'company'] as const).flatMap((role) => [
  tool({
    name: 'admin_overview', title: 'Server overview', role, admin: true, annotations: READ,
    description: 'Server admin only. Row counts per table, users by role, jobs by status and source, boards by status, database size, memory, uptime, whether a scan is running, and backup status.',
    input: {},
    run: async (_a, call) => {
      const o = await api<Record<string, unknown>>(call, 'GET', '/api/admin/ops/overview');
      return { summary: 'Server overview.', data: o };
    },
  }),
  tool({
    name: 'admin_list_jobs', title: 'List stored jobs', role, admin: true, annotations: READ,
    description: 'Server admin only. Stored jobs by status, newest first, optionally filtered by a word in the title, company or description. Use it to find a bad listing, then admin_close_job or admin_remove_job.',
    input: { status: z.enum(['open', 'closed']).optional(), q: z.string().max(100).optional(), limit: z.number().int().min(1).max(100).optional() },
    run: async (a, call) => {
      const qs = new URLSearchParams();
      if (a.status) qs.set('status', a.status);
      if (a.q) qs.set('q', a.q);
      if (a.limit) qs.set('limit', String(a.limit));
      const r = await api<{ jobs: unknown[] }>(call, 'GET', `/api/admin/ops/jobs?${qs}`);
      return { summary: `${r.jobs.length} job(s).`, data: r };
    },
  }),
  tool({
    name: 'admin_close_job', title: 'Close a job', role, admin: true, annotations: DESTRUCTIVE,
    description: 'Server admin only. Marks one job closed so it leaves feeds (trackers can still read it). A later scan may reopen it if the employer still lists it.',
    input: { jobId: id('Job id from admin_list_jobs'), userHasConfirmed: confirmed('close this job') },
    run: async (a, call) => {
      need(a.userHasConfirmed, 'closing a job');
      await api(call, 'POST', `/api/admin/ops/jobs/${enc(a.jobId)}/close`, {});
      return { summary: 'Job closed.', data: { ok: true, jobId: a.jobId } };
    },
  }),
  tool({
    name: 'admin_remove_job', title: 'Delete a job', role, admin: true, annotations: DESTRUCTIVE,
    description: 'Server admin only. Permanently deletes one job row. This cannot be undone (a scan may add it again if the source still lists it).',
    input: { jobId: id('Job id from admin_list_jobs'), userHasConfirmed: confirmed('permanently delete this job') },
    run: async (a, call) => {
      need(a.userHasConfirmed, 'deleting a job');
      await api(call, 'DELETE', `/api/admin/ops/jobs/${enc(a.jobId)}`);
      return { summary: 'Job deleted.', data: { ok: true, jobId: a.jobId } };
    },
  }),
  tool({
    name: 'admin_backup_now', title: 'Back up the database now', role, admin: true, annotations: ACT,
    description: 'Server admin only. Writes a consistent snapshot of the database into the backups folder (keeps the newest 7). Returns the file name.',
    input: {},
    run: async (_a, call) => {
      const r = await api<{ file: string }>(call, 'POST', '/api/admin/ops/backup', {});
      return { summary: `Backup written: ${r.file}.`, data: r };
    },
  }),
  tool({
    name: 'admin_run_scan', title: 'Start a job scan now', role, admin: true, annotations: ACT,
    description: 'Server admin only. Starts one scan of the live job sources in the background and returns at once. Refuses if one is already running; admin_overview shows scanRunning.',
    input: { userHasConfirmed: confirmed('start a scan') },
    run: async (a, call) => {
      need(a.userHasConfirmed, 'starting a scan');
      const r = await api<{ started: boolean }>(call, 'POST', '/api/admin/ops/scan', {});
      return { summary: 'Scan started.', data: r };
    },
  }),
  tool({
    name: 'admin_get_settings', title: 'Get instance settings', role, admin: true, annotations: READ,
    description: 'Server admin only. Instance settings (sign-ups, demo mode, scan cadence, enabled sources) plus read-only facts: model, mail, boards.',
    input: {},
    run: async (_a, call) => ({ summary: 'Instance settings.', data: await api<Record<string, unknown>>(call, 'GET', '/api/admin/settings') }),
  }),
  tool({
    name: 'admin_update_settings', title: 'Change instance settings', role, admin: true, annotations: WRITE,
    description: 'Server admin only. Changes instance settings. Send only the fields to change; the server validates them and refuses unknown ones. Call admin_get_settings first to see the field names.',
    input: { changes: z.record(z.string(), z.unknown()).describe('Fields to change, e.g. {"registrationOpen": false}'), userHasConfirmed: confirmed('change these settings') },
    run: async (a, call) => {
      need(a.userHasConfirmed, 'changing instance settings');
      return { summary: 'Settings updated.', data: await api<Record<string, unknown>>(call, 'PATCH', '/api/admin/settings', a.changes) };
    },
  }),
  tool({
    name: 'admin_list_domain_reviews', title: 'List company-claim reviews', role, admin: true, annotations: READ,
    description: 'Server admin only. Company domain claims the automatic name check refused and that wait for a person (default pending).',
    input: { status: z.enum(['pending', 'approved', 'rejected']).optional() },
    run: async (a, call) => {
      const r = await api<{ reviews: unknown[] }>(call, 'GET', `/api/admin/domain-reviews${a.status ? `?status=${a.status}` : ''}`);
      return { summary: `${r.reviews.length} review(s).`, data: r };
    },
  }),
  tool({
    name: 'admin_decide_domain_review', title: 'Approve or reject a company-claim review', role, admin: true, annotations: WRITE,
    description: 'Server admin only. Approves or rejects one claim review; the person who asked gets an email. Approval still requires them to prove the domain.',
    input: { reviewId: id('Review id from admin_list_domain_reviews'), approve: z.boolean(), note: z.string().max(300).optional(), userHasConfirmed: confirmed('record this decision') },
    run: async (a, call) => {
      need(a.userHasConfirmed, 'deciding a review');
      const r = await api<Record<string, unknown>>(call, 'POST', `/api/admin/domain-reviews/${enc(a.reviewId)}/${a.approve ? 'approve' : 'reject'}`, { note: a.note });
      return { summary: a.approve ? 'Approved.' : 'Rejected.', data: r };
    },
  }),
]);

// ---------------------------------------------------------------- registry and resources

const TOOLS: ToolDef[] = [
  searchJobs, getJob, explainMatch, getProfile, updateProfile, listTracker, addToTracker, removeFromTracker, checkPostingOpen, fitAdvice, tailorCv, runDigest, listIntros, answerIntro,
  listRoles, createRole, getBrief, updateBrief, shortlist, requestIntro, employerHome, pipelineBoard, triageCandidate, moveStage, roleQuestions, answerRoleQuestion, runRoleDigest,
  ...settingsTools, ...adminTools,
];
export const toolsFor = (role: Role, admin = false): ToolDef[] => TOOLS.filter((t) => t.role === role && (admin || !t.admin));

export interface ResourceDef { name: string; uri: string; title: string; description: string; role: Role; read: (call: Call) => Promise<unknown> }

export const RESOURCES: ResourceDef[] = [
  { name: 'profile', uri: 'humpty://profile', title: 'My profile', description: 'The candidate\'s profile and what is still missing.', role: 'candidate', read: (call) => api(call, 'GET', '/api/humpty/profile') },
  {
    name: 'matches', uri: 'humpty://matches', title: 'My best matches', description: 'The candidate\'s current top job matches with reasons and gaps.', role: 'candidate',
    read: async (call) => {
      const r = await api<{ matches: Array<{ job: { id: string; title: string; company: string; location: string } ; score: number; fit: string; reasons: string[]; gaps: string[] }>; ready: boolean }>(call, 'GET', '/api/humpty/matches');
      return { ready: r.ready, matches: r.matches.map((m) => ({ jobId: m.job.id, title: m.job.title, company: m.job.company, location: m.job.location, fit: m.fit, score: m.score, reasons: m.reasons.slice(0, 3), gaps: m.gaps.slice(0, 3) })) };
    },
  },
  { name: 'roles', uri: 'dumpty://roles', title: 'My roles', description: 'The employer\'s roles and brief completeness.', role: 'company', read: async (call) => ({ roles: (await api<{ roles: RoleOut[] }>(call, 'GET', '/api/dumpty/roles')).roles.map(roleLine) }) },
];

export const INSTRUCTIONS = `Humpty & Dumpty is a consent-first hiring network. You act for one signed-in person (a candidate or an employer) and can do only what that person can do in the web app.
Rules: never contact anyone yourself; an introduction is a request that the candidate must accept before any contact detail is shared; candidates may be shown blind (no names) until they say yes. Before you call answer_intro or request_intro, put the decision to the person and pass userHasConfirmed true only after they said yes. Do not invent facts about the person: ask. Applying to a job is always done by the candidate on the employer's own page.`;

// ---------------------------------------------------------------- prompts (ready-made workflows a client can offer as a slash command)

export interface PromptDef { name: string; title: string; description: string; role: Role; args: Record<string, z.ZodType<string | undefined>>; text: (a: Record<string, string | undefined>) => string }

export const PROMPTS: PromptDef[] = [
  {
    name: 'daily_job_hunt', title: 'Daily job hunt', role: 'candidate',
    description: 'Search, check fit, check postings are still open, draft tailored CVs for the top 3 and track them. Never applies.',
    args: { focus: z.string().max(120).optional().describe('Keywords for today, e.g. "rust backend remote"') },
    text: (a) => `Run my daily job hunt on Humpty${a.focus ? `, focused on: ${a.focus}` : ''}.
1. get_profile; if it is thin, tell me what is missing and stop.
2. search_jobs (sort by match, limit 15${a.focus ? `, q "${a.focus}"` : ''}) and skip anything already tracked.
3. For the best 5: fit_advice, then check_posting_open; drop closed postings.
4. For the top 3 still open: tailor_cv, then add_to_tracker with status "saved" and a one-line note on why.
5. Give me a short table: role, company, fit, pay, visa signal, apply link, and the tailored drafts.
Never apply, never mark anything "applied", never contact anyone: I apply myself on the employer's page.`,
  },
  {
    name: 'fill_role', title: 'Fill a role', role: 'company',
    description: 'Check the brief, shortlist candidates and summarise them. Asks before any introduction request.',
    args: { roleId: z.string().max(200).optional().describe('Role id; leave empty to pick from list_roles') },
    text: (a) => `Help me fill ${a.roleId ? `role ${a.roleId}` : 'a role (list_roles first and ask me which one)'} on Dumpty.
1. get_brief and role_questions; if the brief is under 50% complete, ask me the open questions and save my answers with answer_role_question. Do not invent answers.
2. shortlist (limit 10) and summarise the best 5: fit, must-haves met, reasons, gaps. Respect blind mode: no guessing at names.
3. Ask me which to save or pass (triage_candidate) and which to request an introduction to.
4. Only after I say yes for a specific candidate, call request_intro with userHasConfirmed true. An intro is only a request: the candidate decides.`,
  },
];
