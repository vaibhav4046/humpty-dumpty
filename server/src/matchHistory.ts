// "Why did this fit change?": remembers each job's last score per person and which profile it was scored under.
// The previous score is kept until the profile changes again, so Home and Explore show the same one-line reason.
import type { CandidateProfile, FitLabel, JobMatch, MatchChange } from '../../shared/types.ts';
import type { Db } from './db.ts';
import { fitLabel } from './matching.ts';
import { hash32, joinList } from './text.ts';

interface Snap {
  skills: string[]; seniority: string; years: number; location: string; locations: string[]; modes: string; pay: string;
  dealbreakers: string[]; goals: string[]; leads: number; mentors: number; sponsor: string;
}
interface Stored { sig: string; snap: Snap; prev: Snap | null }

const sorted = (xs: string[] | undefined): string[] => [...(xs ?? [])].sort();

export function snapshot(p: CandidateProfile): Snap {
  return {
    skills: sorted(p.skills), seniority: p.seniority, years: p.yearsExperience, location: p.location, locations: sorted(p.locations),
    modes: p.remoteModes?.length ? [...p.remoteModes].sort().join('+') : p.remotePref,
    pay: `${p.currency}${p.salaryMin ?? ''}-${p.salaryMax ?? ''}`, dealbreakers: sorted(p.dealbreakers), goals: sorted(p.goals),
    leads: p.leadsPeople ?? 0, mentors: p.mentorsPeople ?? 0, sponsor: String(p.needsSponsorship ?? ''),
  };
}

/** One plain sentence about what changed between two profile snapshots; '' when nothing relevant did. */
export function explainProfileChange(prev: Snap | null, now: Snap): string {
  if (!prev) return '';
  const bits: string[] = [];
  const added = now.skills.filter((s) => !prev.skills.includes(s));
  const removed = prev.skills.filter((s) => !now.skills.includes(s));
  if (added.length) bits.push(`you added ${joinList(added, 3)} to your skills`);
  if (removed.length) bits.push(`you removed ${joinList(removed, 3)} from your skills`);
  if (prev.seniority !== now.seniority) bits.push(`your level changed to ${now.seniority}`);
  else if (prev.years !== now.years) bits.push(`your experience changed to ${now.years} years`);
  if (prev.location !== now.location || prev.locations.join() !== now.locations.join()) bits.push(`your location changed${now.location ? ` to ${now.location}` : ''}`);
  if (prev.modes !== now.modes) bits.push(`your work mode changed to ${now.modes.replace('+', ' or ')}`);
  if (prev.pay !== now.pay) bits.push('your pay expectation changed');
  if (prev.dealbreakers.join() !== now.dealbreakers.join()) bits.push('your dealbreakers changed');
  if (prev.goals.join() !== now.goals.join()) bits.push('your goals changed');
  if (prev.leads !== now.leads || prev.mentors !== now.mentors) bits.push('your leadership evidence changed');
  if (prev.sponsor !== now.sponsor) bits.push('your visa answer changed');
  if (!bits.length) return '';
  const s = bits.slice(0, 3).join(', ');
  return `Because ${s}.`;
}

interface Row { score: number; fit: string; sig: string; prev_score: number | null; prev_fit: string | null }

/**
 * Record this person's current scores and return, per job id, how the fit moved since the profile last changed.
 * Jobs with no earlier score, or whose score did not move, are absent from the map.
 */
export function trackMatches(db: Db, userId: string, profile: CandidateProfile, matches: JobMatch[]): Map<string, MatchChange> {
  const out = new Map<string, MatchChange>();
  if (!matches.length) return out;
  const snap = snapshot(profile);
  const sig = hash32(JSON.stringify(snap)).toString(36);
  const key = `match_snap:${userId}`;
  const raw = db.kvGet(key);
  let stored: Stored = raw ? (JSON.parse(raw) as Stored) : { sig: '', snap, prev: null };
  if (stored.sig !== sig) {
    stored = { sig, snap, prev: raw ? stored.snap : null };
    db.kvSet(key, JSON.stringify(stored));
  }
  const why = explainProfileChange(stored.prev, snap) || 'The posting or the other open roles changed.';
  db.tx(() => {
    for (const m of matches) {
      const row = db.get<Row>('SELECT score, fit, sig, prev_score, prev_fit FROM match_scores WHERE user_id = ? AND job_id = ?', userId, m.job.id);
      let prevScore: number | null = row?.prev_score ?? null;
      let prevFit: string | null = row?.prev_fit ?? null;
      if (!row) db.run('INSERT INTO match_scores (user_id, job_id, score, fit, sig) VALUES (?, ?, ?, ?, ?)', userId, m.job.id, m.score, m.fit, sig);
      else if (row.sig !== sig) {
        prevScore = row.score; prevFit = row.fit;
        db.run('UPDATE match_scores SET score = ?, fit = ?, sig = ?, prev_score = ?, prev_fit = ? WHERE user_id = ? AND job_id = ?', m.score, m.fit, sig, prevScore, prevFit, userId, m.job.id);
      } else db.run('UPDATE match_scores SET score = ?, fit = ? WHERE user_id = ? AND job_id = ?', m.score, m.fit, userId, m.job.id);
      if (prevScore != null && prevScore !== m.score) {
        out.set(m.job.id, { delta: m.score - prevScore, previousScore: prevScore, previousFit: (prevFit ?? fitLabel(prevScore)) as FitLabel, reason: why });
      }
    }
  });
  return out;
}

/** Attach `change` to each match (new objects; the input is not mutated). */
export function withChanges(db: Db, userId: string, profile: CandidateProfile, matches: JobMatch[]): JobMatch[] {
  const changes = trackMatches(db, userId, profile, matches);
  return matches.map((m) => (changes.has(m.job.id) ? { ...m, change: changes.get(m.job.id) } : m));
}

// ---- what the person was shown, so a later vote/save can log the rank position and breakdown they actually saw ----

export interface Shown { position: number; features: Record<string, number> }

export function rememberShown(db: Db, userId: string, matches: JobMatch[]): void {
  const map: Record<string, Shown> = {};
  matches.slice(0, 120).forEach((m, i) => { map[m.job.id] = { position: i + 1, features: { ...m.breakdown, score: m.score } }; });
  db.kvSet(`shown:${userId}`, JSON.stringify(map));
}

export function shownFor(db: Db, userId: string, jobId: string): Shown | undefined {
  const raw = db.kvGet(`shown:${userId}`);
  return raw ? (JSON.parse(raw) as Record<string, Shown>)[jobId] : undefined;
}
