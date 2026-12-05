// Pure helpers for the editable profile: undo of a "heard" change, pay shown exactly as stated, what is still missing.
import type { CandidateProfile, HeardChange } from '../../../../shared/types';
import type { ProfilePatch } from '../../api.candidate';

type Mode = 'remote' | 'hybrid' | 'onsite';
const MODES: Mode[] = ['remote', 'hybrid', 'onsite'];

const asString = (v: HeardChange['before']): string | null => (typeof v === 'string' ? v : v == null ? null : String(v));
const asList = (v: HeardChange['before']): string[] => (Array.isArray(v) ? v : []);

/** "GBP 70,000 to 85,000" | "GBP 75,000+" | "up to GBP 90,000" | "prefer not to say" -> the patch that restores it. */
export function parseSalaryText(text: string): ProfilePatch {
  const clear: ProfilePatch = { salaryMin: null, salaryMax: null };
  if (/^prefer not to say$/i.test(text.trim())) return { ...clear, salaryDeclined: true };
  const cur = /\b([A-Z]{3})\b/.exec(text)?.[1];
  const nums = (text.match(/\d[\d,]*/g) ?? []).map((n) => Number(n.replace(/,/g, '')));
  const withCur = (p: ProfilePatch): ProfilePatch => (cur ? { ...p, currency: cur } : p);
  if (/^up to/i.test(text.trim()) && nums.length === 1) return withCur({ salaryMin: null, salaryMax: nums[0] });
  if (nums.length >= 2) return withCur({ salaryMin: nums[0], salaryMax: nums[1] });
  if (nums.length === 1) return withCur({ salaryMin: nums[0], salaryMax: null });
  return clear;
}

/** The patch that puts a heard change back to its "before" value, or null when that cannot be done safely. */
export function undoPatch(c: HeardChange): ProfilePatch | null {
  switch (c.field) {
    case 'currentTitle': return { currentTitle: asString(c.before) };
    case 'currentCompany': return { currentCompany: asString(c.before) };
    case 'location': return { location: asString(c.before) };
    case 'yearsExperience': return { yearsExperience: typeof c.before === 'number' ? c.before : null };
    case 'skills': return { skills: { set: asList(c.before) } };
    case 'goals': return { goals: { set: asList(c.before) } };
    case 'dealbreakers': return { dealbreakers: { set: asList(c.before) } };
    case 'needsSponsorship': return { needsSponsorship: typeof c.before === 'boolean' ? c.before : null };
    case 'openness': return { openness: c.before === 'active' || c.before === 'passive' || c.before === 'not_looking' ? c.before : null };
    case 'salary': return typeof c.before === 'string' ? parseSalaryText(c.before) : { salaryMin: null, salaryMax: null, salaryDeclined: false };
    case 'remotePref': {
      const m = asString(c.before);
      if (m == null) return { remoteModes: null, remotePref: 'any' };
      return (['remote', 'hybrid', 'onsite', 'any'] as string[]).includes(m) ? { remotePref: m as CandidateProfile['remotePref'] } : null;
    }
    case 'remoteModes': {
      const modes = (asString(c.before) ?? '').split(' or ').map((s) => s.trim()).filter((s): s is Mode => (MODES as string[]).includes(s));
      return modes.length ? { remoteModes: modes } : { remoteModes: null, remotePref: 'any' };
    }
    default: return null; // leadership and anything unknown: no safe undo
  }
}

/** Pay exactly as the person stated it. A minimum never gets an invented maximum. */
export function payLine(p: Pick<CandidateProfile, 'salaryMin' | 'salaryMax' | 'currency' | 'salaryDeclined'>): string | null {
  const f = (n: number): string => n.toLocaleString('en-GB');
  if (p.salaryMin != null && p.salaryMax != null) return `${p.currency} ${f(p.salaryMin)} to ${f(p.salaryMax)}`;
  if (p.salaryMin != null) return `${p.currency} ${f(p.salaryMin)} or more (you gave a minimum only)`;
  if (p.salaryMax != null) return `up to ${p.currency} ${f(p.salaryMax)}`;
  return p.salaryDeclined ? 'Private: you chose not to say' : null;
}

/** "75k", "£75,000", "75000" -> 75000; anything else -> null. */
export function parseMoney(raw: string): number | null {
  const m = /^\s*[£$€]?\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?\s*$/i.exec(raw);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, '')) * (m[2] ? 1000 : 1);
  return Number.isFinite(n) ? Math.round(n) : null;
}

const MISSING_LABEL: Record<string, string> = {
  role: 'your job title', years: 'years of experience', skills: 'your skills', goals: 'what would make a move worth it',
  where: 'where you work and whether remote is fine', salary: 'pay (a number, or say you would rather not share)',
  dealbreakers: 'your dealbreakers', openness: 'how actively you are looking',
};
export const missingLabel = (key: string): string => MISSING_LABEL[key] ?? key;

export function completenessNote(missing: string[]): string {
  if (!missing.length) return 'Humpty has everything it asks about.';
  return `Still missing: ${missing.map(missingLabel).join(', ')}.`;
}

/** Work modes as a short phrase: "remote or hybrid". */
export function modesText(p: Pick<CandidateProfile, 'remotePref' | 'remoteModes'>): string {
  if (p.remoteModes?.length) return p.remoteModes.join(' or ');
  return p.remotePref === 'any' ? 'any' : p.remotePref;
}

/** Placing opt-in wording in one place so the Chat tab, Intros and Home agree. */
export const DISCOVERABLE_ON = 'Employers can find you. You approve every intro before anything is shared.';
export const DISCOVERABLE_OFF = 'No employer can find you yet. Humpty only matches you to jobs.';
export const OPT_IN_LABEL = 'Let employers find me (you approve every intro)';

/** Lines typed in the role editor (one achievement per line) -> the role list to send; blank lines dropped, bullet marks removed. */
export function withBullets<T extends { bullets?: string[] }>(roles: T[], index: number, text: string): T[] {
  const lines = [...new Set(text.split('\n').map((l) => l.replace(/^\s*[-*•·]\s*/, '').trim()).filter((l) => l.length >= 3))].slice(0, 8);
  return roles.map((r, i) => {
    if (i !== index) return r;
    const rest = { ...r };
    delete rest.bullets;
    return (lines.length ? { ...rest, bullets: lines } : rest) as T;
  });
}
