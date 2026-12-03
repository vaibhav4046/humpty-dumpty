import type { HiringBrief } from '../../../shared/types.ts';
import { extractSkills } from '../skills.ts';
import { inferSeniority } from '../skills.ts';

const DEMOTE = /\b(?:isn'?t|is not|aren'?t|no longer|not|n't)\s+(?:a\s+|an\s+)?(?:must|required|essential|needed|mandatory|hard requirement)/i;
const DROP = /\b(?:drop|remove|ignore|forget)\s+(?:the\s+)?([^.,;\n]{3,60})/i;
const LEVEL_UP = /\b(?:more senior|level (?:this )?up|target\s+(staff|senior|lead|principal)|make it\s+(staff|senior|lead|junior|mid))/i;

/** Natural-language edits to an existing brief ("React isn't a must-have anymore", "make it more senior"). Pure. */
export function applyBriefEdits(brief: HiringBrief, text: string): HiringBrief {
  let b = brief;
  const skills = extractSkills(text);
  if (DEMOTE.test(text) && skills.length) {
    b = {
      ...b,
      criteria: b.criteria.map((c) => (skills.some((s) => c.label.toLowerCase().includes(s.toLowerCase())) ? { ...c, must: false, weight: Math.min(c.weight, 2) } : c)),
    };
  }
  const drop = text.match(DROP);
  if (drop && b.criteria.length) {
    const target = drop[1].toLowerCase();
    const targetSkills = extractSkills(target);
    b = {
      ...b,
      criteria: b.criteria.filter((c) => {
        const l = c.label.toLowerCase();
        return !(targetSkills.some((s) => l.includes(s.toLowerCase())) || (target.length > 5 && l.includes(target)));
      }),
    };
  }
  const up = text.match(LEVEL_UP);
  if (up) {
    const order = ['junior', 'mid', 'senior', 'staff', 'lead'] as const;
    const named = up[1] ?? up[2];
    const sen = named ? inferSeniority(named === 'principal' ? 'lead' : named) : order[Math.min(order.length - 1, order.indexOf(b.seniority) + 1)];
    b = { ...b, seniority: sen, levelKnown: true };
  }
  return b;
}
