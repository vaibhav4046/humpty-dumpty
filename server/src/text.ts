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

export class TfIdf {
  private df = new Map<string, number>();
  private n = 0;

  constructor(docs: string[]) {
    for (const d of docs) {
      this.n++;
      for (const t of new Set(tokenize(d))) this.df.set(t, (this.df.get(t) ?? 0) + 1);
    }
  }

  vector(text: string): Vec {
    const tf = new Map<string, number>();
    for (const t of tokenize(text)) tf.set(t, (tf.get(t) ?? 0) + 1);
    const v: Vec = new Map();
    for (const [t, c] of tf) {
      const idf = Math.log((this.n + 1) / ((this.df.get(t) ?? 0) + 1)) + 1;
      v.set(t, (1 + Math.log(c)) * idf);
    }
    return v;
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
