import { completeJson, llmReady } from './llm.ts';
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

export function pickQuestion(job: Job | undefined, skills: string[], n: number): string {
  const pool: string[] = [];
  for (const s of [...(job?.skills ?? []), ...skills]) if (BY_SKILL[s]) pool.push(BY_SKILL[s]);
  const seed = hash32(`${job?.id ?? 'x'}${n}`);
  if (n % 3 === 2 || !pool.length) return BEHAVIOURAL[seed % BEHAVIOURAL.length];
  return pool[seed % pool.length];
}

export interface Feedback { score: number; strengths: string[]; improvements: string[]; tip: string; engine: 'llm' | 'heuristic' }

export function heuristicFeedback(question: string, answer: string): Feedback {
  const words = answer.trim().split(/\s+/).filter(Boolean);
  const strengths: string[] = [];
  const improvements: string[] = [];
  let score = 30;
  if (words.length >= 40) { score += 15; strengths.push('Good depth: you gave enough detail to be convincing'); }
  else improvements.push('Go deeper: aim for 60 to 120 words with concrete specifics');
  if (words.length > 260) { score -= 10; improvements.push('Tighten it: long answers lose the listener'); }
  if (/\b\d+(\.\d+)?\s?(%|x|ms|k|m|users|people|engineers|days|weeks|months|years|£|\$)/i.test(answer) || /[£$€]\d/.test(answer)) { score += 15; strengths.push('You quantified the result'); }
  else improvements.push('Add a number: scale, speed, money or people affected');
  if (/\b(i (led|built|owned|decided|designed|shipped|wrote|ran|fixed|proposed))\b/i.test(answer)) { score += 12; strengths.push('Clear personal ownership'); }
  else improvements.push('Say what YOU did, not just what the team did');
  if (/\b(result|outcome|as a result|which (meant|led|reduced|increased|saved)|learned|learnt)\b/i.test(answer)) { score += 12; strengths.push('You closed the loop with a result or lesson'); }
  else improvements.push('End with the outcome and what you learned');
  if (/\b(because|trade-?off|decided|instead of|versus|rather than)\b/i.test(answer)) { score += 10; strengths.push('You explained your reasoning'); }
  if (/\b(um+|uh+|like,|you know|kind of|sort of)\b/i.test(answer)) { score -= 5; improvements.push('Trim filler words'); }
  score = Math.max(5, Math.min(95, score));
  const tip = improvements[0] ?? 'Strong answer. Keep this structure: situation, action, result, lesson.';
  void question;
  return { score, strengths: strengths.slice(0, 3), improvements: improvements.slice(0, 3), tip, engine: 'heuristic' };
}

export async function evaluateAnswer(question: string, answer: string): Promise<Feedback> {
  const base = heuristicFeedback(question, answer);
  if (!llmReady()) return base;
  const raw = await completeJson<{ score?: number; strengths?: string[]; improvements?: string[]; tip?: string }>(
    [
      { role: 'system', content: 'You are a blunt, kind interview coach. Score the answer 0-100 and return JSON: {"score":number,"strengths":[max 3 short strings],"improvements":[max 3 short strings],"tip":"one sentence"}. Judge specificity, ownership, results, structure. Do not invent facts.' },
      { role: 'user', content: `Question: ${question}\nAnswer: ${answer.slice(0, 2000)}` },
    ],
    { timeoutMs: 25000, maxTokens: 350 },
  );
  if (!raw || typeof raw.score !== 'number') return base;
  const arr = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string').slice(0, 3) : []);
  return {
    score: Math.max(0, Math.min(100, Math.round(raw.score))),
    strengths: arr(raw.strengths).length ? arr(raw.strengths) : base.strengths,
    improvements: arr(raw.improvements).length ? arr(raw.improvements) : base.improvements,
    tip: typeof raw.tip === 'string' && raw.tip ? raw.tip.slice(0, 240) : base.tip,
    engine: 'llm',
  };
}
