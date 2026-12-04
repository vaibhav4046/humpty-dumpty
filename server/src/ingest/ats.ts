import type { Job, RemotePref } from '../../../shared/types.ts';
import { iso, list, niceName, num, remoteOf, str, stripHtml, toJob, unescapeHtml } from './common.ts';
import type { Obj, Pay } from './common.ts';
import { kid, kids, parseXml, textOf } from './xml.ts';

// Employer ATS public job boards. One pure mapper per documented feed shape; no network in this file.

export function fromGreenhouse(body: unknown, token: string): Job[] {
  return list((body as Obj).jobs).map((j) => {
    const loc = str((j.location as Obj | undefined)?.name);
    // Greenhouse returns the description as escaped HTML ("&lt;div&gt;"), so unescape before stripping tags.
    return toJob({ source: `greenhouse:${token}`, extId: `greenhouse:${token}:${str(j.id)}`, title: str(j.title), company: str(j.company_name) || niceName(token), desc: unescapeHtml(str(j.content)), location: loc, remote: remoteOf(loc), url: str(j.absolute_url), postedAt: iso(j.first_published ?? j.updated_at) });
  });
}

/** `provider` is 'lever' or 'lever-eu' (same shape, different host). */
export function fromLever(body: unknown, token: string, provider: 'lever' | 'lever-eu' = 'lever'): Job[] {
  return (Array.isArray(body) ? list(body) : []).map((j) => {
    const cat = (j.categories ?? {}) as Obj;
    const loc = str(cat.location);
    const wp = str(j.workplaceType);
    return toJob({ source: `${provider}:${token}`, extId: `${provider}:${token}:${str(j.id)}`, title: str(j.text), company: niceName(token), desc: [str(j.descriptionPlain), str(j.additionalPlain)].join(' '), location: loc, remote: wp === 'remote' ? 'remote' : wp === 'hybrid' ? 'hybrid' : remoteOf(loc), url: str(j.hostedUrl), postedAt: iso(j.createdAt) });
  });
}

export function fromAshby(body: unknown, token: string): Job[] {
  return list((body as Obj).jobs).filter((j) => j.isListed !== false).map((j) => {
    const loc = str(j.location);
    const comp = list((j.compensation as Obj | undefined)?.summaryComponents).find((c) => c.compensationType === 'Salary' && typeof c.minValue === 'number' && typeof c.maxValue === 'number');
    const pay: Pay | undefined = comp ? { min: comp.minValue as number, max: comp.maxValue as number, currency: str(comp.currencyCode) || 'USD' } : undefined;
    return toJob({ source: `ashby:${token}`, extId: `ashby:${token}:${str(j.id)}`, title: str(j.title), company: niceName(token), desc: str(j.descriptionPlain), location: loc, remote: j.isRemote ? 'remote' : remoteOf(`${str(j.workplaceType)} ${loc}`), url: str(j.jobUrl), postedAt: iso(j.publishedAt), pay });
  });
}

/**
 * SmartRecruiters' list endpoint carries no description and no public URL (those need one request per posting, too many
 * for a polite scan), so the text is built from the labels it does return and the URL is the documented public page.
 */
export function fromSmartRecruiters(body: unknown, token: string): Job[] {
  return list((body as Obj).content).filter((j) => !j.visibility || j.visibility === 'PUBLIC').map((j) => {
    const loc = (j.location ?? {}) as Obj;
    const label = (k: string): string => str(((j[k] ?? {}) as Obj).label);
    const company = (j.company ?? {}) as Obj;
    const id = str(j.id);
    const remote: RemotePref = loc.remote === true ? 'remote' : loc.hybrid === true ? 'hybrid' : 'onsite';
    const desc = [label('function'), label('industry'), label('experienceLevel'), label('typeOfEmployment')].filter(Boolean).join('. ');
    return toJob({ source: `smartrecruiters:${token}`, extId: `smartrecruiters:${token}:${id}`, title: str(j.name), company: str(company.name) || niceName(token), desc, location: str(loc.fullLocation) || [str(loc.city), str(loc.country).toUpperCase()].filter(Boolean).join(', '), remote, url: `https://jobs.smartrecruiters.com/${encodeURIComponent(str(company.identifier) || token)}/${encodeURIComponent(id)}`, postedAt: iso(j.releasedDate) });
  });
}

const yearly = (n: number, period: string): number | null => (/^year/i.test(period) || !period ? n : /^month/i.test(period) ? n * 12 : null);

