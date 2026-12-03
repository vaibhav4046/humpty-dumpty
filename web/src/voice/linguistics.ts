/**
 * Pure text heuristics used by the TurnDetector: "does this transcript sound finished?".
 * No DOM, no I/O. These are rules of thumb, not a language model.
 */

export type TextKind = 'empty' | 'complete' | 'question' | 'neutral' | 'incomplete';

export interface TextAnalysis {
  kind: TextKind;
  words: number;
  /** 0..1: how strongly the text looks unfinished (only meaningful for kind 'incomplete'). */
  unfinished: number;
  /** 0..1: how likely the speaker is done, judged from the text alone. */
  completeness: number;
  /** Hesitation fillers heard (um, uh, ...). */
  fillers: number;
  /** Short yes/no style answer ("yes", "no thanks", "not really"). */
  yesNo: boolean;
  reason: string;
}

const word = (list: string): ReadonlySet<string> => new Set(list.split(/\s+/).filter(Boolean));

/** Conjunctions, prepositions, determiners: almost never the last word of a finished thought. */
const STRONG_CONT = word(
  `and but so because cause or nor then if unless although though while whereas when where which who whom whose
   that than as with without to of in on at for from by about into onto over under between through during after
   before until the a an my our your his her their its this these those some any every each also plus such both
   either neither i'm i've i'll i'd we're we've they're you're`,
);
/** Auxiliaries and pronouns: often continue, occasionally end a thought ("yes I do"). */
const WEAK_CONT = word(
  `is are was were am be been have has had will would could should can might may must do does did not i we you they
   it he she there what how why just really very actually basically currently`,
);
const FILLERS = word('um uh uhm umm er erm hmm hm mm mmm eh ah');
const TRAILING_FILLERS = word('like well so basically actually literally');
const PREPOSITIONS = word('to of in on at for from by about with into over under');

const UNFINISHED_PHRASE =
  /\b(i want to|i'd like to|i would like to|i need to|i'm going to|i am going to|i'm looking for|i am looking for|my name is|i work at|i work for|i work as|i worked at|i've been|i have been|i am a|i'm a|i am an|i'm an|the thing is|what i mean is|i think|i guess|i mean|let me think|let me see|how about|such as|for example|for instance|as well as|in terms of|kind of|sort of|you know|a lot of|one of the|some of the|a couple of|a bit of|i was thinking|i was wondering|i wanted to|we need to|we want to|it depends on|depending on|more than|less than|at least|at most|out of|because of|due to|according to)$/;

const COMPLETE_SHORT = word(
  `yes no yeah yep yup nope nah okay ok sure right exactly correct stop wait thanks thank hello hi hey bye fine great
   cool perfect please sorry pardon absolutely definitely continue next back done repeat`,
);

const YES_NO_ANSWER =
  /^(yes|yeah|yep|yup|yea|sure|no|nope|nah|correct|right|okay|ok|absolutely|definitely|certainly|of course|not really|i do|i don't|i did|i didn't|i am|i'm not|i have|i haven't|maybe|probably|i guess so|i think so|i don't think so|that's right|that's correct|not at all)\b(?:[\s,.!]+(?:sure|thanks|thank you|please|though|definitely|absolutely|i do|i have|i am))*[\s,.!]*$/i;

const WH = word('who what when where why how which whose whom');
const AUX_Q = word(
  'is are was were do does did can could will would shall should have has had may might am isn\'t aren\'t don\'t doesn\'t didn\'t can\'t won\'t',
);
const NUMBER_WORDS = word('zero one two three four five six seven eight nine oh double triple');

const TERMINAL = /[.!?…]["')\]]*$/;
const ELLIPSIS = /(\.{3}|…)["')\]]*$/;

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, ''))
    .filter(Boolean);
}

function countFillers(tokens: string[]): number {
  let n = tokens.filter((t) => FILLERS.has(t)).length;
  if (tokens.filter((t) => t === 'like').length >= 3) n += 1;
  return n;
}

function isNumeric(t: string): boolean {
  return /^\d+$/.test(t) || NUMBER_WORDS.has(t);
}

function trailingNumberRun(tokens: string[]): number {
  let n = 0;
  for (let i = tokens.length - 1; i >= 0 && isNumeric(tokens[i]); i--) n += 1;
  return n;
}

function unbalanced(text: string): boolean {
  const count = (c: string) => text.split(c).length - 1;
  return count('(') > count(')') || count('[') > count(']') || count('"') % 2 === 1;
}

