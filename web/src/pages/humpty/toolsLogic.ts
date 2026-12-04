// Pure helpers for the "before you apply" tools on the role pane (kept apart from React so they are unit-tested).
export interface PostingCheckX { state: 'open' | 'closed' | 'unknown'; confidence: 'strong' | 'weak' | 'none'; evidence: string[]; checkedAt: string; cached: boolean }
export interface FitX {
  score: 1 | 2 | 3 | 4 | 5; advice: 'apply' | 'stretch' | 'skip'; headline: string;
  reasons: { for: string[]; against: string[] };
}

export const ADVICE_LABEL = { apply: 'Apply', stretch: 'Stretch', skip: 'Skip' } as const;
export const ADVICE_TONE = { apply: 'good', stretch: 'warn', skip: 'bad' } as const;

/** One plain line for the liveness answer, honest about how sure it is. */
export function livenessLine(c: PostingCheckX): string {
  const sure = c.confidence === 'weak' ? ' (a best guess from the page)' : '';
  if (c.state === 'open') return `Still open${sure}`;
  if (c.state === 'closed') return `Looks closed${sure}`;
  return 'Could not tell if it is still open';
}

export const stars = (n: number): string => `${'★'.repeat(n)}${'☆'.repeat(5 - n)}`;

/** Paste box guard: the server accepts up to 30000 characters of pasted CV text. */
export const CV_TEXT_MAX = 30000;
export const cvTextError = (s: string): string => (s.length > CV_TEXT_MAX ? `That is ${s.length - CV_TEXT_MAX} characters too long (limit ${CV_TEXT_MAX}).` : '');
