// Hiring-side helpers: brief questions (answer or skip), a pay reality check, a one-line take per candidate,
// and an information-only visa note. Pure functions; routes/hiring.ts wires them to the database.
import { z } from 'zod';
import type { CandidateMatch, CandidateProfile, Criterion, HiringBrief, Job } from '../../shared/types.ts';
import { BRIEF_ORDER, briefFilled, briefingSlots } from './brain/brief.ts';
import type { BriefField } from './brain/brief.ts';
import { extractSkills } from './skills.ts';
import { salaryBenchmark } from './services.ts';
import { hash32 } from './text.ts';

export interface BriefQuestion { key: BriefField; prompt: string; kind: 'text' | 'level' | 'where' | 'comp'; hint: string }

const QUESTIONS: Record<BriefField, Omit<BriefQuestion, 'key'>> = {
  role: { kind: 'text', prompt: 'What will this person actually do? One or two sentences.', hint: 'e.g. Own our payments ledger end to end.' },
  skills: { kind: 'text', prompt: 'What are the must-haves? Separate with commas.', hint: 'Go, PostgreSQL, has run production systems' },
  level: { kind: 'level', prompt: 'What level are you hiring at?', hint: '' },
  where: { kind: 'where', prompt: 'Where is the role based?', hint: 'A city, or choose remote.' },
  comp: { kind: 'comp', prompt: 'What is the pay range (per year)?', hint: 'Honest ranges get better replies.' },
  team: { kind: 'text', prompt: 'Which team will they join, and who will they report to?', hint: 'e.g. Payments platform, 6 engineers; reports to the CTO' },
  whyOpen: { kind: 'text', prompt: 'Why is this role open now?', hint: 'e.g. New product line, or a backfill' },
  process: { kind: 'text', prompt: 'What are the interview steps, in order? Separate with commas.', hint: 'e.g. 30 min call, take-home, team interview' },
  extras: { kind: 'text', prompt: 'Any nice-to-haves or dealbreakers? Start with "dealbreaker:" for a hard no.', hint: 'e.g. fintech experience, open source' },
  signals: { kind: 'text', prompt: 'Any signals you like, or red flags to avoid?', hint: 'e.g. has built a team from scratch' },
  pitch: { kind: 'text', prompt: 'What would you say to make a candidate curious? (40+ characters)', hint: 'Candidates see this, never the brief.' },
};

export function openQuestions(brief: HiringBrief, skipped: BriefField[]): BriefQuestion[] {
  return BRIEF_ORDER.filter((f) => !briefFilled(brief, f, skipped)).map((key) => ({ key, ...QUESTIONS[key] }));
}

const list = (s: string): string[] => s.split(/[,;\n]/).map((x) => x.trim()).filter((x) => x.length >= 2).slice(0, 12);

export const ANSWER_SCHEMA: Record<BriefField, z.ZodType<Record<string, unknown>>> = {
  role: z.object({ text: z.string().trim().min(16).max(1500) }),
  skills: z.object({ text: z.string().trim().min(2).max(800) }),
  level: z.object({ seniority: z.enum(['junior', 'mid', 'senior', 'staff', 'lead']) }),
  where: z.object({ location: z.string().trim().max(80).default(''), remote: z.enum(['remote', 'hybrid', 'onsite', 'any']).default('any') }),
  comp: z.object({ min: z.number().min(0), max: z.number().min(0).nullable().default(null), currency: z.string().length(3).default('GBP') })
    .refine((v) => v.max == null || v.max >= v.min, 'max must be at least min'),
  signals: z.object({ text: z.string().trim().min(3).max(600) }),
  team: z.object({ text: z.string().trim().min(2).max(300) }),
  whyOpen: z.object({ text: z.string().trim().min(3).max(300) }),
  process: z.object({ text: z.string().trim().min(3).max(600) }),
  extras: z.object({ text: z.string().trim().min(2).max(600) }),
  pitch: z.object({ text: z.string().trim().min(41).max(800) }),
};

