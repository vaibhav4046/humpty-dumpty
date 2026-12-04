import type { Job, RemotePref } from '../../shared/types.ts';
import type { Db } from './db.ts';
import { config } from './config.ts';
import { upsertJob } from './repo.ts';
import { extractSalary, extractSkills, inferSeniority } from './skills.ts';
import { hash32 } from './text.ts';

const unescapeHtml = (h: string): string => h.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const stripHtml = (h: string): string =>
  h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();

async function getJson(url: string): Promise<unknown> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 15000);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { accept: 'application/json', 'user-agent': 'humpty-dumpty-oss/0.1 (+job-matching demo)' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

interface Pay { min: number; max: number; currency: string }

function toJob(source: string, extId: string, title: string, company: string, desc: string, location: string, remote: RemotePref, url: string, postedAt: string, salaryHint = '', pay?: Pay): Job | null {
  const text = `${title}. ${stripHtml(desc)}`.slice(0, 3500);
  const skills = extractSkills(text).slice(0, 8);
  if (!skills.length) return null;
  const sal = pay ?? extractSalary(salaryHint || text.slice(0, 1200));
  return {
    id: `${source}_${hash32(extId).toString(36)}`,
    title: title.slice(0, 120), company: company.slice(0, 80), description: text.slice(0, 700), skills,
    seniority: inferSeniority(title), location: location.slice(0, 80) || (remote === 'remote' ? 'Remote' : ''), remote,
    salaryMin: sal?.min ?? null, salaryMax: sal?.max ?? null, currency: sal?.currency ?? 'USD', source, url, postedAt,
  };
}

const remoteOf = (s: string): RemotePref => (/remote/i.test(s) ? 'remote' : /hybrid/i.test(s) ? 'hybrid' : 'onsite');
const iso = (v: unknown): string => {
  const d = new Date(typeof v === 'number' || typeof v === 'string' ? v : Date.now());
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
};
const niceName = (token: string): string => token.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
type Obj = Record<string, unknown>;
const list = (v: unknown): Obj[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Obj[]) : []);

// ---- mappers: pure, one per public feed shape (tested against hand-written samples of each shape) ----

export function fromRemotive(body: unknown): Job[] {
  return list((body as Obj).jobs).flatMap((j) => {
    const loc = str(j.candidate_required_location);
    const job = toJob('remotive', `remotive:${String(j.id)}`, str(j.title), str(j.company_name), str(j.description), loc ? `Remote (${loc})` : 'Remote', 'remote', str(j.url), iso(j.publication_date), str(j.salary));
    return job ? [job] : [];
  });
}

export function fromArbeitnow(body: unknown): Job[] {
  return list((body as Obj).data).slice(0, 60).flatMap((j) => {
    const job = toJob('arbeitnow', `arbeitnow:${str(j.slug)}`, str(j.title), str(j.company_name), str(j.description), str(j.location), j.remote ? 'remote' : 'onsite', str(j.url), iso(typeof j.created_at === 'number' ? j.created_at * 1000 : j.created_at));
    return job ? [job] : [];
  });
}

export function fromJobicy(body: unknown): Job[] {
  return list((body as Obj).jobs).flatMap((j) => {
    const geo = str(j.jobGeo).replace(/\s+/g, ' ').trim();
    const job = toJob('jobicy', `jobicy:${String(j.id)}`, str(j.jobTitle), str(j.companyName), str(j.jobDescription) || str(j.jobExcerpt), geo ? `Remote (${geo})` : 'Remote', 'remote', str(j.url), iso(j.pubDate));
    return job ? [job] : [];
  });
}

export function fromGreenhouse(body: unknown, token: string): Job[] {
  return list((body as Obj).jobs).slice(0, 100).flatMap((j) => {
    const loc = str((j.location as Obj | undefined)?.name);
    // Greenhouse returns the description as escaped HTML ("&lt;div&gt;"), so unescape before stripping tags.
    const job = toJob(`greenhouse:${token}`, `greenhouse:${token}:${String(j.id)}`, str(j.title), str(j.company_name) || niceName(token), unescapeHtml(str(j.content)), loc, remoteOf(loc), str(j.absolute_url), iso(j.first_published ?? j.updated_at));
    return job ? [job] : [];
  });
}

