import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { EmailNotice } from '../components/chrome/EmailNotice';
import { validatePasswordChange } from '../components/chrome/passwordForm';
import type { PasswordErrors } from '../components/chrome/passwordForm';
import { emailConfigured, emailIsOff, emailStatusLabel } from '../components/chrome/status';
import { useHealth } from '../hooks/useHealth';
import { PixelButton } from '../pixel/ui/PixelButton';
import { PixelInput } from '../pixel/ui/PixelInput';
import { PixelPanel } from '../pixel/ui/PixelPanel';
import { McpConnectPanel } from './McpConnect';

const errText = (e: unknown): string => (e instanceof Error ? e.message : 'something went wrong');

// Shown instead of the server's "on its way" line when the server cannot email anything.
const NO_MAIL_DONE = 'Request recorded. This server does not send email, so nothing will arrive in your inbox. Ask the person who runs this server to help you reset your password.';

export function ForgotPage() {
  const [email, setEmail] = useState('');
  const [done, setDone] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const noMail = emailIsOff(useHealth());
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { const r = await api.forgot(email); setDone(noMail ? NO_MAIL_DONE : r.message); } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  };
  return (
    <div className="stack" style={{ maxWidth: 480, margin: '0 auto' }}>
      <PixelPanel title="Forgot your password?" tone="glass">
        <EmailNotice where="forgot" />
        {done ? <p role="status">{done}</p> : (
          <form className="stack" onSubmit={submit}>
            <p className="small muted">{noMail ? 'Enter your email to record a reset request. This server cannot email the link.' : 'Enter your email and we will send a link that works for one hour.'}</p>
            <PixelInput label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
            {error && <p className="err" role="alert">{error}</p>}
            <PixelButton type="submit" loading={busy}>{noMail ? 'Record reset request' : 'Send reset link'}</PixelButton>
          </form>
        )}
        <p className="small muted"><Link to="/login">Back to log in</Link></p>
      </PixelPanel>
    </div>
  );
}

export function ResetPage() {
  const [sp] = useSearchParams();
  const token = sp.get('token') ?? '';
  const nav = useNavigate();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await api.reset(token, password); nav('/login', { replace: true, state: { notice: 'Password changed. Log in with the new one.' } }); } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  };
  return (
    <div className="stack" style={{ maxWidth: 480, margin: '0 auto' }}>
      <PixelPanel title="Choose a new password" tone="glass">
        {!token ? <p className="err" role="alert">This link is incomplete. Ask for a new one from the log-in page.</p> : (
          <form className="stack" onSubmit={submit}>
            <PixelInput label="New password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" hint="At least 8 characters. You will be signed out everywhere else." />
            {error && <p className="err" role="alert">{error}</p>}
            <PixelButton type="submit" loading={busy}>Change password</PixelButton>
          </form>
        )}
      </PixelPanel>
    </div>
  );
}

export function VerifyPage() {
  const [sp] = useSearchParams();
  const token = sp.get('token') ?? '';
  const { refresh } = useAuth();
  const [state, setState] = useState<'working' | 'ok' | 'bad'>('working');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!token) { setState('bad'); setError('This link is incomplete.'); return; }
    api.verify(token).then(() => { setState('ok'); return refresh(); }).catch((e) => { setState('bad'); setError(errText(e)); });
  }, [token, refresh]);
  return (
    <div className="stack" style={{ maxWidth: 480, margin: '0 auto' }}>
      <PixelPanel title="Confirm your email" tone="glass">
        {state === 'working' && <p role="status">Checking your link…</p>}
        {state === 'ok' && <p role="status">Email confirmed. You can now be introduced to people. <Link to="/">Continue</Link></p>}
        {state === 'bad' && <p className="err" role="alert">{error} Log in and use “Resend confirmation” on your account page.</p>}
      </PixelPanel>
    </div>
  );
}

