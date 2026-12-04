import type { Decision, FedIntro, FedIntroStatus } from '../../api.trust';

const KIND_TITLE: Record<string, string> = {
  'match.scored': 'Jobs were ranked for you',
  'shortlist.produced': 'You were placed on an employer shortlist',
  'intro.requested': 'An employer asked to meet you',
  'intro.answered': 'You answered an introduction',
  'intro.withdrawn': 'You withdrew an introduction',
  'federated.shortlist.produced': 'You were placed on a shortlist on another server',
  'federated.intro.requested': 'An introduction was requested through another server',
  'federated.intro.received': 'A request arrived from another server',
  'federated.intro.answered': 'An introduction from another server was answered',
  'override.job_vote': 'You voted on a job',
};

const asText = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

export interface DecisionView {
  id: number; title: string; /** true = the software scored or ranked; false = a person chose */ automated: boolean; when: string;
  facts: string[]; reasons: string[]; howToOverride: string;
}

/** Turns one audit row into plain-language lines. Unknown kinds fall back to the raw kind so nothing is hidden. */
export function describeDecision(d: Decision): DecisionView {
  const o = d.outcome;
  const i = d.inputs;
  const facts: string[] = [];
  const score = asText(o.score ?? o.topScore);
  const fit = asText(o.fit ?? o.topFit);
  if (fit) facts.push(`Fit: ${fit}${score ? ` (score ${score})` : ''}`);
  else if (score) facts.push(`Score ${score}`);
  const rank = asText(i.rank);
  if (rank) facts.push(`Rank ${rank} of ${asText(i.of) || '?'}`);
  const shown = asText(i.shown);
  if (shown) facts.push(`${shown} roles ranked`);
  const status = asText(o.status);
  if (status) facts.push(`Status: ${status}`);
  if (typeof o.vote === 'number') facts.push(o.vote > 0 ? 'Vote: up' : o.vote < 0 ? 'Vote: down' : 'Vote cleared');
  const host = asText(i.fromHost ?? i.home);
  if (host) facts.push(`Other server: ${host}`);
  return {
    id: d.id, title: KIND_TITLE[d.kind] ?? d.kind, automated: d.automated, when: d.ts,
    facts, reasons: d.reasons, howToOverride: d.howToOverride ?? '',
  };
}

export const INTRO_STATUS_LABEL: Record<FedIntroStatus, string> = {
  requested: 'waiting for you', accepted: 'you said yes', declined: 'you said not now', pending: 'sending', failed: 'not delivered',
};
export const INTRO_STATUS_TONE: Record<FedIntroStatus, 'warn' | 'good' | 'neutral' | 'bad'> = {
  requested: 'warn', accepted: 'good', declined: 'neutral', pending: 'neutral', failed: 'bad',
};

/** Waiting requests first (they need an answer), then newest first. */
export function sortIntros(list: FedIntro[]): FedIntro[] {
  const rank = (s: FedIntroStatus): number => (s === 'requested' ? 0 : 1);
  return [...list].sort((a, b) => rank(a.status) - rank(b.status) || b.createdAt.localeCompare(a.createdAt));
}

/** The sentence under an answered request: what actually happened to the answer, since delivery to the other server can lag. */
export function answerNote(i: FedIntro): string {
  if (i.status === 'requested') return 'Nothing about you has been shared. Your name and email go only if you say yes.';
  if (i.status === 'declined') return i.answerDelivered === false ? 'You declined. Nothing was shared. The other server has not been told yet; it will be retried.' : 'You declined. Nothing was shared.';
  if (i.status === 'accepted') return i.answerDelivered === false ? 'You said yes. Your contact details have not reached the other server yet; they are retried automatically.' : 'You said yes. Your name and email were sent to the employer.';
  return '';
}
