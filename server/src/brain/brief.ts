import type { Criterion, HiringBrief, Seniority } from '../../../shared/types.ts';
import { extractLocation, extractRemotePref, extractSalary, extractSkills, inferSeniority, normalizeSkills } from '../skills.ts';
import { hash32, joinList, sentenceCase } from '../text.ts';
import { dedupePhrases } from './profile.ts';

export type BriefField = 'role' | 'skills' | 'level' | 'where' | 'comp' | 'signals' | 'pitch';
export const BRIEF_ORDER: BriefField[] = ['role', 'skills', 'level', 'where', 'comp', 'signals', 'pitch'];

export function emptyBrief(title = ''): HiringBrief {
  return {
    roleTitle: title, roleSummary: '', seniority: 'senior', criteria: [], skills: [], signals: [], antiSignals: [],
    location: '', remote: 'any', salaryMin: null, salaryMax: null, currency: 'GBP', equity: '', visa: false, startDate: '',
    pitch: '', completeness: 0,
  };
}

export function briefFilled(b: HiringBrief, f: BriefField, skipped: BriefField[] = []): boolean {
  if (skipped.includes(f)) return true;
  switch (f) {
    case 'role': return !!b.roleTitle && b.roleSummary.length > 15;
    case 'skills': return b.criteria.length >= 3;
    case 'level': return b.levelKnown === true;
    case 'where': return !!b.location || b.remote === 'remote';
    case 'comp': return b.salaryMin != null;
    case 'signals': return b.signals.length > 0 || b.antiSignals.length > 0;
    case 'pitch': return b.pitch.length > 40;
  }
}

export function briefCompleteness(b: HiringBrief, skipped: BriefField[] = []): number {
  return Math.round((BRIEF_ORDER.filter((f) => briefFilled(b, f, skipped)).length / BRIEF_ORDER.length) * 100) / 100;
}

export function nextBriefField(b: HiringBrief, skipped: BriefField[] = []): BriefField | null {
  return BRIEF_ORDER.find((f) => !briefFilled(b, f, skipped)) ?? null;
}

const SIGNAL_RE = /\b(?:signals? (?:is|are|would be)|great sign|bonus if|ideally|love (?:someone|to see|it if)|would be great if|plus if)\b([^.!?\n]{6,140})/gi;
const ANTI_RE = /\b(?:red flags?|anti-?signals?|not (?:a )?fit if|avoid|don'?t want|no one who|not looking for|deal-?breakers?)\b[: ]*([^.!?\n]{6,140})/gi;
const BULLET_RE = /^\s*(?:[-*•·]|\d+[.)])\s+(.{12,140})$/gm;

export type BriefPatch = Partial<HiringBrief>;

function criteriaFromText(text: string): Criterion[] {
  const out: Criterion[] = [];
  const add = (label: string, must: boolean, weight: number): void => {
    const l = sentenceCase(label.trim().replace(/[.;,]+$/, ''));
    if (l.length < 8 || out.some((c) => c.label.toLowerCase() === l.toLowerCase())) return;
    out.push({ id: `c_${hash32(l).toString(36)}`, label: l, weight, must });
  };
  for (const m of text.matchAll(BULLET_RE)) {
    const line = m[1];
    if (/\b(benefits?|pension|holiday|perks|salary|equity|apply|about us|we offer)\b/i.test(line) && !/experience/i.test(line)) continue;
    add(line, /\b(must|required|essential|need)\b/i.test(line), /\b(must|required|essential)\b/i.test(line) ? 5 : 3);
  }
  for (const m of text.matchAll(/\b(?:must have|must-haves?|need(?:s)?|looking for someone (?:who|with)|requires?)\b[: ]*([^.!?\n]{8,140})/gi)) {
    // "we need a senior engineer, who has scaled X" -> keep only the requirement after who/with/that
    const rest = m[1].match(/\b(?:engineer|developer|designer|manager|scientist|analyst|architect|marketer|director|specialist|lead)s?\b[^,]*?,?\s+(?:who|with|that)\s+(.{8,})$/i);
    add(rest ? rest[1] : m[1], true, 5);
  }
  const yrs = text.match(/(\d{1,2})\+?\s*years?[^.\n]{0,60}/i);
  if (yrs) add(yrs[0], false, 2);
  return out.slice(0, 8);
}

