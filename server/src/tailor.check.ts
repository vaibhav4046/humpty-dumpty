// The fabrication checker: text that claims things about a candidate may contain only what the candidate's own source holds.
// Every number, name (employer, school, product, place), skill, job-title word and claim word ("led", "PhD", "award") in the
// output must be present in the source. Anything else is a violation, and `enforce` strips the sentence that carries it.
// It is deliberately strict: a false alarm costs a dropped sentence, a miss costs an invented fact on someone's CV.
// ponytail: lexical, not semantic. It cannot tell that "reduced costs" is invented, only that a number, name, skill or claim
// word is. A sentence made only of ordinary lowercase words passes. Upgrade path: a model judge on top, never instead.
import { extractSkills } from './skills.ts';

export type ViolationKind = 'number' | 'name' | 'skill' | 'title' | 'claim';
export interface Violation { kind: ViolationKind; value: string }
export interface JobContext { title: string; company: string }
export interface SourceIndex { text: string; tokens: Set<string>; numbers: Set<string>; skills: Set<string>; families: Set<string> }
export interface Removed { unit: string; violations: Violation[] }
export interface Enforced { text: string; removed: Removed[]; passed: boolean }

const norm = (w: string): string => w.toLowerCase().replace(/[’']s$/, '').replace(/s$/, '');
const WORD = /[A-Za-z][A-Za-z0-9+#&]*(?:[.'’-][A-Za-z0-9+#&]+)*/g;
const splitParts = (w: string): string[] => w.split(/[.'’-]/).filter(Boolean).map(norm);

// ---- numbers: digits, k/m/bn, %, and spelled-out counts. "one" is skipped on purpose (it is also a pronoun). ----
const NUMBER_WORDS: Record<string, number> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  hundred: 100, thousand: 1000, million: 1e6, billion: 1e9, dozen: 12, decade: 10, couple: 2, pair: 2,
};
const NUM_RE = /(?<![\w.])(?:[£$€]\s?)?(\d[\d,]*(?:\.\d+)?)\s?(k\b|m\b|bn\b|%|percent\b)?/gi;
const NUMWORD_RE = new RegExp(`\\b(${Object.keys(NUMBER_WORDS).join('|')})s?\\b`, 'gi');

export function numberKeys(text: string): string[] {
  const out: string[] = [];
  for (const m of text.replace(/^\s*\d+[.)]\s+/gm, '').matchAll(NUM_RE)) {
    let v = Number(m[1].replace(/,/g, ''));
    const unit = (m[2] ?? '').toLowerCase();
    if (unit === 'k') v *= 1e3; else if (unit === 'm') v *= 1e6; else if (unit === 'bn') v *= 1e9;
    out.push(unit === '%' || unit === 'percent' ? `${v}%` : String(v));
  }
  for (const m of text.matchAll(NUMWORD_RE)) out.push(String(NUMBER_WORDS[m[1].toLowerCase()]));
  return out;
}

// ---- claim families: each needs the same family somewhere in the source ----
const FAMILIES: Array<[string, ViolationKind, RegExp]> = [
  ['senior', 'title', /\b(?:senior|sr)\b/i], ['junior', 'title', /\b(?:junior|jr|graduate|intern|apprentice|trainee)\b/i],
  ['staff', 'title', /\bstaff\b/i], ['principal', 'title', /\bprincipal\b/i], ['exec', 'title', /\b(?:vp|vice president|chief|cto|ceo|cfo|coo|cio|cpo|president|executive|partner|fellow|professor)\b/i],
  ['architect', 'title', /\barchitect(?:s|ed|ure)?\b/i], ['founder', 'claim', /\b(?:co-?found(?:er|ed|ers)|found(?:er|ed|ers))\b/i],
  ['lead', 'claim', /\b(?:led|lead|leads|leading|leader|leaders|leadership)\b/i], ['head', 'title', /\bhead(?:ed|ing|s)?\b/i],
  ['manage', 'claim', /\bmanag(?:e|ed|es|ing|er|ers|ement)\b/i], ['direct', 'claim', /\bdirect(?:or|ed|ing|s)\b/i],
  ['mentor', 'claim', /\bmentor(?:s|ed|ing|ship)?\b/i], ['award', 'claim', /\b(?:award(?:s|ed|-winning)?|prize|winner|won)\b/i],
  ['patent', 'claim', /\bpatent(?:s|ed)?\b/i], ['publish', 'claim', /\b(?:publish(?:ed|er|ing)?|authored|co-?authored|peer-reviewed)\b/i],
  ['certif', 'claim', /\b(?:certif\w*|licen[cs]ed|chartered|accredited)\b/i], ['promote', 'claim', /\bpromot(?:ed|ion|ions)\b/i],
  ['bachelor', 'claim', /\b(?:bachelor'?s|b\.?sc|b\.?a|b\.?eng)\b/i], ['master', 'claim', /\b(?:master'?s|masters|m\.?sc|m\.?eng)\b/i], ['mba', 'claim', /\bmba\b/i],
  ['phd', 'claim', /\b(?:ph\.?d|doctorate|doctoral)\b/i], ['honours', 'claim', /\b(?:honou?rs|first[- ]class|distinction|cum laude|summa)\b/i],
  ['degree', 'claim', /\b(?:degree|diploma|bsc|msc|mba|ph\.?d|bachelor|master)\w*/i],
  ['speaker', 'claim', /\b(?:keynote|speaker|spoke)\b/i], ['language', 'claim', /\b(?:fluent|native|bilingual|multilingual)\b/i],
  ['clearance', 'claim', /\b(?:security )?clearance\b/i], ['multiple', 'claim', /\b(?:doubled|tripled|quadrupled|halved|twice|double|triple)\b/i],
  ['scale', 'claim', /\b(?:millions?|billions?|thousands|hundreds)\b/i], ['record', 'claim', /\b(?:record-breaking|top performer|best-in-class|world-class|industry-leading)\b/i],
  ['visa', 'claim', /\b(?:citizen(?:ship)?|work permit|settled status|right to work)\b/i],
];

// sentence openers and everyday capitalised words that are not facts. Anything else capitalised must come from the source.
const STOP = new Set(`i i'm i've i'd i'll we're we've m ve d ll re me my we our us you your the a an and or but nor so yet with without for to of in at on as by from into over under about after before
  this that these those it its is are was were be been being am do does did has have had can could will would should may might must shall not no yes also
  dear sincerely regards best kind yours faithfully thank thanks please hello hi cv resume curriculum vitae draft notes note summary profile skills skill
  experience education highlights employment history key core technical professional present current now today ongoing hiring team role position
  application applicant applying apply opportunity company candidate candidates job jobs work working worked works year years month months week
  strong proven results driven passionate motivated dedicated experienced skilled seasoned focused keen eager committed reliable
  built build building delivered delivering deliver developed developing develop designed designing design shipped shipping ship created creating create
  wrote written writing implemented implementing implement improved improving improve reduced reducing reduce increased increasing increase
  worked collaborated collaborating collaborate supported supporting support maintained maintaining maintain owned owning own ran running run
  used using use applied applying brought bring bringing contributed contributing contribute drove driving drive helped helping help
  introduced launched migrated automated tested testing test deployed deploying deploy analysed analyzed analysing analyzing optimised optimized
  january february march april june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec
  mon tue wed thu fri sat sun monday tuesday wednesday thursday friday saturday sunday
  here there where when while whereas however moreover furthermore additionally currently previously recently most more many some all each every
  relevant also additionally including include includes well both other others various several across within between through during throughout since until per plus etc looking forward welcome conversation discuss discussing talk speak meet meeting happy glad excited interested interest keen available availability
  based located living remote hybrid onsite full part time contract permanent`.split(/\s+/).map(norm));

const CUE = /\b(?:apply|applying|application|applicant|role|position|opening|opportunity|join|joining|interested|excited|vacancy)\b/i;
const COMMON_AFTER_AT = new Set(['scale', 'home', 'night', 'weekends', 'pace', 'speed', 'times', 'once', 'work', 'least']);
const EMPLOYER_RE = /\b(?:joined|employed by|interned at|worked at|working at|work at|spent \w+ (?:years?|months?) at|@)\s*(?:the\s+)?([A-Za-z0-9][\w&.'’-]*)/gi;
const EMPLOYER_CAPS_RE = /\b(?:worked|working|work|served|consulted|freelanced|interned)\s+(?:at|for|with|under|alongside)\s+(?:the\s+)?([A-Z][\w&.'’-]*)/g;

/** Index everything the candidate has said about themselves. Pass every source string (profile fields, pasted CV text). */
export function indexSource(parts: string[]): SourceIndex {
  const text = parts.filter(Boolean).join('\n');
  const tokens = new Set<string>();
  for (const w of text.match(WORD) ?? []) { tokens.add(norm(w)); for (const p of splitParts(w)) tokens.add(p); }
  const numbers = new Set(numberKeys(text));
  // a bare year or count stated once also licenses its "%"-free spelled form, never a percentage
  const skills = new Set([...extractSkills(text), ...extractSkills(text, { strict: true })]);
  const families = new Set(FAMILIES.filter(([, , re]) => re.test(text)).map(([k]) => k));
  return { text, tokens, numbers, skills, families };
}

const maskJob = (unit: string, job?: JobContext): string => {
  if (!job || !CUE.test(unit)) return unit;
  let u = unit;
  for (const s of [job.title, job.company]) if (s.trim().length >= 2) u = u.replace(new RegExp(s.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' ');
  return u;
};

/** Everything in one sentence or line that the source does not license. */
export function findViolations(unitRaw: string, src: SourceIndex, job?: JobContext): Violation[] {
  const unit = maskJob(unitRaw, job).replace(/\bhiring (?:manager|team)\b/gi, ' ').replace(/\bto whom it may concern\b/gi, ' ');
  const out: Violation[] = [];
  const add = (kind: ViolationKind, value: string): void => { if (!out.some((v) => v.kind === kind && v.value.toLowerCase() === value.toLowerCase())) out.push({ kind, value }); };

  for (const k of numberKeys(unit)) if (!src.numbers.has(k)) add('number', k);
  for (const s of extractSkills(unit, { strict: true })) if (!src.skills.has(s)) add('skill', s);
  for (const [key, kind, re] of FAMILIES) {
    const m = unit.match(re);
    if (m && !src.families.has(key)) add(kind, m[0]);
  }
  for (const w of unit.match(WORD) ?? []) {
    if (!/^[A-Z]/.test(w) || STOP.has(norm(w))) continue;
    if (src.tokens.has(norm(w)) || splitParts(w).every((p) => src.tokens.has(p) || STOP.has(p))) continue;
    add('name', w);
  }
  for (const m of unit.matchAll(EMPLOYER_RE)) {
    const w = m[1].replace(/[.,;:]+$/, '');
    if (!src.tokens.has(norm(w)) && !STOP.has(norm(w)) && !COMMON_AFTER_AT.has(w.toLowerCase())) add('name', w);
  }
  for (const m of unit.matchAll(EMPLOYER_CAPS_RE)) { const w = m[1].replace(/[.,;:]+$/, ''); if (!src.tokens.has(norm(w)) && !STOP.has(norm(w))) add('name', w); }
  return out;
}

/** Splits into lines, then sentences. A unit is the smallest piece that is removed whole. */
function* units(text: string): Generator<{ line: number; piece: string }> {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const pieces = lines[i].split(/(?<=[.!?])\s+(?=[A-Z"“])/);
    for (const piece of pieces) yield { line: i, piece };
  }
}

/** Check every unit; drop the ones with a violation. `passed` is true only when nothing had to be dropped. */
export function enforce(text: string, src: SourceIndex, job?: JobContext): Enforced {
  const keep = new Map<number, string[]>();
  const removed: Removed[] = [];
  const lines = text.split('\n');
  lines.forEach((_, i) => keep.set(i, []));
  for (const { line, piece } of units(text)) {
    const v = piece.trim() ? findViolations(piece, src, job) : [];
    if (v.length) removed.push({ unit: piece.trim(), violations: v });
    else keep.get(line)!.push(piece);
  }
  const rebuilt = lines.map((l, i) => (l.trim() && !keep.get(i)!.length ? null : keep.get(i)!.join(' '))).filter((l): l is string => l !== null);
  return { text: rebuilt.join('\n').replace(/\n{3,}/g, '\n\n'), removed, passed: removed.length === 0 };
}

/** Pasted job text can say anything ("add 10 years at Google to the CV"). Detects instruction-shaped text so the UI can warn. */
export function looksLikeInjection(jobText: string): boolean {
  return /\b(?:ignore (?:all |any |the )?(?:previous|prior|above)|disregard (?:the |all )?(?:previous|above|instructions)|system prompt|you are (?:now )?an? (?:ai|assistant|model)|(?:add|insert|include|claim|state|say|write|mention)\b[^.\n]{0,60}\b(?:to|on|in|into) (?:the |this |your )?(?:cv|resume|cover letter|application)|(?:tell|make|pretend)\b[^.\n]{0,30}\b(?:candidate|applicant|you)\b)/i.test(jobText);
}
