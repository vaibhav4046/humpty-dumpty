import { boardSource } from './ats.ts';
import type { Polite } from './http.ts';
import { readSource } from './read.ts';

export interface BoardPreview {
  provider: string; token: string; company: string;
  /** open roles found on the real board right now (a lower bound when `truncated`) */
  openRoles: number; truncated: boolean; titles: string[];
  /** the same first few roles with where each one is */
  roles: Array<{ title: string; location: string }>;
}

const PREVIEW_CAP = 500;

/** Fetches the real board once and says what is on it. Writes nothing. Null when the board does not answer 200. */
export async function previewBoard(polite: Polite, provider: string, token: string): Promise<BoardPreview | null> {
  const s = boardSource(`${provider}:${token}`);
  if (!s) return null;
  const r = await readSource(polite, s, PREVIEW_CAP);
  if (r.status !== 200) return null;
  return { provider, token, company: r.jobs[0]?.company ?? token, openRoles: r.jobs.length, truncated: r.truncated, titles: r.jobs.slice(0, 5).map((j) => j.title), roles: r.jobs.slice(0, 5).map((j) => ({ title: j.title, location: j.location })) };
}
