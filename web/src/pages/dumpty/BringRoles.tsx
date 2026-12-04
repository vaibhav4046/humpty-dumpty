import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api';
import { employerApi, isLiveDetect } from '../../api.employer';
import type { AdoptResult, DetectResult, LiveDetect, PublicRole } from '../../api.employer';
import { useAuth } from '../../auth';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelInput } from '../../pixel/ui/PixelInput';
import { PixelPanel } from '../../pixel/ui/PixelPanel';
import { PixelTag } from '../../pixel/ui/PixelTag';
import { ClaimPanel } from './ClaimPanel';
import { loadCompanies, saveCompany } from './employerLogic';
import type { SavedCompany } from './employerLogic';

const PREVIEW = 8;

function CompanyRoles({ name, claimedHint }: { name: string; claimedHint?: boolean }) {
  const nav = useNavigate();
  const [roles, setRoles] = useState<PublicRole[] | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => { employerApi.rolesOf(name).then((r) => setRoles(r.jobs.filter((j) => j.company.toLowerCase() === name.toLowerCase()))).catch((e: Error) => setErr(e.message)); }, [name]);
  const brief = async (r: PublicRole) => {
    setBusy(r.id); setErr('');
    try { const c = await api.dumpty.createRole(r.title, r.company); nav(`/dumpty/${c.role.id}`); } catch (e) { setErr((e as Error).message); setBusy(''); }
  };
  if (err && !roles) return <p className="err" role="alert">{err}</p>;
  if (!roles) return <p className="muted small">Loading the roles…</p>;
  if (roles.length === 0) return <p className="muted small">No roles from this board are on the job board yet.</p>;
  return (
    <div className="stack">
      <h4>{roles.length} {roles.length === 1 ? 'role' : 'roles'} on the job board{claimedHint === false ? ' (claim to mark them as yours)' : ''}</h4>
      <ul className="list emp-rolelist">
        {roles.slice(0, 12).map((r) => (
          <li key={r.id} className="row row--between">
            <span><strong>{r.title}</strong> <span className="small muted">{r.location || 'Location not stated'} · {r.remote}</span></span>
            <span className="row">
              {r.claimed && <PixelTag tone="good">Claimed</PixelTag>}
              <PixelButton size="sm" variant="secondary" loading={busy === r.id} onClick={() => void brief(r)}>Brief Dumpty</PixelButton>
            </span>
          </li>
        ))}
      </ul>
      {roles.length > 12 && <p className="small muted">Showing 12 of {roles.length}.</p>}
      {err && <p className="err" role="alert">{err}</p>}
      <p className="small muted">&ldquo;Brief Dumpty&rdquo; opens a hiring brief for that role. Your listing and its apply link stay as they are on your own careers page.</p>
    </div>
  );
}

function Found({ d, onAdopted }: { d: LiveDetect; onAdopted(r: AdoptResult): void }) {
  const [domain, setDomain] = useState(d.domain ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const adopt = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try { onAdopted(await employerApi.adopt({ provider: d.provider, token: d.token, domain: domain.trim() })); } catch (er) { setErr((er as Error).message); } finally { setBusy(false); }
  };
  return (
    <form className="stack emp-found" onSubmit={adopt} aria-label="Adopt this board">
      <div className="row"><PixelTag tone="info">{d.provider}</PixelTag><strong>{d.company}</strong></div>
      <p role="status"><strong>{d.message}</strong> on {d.company}&rsquo;s own {d.provider} board.</p>
      <ul className="list emp-preview" aria-label="Preview of open roles">
        {d.titles.slice(0, PREVIEW).map((t, i) => <li key={`${t}${i}`}>{t}</li>)}
      </ul>
      {d.openRoles > PREVIEW && <p className="small muted">…and {d.openRoles - Math.min(PREVIEW, d.titles.length)} more.</p>}
      <PixelInput label="Company domain" hint="The domain you will prove you control in the next step, like example.com." value={domain} onChange={(e) => setDomain(e.target.value)} required minLength={3} maxLength={120} placeholder="example.com" />
      {err && <p className="err" role="alert">{err}</p>}
      <PixelButton type="submit" loading={busy}>Adopt this board</PixelButton>
      <p className="small muted">Adopting copies the roles onto Humpty&rsquo;s job board with a link back to your page. Nothing is posted anywhere else, and nobody is contacted.</p>
    </form>
  );
}