/** Fold one validated answer into the brief. Pure: returns a new brief. */
export function applyAnswer(brief: HiringBrief, key: BriefField, v: Record<string, unknown>): HiringBrief {
  switch (key) {
    case 'role': return { ...brief, roleSummary: String(v.text) };
    case 'skills': {
      const have = new Set(brief.criteria.map((c) => c.label.toLowerCase()));
      const added: Criterion[] = list(String(v.text)).filter((l) => !have.has(l.toLowerCase())).map((label) => ({ id: `c_${hash32(label.toLowerCase())}`, label, weight: 4, must: true }));
      const skills = [...new Set([...brief.skills, ...extractSkills(String(v.text))])];
      return { ...brief, criteria: [...brief.criteria, ...added].slice(0, 12), skills };
    }
    case 'level': return { ...brief, seniority: v.seniority as HiringBrief['seniority'], levelKnown: true };
    case 'where': return { ...brief, location: String(v.location ?? ''), remote: v.remote as HiringBrief['remote'] };
    case 'comp': return { ...brief, salaryMin: v.min as number, salaryMax: (v.max as number | null) ?? null, currency: String(v.currency) };
    case 'signals': return { ...brief, signals: [...new Set([...brief.signals, ...list(String(v.text))])].slice(0, 8) };
    case 'pitch': return { ...brief, pitch: String(v.text), pitchDrafted: false };
    case 'team': {
      const slots = briefingSlots(String(v.text), 'team');
      return { ...brief, team: slots.team ?? brief.team, reportsTo: slots.reportsTo ?? brief.reportsTo };
    }
    case 'whyOpen': return { ...brief, whyOpen: String(v.text).slice(0, 200) };
    case 'process': return { ...brief, interviewSteps: list(String(v.text)).slice(0, 8) };
    case 'extras': {
      const t = String(v.text);
      const brk = t.match(/\bdeal-?breakers?\s*:\s*([\s\S]+)$/i);
      const nice = brk ? t.slice(0, brk.index) : t;
      return { ...brief, niceToHaves: list(nice).length ? list(nice) : brief.niceToHaves ?? ['none'], ...(brk ? { dealbreakers: list(brk[1]) } : {}) };
    }
  }
}

export interface PayCheck { verdict: 'unknown' | 'below' | 'in' | 'above'; n: number; p25: number; p75: number; currency: string; message: string }

/** Is the offered range realistic for similar roles in the corpus? Directional only. */
export function payCheck(brief: HiringBrief, jobs: Job[]): PayCheck {
  const unknown = (message: string): PayCheck => ({ verdict: 'unknown', n: 0, p25: 0, p75: 0, currency: brief.currency, message });
  if (brief.salaryMin == null && brief.salaryMax == null) return unknown('Add a pay range to see how it compares.');
  const bench = salaryBenchmark(jobs, {
    currentTitle: brief.roleTitle, seniority: brief.seniority, location: brief.location, currency: brief.currency,
    skills: brief.skills.length ? brief.skills : brief.criteria.map((c) => c.label),
  });
  if (!bench || bench.n < 3) return unknown('Not enough comparable postings in this currency to judge the range.');
  const lo = brief.salaryMin ?? brief.salaryMax ?? 0;
  const hi = brief.salaryMax ?? brief.salaryMin ?? 0;
  const base = { n: bench.n, p25: bench.p25, p75: bench.p75, currency: bench.currency };
  if (hi < bench.p25) return { ...base, verdict: 'below', message: 'Your top end is below the typical range for similar roles. Expect fewer, weaker replies.' };
  if (lo > bench.p75) return { ...base, verdict: 'above', message: 'Your range starts above the typical range for similar roles. Fine if the bar is high; otherwise you may be overpaying.' };
  return { ...base, verdict: 'in', message: 'Your range overlaps the typical range for similar roles.' };
}

const trimDot = (s: string): string => s.trim().replace(/[.\s]+$/, '');

/** One plain sentence: strongest evidence, then the weakest spot to check. From the real criterion scores. */
export function candidateTake(c: Pick<CandidateMatch, 'criteria' | 'fit'>): string {
  const scored = [...c.criteria].sort((a, b) => b.score - a.score);
  const best = scored[0];
  const worst = scored.length > 1 ? scored[scored.length - 1] : undefined;
  const parts: string[] = [];
  if (best && best.score >= 0.6) parts.push(`Strong on ${best.label.toLowerCase()}: ${trimDot(best.evidence)}`);
  if (worst && worst.score < 0.5 && worst.criterionId !== best?.criterionId) parts.push(`Check ${worst.label.toLowerCase()}: ${trimDot(worst.evidence)}`);
  return parts.length ? `${parts.join('. ')}.` : `${c.fit} fit on the overall profile.`;
}

/** Information only. Never feeds the score or the ranking (see the fairness report). */
export function visaNote(profile: Pick<CandidateProfile, 'needsSponsorship'>, brief: Pick<HiringBrief, 'visa'>): string | null {
  if (!profile.needsSponsorship) return null;
  return brief.visa ? 'Needs visa sponsorship; this role offers it.' : 'Needs visa sponsorship; this role does not offer it.';
}

/** Validate an optional scheduling link: https only, no credentials, a real host name. '' clears it. */
export function checkSchedulingUrl(raw: string): string {
  const v = raw.trim();
  if (!v) return '';
  let u: URL;
  try { u = new URL(v); } catch { throw new Error('schedulingUrl must be a valid URL'); }
  if (u.protocol !== 'https:') throw new Error('schedulingUrl must start with https://');
  if (u.username || u.password) throw new Error('schedulingUrl must not contain a username or password');
  if (!u.hostname.includes('.') || /^[\d.]+$/.test(u.hostname) || u.hostname.includes(':') || u.hostname.endsWith('.local')) throw new Error('schedulingUrl must use a public host name');
  if (v.length > 300) throw new Error('schedulingUrl is too long');
  return u.toString();
}
