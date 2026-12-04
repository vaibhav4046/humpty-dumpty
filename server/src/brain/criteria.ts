// Turn pasted job-description text into atomic must-have / nice-to-have criteria and a list of locations. Pure.
import type { Criterion } from '../../../shared/types.ts';
import { extractLocations, extractSkills } from '../skills.ts';
import { hash32, sentenceCase } from '../text.ts';

const NICE_CUE = /\b(?:nice[- ]to[- ]haves?|nice to see|bonus(?: points)?|a plus|plus if|would be a plus|desirable|preferred|ideally|great if|extra points|good to have)\b/i;
const MUST_CUE = /\b(?:must[- ]haves?|musts?|required|requirements?|essential|mandatory|non-negotiable|needs?|needed|looking for|seeking|we want|should have|you(?:'ll| will)? (?:have|bring)|you have)\b/i;
const HEAD_MUST = /^(?:#+\s*)?(?:the )?(?:must[- ]haves?|requirements?|required|essential|what you(?:'ll| will)? need|what we(?:'re| are) looking for|you have|about you)\W*$/i;
const HEAD_NICE = /^(?:#+\s*)?(?:the )?(?:nice[- ]to[- ]haves?|bonus(?: points)?|pluses|plus|desirable|preferred|extras?)\W*$/i;
const HEAD_SKIP = /^(?:#+\s*)?(?:responsibilities|what you(?:'ll| will) do|about (?:us|the role|the company)|benefits|perks|we offer|the role|our stack|how to apply|salary|location)\W*$/i;
const BULLET = /^\s*(?:[-*•·]|\d+[.)])\s+(.{2,200})$/;
const NOT_CRITERION = /\b(?:benefits?|pension|holiday|perks|salary|equity|apply|about us|we offer)\b/i;

const ROLE_NOUN = /^(?!.*\b(?:led|managed|mentored|built|scaled|shipped|designed|ran|owned|coached)\b)(?:(?:a|an|the|our)\s+)?(?:[a-z/&-]+\s+){0,3}(?:engineers?|developers?|designers?|managers?|scientists?|analysts?|architects?|marketers?|directors?|specialists?|recruiters?|leads?|candidates?|people|hires?)$/i;
const LEVEL_ONLY = /^(?:senior|junior|staff|principal|lead|mid(?:-level)?|experienced|founding)$/i;

const PAY_ATOM = /(?:[£$€]\s*\d|\b\d[\d,.]*\s*k\b|\b(?:up to|salary|paying|pays?|budget|ote)\b.*\d|\b\d[\d,]{4,}\b)/i;
const WHERE_WORDS = /\b(?:remote|hybrid|on-?site|onsite|uk|us|usa|eu|europe|emea|anywhere|office|based|in|or|and|either|the|from|within|city|timezones?|only)\b|[\s,/&.-]/gi;
/** pay and place are brief fields, not requirements: they must never become a must-have that caps every candidate */
function isPayOrPlace(atom: string): boolean {
  if (PAY_ATOM.test(atom)) return true;
  let left = atom;
  for (const c of extractLocations(atom)) left = left.replace(new RegExp(c, 'i'), '');
  return extractLocations(atom).length > 0 || /\b(?:remote|hybrid)\b/i.test(atom) ? left.replace(WHERE_WORDS, '') === '' : false;
}

const skillLike = (x: string): boolean => x.split(/\s+/).length <= 3 && extractSkills(x).length > 0;

/** "TypeScript and React" -> two; "design and build APIs" stays one */
function splitAnd(part: string): string[] {
  const pieces = part.split(/\s+(?:and|&)\s+/i);
  if (pieces.length === 1) return pieces;
  const out: string[] = [];
  let cur = pieces[0];
  for (const next of pieces.slice(1)) {
    if (skillLike(cur) || skillLike(next)) { out.push(cur); cur = next; } else cur = `${cur} and ${next}`;
  }
  out.push(cur);
  return out;
}

const LEAD_IN = [
  /^(?:we(?:'re| are)? )?(?:need|want|seek|are looking for|looking for|seeking)\s+/i,
  /^(?:a|an|the|our)\s+/i,
  /^(?:someone|somebody|a person|people)\s*/i,
  /^(?:(?:senior|junior|staff|principal|lead|mid(?:-level)?|experienced)\s*)+(?=with\b|who\b|that\b|,|$)/i,
  /^(?:with|who\s+(?:has|have|is|are|can)|who|that\s+(?:has|have)|that|has|have|having|is|are)\s+/i,
  /^[,:;\-–\s]+/,
];
function stripLeadIn(s: string): string {
  let cur = s.trim();
  for (let i = 0; i < 6; i++) {
    const before = cur;
    for (const re of LEAD_IN) cur = cur.replace(re, '');
    if (cur === before) break;
  }
  return cur.trim();
}

function atoms(segment: string): string[] {
  const seg = stripLeadIn(segment.trim().replace(/[.;:]+$/, ''));
  const out: string[] = [];
  for (const chunk of seg.split(/\s*,\s*(?:and\s+|or\s+)?/i)) {
    for (const piece of splitAnd(chunk)) {
      const p = stripLeadIn(piece).replace(/[.;,]+$/, '').trim();
      if (p.length < 2 || (p.length < 3 && !skillLike(p)) || ROLE_NOUN.test(p) || LEVEL_ONLY.test(p) || isPayOrPlace(p)) continue;
      out.push(p);
    }
  }
  return out;
}

function labelOf(atom: string): string {
  const sk = extractSkills(atom);
  if (sk.length === 1 && atom.split(/\s+/).length <= 3 && !/\b(?:years?|experience|led|built|scaled|knowledge|strong|hands)\b/i.test(atom)) return `Experience with ${sk[0]}`;
  return sentenceCase(atom.replace(/\s+/g, ' ').slice(0, 90));
}

interface Seg { text: string; must: boolean | null; weight: number }

/** one line or sentence -> the requirement text after its cue, and whether it is a must or a nice-to-have */
function segmentOf(sentence: string, state: 'must' | 'nice' | 'none'): Seg | null {
  const nice = sentence.match(NICE_CUE);
  const must = sentence.match(MUST_CUE);
  const hit = nice && (!must || (nice.index ?? 0) <= (must.index ?? 0)) ? { m: nice, must: false } : must ? { m: must, must: true } : null;
  if (hit) {
    const at = (hit.m.index ?? 0) + hit.m[0].length;
    let rest = sentence.slice(at).replace(/^[\s:–-]+/, '');
    if (rest.replace(/\W/g, '').length < 3) rest = sentence.slice(0, hit.m.index).replace(/\s+(?:is|are)\s*$/i, '');
    return { text: rest, must: hit.must, weight: hit.must ? 5 : 2 };
  }
  if (state === 'must') return { text: sentence, must: true, weight: 5 };
  if (state === 'nice') return { text: sentence, must: false, weight: 2 };
  return null;
}

export function criteriaFromText(text: string): Criterion[] {
  const out: Criterion[] = [];
  const add = (label: string, must: boolean, weight: number): void => {
    if (label.length < 4 || out.some((c) => c.label.toLowerCase() === label.toLowerCase())) return;
    out.push({ id: `c_${hash32(label).toString(36)}`, label, weight, must });
  };
  let state: 'must' | 'nice' | 'none' | 'skip' = 'none';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (HEAD_MUST.test(line)) { state = 'must'; continue; }
    if (HEAD_NICE.test(line)) { state = 'nice'; continue; }
    if (HEAD_SKIP.test(line)) { state = 'skip'; continue; }
    const bullet = line.match(BULLET);
    if (bullet) {
      if (state === 'skip' || (NOT_CRITERION.test(bullet[1]) && !/experience/i.test(bullet[1]))) continue;
      const seg = segmentOf(bullet[1], state) ?? { text: bullet[1], must: false, weight: 3 };
      for (const a of atoms(seg.text)) add(labelOf(a), !!seg.must, seg.weight);
      continue;
    }
    if (state === 'skip') continue;
    for (const sentence of line.split(/(?<=[.!?;])\s+/)) {
      const seg = segmentOf(sentence, state);
      if (!seg) continue;
      for (const a of atoms(seg.text)) add(labelOf(a), !!seg.must, seg.weight);
    }
  }
  const yrs = text.match(/(\d{1,2})\+?\s*years?[^.\n]{0,60}/i);
  if (yrs && !out.some((c) => /\byears?\b/i.test(c.label))) add(sentenceCase(yrs[0].trim().replace(/[.;,]+$/, '')), false, 2);
  return out.slice(0, 10);
}

const WHERE_CUE = /\b(?:based|located|location|office|on-?site|hybrid|remote|work(?:ing)? from|join us in|we are in|we're in)\b/i;

/** every city the manager named for the role ("Leeds or Manchester"): from location sentences or a bare list of cities, not from "founded in Berlin" */
export function locationsFromText(text: string): string[] {
  const picked: string[] = [];
  for (const sentence of text.split(/(?<=[.!?;])\s+|\r?\n/)) {
    const cities = extractLocations(sentence);
    if (!cities.length) continue;
    let leftover = sentence;
    for (const c of cities) leftover = leftover.replace(new RegExp(c, 'i'), '');
    const bareList = leftover.replace(/\b(?:or|and|in|at|either|the)\b|[\s,/&.-]/gi, '') === '';
    if (WHERE_CUE.test(sentence) || bareList) for (const c of cities) if (!picked.includes(c)) picked.push(c);
  }
  if (picked.length) return picked;
  const first = extractLocations(text)[0];
  return first ? [first] : [];
}
