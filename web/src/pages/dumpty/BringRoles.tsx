import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { PublicJob } from '../../../../shared/types';
import { api } from '../../api';
import { employerApi, isLiveDetect } from '../../api.employer';
import type { AdoptResult, DetectResult, EmployerCompany, LiveDetect } from '../../api.employer';
import { useAuth } from '../../auth';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelInput } from '../../pixel/ui/PixelInput';
import { PixelPanel } from '../../pixel/ui/PixelPanel';
import { PixelTag } from '../../pixel/ui/PixelTag';
import { clearInvite, readInvite } from '../public/publicLogic';
import type { PendingInvite } from '../public/publicLogic';
import { ClaimPanel } from './ClaimPanel';
import { detectedRoles, loadCompanies, splitBoardId } from './employerLogic';

const PREVIEW = 8;

function CompanyRoles({ name, claimedHint }: { name: string; claimedHint?: boolean }) {
  const nav = useNavigate();
  const [roles, setRoles] = useState<PublicJob[] | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => { employerApi.rolesOf(name).then((r) => setRoles(r.jobs.filter((j) => j.company.toLowerCase() === name.toLowerCase()))).catch((e: Error) => setErr(e.message)); }, [name]);
  const brief = async (r: PublicJob) => {
    setBusy(r.id); setErr('');
    // a claimed board imports the posting into the brief (and ties the role to the verified company); otherwise a blank brief
    try { const c = r.claimed ? await employerApi.roleFromJob(r.id).catch(() => api.dumpty.createRole(r.title, r.company)) : await api.dumpty.createRole(r.title, r.company); nav(`/dumpty/${c.role.id}`); } catch (e) { setErr((e as Error).message); setBusy(''); }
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

/** The domain to prove, then adopt. Shared by the detect result and an invite. */
function AdoptForm({ provider, token, initialDomain, onAdopted }: { provider: string; token: string; initialDomain: string; onAdopted(r: AdoptResult): void }) {
  const [domain, setDomain] = useState(initialDomain);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const adopt = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try { onAdopted(await employerApi.adopt({ provider, token, domain: domain.trim() })); } catch (er) { setErr((er as Error).message); } finally { setBusy(false); }
  };
  return (
    <form className="stack" onSubmit={adopt} aria-label="Adopt this board">
      <PixelInput label="Company domain" hint="The domain you will prove you control in the next step, like example.com." value={domain} onChange={(e) => setDomain(e.target.value)} required minLength={3} maxLength={120} placeholder="example.com" />
      {err && <p className="err" role="alert">{err}</p>}
      <PixelButton type="submit" loading={busy}>Adopt this board</PixelButton>
      <p className="small muted">Adopting copies the roles onto Humpty&rsquo;s job board with a link back to your page. Nothing is posted anywhere else, and nobody is contacted.</p>
    </form>
  );
}

function Found({ d, onAdopted }: { d: LiveDetect; onAdopted(r: AdoptResult): void }) {
  const roles = detectedRoles(d);
  return (
    <div className="stack emp-found">
      <div className="row"><PixelTag tone="info">{d.provider}</PixelTag><strong>{d.company}</strong></div>
      <p role="status"><strong>{d.message}</strong> on {d.company}&rsquo;s own {d.provider} board.</p>
      <ul className="list emp-preview" aria-label="Preview of open roles">
        {roles.slice(0, PREVIEW).map((r, i) => <li key={`${r.title}${i}`}>{r.title} <span className="small muted">· {r.location || 'location not stated'}</span></li>)}
      </ul>
      {d.openRoles > PREVIEW && <p className="small muted">…and {d.openRoles - Math.min(PREVIEW, roles.length)} more.</p>}
      <AdoptForm provider={d.provider} token={d.token} initialDomain={d.domain ?? ''} onAdopted={onAdopted} />
    </div>
  );
}

/** Someone followed an invite link (/join) and signed up: their company is already picked, only the domain is left to confirm. */
function Invited({ invite, onAdopted, onDismiss }: { invite: PendingInvite; onAdopted(r: AdoptResult): void; onDismiss(): void }) {
  const board = invite.boardIds.map(splitBoardId).find((b) => b !== null);
  return (
    <div className="stack emp-found" aria-label={`Invitation to claim ${invite.company}`}>
      <div className="row row--between">
        <span className="row"><PixelTag tone="good">Invited</PixelTag><strong>{invite.company}</strong></span>
        <PixelButton variant="ghost" onClick={onDismiss}>Not now</PixelButton>
      </div>
      <p>You were invited to claim {invite.company}&rsquo;s roles. {board ? `They are read from its ${board.provider} board. Confirm the company domain, then prove you control it.` : `Paste ${invite.company}'s careers page below and Dumpty will find its roles.`}</p>
      {board && <AdoptForm provider={board.provider} token={board.token} initialDomain="" onAdopted={onAdopted} />}
    </div>
  );
}

