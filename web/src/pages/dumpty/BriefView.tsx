import { useEffect, useState } from 'react';
import type { Criterion, HiringBrief } from '../../../../shared/types';
import { api } from '../../api';
import { employerApi } from '../../api.employer';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelMeter } from '../../pixel/ui/PixelMeter';
import { PixelTag } from '../../pixel/ui/PixelTag';
import { joinLocations, locationChips, orderCriteria } from './employerLogic';

const money = (n: number | null, c: string): string => (n == null ? '' : new Intl.NumberFormat('en', { style: 'currency', currency: c, maximumFractionDigits: 0 }).format(n));
const MAX_CRITERIA = 12;
const MAX_LOCATIONS = 6;

function Chip({ c, onPatch, onRemove }: { c: Criterion; onPatch(p: Partial<Criterion>): void; onRemove(): void }) {
  return (
    <li className={`emp-chip emp-chip--${c.must ? 'must' : 'nice'}`}>
      <button type="button" className="emp-chip__kind" aria-pressed={c.must} onClick={() => onPatch({ must: !c.must })} title={c.must ? 'Must-have: tap to make it a nice-to-have' : 'Nice-to-have: tap to make it a must-have'}>
        {c.must ? 'Must' : 'Nice'}
      </button>
      <input className="emp-chip__text" aria-label={`${c.must ? 'Must-have' : 'Nice-to-have'} criterion`} value={c.label} maxLength={200} onChange={(e) => onPatch({ label: e.target.value })} />
      <select className="emp-chip__weight" aria-label={`Weight for ${c.label}`} value={c.weight} onChange={(e) => onPatch({ weight: Number(e.target.value) })}>
        {[1, 2, 3, 4, 5].map((w) => <option key={w} value={w}>w{w}</option>)}
      </select>
      <button type="button" className="emp-chip__x" aria-label={`Remove ${c.label}`} onClick={onRemove}>✕</button>
    </li>
  );
}

