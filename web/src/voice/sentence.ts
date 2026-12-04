/** Incremental sentence splitting + markdown cleanup for streamed LLM text. Pure, no DOM. */

const ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'vs', 'etc', 'inc', 'ltd', 'co', 'approx', 'no', 'fig',
]);
const MAX_SENTENCE_CHARS = 240;
const BOUNDARY = /[.!?]+["')\]]*(?=\s)|\n+/g;

function endsWithAbbreviation(candidate: string): boolean {
  const m = /([A-Za-z][A-Za-z.]*)\.["')\]]*$/.exec(candidate);
  if (!m) return false;
  const w = m[1].toLowerCase();
  return ABBREVIATIONS.has(w) || /^[a-z]$/.test(w) || /^(e\.g|i\.e|u\.s|u\.k)$/.test(w);
}

/** Remove markup that should not be read aloud. Returns '' when nothing speakable remains. */
export function cleanForSpeech(text: string): string {
  const cleaned = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^\s*(?:[-*•]|#{1,6})\s+/, '')
    .replace(/[*_~]{1,3}([^*_~]+)[*_~]{1,3}/g, '$1')
    .replace(/[*_~#>|]+/g, ' ')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return /[\p{L}\p{N}]/u.test(cleaned) ? cleaned : '';
}

/** Eager mode: the first chunk of a reply may end at a clause break (", ", "; ", ": ") once it is this long, so audio starts sooner. */
const EAGER_MIN_CHARS = 45;
const EAGER_CLAUSE = /[,;:] /g;

export class SentenceSplitter {
  private buf = '';
  private emitted = 0;

  /** @param eagerFirst release the first chunk at a clause break instead of waiting for the end of the sentence */
  constructor(private readonly eagerFirst = false) {}

  /** Feed a streamed chunk; returns the sentences that are now complete. */
  push(chunk: string): string[] {
    this.buf += chunk;
    const out: string[] = [];
    let from = 0;
    BOUNDARY.lastIndex = 0;
    for (let m = BOUNDARY.exec(this.buf); m !== null; m = BOUNDARY.exec(this.buf)) {
      const end = m.index + m[0].length;
      const candidate = this.buf.slice(from, end);
      const isNewline = m[0].startsWith('\n');
      if (!isNewline && (endsWithAbbreviation(candidate) || /^\s*\d+[.)]$/.test(candidate))) continue;
      const s = candidate.trim();
      if (s) out.push(s);
      from = end;
    }
    this.buf = this.buf.slice(from);
    if (this.eagerFirst && out.length === 0 && this.emitted === 0) {
      EAGER_CLAUSE.lastIndex = 0;
      for (let m = EAGER_CLAUSE.exec(this.buf); m !== null; m = EAGER_CLAUSE.exec(this.buf)) {
        if (m.index + 1 < EAGER_MIN_CHARS) continue;
        out.push(this.buf.slice(0, m.index + 1).trim());
        this.buf = this.buf.slice(m.index + 1);
        break;
      }
    }
    while (this.buf.length > MAX_SENTENCE_CHARS) {
      const head = this.buf.slice(0, MAX_SENTENCE_CHARS);
      const cut = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf(': '));
      const at = cut > 40 ? cut + 1 : Math.max(head.lastIndexOf(' '), 1);
      out.push(this.buf.slice(0, at).trim());
      this.buf = this.buf.slice(at);
    }
    this.emitted += out.length;
    return out;
  }

  /** End of stream: whatever is left is the last sentence. */
  flush(): string[] {
    const rest = this.buf.trim();
    this.buf = '';
    if (rest) this.emitted++;
    return rest ? [rest] : [];
  }
}

export function splitSentences(text: string): string[] {
  const s = new SentenceSplitter();
  return [...s.push(`${text} `), ...s.flush()];
}
