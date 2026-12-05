// Direct profile editing (PATCH /api/humpty/profile): set or clear any field, add or remove list items.
// Pure: takes the current profile and a validated edit, returns the new profile. Shapes: docs/API-PROFILE-EDIT.md.
import { z } from 'zod';
import type { CandidateProfile, RemotePref } from '../../../shared/types.ts';
import { inferSeniority, normalizeSkills } from '../skills.ts';
import { sameTopic } from './intent.ts';
import { dedupePhrases, matchesItem, mergeProfile } from './profile.ts';
import type { ProfileField } from './profile.ts';

const text = (max: number) => z.string().trim().max(max);
const item = z.string().trim().min(1).max(160);
const listOps = z.object({ add: z.array(item).max(20).optional(), remove: z.array(item).max(20).optional(), set: z.array(item).max(20).optional() });
const mode = z.enum(['remote', 'hybrid', 'onsite']);
/** an approved achievement line: the candidate's own words, kept as written */
export const bulletSchema = z.string().trim().min(3).max(220);
export const experienceSchema = z.object({
  title: text(100).min(1), company: text(100).default(''), period: text(40).default(''), bullets: z.array(bulletSchema).max(8).optional(),
});

export const profileEditSchema = z.object({
  headline: text(160).nullable().optional(),
  /** your own summary; null or empty goes back to the generated one (which is never used as a CV fact) */
  summary: text(600).nullable().optional(),
  /** the whole role list (replaces it); null clears it */
  experience: z.array(experienceSchema).max(8).nullable().optional(),
  currentTitle: text(100).nullable().optional(),
  currentCompany: text(100).nullable().optional(),
  yearsExperience: z.number().min(0).max(50).nullable().optional(),
  seniority: z.enum(['junior', 'mid', 'senior', 'staff', 'lead']).optional(),
  location: text(80).nullable().optional(),
  remotePref: z.enum(['remote', 'hybrid', 'onsite', 'any']).optional(),
  remoteModes: z.array(mode).max(3).nullable().optional(),
  salaryMin: z.number().min(0).nullable().optional(),
  salaryMax: z.number().min(0).nullable().optional(),
  currency: z.string().length(3).optional(),
  salaryDeclined: z.boolean().optional(),
  needsSponsorship: z.boolean().nullable().optional(),
  openness: z.enum(['active', 'passive', 'not_looking']).nullable().optional(),
  skills: listOps.optional(),
  goals: listOps.optional(),
  dealbreakers: listOps.optional(),
});
export type ProfileEdit = z.infer<typeof profileEditSchema>;

const LIST_CAP = { skills: 40, goals: 6, dealbreakers: 12 } as const;

function editList(kind: 'skills' | 'goals' | 'dealbreakers', current: string[], ops: z.infer<typeof listOps> | undefined): string[] {
  if (!ops) return current;
  let out = ops.set ? [...ops.set] : [...current];
  const remove = ops.remove ?? [];
  out = out.filter((x) => !remove.some((r) => (kind === 'skills' ? x.toLowerCase() === r.toLowerCase() : matchesItem(x, r))));
  out = [...out, ...(ops.add ?? [])];
  out = kind === 'skills' ? normalizeSkills(out) : dedupePhrases(out);
  return out.slice(0, LIST_CAP[kind]);
}

/** Which Humpty question a field answers, so a cleared field is asked again instead of staying "skipped". */
export function touchedQuestions(e: ProfileEdit): ProfileField[] {
  const t: ProfileField[] = [];
  if (e.currentTitle !== undefined) t.push('role');
  if (e.yearsExperience !== undefined) t.push('years');
  if (e.skills) t.push('skills');
  if (e.goals) t.push('goals');
  if (e.location !== undefined || e.remotePref !== undefined || e.remoteModes !== undefined) t.push('where');
  if (e.salaryMin !== undefined || e.salaryMax !== undefined || e.salaryDeclined !== undefined) t.push('salary');
  if (e.dealbreakers) t.push('dealbreakers');
  if (e.openness !== undefined) t.push('openness');
  return t;
}

/** Returns a new profile; `null` clears a scalar, never invents a salary maximum. */
export function applyProfileEdit(cur: CandidateProfile, e: ProfileEdit, skipped: ProfileField[] = []): CandidateProfile {
  const p: CandidateProfile = { ...cur, skills: [...cur.skills], goals: [...cur.goals], dealbreakers: [...cur.dealbreakers] };
  if (e.currentTitle !== undefined) { p.currentTitle = e.currentTitle ?? ''; if (!p.currentTitle) p.headline = ''; }
  if (e.currentCompany !== undefined) p.currentCompany = e.currentCompany ?? '';
  if (e.summary !== undefined) { p.summaryByUser = !!e.summary; p.summary = e.summary ?? ''; }
  if (e.experience !== undefined) { if (e.experience?.length) p.experience = e.experience.map((r) => (r.bullets?.length ? r : { title: r.title, company: r.company, period: r.period })); else delete p.experience; }
  if (e.yearsExperience !== undefined) p.yearsExperience = e.yearsExperience ?? 0;
  if (e.location !== undefined) p.location = e.location ?? '';
  if (e.seniority) p.seniority = e.seniority;
  else if ((e.currentTitle || e.yearsExperience) && (p.currentTitle || p.yearsExperience)) p.seniority = inferSeniority(p.currentTitle, p.yearsExperience || null);

  if (e.remoteModes !== undefined) {
    const modes: RemotePref[] = [...new Set(e.remoteModes ?? [])];
    if (modes.length > 1) { p.remoteModes = modes; p.remotePref = 'any'; } else { delete p.remoteModes; p.remotePref = modes[0] ?? 'any'; }
  }
  if (e.remotePref !== undefined && e.remoteModes === undefined) { p.remotePref = e.remotePref; delete p.remoteModes; }

  if (e.salaryMin !== undefined) p.salaryMin = e.salaryMin;
  if (e.salaryMax !== undefined) p.salaryMax = e.salaryMax;
  if (e.currency) p.currency = e.currency.toUpperCase();
  if (e.salaryDeclined !== undefined) p.salaryDeclined = e.salaryDeclined;
  else if (e.salaryMin != null || e.salaryMax != null) p.salaryDeclined = false;

  if (e.needsSponsorship !== undefined) { if (e.needsSponsorship === null) delete p.needsSponsorship; else p.needsSponsorship = e.needsSponsorship; }
  if (e.openness !== undefined) { p.opennessKnown = e.openness !== null; if (e.openness) p.openness = e.openness; }

  p.skills = editList('skills', p.skills, e.skills);
  p.goals = editList('goals', p.goals, e.goals);
  p.dealbreakers = editList('dealbreakers', p.dealbreakers, e.dealbreakers);
  // a dealbreaker beats a goal on the same topic, exactly as in chat
  for (const d of e.dealbreakers?.add ?? []) p.goals = p.goals.filter((g) => !sameTopic(g, d));

  const final = mergeProfile(p, {}, skipped);
  if (e.headline !== undefined && e.headline) final.headline = e.headline;
  return final;
}

/** Resulting salary range must make sense. */
export function salaryRangeError(p: CandidateProfile): string | null {
  return p.salaryMin != null && p.salaryMax != null && p.salaryMax < p.salaryMin ? 'salaryMax cannot be below salaryMin' : null;
}