function Locations({ roleId, brief, onSaved }: { roleId: string; brief: HiringBrief; onSaved(b: HiringBrief, v: number): void }) {
  const chips = locationChips(brief.location);
  const [draft, setDraft] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (next: string[]) => {
    setBusy(true); setErr('');
    try { const r = await employerApi.setBrief(roleId, { location: joinLocations(next) }); onSaved(r.brief, r.version); setDraft(''); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const add = () => {
    const v = draft.trim();
    if (!v || chips.length >= MAX_LOCATIONS || chips.some((c) => c.toLowerCase() === v.toLowerCase())) return;
    void save([...chips, v]);
  };
  return (
    <div className="stack" style={{ gap: 8 }}>
      <h4>Where</h4>
      <ul className="emp-chips" aria-label="Locations">
        {chips.length === 0 && <li className="small muted">Location open</li>}
        {chips.map((l) => (
          <li key={l} className="emp-chip emp-chip--loc">
            <span className="emp-chip__plain">{l}</span>
            <button type="button" className="emp-chip__x" aria-label={`Remove ${l}`} disabled={busy} onClick={() => void save(chips.filter((x) => x !== l))}>✕</button>
          </li>
        ))}
        <li><PixelTag tone="neutral">{brief.remote}</PixelTag></li>
      </ul>
      <div className="row">
        <input className="px-input-inline emp-grow" aria-label="Add a location" placeholder="Add a place, e.g. Manchester" value={draft} maxLength={40} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
        <PixelButton size="sm" variant="secondary" disabled={busy || !draft.trim()} onClick={add}>Add place</PixelButton>
      </div>
      {chips.length > 1 && <p className="small muted">A candidate in any of these places counts as a match.</p>}
      {err && <p className="err" role="alert">{err}</p>}
    </div>
  );
}

export function BriefView({ roleId, brief, version, onSaved }: { roleId: string; brief: HiringBrief; version: number; onSaved(b: HiringBrief, v: number): void }) {
  const [criteria, setCriteria] = useState<Criterion[]>(brief.criteria);
  const [newLabel, setNewLabel] = useState('');
  const [newMust, setNewMust] = useState(false);
  const [versions, setVersions] = useState<Array<{ version: number; createdAt: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const dirty = JSON.stringify(criteria) !== JSON.stringify(brief.criteria);

  useEffect(() => setCriteria(brief.criteria), [brief]);
  useEffect(() => { api.dumpty.versions(roleId).then((r) => setVersions(r.versions)).catch(() => undefined); }, [roleId, version]);

  const patch = (id: string, p: Partial<Criterion>) => setCriteria((cs) => cs.map((c) => (c.id === id ? { ...c, ...p } : c)));
  const add = () => {
    const label = newLabel.trim();
    if (label.length < 2 || criteria.length >= MAX_CRITERIA) return;
    setCriteria((cs) => [...cs, { id: `c${Date.now().toString(36)}`, label, weight: 3, must: newMust }]);
    setNewLabel('');
  };
  const run = async (fn: () => Promise<{ brief: HiringBrief; version: number }>) => {
    setBusy(true); setErr('');
    try { const r = await fn(); onSaved(r.brief, r.version); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const shortEnough = criteria.every((c) => c.label.trim().length >= 2);
  const musts = criteria.filter((c) => c.must).length;

  return (
    <div className="stack">
      <PixelMeter label="Brief" value={Math.round(brief.completeness * 100)} tone="gold" />
      <div>
        <h4>{brief.roleTitle || 'Untitled role'} <span className="muted small">· {brief.seniority}{brief.levelKnown ? '' : ' (assumed)'}</span></h4>
        {brief.roleSummary && <p className="small">{brief.roleSummary}</p>}
      </div>
      {brief.skills.length > 0 && <div className="chips">{brief.skills.map((s) => <PixelTag key={s} tone="info">{s}</PixelTag>)}</div>}
      <p className="small">
        {brief.salaryMin != null ? `${money(brief.salaryMin, brief.currency)}${brief.salaryMax ? `–${money(brief.salaryMax, brief.currency)}` : '+'}` : 'Pay not set'}
        {brief.equity && ` · equity ${brief.equity}`}{brief.visa && ' · visa sponsorship'}
      </p>

      <Locations roleId={roleId} brief={brief} onSaved={onSaved} />

      <h4>What matters</h4>
      <p className="small muted">One idea per chip. <strong>Must</strong> chips are hard requirements: candidates who miss them are ranked lower. <strong>Nice</strong> chips only add to the score. Tap the label to switch.</p>
      {criteria.length === 0 && <p className="muted small">Tell Dumpty what you need, or add a chip below.</p>}
      <ul className="emp-chips emp-chips--criteria" aria-label="Criteria">
        {orderCriteria(criteria).map((c) => <Chip key={c.id} c={c} onPatch={(p) => patch(c.id, p)} onRemove={() => setCriteria((cs) => cs.filter((x) => x.id !== c.id))} />)}
      </ul>
      <div className="row">
        <input className="px-input-inline emp-grow" aria-label="New criterion" placeholder="Add one criterion, e.g. TypeScript in production" value={newLabel} maxLength={200} onChange={(e) => setNewLabel(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
        <label className="small row"><input type="checkbox" checked={newMust} onChange={(e) => setNewMust(e.target.checked)} />Must</label>
        <PixelButton size="sm" variant="secondary" onClick={add}>Add</PixelButton>
      </div>
      <div className="row">
        <PixelButton size="sm" loading={busy} disabled={!dirty || !shortEnough} onClick={() => void run(() => api.dumpty.saveBrief(roleId, { criteria }))}>Save changes</PixelButton>
        {dirty && <span className="small muted">Unsaved changes. {musts} must-have{musts === 1 ? '' : 's'}.</span>}
        {!shortEnough && <span className="err">A criterion needs at least 2 characters.</span>}
      </div>
      {err && <p className="err" role="alert">{err}</p>}

      {brief.pitch && <><h4>What candidates see</h4><p className="small card">{brief.pitch}</p></>}

      <h4>History (v{version})</h4>
      <div className="chips">
        {versions.slice(0, 8).map((v) => (
          <PixelButton key={v.version} size="sm" variant={v.version === version ? 'primary' : 'ghost'} disabled={busy || v.version === version} onClick={() => void run(() => api.dumpty.restore(roleId, v.version))} title={new Date(v.createdAt).toLocaleString()} aria-label={v.version === version ? `Version ${v.version} (current)` : `Restore version ${v.version}`}>
            v{v.version}
          </PixelButton>
        ))}
      </div>
    </div>
  );
}
