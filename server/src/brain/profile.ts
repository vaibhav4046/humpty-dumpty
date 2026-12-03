import type { CandidateProfile, Seniority } from '../../../shared/types.ts';
import {
  companyFromText, extractLocation, extractRemotePref, extractSalary, extractSkills, extractYears, inferSeniority,
  normalizeSkills, titleFromText,
} from '../skills.ts';
import { sentenceCase } from '../text.ts';

export type ProfileField = 'role' | 'years' | 'skills' | 'goals' | 'where' | 'salary' | 'dealbreakers' | 'openness';
export const FIELD_ORDER: ProfileField[] = ['role', 'years', 'skills', 'goals', 'where', 'salary', 'dealbreakers', 'openness'];

export function emptyProfile(): CandidateProfile {
  return {
    headline: '', summary: '', currentTitle: '', currentCompany: '', yearsExperience: 0, seniority: 'mid', skills: [],
    industries: [], location: '', remotePref: 'any', salaryMin: null, salaryMax: null, currency: 'GBP', goals: [],
    dealbreakers: [], openness: 'passive', completeness: 0,
  };
}

export function isFilled(p: CandidateProfile, f: ProfileField, skipped: ProfileField[] = []): boolean {
  if (skipped.includes(f)) return true;
  switch (f) {
    case 'role': return !!p.currentTitle;
    case 'years': return p.yearsExperience > 0;
    case 'skills': return p.skills.length >= 3;
    case 'goals': return p.goals.length > 0;
    case 'where': return !!p.location;
    case 'salary': return p.salaryMin != null;
    case 'dealbreakers': return p.dealbreakers.length > 0;
    case 'openness': return p.opennessKnown === true;
  }
}

export function completeness(p: CandidateProfile, skipped: ProfileField[] = []): number {
  const done = FIELD_ORDER.filter((f) => isFilled(p, f, skipped)).length;
  return Math.round((done / FIELD_ORDER.length) * 100) / 100;
}

export function nextField(p: CandidateProfile, skipped: ProfileField[] = []): ProfileField | null {
  return FIELD_ORDER.find((f) => !isFilled(p, f, skipped)) ?? null;
}

const GOAL_RE = /\b(?:i(?:'d| would)? (?:want|like|love|hope|care about|am looking for|'m looking for|need)|looking for|want to|next step|what matters|important to me|i value)\b([^.!?\n]{6,140})/gi;
const DEAL_RE = /\b(?:no|not|never|without|avoid|hate|can'?t do|don'?t want|won'?t do)\s+([a-z][a-z \-/]{3,40}?)(?=[.,;!?]|\s+(?:and|but|or)\b|$)/gi;

export function extractGoals(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(GOAL_RE)) {
    const g = m[1].trim().replace(/^to\s+/i, '').replace(/\s+/g, ' ');
    if (g.length > 5) out.push(g.replace(/[.,;]+$/, ''));
  }
  return out.slice(0, 3);
}

export function extractDealbreakers(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(DEAL_RE)) {
    const d = m[1].trim();
    if (/^(sure|really|much|problem|worries|looking|actively|sure|a |the )/i.test(d)) continue;
    if (/\b(remote|relocat|office|on-?call|travel|commute|crunch|overtime|weekend|agency|enterprise|bureaucracy|micromanag|equity|salary)/i.test(d)) out.push(`no ${d}`);
  }
  return [...new Set(out)].slice(0, 3);
}

export function extractOpenness(text: string): CandidateProfile['openness'] | null {
  if (/\b(actively (?:looking|searching|interviewing)|urgently|need a (?:new )?job|laid off|between jobs|unemployed|job hunting)\b/i.test(text)) return 'active';
  if (/\b(not looking|not interested|happy where|happily employed|just curious|no plans)\b/i.test(text)) return 'not_looking';
  if (/\b(open to|passively|passive|casually|curious|right (?:offer|role)|if the right)\b/i.test(text)) return 'passive';
  return null;
}

export type ProfilePatch = Partial<Omit<CandidateProfile, 'completeness'>>;