export function fromRecruitee(body: unknown, token: string): Job[] {
  return list((body as Obj).offers).filter((j) => !j.status || j.status === 'published').map((j) => {
    const sal = (j.salary ?? {}) as Obj;
    const lo = num(sal.min), hi = num(sal.max), period = str(sal.period);
    const min = lo !== null ? yearly(lo, period) : null, max = hi !== null ? yearly(hi, period) : null;
    const pay: Pay | undefined = min !== null && max !== null && max > 0 ? { min, max, currency: str(sal.currency).toUpperCase() || 'EUR' } : undefined;
    const loc = [str(j.city), str(j.country)].filter(Boolean).join(', ') || str(j.location);
    return toJob({ source: `recruitee:${token}`, extId: `recruitee:${token}:${str(j.id)}`, title: str(j.title), company: str(j.company_name) || niceName(token), desc: `${str(j.description)} ${str(j.requirements)}`, location: loc, remote: j.remote === true ? 'remote' : j.hybrid === true ? 'hybrid' : 'onsite', url: str(j.careers_url), postedAt: iso(str(j.published_at).replace(' UTC', 'Z').replace(' ', 'T')), pay });
  });
}

/** Teamtailor RSS (`https://{company}.teamtailor.com/jobs.rss`). Takes the raw XML text. */
export function fromTeamtailor(xml: unknown, token: string): Job[] {
  if (typeof xml !== 'string') return [];
  const channel = kid(kid(parseXml(xml), 'rss'), 'channel');
  const company = textOf(channel, 'title') || niceName(token);
  return kids(channel, 'item').map((it) => {
    const locs = kids(kid(it, 'tt:locations'), 'tt:location').slice(0, 2).map((l) => [textOf(l, 'tt:city') || textOf(l, 'tt:name'), textOf(l, 'tt:country')].filter(Boolean).join(', ')).filter(Boolean);
    const rs = textOf(it, 'remoteStatus').toLowerCase();
    const guid = textOf(it, 'guid') || textOf(it, 'link');
    return toJob({ source: `teamtailor:${token}`, extId: `teamtailor:${token}:${guid}`, title: textOf(it, 'title'), company, desc: textOf(it, 'description'), location: locs.join('; '), remote: rs === 'fully' || rs === 'remote' ? 'remote' : rs === 'hybrid' ? 'hybrid' : 'onsite', url: textOf(it, 'link'), postedAt: iso(textOf(it, 'pubDate')) });
  }).filter((j) => j.title);
}

/** Personio XML (`https://{company}.jobs.personio.de/xml`). Takes the raw XML text. */
export function fromPersonio(xml: unknown, token: string): Job[] {
  if (typeof xml !== 'string') return [];
  return kids(kid(parseXml(xml), 'workzag-jobs'), 'position').map((p) => {
    const desc = kids(kid(p, 'jobDescriptions'), 'jobDescription').map((d) => `${textOf(d, 'name')}: ${stripHtml(textOf(d, 'value'))}`).join(' ');
    const sal = kid(p, 'salaryInformation');
    const min = num(textOf(sal, 'min')), max = num(textOf(sal, 'max'));
    const pay: Pay | undefined = sal && min !== null && max !== null && textOf(sal, 'type') === 'yearly' ? { min, max, currency: textOf(sal, 'currencyCode') || 'EUR' } : undefined;
    const office = textOf(p, 'office');
    const id = textOf(p, 'id');
    return toJob({ source: `personio:${token}`, extId: `personio:${token}:${id}`, title: textOf(p, 'name'), company: textOf(p, 'subcompany') || niceName(token), desc: `${desc} ${textOf(p, 'department')}`, location: office, remote: remoteOf(`${office} ${textOf(p, 'name')}`), url: textOf(p, 'applyUrl') || `https://${token}.jobs.personio.de/job/${id}`, postedAt: iso(textOf(p, 'createdAt')), pay });
  }).filter((j) => j.title);
}

// ---------------- board sources: which URL to GET and how to read it ----------------

export interface Source {
  name: string; provider: string; token: string; url: string; accept: string;
  /** JSON.parse for JSON feeds; the raw text for XML feeds */
  parse(text: string): unknown;
  map(body: unknown): Job[];
  /** URL of the next page given the page just read, or null when this was the last */
  next?(body: unknown, pagesRead: number): string | null;
}

const TOKEN = /^[a-z0-9][a-z0-9_-]{0,59}$/i;
const json = (t: string): unknown => JSON.parse(t) as unknown;
const text = (t: string): unknown => t;
const SR_PAGE = 100;
const TT_PAGE = 100;

/** The providers we can read. */
export const SUPPORTED_PROVIDERS = ['greenhouse', 'lever', 'lever-eu', 'ashby', 'smartrecruiters', 'recruitee', 'teamtailor', 'personio'] as const;

