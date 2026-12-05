import { useState } from 'react';
import type { ReactNode } from 'react';
import type { CandidateProfile } from '../../../../shared/types';
import { candidateApi } from '../../api.candidate';
import type { ProfilePatch } from '../../api.candidate';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelMeter } from '../../pixel/ui/PixelMeter';
import { PixelTag } from '../../pixel/ui/PixelTag';
import '../../styles/candidate.css';
import { completenessNote, modesText, parseMoney, payLine, withBullets } from './profileLogic';

type ListKey = 'skills' | 'goals' | 'dealbreakers';
type Mode = 'remote' | 'hybrid' | 'onsite';
const realList = (xs: string[]): string[] => xs.filter((x) => !/^none( stated)?$/i.test(x.trim()));
const OPENNESS = { active: 'Actively looking', passive: 'Open to the right thing', not_looking: 'Not looking' } as const;

interface Props {
  profile: CandidateProfile;
  missing: string[] | null;
  /** called with the saved profile and what is still missing */
  onSaved(p: CandidateProfile, missing: string[]): void;
}

function Row({ label, value, empty, editor, onRemove, editing, onEdit }: {
  label: string; value: ReactNode; empty?: string; editor: (done: () => void) => ReactNode; onRemove?: () => void; editing: boolean; onEdit(open: boolean): void;
}) {
  return (
    <div className="hc-row">
      <div className="hc-row__label">{label}</div>
      <div className="hc-row__value">
        {editing ? editor(() => onEdit(false)) : value || <span className="muted">{empty ?? 'Not set'}</span>}
      </div>
      {!editing && (
        <div className="hc-row__actions">
          <PixelButton size="sm" variant="secondary" onClick={() => onEdit(true)} aria-label={`Edit ${label}`}>Edit</PixelButton>
          {onRemove && value ? <PixelButton size="sm" variant="ghost" onClick={onRemove} aria-label={`Remove ${label}`}>Remove</PixelButton> : null}
        </div>
      )}
    </div>
  );
}

function TextEditor({ initial, type = 'text', label, save, done }: { initial: string; type?: 'text' | 'number'; label: string; save: (v: string) => Promise<void>; done(): void }) {
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  return (
    <form className="row" onSubmit={(e) => { e.preventDefault(); setBusy(true); void save(v).then(done).finally(() => setBusy(false)); }}>
      <input className="px-input-inline hc-input" aria-label={label} type={type} value={v} onChange={(e) => setV(e.target.value)} autoFocus />
      <PixelButton size="sm" type="submit" loading={busy}>Save</PixelButton>
      <PixelButton size="sm" variant="ghost" onClick={done}>Cancel</PixelButton>
    </form>
  );
}

function ChipList({ kind, items, patch }: { kind: ListKey; items: string[]; patch: (p: ProfilePatch) => Promise<boolean> }) {
  const [draft, setDraft] = useState('');
  const add = () => { const t = draft.trim(); if (t) void patch({ [kind]: { add: [t] } }).then((ok) => ok && setDraft('')); };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="chips">
        {items.length === 0 && <span className="muted">None yet</span>}
        {items.map((s) => (
          <span key={s} className="hc-chip">
            {s}
            <button type="button" className="hc-chip__x" aria-label={`Remove ${s} from ${kind}`} onClick={() => void patch({ [kind]: { remove: [s] } })}>×</button>
          </span>
        ))}
      </div>
      <form className="row" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input className="px-input-inline hc-input" aria-label={`Add to ${kind}`} placeholder={`Add to ${kind}`} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={80} />
        <PixelButton size="sm" variant="secondary" type="submit" disabled={!draft.trim()}>Add</PixelButton>
      </form>
    </div>
  );
}

