// Explore feed for candidates: honest salary estimates, visa signals, a one-line "take" per job,
// company roll-ups and unseen tracking. Pure functions; routes in routes/humpty.ts call these.
import type { CandidateProfile, Job, JobMatch, MatchChange } from '../../shared/types.ts';
import { memoText } from './text.ts';

export type VisaSignal = 'sponsors' | 'no_sponsor' | 'unknown';

const NO_SPONSOR = [
  /\b(?:no|not)\s+(?:able\s+to\s+|going\s+to\s+)?(?:offer\s+|provide\s+)?(?:visa\s+)?sponsorship/i,
  /\b(?:unable|cannot|can't|can not|do not|don't|will not|won't)\s+(?:to\s+)?(?:offer\s+|provide\s+)?(?:visa\s+)?sponsor/i,
  /\bmust\s+(?:already\s+)?(?:have|hold)\s+(?:the\s+)?(?:existing\s+)?(?:legal\s+)?right\s+to\s+work/i,
  /\bmust\s+be\s+(?:legally\s+)?(?:authori[sz]ed|eligible|entitled)\s+to\s+work/i,
  /\bright\s+to\s+work\s+in\s+the\s+(?:uk|us|usa|eu|united)/i,
  /\bwithout\s+(?:the\s+need\s+for\s+)?(?:visa\s+)?sponsorship/i,
];
const SPONSORS = [
  /\bvisa\s+sponsorship\s+(?:is\s+)?(?:available|provided|offered|possible)/i,
  /\bsponsorship\s+(?:is\s+)?(?:available|provided|offered|possible)/i,
  /\bwe\s+(?:can\s+|will\s+|do\s+)?sponsor\b/i,
  /\bskilled\s+worker\s+(?:visa|sponsor)/i,
  /\brelocation\s+(?:support\s+)?(?:and|&)\s+visa/i,
];

/** Heuristic reading of a posting's visa wording. "unknown" is the honest default. */
export function visaSignal(job: Pick<Job, 'title' | 'description'>): VisaSignal {
  return visaOfText(`${job.title}\n${job.description}`);
}
// memoised: the feed, search, company cards and digests all re-scan the same postings on every request
const visaOfText = memoText(20_000, (t: string): VisaSignal => {
  if (NO_SPONSOR.some((r) => r.test(t))) return 'no_sponsor';
  if (SPONSORS.some((r) => r.test(t))) return 'sponsors';
  return 'unknown';
});

export interface SalaryView { min: number; max: number; currency: string; estimated: boolean; n: number }

function pct(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo));
}

/** Stated pay is returned as-is. Otherwise estimate from comparable postings that do state pay (needs >= 3). */
export function salaryView(job: Job, corpus: Job[]): SalaryView | null {
  if (job.salaryMin && job.salaryMax) return { min: job.salaryMin, max: job.salaryMax, currency: job.currency, estimated: false, n: 0 };
  const paid = corpus.filter((j) => j.id !== job.id && j.salaryMin && j.salaryMax && j.currency === job.currency);
  const skills = new Set(job.skills.map((s) => s.toLowerCase()));
  let pool = paid.filter((j) => j.seniority === job.seniority && j.skills.some((s) => skills.has(s.toLowerCase())));
  if (pool.length < 3) pool = paid.filter((j) => j.seniority === job.seniority);
  if (pool.length < 3) return null;
  const lows = pool.map((j) => j.salaryMin as number).sort((a, b) => a - b);
  const highs = pool.map((j) => j.salaryMax as number).sort((a, b) => a - b);
  return { min: pct(lows, 0.25), max: pct(highs, 0.75), currency: job.currency, estimated: true, n: pool.length };
}

const lowerFirst = (s: string): string => (s ? s[0].toLowerCase() + s.slice(1) : s);

/** One plain sentence on why this job is (or is not) worth the candidate's time, from the real match reasons. */
export function takeLine(m: Pick<JobMatch, 'reasons' | 'gaps' | 'fit'>, visa: VisaSignal, needsSponsorship: boolean | undefined): string {
  const lead = m.reasons[0] ?? (m.fit === 'Partial' ? 'A stretch on paper' : 'Worth a look');
  const watch = needsSponsorship && visa === 'no_sponsor' ? 'it says it will not sponsor a visa'
    : needsSponsorship && visa === 'unknown' ? 'it does not mention visa sponsorship, so ask before applying'
      : m.gaps[0] ? lowerFirst(m.gaps[0]) : '';
  return `${lead}${watch ? `. Watch out: ${watch}` : ''}.`.replace(/\.\.$/, '.');
}

