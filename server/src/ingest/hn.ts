import { detectAts } from './ats.ts';
import type { DetectedAts } from './ats.ts';
import type { Polite } from './http.ts';
import { decodeEntities } from './xml.ts';

const API = 'https://hacker-news.firebaseio.com/v0';
const THREAD_TITLE = /^ask hn: who is hiring\?/i;
const THREAD_LOOKBACK = 6;

interface HnItem { id?: number; title?: string; text?: string; kids?: number[]; deleted?: boolean; dead?: boolean }

async function item(polite: Polite, id: number): Promise<HnItem | null> {
  const r = await polite.get(`${API}/item/${id}.json`);
  if (r.status !== 200) return null;
  const v = JSON.parse(r.body) as HnItem | null;
  return v && typeof v === 'object' ? v : null;
}

/** The newest "Ask HN: Who is hiring?" thread: the `whoishiring` account's recent submissions, first one with that title. */
export async function latestHiringThread(polite: Polite): Promise<HnItem | null> {
  const u = await polite.get(`${API}/user/whoishiring.json`);
  if (u.status !== 200) return null;
  const submitted = ((JSON.parse(u.body) as { submitted?: number[] } | null)?.submitted ?? []).slice(0, THREAD_LOOKBACK);
  for (const id of submitted) {
    const it = await item(polite, id);
    if (it?.title && THREAD_TITLE.test(it.title)) return it;
  }
  return null;
}

/** Only the links in a hiring comment. The comment text and its author are never kept. */
export function urlsInHnComment(c: HnItem): string[] {
  if (!c.text || c.deleted || c.dead) return [];
  const text = decodeEntities(c.text);
  const out = new Set<string>();
  for (const m of text.matchAll(/https?:\/\/[^\s"'<>)\]]+/gi)) out.add(m[0].replace(/[.,;:]+$/, ''));
  return [...out];
}

export interface HnHarvest { thread: { id: number | null; title: string | null }; comments: number; boards: DetectedAts[] }

/** Walks the thread's top-level comments (politely, one per request) and returns the distinct supported ATS boards linked from them. */
export async function harvestHn(polite: Polite, limit = 400): Promise<HnHarvest> {
  const thread = await latestHiringThread(polite);
  if (!thread) return { thread: { id: null, title: null }, comments: 0, boards: [] };
  const seen = new Map<string, DetectedAts>();
  let n = 0;
  for (const id of (thread.kids ?? []).slice(0, limit)) {
    const c = await item(polite, id);
    if (!c) continue;
    n++;
    for (const u of urlsInHnComment(c)) {
      const d = detectAts(u);
      if (d?.supported) seen.set(`${d.provider}:${d.token}`, d);
    }
  }
  return { thread: { id: thread.id ?? null, title: thread.title ?? null }, comments: n, boards: [...seen.values()] };
}
