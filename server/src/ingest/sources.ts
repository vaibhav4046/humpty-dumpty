// Leaf module (no imports of repo/db/config) so repo.ts, the scanner and the public routes can all share it.
import type { Job } from '../../../shared/types.ts';

export type SourceClass = 'ats' | 'aggregator' | 'company' | 'seed' | 'other';

/** Provider ids as used in `provider:token` board specs and in `Job.source`. */
export const ATS_LABEL: Record<string, string> = {
  greenhouse: 'Greenhouse', lever: 'Lever', 'lever-eu': 'Lever (EU)', ashby: 'Ashby', smartrecruiters: 'SmartRecruiters',
  recruitee: 'Recruitee', teamtailor: 'Teamtailor', personio: 'Personio', workable: 'Workable',
};

/** Aggregators: terms forbid or do not clearly allow passing their listings on, so they never reach public pages. */
export const AGGREGATOR_LABEL: Record<string, string> = { remotive: 'Remotive', arbeitnow: 'Arbeitnow', jobicy: 'Jobicy', himalayas: 'Himalayas' };

export function sourceClass(source: string): SourceClass {
  if (source === 'seed') return 'seed';
  if (source === 'company') return 'company';
  if (source in AGGREGATOR_LABEL) return 'aggregator';
  if (source.split(':')[0] in ATS_LABEL) return 'ats';
  return 'other';
}

/** Employer-origin sources are the only ones a guest may see and the ones that win a duplicate. */
export const isEmployerSource = (source: string): boolean => ['ats', 'company'].includes(sourceClass(source));

export function sourceLabel(source: string): string {
  const [provider, token] = source.split(':');
  if (source in AGGREGATOR_LABEL) return AGGREGATOR_LABEL[source];
  if (provider in ATS_LABEL) return token ? `${ATS_LABEL[provider]} (${token})` : ATS_LABEL[provider];
  if (source === 'company') return 'Listed directly by the employer';
  if (source === 'seed') return 'Fictional demo data';
  return source;
}

const LEGAL_SUFFIX = /\b(inc|incorporated|ltd|limited|llc|plc|gmbh|ag|bv|sa|sas|srl|corp|corporation|co|company|group|holdings|technologies|technology)\b/g;
const norm = (s: string): string => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

function placeKey(location: string, remote: string): string {
  const first = location.replace(/\(.*?\)/g, ' ').split(/[,;/|-]/)[0] ?? '';
  const n = norm(first);
  if (!n || /^(remote|anywhere|worldwide|global|work from home|distributed)$/.test(n)) return remote === 'remote' || !n ? 'remote' : n;
  return n;
}

/** Same company + title + place = same role, whichever feed it came from. Null when there is not enough to compare. */
export function dedupeKey(j: Pick<Job, 'company' | 'title' | 'location' | 'remote'>): string | null {
  const company = norm(j.company).replace(LEGAL_SUFFIX, ' ').replace(/\s+/g, ' ').trim();
  const title = norm(j.title);
  if (!company || !title) return null;
  return `${company}|${title}|${placeKey(j.location, j.remote)}`;
}

/** Lower is better. The employer's own ATS wins over a direct listing, which wins over any aggregator. */
export const sourceRank = (source: string): number => ({ ats: 0, company: 1, other: 2, aggregator: 3, seed: 4 })[sourceClass(source)];
