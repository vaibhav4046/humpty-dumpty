import type { Job } from '../../../shared/types.ts';
import type { Source } from './ats.ts';
import type { Polite } from './http.ts';

export type Reader = Pick<Source, 'url' | 'accept' | 'parse' | 'map' | 'next'>;
export interface Read { status: number; jobs: Job[]; truncated: boolean }

const MAX_PAGES = 30;

/**
 * Reads every page of a source (no database, no env: usable from scripts too). A failure on a later page throws, so a
 * partial read is never mistaken for a full one. `truncated` means the cap stopped us before the last page.
 */
export async function readSource(polite: Polite, s: Reader, cap: number, retries?: number): Promise<Read> {
  const jobs: Job[] = [];
  let url: string | null = s.url;
  let pages = 0;
  let truncated = false;
  while (url) {
    const res = await polite.get(url, { accept: s.accept, retries });
    if (res.status !== 200) {
      if (pages === 0) return { status: res.status, jobs: [], truncated: false };
      throw new Error(`HTTP ${res.status} on page ${pages + 1}`);
    }
    const body = s.parse(res.body);
    jobs.push(...s.map(body));
    pages++;
    const next: string | null = s.next?.(body, pages) ?? null;
    if (next && (jobs.length >= cap || pages >= MAX_PAGES)) { truncated = true; break; }
    url = next;
  }
  return { status: 200, jobs: truncated ? jobs.slice(0, cap) : jobs, truncated };
}