export function extractBriefPatch(text: string, focus: BriefField | null, current: HiringBrief): BriefPatch {
  const patch: BriefPatch = {};
  const skills = extractSkills(text);
  if (skills.length) patch.skills = skills;

  const first = text.split(/\n/)[0].trim();
  const titleMatch = text.match(/\b(?:hiring|need|looking for|recruiting|hire)\s+(?:a|an|our|the)?\s*((?:senior|staff|principal|lead|junior|head of|founding)?\s*[A-Za-z/&\- ]{2,40}?(?:engineer|developer|designer|manager|scientist|analyst|architect|marketer|executive|lead|director|recruiter|specialist))\b/i);
  if (titleMatch) patch.roleTitle = titleMatch[1].trim().replace(/\s+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  else if (focus === 'role' && !current.roleTitle && first.length >= 4 && first.length <= 60 && first.split(' ').length <= 8) patch.roleTitle = sentenceCase(first);
  if (text.trim().length > 25 && (focus === 'role' || !current.roleSummary)) patch.roleSummary = text.trim().replace(/\s+/g, ' ').slice(0, 600);

  const crit = criteriaFromText(text);
  if (crit.length) patch.criteria = crit;
  else if (skills.length && focus === 'skills') {
    patch.criteria = skills.slice(0, 5).map((s, i) => ({ id: `c_${hash32(s).toString(36)}`, label: `Hands-on experience with ${s}`, weight: i < 2 ? 5 : 3, must: i < 2 }));
  }
  const yrs = text.match(/(\d{1,2})\+?\s*years?\b/i);
  if (yrs && !crit.length) {
    const label = `${yrs[1]}+ years of relevant experience`;
    patch.criteria = [...(patch.criteria ?? []), { id: `c_${hash32(label).toString(36)}`, label, weight: 2, must: false }];
  }

  const level = text.match(/\b(junior|mid(?:-level)?|senior|staff|principal|lead|head of|director|founding)\b/i);
  if (level) {
    patch.seniority = inferSeniority(level[1]);
    patch.levelKnown = true;
  } else if (focus === 'level' && yrs) {
    patch.seniority = inferSeniority('', Number(yrs[1]));
    patch.levelKnown = true;
  } else if (patch.roleTitle) {
    const s = inferSeniority(patch.roleTitle);
    if (s !== 'mid') { patch.seniority = s; patch.levelKnown = true; }
  }

  const loc = extractLocation(text);
  if (loc) patch.location = loc;
  const remote = extractRemotePref(text);
  if (remote) patch.remote = remote;
  if (/\bvisa sponsorship|sponsor(?:ing)? visas?\b/i.test(text)) patch.visa = !/\b(no|can'?t|cannot|don'?t|not)\b[^.]{0,20}sponsor/i.test(text);

  const sal = extractSalary(text);
  if (sal) { patch.salaryMin = sal.min; patch.salaryMax = sal.max ?? sal.min; patch.currency = sal.currency; }
  const eq = text.match(/(\d+(?:\.\d+)?\s*%)\s*equity|equity\s*(?:of|around|up to)?\s*(\d+(?:\.\d+)?\s*%)/i);
  if (eq) patch.equity = (eq[1] ?? eq[2]).replace(/\s/g, '');

  const sigs = [...text.matchAll(SIGNAL_RE)].map((m) => m[1].trim());
  if (sigs.length) patch.signals = sigs;
  const antis = [...text.matchAll(ANTI_RE)].map((m) => m[1].trim());
  if (antis.length) patch.antiSignals = antis;
  if (focus === 'signals' && !sigs.length && !antis.length && text.trim().length > 10) {
    if (/\b(no|none|nothing|skip)\b/i.test(text) && text.length < 30) patch.signals = ['no extra signals'];
    else patch.signals = [text.trim().replace(/[.!]+$/, '').slice(0, 140)];
  }
  if (focus === 'pitch' && text.trim().length > 40) patch.pitch = text.trim().slice(0, 600);
  return patch;
}

const FILLER = new Set(['a', 'an', 'the', 'has', 'have', 'had', 'who', 'with', 'of', 'in', 'on', 'and', 'or', 'to', 'experience', 'experienced', 'strong', 'hands', 'handson', 'on']);
const stem = (w: string): string => w.replace(/(ed|ing|s)$/, '');
function labelTokens(l: string): Set<string> {
  return new Set(l.toLowerCase().replace(/[^a-z0-9+#. ]/g, ' ').split(/\s+/).filter((w) => w && !FILLER.has(w)).map(stem));
}
/** true when one label's meaningful words are all inside the other's ("scaled PostgreSQL in production" vs the long sentence containing it) */
function sameCriterion(a: string, b: string): boolean {
  const ta = labelTokens(a), tb = labelTokens(b);
  if (!ta.size || !tb.size) return false;
  const [small, big] = ta.size <= tb.size ? [ta, tb] : [tb, ta];
  return small.size >= 2 && [...small].every((w) => big.has(w));
}

export function mergeBrief(cur: HiringBrief, patch: BriefPatch, skipped: BriefField[] = []): HiringBrief {
  const crit = [...cur.criteria];
  for (const c of patch.criteria ?? []) {
    const i = crit.findIndex((x) => x.id === c.id || sameCriterion(x.label, c.label));
    if (i < 0) { crit.push(c); continue; }
    // near-duplicate: keep the shorter (cleaner) wording, keep the stronger flags
    const x = crit[i];
    crit[i] = { ...x, label: c.label.length < x.label.length ? c.label : x.label, weight: Math.max(x.weight, c.weight) as Criterion['weight'], must: x.must || c.must };
  }
  const next: HiringBrief = {
    ...cur,
    skills: normalizeSkills([...cur.skills, ...(patch.skills ?? [])]),
    criteria: crit.slice(0, 10),
    signals: [],
    antiSignals: dedupePhrases([...cur.antiSignals, ...(patch.antiSignals ?? [])]).slice(0, 6),
  };
  // a phrase the manager listed as an anti-signal is never also a signal
  const anti = next.antiSignals.map((a) => a.toLowerCase());
  next.signals = dedupePhrases([...cur.signals, ...(patch.signals ?? [])])
    .filter((s) => s !== 'no extra signals' && !anti.includes(s.toLowerCase()) && !anti.some((a) => sameCriterion(a, s)))
    .slice(0, 6);
  if (patch.signals?.includes('no extra signals')) next.signals = cur.signals.length ? cur.signals : ['no extra signals'];
  for (const k of ['roleTitle', 'roleSummary', 'seniority', 'location', 'remote', 'salaryMin', 'salaryMax', 'currency', 'equity', 'visa', 'startDate', 'pitch'] as const) {
    const v = patch[k];
    if (v !== undefined && v !== null && v !== '') (next as unknown as Record<string, unknown>)[k] = v;
  }
  next.levelKnown = patch.levelKnown === true || cur.levelKnown === true;
  if (!next.pitch && next.roleTitle && next.criteria.length >= 2) next.pitch = draftPitch(next);
  next.completeness = briefCompleteness(next, skipped);
  return next;
}

export function draftPitch(b: HiringBrief, company = ''): string {
  const first = b.roleSummary.split(/[.!?\n]/)[0].trim().slice(0, 140);
  const skillBit = b.skills.length ? ` You would work with ${joinList(b.skills, 3)}.` : '';
  const pay = b.salaryMin ? ` ${b.currency} ${Math.round(b.salaryMin / 1000)}${b.salaryMax && b.salaryMax !== b.salaryMin ? `–${Math.round(b.salaryMax / 1000)}` : ''}k${b.equity ? ` plus ${b.equity} equity` : ''}.` : '';
  const where = b.remote === 'remote' ? ' Fully remote.' : b.location ? ` Based in ${b.location}${b.remote === 'hybrid' ? ' (hybrid)' : ''}.` : '';
  return `${company ? `${company} is hiring a ` : 'A '}${b.roleTitle.toLowerCase()}${first ? `: ${first.charAt(0).toLowerCase()}${first.slice(1)}` : ''}.${skillBit}${pay}${where}`.replace(/\s+/g, ' ').trim();
}

export function briefForPrompt(b: HiringBrief): string {
  return JSON.stringify({
    title: b.roleTitle, level: b.seniority, skills: b.skills, mustHaves: b.criteria.filter((c) => c.must).map((c) => c.label),
    criteria: b.criteria.map((c) => c.label), signals: b.signals, antiSignals: b.antiSignals, location: b.location, remote: b.remote,
    pay: b.salaryMin ? `${b.currency} ${b.salaryMin}-${b.salaryMax ?? '?'}` : null, equity: b.equity,
  });
}

export function inferLevel(t: string): Seniority {
  return inferSeniority(t);
}