/** Does the agent's last utterance ask a yes/no question? */
export function looksLikeYesNoQuestion(agentText: string): boolean {
  const sentences = agentText.trim().split(/(?<=[.!?])\s+/);
  const last = sentences[sentences.length - 1]?.trim() ?? '';
  if (!last.endsWith('?')) return false;
  const first = tokenize(last)[0] ?? '';
  if (WH.has(first)) return false;
  if (/\b(or)\b/i.test(last) && !/\b(yes or no)\b/i.test(last)) return false; // "A or B?" is a choice
  return AUX_Q.has(first);
}

export function isYesNoAnswer(text: string): boolean {
  const t = text.trim();
  return t.length > 0 && tokenize(t).length <= 6 && YES_NO_ANSWER.test(t);
}

function analysis(
  partial: Pick<TextAnalysis, 'kind' | 'reason'> & Partial<TextAnalysis>,
  words: number,
  fillers: number,
  yesNo: boolean,
): TextAnalysis {
  const unfinished = partial.unfinished ?? 0;
  const defaults: Record<TextKind, number> = { empty: 0, complete: 0.9, question: 0.85, neutral: 0.55, incomplete: 0 };
  const completeness =
    partial.completeness ?? (partial.kind === 'incomplete' ? Math.max(0.05, 1 - unfinished * 0.9) : defaults[partial.kind]);
  return { unfinished, completeness, words, fillers, yesNo, ...partial };
}

export function analyzeText(raw: string): TextAnalysis {
  const text = raw.trim();
  const tokens = tokenize(text);
  const words = tokens.length;
  if (words === 0) return analysis({ kind: 'empty', reason: 'no-text' }, 0, 0, false);

  const fillers = countFillers(tokens);
  const yesNo = isYesNoAnswer(text);
  const last = tokens[words - 1];
  const terminal = TERMINAL.test(text);
  const make = (p: Pick<TextAnalysis, 'kind' | 'reason'> & Partial<TextAnalysis>) => analysis(p, words, fillers, yesNo);
  const incomplete = (unfinished: number, reason: string) => make({ kind: 'incomplete', unfinished, reason });

  if (ELLIPSIS.test(text)) return incomplete(0.7, 'trailing-ellipsis');
  if (unbalanced(text)) return incomplete(0.8, 'unbalanced-brackets-or-quotes');
  if (/[,;:—-]["')\]]*$/.test(text)) return incomplete(/,["')\]]*$/.test(text) ? 0.6 : 0.75, 'trailing-separator');

  // Trailing filler is the strongest "still thinking" signal, even with punctuation.
  if (FILLERS.has(last)) return incomplete(1, 'trailing-filler');
  if (!terminal && TRAILING_FILLERS.has(last) && words > 1) return incomplete(0.9, 'trailing-discourse-filler');

  if (!terminal && UNFINISHED_PHRASE.test(tokens.join(' '))) return incomplete(0.95, 'unfinished-phrase');

  const firstWord = tokens[0];
  const questionForm = WH.has(firstWord) || (AUX_Q.has(firstWord) && words >= 3);
  if (terminal) {
    if (/\?["')\]]*$/.test(text)) return make({ kind: 'question', completeness: 0.9, reason: 'question-mark' });
    if (STRONG_CONT.has(last) && words > 1) return incomplete(0.5, 'punctuated-but-function-word');
    return make({ kind: 'complete', reason: 'terminal-punctuation' });
  }

  if (STRONG_CONT.has(last)) {
    if (questionForm && PREPOSITIONS.has(last)) return incomplete(0.4, 'question-ending-in-preposition');
    return incomplete(0.85, 'trailing-function-word');
  }
  if (yesNo) return make({ kind: 'complete', completeness: 0.8, reason: 'short-yes-no' });
  if (WEAK_CONT.has(last) && words > 1) return incomplete(0.5, 'trailing-auxiliary');

  const run = trailingNumberRun(tokens);
  if (run >= 2 && run < 7 && tokens.length > run) return incomplete(0.55, 'unfinished-number-sequence');

  if (words === 1) {
    return COMPLETE_SHORT.has(last)
      ? make({ kind: 'complete', completeness: 0.8, reason: 'short-complete-word' })
      : incomplete(0.4, 'single-word');
  }
  if (questionForm && words >= 3) return make({ kind: 'question', completeness: 0.7, reason: 'question-form' });
  return make({ kind: 'neutral', completeness: words >= 8 ? 0.65 : 0.55, reason: 'no-terminal-cue' });
}

/** Strip whisper non-speech tags so they do not count as a turn. */
export function cleanTranscript(text: string): string {
  return text
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|[♪♫]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
