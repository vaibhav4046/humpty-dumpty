import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { PublicJob } from '../../../../shared/types';
import { ApiError, api } from '../../api';
import type { InviteInfo, PublicJobsPage } from '../../api';
import { useAuth } from '../../auth';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { Sprite } from '../../pixel';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { PixelInput } from '../../pixel/ui/PixelInput';
import { PixelPanel } from '../../pixel/ui/PixelPanel';
import { PixelTag } from '../../pixel/ui/PixelTag';
import '../../styles/public.css';
import { cleanToken, countLine, pageCount, pageParam, payText, safeHttpUrl, saveInvite } from './publicLogic';

const place = (j: PublicJob): string => [j.location || 'Location not stated', j.remote].join(' · ');
/** A role the employer listed here themselves has nothing to claim; one read from a careers board does. */
const isDirect = (j: PublicJob): boolean => j.source === 'company';

/** "Is this your company?" Signed-out people go to employer sign-up, a signed-in employer straight to the claim screen. */
function ClaimAside({ company }: { company?: string }) {
  const { user } = useAuth();
  return (
    <PixelPanel title="Hiring?" titleAs="h2" tone="cream" as="aside">
      <div className="pub-aside">
        <Sprite who="dumpty" scale={3} state="idle" label="" />
        <div className="stack">
          <p className="small">{company ? `Do you work at ${company}?` : 'Is one of these your company?'} Roles marked with a careers board were read from public careers pages. Prove you control the company domain and they are marked as yours, still pointing at your own apply link.</p>
          {user?.role === 'candidate'
            ? <p className="small muted">You are signed in as a candidate. Claiming needs an employer account.</p>
            : <Link className="px-btn px-btn--secondary pub-btn" to={user ? '/dumpty/bring' : '/signup?role=company'}>Is this your company? Claim these roles</Link>}
        </div>
      </div>
    </PixelPanel>
  );
}

/** /jobs: every open role employers publish themselves. No sign-in, no personal data. */
export function JobsPage() {
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const q = sp.get('q') ?? '';
  const page = pageParam(sp.get('page'));
  const [draft, setDraft] = useState(q);
  const [data, setData] = useState<PublicJobsPage | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  useDocumentTitle(q ? `Open roles matching "${q}"` : 'Open roles');

  useEffect(() => setDraft(q), [q]);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    api.publicJobs(q, page)
      .then((d) => { if (alive) { setData(d); setErr(''); } })
      .catch((e: Error) => alive && setErr(e.message))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [q, page]);

  const go = (nextQ: string, nextPage: number) => setSp({ ...(nextQ ? { q: nextQ } : {}), ...(nextPage > 1 ? { page: String(nextPage) } : {}) });
  const pages = data ? pageCount(data.total, data.pageSize) : 1;

  return (
    <div className="pub">
      <header className="pub-head">
        <h1 className="pub-head__h1">Open roles</h1>
        <p className="pub-head__sub">Only roles employers publish themselves: their own careers boards and direct listings. No reposts.</p>
      </header>

      <div className="pub-grid">
        <PixelPanel tone="glass" aria-label="Role list">
          <form className="pub-search" role="search" onSubmit={(e) => { e.preventDefault(); go(draft.trim(), 1); }}>
            <PixelInput label="Search roles" hideLabel type="search" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={60} placeholder="Title, company, skill or place" />
            <PixelButton type="submit" loading={loading && draft.trim() !== q}>Search</PixelButton>
            {q && <PixelButton variant="ghost" onClick={() => go('', 1)}>Clear</PixelButton>}
          </form>

          {err && <p className="err" role="alert">Could not load the roles: {err}</p>}
          {!data && !err && <p className="muted">Loading open roles…</p>}
          {data && (
            <>
              <p className="small pub-count" role="status" aria-busy={loading}>{countLine(data.total, data.page, data.pageSize, q)}</p>
              <ul className="list pub-list" style={{ opacity: loading ? 0.55 : 1 }}>
                {data.jobs.map((j) => (
                  <li key={j.id} className="pub-row">
                    <Link className="pub-row__title" to={`/jobs/${encodeURIComponent(j.id)}`}>{j.title}</Link>
                    <span className="pub-row__co">{j.company}</span>
                    <span className="small muted">{place(j)} · {payText(j)}</span>
                    <span className="row">
                      <PixelTag tone="info">{j.sourceLabel}</PixelTag>
                      {j.claimed && <PixelTag tone="good">Claimed by the company</PixelTag>}
                    </span>
                  </li>
                ))}
              </ul>
              {pages > 1 && (
                <nav className="row pub-pager" aria-label="Pages">
                  <PixelButton size="sm" variant="secondary" disabled={data.page <= 1} onClick={() => go(q, data.page - 1)}>← Newer</PixelButton>
                  <span className="small">Page {data.page} of {pages}</span>
                  <PixelButton size="sm" variant="secondary" disabled={data.page >= pages} onClick={() => go(q, data.page + 1)}>Older →</PixelButton>
                </nav>
              )}
            </>
          )}
        </PixelPanel>

        <div className="stack pub-side">
          {user?.role !== 'company' && (
            <PixelPanel title="Looking?" titleAs="h2" tone="ivory" as="aside">
              <div className="pub-aside">
                <Sprite who="humpty" scale={3} state="idle" label="" />
                <div className="stack">
                  <p className="small">Tell Humpty what you do once. It reads this board for you, says honestly how well each role fits, and nothing about you is shared until you say yes.</p>
                  {user ? <Link className="px-btn px-btn--primary pub-btn" to="/humpty?tab=explore">Open your matches</Link> : <Link className="px-btn px-btn--primary pub-btn" to="/signup">Sign up to have Humpty watch these for you</Link>}
                </div>
              </div>
            </PixelPanel>
          )}
          <ClaimAside />
        </div>
      </div>
    </div>
  );
}

