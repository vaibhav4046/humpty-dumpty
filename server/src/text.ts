const STOP = new Set(
  'a an the and or but of to in on at for with from by as is are was were be been it this that these those i you we they he she my our your their me us them not no so if then than too very can will just about into over under more most other some such only own same also have has had do does did using use used work working role team company join looking want like'.split(
    ' ',
  ),
);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s/-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^[.\-/]+|[.\-/]+$/g, ''))
    .filter((t) => t.length > 1 && !STOP.has(t));
}

export type Vec = Map<string, number>;

/**
 * Memoise a pure function of a (possibly long) text, keyed by the text itself (V8 hashes strings natively), FIFO-bounded.
 * Ranking re-reads the same few thousand job postings on every request; tokenizing and regex-scanning them again each time
 * was the bulk of a /api/humpty/jobs call at 5,000 jobs.
 */
export function memoText<T>(max: number, fn: (text: string) => T): (text: string) => T {
  const cache = new Map<string, T>();
  return (text) => {
    let hit = cache.get(text);
    if (hit === undefined) {
      hit = fn(text);
      if (cache.size >= max) cache.delete(cache.keys().next().value as string);
      cache.set(text, hit);
    }
    return hit;
  };
}

export type Counts = ReadonlyMap<string, number>;

/** token -> count, in first-seen order. Shared and cached: callers must not mutate it. */
export const termCounts = memoText(20_000, (text: string): Counts => {
  const tf = new Map<string, number>();
  for (const t of tokenize(text)) tf.set(t, (tf.get(t) ?? 0) + 1);
  return tf;
});

// Document frequencies for the last few corpora, keyed by the identity of each document's cached term counts (same texts in
// the same order -> same key). Every candidate's search ranks against the same open jobs, so this is nearly always a hit.
const docIds = new WeakMap<object, number>();
let nextDocId = 0;
const dfCache = new Map<string, Map<string, number>>();
const DF_CACHE_MAX = 4;
const docNorms = new WeakMap<Map<string, number>, WeakMap<Counts, number>>();

export class TfIdf {
  private df: Map<string, number>;
  private n = 0;

  /** docs as text, or as their termCounts() when the caller already has them */
  constructor(docs: Array<string | Counts>) {
    const counts = docs.map((d) => (typeof d === 'string' ? termCounts(d) : d));
    this.n = docs.length;
    const key = counts.map((c) => { let id = docIds.get(c); if (id === undefined) docIds.set(c, (id = nextDocId++)); return id; }).join(',');
    const hit = dfCache.get(key);
    if (hit) { this.df = hit; return; }
    this.df = new Map();
    for (const c of counts) for (const t of c.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
    if (dfCache.size >= DF_CACHE_MAX) dfCache.delete(dfCache.keys().next().value as string);
    dfCache.set(key, this.df);
  }

  private weight(t: string, c: number): number {
    const idf = Math.log((this.n + 1) / ((this.df.get(t) ?? 0) + 1)) + 1;
    return (1 + Math.log(c)) * idf;
  }

  vector(doc: string | Counts): Vec {
    const tf = typeof doc === 'string' ? termCounts(doc) : doc;
    const v: Vec = new Map();
    for (const [t, c] of tf) v.set(t, this.weight(t, c));
    return v;
  }

  /**
   * Exactly cosineSparse(v, this.vector(doc)) (same terms, same summation order), without building the document's vector;
   * the document's squared norm is cached per corpus. Ranking calls this once per job per request.
   */
  cosineTo(v: Vec, doc: Counts): number {
    let norms = docNorms.get(this.df);
    if (!norms) docNorms.set(this.df, (norms = new WeakMap()));
    let nb = norms.get(doc);
    if (nb === undefined) {
      nb = 0;
      for (const [t, c] of doc) { const y = this.weight(t, c); nb += y * y; }
      norms.set(doc, nb);
    }
    let na = 0;
    for (const [, x] of v) na += x * x;
    let dot = 0;
    if (v.size < doc.size) {
      for (const [t, x] of v) { const c = doc.get(t); if (c) dot += x * this.weight(t, c); }
    } else {
      for (const [t, c] of doc) { const y = v.get(t); if (y) dot += this.weight(t, c) * y; }
    }
    return na && nb ? dot / Math.sqrt(na * nb) : 0;
  }
}

export function cosineSparse(a: Vec, b: Vec): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const [, x] of a) na += x * x;
  for (const [, y] of b) nb += y * y;
  const [small, big] = a.size < b.size ? [a, b] : [b, a];
  for (const [t, x] of small) {
    const y = big.get(t);
    if (y) dot += x * y;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export function cosineDense(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

/** stable 32-bit hash (FNV-1a) */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function uid(prefix = ''): string {
  return prefix + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
}

export function sentenceCase(s: string): string {
  const t = s.trim();
  return t ? t[0].toUpperCase() + t.slice(1) : t;
}

export function joinList(items: string[], max = 4): string {
  const x = items.slice(0, max);
  if (x.length <= 1) return x.join('');
  return `${x.slice(0, -1).join(', ')} and ${x[x.length - 1]}`;
}
