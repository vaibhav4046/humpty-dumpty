import { useEffect, useState } from 'react';
import { employerApi } from '../../api.employer';
import type { SettingsResponse } from '../../api.employer';
import { PixelPanel } from '../../pixel/ui/PixelPanel';

export function EmployerSettings() {
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => { employerApi.settings().then(setData).catch((e: Error) => setErr(e.message)); }, []);

  const save = async (patch: Parameters<typeof employerApi.patchSettings>[0]) => {
    setErr(''); setMsg('');
    try { setData(await employerApi.patchSettings(patch)); setMsg('Saved.'); } catch (e) { setErr((e as Error).message); }
  };
  if (!data) return <PixelPanel title="Settings" tone="cream">{err ? <p className="err" role="alert">{err}</p> : <p className="muted">Loading…</p>}</PixelPanel>;
  const n = data.settings.notifications;

  return (
    <PixelPanel title="Notifications" tone="cream">
      <div className="stack">
        <label className="emp-field">
          <strong>How often</strong>
          <select className="px-input-inline" value={n.digest} onChange={(e) => void save({ notifications: { digest: e.target.value as typeof n.digest } })}>
            <option value="off">Never</option>
            <option value="daily">At most once a day</option>
            <option value="weekly">At most once a week</option>
          </select>
        </label>
        <label className="emp-field">
          <strong>Where</strong>
          <select className="px-input-inline" value={n.channel} onChange={(e) => void save({ notifications: { channel: e.target.value as typeof n.channel } })}>
            <option value="in-app">In the app (Outbox)</option>
            <option value="email" disabled={!data.meta.emailAvailable}>Email{data.meta.emailAvailable ? '' : ' (this server cannot send email)'}</option>
          </select>
        </label>
        {!data.meta.emailAvailable && <p className="small muted">This server has no email set up, so everything lands in your Outbox. That is the honest default, not an error.</p>}
        <p className="small muted">These are saved on your account. Role digests for hiring teams do not read them yet: use &ldquo;Send me a digest now&rdquo; inside a role (Fairness &amp; hooks tab) when you want one.</p>
        {msg && <p className="small" role="status">{msg}</p>}
        {err && <p className="err" role="alert">{err}</p>}
      </div>
    </PixelPanel>
  );
}