/** /jobs/:id: one public role. The excerpt is short on purpose; the full text lives on the employer's page. */
export function JobPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const [job, setJob] = useState<PublicJob | null | undefined>(undefined);
  const [err, setErr] = useState('');
  useDocumentTitle(job ? `${job.title} at ${job.company}` : 'Open role');

  useEffect(() => {
    let alive = true;
    setJob(undefined); setErr('');
    // ponytail: there is no GET /api/public/jobs/:id, so this searches the public list for the id (the search reads the stored
    // job record, which holds its id) and takes the exact match. Swap for a by-id route when the server has one.
    api.publicJobs(id, 1)
      .then((d) => alive && setJob(d.jobs.find((j) => j.id === id) ?? null))
      .catch((e: Error) => alive && setErr(e.message));
    return () => { alive = false; };
  }, [id]);

  if (err) return <div className="pub"><p className="err" role="alert">Could not load this role: {err}</p><Link className="pub-back" to="/jobs">← All open roles</Link></div>;
  if (job === undefined) return <p className="app-loading">Loading the role…</p>;
  if (job === null) {
    return (
      <div className="pub">
        <header className="pub-head"><h1 className="pub-head__h1">This role is not open any more</h1><p className="pub-head__sub">It was filled, taken down, or the link has a typo.</p></header>
        <Link className="px-btn px-btn--primary pub-btn" to="/jobs">See the open roles</Link>
      </div>
    );
  }

  const source = safeHttpUrl(job.sourceUrl);
  const posted = new Date(job.postedAt);
  return (
    <div className="pub">
      <Link className="pub-back" to="/jobs">← All open roles</Link>
      <header className="pub-head">
        <h1 className="pub-head__h1">{job.title}</h1>
        <p className="pub-head__sub">{job.company} · {place(job)}</p>
      </header>

      <div className="pub-grid">
        <PixelPanel tone="glass" as="article" aria-label="Role details">
          <div className="stack">
            <div className="row">
              <PixelTag tone="info">{job.sourceLabel}</PixelTag>
              {job.claimed ? <PixelTag tone="good">Claimed by the company</PixelTag> : !isDirect(job) && <PixelTag>Not claimed yet</PixelTag>}
            </div>
            <dl className="pub-facts">
              <dt>Pay</dt><dd>{payText(job)}</dd>
              <dt>Level</dt><dd>{job.seniority}</dd>
              <dt>Where</dt><dd>{place(job)}</dd>
              {!Number.isNaN(posted.getTime()) && <><dt>Posted</dt><dd>{posted.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</dd></>}
            </dl>
            {job.skills.length > 0 && <div className="chips" aria-label="Skills named in the posting">{job.skills.map((s) => <PixelTag key={s} tone="info">{s}</PixelTag>)}</div>}
            {job.excerpt && <p className="pub-excerpt">{job.excerpt}{job.excerpt.length >= 240 ? '…' : ''}</p>}
            <p className="small muted">{source ? 'This is the opening of the posting. The full text and the apply button are on the company\u2019s own page.' : isDirect(job) ? 'The employer listed this role here directly. Candidates apply through Humpty, and nothing is shared until they say yes.' : 'This is the opening of the posting. We do not have a working link to the original.'}</p>
            {source && <a className="px-btn px-btn--secondary pub-btn" href={source} target="_blank" rel="noopener noreferrer">Read the full posting on {job.sourceLabel}</a>}
          </div>
        </PixelPanel>

        <div className="stack pub-side">
          {user?.role !== 'company' && (
            <PixelPanel title="Want this one?" titleAs="h2" tone="ivory" as="aside">
              <div className="pub-aside">
                <Sprite who="humpty" scale={3} state="idle" label="" />
                <div className="stack">
                  <p className="small">Humpty tells you honestly how well you fit, tracks whether the posting is still up, and finds roles like it. Nothing about you is shared until you say yes.</p>
                  {user
                    ? <Link className="px-btn px-btn--primary pub-btn" to={`/humpty?review=${encodeURIComponent(job.id)}`}>Open this role in Humpty</Link>
                    : <Link className="px-btn px-btn--primary pub-btn" to="/signup">Sign up to have Humpty watch this for you</Link>}
                </div>
              </div>
            </PixelPanel>
          )}
          {!isDirect(job) && <ClaimAside company={job.company} />}
        </div>
      </div>
    </div>
  );
}

