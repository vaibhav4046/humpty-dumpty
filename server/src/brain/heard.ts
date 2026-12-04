// "I understood: ..." — a plain diff between two profiles, in the shape the web shows (HeardChange in shared/types.ts).
import type { CandidateProfile, HeardChange } from '../../../shared/types.ts';

const OPENNESS: Record<string, string> = { active: 'actively looking', passive: 'open to the right thing', not_looking: 'not looking' };
const q = (s: string): string => `'${s}'`;
const quoted = (l: string[]): string => l.map(q).join(' and ');

export function payText(p: Pick<CandidateProfile, 'salaryMin' | 'salaryMax' | 'currency' | 'salaryDeclined'>): string | null {
  const f = (n: number): string => n.toLocaleString('en-GB');
  if (p.salaryMin != null && p.salaryMax != null) return `${p.currency} ${f(p.salaryMin)} to ${f(p.salaryMax)}`;
  if (p.salaryMin != null) return `${p.currency} ${f(p.salaryMin)}+`;
  if (p.salaryMax != null) return `up to ${p.currency} ${f(p.salaryMax)}`;
  return p.salaryDeclined ? 'prefer not to say' : null;
}

const workMode = (p: CandidateProfile): string | null => (p.remoteModes?.length ? p.remoteModes.join(' or ') : p.remotePref === 'any' ? null : p.remotePref);

function listChange(field: 'skills' | 'goals' | 'dealbreakers', label: string, before: string[], after: string[]): HeardChange | null {
  const added = after.filter((x) => !before.includes(x));
  const removed = before.filter((x) => !after.includes(x));
  if (!added.length && !removed.length) return null;
  let text: string;
  if (field === 'goals' && added.length && removed.length && !before.some((b) => after.includes(b))) text = `Changed your goals from ${quoted(removed)} to ${quoted(added)}.`;
  else text = [added.length ? `Added ${quoted(added)} to your ${field}.` : '', removed.length ? `Removed ${quoted(removed)} from your ${field}.` : ''].filter(Boolean).join(' ');
  return { field, label, before, after, text };
}

function scalar(field: string, label: string, noun: string, before: string | number | null, after: string | number | null, show: (v: string | number) => string = String): HeardChange | null {
  const b = before === '' || before === 0 ? null : before;
  const a = after === '' || after === 0 ? null : after;
  if (b === a) return null;
  const text = a == null ? `Cleared your ${noun}.` : b == null ? `Set your ${noun} to ${show(a)}.` : `Changed your ${noun} from ${show(b)} to ${show(a)}.`;
  return { field, label, before: b, after: a, text };
}

/** Everything that differs between two profiles that a person would care about hearing back. */
export function diffProfile(before: CandidateProfile, after: CandidateProfile): HeardChange[] {
  const out: Array<HeardChange | null> = [
    scalar('currentTitle', 'Title', 'job title', before.currentTitle, after.currentTitle),
    scalar('currentCompany', 'Company', 'company', before.currentCompany, after.currentCompany),
    scalar('yearsExperience', 'Years', 'years of experience', before.yearsExperience, after.yearsExperience, (v) => `${v} years`),
    listChange('skills', 'Skills', before.skills, after.skills),
    listChange('goals', 'Goals', before.goals, after.goals),
    listChange('dealbreakers', 'Dealbreakers', before.dealbreakers, after.dealbreakers),
    scalar('location', 'Location', 'location', before.location, after.location),
    scalar(after.remoteModes?.length || before.remoteModes?.length ? 'remoteModes' : 'remotePref', 'Work mode', 'work mode', workMode(before), workMode(after)),
    scalar('salary', 'Pay', 'pay', payText(before), payText(after), (v) => (v === 'prefer not to say' ? 'private (prefer not to say)' : String(v))),
    scalar('openness', 'Openness', 'openness', before.opennessKnown ? before.openness : null, after.opennessKnown ? after.openness : null, (v) => OPENNESS[String(v)] ?? String(v)),
  ];
  if (before.needsSponsorship !== after.needsSponsorship) {
    const nv = after.needsSponsorship;
    out.push({ field: 'needsSponsorship', label: 'Visa', before: before.needsSponsorship ?? null, after: nv ?? null, text: nv == null ? 'Cleared your visa need.' : nv ? 'Noted that you need visa sponsorship.' : 'Noted that you do not need visa sponsorship.' });
  }
  const lead = (after.leadsPeople ?? 0) !== (before.leadsPeople ?? 0) || (after.mentorsPeople ?? 0) !== (before.mentorsPeople ?? 0);
  if (lead) {
    const bits = [after.leadsPeople ? `led a team of ${after.leadsPeople}` : '', after.mentorsPeople ? `mentored ${after.mentorsPeople} people` : ''].filter(Boolean).join(' and ');
    out.push({ field: 'leadership', label: 'Leadership', before: before.leadsPeople ?? null, after: after.leadsPeople ?? null, text: `Noted that you ${bits}.` });
  }
  return out.filter((c): c is HeardChange => c !== null);
}
