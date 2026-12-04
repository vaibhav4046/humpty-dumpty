import { useState } from 'react';
import type { CandidateProfile } from '../../../../shared/types';
import { candidateApi } from '../../api.candidate';
import type { CvResult } from '../../api.candidate';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelPanel } from '../../pixel/ui/PixelPanel';
import '../../styles/candidate.css';

/** The comma list the server puts in the "Skills" found-row. */
export const splitSkills = (value: string): string[] => value.split(',').map((s) => s.trim()).filter(Boolean);

/** Skills the person dropped in the review step that were not already on their profile (so we never delete something older). */
export const skillsToRemove = (found: string[], kept: string[], existing: string[]): string[] => {
  const have = new Set(existing.map((s) => s.toLowerCase()));
  return found.filter((s) => !kept.includes(s) && !have.has(s.toLowerCase()));
};

/** Paste a CV, review exactly what was found and ignored, drop skills you do not want, then add. The text is parsed and dropped. */
export function CvImport({ profile, onApplied }: { profile: CandidateProfile; onApplied(p: CandidateProfile): void }) {
  const [text, setText] = useState('');
  const [res, setRes] = useState<CvResult | null>(null);
  const [skills, setSkills] = useState<string[]>([]);
  const [busy, setBusy] = useState<'' | 'preview' | 'apply'>('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);

  const foundSkills = res ? splitSkills(res.found.find((f) => f.field === 'Skills')?.value ?? '') : [];

  const preview = async () => {
    setBusy('preview'); setErr('');
    try {
      const r = await candidateApi.cv(text, false);
      setRes(r);
      setSkills(splitSkills(r.found.find((f) => f.field === 'Skills')?.value ?? ''));
    } catch (e) { setErr((e as Error).message); setRes(null); } finally { setBusy(''); }
  };

  const apply = async () => {
    setBusy('apply'); setErr('');
    try {
      const r = await candidateApi.cv(text, true);
      let next = r.profile ?? profile;
      const drop = skillsToRemove(foundSkills, skills, profile.skills);
      if (drop.length) next = (await candidateApi.patchProfile({ skills: { remove: drop } })).profile;
      onApplied(next);
      setDone(true); setText(''); setRes(null);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  };

  return (
    <PixelPanel title="Start from your CV" tone="cream">
      <div className="stack">
        <label htmlFor="cv-text" className="small">Paste your CV text. Humpty reads job titles, companies, years, skills, education and leadership. Pay and goals are never read from a CV; Humpty asks you.</label>
        <textarea
          id="cv-text" className="px-input-inline" rows={6} value={text} maxLength={30000}
          onChange={(e) => { setText(e.target.value); setRes(null); setDone(false); }}
          placeholder="Senior Backend Engineer, Acme  2021 – Present&#10;Built payments in Go and PostgreSQL…"
        />
        <p className="small muted" style={{ margin: 0 }}>The pasted text is never stored. It is read once and thrown away; only the facts you approve below are kept.</p>
        {err && <p className="err" role="alert">{err}</p>}
        {res && !done && (
          <div className="stack" role="status" aria-label="CV preview">
            <div className="card">
              <strong className="small">Found</strong>
              <ul className="list" style={{ gap: 6 }}>
                {res.found.filter((f) => f.field !== 'Skills').map((f) => <li key={f.field} className="small"><b>{f.field}:</b> {f.value}</li>)}
                {foundSkills.length > 0 && (
                  <li className="small">
                    <b>Skills</b> (remove any that are not right before adding):
                    <div className="chips" style={{ marginTop: 4 }}>
                      {foundSkills.map((s) => {
                        const on = skills.includes(s);
                        return (
                          <button key={s} type="button" className="hc-fchip" aria-pressed={on} aria-label={`${on ? 'Remove' : 'Keep'} ${s}`} onClick={() => setSkills((cur) => (on ? cur.filter((x) => x !== s) : [...cur, s]))}>
                            {on ? s : <s>{s}</s>}
                          </button>
                        );
                      })}
                    </div>
                  </li>
                )}
              </ul>
            </div>
            <div className="card">
              <strong className="small">Ignored</strong>
              <ul className="reasons">{res.ignored.map((x) => <li key={x}>{x}</li>)}</ul>
            </div>
            <p className="small muted" style={{ margin: 0 }}>Everything added can be edited or removed in your profile afterwards.</p>
          </div>
        )}
        {done && <p className="small" role="status">Added to your profile. Your CV text was not saved. Check the profile card, every field can be edited.</p>}
        <div className="row">
          <PixelButton size="sm" variant="secondary" loading={busy === 'preview'} disabled={text.trim().length < 80 || busy === 'apply'} onClick={() => void preview()}>Preview</PixelButton>
          <PixelButton size="sm" loading={busy === 'apply'} disabled={!res || done || busy === 'preview'} onClick={() => void apply()}>Add to profile</PixelButton>
        </div>
      </div>
    </PixelPanel>
  );
}
