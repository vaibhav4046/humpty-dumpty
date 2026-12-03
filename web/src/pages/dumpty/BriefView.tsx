import { useEffect, useState } from 'react';
import type { Criterion, HiringBrief } from '../../../../shared/types';
import { api } from '../../api';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelMeter } from '../../pixel/ui/PixelMeter';
import { PixelTag } from '../../pixel/ui/PixelTag';

const money = (n: number | null, c: string): string => (n == null ? '' : new Intl.NumberFormat('en', { style: 'currency', currency: c, maximumFractionDigits: 0 }).format(n));

export function BriefView({ roleId, brief, version, onSaved }: { roleId: string; brief: HiringBrief; version: number; onSaved(b: HiringBrief, v: number): void }) {
  const [criteria, setCriteria] = useState<Criterion[]>(brief.criteria);
  const [newLabel, setNewLabel] = useState('');
  const [versions, setVersions] = useState<Array<{ version: number; createdAt: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const dirty = JSON.stringify(criteria) !== JSON.stringify(brief.criteria);

  useEffect(() => setCriteria(brief.criteria), [brief]);
  useEffect(() => { api.dumpty.versions(roleId).then((r) => setVersions(r.versions)).catch(() => undefined); }, [roleId, version]);

  const patch = (id: string, p: Partial<Criterion>) => setCriteria((cs) => cs.map((c) => (c.id === id ? { ...c, ...p } : c)));
  const add = () => {
    const label = newLabel.trim();
    if (label.length < 2 || criteria.length >= 12) return;
    setCriteria((cs) => [...cs, { id: `c${Date.now().toString(36)}`, label, weight: 3, must: false }]);
    setNewLabel('');
  };
  const save = async () => {
    setBusy(true); setErr('');
    try { const r = await api.dumpty.saveBrief(roleId, { criteria }); onSaved(r.brief, r.version); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const restore = async (v: number) => {
    setBusy(true); setErr('');
    try { const r = await api.dumpty.restore(roleId, v); onSaved(r.brief, r.version); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="stack">
      <PixelMeter label="Brief" value={Math.round(brief.completeness * 100)} tone="gold" />
      <div>
        <h4>{brief.roleTitle || 'Untitled role'} <span className="muted small">· {brief.seniority}{brief.levelKnown ? '' : ' (assumed)'}</span></h4>
        {brief.roleSummary && <p className="small">{brief.roleSummary}</p>}
      </div>
      <div className="chips">{brief.skills.map((s) => <PixelTag key={s} tone="info">{s}</PixelTag>)}</div>
      <p className="small">
        {brief.location || 'Location open'} · {brief.remote}
        {brief.salaryMin != null && ` · ${money(brief.salaryMin, brief.currency)}${brief.salaryMax ? `–${money(brief.salaryMax, brief.currency)}` : '+'}`}
        {brief.equity && ` · equity ${brief.equity}`}{brief.visa && ' · visa sponsorship'}
      </p>

      <h4>What matters</h4>
      {criteria.length === 0 && <p className="muted small">Tell Dumpty what you need; criteria appear here.</p>}
      <ul className="list" style={{ gap: 8 }}>
        {criteria.map((c) => (
          <li key={c.id} className="row">
            <input className="px-input-inline" style={{ flex: 1, minWidth: 160 }} aria-label="Criterion" value={c.label} maxLength={200} onChange={(e) => patch(c.id, { label: e.target.value })} />
            <label className="small row"><input type="checkbox" checked={c.must} onChange={(e) => patch(c.id, { must: e.target.checked })} />must-have</label>
            <select className="px-input-inline" aria-label="Weight" value={c.weight} onChange={(e) => patch(c.id, { weight: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5].map((w) => <option key={w} value={w}>weight {w}</option>)}
            </select>
            <PixelButton size="sm" variant="ghost" aria-label={`Remove ${c.label}`} onClick={() => setCriteria((cs) => cs.filter((x) => x.id !== c.id))}>✕</PixelButton>
          </li>
        ))}
      </ul>
      <div className="row">
        <input className="px-input-inline" style={{ flex: 1 }} aria-label="New criterion" placeholder="Add a criterion…" value={newLabel} maxLength={200} onChange={(e) => setNewLabel(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
        <PixelButton size="sm" variant="secondary" onClick={add}>Add</PixelButton>
        <PixelButton size="sm" loading={busy} disabled={!dirty} onClick={() => void save()}>Save changes</PixelButton>
      </div>
      {err && <p className="err" role="alert">{err}</p>}

      {brief.pitch && <><h4>What candidates see</h4><p className="small card">{brief.pitch}</p></>}

      <h4>History (v{version})</h4>
      <div className="chips">
        {versions.slice(0, 8).map((v) => (
          <PixelButton key={v.version} size="sm" variant={v.version === version ? 'primary' : 'ghost'} disabled={busy || v.version === version} onClick={() => void restore(v.version)} title={new Date(v.createdAt).toLocaleString()} aria-label={v.version === version ? `Version ${v.version} (current)` : `Restore version ${v.version}`}>
            v{v.version}
          </PixelButton>
        ))}
      </div>
    </div>
  );
}