function SavedCompanies({ list, openId, onOpen }: { list: SavedCompany[]; openId: string | null; onOpen(id: string | null): void }) {
  if (list.length === 0) return null;
  return (
    <div className="stack">
      <h4>Your companies</h4>
      <ul className="list">
        {list.map((c) => (
          <li key={c.id} className="card">
            <div className="row row--between">
              <span><strong>{c.name}</strong> <span className="small muted">{c.domain}</span></span>
              <PixelButton size="sm" variant="secondary" aria-expanded={openId === c.id} onClick={() => onOpen(openId === c.id ? null : c.id)}>{openId === c.id ? 'Hide' : 'Roles and claim'}</PixelButton>
            </div>
            {openId === c.id && <div className="stack" style={{ marginTop: 12 }}><CompanyRoles name={c.name} /><ClaimPanel companyId={c.id} domain={c.domain} name={c.name} /></div>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Paste a careers URL or company domain; we find the ATS board, preview the roles, adopt them, then claim the domain. */
export function BringRoles({ title = 'Bring your roles', onNeedChat }: { title?: string; onNeedChat?: () => void }) {
  const { user } = useAuth();
  const userId = user?.id ?? 'anon';
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [det, setDet] = useState<DetectResult | null>(null);
  const [adopted, setAdopted] = useState<AdoptResult | null>(null);
  const [saved, setSaved] = useState<SavedCompany[]>(() => loadCompanies(userId, window.localStorage));
  const [openId, setOpenId] = useState<string | null>(null);

  const detect = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(''); setDet(null); setAdopted(null);
    try { setDet(await employerApi.detect(input.trim())); } catch (er) { setErr((er as Error).message); } finally { setBusy(false); }
  };
  const onAdopted = useCallback((r: AdoptResult) => {
    setAdopted(r);
    setSaved(saveCompany(userId, window.localStorage, { id: r.company.id, name: r.company.name, domain: r.company.domain }));
  }, [userId]);

  return (
    <PixelPanel title={title} tone="cream">
      <div className="stack">
        <p>Paste your careers page or your company domain. Dumpty finds the roles you already publish, so you do not retype anything.</p>
        <form className="emp-detect" onSubmit={detect}>
          <PixelInput label="Careers page or company domain" hideLabel value={input} onChange={(e) => setInput(e.target.value)} placeholder="https://boards.greenhouse.io/yourco  or  yourco.com" required minLength={3} maxLength={300} autoComplete="off" />
          <PixelButton type="submit" loading={busy}>Find my roles</PixelButton>
        </form>
        <p className="small muted">We read your public careers page once, politely. Nothing is posted on your behalf and no candidate is contacted without their yes.</p>
        {err && <p className="err" role="alert">{err}</p>}

        {det && !det.found && <p className="small emp-miss" role="status">{det.note} You can still write a role by chatting with Dumpty{onNeedChat ? '' : ' from the roles screen'}.</p>}
        {det && det.found && !('live' in det && det.live) && <p className="small emp-miss" role="status">Found {det.provider}, but: {det.note}</p>}
        {det && isLiveDetect(det) && !adopted && <Found d={det} onAdopted={onAdopted} />}

        {adopted && (
          <div className="stack emp-adopted">
            <p role="status"><strong>Board adopted.</strong> {adopted.scan.error ? `The first read had a problem: ${adopted.scan.error}.` : `${adopted.scan.fetched} ${adopted.scan.fetched === 1 ? 'role was' : 'roles were'} read from ${adopted.company.name}${adopted.scan.added ? ` and ${adopted.scan.added} added to the job board` : ' (already on the job board)'}.`}</p>
            <CompanyRoles name={adopted.company.name} claimedHint={adopted.company.claimed_by ? undefined : false} />
            <h4>Claim {adopted.company.domain}</h4>
            <ClaimPanel companyId={adopted.company.id} domain={adopted.company.domain} name={adopted.company.name} />
          </div>
        )}

        {!adopted && <SavedCompanies list={saved} openId={openId} onOpen={setOpenId} />}
      </div>
    </PixelPanel>
  );
}
