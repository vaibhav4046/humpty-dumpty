// Keyword search and filters for the candidate job board (GET /api/humpty/jobs). Pure; the route adds the "why not" counts.
import { z } from 'zod';
import type { Job, RemotePref, Seniority } from '../../shared/types.ts';
import { convertPay } from './matching.ts';

const csv = (s: string): string[] => s.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
const SENIORITIES: Seniority[] = ['junior', 'mid', 'senior', 'staff', 'lead'];

export const searchQuery = z.object({
  q: z.string().max(120).default(''),
  location: z.string().max(80).default(''),
  remote: z.enum(['remote', 'hybrid', 'onsite']).optional(),
  minSalary: z.coerce.number().min(0).max(10_000_000).optional(),
  currency: z.string().length(3).transform((c) => c.toUpperCase()).optional(),
  seniority: z.string().max(80).default('').refine((v) => csv(v).every((x) => (SENIORITIES as string[]).includes(x)), 'seniority must be junior, mid, senior, staff or lead (comma separated)').transform(csv),
  source: z.string().max(120).default('').transform(csv),
  sort: z.enum(['match', 'recent', 'pay']).default('match'),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
  includeHidden: z.enum(['true', 'false', '1', '0']).default('false').transform((v) => v === 'true' || v === '1'),
});
export type SearchParams = z.infer<typeof searchQuery>;

/** the top of a posting's stated pay range in `currency`, or null when it states none */
export function topPay(job: Job, currency: string): number | null {
  const top = job.salaryMax ?? job.salaryMin;
  return top ? Math.round(convertPay(top, job.currency, currency)) : null;
}

export function keywordMatch(job: Job, q: string): boolean {
  const hay = `${job.title} ${job.company} ${job.skills.join(' ')} ${job.description}`.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((t) => hay.includes(t));
}

/** `currency` is the one minSalary is expressed in (the person's own by default). */
export function passesFilters(job: Job, f: SearchParams, currency: string): boolean {
  if (f.q && !keywordMatch(job, f.q)) return false;
  if (f.location && !csv(f.location).some((l) => job.location.toLowerCase().includes(l))) return false;
  if (f.remote && job.remote !== f.remote) return false;
  if (f.seniority.length && !f.seniority.includes(job.seniority)) return false;
  if (f.source.length && !f.source.some((s) => job.source.toLowerCase() === s || job.source.toLowerCase().startsWith(`${s}:`))) return false;
  if (f.minSalary != null) {
    const pay = topPay(job, currency);
    if (pay == null || pay < f.minSalary) return false;
  }
  return true;
}
