import type { Criterion, HiringBrief, Seniority } from '../../../shared/types.ts';
import { TITLE_LEVEL_RE, extractRemotePref, extractSalary, extractSkills, inferSeniority, normalizeSkills } from '../skills.ts';
import { hash32, joinList, sentenceCase } from '../text.ts';
import { criteriaFromText, locationsFromText } from './criteria.ts';
import { dedupePhrases } from './profile.ts';

/** team = team + reports-to, process = interview steps, extras = nice-to-haves + dealbreakers (the briefing-call slots) */
export type BriefField = 'role' | 'skills' | 'level' | 'where' | 'comp' | 'team' | 'whyOpen' | 'process' | 'signals' | 'extras' | 'pitch';
export const BRIEF_ORDER: BriefField[] = ['role', 'skills', 'level', 'where', 'comp', 'team', 'whyOpen', 'process', 'signals', 'extras', 'pitch'];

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
    // a must-have Dumpty only guessed does not count until the manager confirms it (confirmInferred)
    case 'skills': return b.criteria.length >= 3 && !inferredMusts(b).length;
    case 'level': return b.levelKnown === true || TITLE_LEVEL_RE.test(b.roleTitle);
    case 'where': return !!b.location || b.remote === 'remote';
    case 'comp': return b.salaryMin != null;
    case 'team': return !!b.team || !!b.reportsTo;
    case 'whyOpen': return !!b.whyOpen;
    case 'process': return (b.interviewSteps?.length ?? 0) > 0;
    case 'signals': return b.signals.length > 0 || b.antiSignals.length > 0;
    case 'extras': return (b.niceToHaves?.length ?? 0) > 0 || (b.dealbreakers?.length ?? 0) > 0 || b.criteria.some((c) => !c.must);
    // Dumpty's own draft is a suggestion until the manager says yes or writes their own
    case 'pitch': return b.pitch.length > 40 && !b.pitchDrafted;
  }
}

export const inferredMusts = (b: HiringBrief): HiringBrief['criteria'] => b.criteria.filter((c) => c.must && c.inferred);

/** The confirmation question for must-haves Dumpty inferred, or null when there are none. */
export function confirmQuestion(b: HiringBrief): string | null {
  const guessed = inferredMusts(b);
  return guessed.length ? `I took ${joinList(guessed.map((c) => c.label.toLowerCase()), 4)} as must-haves. Is that right, or are some of them only nice to have?` : null;
}

