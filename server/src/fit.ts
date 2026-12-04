// Fit advice for one candidate and one job: a 1-5 score and a plain apply / stretch / skip, each with concrete reasons.
// The score comes from the existing matcher (matchJobs); nothing here ranks anything. What this file adds is the plain-language
// translation and the structured facts (skills, level, pay, place, dealbreaker). Deterministic, no model needed.
import type { CandidateProfile, Job, JobMatch } from '../../shared/types.ts';
import { convertPay, dealbreakerHit, levelGap, matchJobs } from './matching.ts';
import type { JobMatchOptions } from './matching.ts';
import { joinList } from './text.ts';

export type FitAdvice = 'apply' | 'stretch' | 'skip';
export interface FitResult {
  jobId: string;
  /** 1 (poor) .. 5 (excellent), from the matcher's 0..100 score */
  score: 1 | 2 | 3 | 4 | 5;
  matcherScore: number;
  advice: FitAdvice;
  /** one plain sentence a person can act on */
  headline: string;
  /** the concrete reasons: what is for you and what is against, in plain words */
  reasons: { for: string[]; against: string[] };
  facts: {
    skills: { have: string[]; missing: string[] };
    seniority: { job: string; you: string; stepsAbove: number };
    pay: { job: { min: number | null; max: number | null; currency: string } | null; yourMin: number | null; shortfallPct: number | null; stated: boolean };
    place: { jobLocation: string; jobMode: string; yourLocation: string; yourMode: string; fits: boolean };
    dealbreaker: string | null;
    hidden: JobMatch['hidden'] | null;
  };
  /** this is advice only: nothing is applied, saved or sent on your behalf */
  notice: string;
}

export const FIT_NOTICE = 'Advice only. Nothing has been applied for, saved or sent.';

/** matcher 0..100 -> 1..5, aligned with its own labels (Excellent 82, Strong 68, Good 52) and the 40 floor lists use */
export function stars(score: number): FitResult['score'] {
  return score >= 82 ? 5 : score >= 68 ? 4 : score >= 52 ? 3 : score >= 40 ? 2 : 1;
}

const money = (n: number, cur: string): string => `${cur} ${Math.round(n / 1000)}k`;

/**
 * `corpus` is the set of jobs the matcher ranks this one against (its text weighting needs more than one document); pass
 * repo.allJobs(db). The job itself is added when it is not in there (a closed role someone is tracking).
 */
export async function fitAdvice(profile: CandidateProfile, job: Job, corpus: Job[], opts: Pick<JobMatchOptions, 'embed' | 'votes' | 'learned'> = {}): Promise<FitResult> {
  const jobs = corpus.some((j) => j.id === job.id) ? corpus : [...corpus, job];
  const m = (await matchJobs(profile, jobs, { ...opts, min: 0, limit: jobs.length })).find((x) => x.job.id === job.id);
  if (!m) throw new Error('matcher returned no result for this job');

  const mine = new Set(profile.skills.map((s) => s.toLowerCase()));
  const have = job.skills.filter((s) => mine.has(s.toLowerCase()));
  const missing = job.skills.filter((s) => !mine.has(s.toLowerCase()));
  const gap = levelGap(job.seniority, profile.seniority);
  const db = dealbreakerHit(profile.dealbreakers, [job.title, job.description, job.skills.join(' ')].join('. '));
  const score = stars(m.score);

  // pay: compare in the candidate's currency, using the matcher's rough rates; only when the posting states a range
  const top = job.salaryMax ?? job.salaryMin;
  const stated = !!(job.salaryMin && job.salaryMax);
  let shortfallPct: number | null = null;
  if (top && profile.salaryMin) {
    const offer = convertPay(top, job.currency, profile.currency);
    shortfallPct = offer < profile.salaryMin ? Math.round(((profile.salaryMin - offer) / profile.salaryMin) * 100) : 0;
  }
  const place = m.breakdown.location >= 0.6;

  const forR = [...m.reasons];
  // the matcher scores 'no expectation stated' as a neutral 0.6, which its own wording calls below expectation: say nothing if none was given
  const against = m.gaps.filter((g) => profile.salaryMin != null || !/^Pay range may be below/.test(g));
  if (missing.length && !against.some((g) => /Missing from your profile/.test(g))) against.push(`Not on your profile: ${joinList(missing, 4)}`);
  if (shortfallPct && shortfallPct >= 5 && !against.some((g) => /Pay/.test(g))) against.push(`Their top pay is about ${shortfallPct}% under your minimum (${money(top!, job.currency)} vs ${money(profile.salaryMin!, profile.currency)})`);

  // advice: hard rules first (the matcher's own), then the stars, with level and missing must-haves deciding stretch vs skip
  const must = job.skills.slice(0, 3);
  const missMust = must.filter((s) => !mine.has(s.toLowerCase()));
  let advice: FitAdvice;
  if (m.hidden || db) advice = 'skip';
  else if (gap >= 2) advice = 'stretch';
  else if (score >= 4) advice = 'apply';
  else if (score === 3) advice = gap >= 1 || missMust.length > 0 ? 'stretch' : 'apply';
  else if (score === 2) advice = gap >= 1 || have.length > 0 ? 'stretch' : 'skip';
  else advice = 'skip';

  const why = (against[0] ?? forR[0] ?? '').replace(/\.$/, '');
  const headline = advice === 'apply' ? `Apply: ${forR[0] ?? 'a solid match for your profile'}.`
    : advice === 'stretch' ? `Worth a try only if you want the stretch: ${why || 'some of what they ask for is not on your profile'}.`
      : `Skip this one: ${why || 'it does not match your profile closely enough'}.`;

  return {
    jobId: job.id, score, matcherScore: m.score, advice, headline, reasons: { for: forR, against },
    facts: {
      skills: { have, missing },
      seniority: { job: job.seniority, you: profile.seniority, stepsAbove: gap },
      pay: { job: job.salaryMin || job.salaryMax ? { min: job.salaryMin, max: job.salaryMax, currency: job.currency } : null, yourMin: profile.salaryMin, shortfallPct, stated },
      place: { jobLocation: job.location, jobMode: job.remote, yourLocation: profile.location, yourMode: profile.remotePref, fits: place },
      dealbreaker: db, hidden: m.hidden ?? null,
    },
    notice: FIT_NOTICE,
  };
}
