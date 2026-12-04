import type { Job, RemotePref } from '../../../shared/types.ts';
import { extractSalary, extractSkills, inferSeniority } from '../skills.ts';
import { hash32 } from '../text.ts';
import { sourceLabel } from './sources.ts';

export type Obj = Record<string, unknown>;
export interface Pay { min: number; max: number; currency: string }

export const unescapeHtml = (h: string): string => h.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
export const stripHtml = (h: string): string =>
  h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();

export const remoteOf = (s: string): RemotePref => (/remote/i.test(s) ? 'remote' : /hybrid/i.test(s) ? 'hybrid' : 'onsite');
export const iso = (v: unknown): string => {
  const d = new Date(typeof v === 'number' || typeof v === 'string' ? v : Date.now());
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
};
export const niceName = (token: string): string => token.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
export const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
export const num = (v: unknown): number | null => { const n = typeof v === 'string' ? (v.trim() ? Number(v) : NaN) : v; return typeof n === 'number' && Number.isFinite(n) ? n : null; };
export const list = (v: unknown): Obj[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Obj[]) : []);

const CATEGORY_RULES: Array<[RegExp, string]> = [
  [/\bdata (scien|analy|engineer)|machine learning|\bml\b|analytics|\bbi\b/i, 'data'],
  [/design|\bux\b|\bui\b|creative|illustrat/i, 'design'],
  [/product (manager|owner|lead|director)|head of product|\bpm\b|program manager|project manager/i, 'product'],
  [/\bsales\b|account (executive|manager)|business development|\bbdr\b|\bsdr\b|partnerships?/i, 'sales'],
  [/marketing|\bgrowth\b|\bseo\b|content|brand|communications|\bpr\b|social media/i, 'marketing'],
  [/customer|support|success|service desk|helpdesk|client/i, 'customer'],
  [/recruit|talent|people (partner|ops|operations)|\bhr\b|human resources/i, 'people'],
  [/financ|account(ant|ing)|controller|payroll|treasury|audit|\btax\b|bookkeep/i, 'finance'],
  [/legal|counsel|compliance|paralegal|privacy|attorney/i, 'legal'],
  [/engineer|developer|devops|\bsre\b|architect|programmer|software|\bqa\b|security|infrastructure/i, 'engineering'],
  [/operations|\bops\b|logistic|supply|warehouse|driver|facilit|procurement|admin/i, 'operations'],
];
export const categoryOf = (title: string): string => CATEGORY_RULES.find(([re]) => re.test(title))?.[1] ?? 'other';

export interface JobInput {
  source: string; extId: string; title: string; company: string; desc: string; location: string; remote: RemotePref;
  url: string; postedAt: string; salaryHint?: string; pay?: Pay;
}

/** Roles with no recognised skills are kept (with a category) so non-technical jobs are not silently dropped. */
export function toJob(i: JobInput): Job {
  const text = `${i.title}. ${stripHtml(i.desc)}`.slice(0, 3500);
  const skills = extractSkills(text).slice(0, 8);
  const sal = i.pay ?? extractSalary(i.salaryHint || text.slice(0, 1200));
  return {
    id: `${i.source}_${hash32(i.extId).toString(36)}`,
    title: i.title.slice(0, 120), company: i.company.slice(0, 80), description: text.slice(0, 700), skills,
    seniority: inferSeniority(i.title), location: i.location.slice(0, 80) || (i.remote === 'remote' ? 'Remote' : ''), remote: i.remote,
    salaryMin: sal?.min ?? null, salaryMax: sal?.max ?? null, currency: sal?.currency ?? 'USD', source: i.source, url: i.url, postedAt: i.postedAt,
    extId: i.extId, category: categoryOf(i.title), sourceLabel: sourceLabel(i.source), sourceUrl: i.url, payStated: !!sal,
  };
}
