// CV paste -> profile facts. Deterministic, runs offline, and the raw text is never stored.
// Only objective facts are read from a CV (roles, education, years, skills, leadership evidence, location). Pay, goals,
// dealbreakers and openness are intent, so they are never guessed from a CV; Humpty still asks about those.
// Every skill returned is literally in the text (or a listed alias of one); the preview says what was ignored.
import type { ProfilePatch } from './brain/profile.ts';
import { extractLeadership } from './leadership.ts';
import { canonicalSkill, extractLocation, extractSkills, extractYears, inferSeniority, titleFromText } from './skills.ts';

export interface CvResult {
  patch: ProfilePatch;
  found: Array<{ field: string; value: string }>;
  /** plain-language list of what was read but not used (contact details, study dates, intent fields, odd skills) */
  ignored: string[];
  yearsFrom: 'stated' | 'dates' | null;
}

const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const YEAR = '(?:19|20)\\d{2}';
const RANGE = new RegExp(`(?:${MONTH}\\s+)?(${YEAR})\\s*(?:-|–|—|to)\\s*(?:(?:${MONTH}\\s+)?(${YEAR})|(present|current|now|today|ongoing))`, 'gi');

const MAX_SKILLS = 25;
const MAX_LITERAL_SKILLS = 10;
const MAX_ROLES = 8;
const MAX_EDUCATION = 4;

const CONTACT_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+|https?:\/\/\S+|www\.\S+|(?:linkedin|github)\.com\/\S+|(?:\+?\d[\d\s().-]{8,}\d)/gi;

/** Strip contact details before anything is read, so they can never reach the profile. */
export function scrub(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, ' ')
    .replace(/https?:\/\/\S+|www\.\S+|(?:linkedin|github)\.com\/\S+/gi, ' ')
    .replace(/(?:\+?\d[\d\s().-]{8,}\d)/g, (m) => (/^(?:19|20)\d{2}\s*[-–—]\s*(?:19|20)\d{2}$/.test(m.trim()) ? m : ' '));
}

interface Span { start: number; end: number; line: number; ongoing: boolean; text: string }

function spans(lines: string[], thisYear: number): Span[] {
  const out: Span[] = [];
  lines.forEach((l, line) => {
    for (const m of l.matchAll(RANGE)) {
      const start = Number(m[1]);
      const ongoing = !!m[3];
      const end = ongoing ? thisYear : Number(m[2]);
      if (end >= start && start >= 1970 && end <= thisYear + 1) out.push({ start, end, line, ongoing, text: m[0].replace(/\s+/g, ' ').trim() });
    }
  });
  return out;
}

/** Union of the date ranges, so overlapping jobs are not double counted. */
export function yearsFromSpans(list: Array<Pick<Span, 'start' | 'end'>>): number {
  const sorted = [...list].sort((a, b) => a.start - b.start);
  let total = 0;
  let curStart = -1;
  let curEnd = -1;
  for (const s of sorted) {
    if (s.start > curEnd) { if (curEnd >= 0) total += curEnd - curStart; curStart = s.start; curEnd = s.end; }
    else curEnd = Math.max(curEnd, s.end);
  }
  if (curEnd >= 0) total += curEnd - curStart;
  return total;
}

const hasRange = (s: string): boolean => new RegExp(RANGE.source, 'i').test(s);
// "(2021 - present)", the tailored CV's shape, leaves "( )" once the range is cut: drop it or the real company is lost
const clean = (s: string): string => s.replace(RANGE, ' ').replace(/\(\s*\)|\[\s*\]/g, ' ').replace(/[|•·]/g, ' ').replace(/\s+/g, ' ').trim();
/** A section heading ("HIGHLIGHTS", "Experience:", "## Skills"): never a title, a company or a role. SECTION_RE is defined below. */
const isHeading = (s: string): boolean => SECTION_RE.test(s.trim());
const looksLikeCompany = (s: string): boolean => !isHeading(s) && /^[A-Z0-9][A-Za-z0-9&.'’-]*(?:\s+[A-Z0-9&][A-Za-z0-9&.'’-]*){0,3}$/.test(s) && s.length >= 2 && s.length <= 40;

/** Split "Senior Engineer at Acme", "Senior Engineer, Acme", "Acme - Senior Engineer" into title and company. */
function titleAndCompany(line: string): { title: string | null; company: string | null } {
  const text = clean(line);
  if (isHeading(text)) return { title: null, company: null };
  const title = titleFromText(text);
  if (!title) return { title: null, company: null };
  const rest = text.replace(new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), ' ').replace(/^[\s,–—@|:-]+|[\s,–—@|:-]+$/g, '').replace(/^(?:at|@|for|with)\s+/i, '').trim();
  return { title, company: looksLikeCompany(rest) ? rest : null };
}

// ---- sections: education is kept apart from work so study years never count as experience ----