type InviteState = { kind: 'loading' } | { kind: 'invalid' } | { kind: 'error'; message: string } | { kind: 'ok'; token: string; info: InviteInfo };

/** /join?invite=TOKEN: someone was sent a link to claim their company's roles. The token rides in localStorage (the email-confirm link opens a new tab, which would lose sessionStorage) through sign-up. */
export function JoinPage() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const token = cleanToken(sp.get('invite'));
  const [state, setState] = useState<InviteState>(token ? { kind: 'loading' } : { kind: 'invalid' });
  const [tries, setTries] = useState(0);
  useDocumentTitle(state.kind === 'ok' ? `Claim ${state.info.company}'s roles` : 'Invitation');

  useEffect(() => {
    if (!token) { setState({ kind: 'invalid' }); return; }
    let alive = true;
    setState({ kind: 'loading' });
    api.invite(token)
      .then((info) => alive && setState(info && typeof info.company === 'string' && info.company.trim() ? { kind: 'ok', token, info: { company: info.company, boardIds: Array.isArray(info.boardIds) ? info.boardIds : [] } } : { kind: 'invalid' }))
      // a 404 is a bad or expired token (or a server without invites); anything else is a failure worth retrying
      .catch((e: unknown) => alive && setState(e instanceof ApiError && (e.status === 404 || e.status === 400 || e.status === 410) ? { kind: 'invalid' } : { kind: 'error', message: e instanceof Error ? e.message : 'the server did not answer' }));
    return () => { alive = false; };
  }, [token, tries]);

  if (state.kind === 'loading') return <p className="app-loading">Checking your invitation…</p>;

  if (state.kind !== 'ok') {
    return (
      <PixelPanel title="Invitation" titleAs="p" tone="glass" className="pub-join">
        <div className="pub-aside">
          <Sprite who="dumpty" scale={5} state="idle" label="" />
          <div className="stack">
            <h1 className="pub-join__h1">{state.kind === 'invalid' ? 'This invite link is not valid' : 'We could not check this invite'}</h1>
            {state.kind === 'invalid'
              ? <p>It may have been used already, expired, or lost a few characters when it was copied. Ask the person who sent it for a fresh link. You can still bring your company&rsquo;s roles without one.</p>
              : <p role="alert">Something went wrong on our side ({state.message}). The link may be fine, so try again.</p>}
            <div className="row">
              {state.kind === 'error' && <PixelButton onClick={() => setTries((n) => n + 1)}>Try again</PixelButton>}
              <Link className="px-btn px-btn--secondary pub-btn" to={user?.role === 'company' ? '/dumpty/bring' : '/signup?role=company'}>Bring your roles without an invite</Link>
              <Link className="px-btn px-btn--ghost pub-btn" to="/jobs">See open roles</Link>
            </div>
          </div>
        </div>
      </PixelPanel>
    );
  }

  const { info } = state;
  const carry = (to: string) => { saveInvite(window.localStorage, { token: state.token, company: info.company, boardIds: info.boardIds }); nav(to); };
  return (
    <PixelPanel title="Invitation" titleAs="p" tone="glass" className="pub-join">
      <div className="pub-aside">
        <Sprite who="dumpty" scale={5} state="idle" label="" />
        <div className="stack">
          <h1 className="pub-join__h1">You were invited to claim {info.company}&rsquo;s roles</h1>
          <p>{info.company}&rsquo;s open roles are already on this job board, read from its public careers page. Claiming marks them as coming from the company itself and lets you brief Dumpty on any of them.</p>
          <ol className="pub-steps">
            <li>Create an employer account (a minute).</li>
            <li>Prove you control the company domain with a DNS record or a small text file.</li>
            <li>Your roles show as claimed. They keep pointing at your own apply link.</li>
          </ol>
          {user?.role === 'candidate' ? (
            <>
              <p className="small pub-note">You are signed in as a candidate ({user.email}). Claiming a company needs an employer account, so sign out first. This page stays open.</p>
              <div className="row"><PixelButton onClick={() => void logout()}>Sign out</PixelButton></div>
            </>
          ) : user ? (
            <div className="row"><PixelButton onClick={() => carry('/dumpty/bring')}>Claim {info.company}&rsquo;s roles</PixelButton></div>
          ) : (
            <div className="row">
              <PixelButton onClick={() => carry('/signup?role=company')}>Create an employer account</PixelButton>
              <PixelButton variant="secondary" onClick={() => carry('/login')}>I already have one</PixelButton>
            </div>
          )}
          <p className="small muted">Nothing is posted on your behalf and no candidate is contacted without their yes.</p>
        </div>
      </div>
    </PixelPanel>
  );
}
