import type { Criterion, PipelineStage } from '../../../../shared/types';

// Pure helpers for the employer screens (kept out of the components so they are unit-tested).

export type ConsentState = 'requested' | 'accepted' | 'declined' | 'withdrawn';

export const CONSENT_LABEL: Record<ConsentState, string> = {
  requested: 'Waiting for their yes',
  accepted: 'They said yes',
  declined: 'They said no',
  withdrawn: 'They withdrew',
};

/** The candidate's consent state, read from the pipeline stage. A decline archives the entry with a fixed note. */
export function consentState(stage: PipelineStage | 'new', note: string): ConsentState | null {
  if (stage === 'intro_requested') return 'requested';
  if (stage === 'intro_made' || stage === 'screen' || stage === 'interview' || stage === 'offer' || stage === 'hired') return 'accepted';
  if (stage === 'withdrawn') return 'withdrawn';
  if (stage === 'archived' && /candidate declined intro/i.test(note)) return 'declined';
  return null;
}

/** A hired person must have said yes first, but a hired card can also come from a direct apply: only claim consent we can see. */
export const consentTone = (s: ConsentState): 'warn' | 'good' | 'bad' | 'neutral' => (s === 'requested' ? 'warn' : s === 'accepted' ? 'good' : s === 'declined' ? 'bad' : 'neutral');

/** https only, a real host, no credentials: the same shape the server enforces for the scheduling link. */
export function checkHttpsUrl(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (v.length > 300) return 'The link is too long (300 characters at most).';
  let u: URL;
  try { u = new URL(v); } catch { return 'That does not look like a web address.'; }
  if (u.protocol !== 'https:') return 'The link must start with https://';
  if (u.username || u.password) return 'Leave the username and password out of the link.';
  if (!u.hostname.includes('.')) return 'Use a public web address, like https://cal.example.com/you.';
  return null;
}

const SPLIT = /\s+or\s+|\s*[,;/]\s*/i;

/** "Leeds or Manchester" -> ["Leeds", "Manchester"]. The location string is the one source of truth the server scores. */
export function locationChips(location: string): string[] {
  const seen = new Set<string>();
  return location.split(SPLIT).map((s) => s.trim()).filter((s) => {
    if (!s || seen.has(s.toLowerCase())) return false;
    seen.add(s.toLowerCase());
    return true;
  });
}
/** The saved list when the brief has one, otherwise the older single string split into places. */
export const briefLocations = (b: { location: string; locations?: string[] }): string[] => (b.locations?.length ? locationChips(b.locations.join(', ')) : locationChips(b.location));

/** Must-haves first, then nice-to-haves, each group keeping the server's order. */
export function orderCriteria(cs: Criterion[]): Criterion[] {
  return [...cs.filter((c) => c.must), ...cs.filter((c) => !c.must)];
}

/** Turns the server's pipeline refusals into one plain sentence. Unknown errors pass through unchanged. */
export function friendlyMoveError(msg: string): string {
  if (/hired candidate cannot move back to saved/i.test(msg)) return 'A hired person cannot go back to Saved. If it did not work out, move them to Archived instead.';
  if (/intro stages change only through the consent flow/i.test(msg)) return 'Intro stages move only when the candidate answers. You cannot set them by hand.';
  if (/withdrew/i.test(msg)) return 'This person withdrew their consent. You can only archive them.';
  if (/not in pipeline/i.test(msg)) return 'Save this person to the pipeline first.';
  if (/without the candidate saying yes/i.test(msg)) return 'Screen, interview, offer and hired come after the candidate says yes to an introduction.';
  if (/hire someone from/i.test(msg)) return 'Move them back into screen, interview or offer before marking them hired.';
  if (/verify your company/i.test(msg)) return 'Verify your company first: claim its domain under Bring your roles, then create the role for that company. Demo candidates work without it.';
  return msg;
}

/** DNS TXT value and the line to put in the well-known file are the same text. */
export const WELL_KNOWN = '/.well-known/humpty-verify.txt';

export function describeClaimMiss(domain: string): string {
  return `We looked for the line in a DNS TXT record on ${domain} and in https://${domain}${WELL_KNOWN} and found neither. DNS changes can take from a few minutes to a few hours to show up. Check the value matches exactly, then try again.`;
}

/** The server's own sentence when it has one (a DNS timeout, say), otherwise the plain "found neither" explanation. */
export const claimMissText = (domain: string, note?: string | null): string => note?.trim() || describeClaimMiss(domain);

/** Board preview rows: the newer `roles` (with a location each), or the older bare `titles`. */
export function detectedRoles(d: { titles: string[]; roles?: Array<{ title: string; location?: string | null }> }): Array<{ title: string; location: string }> {
  return d.roles?.length ? d.roles.map((r) => ({ title: r.title, location: r.location?.trim() ?? '' })) : d.titles.map((title) => ({ title, location: '' }));
}

/** "greenhouse:acme" -> { provider, token }. */
export function splitBoardId(id: string): { provider: string; token: string } | null {
  const i = id.indexOf(':');
  return i > 0 && i < id.length - 1 ? { provider: id.slice(0, i), token: id.slice(i + 1) } : null;
}

// ---------- companies remembered by older versions (the list now comes from GET /api/dumpty/companies) ----------

export interface SavedCompany { id: string; name: string; domain: string }
export const COMPANIES_KEY = (userId: string): string => `hd.employer.companies.${userId}`;
const KEY = COMPANIES_KEY;
type Store = Pick<Storage, 'getItem'>;

/** Read-only fallback for when the companies endpoint fails. Nothing writes this key any more. */
export function loadCompanies(userId: string, store: Store): SavedCompany[] {
  try {
    const raw = JSON.parse(store.getItem(KEY(userId)) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((c): c is SavedCompany => !!c && typeof (c as SavedCompany).id === 'string' && typeof (c as SavedCompany).domain === 'string').slice(0, 20);
  } catch { return []; }
}

export const STAGE_NAME: Record<PipelineStage, string> = {
  saved: 'Saved', intro_requested: 'Intro requested', intro_made: 'Intro made', screen: 'Screen', interview: 'Interview', offer: 'Offer', hired: 'Hired', archived: 'Archived', withdrawn: 'Withdrawn',
};

/** GET /api/dumpty/roles/:id/funnel */
export interface FunnelData { reached: Record<string, number>; current: Record<string, number>; conversion: Array<{ from: PipelineStage; to: PipelineStage; pct: number | null }>; medianDaysIntroToHire: number | null; hires: number; total: number }

/** One row per funnel step after the first: how many reached it and what share of the step before. */
export function funnelSteps(f: FunnelData): Array<{ stage: PipelineStage; label: string; reached: number; pct: number | null }> {
  return f.conversion.map((c) => ({ stage: c.to, label: STAGE_NAME[c.to], reached: f.reached[c.to] ?? 0, pct: c.pct }));
}

/** "4.5 days", "1 day", or a dash before the first hire. */
export const daysText = (d: number | null): string => (d === null ? '—' : `${d} ${d === 1 ? 'day' : 'days'}`);
