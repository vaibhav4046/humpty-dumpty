import { useEffect, useState } from 'react';
import { candidateApi } from '../../api.candidate';
import type { AdminResponse, AdminSettings, AdminSource, LearningInfo, SettingsResponse, UserSettings } from '../../api.candidate';
import { emailIsOff } from '../../components/chrome/status';
import { useHealth } from '../../hooks/useHealth';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelPanel } from '../../pixel/ui/PixelPanel';
import { PixelTag } from '../../pixel/ui/PixelTag';
import '../../styles/candidate.css';
import { DIGEST_LABEL, FIT_LABEL, adminProblem, diffSettings, parseHideDays, settingsProblem } from './settingsLogic';

const browserTz = (): string => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };

function Switch({ label, checked, onChange, hint, disabled }: { label: string; checked: boolean; onChange(v: boolean): void; hint?: string; disabled?: boolean }) {
  return (
    <label className="hc-switch">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span><strong>{label}</strong>{hint && <span className="small muted hc-switch__hint">{hint}</span>}</span>
    </label>
  );
}

function Learning({ info, onWiped }: { info: LearningInfo | null; onWiped(): void }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  if (!info) return <p className="muted small">Loading what Humpty learned…</p>;
  const wipe = async () => {
    setBusy(true); setErr('');
    try { const r = await candidateApi.wipeLearning(); setMsg(`Deleted ${r.deleted} stored ${r.deleted === 1 ? 'signal' : 'signals'}. Humpty starts learning from scratch.`); setConfirm(false); onWiped(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="stack" style={{ gap: 8 }} data-testid="learning">
      <div className="row"><PixelTag tone={info.active ? 'good' : 'neutral'}>{info.active ? 'Learning is adjusting your matches' : 'Not adjusting your matches'}</PixelTag></div>
      <p className="small" style={{ margin: 0 }}>{info.reason}</p>
      <p className="small muted" style={{ margin: 0 }}>{info.signalCount} saved signals ({info.usableSignals} usable; {info.minSignals} needed). It only uses your own saves, passes, votes and applications, and never leaves this server.</p>
      {(info.topPositive.length > 0 || info.topNegative.length > 0) && (
        <div className="hc-learn">
          <div><strong className="small">Pulls matches up</strong>{info.topPositive.length ? <ul className="reasons">{info.topPositive.map((s) => <li key={s.skill}>{s.skill} (+{s.points.toFixed(1)})</li>)}</ul> : <p className="small muted">Nothing yet.</p>}</div>
          <div><strong className="small">Pushes matches down</strong>{info.topNegative.length ? <ul className="reasons">{info.topNegative.map((s) => <li key={s.skill} className="gap">{s.skill} ({s.points.toFixed(1)})</li>)}</ul> : <p className="small muted">Nothing yet.</p>}</div>
        </div>
      )}
      {msg && <p className="small" role="status">{msg}</p>}
      {err && <p className="err" role="alert">{err}</p>}
      {!confirm
        ? <div className="row"><PixelButton size="sm" variant="secondary" disabled={info.signalCount === 0} onClick={() => setConfirm(true)}>Forget what Humpty learned about me</PixelButton></div>
        : (
          <div className="hc-confirm" role="alertdialog" aria-label="Forget what Humpty learned">
            <p className="small" style={{ margin: 0 }}>This permanently deletes {info.signalCount} stored {info.signalCount === 1 ? 'signal' : 'signals'}. Your settings and profile stay. It cannot be undone.</p>
            <div className="row">
              <PixelButton size="sm" variant="danger" loading={busy} onClick={() => void wipe()}>Yes, delete them</PixelButton>
              <PixelButton size="sm" variant="ghost" onClick={() => setConfirm(false)}>Cancel</PixelButton>
            </div>
          </div>
        )}
    </div>
  );
}

const SOURCES: Array<[AdminSource, string]> = [['remotive', 'Remotive'], ['arbeitnow', 'Arbeitnow'], ['jobicy', 'Jobicy'], ['boards', 'Company career pages']];

function Instance() {
  const [data, setData] = useState<AdminResponse | null>(null);
  const [draft, setDraft] = useState<AdminSettings | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { candidateApi.admin().then((d) => { setData(d); setDraft(d.settings); }).catch((e: Error) => setError(e.message)); }, []);
  if (error) return <p className="err" role="alert">{error}</p>;
  if (!data || !draft) return <p className="muted small">Loading instance settings…</p>;
  const problem = adminProblem(draft);
  const dirty = JSON.stringify(draft) !== JSON.stringify(data.settings);
  const save = async () => {
    setBusy(true); setError(''); setSaved('');
    try { const r = await candidateApi.saveAdmin(draft); setData({ ...data, settings: r.settings }); setDraft(r.settings); setSaved('Instance settings saved.'); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const ro = data.readOnly;
  return (
    <div className="stack">
      <p className="small muted">You are the operator of this server. These settings change it for everyone.</p>
      <fieldset className="hc-fieldset">
        <legend className="small">Job sources</legend>
        {SOURCES.map(([k, l]) => <Switch key={k} label={l} checked={draft.enabledSources.includes(k)} onChange={(v) => setDraft({ ...draft, enabledSources: v ? [...draft.enabledSources, k] : draft.enabledSources.filter((x) => x !== k) })} />)}
        <p className="small muted" style={{ margin: 0 }}>{data.appliesWhen.enabledSources}</p>
      </fieldset>
      <label className="small">Scan for new jobs every (hours, 0 = off)&nbsp;<input className="px-input-inline hc-input hc-input--xs" inputMode="numeric" value={Number.isFinite(draft.scanEveryHours) ? draft.scanEveryHours : ''} onChange={(e) => setDraft({ ...draft, scanEveryHours: e.target.value === '' ? NaN : Number(e.target.value) })} /></label>
      <span className="small muted">Applies {data.appliesWhen.scanEveryHours}.</span>
      <label className="small">Demo data&nbsp;
        <select className="px-input-inline" value={draft.demoMode} onChange={(e) => setDraft({ ...draft, demoMode: e.target.value as AdminSettings['demoMode'] })}>
          <option value="auto">Automatic</option><option value="on">Always on</option><option value="off">Off</option>
        </select>
      </label>
      <span className="small muted">Applies {data.appliesWhen.demoMode}.</span>
      <Switch label="Sign-ups are open" checked={draft.registrationOpen} onChange={(v) => setDraft({ ...draft, registrationOpen: v })} hint="When off, nobody new can register (the first account always can)." />
      {problem && <p className="err" role="alert">{problem}</p>}
      {saved && <p className="small" role="status">{saved}</p>}
      <div className="row"><PixelButton size="sm" disabled={!dirty || Boolean(problem)} loading={busy} onClick={() => void save()}>Save instance settings</PixelButton></div>
      <div className="card small">
        <strong>Set by environment variables (read only)</strong>
        <div>AI model: {ro.llm.available ? `${ro.llm.provider} ${ro.llm.model}` : 'none connected'}. {ro.llm.note}</div>
        <div>Email: {ro.mail.configured ? 'configured' : 'not configured, mail stays in the local outbox'}.</div>
        <div>Company boards: {ro.boards.total} known ({Object.entries(ro.boards.byStatus).map(([k, v]) => `${v} ${k}`).join(', ') || 'none'}).</div>
      </div>
    </div>
  );
}

/** Per-user settings, autopilot, learning, and (admin only) the instance. */
export function SettingsTab() {
  const health = useHealth();
  const [res, setRes] = useState<SettingsResponse | null>(null);
  const [draft, setDraft] = useState<UserSettings | null>(null);
  const [hideRaw, setHideRaw] = useState('');
  const [learning, setLearning] = useState<LearningInfo | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);

  const loadLearning = () => candidateApi.learning().then(setLearning).catch(() => setLearning(null));
  useEffect(() => {
    candidateApi.settings().then((r) => { setRes(r); setDraft(r.settings); setHideRaw(r.settings.feed.hideOlderThanDays?.toString() ?? ''); }).catch((e: Error) => setError(e.message));
    void loadLearning();
  }, []);

  if (error && !res) return <p className="err" role="alert">{error}</p>;
  if (!res || !draft) return <p className="muted">Loading settings…</p>;

  const emailOff = !res.meta.emailAvailable || emailIsOff(health);
  const set = (f: (s: UserSettings) => void) => { setSaved(''); setDraft((d) => { const c = structuredClone(d!); f(c); return c; }); };
  const setHide = (raw: string) => { setHideRaw(raw); const v = parseHideDays(raw); if (v !== undefined) set((s) => { s.feed.hideOlderThanDays = v; }); };
  const patch = diffSettings(res.settings, draft);
  const problem = settingsProblem(draft, hideRaw);
  const dirty = Object.keys(patch).length > 0;
  const qh = draft.notifications.quietHours;

  const save = async () => {
    setBusy(true); setError(''); setSaved('');
    try {
      const r = await candidateApi.saveSettings(patch);
      setRes(r); setDraft(r.settings); setHideRaw(r.settings.feed.hideOlderThanDays?.toString() ?? ''); setSaved('Saved.');
      void loadLearning();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="hc-settings">
      <PixelPanel title="Autopilot" tone="cream">
        <div className="stack">
          <Switch label="Autopilot" checked={draft.autopilot.enabled} onChange={(v) => set((s) => { s.autopilot.enabled = v; })} hint={draft.autopilot.enabled ? 'On' : 'Off'} />
          <p className="small" style={{ margin: 0 }}><strong>What it does:</strong> in the background Humpty re-checks open jobs against your profile and, when it finds new matches you have not seen, sends you one grouped notification.</p>
          <p className="small" style={{ margin: 0 }}><strong>What it does NOT do:</strong> it never applies, asks for an introduction, messages an employer, shares your details or changes your profile. It only tells you. Nothing leaves without your yes.</p>
          <fieldset className="hc-fieldset" disabled={!draft.autopilot.enabled} data-testid="autopilot-actions">
            <legend className="small">Extra things autopilot may do for you (each one stays in this app)</legend>
            <Switch label="Check a role is still open before telling me" checked={draft.autopilot.checkLiveness} onChange={(v) => set((s) => { s.autopilot.checkLiveness = v; })} hint="Reads only the public posting or job board (cached for hours). Closed roles are not announced." />
            <label className="small">Pre-draft a tailored CV and cover letter for the top&nbsp;
              <select className="px-input-inline" value={draft.autopilot.tailorTop} onChange={(e) => set((s) => { s.autopilot.tailorTop = Number(e.target.value); })}>
                {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n === 0 ? 'none' : n}</option>)}
              </select>
              &nbsp;new matches
            </label>
            <span className="small muted">Built only from your profile, saved under Tracker &gt; Drafts for you to read and correct, at most 3 a day. Never sent or submitted.</span>
            <Switch label="Put jobs I like on my tracker" checked={draft.autopilot.autoTrackSaved} onChange={(v) => set((s) => { s.autopilot.autoTrackSaved = v; })} hint="Jobs you thumbs-up are added to your tracker as Saved." />
          </fieldset>
          <p className="small muted" style={{ margin: 0 }}>Follow-up reminders: when the follow-up date on a tracked application passes, Humpty reminds you once (respecting quiet hours) with a message you can send yourself.</p>
        </div>
      </PixelPanel>

      <PixelPanel title="Notifications" tone="cream">
        <div className="stack">
          <label className="small">How often&nbsp;
            <select className="px-input-inline" value={draft.notifications.digest} onChange={(e) => set((s) => { s.notifications.digest = e.target.value as UserSettings['notifications']['digest']; })}>
              {(Object.keys(DIGEST_LABEL) as Array<keyof typeof DIGEST_LABEL>).map((k) => <option key={k} value={k}>{DIGEST_LABEL[k]}</option>)}
            </select>
          </label>
          <label className="small">Minimum fit to notify&nbsp;
            <select className="px-input-inline" value={draft.notifications.minFit} onChange={(e) => set((s) => { s.notifications.minFit = e.target.value as UserSettings['notifications']['minFit']; })}>
              {(Object.keys(FIT_LABEL) as Array<keyof typeof FIT_LABEL>).map((k) => <option key={k} value={k}>{FIT_LABEL[k]}</option>)}
            </select>
          </label>
          <label className="small">Where&nbsp;
            <select className="px-input-inline" value={draft.notifications.channel} onChange={(e) => set((s) => { s.notifications.channel = e.target.value as 'in-app' | 'email'; })}>
              <option value="in-app">In the app (Outbox)</option>
              <option value="email" disabled={emailOff}>Email{emailOff ? ' (not available)' : ''}</option>
            </select>
          </label>
          {emailOff && <p className="small muted" style={{ margin: 0 }} data-testid="email-note">This server is not set up to send email, so notifications go to your Outbox in the app only. The server owner can turn email on.</p>}
          <Switch label="Quiet hours" checked={qh.enabled} hint="Nothing is sent inside this window; held notifications go out afterwards." onChange={(v) => set((s) => { s.notifications.quietHours.enabled = v; if (v && s.notifications.quietHours.timezone === 'UTC') s.notifications.quietHours.timezone = browserTz(); })} />
          {qh.enabled && (
            <div className="row">
              <label className="small">From&nbsp;<input className="px-input-inline hc-input hc-input--xs" type="time" value={qh.start} onChange={(e) => set((s) => { s.notifications.quietHours.start = e.target.value; })} /></label>
              <label className="small">To&nbsp;<input className="px-input-inline hc-input hc-input--xs" type="time" value={qh.end} onChange={(e) => set((s) => { s.notifications.quietHours.end = e.target.value; })} /></label>
              <span className="small muted">{qh.timezone}</span>
            </div>
          )}
        </div>
      </PixelPanel>

      <PixelPanel title="Your job feed" tone="cream">
        <div className="stack">
          <label className="small">Hide jobs older than (days, empty = never)&nbsp;<input className="px-input-inline hc-input hc-input--xs" inputMode="numeric" value={hideRaw} onChange={(e) => setHide(e.target.value)} /></label>
          <Switch label="Exploration" checked={draft.feed.exploration} onChange={(v) => set((s) => { s.feed.exploration = v; })} hint="About one result in ten comes from outside what you usually pick, so Humpty does not trap you in a bubble." />
          <Switch label="Learned ranking" checked={draft.feed.learnedRanking} onChange={(v) => set((s) => { s.feed.learnedRanking = v; })} hint="Small adjustments (never more than 6 points) from your own saves, passes and votes. Off also stops recording them." />
        </div>
      </PixelPanel>

      {problem && <p className="err" role="alert">{problem}</p>}
      {error && <p className="err" role="alert">{error}</p>}
      <div className="row hc-savebar">
        <PixelButton disabled={!dirty || Boolean(problem)} loading={busy} onClick={() => void save()}>Save settings</PixelButton>
        {saved && <span role="status" className="small">{saved}</span>}
        {!dirty && !saved && <span className="small muted">No unsaved changes.</span>}
      </div>

      <PixelPanel title="What Humpty learned about me" tone="cream"><Learning info={learning} onWiped={() => void loadLearning()} /></PixelPanel>

      {res.meta.isAdmin && <PixelPanel title="Instance" tone="cream"><Instance /></PixelPanel>}
    </div>
  );
}