const YES_RE = /^\s*(?:yes|yep|yeah|yup|correct|right|exactly|confirmed?|that'?s (?:right|correct)|looks (?:good|right)|spot on|all of them|sure)\b/i;
const NICE_RE = /\b(?:nice[- ]to[- ]haves?|not (?:a )?must|optional|bonus|not (?:all )?(?:essential|required)|no)\b/i;

/**
 * The manager's answer to confirmQuestion: "yes" makes the guessed must-haves stated; "no, X is only nice to have" (or a plain "no")
 * turns the named ones (all of them when none is named) into nice-to-haves. Returns null when the text is not an answer to it.
 */
export function confirmInferred(b: HiringBrief, text: string): HiringBrief | null {
  const guessed = inferredMusts(b);
  if (!guessed.length) return null;
  const t = text.toLowerCase();
  if (YES_RE.test(text) && !NICE_RE.test(text.replace(YES_RE, ''))) return { ...b, criteria: b.criteria.map((c) => (c.inferred ? { ...c, inferred: false } : c)) };
  if (!NICE_RE.test(text)) return null;
  const named = guessed.filter((c) => [...labelTokens(c.label)].some((w) => w.length > 2 && t.includes(w)));
  const demote = new Set((named.length ? named : guessed).map((c) => c.id));
  return { ...b, criteria: b.criteria.map((c) => (!c.inferred ? c : demote.has(c.id) ? { ...c, must: false, weight: Math.min(c.weight, 2), inferred: false } : { ...c, inferred: false })) };
}

/**
 * The briefing-call slots together weigh as much as one core field: a brief with every core field is 0.88, not done (Dumpty still asks
 * them), while the search, listing and digest thresholds (0.3 / 0.5) keep meaning what they did with the seven core fields.
 */
const SLOT_WEIGHT = 0.25;
const weightOf = (f: BriefField): number => (f === 'team' || f === 'whyOpen' || f === 'process' || f === 'extras' ? SLOT_WEIGHT : 1);
const TOTAL_WEIGHT = BRIEF_ORDER.reduce((n, f) => n + weightOf(f), 0);

export function briefCompleteness(b: HiringBrief, skipped: BriefField[] = []): number {
  const got = BRIEF_ORDER.filter((f) => briefFilled(b, f, skipped)).reduce((n, f) => n + weightOf(f), 0);
  return Math.round((got / TOTAL_WEIGHT) * 100) / 100;
}

export function nextBriefField(b: HiringBrief, skipped: BriefField[] = []): BriefField | null {
  return BRIEF_ORDER.find((f) => !briefFilled(b, f, skipped)) ?? null;
}

const SIGNAL_RE = /\b(?:signals? (?:is|are|would be)|great sign|bonus if|ideally|love (?:someone|to see|it if)|would be great if|plus if)\b([^.!?\n]{6,140})/gi;
const ANTI_RE = /\b(?:red flags?|anti-?signals?|not (?:a )?fit if|avoid|don'?t want|no one who|not looking for|deal-?breakers?)\b[: ]*([^.!?\n]{6,140})/gi;

const OR_REMOTE_RE = /\b(?:or|\/)\s+(?:fully\s+|100%\s+)?remote(?:ly)?\b|\bremote(?:\s+(?:uk|eu|europe))?\s+(?:or|\/)\s+(?:in\s+|based in\s+)?[A-Z]/;

export type BriefPatch = Partial<HiringBrief>;

/** A posting that opens with its title: "Senior Backend Engineer at Acme ...", "Staff Data Scientist - London", "Product Designer, Payments". */
const LEAD_TITLE_RE = /^((?:(?:senior|sr\.?|staff|principal|lead|junior|jr\.?|head of|founding|mid-level)\s+)?[A-Z][A-Za-z/&+\- ]{1,45}?\b(?:engineer|developer|designer|manager|scientist|analyst|architect|marketer|executive|lead|director|recruiter|specialist|consultant|administrator|researcher))\b(?=\s*(?:at\b|@|[-,.:(|\n]|$))/i;

export function extractBriefPatch(text: string, focus: BriefField | null, current: HiringBrief): BriefPatch {
  const patch: BriefPatch = {};
  const skills = extractSkills(text);
  if (skills.length) patch.skills = skills;

  const first = text.split(/\n/)[0].trim();
  const titleMatch = text.match(/\b(?:hiring|need|looking for|recruiting|hire)\s+(?:a|an|our|the)?\s*((?:senior|staff|principal|lead|junior|head of|founding)?\s*[A-Za-z/&\- ]{2,40}?(?:engineer|developer|designer|manager|scientist|analyst|architect|marketer|executive|lead|director|recruiter|specialist))\b/i);
  const leadTitle = text.trim().match(LEAD_TITLE_RE);
  if (titleMatch) patch.roleTitle = titleMatch[1].trim().replace(/\s+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  else if (leadTitle && (focus === 'role' || !current.roleTitle)) patch.roleTitle = leadTitle[1].trim().replace(/\s+/g, ' ');
  else if (focus === 'role' && !current.roleTitle && first.length >= 4 && first.length <= 60 && first.split(' ').length <= 8) patch.roleTitle = sentenceCase(first);
  if (text.trim().length > 25 && (focus === 'role' || !current.roleSummary)) patch.roleSummary = text.trim().replace(/\s+/g, ' ').slice(0, 600);

  const crit = criteriaFromText(text);
  if (crit.length) patch.criteria = crit;
  else if (skills.length && focus === 'skills') {
    patch.criteria = skills.slice(0, 5).map((s, i) => ({ id: `c_${hash32(s).toString(36)}`, label: `Hands-on experience with ${s}`, weight: i < 2 ? 5 : 3, must: i < 2, ...(i < 2 ? { inferred: true } : {}) }));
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
  } else if (TITLE_LEVEL_RE.test(current.roleTitle)) {
    // "Senior Backend Engineer" is already a level: never ask again
    patch.seniority = inferSeniority(current.roleTitle);
    patch.levelKnown = true;
  }

  const locs = locationsFromText(text);
  if (locs.length) { patch.locations = locs; patch.location = locs.join(' or '); }
  const workText = text.replace(PROCESS_SENTENCE_RE, ' '); // "interview: screen, take-home, onsite" says nothing about where the job is
  const remote = extractRemotePref(workText);
  if (remote) patch.remote = remote;
  // "Leeds or remote UK" is either, not fully remote
  if (locs.length && OR_REMOTE_RE.test(workText) && remote !== 'hybrid') { patch.remote = 'hybrid'; patch.remoteOk = true; }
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
  Object.assign(patch, briefingSlots(text, focus));
  return patch;
}

const listOf = (s: string): string[] => s.split(/\s*(?:,|;|->|\bthen\b|\band\b(?=[^,]*$))\s*/i).map((x) => x.trim().replace(/^(?:and|then)\s+/i, '').replace(/[.!]+$/, '')).filter((x) => x.length >= 3).slice(0, 8);
const TEAM_RE = /\b(?:join(?:ing)?|part of|sit in|work in|on) (?:the |our |a )?([A-Za-z0-9&/\- ]{2,40}? team(?: of \d{1,3}(?: (?:people|engineers?|developers?|designers?|scientists?|analysts?|members?))?)?)/i;
const REPORTS_RE = /\breport(?:s|ing)? (?:in |directly )?to (?:the |our )?([A-Za-z][A-Za-z0-9&/\- ]{1,40}?)(?=[.,;!\n]|$| and\b| who\b)/i;
const WHY_RE = /\b(?:(?:the )?role is open because|(?:we are|we're) hiring (?:because|as|since)|it is open because|(?:this|it) is an? (?:backfill|new (?:role|position|team))|backfill(?:ing)? for)\b[^.!?\n]{0,160}/i;
const PROCESS_RE = /\b(?:interview (?:process|steps|loop|stages)|our process|hiring process|interviews?(?=\s*:))\b(?: is| looks like| will be)?[: ]+([^.!?\n]{6,240})/i;
const PROCESS_SENTENCE_RE = /\b(?:interview (?:process|steps|loop|stages)|hiring process|interviews?\s*:)[^.!?\n]*/gi;
const TEAM_SIZE_RE = /\b(team of \d{1,3}(?:\s+(?:people|engineers?|developers?|designers?|scientists?|analysts?|members?))?)\b/i;
const NICE_LINE_RE = /\b(?:nice[- ]to[- ]haves?|bonus points?(?: for)?|would be a bonus)\b[: ]+([^.!?\n]{3,200})/i;
const BREAKER_RE = /\b(?:deal-?breakers?|hard no)\b[: ]+([^.!?\n]{3,200})/i;

/** The briefing-call slots, read only when stated (or when Dumpty just asked for that slot). */
export function briefingSlots(text: string, focus: BriefField | null): BriefPatch {
  const p: BriefPatch = {};
  const t = text.trim();
  const team = t.match(TEAM_RE);
  const size = team ? null : t.match(TEAM_SIZE_RE);
  if (team) p.team = sentenceCase(team[1].trim());
  else if (size) p.team = sentenceCase(size[1].trim());
  const boss = t.match(REPORTS_RE);
  if (boss) p.reportsTo = boss[1].trim();
  if (focus === 'team' && !team && !boss && t.length >= 3) p.team = t.slice(0, 120);
  const why = t.match(WHY_RE);
  if (why) p.whyOpen = why[0].replace(/\s+/g, ' ').trim().slice(0, 200);
  else if (focus === 'whyOpen' && t.length >= 3) p.whyOpen = t.slice(0, 200);
  const proc = t.match(PROCESS_RE);
  if (proc) p.interviewSteps = listOf(proc[1]);
  else if (focus === 'process' && t.length >= 3) p.interviewSteps = listOf(t);
  const nice = t.match(NICE_LINE_RE);
  if (nice) p.niceToHaves = listOf(nice[1]);
  const brk = t.match(BREAKER_RE);
  if (brk) p.dealbreakers = listOf(brk[1]);
  if (focus === 'extras' && !nice && !brk && t.length >= 2) p.niceToHaves = /^\s*(?:no|none|nothing|skip)\b/i.test(t) && t.length < 30 ? ['none'] : listOf(t);
  return p;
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
    crit[i] = { ...x, label: c.label.length < x.label.length ? c.label : x.label, weight: Math.max(x.weight, c.weight) as Criterion['weight'], must: x.must || c.must, inferred: !!x.inferred && !!c.inferred };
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
  for (const k of ['roleTitle', 'roleSummary', 'seniority', 'location', 'remote', 'remoteOk', 'salaryMin', 'salaryMax', 'currency', 'equity', 'visa', 'startDate', 'pitch'] as const) {
    const v = patch[k];
    if (v !== undefined && v !== null && v !== '') (next as unknown as Record<string, unknown>)[k] = v;
  }
  if (patch.locations?.length) next.locations = patch.locations;
  for (const k of ['team', 'reportsTo', 'whyOpen'] as const) if (patch[k]) next[k] = patch[k];
  for (const k of ['interviewSteps', 'niceToHaves', 'dealbreakers'] as const) if (patch[k]?.length) next[k] = dedupePhrases([...(cur[k] ?? []).filter((x) => x !== 'none'), ...(patch[k] ?? [])]).slice(0, 8);
  if (patch.pitch) next.pitchDrafted = false; // the manager wrote it or asked for this draft
  if (patch.remote && patch.remoteOk === undefined) next.remoteOk = false;
  if (!patch.seniority && !cur.levelKnown && TITLE_LEVEL_RE.test(next.roleTitle)) next.seniority = inferSeniority(next.roleTitle);
  next.levelKnown = patch.levelKnown === true || cur.levelKnown === true || TITLE_LEVEL_RE.test(next.roleTitle);
  if (!next.pitch && next.roleTitle && next.criteria.length >= 2) { next.pitch = draftPitch(next); next.pitchDrafted = true; }
  next.completeness = briefCompleteness(next, skipped);
  return next;
}

export function draftPitch(b: HiringBrief, company = ''): string {
  const first = b.roleSummary.split(/[.!?\n]/)[0].trim().slice(0, 140);
  const skillBit = b.skills.length ? ` You would work with ${joinList(b.skills, 3)}.` : '';
  const pay = b.salaryMin ? ` ${b.currency} ${Math.round(b.salaryMin / 1000)}${b.salaryMax && b.salaryMax !== b.salaryMin ? `–${Math.round(b.salaryMax / 1000)}` : ''}k${b.equity ? ` plus ${b.equity} equity` : ''}.` : '';
  const where = b.remote === 'remote' ? ' Fully remote.' : b.location ? (b.remote === 'hybrid' && b.remoteOk ? ` ${b.location} or remote.` : ` Based in ${b.location}${b.remote === 'hybrid' ? ' (hybrid)' : ''}.`) : '';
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

/** A whole brief from a pasted job description (or an ATS posting): everything the text states, nothing guessed beyond the usual rules. */
export function briefFromText(text: string, title = ''): HiringBrief {
  const base = emptyBrief(title);
  const patch = extractBriefPatch(text, 'role', base);
  if (title) patch.roleTitle = title;
  return mergeBrief(base, patch);
}