function ModesEditor({ profile, patch, done }: { profile: CandidateProfile; patch: (p: ProfilePatch) => Promise<boolean>; done(): void }) {
  const current: Mode[] = profile.remoteModes?.length ? (profile.remoteModes as Mode[]) : profile.remotePref === 'any' ? [] : [profile.remotePref as Mode];
  const [picked, setPicked] = useState<Mode[]>(current);
  const toggle = (m: Mode) => setPicked((p) => (p.includes(m) ? p.filter((x) => x !== m) : [...p, m]));
  const save = () => patch(picked.length === 1 ? { remotePref: picked[0] } : { remoteModes: picked.length ? picked : null, ...(picked.length ? {} : { remotePref: 'any' as const }) }).then((ok) => ok && done());
  return (
    <div className="row">
      {(['remote', 'hybrid', 'onsite'] as Mode[]).map((m) => (
        <label key={m} className="hc-check"><input type="checkbox" checked={picked.includes(m)} onChange={() => toggle(m)} /> {m}</label>
      ))}
      <PixelButton size="sm" onClick={() => void save()}>Save</PixelButton>
      <PixelButton size="sm" variant="ghost" onClick={done}>Cancel</PixelButton>
    </div>
  );
}

function PayEditor({ profile, patch, done }: { profile: CandidateProfile; patch: (p: ProfilePatch) => Promise<boolean>; done(): void }) {
  const [min, setMin] = useState(profile.salaryMin?.toString() ?? '');
  const [max, setMax] = useState(profile.salaryMax?.toString() ?? '');
  const [cur, setCur] = useState(profile.currency || 'GBP');
  const [declined, setDeclined] = useState(Boolean(profile.salaryDeclined) && profile.salaryMin == null);
  const [err, setErr] = useState('');
  const save = () => {
    const lo = min.trim() ? parseMoney(min) : null;
    const hi = max.trim() ? parseMoney(max) : null;
    if ((min.trim() && lo == null) || (max.trim() && hi == null)) { setErr('Type pay as a number, for example 70000 or 70k.'); return; }
    setErr('');
    void patch(declined ? { salaryMin: null, salaryMax: null, salaryDeclined: true } : { salaryMin: lo, salaryMax: hi, currency: cur.toUpperCase().slice(0, 3), salaryDeclined: false }).then((ok) => ok && done());
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="row">
        <input className="px-input-inline hc-input hc-input--sm" aria-label="Minimum pay" placeholder="Min" value={min} onChange={(e) => setMin(e.target.value)} disabled={declined} />
        <input className="px-input-inline hc-input hc-input--sm" aria-label="Maximum pay (optional)" placeholder="Max (optional)" value={max} onChange={(e) => setMax(e.target.value)} disabled={declined} />
        <input className="px-input-inline hc-input hc-input--xs" aria-label="Currency" value={cur} maxLength={3} onChange={(e) => setCur(e.target.value)} disabled={declined} />
      </div>
      <label className="hc-check"><input type="checkbox" checked={declined} onChange={(e) => setDeclined(e.target.checked)} /> I would rather not say</label>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="row"><PixelButton size="sm" onClick={save}>Save</PixelButton><PixelButton size="sm" variant="ghost" onClick={done}>Cancel</PixelButton></div>
    </div>
  );
}

function SelectEditor({ initial, options, label, save, done }: { initial: string; options: Array<[string, string]>; label: string; save: (v: string) => Promise<boolean>; done(): void }) {
  const [v, setV] = useState(initial);
  return (
    <div className="row">
      <select className="px-input-inline hc-input" aria-label={label} value={v} onChange={(e) => setV(e.target.value)}>
        {options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      <PixelButton size="sm" onClick={() => void save(v).then((ok) => ok && done())}>Save</PixelButton>
      <PixelButton size="sm" variant="ghost" onClick={done}>Cancel</PixelButton>
    </div>
  );
}

function AreaEditor({ initial, label, save, done, rows = 4 }: { initial: string; label: string; save: (v: string) => Promise<void>; done(): void; rows?: number }) {
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  return (
    <form className="stack" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); setBusy(true); void save(v).then(done).finally(() => setBusy(false)); }}>
      <textarea className="px-input-inline" aria-label={label} rows={rows} value={v} onChange={(e) => setV(e.target.value)} autoFocus />
      <div className="row">
        <PixelButton size="sm" type="submit" loading={busy}>Save</PixelButton>
        <PixelButton size="sm" variant="ghost" onClick={done}>Cancel</PixelButton>
      </div>
    </form>
  );
}

