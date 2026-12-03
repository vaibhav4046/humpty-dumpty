// CV paste -> profile facts. Deterministic, runs offline, and the raw text is never stored.
// Only objective facts are read from a CV (title, company, years, skills, location). Pay, goals, dealbreakers
// and openness are intent, so they are never guessed from a CV; Humpty still asks about those.
import type { ProfilePatch } from './brain/profile.ts';
import { extractLocation, extractSkills, extractYears, inferSeniority, titleFromText } from './skills.ts';

export interface CvResult { patch: ProfilePatch; found: Array<{ field: string; value: string }>; yearsFrom: 'stated' | 'dates' | null }

const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const YEAR = '(?:19|20)\\d{2}';
const RANGE = new RegExp(`(?:${MONTH}\\s+)?(${YEAR})\\s*(?:-|–|—|to)\\s*(?:(?:${MONTH}\\s+)?(${YEAR})|(present|current|now|today|ongoing))`, 'gi');

/** Strip contact details before anything is read, so they can never reach the profile. */
export function scrub(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, ' ')
    .replace(/https?:\/\/\S+|www\.\S+|(?:linkedin|github)\.com\/\S+/gi, ' ')
    .replace(/(?:\+?\d[\d\s().-]{8,}\d)/g, (m) => (/^(?:19|20)\d{2}\s*[-–—]\s*(?:19|20)\d{2}$/.test(m.trim()) ? m : ' '));
}

interface Span { start: number; end: number; line: number; ongoing: boolean }

function spans(lines: string[], thisYear: number): Span[] {
  const out: Span[] = [];
  lines.forEach((l, line) => {
    for (const m of l.matchAll(RANGE)) {
      const start = Number(m[1]);
      const ongoing = !!m[3];
      const end = ongoing ? thisYear : Number(m[2]);
      if (end >= start && start >= 1970 && end <= thisYear + 1) out.push({ start, end, line, ongoing });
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
const clean = (s: string): string => s.replace(RANGE, ' ').replace(/[|•·]/g, ' ').replace(/\s+/g, ' ').trim();
const looksLikeCompany = (s: string): boolean => /^[A-Z0-9][A-Za-z0-9&.'’-]*(?:\s+[A-Z0-9&][A-Za-z0-9&.'’-]*){0,3}$/.test(s) && s.length >= 2 && s.length <= 40;

/** Split "Senior Engineer at Acme", "Senior Engineer, Acme", "Acme - Senior Engineer" into title and company. */
function titleAndCompany(line: string): { title: string | null; company: string | null } {
  const text = clean(line);
  const title = titleFromText(text);
  if (!title) return { title: null, company: null };
  const rest = text.replace(new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), ' ').replace(/^[\s,–—@|:-]+|[\s,–—@|:-]+$/g, '').replace(/^(?:at|@|for|with)\s+/i, '').trim();
  return { title, company: looksLikeCompany(rest) ? rest : null };
}

export function parseCv(raw: string, now = new Date()): CvResult {
  const text = scrub(raw);
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const patch: ProfilePatch = {};
  const found: CvResult['found'] = [];
  const thisYear = now.getFullYear();
  const list = spans(lines, thisYear);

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
    for (const l of lines.slice(0, 6)) { const t = titleFromText(clean(l)); if (t) { patch.currentTitle = t; break; } }
  }
  if (patch.currentTitle) found.push({ field: 'Title', value: patch.currentTitle });
  if (patch.currentCompany) found.push({ field: 'Company', value: patch.currentCompany });

  const stated = extractYears(text);
  let yearsFrom: CvResult['yearsFrom'] = null;
  if (stated != null && stated > 0) { patch.yearsExperience = stated; yearsFrom = 'stated'; }
  else if (list.length) { const y = yearsFromSpans(list); if (y > 0) { patch.yearsExperience = Math.min(y, 50); yearsFrom = 'dates'; } }
  if (patch.yearsExperience) found.push({ field: 'Experience', value: `${patch.yearsExperience} years${yearsFrom === 'dates' ? ' (from your job dates)' : ''}` });

  const skills = extractSkills(text);
  if (skills.length) { patch.skills = skills.slice(0, 25); found.push({ field: 'Skills', value: patch.skills.join(', ') }); }

  const loc = extractLocation(lines.slice(0, 8).join('\n')) ?? extractLocation(text);
  if (loc) { patch.location = loc; found.push({ field: 'Location', value: loc }); }

  if (patch.currentTitle || patch.yearsExperience) patch.seniority = inferSeniority(patch.currentTitle ?? '', patch.yearsExperience ?? null);
  return { patch, found, yearsFrom };
}
