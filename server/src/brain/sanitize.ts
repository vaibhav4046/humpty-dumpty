import { z } from 'zod';
import type { BriefPatch } from './brief.ts';
import type { ProfilePatch } from './profile.ts';
import { extractSalary, extractSkills, extractWorkModes, normalizeSkills } from '../skills.ts';
import { parseCorrections, parseNegations, sameTopic } from './intent.ts';
import { hash32 } from '../text.ts';

const num = z.preprocess((v) => (v === null || v === '' || v === undefined ? undefined : typeof v === 'string' ? Number(v.replace(/[^0-9.]/g, '')) : v), z.number().finite().optional());
const strList = z.preprocess((v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : typeof v === 'string' ? [v] : undefined), z.array(z.string().min(1).max(160)).max(12).optional());
const str = z.preprocess((v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined), z.string().max(200).optional());
const pref = z.preprocess((v) => (typeof v === 'string' ? v.toLowerCase().replace(/[^a-z_]/g, '') : undefined), z.enum(['remote', 'hybrid', 'onsite', 'any']).optional());
const open = z.preprocess((v) => (typeof v === 'string' ? v.toLowerCase().replace(/[^a-z_]/g, '') : undefined), z.enum(['active', 'passive', 'not_looking']).optional());
const sen = z.preprocess((v) => (typeof v === 'string' ? v.toLowerCase().trim() : undefined), z.enum(['junior', 'mid', 'senior', 'staff', 'lead']).optional());

const profileSchema = z.object({
  currentTitle: str, currentCompany: str, yearsExperience: num, skills: strList, industries: strList, location: str,
  remotePref: pref, salaryMin: num, salaryMax: num, currency: str, goals: strList, dealbreakers: strList, openness: open,
});

/** Validate an untrusted LLM JSON object into a safe profile patch. Never throws. */
export function sanitizeProfilePatch(raw: unknown, sourceText: string): ProfilePatch {
  const r = profileSchema.safeParse(raw ?? {});
  if (!r.success) return {};
  const d = r.data;
  const patch: ProfilePatch = {};
  if (d.currentTitle) patch.currentTitle = d.currentTitle;
  if (d.currentCompany) patch.currentCompany = d.currentCompany;
  if (d.yearsExperience != null && d.yearsExperience >= 0 && d.yearsExperience <= 50) patch.yearsExperience = Math.round(d.yearsExperience);
  if (d.skills?.length) {
    // only keep skills the user actually evidenced, or ones we recognise canonically
    const evidenced = new Set(extractSkills(sourceText).map((s) => s.toLowerCase()));
    const norm = normalizeSkills(d.skills).filter((s) => evidenced.has(s.toLowerCase()) || sourceText.toLowerCase().includes(s.toLowerCase()));
    if (norm.length) patch.skills = norm;
  }
  if (d.industries?.length) patch.industries = d.industries.slice(0, 4);
  if (d.location) patch.location = d.location;
  // the rule-based reading runs first and wins; the model only fills gaps, and never inverts a negation or invents a maximum
  const heard = parseNegations(parseCorrections(sourceText).rest);
  if (d.remotePref && !extractWorkModes(sourceText).modes.length) patch.remotePref = d.remotePref;
  if (!extractSalary(sourceText, { bare: true })) {
    const said = statedAmounts(sourceText);
    if (d.salaryMin != null && d.salaryMin >= 10000 && said.has(Math.round(d.salaryMin))) {
      patch.salaryMin = d.salaryMin;
      if (d.salaryMax != null && d.salaryMax >= d.salaryMin && said.has(Math.round(d.salaryMax))) patch.salaryMax = d.salaryMax;
      if (d.currency && /^[A-Za-z]{3}$/.test(d.currency)) patch.currency = d.currency.toUpperCase();
    }
  }
  if (d.goals?.length) {
    const goals = d.goals.filter((g) => !heard.dealbreakers.some((x) => sameTopic(g, x)) && !/^no\b/i.test(g)).slice(0, 3);
    if (goals.length) patch.goals = goals;
  }
  if (d.dealbreakers?.length && !heard.dealbreakers.length) {
    const deals = d.dealbreakers.map((x) => x.trim().replace(/^(?:no|not|never|do not want|don'?t want)\s+(?:to\s+)?/i, '')).filter((x) => x.length > 1 && x.length <= 40).map((x) => `no ${x}`);
    if (deals.length) patch.dealbreakers = [...new Set(deals)].slice(0, 8);
  }
  if (d.openness) { patch.openness = d.openness; patch.opennessKnown = true; }
  return patch;
}

/** every amount the person actually wrote, as full numbers ("75k" and "75000" both give 75000) */
function statedAmounts(text: string): Set<number> {
  const out = new Set<number>();
  for (const m of text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k\b|thousand\b)?/gi)) {
    const n = Number(m[1].replace(/,/g, ''));
    if (!Number.isFinite(n)) continue;
    out.add(Math.round(m[2] ? n * 1000 : n));
    if (n < 1000) out.add(Math.round(n * 1000));
  }
  return out;
}

const briefSchema = z.object({
  roleTitle: str, roleSummary: str, seniority: sen, skills: strList, mustHaves: strList, niceToHaves: strList, signals: strList,
  antiSignals: strList, location: str, remote: pref, salaryMin: num, salaryMax: num, currency: str, equity: str,
});

export function sanitizeBriefPatch(raw: unknown, sourceText: string): BriefPatch {
  const r = briefSchema.safeParse(raw ?? {});
  if (!r.success) return {};
  const d = r.data;
  const patch: BriefPatch = {};
  if (d.roleTitle) patch.roleTitle = d.roleTitle;
  if (d.roleSummary) patch.roleSummary = d.roleSummary.slice(0, 600);
  if (d.seniority) { patch.seniority = d.seniority; patch.levelKnown = true; }
  if (d.skills?.length) patch.skills = normalizeSkills(d.skills).filter((s) => sourceText.toLowerCase().includes(s.toLowerCase()) || extractSkills(sourceText).includes(s));
  const crit = [
    // the model's reading, not the manager's words: Dumpty asks to confirm these before the brief counts them (rule-read ones merge in as stated)
    ...(d.mustHaves ?? []).map((l) => ({ label: l, must: true, weight: 5, inferred: true })),
    ...(d.niceToHaves ?? []).map((l) => ({ label: l, must: false, weight: 2 })),
  ].slice(0, 8);
  const hints = [...(d.signals ?? []), ...(d.antiSignals ?? [])].map((x) => x.toLowerCase());
  const isHint = (label: string): boolean => {
    const w = label.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((x) => x.length > 3);
    return w.length > 0 && hints.some((h) => w.filter((x) => h.includes(x)).length / w.length >= 0.7);
  };
  const kept = crit.filter((c) => !isHint(c.label));
  if (kept.length) patch.criteria = kept.map((c) => ({ id: `c_${hash32(c.label).toString(36)}`, ...c }));
  if (d.signals?.length) patch.signals = d.signals.slice(0, 3);
  if (d.antiSignals?.length) patch.antiSignals = d.antiSignals.slice(0, 3);
  if (d.location) patch.location = d.location;
  if (d.remote) patch.remote = d.remote;
  if (d.salaryMin != null && d.salaryMin >= 10000) patch.salaryMin = d.salaryMin;
  if (d.salaryMax != null && d.salaryMax >= 10000) patch.salaryMax = d.salaryMax;
  if (d.currency && /^[A-Za-z]{3}$/.test(d.currency)) patch.currency = d.currency.toUpperCase();
  if (d.equity) patch.equity = d.equity;
  return patch;
}
