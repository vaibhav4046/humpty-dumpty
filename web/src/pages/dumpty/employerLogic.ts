import type { Criterion, OutboxEmail, PipelineStage } from '../../../../shared/types';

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
  if (stage === 'intro_made' || stage === 'hired') return 'accepted';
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
export const joinLocations = (chips: string[]): string => chips.join(' or ').slice(0, 80);

/** Must-haves first, then nice-to-haves, each group keeping the server's order. */
export function orderCriteria(cs: Criterion[]): Criterion[] {
  return [...cs.filter((c) => c.must), ...cs.filter((c) => !c.must)];
}

export interface IntroContact { contact: string | null; skills: string | null }

/** The employer's intro email carries what the candidate agreed to share. Read it back so the board can show it. */
export function introContactFor(emails: OutboxEmail[], name: string): IntroContact | null {
  const want = name.trim().toLowerCase();
  if (!want) return null;
  const mail = emails.find((e) => e.kind === 'intro' && e.subject.toLowerCase().startsWith(`introduction: ${want} <>`));
  if (!mail) return null;
  const line = (label: string): string | null => mail.body.split(/\r?\n/).find((l) => l.toLowerCase().startsWith(`${label.toLowerCase()}:`))?.slice(label.length + 1).trim() || null;
  return { contact: line('Contact'), skills: line('Skills') };
}

/** Turns the server's pipeline refusals into one plain sentence. Unknown errors pass through unchanged. */
export function friendlyMoveError(msg: string): string {
  if (/hired candidate cannot move back to saved/i.test(msg)) return 'A hired person cannot go back to Saved. If it did not work out, move them to Archived instead.';
  if (/intro stages change only through the consent flow/i.test(msg)) return 'Intro stages move only when the candidate answers. You cannot set them by hand.';
  if (/withdrew/i.test(msg)) return 'This person withdrew their consent. You can only archive them.';
  if (/not in pipeline/i.test(msg)) return 'Save this person to the pipeline first.';
  return msg;
}

/** DNS TXT value and the line to put in the well-known file are the same text. */
export const WELL_KNOWN = '/.well-known/humpty-verify.txt';

export function describeClaimMiss(domain: string): string {
  return `We looked for the line in a DNS TXT record on ${domain} and in https://${domain}${WELL_KNOWN} and found neither. DNS changes can take from a few minutes to a few hours to show up. Check the value matches exactly, then try again.`;
}

// ---------- remembered companies (the server has no "my companies" list yet) ----------

export interface SavedCompany { id: string; name: string; domain: string }
const KEY = (userId: string): string => `hd.employer.companies.${userId}`;
type Store = Pick<Storage, 'getItem' | 'setItem'>;

export function loadCompanies(userId: string, store: Store): SavedCompany[] {
  try {
    const raw = JSON.parse(store.getItem(KEY(userId)) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((c): c is SavedCompany => !!c && typeof (c as SavedCompany).id === 'string' && typeof (c as SavedCompany).domain === 'string').slice(0, 20);
  } catch { return []; }
}

export function saveCompany(userId: string, store: Store, c: SavedCompany): SavedCompany[] {
  const next = [c, ...loadCompanies(userId, store).filter((x) => x.id !== c.id)].slice(0, 20);
  try { store.setItem(KEY(userId), JSON.stringify(next)); } catch { /* private mode: the list lives for this visit only */ }
  return next;
}
