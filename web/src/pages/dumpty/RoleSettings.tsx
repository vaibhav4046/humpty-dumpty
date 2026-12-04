import { useEffect, useState } from 'react';
import { employerApi } from '../../api.employer';
import type { RoleFlags } from '../../api.employer';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelTag } from '../../pixel/ui/PixelTag';
import { checkHttpsUrl } from './employerLogic';

/** Per-role settings: the pitch candidates see, the scheduling link, blind mode and whether the role is on the job board. */
export function RoleSettings({ roleId, pitch, flags, onChanged }: { roleId: string; pitch: string; flags: RoleFlags; onChanged(): void }) {
  const [pitchDraft, setPitchDraft] = useState(pitch);
  const [link, setLink] = useState(flags.schedulingUrl);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => setPitchDraft(pitch), [pitch]);
  useEffect(() => setLink(flags.schedulingUrl), [flags.schedulingUrl]);
  const linkErr = checkHttpsUrl(link);

  const run = async (k: string, fn: () => Promise<string>) => {
    setBusy(k); setErr(''); setMsg('');
    try { setMsg(await fn()); onChanged(); } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  };

  return (
    <div className="stack">
      <label className="emp-field">
        <strong>Pitch candidates see</strong>
        <textarea className="px-input-inline" rows={4} maxLength={800} value={pitchDraft} onChange={(e) => setPitchDraft(e.target.value)} placeholder="Two or three honest sentences. Candidates never see your criteria." />
      </label>
      <div className="row"><PixelButton size="sm" variant="secondary" loading={busy === 'pitch'} disabled={pitchDraft.trim() === pitch.trim()} onClick={() => void run('pitch', async () => { await employerApi.setBrief(roleId, { pitch: pitchDraft.trim() }); return 'Pitch saved.'; })}>Save pitch</PixelButton><span className="small muted">{pitchDraft.length}/800</span></div>

      <label className="emp-field">
        <strong>Scheduling link</strong>
        <input className="px-input-inline" type="url" inputMode="url" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://cal.example.com/you/30min" maxLength={300} aria-invalid={!!linkErr} />
        <span className="small muted">Added to the intro email when a candidate says yes. https only.</span>
        {linkErr && <span className="err" role="alert">{linkErr}</span>}
      </label>
      <div className="row"><PixelButton size="sm" variant="secondary" loading={busy === 'link'} disabled={!!linkErr || link.trim() === flags.schedulingUrl} onClick={() => void run('link', async () => { const r = await employerApi.setRoleFlags(roleId, { schedulingUrl: link.trim() }); return r.schedulingUrl ? 'Scheduling link saved.' : 'Scheduling link removed.'; })}>Save link</PixelButton></div>

      <label className="row emp-switch">
        <input type="checkbox" role="switch" checked={flags.blind} disabled={busy === 'blind'} onChange={(e) => void run('blind', async () => { await employerApi.setRoleFlags(roleId, { blind: e.target.checked }); return e.target.checked ? 'Blind mode on: names appear only after a yes.' : 'Blind mode off.'; })} />
        <strong>Blind until yes</strong> <PixelTag tone={flags.blind ? 'night' : 'warn'}>{flags.blind ? 'on' : 'off'}</PixelTag>
      </label>

      <label className="row emp-switch">
        <input type="checkbox" role="switch" checked={flags.listed} disabled={busy === 'listed'} onChange={(e) => void run('listed', async () => { const r = await employerApi.setRoleFlags(roleId, { listed: e.target.checked }); return r.listed ? 'Visible: candidates see the summary and pitch on Humpty and can apply.' : 'Private: only you can see this role.'; })} />
        <strong>Visible to candidates</strong> <PixelTag tone={flags.listed ? 'good' : 'neutral'}>{flags.listed ? 'visible' : 'private'}</PixelTag>
      </label>
      <p className="small muted">Visible shows the summary and pitch on Humpty&apos;s job board, never your criteria. Private keeps the role to yourself; Dumpty still searches for you.</p>
      {msg && <p className="small" role="status">{msg}</p>}
      {err && <p className="err" role="alert">{err}</p>}
    </div>
  );
}