const SECTION_RE = /^(?:#+\s*)?(experience|work experience|employment|work history|professional experience|education|qualifications|skills|technical skills|key skills|projects|summary|professional summary|career summary|profile|personal profile|personal statement|about|about me|objective|highlights|key achievements|achievements|languages|interests|certifications?|courses|training|awards|publications|references|volunteering)\b\W*$/i;
const DEGREE_RE = /\b(?:b\.?sc|m\.?sc|b\.?a\b|m\.?a\b|b\.?eng|m\.?eng|mba|ph\.?d|bachelor|master'?s|diploma|degree|a[- ]levels?|gcses?|university|college)\b/i;
const SKILLS_LINE_RE = /^(?:key |core |technical |tech )?(?:skills|technologies|tech stack|tools|stack)\s*[:–-]\s*(.+)$/i;

function educationLines(lines: string[]): Set<number> {
  const out = new Set<number>();
  let inEdu = false;
  lines.forEach((l, i) => {
    const sec = l.match(SECTION_RE);
    if (sec) { inEdu = /^(education|qualifications)$/i.test(sec[1]); return; }
    if (inEdu || (DEGREE_RE.test(l) && hasRange(l) && !titleFromText(clean(l)))) out.add(i);
  });
  return out;
}

function educationEntries(lines: string[], eduLines: Set<number>): string[] {
  const out: string[] = [];
  for (const i of [...eduLines].sort((a, b) => a - b)) {
    const raw = lines[i];
    if (/^\s*[-*•·]/.test(raw)) continue;
    const text = clean(raw).replace(/^[\s,–—|:-]+|[\s,–—|:-]+$/g, '');
    if (text.length < 4 || text.length > 120) continue;
    const period = raw.match(RANGE)?.[0].replace(/\s+/g, ' ').trim();
    const entry = period ? `${text} (${period})` : text;
    if (!out.includes(entry)) out.push(entry);
  }
  return out.slice(0, MAX_EDUCATION);
}

/** Items on an explicit "Skills: a, b, c" line, kept as written (canonical name when we know it). */
function literalSkills(lines: string[]): { kept: string[]; skipped: string[] } {
  const kept: string[] = [];
  const skipped: string[] = [];
  for (const l of lines) {
    const m = l.match(SKILLS_LINE_RE);
    if (!m) continue;
    for (const item of m[1].split(/\s*(?:,|;|\||\/|•|·)\s*/)) {
      const t = item.trim().replace(/[.]+$/, '');
      if (!t) continue;
      const words = t.split(/\s+/).length;
      if (t.length < 2 || t.length > 30 || words > 3 || /^\d+$/.test(t)) { skipped.push(t.slice(0, 40)); continue; }
      // the name the profile will store (mergeProfile normalises with the same function), so preview and apply agree
      const name = canonicalSkill(t) ?? t;
      if (!kept.some((k) => k.toLowerCase() === name.toLowerCase())) kept.push(name);
    }
  }
  return { kept: kept.slice(0, MAX_LITERAL_SKILLS), skipped: skipped.slice(0, 5) };
}

interface Role { title: string; company: string; period: string; bullets?: string[] }

const MAX_BULLETS = 6;
const BULLET_RE = /^[-*•·▪◦‣]\s+(\S.*)$/;

/** The achievement lines under one role, word for word: bulleted lines until the next dated line or section heading. */
function bulletsAfter(lines: string[], from: number): string[] {
  const out: string[] = [];
  for (let j = from; j < lines.length && j < from + 15 && out.length < MAX_BULLETS; j++) {
    if (hasRange(lines[j]) || SECTION_RE.test(lines[j])) break;
    const t = lines[j].match(BULLET_RE)?.[1].replace(/\s+/g, ' ').trim();
    if (t && t.length >= 15 && t.length <= 220 && !out.includes(t)) out.push(t);
  }
  return out;
}

function rolesFrom(lines: string[], work: Span[]): Role[] {
  const roles: Role[] = [];
  for (const sp of work) {
    for (const i of [sp.line, sp.line - 1, sp.line + 1]) {
      const l = lines[i];
      if (!l) continue;
      const hit = titleAndCompany(l);
      if (!hit.title) continue;
      let company = hit.company ?? '';
      if (!company && lines[i + 1] && !hasRange(lines[i + 1])) { const c = clean(lines[i + 1]).replace(/^[\s,–—@|-]+/, ''); if (looksLikeCompany(c)) company = c; }
      if (!roles.some((r) => r.title === hit.title && r.company === company)) {
        const bullets = bulletsAfter(lines, Math.max(i, sp.line) + 1);
        roles.push({ title: hit.title, company, period: sp.text, ...(bullets.length ? { bullets } : {}) });
      }
      break;
    }
  }
  return roles.slice(0, MAX_ROLES);
}

export function parseCv(raw: string, now = new Date()): CvResult {
  const text = scrub(raw);
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const patch: ProfilePatch = {};
  const found: CvResult['found'] = [];
  const ignored: string[] = [];
  const thisYear = now.getFullYear();

  if (new RegExp(CONTACT_RE.source, 'i').test(raw)) ignored.push('Contact details (email, phone, links): removed before reading and never kept.');

  const edu = educationLines(lines);
  const all = spans(lines, thisYear);
  const list = all.filter((s) => !edu.has(s.line));
  const study = all.filter((s) => edu.has(s.line));
  if (study.length) ignored.push(`Study dates (${study.map((s) => s.text).join(', ')}): not counted as work experience.`);

  // Current or most recent role: the line holding the latest date range, then the lines around it.
  const latest = [...list].sort((a, b) => b.end - a.end || b.start - a.start)[0];
  const order = latest ? [latest.line, latest.line - 1, latest.line + 1, latest.line + 2] : [];
  for (const i of order) {
    const hit = lines[i] ? titleAndCompany(lines[i]) : null;
    if (hit?.title) {
      patch.currentTitle = hit.title;
      if (hit.company) patch.currentCompany = hit.company;
      else if (lines[i + 1] && !hasRange(lines[i + 1])) { const c = clean(lines[i + 1]).replace(/^[\s,–—@|-]+/, ''); if (looksLikeCompany(c)) patch.currentCompany = c; }
      break;
    }
  }
  if (!patch.currentTitle) {
    for (const l of lines.slice(0, 6)) { const t = isHeading(l) ? null : titleFromText(clean(l)); if (t) { patch.currentTitle = t; break; } }
  }
  if (patch.currentTitle) found.push({ field: 'Title', value: patch.currentTitle });
  if (patch.currentCompany) found.push({ field: 'Company', value: patch.currentCompany });

  const roles = rolesFrom(lines, [...list].sort((a, b) => b.end - a.end || b.start - a.start));
  if (roles.length) {
    patch.experience = roles;
    found.push({ field: 'Roles', value: roles.map((r) => `${r.title}${r.company ? ` at ${r.company}` : ''} (${r.period})`).join('; ') });
    const n = roles.reduce((k, r) => k + (r.bullets?.length ?? 0), 0);
    if (n) found.push({ field: 'Achievements', value: `${n} line${n > 1 ? 's' : ''} under your roles (pick the ones to keep)` });
  }
  const education = educationEntries(lines, edu);
  if (education.length) { patch.education = education; found.push({ field: 'Education', value: education.join('; ') }); }

  const stated = extractYears(text);
  let yearsFrom: CvResult['yearsFrom'] = null;
  if (stated != null && stated > 0) { patch.yearsExperience = stated; yearsFrom = 'stated'; }
  else if (list.length) { const y = yearsFromSpans(list); if (y > 0) { patch.yearsExperience = Math.min(y, 50); yearsFrom = 'dates'; } }
  if (patch.yearsExperience) found.push({ field: 'Experience', value: `${patch.yearsExperience} years${yearsFrom === 'dates' ? ' (from your job dates)' : ''}` });

  const lead = extractLeadership(text);
  if (lead.leadsPeople) patch.leadsPeople = lead.leadsPeople;
  if (lead.mentorsPeople) patch.mentorsPeople = lead.mentorsPeople;
  if (lead.evidence.length) patch.leadershipEvidence = lead.evidence;
  if (lead.leads || lead.mentors) {
    const bits = [lead.leadsPeople ? `led a team of ${lead.leadsPeople}` : lead.leads ? 'led a team' : '', lead.mentorsPeople ? `mentored ${lead.mentorsPeople} people` : lead.mentors ? 'mentored others' : ''].filter(Boolean);
    found.push({ field: 'Leadership', value: bits.join(', ') });
  }

  // strict: an alias that merely implies a skill (a tool that suggests a discipline) never adds that skill
  const literal = literalSkills(lines);
  const skills = [
    ...extractSkills(text, { strict: true }),
    ...(lead.leads ? ['Leadership'] : []),
    ...(lead.mentors ? ['Mentoring'] : []),
    ...literal.kept,
  ];
  const seen = new Set<string>();
  const unique = skills.filter((s) => { const k = s.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, MAX_SKILLS);
  if (unique.length) { patch.skills = unique; found.push({ field: 'Skills', value: unique.join(', ') }); }
  if (literal.skipped.length) ignored.push(`Skills-line items I did not keep (too long or not a skill name): ${literal.skipped.join('; ')}.`);

  const loc = extractLocation(lines.slice(0, 8).join('\n')) ?? extractLocation(text);
  if (loc) { patch.location = loc; found.push({ field: 'Location', value: loc }); }

  if (patch.currentTitle || patch.yearsExperience) patch.seniority = inferSeniority(patch.currentTitle ?? '', patch.yearsExperience ?? null);

  ignored.push('Pay, goals, dealbreakers and openness: never read from a CV. Humpty asks you instead.');
  ignored.push('The pasted text itself: not stored, only the facts above.');
  return { patch, found, ignored, yearsFrom };
}