/** Roles from your CV with the achievement lines you approved. Edit the lines (one per line) or remove a role. */
function Roles({ profile, patch }: { profile: CandidateProfile; patch: (p: ProfilePatch) => Promise<boolean> }) {
  const [open, setOpen] = useState(-1);
  const roles = profile.experience ?? [];
  if (!roles.length) return <span className="muted small">No roles yet. Import your CV above to add them.</span>;
  return (
    <ul className="list" style={{ gap: 8 }} data-testid="roles">
      {roles.map((r, i) => (
        <li key={`${r.title}|${r.company}|${r.period}`} className="stack" style={{ gap: 4 }}>
          <div className="row"><b className="small">{r.title}{r.company ? ` at ${r.company}` : ''}</b><span className="small muted">{r.period}</span></div>
          {open === i
            ? <AreaEditor label={`Achievements for ${r.title}`} initial={(r.bullets ?? []).join('\n')} save={async (v) => { await patch({ experience: withBullets(roles, i, v) }); }} done={() => setOpen(-1)} />
            : (
              <>
                {r.bullets?.length ? <ul className="reasons">{r.bullets.map((b) => <li key={b}>{b}</li>)}</ul> : <span className="small muted">No achievement lines.</span>}
                <div className="row">
                  <PixelButton size="sm" variant="secondary" onClick={() => setOpen(i)} aria-label={`Edit achievements for ${r.title}`}>Edit lines</PixelButton>
                  <PixelButton size="sm" variant="ghost" onClick={() => void patch({ experience: roles.filter((_, k) => k !== i) })} aria-label={`Remove role ${r.title}`}>Remove role</PixelButton>
                </div>
              </>
            )}
        </li>
      ))}
    </ul>
  );
}

