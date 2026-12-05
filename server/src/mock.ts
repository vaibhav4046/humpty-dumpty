import { completeJson, llmReadyFor } from './llm.ts';
import type { LlmTarget } from './llm.ts';
import { extractSkills } from './skills.ts';
import { hash32 } from './text.ts';
import type { Job } from '../../shared/types.ts';

const BEHAVIOURAL = [
  'Tell me about a time you shipped something under real pressure. What was your role and what happened?',
  'Describe a disagreement with a teammate or stakeholder and how you resolved it.',
  'What is the hardest technical or professional problem you have solved recently, and how did you approach it?',
  'Tell me about a decision you made that turned out wrong. What did you learn?',
  'Describe a time you improved something that nobody asked you to improve.',
];

const BY_SKILL: Record<string, string> = {
  PostgreSQL: 'Walk me through how you would debug a slow Postgres query in production.',
  'Distributed Systems': 'How would you design a system that must keep working when one region goes down?',
  Kafka: 'How do you think about ordering and exactly-once semantics when consuming from Kafka?',
  React: 'How would you find and fix a performance problem in a large React application?',
  TypeScript: 'When would you reach for a generic type, and when does it make code worse?',
  Kubernetes: 'A deployment is stuck rolling out. How do you investigate?',
  'Machine Learning': 'How do you decide a model is ready to ship, and how do you monitor it afterwards?',
  'Product Management': 'How do you decide what not to build?',
  'User Research': 'You have a week and no budget. How do you learn whether users want this feature?',
  Sales: 'Walk me through how you qualify a deal and decide to walk away from one.',
  Leadership: 'How do you give hard feedback to someone you manage?',
  Security: 'How would you threat-model a new multi-tenant feature?',
  'System Design': 'Design a notification service for ten million users. Where does it get hard?',
  Go: 'How do you handle concurrency and cancellation safely in Go?',
  Python: 'How do you structure a Python service so it stays testable as it grows?',
  Finance: 'How do you build a forecast and decide which assumptions to stress-test first?',
  Marketing: 'How do you measure whether a channel is actually working?',
};

/** General per-skill templates for any skill without a hand-written question. */
const SKILL_TEMPLATES: Array<(s: string) => string> = [
  (s) => `What is the hardest problem you have solved with ${s}, and what would you do differently now?`,
  (s) => `How do you keep ${s} work reliable as it grows? Give a real example.`,
  (s) => `Walk me through a decision you made about how to use ${s}, and the trade-offs you weighed.`,
];
const DUTY_RE = /^\s*(?:[-*•·]\s*)(.{20,140}?)\.?\s*$/;

/** A duty line from the job's own description ("- Own our payments ledger"), so a question can be about this role's real work. */
export function dutyLines(description: string): string[] {
  return description.split(/\r?\n/).map((l) => l.match(DUTY_RE)?.[1]?.trim() ?? '').filter((l) => l && !/[<>{}]|https?:/i.test(l)).slice(0, 8);
}

/**
 * Practice question n for this job (or for the profile when there is no job). With a job, questions come only from the job's own
 * required skills and its description: never from a skill the job does not ask for. Without one, only from the person's skills.
 * Every third question is behavioural.
 */
export function pickQuestion(job: Job | undefined, skills: string[], n: number): string {
  const seed = hash32(`${job?.id ?? 'x'}${n}`);
  const subject = job ? [...new Set([...job.skills, ...extractSkills(job.description, { strict: true }).filter((s) => job.skills.includes(s) || skills.includes(s))])] : skills;
  const pool = subject.map((s, i) => BY_SKILL[s] ?? SKILL_TEMPLATES[(seed + i) % SKILL_TEMPLATES.length](s));
  for (const d of job ? dutyLines(job.description).slice(0, 3) : []) pool.push(`This role includes: "${d}". Tell me about a time you did something similar, or how you would approach it.`);
  if (n % 3 === 2 || !pool.length) return BEHAVIOURAL[seed % BEHAVIOURAL.length];
  return pool[seed % pool.length];
}

export interface FeedbackSignal {
  key: 'specifics' | 'numbers' | 'ownership' | 'structure' | 'relevance' | 'reasoning' | 'reflection';
  label: string;
  points: number;
  max: number;
  /** what was (or was not) found, in plain words */
  note: string;
}