export function fromLever(body: unknown, token: string): Job[] {
  return (Array.isArray(body) ? list(body) : []).slice(0, 100).flatMap((j) => {
    const cat = (j.categories ?? {}) as Obj;
    const loc = str(cat.location);
    const wp = str(j.workplaceType);
    const job = toJob(`lever:${token}`, `lever:${token}:${str(j.id)}`, str(j.text), niceName(token), [str(j.descriptionPlain), str(j.additionalPlain)].join(' '), loc, wp === 'remote' ? 'remote' : wp === 'hybrid' ? 'hybrid' : remoteOf(loc), str(j.hostedUrl), iso(j.createdAt));
    return job ? [job] : [];
  });
}

export function fromAshby(body: unknown, token: string): Job[] {
  return list((body as Obj).jobs).filter((j) => j.isListed !== false).slice(0, 100).flatMap((j) => {
    const loc = str(j.location);
    const comp = list((j.compensation as Obj | undefined)?.summaryComponents).find((c) => c.compensationType === 'Salary' && typeof c.minValue === 'number' && typeof c.maxValue === 'number');
    const pay: Pay | undefined = comp ? { min: comp.minValue as number, max: comp.maxValue as number, currency: str(comp.currencyCode) || 'USD' } : undefined;
    const job = toJob(`ashby:${token}`, `ashby:${token}:${str(j.id)}`, str(j.title), niceName(token), str(j.descriptionPlain), loc, j.isRemote ? 'remote' : remoteOf(`${str(j.workplaceType)} ${loc}`), str(j.jobUrl), iso(j.publishedAt), '', pay);
    return job ? [job] : [];
  });
}

export interface ScanResult { source: string; fetched: number; added: number; removed: number; error?: string }

interface Source { name: string; url: string; map(body: unknown): Job[] }

const FEEDS: Source[] = [
  { name: 'remotive', url: 'https://remotive.com/api/remote-jobs?limit=60', map: fromRemotive },
  { name: 'arbeitnow', url: 'https://www.arbeitnow.com/api/job-board-api', map: fromArbeitnow },
  { name: 'jobicy', url: 'https://jobicy.com/api/v2/remote-jobs?count=50', map: fromJobicy },
];

const TOKEN = /^[a-z0-9][a-z0-9_-]{0,59}$/i;

/** "greenhouse:gitlab" -> that company's public job board. Unknown providers and odd tokens are ignored (the token goes into a URL). */
export function boardSource(spec: string): Source | null {
  const [provider, token] = spec.split(':').map((s) => s.trim());
  if (!token || !TOKEN.test(token)) return null;
  const t = encodeURIComponent(token);
  if (provider === 'greenhouse') return { name: `greenhouse:${token}`, url: `https://boards-api.greenhouse.io/v1/boards/${t}/jobs?content=true`, map: (b) => fromGreenhouse(b, token) };
  if (provider === 'lever') return { name: `lever:${token}`, url: `https://api.lever.co/v0/postings/${t}?mode=json`, map: (b) => fromLever(b, token) };
  if (provider === 'ashby') return { name: `ashby:${token}`, url: `https://api.ashbyhq.com/posting-api/job-board/${t}?includeCompensation=true`, map: (b) => fromAshby(b, token) };
  return null;
}

/** Postings that vanished from a source's feed are removed, unless a candidate is tracking them. Never prunes on an empty or failed fetch. */
export function prune(db: Db, source: string, keep: string[]): number {
  if (!keep.length) return 0;
  const gone = db.all<{ id: string }>(`SELECT id FROM jobs WHERE source = ? AND id NOT IN (${keep.map(() => '?').join(',')}) AND id NOT IN (SELECT job_id FROM tracker)`, source, ...keep);
  for (const g of gone) db.run('DELETE FROM jobs WHERE id = ?', g.id);
  return gone.length;
}

async function scanOne(db: Db, s: Source): Promise<ScanResult> {
  try {
    const jobs = s.map(await getJson(s.url));
    let added = 0;
    for (const j of jobs) if (upsertJob(db, j)) added++;
    return { source: s.name, fetched: jobs.length, added, removed: prune(db, s.name, jobs.map((j) => j.id)) };
  } catch (e) {
    return { source: s.name, fetched: 0, added: 0, removed: 0, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Public job feeds plus any company boards named in HD_BOARDS. Attribution is kept via `source` + `url`. */
export async function scanLiveJobs(db: Db): Promise<ScanResult[]> {
  const boards = config.boards.flatMap((b) => { const s = boardSource(b); return s ? [s] : []; });
  const results: ScanResult[] = [];
  for (const s of [...FEEDS, ...boards]) results.push(await scanOne(db, s));
  return results;
}
