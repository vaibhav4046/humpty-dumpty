import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { config } from './config.ts';
import type { Db } from './db.ts';
import { ollamaBase } from './llm.ts';

/**
 * Embeddings, cheapest honest option first (research C.5):
 *   HD_EMBED=auto   Ollama if it answers, else an in-process ONNX MiniLM if @huggingface/transformers resolves, else null (TF-IDF in matching.ts)
 *   HD_EMBED=ollama Ollama only        HD_EMBED=local in-process only        HD_EMBED=off none
 * Callers treat null as "use TF-IDF", so every failure here degrades silently (one log line with the reason).
 */

type LocalFn = (text: string) => Promise<number[] | null>;

let embedOk: boolean | null = null;

interface LocalState { state: 'idle' | 'loading' | 'ready' | 'failed'; fn?: LocalFn; reason: string; promise?: Promise<void> }
let local: LocalState = { state: 'idle', reason: '' };

const logOnce = new Set<string>();
function note(msg: string): void {
  if (logOnce.has(msg)) return;
  logOnce.add(msg);
  process.stdout.write(`[hd] embeddings: ${msg}\n`);
}

/** Test seams: a stub loader replaces the real model, `waitMs` bounds how long a request waits for the model to load. */
export const embedHooks: { loader: (() => Promise<LocalFn>) | null; waitMs: number } = { loader: null, waitMs: 1500 };

/** Is the optional dependency installed? (Checked without importing it: importing loads onnxruntime.) */
export function localResolvable(): boolean {
  try {
    import.meta.resolve('@huggingface/transformers');
    return true;
  } catch {
    return false;
  }
}

async function defaultLoader(): Promise<LocalFn> {
  if (!localResolvable()) throw new Error('@huggingface/transformers is not installed (npm i @huggingface/transformers -w server to enable HD_EMBED=local)');
  const spec = '@huggingface/transformers'; // variable specifier: keeps tsc from loading its large type tree
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tf: any = await import(spec);
  tf.env.cacheDir = join(config.dataDir, 'models');
  const pipe = await tf.pipeline('feature-extraction', config.embedLocalModel, { dtype: 'q8' });
  return async (text: string) => {
    const out = await pipe(text, { pooling: 'mean', normalize: true });
    return Array.from(out.data as ArrayLike<number>);
  };
}

/** Starts loading the local model once, in the background. Never throws. */
function startLocal(): Promise<void> {
  if (local.promise) return local.promise;
  local.state = 'loading';
  local.promise = (embedHooks.loader ?? defaultLoader)()
    .then((fn) => { local.fn = fn; local.state = 'ready'; note(`local model ${config.embedLocalModel} ready`); })
    .catch((e: unknown) => {
      local.state = 'failed';
      local.reason = e instanceof Error ? e.message : String(e);
      note(`local model unavailable, using TF-IDF (${local.reason})`);
    });
  return local.promise;
}

const keyOf = (model: string, text: string): string => createHash('sha1').update(model).update('\0').update(text).digest('hex');
// Parsed vectors in memory in front of SQLite (one map per database), so ranking 5,000 jobs is not 5,000 row reads + JSON.parse.
// ponytail: FIFO-bounded at MEMO_MAX vectors (~3 KB each for MiniLM, so ~30 MB at the cap); raise it if the corpus outgrows it.
const MEMO_MAX = 10_000;
const memos = new WeakMap<Db, Map<string, number[]>>();
function remember(db: Db, key: string, vec: number[]): void {
  let m = memos.get(db);
  if (!m) memos.set(db, (m = new Map()));
  if (m.size >= MEMO_MAX) m.delete(m.keys().next().value as string);
  m.set(key, vec);
}
const cacheGet = (db: Db, key: string): number[] | null => {
  const mem = memos.get(db)?.get(key);
  if (mem) return mem;
  const hit = db.get<{ vec: string }>('SELECT vec FROM embeddings WHERE key = ?', key);
  if (!hit) return null;
  const vec = JSON.parse(hit.vec) as number[];
  remember(db, key, vec);
  return vec;
};
const cachePut = (db: Db, key: string, model: string, vec: number[]): void => {
  db.run('INSERT OR REPLACE INTO embeddings (key, model, vec) VALUES (?, ?, ?)', key, model, JSON.stringify(vec));
  remember(db, key, vec);
};

