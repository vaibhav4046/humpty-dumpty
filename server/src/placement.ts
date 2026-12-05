// Work mode and place, kept apart so a person who accepts "remote or hybrid" is never told a hybrid role is "not your preference",
// and "Manchester is outside your area" is a different statement from "hybrid". Pure functions.
import type { RemotePref } from '../../shared/types.ts';

type Mode = Exclude<RemotePref, 'any'>;
const OFFICE: Record<Mode, number> = { remote: 0, hybrid: 1, onsite: 2 };

export interface Want { location: string; remote: RemotePref; modes?: RemotePref[]; locations?: string[] }
export type ModeFit = 'ok' | 'partial' | 'no';
export type AreaFit = 'in' | 'out' | 'unknown';

/** The work modes a person accepts: 'any' when they have no preference, else one or more modes. */
export function acceptedModes(w: Pick<Want, 'remote' | 'modes'>): Mode[] | 'any' {
  const m = (w.modes ?? []).filter((x): x is Mode => x !== 'any');
  if (m.length) return m;
  return w.remote === 'any' ? 'any' : [w.remote];
}

export function modeFit(accepted: Mode[] | 'any', offer: RemotePref): ModeFit {
  if (accepted === 'any' || offer === 'any' || accepted.includes(offer)) return 'ok';
  const o = OFFICE[offer];
  const offs = accepted.map((a) => OFFICE[a]);
  const lo = Math.min(...offs);
  const hi = Math.max(...offs);
  if (o > hi) return hi === 0 || o - hi >= 2 ? 'no' : 'partial';
  if (o < lo) return lo - o >= 2 ? 'partial' : 'ok';
  return 'ok';
}

export const areasOf = (w: Pick<Want, 'location' | 'locations'>): string[] =>
  [...new Set([w.location, ...(w.locations ?? [])]
    .flatMap((s) => (s ?? '').split(/\s*(?:,|;|\/|&|\bor\b|\band\b)\s*/i))
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length >= 2))];

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const areaRes = new Map<string, RegExp>();
const areaRe = (a: string): RegExp => {
  let re = areaRes.get(a);
  if (!re) {
    if (areaRes.size >= 500) areaRes.clear();
    areaRes.set(a, (re = new RegExp(`(?:^|[^a-z])${esc(a)}(?:$|[^a-z])`, 'i')));
  }
  return re;
};

export function areaFit(areas: string[], offerLocation: string): AreaFit {
  if (!areas.length || !offerLocation) return 'unknown';
  return areas.some((a) => areaRe(a).test(offerLocation)) ? 'in' : 'out';
}

export interface PlaceFit { score: number; mode: ModeFit; area: AreaFit; accepted: Mode[] | 'any' }

/** 0..1 combined score plus the two separate verdicts the UI words differently. Pass areasOf(want) when scoring many offers. */
export function placeFit(want: Want, offer: { location: string; remote: RemotePref }, areas = areasOf(want)): PlaceFit {
  const accepted = acceptedModes(want);
  const mode = modeFit(accepted, offer.remote);
  const area = areaFit(areas, offer.location);
  const sameCity = area === 'in';
  let score: number;
  if (offer.remote === 'remote') {
    const sameRegion = /remote \((uk|europe|emea|global)\)/i.test(offer.location) || /global/i.test(offer.location);
    score = mode === 'ok' ? (sameRegion || sameCity ? 1 : 0.85) : sameCity ? 0.8 : 0.5;
  } else if (mode === 'ok') score = sameCity ? 1 : accepted === 'any' ? 0.4 : 0.2;
  else if (mode === 'partial') score = sameCity ? 0.6 : 0.15;
  else score = sameCity ? 0.4 : 0.1;
  return { score, mode, area, accepted };
}

const MODE_WORD: Record<RemotePref, string> = { remote: 'remote', hybrid: 'hybrid', onsite: 'on-site', any: 'flexible' };
export const modeWord = (m: RemotePref): string => MODE_WORD[m];
export const acceptedText = (a: Mode[] | 'any'): string => (a === 'any' ? 'any work mode' : a.map(modeWord).join(' or '));
