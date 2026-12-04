import type { Job } from '../../../shared/types.ts';
import type { Db } from '../db.ts';
import { realHttp } from './http.ts';
import type { HttpFn } from './http.ts';

export interface Liveness { state: 'open' | 'closed' | 'unknown'; checkedAt: string; mayBeClosed: boolean; cached: boolean }

const TTL_MS = 6 * 3_600_000;
const UNKNOWN_TTL_MS = 15 * 60_000;
const TIMEOUT_MS = 4000;

/** The single-posting endpoints the providers document. Providers without one (Ashby, Teamtailor, Personio) and aggregators return null. */
export function livenessUrl(job: Pick<Job, 'source' | 'extId'>): string | null {
  const [provider, token] = job.source.split(':');
  const id = (job.extId ?? '').split(':').pop() ?? '';
  if (!token || !id) return null;
  const t = encodeURIComponent(token), i = encodeURIComponent(id);
  switch (provider) {
    case 'greenhouse': return `https://boards-api.greenhouse.io/v1/boards/${t}/jobs/${i}`;
    case 'lever': return `https://api.lever.co/v0/postings/${t}/${i}`;
    case 'lever-eu': return `https://api.eu.lever.co/v0/postings/${t}/${i}`;
    case 'smartrecruiters': return `https://api.smartrecruiters.com/v1/companies/${t}/postings/${i}`;
    case 'recruitee': return `https://${t}.recruitee.com/api/offers/${i}`;
    default: return null;
  }
}

/**
 * Cheap "is this posting still up?" check run when a job is opened: one GET to the provider's single-job endpoint, 4 s timeout,
 * result cached 6 hours (15 minutes when the answer was unknown). 404/410 means closed; anything unclear is "unknown", never "closed".
 * It only flags the listing ("may be closed"); closing it for good stays the scanner's job.
 */
export async function checkLiveness(db: Db, job: Job, http: HttpFn = realHttp, now: () => number = Date.now): Promise<Liveness> {
  const key = `live:${job.id}`;
  const hit = JSON.parse(db.kvGet(key) ?? 'null') as { state: Liveness['state']; at: number } | null;
  if (hit && now() - hit.at < (hit.state === 'unknown' ? UNKNOWN_TTL_MS : TTL_MS)) return { state: hit.state, checkedAt: new Date(hit.at).toISOString(), mayBeClosed: hit.state === 'closed', cached: true };
  const url = livenessUrl(job);
  let state: Liveness['state'] = 'unknown';
  if (url) {
    try {
      const res = await http(url, { timeoutMs: TIMEOUT_MS, maxBytes: 64 * 1024 });
      state = res.status === 200 ? 'open' : res.status === 404 || res.status === 410 ? 'closed' : 'unknown';
    } catch {
      state = 'unknown';
    }
  }
  const at = now();
  db.kvSet(key, JSON.stringify({ state, at }));
  return { state, checkedAt: new Date(at).toISOString(), mayBeClosed: state === 'closed', cached: false };
}
