import type { CandidateProfile, Seniority } from '../../../shared/types.ts';
import { extractLeadership } from '../leadership.ts';
import {
  companyFromText, declinesPay, extractLocation, extractRemotePref, extractSalary, extractSkills, extractWorkModes, extractYears, inferSeniority,
  normalizeSkills, titleFromText, extractLocations,
} from '../skills.ts';
import { sentenceCase } from '../text.ts';
import { bareDealbreakers, goalsFrom, parseCorrections, parseNegations, sameTopic } from './intent.ts';
import type { TurnOps } from './intent.ts';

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
  // pay and openness can never be skipped silently: a number, "prefer not to say", or a stated openness is required
  if (skipped.includes(f) && f !== 'salary' && f !== 'openness') return true;
  switch (f) {
    case 'role': return !!p.currentTitle;
    case 'years': return p.yearsExperience > 0;
    case 'skills': return p.skills.length >= 3;
    case 'goals': return p.goals.length > 0;
    case 'where': return !!p.location;
    case 'salary': return p.salaryMin != null || p.salaryMax != null || p.salaryDeclined === true;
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

export function missingFields(p: CandidateProfile, skipped: ProfileField[] = []): ProfileField[] {
  return FIELD_ORDER.filter((f) => !isFilled(p, f, skipped));
}

export function extractGoals(text: string): string[] {
  return goalsFrom(parseNegations(parseCorrections(text).rest).rest);
}

/** "no relocation", "no on-call": everything the person said they will not do, one entry per clause */
export function extractDealbreakers(text: string): string[] {
  return parseNegations(parseCorrections(text).rest).dealbreakers;
}

export function extractOpenness(text: string): CandidateProfile['openness'] | null {
  if (/\bnot\s+(?:actively\s+|really\s+|currently\s+|seriously\s+)?(?:looking|searching|job[- ]?hunting|hunting|interviewing)\b|\bnot in a hurry\b/i.test(text)) {
    return /\b(open to|if the right|right (?:offer|role|thing|opportunity)|curious|but open|listen)\b/i.test(text) ? 'passive' : 'not_looking';
  }
  if (/\b(actively (?:looking|searching|interviewing)|urgently|need a (?:new )?job|laid off|between jobs|unemployed|job hunting)\b/i.test(text)) return 'active';
  if (/\b(not interested|happy where|happily employed|just curious|no plans)\b/i.test(text)) return 'not_looking';
  if (/\b(open to|passively|passive|casually|curious|right (?:offer|role)|if the right)\b/i.test(text)) return 'passive';
  return null;
}

export type ProfilePatch = Partial<Omit<CandidateProfile, 'completeness'>>;

const LOCATION_CUE = /\b(?:i['’]?m|i am|im|based|live|living|located|from|near|moved|moving|work(?:s|ing)? (?:in|from|as)|reside|city is|location is)\b/i;
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const NONE_PHRASE =/\b(nothing|none|no dealbreakers|not really|nope|all good)\b/i;

export interface Turn { patch: ProfilePatch; ops: TurnOps }

/** Pure heuristic reading of one user message: facts to merge plus edit commands. `focus` boosts parsing of short, field-specific answers. */
export function interpretTurn(text: string, focus: ProfileField | null, current: CandidateProfile): Turn {
  const corr = parseCorrections(text);
  const neg = parseNegations(corr.rest);
  const read = neg.rest; // negated clauses removed: goals, skills and places are only read from what was affirmed
  const patch: ProfilePatch = {};
  const skills = extractSkills(read);
  if (skills.length) patch.skills = skills;

  const years = extractYears(read);
  if (years != null) patch.yearsExperience = years;
  else if (focus === 'years') {
    const bare = read.match(/^\s*(?:about|around|roughly|nearly)?\s*(\d{1,2})\b/);
    if (bare) patch.yearsExperience = Number(bare[1]);
  }

  let title = titleFromText(read);
  if (!title && focus === 'role') {
    const t = read.replace(/^(i(?:'m| am)?|im|my (?:job|role|title) is|i work as|currently)\s+/i, '').split(/[.,;\n]| at | for | in /i)[0].trim();
    if (t.length >= 4 && t.length <= 50 && /[a-z]/i.test(t) && t.split(' ').length <= 6) title = sentenceCase(t).replace(/\b\w/g, (c) => c.toUpperCase());
  }
  if (title) patch.currentTitle = title;
  const company = companyFromText(read);
  if (company) patch.currentCompany = company;

  // a city only counts as "where I am" when the person says so ("I'm in", "based in", "live in"), was just asked, or names
  // it straight after their job ("Backend engineer in Leeds"; not "backend engineer roles in Leeds")
  const titleThenPlace = !!title && new RegExp(`${escapeRe(title)}\\s*,?\\s+(?:based\\s+)?in\\s`, 'i').test(read);
  const loc = focus === 'where' || titleThenPlace || LOCATION_CUE.test(read) ? extractLocation(read) : null;
  if (loc) patch.location = loc;
  else if (!current.location && /\b(?:looking for|want|seeking|searching for|interested in|years?|yrs?)\b/i.test(read) && !/\b(?:relocat\w*|mov(?:e|ing) to)\b/i.test(read)) {
    // ponytail: with no place on file, a single city named anywhere in what they affirmed ("roles in Leeds", "React in Manchester", "..., London.")
    // is taken as the place. It can be wrong ("a Berlin client"); the Heard strip shows it and one message corrects it.
    const named = [...new Set(extractLocations(read))];
    if (named.length === 1) patch.location = named[0];
  }
  const wm = extractWorkModes(corr.rest);
  if (wm.modes.length === 1) { patch.remotePref = wm.modes[0]; patch.remoteModes = []; }
  else if (wm.modes.length > 1) { patch.remotePref = 'any'; patch.remoteModes = wm.modes.length === 3 ? [] : wm.modes; }
  else {
    const flexible = extractRemotePref(corr.rest);
    if (flexible) { patch.remotePref = flexible; patch.remoteModes = []; }
  }
  if (focus === 'where' && !loc && !patch.remotePref) {
    const bare = read.trim().replace(/^i(?:'m| am)? (?:based )?(?:in|from)\s+/i, '');
    if (/^[A-Z][A-Za-z .'-]{2,30}$/.test(bare)) patch.location = bare;
  }

  const sal = extractSalary(read, { bare: focus === 'salary' });
  if (sal) {
    // only what was said: one number is a minimum, two are the range, never an invented maximum
    if (sal.min != null) { patch.salaryMin = sal.min; patch.salaryMax = sal.max; } else patch.salaryMax = sal.max;
    patch.currency = sal.currency;
    patch.salaryDeclined = false;
  } else if (declinesPay(corr.rest, focus)) patch.salaryDeclined = true;

  const goals = corr.ops.replaceGoals ? corr.replacementGoals : goalsFrom(read);
  if (goals.length) patch.goals = goals;
  else if (focus === 'goals' && read.trim().length > 12 && !patch.skills?.length && !neg.dealbreakers.length && !('salaryMin' in patch) && !patch.remotePref) {
    patch.goals = [read.trim().replace(/[.!]+$/, '').slice(0, 160)];
  }

  let deals = neg.dealbreakers;
  if (!deals.length && focus === 'dealbreakers') {
    if (NONE_PHRASE.test(text)) deals = ['none stated'];
    else if (!Object.keys(patch).length) deals = bareDealbreakers(text);
  }
  if (deals.length) patch.dealbreakers = deals;

  const open = extractOpenness(corr.rest);
  if (open) { patch.openness = open; patch.opennessKnown = true; }

  const lead = extractLeadership(read);
  if (lead.leadsPeople) patch.leadsPeople = lead.leadsPeople;
  if (lead.mentorsPeople) patch.mentorsPeople = lead.mentorsPeople;

  const seniorityTitle = patch.currentTitle ?? current.currentTitle;
  const yrs = patch.yearsExperience ?? current.yearsExperience;
  if (patch.currentTitle || patch.yearsExperience) patch.seniority = inferSeniority(seniorityTitle, yrs || null);
  return { patch, ops: corr.ops };
}

/** Kept for callers that only want the facts. */
export function extractProfilePatch(text: string, focus: ProfileField | null, current: CandidateProfile): ProfilePatch {
  return interpretTurn(text, focus, current).patch;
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
    else if (raw.length > out[i].length && /^(no|not|never|avoid)/i.test(raw) && !/^(no|not|never|avoid)/i.test(out[i])) out[i] = raw;
  }
  return out;
}

export function mergeProfile(cur: CandidateProfile, patch: ProfilePatch, skipped: ProfileField[] = []): CandidateProfile {
  const next: CandidateProfile = {
    ...cur,
    skills: union(cur.skills, patch.skills),
    industries: [...new Set([...cur.industries, ...(patch.industries ?? [])])],
    goals: dedupePhrases([...cur.goals, ...(patch.goals ?? [])]).slice(0, 6),
    dealbreakers: dropPlaceholder(dedupePhrases([...cur.dealbreakers, ...(patch.dealbreakers ?? [])])).slice(0, 12),
  };
  if (patch.currentTitle) next.currentTitle = patch.currentTitle;
  if (patch.currentCompany) next.currentCompany = patch.currentCompany;
  if (patch.yearsExperience != null) next.yearsExperience = patch.yearsExperience;
  if (patch.location) next.location = patch.location;
  if (patch.remotePref) next.remotePref = patch.remotePref;
  if (patch.remoteModes) { if (patch.remoteModes.length > 1) next.remoteModes = patch.remoteModes; else delete next.remoteModes; }
  if (patch.salaryMin !== undefined) next.salaryMin = patch.salaryMin;
  if (patch.salaryMax !== undefined) next.salaryMax = patch.salaryMax;
  if (patch.currency) next.currency = patch.currency;
  if (patch.salaryDeclined !== undefined) next.salaryDeclined = patch.salaryDeclined;
  if (patch.salaryMin != null || patch.salaryMax != null) next.salaryDeclined = false;
  if (patch.openness) next.openness = patch.openness;
  if (patch.seniority) next.seniority = patch.seniority as Seniority;
  if (patch.experience?.length) {
    // a re-import without approved lines keeps the lines already approved for the same role
    const old = cur.experience ?? [];
    next.experience = patch.experience.map((r) => {
      if (r.bullets?.length) return r;
      const prev = old.find((o) => o.title === r.title && o.company === r.company)?.bullets;
      return prev?.length ? { ...r, bullets: prev } : r;
    });
  }
  if (patch.education?.length) next.education = [...new Set([...(cur.education ?? []), ...patch.education])].slice(0, 8);
  if (patch.leadsPeople) next.leadsPeople = Math.max(cur.leadsPeople ?? 0, patch.leadsPeople);
  if (patch.mentorsPeople) next.mentorsPeople = Math.max(cur.mentorsPeople ?? 0, patch.mentorsPeople);
  if (patch.leadershipEvidence?.length) next.leadershipEvidence = [...new Set([...(cur.leadershipEvidence ?? []), ...patch.leadershipEvidence])].slice(0, 6);
  next.opennessKnown = patch.opennessKnown === true || cur.opennessKnown === true;
  next.headline = next.currentTitle ? `${next.currentTitle}${next.currentCompany ? ` at ${next.currentCompany}` : ''}` : next.headline;
  if (!next.summaryByUser) next.summary = summarize(next);
  next.completeness = completeness(next, skipped);
  return next;
}

export const matchesItem = (item: string, target: string): boolean => item.trim().toLowerCase() === target.trim().toLowerCase() || sameTopic(item, target);

/**
 * Apply one interpreted turn: edit commands first (remove, clear, replace), then the new facts.
 * A new dealbreaker overrides a goal on the same topic ("never relocating" beats a stored goal "relocate").
 * `notFound` lists removal targets that matched nothing, so the reply can say nothing changed.
 */
export function applyTurn(cur: CandidateProfile, patch: ProfilePatch, ops: TurnOps, skipped: ProfileField[] = []): { profile: CandidateProfile; notFound: string[] } {
  let p: CandidateProfile = { ...cur, skills: [...cur.skills], goals: [...cur.goals], dealbreakers: [...cur.dealbreakers] };
  const notFound: string[] = [];
  for (const k of ops.clear) {
    if (k === 'salary') p = { ...p, salaryMin: null, salaryMax: null, salaryDeclined: false };
    else if (k === 'location') p = { ...p, location: '' };
    else if (k === 'currentTitle') p = { ...p, currentTitle: '', headline: '' };
    else if (k === 'currentCompany') p = { ...p, currentCompany: '' };
    else if (k === 'yearsExperience') p = { ...p, yearsExperience: 0 };
    else p = { ...p, [k]: [] };
  }
  for (const r of ops.remove) {
    let hit = false;
    for (const list of r.from ? [r.from] : (['goals', 'dealbreakers', 'skills'] as const)) {
      const keep = p[list].filter((it) => !matchesItem(it, r.target));
      if (keep.length !== p[list].length) { hit = true; p = { ...p, [list]: keep }; }
    }
    if (!hit) notFound.push(r.target);
  }
  if (ops.replaceGoals && patch.goals?.length) p = { ...p, goals: [] };
  for (const d of patch.dealbreakers ?? []) p = { ...p, goals: p.goals.filter((g) => !sameTopic(g, d)) };
  return { profile: mergeProfile(p, patch, skipped), notFound };
}

export function summarize(p: CandidateProfile): string {
  const bits: string[] = [];
  // total years and the current title are separate facts: never "N years as a <current title>"
  if (p.currentTitle) bits.push(`${p.yearsExperience ? `${p.yearsExperience} years' experience; currently` : 'Working as a'} ${p.currentTitle.toLowerCase()}`);
  if (p.skills.length) bits.push(`strongest in ${p.skills.slice(0, 4).join(', ')}`);
  if (p.goals.length) {
    const g = p.goals[0].replace(/^to\s+/i, '');
    bits.push(/^(?:a|an|the|my|more|better|some)\b/i.test(g) ? `looking for ${g}` : `wants to ${g}`);
  }
  return bits.length ? sentenceCase(bits.join('; ')) + '.' : '';
}

export function profileForPrompt(p: CandidateProfile): string {
  return JSON.stringify({
    title: p.currentTitle, company: p.currentCompany, years: p.yearsExperience, seniority: p.seniority, skills: p.skills,
    goals: p.goals, location: p.location, remote: p.remoteModes?.length ? p.remoteModes : p.remotePref,
    salary: p.salaryMin ? `${p.currency} ${p.salaryMin}-${p.salaryMax ?? '?'}` : p.salaryDeclined ? 'prefers not to say' : null, dealbreakers: p.dealbreakers, openness: p.openness,
  });
}
