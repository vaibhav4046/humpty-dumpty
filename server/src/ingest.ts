import type { Job, RemotePref } from '../../shared/types.ts';
import type { Db } from './db.ts';
import { upsertJob } from './repo.ts';
import { extractSalary, extractSkills, inferSeniority } from './skills.ts';
import { hash32 } from './text.ts';

const stripHtml = (h: string): string =>
  h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();

async function getJson(url: string): Promise<unknown> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 12000);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { accept: 'application/json', 'user-agent': 'humpty-dumpty-oss/0.1 (+job-matching demo)' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

interface RemotiveJob { id: number; url: string; title: string; company_name: string; candidate_required_location: string; salary: string; publication_date: string; description: string }
interface ArbeitnowJob { slug: string; company_name: string; title: string; description: string; remote: boolean; url: string; location: string; created_at: number }

function toJob(source: string, extId: string, title: string, company: string, desc: string, location: string, remote: RemotePref, url: string, postedAt: string, salaryHint = ''): Job | null {
  const text = `${title}. ${stripHtml(desc)}`.slice(0, 3500);
  const skills = extractSkills(text).slice(0, 8);
  if (!skills.length) return null;
  const sal = extractSalary(salaryHint || text.slice(0, 1200));
  return {
    id: `${source}_${hash32(extId).toString(36)}`,
    title: title.slice(0, 120), company: company.slice(0, 80), description: text.slice(0, 700), skills,
    seniority: inferSeniority(title), location: location.slice(0, 80) || (remote === 'remote' ? 'Remote' : ''), remote,
    salaryMin: sal?.min ?? null, salaryMax: sal?.max ?? null, currency: sal?.currency ?? 'USD', source, url, postedAt,
  };
}

export interface ScanResult { source: string; fetched: number; added: number; error?: string }

/** Pull a small batch of public remote jobs. Both sources are public JSON feeds; attribution is kept via `source` + `url`. */
export async function scanLiveJobs(db: Db): Promise<ScanResult[]> {
  const results: ScanResult[] = [];
  try {
    const body = (await getJson('https://remotive.com/api/remote-jobs?limit=60')) as { jobs?: RemotiveJob[] };
    let added = 0;
    const list = body.jobs ?? [];
    for (const j of list) {
      const job = toJob('remotive', `remotive:${j.id}`, j.title, j.company_name, j.description, j.candidate_required_location ? `Remote (${j.candidate_required_location})` : 'Remote', 'remote', j.url, new Date(j.publication_date).toISOString(), j.salary);
      if (job && upsertJob(db, job)) added++;
    }
    results.push({ source: 'remotive', fetched: list.length, added });
  } catch (e) {
    results.push({ source: 'remotive', fetched: 0, added: 0, error: e instanceof Error ? e.message : String(e) });
  }
  try {
    const body = (await getJson('https://www.arbeitnow.com/api/job-board-api')) as { data?: ArbeitnowJob[] };
    let added = 0;
    const list = (body.data ?? []).slice(0, 60);
    for (const j of list) {
      const job = toJob('arbeitnow', `arbeitnow:${j.slug}`, j.title, j.company_name, j.description, j.location, j.remote ? 'remote' : 'onsite', j.url, new Date(j.created_at * 1000).toISOString());
      if (job && upsertJob(db, job)) added++;
    }
    results.push({ source: 'arbeitnow', fetched: list.length, added });
  } catch (e) {
    results.push({ source: 'arbeitnow', fetched: 0, added: 0, error: e instanceof Error ? e.message : String(e) });
  }
  return results;
}
