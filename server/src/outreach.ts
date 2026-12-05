// A short, honest note a candidate can send THEMSELVES to the hiring team of a job found on a public board (where there is no
// employer account on this server to introduce them to). Built only from the candidate's own profile facts and run through the
// same fabrication checker as tailored CVs: any sentence carrying a fact the profile lacks is removed. Humpty never sends it.
import type { CandidateProfile, Job } from '../../shared/types.ts';
import { enforce, indexSource } from './tailor.check.ts';
import type { Removed } from './tailor.check.ts';
import { highlightsFor, sourceParts } from './tailor.ts';
import { joinList } from './text.ts';

export const OUTREACH_NOTICE = 'Draft only. Humpty never contacts anyone for you: copy it, check every word, and send it yourself if you want to.';

export interface OutreachDraft {
  text: string;
  /** the posting's own apply link (empty when the role has none) */
  applyUrl: string;
  /** where to look for the right person; we never look them up or contact them */
  lookupHint: string;
  /** sentences the fabrication checker removed (expected to be empty for this rule-based note) */
  removed: Removed[];
  notice: string;
}

export function outreachDraft(profile: CandidateProfile, name: string, job: Job): OutreachDraft {
  const have = new Set(profile.skills.map((s) => s.toLowerCase()));
  const matched = job.skills.filter((s) => have.has(s.toLowerCase()));
  const example = highlightsFor(profile, job)[0];
  const body = [
    `I came across the ${job.title} role at ${job.company} and I am interested in applying.`,
    [
      profile.currentTitle ? `I currently work as ${profile.currentTitle}${profile.currentCompany ? ` at ${profile.currentCompany}` : ''}.` : '',
      profile.yearsExperience > 0 ? `I have ${profile.yearsExperience} years' experience in total.` : '',
      matched.length ? `My work includes ${joinList(matched, 4)}, which the role asks for.` : '',
    ].filter(Boolean).join(' '),
    example ? `For example: ${example.replace(/\.$/, '')}.` : '',
    'Would you be open to a short conversation, or could you point me to the right person?',
  ].filter(Boolean).join('\n\n');
  const checked = enforce(body, indexSource(sourceParts(profile, name)), { title: job.title, company: job.company });
  return {
    text: `Hello ${job.company} team,\n\n${checked.text}\n\nThank you,\n${name}`,
    applyUrl: job.sourceUrl ?? job.url ?? '',
    lookupHint: `To find the right person: look at ${job.company}'s careers page or LinkedIn company page for a recruiter or the hiring manager for "${job.title}", or apply through the link and attach this note. Humpty does not look people up or contact anyone.`,
    removed: checked.removed,
    notice: OUTREACH_NOTICE,
  };
}