/** Every profile field as a row you can edit or remove. Each change is a PATCH; nothing is invented. */
export function ProfileEditor({ profile, missing, onSaved }: Props) {
  const [editing, setEditing] = useState('');
  const [error, setError] = useState('');
  const patch = async (p: ProfilePatch): Promise<boolean> => {
    setError('');
    try { const r = await candidateApi.patchProfile(p); onSaved(r.profile, r.missing); return true; } catch (e) { setError((e as Error).message); return false; }
  };
  const row = (key: string) => ({ editing: editing === key, onEdit: (open: boolean) => setEditing(open ? key : '') });
  const pay = payLine(profile);
  const years = profile.yearsExperience > 0 ? `${profile.yearsExperience} years` : '';
  const where = profile.locations?.length ? profile.locations.join(' or ') : profile.location;
  const modes = profile.remoteModes?.length || profile.remotePref !== 'any' ? modesText(profile) : '';
  const visa = profile.needsSponsorship == null ? '' : profile.needsSponsorship ? 'Needs visa sponsorship' : 'Can work here without sponsorship';
  const pct = Math.round(profile.completeness * 100);

  return (
    <div className="stack">
      <PixelMeter label={`Profile ${pct}% complete`} value={pct} tone="gold" />
      <p className="small muted" data-testid="completeness-note">{missing ? completenessNote(missing) : 'Checking what is missing…'}</p>
      {profile.headline && <p style={{ margin: 0 }}><strong>{profile.headline}</strong></p>}
      {error && <p className="err" role="alert">{error}</p>}

      <div className="hc-rows">
        <Row label="Job title" value={profile.currentTitle} {...row('title')} onRemove={() => void patch({ currentTitle: null })}
          editor={(done) => <TextEditor label="Job title" initial={profile.currentTitle} save={async (v) => { await patch({ currentTitle: v.trim() || null }); }} done={done} />} />
        <Row label="Summary" value={profile.summary ? <>{profile.summary}{!profile.summaryByUser && <span className="small muted"> (written by Humpty from your answers; not used on your CV until you write your own)</span>}</> : ''} {...row('summary')}
          onRemove={profile.summaryByUser ? () => void patch({ summary: null }) : undefined}
          editor={(done) => <AreaEditor label="Summary" rows={3} initial={profile.summaryByUser ? profile.summary : ''} save={async (v) => { await patch({ summary: v.trim() || null }); }} done={done} />} />
        <Row label="Experience" value={years ? <>{years} <PixelTag tone="neutral">{profile.seniority}</PixelTag></> : ''} {...row('years')} onRemove={() => void patch({ yearsExperience: null })}
          editor={(done) => <TextEditor label="Years of experience" type="number" initial={String(profile.yearsExperience || '')} save={async (v) => { await patch({ yearsExperience: v.trim() === '' ? null : Number(v) }); }} done={done} />} />
        <div className="hc-row hc-row--wide"><div className="hc-row__label">Roles</div><Roles profile={profile} patch={patch} /></div>
        <div className="hc-row hc-row--wide"><div className="hc-row__label">Skills</div><ChipList kind="skills" items={profile.skills} patch={patch} /></div>
        <div className="hc-row hc-row--wide"><div className="hc-row__label">What would make a move worth it</div><ChipList kind="goals" items={profile.goals} patch={patch} /></div>
        <div className="hc-row hc-row--wide"><div className="hc-row__label">Dealbreakers</div><ChipList kind="dealbreakers" items={realList(profile.dealbreakers)} patch={patch} /></div>
        <Row label="Location" value={where} {...row('where')} onRemove={() => void patch({ location: null })}
          editor={(done) => <TextEditor label="Location" initial={profile.location} save={async (v) => { await patch({ location: v.trim() || null }); }} done={done} />} />
        <Row label="Work mode" value={modes} empty="Any" {...row('modes')} editor={(done) => <ModesEditor profile={profile} patch={patch} done={done} />} />
        <Row label="Pay" value={pay} empty="Not stated yet" {...row('pay')} onRemove={() => void patch({ salaryMin: null, salaryMax: null, salaryDeclined: false })}
          editor={(done) => <PayEditor profile={profile} patch={patch} done={done} />} />
        <Row label="Visa" value={visa} empty="Not asked yet" {...row('visa')} onRemove={() => void patch({ needsSponsorship: null })}
          editor={(done) => <SelectEditor label="Visa" initial={profile.needsSponsorship == null ? '' : String(profile.needsSponsorship)} options={[['', 'Not stated'], ['true', 'I need sponsorship'], ['false', 'I can work here without it']]} save={(v) => patch({ needsSponsorship: v === '' ? null : v === 'true' })} done={done} />} />
        <Row label="Openness" value={profile.opennessKnown ? OPENNESS[profile.openness] : ''} empty="Not stated yet" {...row('openness')} onRemove={() => void patch({ openness: null })}
          editor={(done) => <SelectEditor label="Openness" initial={profile.opennessKnown ? profile.openness : ''} options={[['', 'Not stated'], ['active', OPENNESS.active], ['passive', OPENNESS.passive], ['not_looking', OPENNESS.not_looking]]} save={(v) => patch({ openness: v === '' ? null : (v as keyof typeof OPENNESS) })} done={done} />} />
      </div>
      {profile.leadershipEvidence && profile.leadershipEvidence.length > 0 && (
        <p className="small muted">From your CV: {profile.leadershipEvidence.join('; ')}</p>
      )}
    </div>
  );
}
