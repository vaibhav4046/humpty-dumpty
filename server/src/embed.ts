import { createHash } from 'node:crypto';
import { config } from './config.ts';
import type { Db } from './db.ts';

let embedOk: boolean | null = null;

function keyOf(text: string): string {
  return createHash('sha1').update(config.embedModel).update('\0').update(text).digest('hex');
}

/** Embedding via Ollama /api/embed with a SQLite cache. Returns null when embeddings are unavailable. */
export async function embed(db: Db, text: string): Promise<number[] | null> {
  if (config.embedProvider === 'off' || embedOk === false) return null;
  const trimmed = text.slice(0, 2000);
  const key = keyOf(trimmed);
  const cached = db.get<{ vec: string }>('SELECT vec FROM embeddings WHERE key = ?', key);
  if (cached) return JSON.parse(cached.vec) as number[];
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);
    const res = await fetch(`${config.llmBaseUrl}/api/embed`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: config.embedModel, input: trimmed }),
      signal: ctl.signal,
    });
    clearTimeout(t);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { embeddings?: number[][] };
    const vec = body.embeddings?.[0];
    if (!vec?.length) throw new Error('empty embedding');
    embedOk = true;
    db.run('INSERT OR REPLACE INTO embeddings (key, model, vec) VALUES (?, ?, ?)', key, config.embedModel, JSON.stringify(vec));
    return vec;
  } catch {
    if (embedOk === null) embedOk = false; // first failure disables for this process; restart or /api/admin/reprobe resets
    return null;
  }
}

export function resetEmbedProbe(): void {
  embedOk = null;
}

export function embedAvailable(): boolean | null {
  return embedOk;
}
