import type { Job } from '../../../shared/types.ts';
import { iso, list, str, toJob } from './common.ts';
import type { Obj } from './common.ts';

// Aggregator feeds. Every job keeps its provider (`source`, `sourceLabel`) and the provider's own posting URL as the
// apply link, as each provider's terms require. These rows never reach the public (guest) job list.

export function fromRemotive(body: unknown): Job[] {
  return list((body as Obj).jobs).map((j) => {
    const loc = str(j.candidate_required_location);
    return toJob({ source: 'remotive', extId: `remotive:${str(j.id)}`, title: str(j.title), company: str(j.company_name), desc: str(j.description), location: loc ? `Remote (${loc})` : 'Remote', remote: 'remote', url: str(j.url), postedAt: iso(j.publication_date), salaryHint: str(j.salary) });
  });
}

export function fromArbeitnow(body: unknown): Job[] {
  return list((body as Obj).data).map((j) =>
    toJob({ source: 'arbeitnow', extId: `arbeitnow:${str(j.slug)}`, title: str(j.title), company: str(j.company_name), desc: str(j.description), location: str(j.location), remote: j.remote ? 'remote' : 'onsite', url: str(j.url), postedAt: iso(typeof j.created_at === 'number' ? j.created_at * 1000 : j.created_at) }));
}

export function fromJobicy(body: unknown): Job[] {
  return list((body as Obj).jobs).map((j) => {
    const geo = str(j.jobGeo).replace(/\s+/g, ' ').trim();
    return toJob({ source: 'jobicy', extId: `jobicy:${str(j.id)}`, title: str(j.jobTitle), company: str(j.companyName), desc: str(j.jobDescription) || str(j.jobExcerpt), location: geo ? `Remote (${geo})` : 'Remote', remote: 'remote', url: str(j.url), postedAt: iso(j.pubDate) });
  });
}

export interface Feed {
  name: string;
  url: string;
  map(body: unknown): Job[];
  /** Least time between two fetch ATTEMPTS, regardless of how many manual scans are asked for. */
  minIntervalMs: number;
  /** Scans that must miss a posting before it is marked closed (Jobicy asks to mark jobs that left the feed). */
  closeAfter: number;
}

const HOUR = 3_600_000;

export const FEEDS: Feed[] = [
  // Remotive: at most 4 requests/day advised, blocked above 2/minute. Once per 6 hours is 4 a day.
  { name: 'remotive', url: 'https://remotive.com/api/remote-jobs?limit=60', map: fromRemotive, minIntervalMs: 6 * HOUR, closeAfter: 2 },
  { name: 'arbeitnow', url: 'https://www.arbeitnow.com/api/job-board-api', map: fromArbeitnow, minIntervalMs: HOUR, closeAfter: 2 },
  // Jobicy: the legacy /api/v2/remote-jobs endpoint is deprecated; hourly sync is their recommendation.
  { name: 'jobicy', url: 'https://jobicy.com/api/jobs?count=50', map: fromJobicy, minIntervalMs: HOUR, closeAfter: 1 },
];