/** "greenhouse:gitlab" -> that company's public job board. Unknown providers and odd tokens are ignored (the token goes into a URL). */
export function boardSource(spec: string): Source | null {
  const [provider, token] = spec.split(':').map((s) => s.trim());
  if (!token || !TOKEN.test(token)) return null;
  const t = encodeURIComponent(token);
  const name = `${provider}:${token}`;
  const base = { name, provider, token };
  switch (provider) {
    case 'greenhouse': return { ...base, url: `https://boards-api.greenhouse.io/v1/boards/${t}/jobs?content=true`, accept: 'application/json', parse: json, map: (b) => fromGreenhouse(b, token) };
    case 'lever': return { ...base, url: `https://api.lever.co/v0/postings/${t}?mode=json`, accept: 'application/json', parse: json, map: (b) => fromLever(b, token) };
    case 'lever-eu': return { ...base, url: `https://api.eu.lever.co/v0/postings/${t}?mode=json`, accept: 'application/json', parse: json, map: (b) => fromLever(b, token, 'lever-eu') };
    case 'ashby': return { ...base, url: `https://api.ashbyhq.com/posting-api/job-board/${t}?includeCompensation=true`, accept: 'application/json', parse: json, map: (b) => fromAshby(b, token) };
    case 'smartrecruiters': return {
      ...base, url: `https://api.smartrecruiters.com/v1/companies/${t}/postings?limit=${SR_PAGE}`, accept: 'application/json', parse: json, map: (b) => fromSmartRecruiters(b, token),
      next: (b, pages) => {
        const o = b as Obj;
        const total = num(o.totalFound) ?? 0;
        return pages * SR_PAGE < total ? `https://api.smartrecruiters.com/v1/companies/${t}/postings?limit=${SR_PAGE}&offset=${pages * SR_PAGE}` : null;
      },
    };
    case 'recruitee': return { ...base, url: `https://${t}.recruitee.com/api/offers/`, accept: 'application/json', parse: json, map: (b) => fromRecruitee(b, token) };
    case 'teamtailor': return {
      ...base, url: `https://${t}.teamtailor.com/jobs.rss?per_page=${TT_PAGE}`, accept: 'application/rss+xml, application/xml', parse: text, map: (b) => fromTeamtailor(b, token),
      next: (b, pages) => ((typeof b === 'string' ? (b.match(/<item[\s>]/g) ?? []).length : 0) >= TT_PAGE ? `https://${t}.teamtailor.com/jobs.rss?per_page=${TT_PAGE}&offset=${pages * TT_PAGE}` : null),
    };
    case 'personio': return { ...base, url: `https://${t}.jobs.personio.de/xml`, accept: 'application/xml', parse: text, map: (b) => fromPersonio(b, token) };
    default: return null;
  }
}

// ---------------- detect: which ATS does this URL belong to? (pure) ----------------

export interface DetectedAts { provider: string; token: string; supported: boolean }

const found = (provider: string, token: string | null | undefined): DetectedAts | null =>
  token && TOKEN.test(token) ? { provider, token, supported: (SUPPORTED_PROVIDERS as readonly string[]).includes(provider) } : null;

const SUBDOMAIN_PROVIDERS: Array<[suffix: string, provider: string]> = [['.recruitee.com', 'recruitee'], ['.teamtailor.com', 'teamtailor'], ['.jobs.personio.de', 'personio'], ['.jobs.personio.com', 'personio'], ['.workable.com', 'workable']];
const NOT_TENANTS = new Set(['www', 'api', 'app', 'support', 'help', 'docs', 'apply', 'resources', 'status', 'blog']);

/** Recognises Greenhouse, Lever (incl. EU), Ashby, SmartRecruiters, Recruitee, Teamtailor, Personio and Workable URLs. */
export function detectAts(input: string): DetectedAts | null {
  let u: URL;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input.trim()) ? input.trim() : `https://${input.trim()}`); } catch { return null; }
  const host = u.hostname.toLowerCase();
  const seg = u.pathname.split('/').filter(Boolean);
  switch (host) {
    case 'boards.greenhouse.io': case 'job-boards.greenhouse.io': case 'job-boards.eu.greenhouse.io':
      return found('greenhouse', seg[0] === 'embed' ? u.searchParams.get('for') : seg[0]);
    case 'boards-api.greenhouse.io': return found('greenhouse', seg[2]);
    case 'jobs.lever.co': return found('lever', seg[0]);
    case 'jobs.eu.lever.co': return found('lever-eu', seg[0]);
    case 'api.lever.co': return found('lever', seg[2]);
    case 'api.eu.lever.co': return found('lever-eu', seg[2]);
    case 'jobs.ashbyhq.com': return found('ashby', seg[0]);
    case 'api.ashbyhq.com': return found('ashby', seg[2]);
    case 'careers.smartrecruiters.com': case 'jobs.smartrecruiters.com': return found('smartrecruiters', seg[0]);
    case 'api.smartrecruiters.com': return found('smartrecruiters', seg[2]);
    case 'apply.workable.com': return found('workable', seg[0] === 'api' ? null : seg[0]);
  }
  for (const [suffix, provider] of SUBDOMAIN_PROVIDERS) {
    if (!host.endsWith(suffix)) continue;
    const sub = host.slice(0, -suffix.length);
    if (sub && !sub.includes('.') && !NOT_TENANTS.has(sub)) return found(provider, sub);
  }
  return null;
}