function ChangePasswordPanel() {
  const [f, setF] = useState({ current: '', next: '', confirm: '' });
  const [fieldErrors, setFieldErrors] = useState<PasswordErrors>({});
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => { setF({ ...f, [k]: e.target.value }); setDone(false); };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setDone(false);
    const errs = validatePasswordChange(f);
    setFieldErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try { await api.changePassword(f.current, f.next); setF({ current: '', next: '', confirm: '' }); setDone(true); } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  };
  return (
    <PixelPanel title="Change password" tone="glass">
      <form className="stack" onSubmit={submit} noValidate>
        <PixelInput label="Current password" type="password" value={f.current} onChange={set('current')} autoComplete="current-password" error={fieldErrors.current} />
        <PixelInput label="New password" type="password" value={f.next} onChange={set('next')} autoComplete="new-password" hint="At least 8 characters. Other devices will be signed out." error={fieldErrors.next} />
        <PixelInput label="Confirm new password" type="password" value={f.confirm} onChange={set('confirm')} autoComplete="new-password" error={fieldErrors.confirm} />
        {error && <p className="err" role="alert">{error}</p>}
        {done && <p role="status" className="small">Password changed. This device stays signed in; every other device was signed out.</p>}
        <div className="row"><PixelButton type="submit" loading={busy}>Change password</PixelButton></div>
      </form>
    </PixelPanel>
  );
}

export function AccountPage() {
  const { user, logout, refresh } = useAuth();
  const nav = useNavigate();
  const configured = emailConfigured(useHealth());
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!user) return null;

  const resend = async () => {
    setError(''); setMsg('');
    try { await api.resendVerification(); setMsg('Sent. Check your inbox (and spam).'); await refresh(); } catch (e) { setError(errText(e)); }
  };
  const erase = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await api.deleteAccount(password); await logout(); nav('/', { replace: true }); } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  };

  return (
    <div className="stack" style={{ maxWidth: 640, margin: '0 auto' }}>
      <PixelPanel title="Your account" tone="glass">
        <dl className="xp__facts">
          <dt>Name</dt><dd>{user.name}</dd>
          <dt>Email</dt><dd>{user.email} {emailStatusLabel(user.verified, configured)}</dd>
          <dt>Type</dt><dd>{user.role === 'candidate' ? 'Candidate (Humpty)' : 'Hiring (Dumpty)'}</dd>
        </dl>
        {!user.verified && <PixelButton size="sm" variant="secondary" onClick={() => void resend()}>Resend confirmation</PixelButton>}
        {msg && <p role="status" className="small">{msg}</p>}
      </PixelPanel>

      <ChangePasswordPanel />

      <McpConnectPanel />

      <PixelPanel title="Your data" tone="glass">
        <p className="small">Download everything this service holds about you as one JSON file: profile, tracker, votes, intros, messages, emails{user.role === 'company' ? ', roles and pipelines' : ''}.</p>
        <a className="px-btn px-btn--secondary px-btn--sm" href="/api/me/export" download>Download my data</a>
      </PixelPanel>

      <PixelPanel title="Delete my account" tone="glass">
        <p className="small">This permanently deletes your profile{user.role === 'company' ? ', your roles (including any listed on the job board) and their pipelines' : ', your tracker and your introductions'}. It cannot be undone.</p>
        {!confirm ? <PixelButton variant="secondary" onClick={() => setConfirm(true)}>Delete my account…</PixelButton> : (
          <form className="stack" onSubmit={erase}>
            <PixelInput label="Type your password to confirm" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
            {error && <p className="err" role="alert">{error}</p>}
            <div className="row">
              <PixelButton type="submit" loading={busy}>Delete everything</PixelButton>
              <PixelButton variant="ghost" onClick={() => { setConfirm(false); setPassword(''); setError(''); }}>Cancel</PixelButton>
            </div>
          </form>
        )}
        {!confirm && error && <p className="err" role="alert">{error}</p>}
      </PixelPanel>
    </div>
  );
}
