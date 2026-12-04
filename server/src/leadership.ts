// Leadership evidence ("led a team of four", "managed 5 engineers", "mentored three juniors") as data.
// Only what the text literally says: a count appears only when a number was written, a flag when it was not.

const WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
};
const NUM = String.raw`(\d{1,3}|${Object.keys(WORDS).join('|')})`;
const PEOPLE = String.raw`(?:engineers?|developers?|devs|designers?|people|reports?|direct reports|staff|analysts?|scientists?|members|researchers?|juniors?|seniors?|interns?|graduates?|mentees?|colleagues|managers?|folks)`;
const APPROX = String.raw`(?:(?:around|about|roughly|nearly|over|approximately|~)\s*)?`;
const LEAD_VERB = String.raw`(?:led|lead|leading|managed|manage|managing|supervised|supervising|ran|run|running|headed|heading|oversaw|directed|line[- ]managed)`;
const MENTOR_VERB = String.raw`(?:mentored|mentoring|coached|coaching)`;

const LEAD_TEAM_OF = new RegExp(String.raw`\b${LEAD_VERB}\s+(?:a\s+|the\s+|an\s+|our\s+)?(?:[a-z-]+\s+){0,3}?(?:team|squad|group|department|org|organi[sz]ation|function|guild)\s+of\s+${APPROX}${NUM}\b`, 'gi');
const LEAD_N_PEOPLE = new RegExp(String.raw`\b${LEAD_VERB}\s+(?:a\s+|the\s+)?${APPROX}${NUM}\s+(?:[a-z-]+\s+){0,2}${PEOPLE}\b`, 'gi');
const MENTOR_N = new RegExp(String.raw`\b${MENTOR_VERB}\s+${APPROX}${NUM}\s+(?:[a-z-]+\s+){0,2}${PEOPLE}\b`, 'gi');
const LEAD_TEAM = /\b(?:led|managed|headed|ran|oversaw|supervised)\s+(?:a\s+|the\s+|an\s+|our\s+)?(?:[a-z-]+\s+){0,2}(?:team|squad|department)\b/gi;
const MENTOR_PLAIN = /\b(?:mentored|mentoring|coached|coaching)\s+(?:(?:junior|graduate|new|early[- ]career)\s+)?(?:engineers?|developers?|designers?|juniors?|colleagues|people|team members?|teammates)\b/gi;

export interface Leadership {
  /** largest team led/managed when a number was written */
  leadsPeople?: number;
  /** largest group mentored when a number was written */
  mentorsPeople?: number;
  leads: boolean;
  mentors: boolean;
  /** the literal phrases, capitalised, for the preview */
  evidence: string[];
}

const toNum = (s: string): number => (/^\d+$/.test(s) ? Number(s) : WORDS[s.toLowerCase()] ?? 0);
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export function extractLeadership(text: string): Leadership {
  const evidence: string[] = [];
  let lead = 0;
  let mentor = 0;
  let leads = false;
  let mentors = false;
  for (const re of [LEAD_TEAM_OF, LEAD_N_PEOPLE]) {
    for (const m of text.matchAll(re)) {
      const n = toNum(m[1]);
      if (n > 0 && n <= 500) { lead = Math.max(lead, n); leads = true; evidence.push(cap(m[0].trim())); }
    }
  }
  for (const m of text.matchAll(MENTOR_N)) {
    const n = toNum(m[1]);
    if (n > 0 && n <= 500) { mentor = Math.max(mentor, n); mentors = true; evidence.push(cap(m[0].trim())); }
  }
  if (!leads) for (const m of text.matchAll(LEAD_TEAM)) { leads = true; evidence.push(cap(m[0].trim())); }
  if (!mentors) for (const m of text.matchAll(MENTOR_PLAIN)) { mentors = true; evidence.push(cap(m[0].trim())); }
  return {
    ...(lead ? { leadsPeople: lead } : {}),
    ...(mentor ? { mentorsPeople: mentor } : {}),
    leads, mentors, evidence: [...new Set(evidence)].slice(0, 4),
  };
}