export interface Feedback {
  score: number;
  strengths: string[];
  improvements: string[];
  tip: string;
  engine: 'llm' | 'heuristic';
  /** visible breakdown: for the rule-based engine the points add up to `score` */
  signals: FeedbackSignal[];
  /** plain statement of how this score was produced */
  label: string;
}

const LABEL_RULES = 'Rule-based check (no AI model connected): it scores content signals such as specifics, numbers, ownership and outcome, not how good your idea is. Use it as a checklist.';
const LABEL_RULES_FAILED = 'Rule-based check (the AI model did not answer): it scores content signals such as specifics, numbers, ownership and outcome, not how good your idea is. Use it as a checklist.';
const LABEL_LLM = 'Score from an AI model. The signal breakdown below is a separate rule-based check on the same answer.';

const MIN_WORDS = 5;
const REPEAT_RATIO = 0.3;
const STOP = new Set(['walk', 'through', 'would', 'tell', 'about', 'time', 'describe', 'what', 'your', 'that', 'with', 'from', 'have', 'does', 'this', 'which', 'when', 'where', 'they', 'them', 'were', 'there', 'their', 'then', 'than', 'into', 'over', 'been', 'must', 'should', 'could', 'happened', 'something', 'under', 'real', 'role']);

const FIRST_PERSON = /\bI(?:'ve|'d|'m)?\s+(?!do not|don'?t|am not|think|guess|suppose|would|might|feel|dunno|have no|have not|had no|can'?t)([a-z]{2,})/gi;
const TECH_VERBS = /\b(?:profil\w+|add(?:ed|ing)|wrote|writ(?:e|ing)|rewr(?:ote|ite|iting)|set up|rolled out|roll(?:ing)? out|measur\w+|migrat\w+|refactor\w+|built|build(?:ing)?|fix(?:ed|ing)?|debug\w*|instrument\w+|automat\w+|design(?:ed|ing)?|implement\w+|negotiat\w+|launch\w+|hired|reduc\w+|cut|ran|running|shipp?\w*|deploy\w+|test(?:ed|ing)|analy[sz]\w+|diagnos\w+|investigat\w+|optimi[sz]\w+|cach\w+|index\w*|query|queries|alert\w*|runbook|release\w*|rollback|incident|migration|pipeline|dashboard)\b/gi;
const NUMBER_WITH_UNIT = /\b\d+(?:[.,]\d+)?\s?(?:%|x\b|ms\b|s\b|sec(?:onds?)?\b|min(?:ute)?s?\b|hours?\b|days?\b|weeks?\b|months?\b|years?\b|k\b|m\b|bn\b|gb\b|mb\b|rps\b|users?\b|people\b|engineers?\b|customers?\b|requests?\b|deals?\b|clients?\b)|[£$€]\s?\d/gi;
const CONTEXT = /\b(?:last (?:year|quarter|month)|when|during|while|at [A-Z]\w+|in (?:19|20)\d{2}|our |we were|the team had)\b/;
const ACTION = /\b(?:first|then|after that|next|so i|so we|finally|started by|began by|step)\b/i;
const OUTCOME = /\b(?:result|outcome|as a result|which (?:meant|led|reduced|increased|saved)|fell|dropped|rose|grew|improved|reduced|increased|saved|cut)\b/i;
const CAUSE = /\b(?:because|since|so that|trade-?off|given that)\b/i;
const CHOICE = /\b(?:decided|instead of|rather than|versus|chose|opted|alternative|weighed)\b/i;
const REFLECT = /\b(?:learned|learnt|lesson|next time|would do differently|in hindsight|looking back|realised|realized|takeaway)\b/i;
const FILLER = /\b(?:um+|uh+|like,|you know|kind of|sort of)\b/i;
const BEHAVIOURAL_Q = /^\s*(?:tell me about|describe|what is the hardest|give me an example|think of a time)/i;

const stem = (w: string): string => w.slice(0, 5);

function keywords(question: string): string[] {
  return [...new Set(question.toLowerCase().replace(/[^a-z0-9+#. ]/g, ' ').split(/\s+/).filter((w) => w.length >= 4 && !STOP.has(w)).map(stem))];
}

function signal(key: FeedbackSignal['key'], label: string, points: number, max: number, note: string): FeedbackSignal {
  return { key, label, points: Math.max(0, Math.min(max, Math.round(points))), max, note };
}

function buildSignals(question: string, answer: string, words: string[]): FeedbackSignal[] {
  const skillHits = extractSkills(answer).length;
  const verbs = new Set([...answer.matchAll(TECH_VERBS)].map((m) => m[0].toLowerCase())).size;
  const proper = new Set([...answer.matchAll(/(?<![.!?]\s)(?<!^)\b([A-Z][A-Za-z0-9+#.]{2,}|[A-Z]{2,}\d*)\b/g)].map((m) => m[1])).size;
  const specifics = (skillHits >= 2 ? 10 : skillHits === 1 ? 6 : 0) + (verbs >= 3 ? 8 : verbs >= 1 ? 4 : 0) + (proper >= 1 ? 2 : 0);

  const withUnit = [...answer.matchAll(NUMBER_WITH_UNIT)].length;
  const anyDigits = /\d/.test(answer);
  const numbers = withUnit >= 2 ? 15 : withUnit === 1 ? 11 : anyDigits ? 5 : 0;

  const own = [...answer.matchAll(FIRST_PERSON)].length;
  const ownership = own >= 3 ? 15 : own === 2 ? 11 : own === 1 ? 7 : 0;

  const hasContext = CONTEXT.test(answer);
  const hasAction = ACTION.test(answer) || verbs >= 2;
  const hasOutcome = OUTCOME.test(answer);
  const structure = (hasContext ? 5 : 0) + (hasAction ? 5 : 0) + (hasOutcome ? 5 : 0);

  let relevance: number;
  let relevanceNote: string;
  if (BEHAVIOURAL_Q.test(question)) {
    relevance = own >= 1 && words.length >= 25 ? 15 : words.length >= 25 ? 7 : 3;
    relevanceNote = own >= 1 && words.length >= 25 ? 'Reads as a real story you were part of' : 'Not clearly a story about something you did';
  } else {
    const kw = keywords(question);
    const lower = answer.toLowerCase();
    const hit = kw.filter((k) => lower.includes(k)).length;
    const ratio = kw.length ? hit / kw.length : 0;
    relevance = 15 * Math.min(1, ratio / 0.5);
    relevanceNote = kw.length ? `Mentions ${hit} of ${kw.length} key words from the question` : 'Could not tell what the question asks';
  }

  const reasoning = (CAUSE.test(answer) ? 5 : 0) + (CHOICE.test(answer) ? 5 : 0);
  const reflection = REFLECT.test(answer) ? 10 : 0;

  return [
    signal('specifics', 'Specifics', specifics, 20, skillHits || verbs ? `Named ${skillHits} tool${skillHits === 1 ? '' : 's'} and ${verbs} concrete action${verbs === 1 ? '' : 's'}` : 'No tools or concrete actions named'),
    signal('numbers', 'Numbers', numbers, 15, withUnit ? `${withUnit} quantified result${withUnit === 1 ? '' : 's'}` : anyDigits ? 'A number appears but not tied to a result' : 'No numbers'),
    signal('ownership', 'Ownership', ownership, 15, own ? `${own} "I did" statement${own === 1 ? '' : 's'}` : 'No "I did" statements, only the team'),
    signal('structure', 'Structure', structure, 15, `Context ${hasContext ? 'yes' : 'no'}, actions ${hasAction ? 'yes' : 'no'}, outcome ${hasOutcome ? 'yes' : 'no'}`),
    signal('relevance', 'Relevance', relevance, 15, relevanceNote),
    signal('reasoning', 'Reasoning', reasoning, 10, CAUSE.test(answer) || CHOICE.test(answer) ? 'Explained why or weighed an alternative' : 'No reasons or alternatives given'),
    signal('reflection', 'Reflection', reflection, 10, reflection ? 'Said what you learned' : 'No lesson stated'),
  ];
}

const STRENGTH: Record<FeedbackSignal['key'], string> = {
  specifics: 'Specific: you named real tools and actions',
  numbers: 'You quantified the result',
  ownership: 'Clear personal ownership',
  structure: 'Clear shape: context, actions, outcome',
  relevance: 'It answers the question asked',
  reasoning: 'You explained your reasoning',
  reflection: 'You closed with what you learned',
};
const IMPROVE: Record<FeedbackSignal['key'], string> = {
  specifics: 'Name the tools, systems or steps you actually used',
  numbers: 'Add a number: scale, speed, money or people affected',
  ownership: 'Say what YOU did, not just what the team did',
  structure: 'Give the shape: the situation, what you did, then the outcome',
  relevance: 'Answer the question that was asked, using its own key words',
  reasoning: 'Say why you chose that approach over the alternatives',
  reflection: 'End with what you learned or would change',
};

function nonAnswer(label: string, reason: string, tip: string, signals: FeedbackSignal[]): Feedback {
  return {
    score: 0, strengths: [], improvements: [reason], tip, engine: 'heuristic', label,
    signals: signals.map((s) => ({ ...s, points: 0, note: 'Nothing to score' })),
  };
}

export function heuristicFeedback(question: string, answer: string, modelFailed = false): Feedback {
  const label = modelFailed ? LABEL_RULES_FAILED : LABEL_RULES;
  const words = answer.trim().split(/\s+/).filter(Boolean);
  const signals = buildSignals(question, answer, words);
  if (words.length < MIN_WORDS) {
    const reason = words.length <= 1 ? 'One word is not an answer: there is nothing to score.' : 'Too short to score: there is nothing to score yet.';
    return nonAnswer(label, reason, 'Give a short example: the situation, what you did, and what happened.', signals);
  }
  const distinct = new Set(words.map((w) => w.toLowerCase().replace(/\W/g, ''))).size;
  if (words.length >= 20 && distinct / words.length < REPEAT_RATIO) {
    return nonAnswer(label, 'The answer repeats the same words, so there is nothing to score.', 'Replace the repeated words with one real example, with a number in it.', signals);
  }
  if (/^\W*(?:i (?:do not|don'?t) know|no idea|idk|pass|skip|not sure)\W*$/i.test(answer.trim())) {
    return nonAnswer(label, 'That is not an answer: there is nothing to score.', 'Even a rough guess with your reasoning beats silence.', signals);
  }
  const score = signals.reduce((t, s) => t + s.points, 0);
  const strengths = signals.filter((s) => s.points >= s.max * 0.7).map((s) => STRENGTH[s.key]);
  const improvements = signals.filter((s) => s.points <= s.max * 0.3).sort((a, b) => a.points / a.max - b.points / b.max).map((s) => IMPROVE[s.key]);
  if (words.length > 260) improvements.push('Tighten it: long answers lose the listener');
  if (FILLER.test(answer)) improvements.push('Trim filler words');
  const tip = improvements[0] ?? 'Strong answer. Keep this structure: situation, action, result, lesson.';
  return { score, strengths: strengths.slice(0, 3), improvements: improvements.slice(0, 3), tip, engine: 'heuristic', signals, label };
}

export async function evaluateAnswer(question: string, answer: string, target?: LlmTarget): Promise<Feedback> {
  if (!llmReadyFor(target)) return heuristicFeedback(question, answer);
  const base = heuristicFeedback(question, answer, true);
  // a one-word or repeated answer has nothing to score, whatever a model might say
  if (base.score === 0) return { ...base, label: LABEL_RULES.replace('no AI model connected', 'nothing to score') };
  const raw = await completeJson<{ score?: number; strengths?: string[]; improvements?: string[]; tip?: string }>(
    [
      { role: 'system', content: 'You are a blunt, kind interview coach. Score the answer 0-100 and return JSON: {"score":number,"strengths":[max 3 short strings],"improvements":[max 3 short strings],"tip":"one sentence"}. Judge specificity, ownership, results, structure. Do not invent facts.' },
      { role: 'user', content: `Question: ${question}\nAnswer: ${answer.slice(0, 2000)}` },
    ],
    { timeoutMs: 25000, maxTokens: 350, target },
  );
  if (!raw || typeof raw.score !== 'number') return base;
  const arr = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string').slice(0, 3) : []);
  return {
    score: Math.max(0, Math.min(100, Math.round(raw.score))),
    strengths: arr(raw.strengths).length ? arr(raw.strengths) : base.strengths,
    improvements: arr(raw.improvements).length ? arr(raw.improvements) : base.improvements,
    tip: typeof raw.tip === 'string' && raw.tip ? raw.tip.slice(0, 240) : base.tip,
    engine: 'llm',
    signals: base.signals,
    label: LABEL_LLM,
  };
}
