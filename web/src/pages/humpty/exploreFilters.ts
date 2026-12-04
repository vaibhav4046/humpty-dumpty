// Explore filters <-> URL search params <-> GET /api/humpty/jobs query. Pure so it can be tested.
import type { MatchChange } from '../../../../shared/types';
import type { HiddenKey, HiddenReasons } from '../../api.candidate';

export type RemoteFilter = '' | 'remote' | 'hybrid' | 'onsite';
export type SortKey = 'match' | 'recent' | 'pay';
export const SENIORITIES = ['junior', 'mid', 'senior', 'staff', 'lead'] as const;
export const REMOTE_FILTERS: RemoteFilter[] = ['remote', 'hybrid', 'onsite'];

/** Source chips. `values` are the API `source` values (exact or "name:" prefix). */
export const SOURCE_GROUPS = [
  { id: 'employers', label: 'Listed by employers', values: ['company'] },
  { id: 'remotive', label: 'Remotive', values: ['remotive'] },
  { id: 'arbeitnow', label: 'Arbeitnow', values: ['arbeitnow'] },
  { id: 'jobicy', label: 'Jobicy', values: ['jobicy'] },
  { id: 'boards', label: 'Company career pages', values: ['greenhouse', 'lever', 'lever-eu', 'ashby', 'smartrecruiters', 'recruitee', 'teamtailor', 'personio'] },
  { id: 'demo', label: 'Demo', values: ['seed'] },
] as const;

export interface Filters {
  q: string;
  location: string;
  remote: RemoteFilter;
  minSalary: string;
  seniority: string[];
  source: string[];
  sort: SortKey;
}

export const EMPTY_FILTERS: Filters = { q: '', location: '', remote: '', minSalary: '', seniority: [], source: [], sort: 'match' };

const csv = (s: string | null): string[] => (s ?? '').split(',').map((x) => x.trim()).filter(Boolean);

export function filtersFromParams(sp: URLSearchParams): Filters {
  const remote = sp.get('remote');
  const sort = sp.get('sort');
  const min = sp.get('min') ?? '';
  return {
    q: (sp.get('q') ?? '').slice(0, 120),
    location: (sp.get('loc') ?? '').slice(0, 80),
    remote: (REMOTE_FILTERS as string[]).includes(remote ?? '') ? (remote as RemoteFilter) : '',
    minSalary: /^\d{1,8}$/.test(min) ? min : '',
    seniority: csv(sp.get('lvl')).filter((s) => (SENIORITIES as readonly string[]).includes(s)),
    source: csv(sp.get('src')).filter((s) => SOURCE_GROUPS.some((g) => g.id === s)),
    sort: sort === 'recent' || sort === 'pay' ? sort : 'match',
  };
}

/** Only non-default values, so the URL stays short and shareable. null deletes the param. */
export function filtersToParams(f: Filters): Record<'q' | 'loc' | 'remote' | 'min' | 'lvl' | 'src' | 'sort', string | null> {
  return {
    q: f.q.trim() || null, loc: f.location.trim() || null, remote: f.remote || null, min: f.minSalary || null,
    lvl: f.seniority.join(',') || null, src: f.source.join(',') || null, sort: f.sort === 'match' ? null : f.sort,
  };
}

/** Query object for the API. Empty values are dropped by toQuery. */
export function filtersToQuery(f: Filters, extra: Record<string, string | number | boolean> = {}): Record<string, string | number | boolean | undefined> {
  const values = f.source.flatMap((id) => SOURCE_GROUPS.find((g) => g.id === id)?.values ?? []);
  return {
    q: f.q.trim() || undefined, location: f.location.trim() || undefined, remote: f.remote || undefined,
    minSalary: f.minSalary || undefined, seniority: f.seniority.join(',') || undefined, source: values.join(',') || undefined,
    sort: f.sort, limit: 100, ...extra,
  };
}

export function activeFilterCount(f: Filters): number {
  return [f.q.trim(), f.location.trim(), f.remote, f.minSalary, f.seniority.length ? 'x' : '', f.source.length ? 'x' : ''].filter(Boolean).length;
}

const HIDDEN_ORDER: Array<[HiddenKey, string]> = [
  ['visa', 'visa'], ['dealbreaker', 'dealbreakers'], ['seniority', 'below your level'], ['unrelated', 'different field'], ['passed', 'you passed'], ['closed', 'closed'],
];
export const hiddenTotal = (r: HiddenReasons): number => HIDDEN_ORDER.reduce((n, [k]) => n + (r[k] ?? 0), 0);

/** "5 roles hidden: visa 3, dealbreakers 2" (zeros omitted); '' when nothing is hidden. */
export function hiddenSummary(r: HiddenReasons): string {
  const total = hiddenTotal(r);
  if (!total) return '';
  const parts = HIDDEN_ORDER.filter(([k]) => (r[k] ?? 0) > 0).map(([k, label]) => `${label} ${r[k]}`);
  return `${total} ${total === 1 ? 'role' : 'roles'} hidden: ${parts.join(', ')}`;
}

export const HIDDEN_WHY: Record<HiddenKey, string> = {
  visa: 'You said you need visa sponsorship and the post says it does not sponsor.',
  dealbreaker: 'It mentions one of your own dealbreakers.',
  seniority: 'It asks for a level well below yours.',
  unrelated: 'It is a different kind of work from yours.',
  passed: 'You passed on it.',
  closed: 'The listing has closed.',
};

/** "Moved up 7 (was Strong, 73%). Because you added Playwright to your skills." */
export function changeLine(c: MatchChange): string {
  const dir = c.delta > 0 ? `Moved up ${c.delta}` : c.delta < 0 ? `Moved down ${Math.abs(c.delta)}` : 'Score unchanged';
  const was = `was ${c.previousFit}, ${Math.round(c.previousScore)}%`;
  return `${dir} (${was}). ${c.reason}`;
}

export function formatDay(iso: string | undefined): string {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
}