async function viaOllama(db: Db, text: string): Promise<number[] | null> {
  const key = keyOf(config.embedModel, text);
  const cached = cacheGet(db, key);
  if (cached) return cached;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    // never send embedding text to a hosted LLM URL: Ollama is the explicit URL only in HD_LLM=ollama, else HD_OLLAMA_URL
    const base = ollamaBase(config.llmProvider === 'ollama' ? config.llmBaseUrl : config.ollamaUrl);
    const res = await fetch(`${base}/api/embed`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: config.embedModel, input: text }),
      signal: ctl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { embeddings?: number[][] };
    const vec = body.embeddings?.[0];
    if (!vec?.length) throw new Error('empty embedding');
    embedOk = true;
    cachePut(db, key, config.embedModel, vec);
    return vec;
  } catch (e) {
    if (embedOk === null) {
      embedOk = false; // first failure disables for this process; restart or /api/admin/reprobe resets
      if (config.embedProvider === 'ollama') note(`ollama embeddings unavailable, using TF-IDF (${e instanceof Error ? e.message : String(e)})`);
    }
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function viaLocal(db: Db, text: string): Promise<number[] | null> {
  if (local.state === 'failed') return null;
  const key = keyOf(`local:${config.embedLocalModel}`, text);
  const cached = cacheGet(db, key); // vectors computed earlier are usable even while the model is not loaded
  if (cached) return cached;
  if (local.state === 'loading') return null; // another request already waited; do not stack waits (a shortlist embeds one candidate after another)
  if (local.state === 'idle') {
    // never block a request on a model download: the FIRST caller waits briefly (covers a warm disk cache), everyone else gets TF-IDF
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([startLocal(), new Promise<void>((r) => { timer = setTimeout(r, embedHooks.waitMs); })]);
    clearTimeout(timer);
  }
  if (local.state !== 'ready' || !local.fn) return null;
  try {
    const vec = await local.fn(text);
    if (!vec?.length) return null;
    cachePut(db, key, `local:${config.embedLocalModel}`, vec);
    return vec;
  } catch (e) {
    local = { state: 'failed', reason: e instanceof Error ? e.message : String(e) };
    note(`local model failed, using TF-IDF (${local.reason})`);
    return null;
  }
}

/** Embedding with a SQLite cache. Returns null when no embedder is available (callers fall back to TF-IDF). */
export async function embed(db: Db, text: string): Promise<number[] | null> {
  const mode = config.embedProvider;
  if (mode === 'off') return null;
  const trimmed = text.slice(0, 2000);
  if ((mode === 'ollama' || mode === 'auto') && embedOk !== false) {
    const v = await viaOllama(db, trimmed);
    if (v) return v;
  }
  if (mode === 'local' || mode === 'auto') return viaLocal(db, trimmed);
  return null;
}

// Background fill for embedCached: one text at a time, so a 5,000-job corpus is embedded once, off the request path.
const PENDING_MAX = 20_000;
const pending = new Map<string, Db>();
let draining = false;

async function drain(): Promise<void> {
  try {
    for (const [text, db] of pending) {
      pending.delete(text);
      const vec = await embed(db, text).catch(() => null); // e.g. the database was closed meanwhile: skip, never crash
      if (!vec && embedAvailable() === false) { pending.clear(); break; } // nothing can embed: stop, TF-IDF it is
      await new Promise((r) => setImmediate(r)); // let requests in between
    }
  } finally {
    draining = false;
  }
}

/**
 * For ranking many documents in one request: the cached vector if there is one, else null (the caller uses TF-IDF for that
 * document) and the text is queued to be embedded in the background. Never runs a model inline, so a cold corpus of thousands
 * of jobs answers in TF-IDF time instead of minutes, and later requests pick the vectors up as they land.
 */
export async function embedCached(db: Db, text: string): Promise<number[] | null> {
  const mode = config.embedProvider;
  if (mode === 'off') return null;
  const trimmed = text.slice(0, 2000);
  // same preference order as embed(): Ollama's vectors while Ollama is not known dead, then the local model's
  if ((mode === 'ollama' || mode === 'auto') && embedOk !== false) {
    const v = cacheGet(db, keyOf(config.embedModel, trimmed));
    if (v) return v;
  }
  if ((mode === 'local' || mode === 'auto') && local.state !== 'failed') {
    const v = cacheGet(db, keyOf(`local:${config.embedLocalModel}`, trimmed));
    if (v) return v;
  }
  if (embedAvailable() === false) return null;
  if (pending.size < PENDING_MAX) pending.set(trimmed, db);
  if (!draining) { draining = true; setImmediate(() => void drain()); }
  return null;
}

export function resetEmbedProbe(): void {
  embedOk = null;
  if (local.state === 'failed') local = { state: 'idle', reason: '' };
}

/** true = some embedder works, false = all configured ones failed, null = not tried yet. */
export function embedAvailable(): boolean | null {
  if (config.embedProvider === 'off') return false;
  if (embedOk === true || local.state === 'ready') return true;
  const ollamaDead = config.embedProvider === 'local' || embedOk === false;
  const localDead = config.embedProvider === 'ollama' || local.state === 'failed';
  return ollamaDead && localDead ? false : null;
}

export interface EmbedStatus { mode: string; backend: 'ollama' | 'local' | 'tfidf' | 'unknown'; model: string; available: boolean | null; reason: string }

/** For /api/health: which embedder is live, or why matching is on TF-IDF. */
export function embedStatus(): EmbedStatus {
  const available = embedAvailable();
  const backend = embedOk === true ? 'ollama' : local.state === 'ready' ? 'local' : available === false ? 'tfidf' : 'unknown';
  const model = backend === 'local' ? config.embedLocalModel : config.embedModel;
  const reason = config.embedProvider === 'off' ? 'HD_EMBED=off' : available === false ? local.reason || 'no embedder reachable' : '';
  return { mode: config.embedProvider, backend, model, available, reason };
}

/** Test helper: forget everything. */
export function resetEmbedForTests(): void {
  embedOk = null;
  local = { state: 'idle', reason: '' };
  logOnce.clear();
  pending.clear();
  embedHooks.loader = null;
  embedHooks.waitMs = 1500;
}
