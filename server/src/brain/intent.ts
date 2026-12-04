// Negation-aware reading of what a candidate says: dealbreakers vs goals, corrections ("remove X from my goals"), replacements.
// Pure functions. Everything here works with no model.
import { extractSalary } from '../skills.ts';

export type ListName = 'goals' | 'dealbreakers' | 'skills';
export type ClearKey = 'salary' | 'location' | 'currentTitle' | 'currentCompany' | 'yearsExperience' | ListName;

export interface TurnOps {
  remove: Array<{ target: string; from: ListName | null }>;
  clear: ClearKey[];
  replaceGoals: boolean;
  /** the user said the last thing Humpty heard was wrong */
  wrong: boolean;
}

export const NO_OPS: TurnOps = { remove: [], clear: [], replaceGoals: false, wrong: false };
export const hasOps = (o: TurnOps): boolean => o.remove.length > 0 || o.clear.length > 0 || o.replaceGoals || o.wrong;

// ---------- topic matching ----------

const FILL = new Set(['no', 'not', 'never', 'avoid', 'without', 'want', 'wants', 'to', 'a', 'an', 'the', 'any', 'my', 'of', 'on', 'in', 'for', 'at', 'with', 'work', 'working', 'and', 'or', 'role', 'roles', 'job', 'jobs', 'company', 'companies', 'be', 'being', 'from', 'your', 'i', 'me']);
/** first six letters of each meaningful word: "relocate" and "relocation" are the same topic */
export function topicStems(phrase: string): Set<string> {
  return new Set(phrase.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length >= 3 && !FILL.has(w)).map((w) => w.slice(0, 6)));
}
export function sameTopic(a: string, b: string): boolean {
  const x = topicStems(a);
  const y = topicStems(b);
  if (!x.size || !y.size) return a.trim().toLowerCase() === b.trim().toLowerCase();
  return [...x].some((s) => y.has(s));
}

// ---------- negation ----------

const CUE = new RegExp(
  String.raw`\b(?:(?:do|does|did|will|would|can|could|should)\s+not|(?:do|does|did|will|would|can|could|should)n['’]?t|won['’]?t|can['’]?t|cannot|never|no longer|not interested in|no interest in|rule[sd]? out|ruled out|refuse to|refuse|hate|avoid|without|not (?:willing|prepared|open|able) to|not keen on|not into|no)\b`,
  'gi',
);
const LEAD_STRIP = /^(?:(?:really|ever|actually|just|even|too|much|ever|also|then|please|personally)\s+)+/;
const VERBS = /^(?:(?:want|wanna|wish|like|plan|intend|need|have|be willing|be able|be|get|do|doing|accept|consider|take|entertain|go|going|move|moving|being|work|working|live|living)\s+(?:to\s+)?|(?:to|in|for|at|with|on|into|about|a|an|the|any|more|another|some)\s+)/;
const STATEMENT = /^(?:have|has|had|got|know|think|care|mind|see|understand|remember|expect|believe|feel|recall|speak|use|own|currently|yet|really|idea|clue|problem|worries|worry|way|doubt|sure|much|longer|one|other|preference|issue|rush|hurry|thanks?|thank|big deal|chance|question|hesitation|objection|reason|point|difference|time|money|that|this|it|them|they|he|she|i|you|we|particular|specific|strong|real|none|nothing|more|else|further)\b/;
const TRAIL_NOUN = /\s+(?:companies|company|firms?|jobs?|roles?|positions?|work|industry|industries|sector|sectors|employers?|businesses|stuff|things?|environments?|culture|rotas?|rotations?|schedules?|shifts?|duties|duty)$/;
const NON_ITEM = /^(?:not|unsure|nope|nah|idk|dunno|whatever|either way|n\/a|skip|pass|honestly|hmm+|um+|ok(?:ay)?|yes|yeah|lol)\b/;
const MODE_ONLY =/^(?:fully |100% )?(?:remote|remotely|hybrid|on-?site|in[- ]office|in the office|office|office[- ]based|wfh|work from home)$/;
const CUT = /\b(?:because|since|but|however|though|although|unless|if|when|while|please|thanks|thank you|honestly|obviously)\b|\band\s+(?:i|we|my|the|it|that|this|they)\b/i;