export type Bucket = 'Today' | 'Yesterday' | 'This week' | 'Earlier';

export function dayBucket(postedAt: string, now = Date.now()): Bucket {
  const t = Date.parse(postedAt);
  if (!Number.isFinite(t)) return 'Earlier';
  const startOfDay = (ms: number): number => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };
  const days = Math.floor((startOfDay(now) - startOfDay(t)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days <= 7) return 'This week';
  return 'Earlier';
}

export interface FeedItem {
  job: Job;
  score: number;
  fit: JobMatch['fit'];
  reasons: string[];
  gaps: string[];
  take: string;
  visa: VisaSignal;
  salary: SalaryView | null;
  tracked: boolean;
  unseen: boolean;
  bucket: Bucket;
  fitNote: string;
  /** how the fit moved since the profile last changed, with a one-line reason; absent when it did not move */
  change?: MatchChange;
  /** present only on hidden roles returned by search with includeHidden */
  hiddenReason?: NonNullable<JobMatch['hidden']>;
}

export interface FeedCtx { corpus: Job[]; tracked: Set<string>; seen: Set<string>; needsSponsorship: boolean | undefined; now?: number }

export function toFeedItem(m: JobMatch, ctx: FeedCtx): FeedItem {
  const visa = visaSignal(m.job);
  return {
    job: m.job, score: m.score, fit: m.fit, reasons: m.reasons, gaps: m.gaps,
    take: takeLine(m, visa, ctx.needsSponsorship), visa, salary: salaryView(m.job, ctx.corpus),
    tracked: ctx.tracked.has(m.job.id), unseen: !ctx.seen.has(m.job.id), bucket: dayBucket(m.job.postedAt, ctx.now),
    fitNote: m.fitNote ?? 'Your fit for this role', ...(m.change ? { change: m.change } : {}),
  };
}

/** Drop roles that cannot work for a candidate who needs sponsorship; leave "unknown" in (flagged in the take). */
export function applyVisaFilter(items: FeedItem[], profile: Pick<CandidateProfile, 'needsSponsorship'>): { items: FeedItem[]; hidden: number } {
  if (!profile.needsSponsorship) return { items, hidden: 0 };
  const kept = items.filter((i) => i.visa !== 'no_sponsor');
  return { items: kept, hidden: items.length - kept.length };
}

export interface CompanyCard {
  company: string;
  openRoles: number;
  titles: string[];
  locations: string[];
  topSkills: string[];
  medianPay: { value: number; currency: string } | null;
  bestScore: number;
  sponsors: boolean;
}

const top = (xs: string[], n: number): string[] => {
  const c = new Map<string, number>();
  for (const x of xs) c.set(x, (c.get(x) ?? 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([k]) => k);
};

export function companyCards(jobs: Job[], scoreById: Map<string, number>): CompanyCard[] {
  const by = new Map<string, Job[]>();
  for (const j of jobs) { const list = by.get(j.company); if (list) list.push(j); else by.set(j.company, [j]); }
  const cards = [...by.entries()].map(([company, js]): CompanyCard => {
    const mids = js.filter((j) => j.salaryMin && j.salaryMax).map((j) => ((j.salaryMin as number) + (j.salaryMax as number)) / 2).sort((a, b) => a - b);
    return {
      company, openRoles: js.length, titles: js.slice(0, 3).map((j) => j.title),
      locations: top(js.map((j) => j.location).filter(Boolean), 2), topSkills: top(js.flatMap((j) => j.skills), 5),
      medianPay: mids.length ? { value: pct(mids, 0.5), currency: js.find((j) => j.salaryMin)?.currency ?? 'USD' } : null,
      bestScore: Math.max(0, ...js.map((j) => scoreById.get(j.id) ?? 0)),
      sponsors: js.some((j) => visaSignal(j) === 'sponsors'),
    };
  });
  return cards.sort((a, b) => b.bestScore - a.bestScore || b.openRoles - a.openRoles || a.company.localeCompare(b.company));
}