function ClaimStep({ c }: { c: EmployerCompany }) {
  const [id, setId] = useState(c.id ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const board = c.boards[0];
  if (c.claimed && !id) return <p className="small" role="status"><PixelTag tone="good">Claimed</PixelTag> {c.name} ({c.domain}) is yours. Its roles still point to your own apply link.</p>;
  if (id) return <ClaimPanel companyId={id} domain={c.domain} name={c.name} />;
  if (!board || !c.domain) return <p className="small muted">These are roles you wrote here. To claim {c.name}, paste its careers page above so Dumpty can find the board.</p>;
  // ponytail: GET /api/dumpty/companies sends no company id, and a claim needs one. Adopting the same board again returns the
  // same company row (it also re-reads the board, and counts toward 10 adoptions an hour). Use `c.id` once the endpoint sends it.
  const start = async () => {
    setBusy(true); setErr('');
    try { setId((await employerApi.adopt({ provider: board.provider, token: board.token, domain: c.domain })).company.id); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="stack">
      <div className="row"><PixelTag tone="warn">Not claimed yet</PixelTag><PixelButton size="sm" loading={busy} onClick={() => void start()}>Claim {c.domain}</PixelButton></div>
      {err && <p className="err" role="alert">{err}</p>}
    </div>
  );
}

function Companies({ list, openKey, onOpen }: { list: EmployerCompany[]; openKey: string | null; onOpen(key: string | null): void }) {
  if (list.length === 0) return null;
  return (
    <div className="stack">
      <h4>Your companies</h4>
      <ul className="list">
        {list.map((c) => {
          const key = c.name.toLowerCase();
          const open = openKey === key;
          return (
            <li key={key} className="card">
              <div className="row row--between">
                <span>
                  <strong>{c.name}</strong> <span className="small muted">{c.domain}</span>{' '}
                  {c.claimed && <PixelTag tone="good">Claimed</PixelTag>}
                  <span className="small muted"> {c.jobCount} on the job board · {c.roleCount} {c.roleCount === 1 ? 'brief' : 'briefs'}</span>
                </span>
                <PixelButton size="sm" variant="secondary" aria-expanded={open} onClick={() => onOpen(open ? null : key)}>{open ? 'Hide' : 'Roles and claim'}</PixelButton>
              </div>
              {open && (
                <div className="stack" style={{ marginTop: 12 }}>
                  {c.roles.length > 0 && (
                    <div className="stack">
                      <h4>Your briefs</h4>
                      <div className="row">{c.roles.map((r) => <Link key={r.id} className="emp-link" to={`/dumpty/${r.id}`}>{r.title}</Link>)}</div>
                    </div>
                  )}
                  {(c.boards.length > 0 || c.id) && <CompanyRoles name={c.name} claimedHint={c.claimed ? undefined : false} />}
                  <ClaimStep c={c} />
                </div>
              )}
            </li>
          );
        })}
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
  const [companies, setCompanies] = useState<EmployerCompany[]>([]);
  const [listNote, setListNote] = useState('');
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [invite, setInvite] = useState<PendingInvite | null>(() => readInvite(window.localStorage));

  const loadCompaniesList = useCallback(() => {
    employerApi.companies()
      .then((r) => { setCompanies(r.companies); setListNote(''); })
      .catch(() => {
        // the server list is the source of truth; what an older version kept in this browser is only a stand-in while it is down
        const old = loadCompanies(userId, window.localStorage);
        setCompanies(old.map((c) => ({ id: c.id, name: c.name || c.domain, domain: c.domain, claimed: false, boards: [], roleCount: 0, roles: [], jobCount: 0 })));
        setListNote(old.length ? 'Could not load your companies from the server. These are the ones this browser remembered; counts and claim status may be out of date.' : 'Could not load your companies from the server. Reload to try again.');
      });
  }, [userId]);
  useEffect(() => { loadCompaniesList(); }, [loadCompaniesList]);

  const detect = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(''); setDet(null); setAdopted(null);
    try { setDet(await employerApi.detect(input.trim())); } catch (er) { setErr((er as Error).message); } finally { setBusy(false); }
  };
  const dropInvite = useCallback(() => { clearInvite(window.localStorage); setInvite(null); }, []);
  const onAdopted = useCallback((r: AdoptResult) => { setAdopted(r); dropInvite(); loadCompaniesList(); }, [dropInvite, loadCompaniesList]);

  return (
    <PixelPanel title={title} tone="cream">
      <div className="stack">
        {invite && !adopted && <Invited invite={invite} onAdopted={onAdopted} onDismiss={dropInvite} />}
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

        {listNote && <p className="small emp-miss" role="status">{listNote}</p>}
        {!adopted && <Companies list={companies} openKey={openKey} onOpen={setOpenKey} />}
      </div>
    </PixelPanel>
  );
}