const CANON: Array<[RegExp, string]> = [
  [/relocat/, 'relocation'],
  [/on[- ]?call|pager|rota/, 'on-call'],
  [/weekend/, 'weekend work'],
  [/commut/, 'long commute'],
  [/micromanag/, 'micromanagement'],
  [/bureaucra/, 'bureaucracy'],
  [/\btravel/, 'frequent travel'],
  [/agenc/, 'agencies'],
];

function canonItem(raw: string): string | null {
  let s = raw.toLowerCase().replace(/[^a-z0-9+#/&.' -]/g, ' ').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 6; i++) {
    const before = s;
    s = s.replace(LEAD_STRIP, '').replace(/^have to\s+/, '');
    if (STATEMENT.test(s)) return null;
    s = s.replace(VERBS, '').trim();
    if (s === before) break;
  }
  s = s.replace(/^[-–—\s]+|[-–—\s.]+$/g, '');
  // "on-call rotas" -> "on-call"; keep at least one word
  while (TRAIL_NOUN.test(s) && s.split(' ').length > 1) s = s.replace(TRAIL_NOUN, '');
  if (!s || s.length > 40 || s.split(' ').length > 4 || /\d/.test(s) || MODE_ONLY.test(s) || STATEMENT.test(s) || NON_ITEM.test(s)) return null;
  for (const [re, name] of CANON) if (re.test(s)) return name;
  return s;
}

export interface Negations {
  /** "no relocation", "no crypto", ... */
  dealbreakers: string[];
  /** the text with every negated clause removed, safe to read goals, skills and places from */
  rest: string;
}

/** Find every negated clause. "No crypto or gambling companies, no on-call rotas" -> no crypto, no gambling, no on-call. */
export function parseNegations(text: string): Negations {
  const out: string[] = [];
  let rest = '';
  for (const sentence of text.split(/(?<=[.!?\n;])\s*/)) {
    const cues = [...sentence.matchAll(CUE)].map((m) => ({ at: m.index ?? 0, end: (m.index ?? 0) + m[0].length }));
    if (!cues.length) { rest += `${sentence} `; continue; }
    let keep = sentence.slice(0, cues[0].at);
    cues.forEach((c, i) => {
      const stop = i + 1 < cues.length ? cues[i + 1].at : sentence.length;
      let object = sentence.slice(c.end, stop);
      const cut = object.search(CUT);
      const dropped = cut >= 0 ? object.slice(cut) : '';
      if (cut >= 0) object = object.slice(0, cut);
      // a negated amount is a pay statement ("won't take less than 70k"), not a dealbreaker: leave it for pay parsing
      if (extractSalary(object)) { keep += `${sentence.slice(c.at, c.end)}${object}`; keep += ` ${dropped}`; return; }
      for (const piece of object.split(/\s*(?:,|\/|&|\bor\b|\bnor\b|\band\b)\s*/i)) {
        const item = canonItem(piece);
        if (item) out.push(`no ${item}`);
      }
      keep += ` ${dropped}`;
    });
    rest += `${keep} `;
  }
  return { dealbreakers: [...new Set(out)], rest: rest.replace(/\s+/g, ' ').trim() };
}

// ---------- goals ----------

const GOAL_RE = /\b(?:i(?:'d| would)? (?:want|like|love|hope|care about|am looking for|'m looking for|need)|i['’]m looking for|looking for|want to|next step|what matters|important to me|i value)\b([^.!?\n]{6,140})/gi;
const MODE_GOAL = /^(?:to )?(?:work )?(?:fully |100% )?(?:remote(?:ly)?|hybrid|on-?site|in the office)(?:\s*(?:,|or|and|\/)\s*(?:remote|hybrid|on-?site))*$/i;

export function goalsFrom(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(GOAL_RE)) {
    const g = m[1].trim().replace(/^to\s+/i, '').replace(/\s+/g, ' ').replace(/\s+(?:instead|please|now|though)$/i, '').replace(/[.,;]+$/, '').trim();
    if (g.length <= 5 || extractSalary(g) || /^(?:at least|about|around|roughly|minimum)\b.*\d/i.test(g) || MODE_GOAL.test(g)) continue;
    out.push(g);
  }
  return out.slice(0, 3);
}

// ---------- corrections ----------

const REMOVE_RE = /(?:^|[.!?,;]\s*|\b(?:please|can you|could you|just|and|then|ok|okay|also|now|you can)\s+)(?:please\s+)?(remove|delete|drop|take\s+off|get\s+rid\s+of|forget(?:\s+about)?|ignore|clear|scrap|erase)\s+(?:the\s+|my\s+|that\s+|those\s+)*(.{1,60}?)(?:\s+(?:from|off|in)\s+(?:my|the)\s+(goals?|dealbreakers?|deal-breakers?|skills?|profile|list|summary)\b|\s+(?:please|thanks?)\b|(?=[.,;!?\n]|$))/gi;
const CLEAR_TARGETS: Array<[RegExp, ClearKey]> = [
  [/^(?:salary|pay|salary expectations?|pay expectations?|compensation|money)$/, 'salary'],
  [/^(?:location|city|where i live|where i am based)$/, 'location'],
  [/^(?:job title|title|role|current role|current title)$/, 'currentTitle'],
  [/^(?:company|employer|current company)$/, 'currentCompany'],
  [/^(?:years|years of experience|experience)$/, 'yearsExperience'],
  [/^(?:all |every )?(?:my )?goals?$/, 'goals'],
  [/^(?:all |every )?(?:my )?(?:dealbreakers?|deal-breakers?)$/, 'dealbreakers'],
  [/^(?:all |every )?(?:my )?skills?$/, 'skills'],
];
const IGNORE_TARGET = /^(?:it|that|this|them|those|everything|all|nothing|me|us)$/i;
const WRONG = /\b(?:that'?s|that is|this is|it'?s|it is)\s+(?:wrong|not right|incorrect|not what i (?:said|meant)|not true)|you (?:got|heard) (?:that|it) wrong|i never said that|i did not say that|i didn'?t say that/i;
const REPLACE_TRIGGER = /\b(?:actually|instead|rather|correction|on second thought|i changed my mind|change my goals? to|my goals? (?:is|are) (?:now|actually))\b/i;
const CHANGE_GOALS_TO = /\b(?:change|replace|set|update)\s+my\s+goals?\s+(?:to|with)\s+([^.!?\n]{4,140})/i;

const listOf = (w: string | undefined): ListName | null => {
  if (!w) return null;
  const x = w.toLowerCase();
  return x.startsWith('goal') ? 'goals' : x.startsWith('skill') ? 'skills' : /deal/.test(x) ? 'dealbreakers' : null;
};

export interface Corrections { ops: TurnOps; rest: string; replacementGoals: string[] }

/** "remove relocate from my goals", "forget on-call", "clear my pay", "actually I'm looking for X instead", "that is wrong". */
export function parseCorrections(text: string): Corrections {
  const ops: TurnOps = { remove: [], clear: [], replaceGoals: false, wrong: WRONG.test(text) };
  let rest = text;
  for (const m of text.matchAll(REMOVE_RE)) {
    const verb = m[1].toLowerCase();
    const target = m[2].trim().replace(/[.!]+$/, '');
    if (!target || IGNORE_TARGET.test(target)) { rest = rest.replace(m[0], ' '); continue; }
    const clear = CLEAR_TARGETS.find(([re]) => re.test(target.toLowerCase()))?.[1];
    // drop/ignore/clear are everyday words: only an edit when aimed at a profile list or field
    if (!clear && !m[3] && /^(?:drop|ignore|clear)$/.test(verb)) continue;
    if (clear) ops.clear.push(clear);
    else ops.remove.push({ target, from: listOf(m[3]) });
    rest = rest.replace(m[0], ' ');
  }
  let replacementGoals: string[] = [];
  const direct = text.match(CHANGE_GOALS_TO);
  if (direct) {
    replacementGoals = [direct[1].trim().replace(/[.!]+$/, '')];
    rest = rest.replace(direct[0], ' ');
  } else if (REPLACE_TRIGGER.test(text) && !ops.remove.length) {
    replacementGoals = goalsFrom(parseNegations(rest).rest);
  }
  if (replacementGoals.length) ops.replaceGoals = true;
  return { ops, rest: rest.replace(WRONG, ' ').replace(/\s+/g, ' ').trim(), replacementGoals };
}

/** a bare list answer to "any dealbreakers?": "on-call, long commutes" -> no on-call, no long commute */
export function bareDealbreakers(text: string): string[] {
  const items = text.split(/\s*(?:,|\/|&|\bor\b|\band\b|;)\s*/i).map((p) => canonItem(p)).filter((x): x is string => !!x);
  return items.length && items.length <= 4 ? [...new Set(items.map((i) => `no ${i}`))] : [];
}