/** Pure heuristic extraction: turn one user message into a profile patch. `focus` boosts parsing of short, field-specific answers. */
export function extractProfilePatch(text: string, focus: ProfileField | null, current: CandidateProfile): ProfilePatch {
  const patch: ProfilePatch = {};
  const skills = extractSkills(text);
  if (skills.length) patch.skills = skills;

  const years = extractYears(text);
  if (years != null) patch.yearsExperience = years;
  else if (focus === 'years') {
    const bare = text.match(/^\s*(?:about|around|roughly|nearly)?\s*(\d{1,2})\b/);
    if (bare) patch.yearsExperience = Number(bare[1]);
  }

  let title = titleFromText(text);
  if (!title && focus === 'role') {
    const t = text.replace(/^(i(?:'m| am)?|im|my (?:job|role|title) is|i work as|currently)\s+/i, '').split(/[.,;\n]| at | for | in /i)[0].trim();
    if (t.length >= 4 && t.length <= 50 && /[a-z]/i.test(t) && t.split(' ').length <= 6) title = sentenceCase(t).replace(/\b\w/g, (c) => c.toUpperCase());
  }
  if (title) patch.currentTitle = title;
  const company = companyFromText(text);
  if (company) patch.currentCompany = company;

  const loc = extractLocation(text);
  if (loc) patch.location = loc;
  const remote = extractRemotePref(text);
  if (remote) patch.remotePref = remote;
  if (focus === 'where' && !loc && !remote) {
    const bare = text.trim().replace(/^i(?:'m| am)? (?:based )?(?:in|from)\s+/i, '');
    if (/^[A-Z][A-Za-z .'-]{2,30}$/.test(bare)) patch.location = bare;
  }

  const sal = extractSalary(text);
  if (sal) {
    patch.salaryMin = sal.min;
    patch.salaryMax = sal.max ?? (sal.min != null ? Math.round(sal.min * 1.2) : null);
    patch.currency = sal.currency;
  }

  const goals = extractGoals(text);
  if (goals.length) patch.goals = goals;
  else if (focus === 'goals' && text.trim().length > 12 && !patch.skills?.length) patch.goals = [text.trim().replace(/[.!]+$/, '').slice(0, 160)];

  const deals = extractDealbreakers(text);
  if (deals.length) patch.dealbreakers = deals;
  else if (focus === 'dealbreakers' && /\b(nothing|none|no dealbreakers|not really|nope|all good)\b/i.test(text)) patch.dealbreakers = ['none stated'];

  const open = extractOpenness(text);
  if (open) { patch.openness = open; patch.opennessKnown = true; }

  const seniorityTitle = patch.currentTitle ?? current.currentTitle;
  const yrs = patch.yearsExperience ?? current.yearsExperience;
  if (patch.currentTitle || patch.yearsExperience) patch.seniority = inferSeniority(seniorityTitle, yrs || null);
  return patch;
}

const dropPlaceholder = (l: string[]): string[] => (l.length > 1 ? l.filter((d) => d !== 'none stated') : l);
const union = (a: string[], b: string[] | undefined): string[] => normalizeSkills([...a, ...(b ?? [])]);

const PHRASE_FILLER = new Set(['a', 'an', 'the', 'to', 'no', 'not', 'any', 'and', 'or', 'of', 'on', 'in', 'work', 'working']);
const phraseWords = (x: string): Set<string> =>
  new Set(x.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w && !PHRASE_FILLER.has(w)).map((w) => w.replace(/(ing|ed|s)$/, '')));
/** drop phrases whose meaningful words are all inside a shorter-or-equal kept phrase, or that contain a kept phrase ("no crypto" vs "crypto") */
export function dedupePhrases(list: string[]): string[] {
  const out: string[] = [];
  for (const raw of list.map((x) => x.trim()).filter(Boolean)) {
    const w = phraseWords(raw);
    const i = out.findIndex((o) => {
      const ow = phraseWords(o);
      if (!w.size || !ow.size) return o.toLowerCase() === raw.toLowerCase();
      const [a, b] = w.size <= ow.size ? [w, ow] : [ow, w];
      return [...a].every((x) => b.has(x));
    });
    if (i < 0) out.push(raw);
    else if (raw.length > out[i].length && /^(no|not|never|avoid)/i.test(raw) && !/^(no|not|never|avoid)/i.test(out[i])) out[i] = raw;
  }
  return out;
}

export function mergeProfile(cur: CandidateProfile, patch: ProfilePatch, skipped: ProfileField[] = []): CandidateProfile {
  const next: CandidateProfile = {
    ...cur,
    skills: union(cur.skills, patch.skills),
    industries: [...new Set([...cur.industries, ...(patch.industries ?? [])])],
    goals: dedupePhrases([...cur.goals, ...(patch.goals ?? [])]).slice(0, 6),
    dealbreakers: dropPlaceholder(dedupePhrases([...cur.dealbreakers, ...(patch.dealbreakers ?? [])])).slice(0, 6),
  };
  if (patch.currentTitle) next.currentTitle = patch.currentTitle;
  if (patch.currentCompany) next.currentCompany = patch.currentCompany;
  if (patch.yearsExperience != null) next.yearsExperience = patch.yearsExperience;
  if (patch.location) next.location = patch.location;
  if (patch.remotePref) next.remotePref = patch.remotePref;
  if (patch.salaryMin != null) next.salaryMin = patch.salaryMin;
  if (patch.salaryMax != null) next.salaryMax = patch.salaryMax;
  if (patch.currency) next.currency = patch.currency;
  if (patch.openness) next.openness = patch.openness;
  if (patch.seniority) next.seniority = patch.seniority as Seniority;
  next.opennessKnown = patch.opennessKnown === true || cur.opennessKnown === true;
  next.headline = next.currentTitle ? `${next.currentTitle}${next.currentCompany ? ` at ${next.currentCompany}` : ''}` : next.headline;
  next.summary = summarize(next);
  next.completeness = completeness(next, skipped);
  return next;
}

export function summarize(p: CandidateProfile): string {
  const bits: string[] = [];
  if (p.currentTitle) bits.push(`${p.yearsExperience ? `${p.yearsExperience} years as a` : 'Working as a'} ${p.currentTitle.toLowerCase()}`);
  if (p.skills.length) bits.push(`strongest in ${p.skills.slice(0, 4).join(', ')}`);
  if (p.goals.length) bits.push(`wants to ${p.goals[0].replace(/^to\s+/i, '')}`);
  return bits.length ? sentenceCase(bits.join('; ')) + '.' : '';
}

export function profileForPrompt(p: CandidateProfile): string {
  return JSON.stringify({
    title: p.currentTitle, company: p.currentCompany, years: p.yearsExperience, seniority: p.seniority, skills: p.skills,
    goals: p.goals, location: p.location, remote: p.remotePref,
    salary: p.salaryMin ? `${p.currency} ${p.salaryMin}-${p.salaryMax ?? '?'}` : null, dealbreakers: p.dealbreakers, openness: p.openness,
  });
}
