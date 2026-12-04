import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError } from '../api';
import { useAuth } from '../auth';
import { EmailNotice } from '../components/chrome/EmailNotice';
import { PixelButton } from '../pixel/ui/PixelButton';
import { PixelInput } from '../pixel/ui/PixelInput';
import { PixelPanel } from '../pixel/ui/PixelPanel';
import { Sprite } from '../pixel';

// Same wording whether or not the address is taken, so the form does not confirm that an account exists.
const DUPLICATE_SIGNUP = 'We could not create that account. If you already have one, log in or reset your password.';

export function AuthPage({ mode }: { mode: 'login' | 'signup' }) {
  const { user, login, signup } = useAuth();
  const nav = useNavigate();
  const notice = (useLocation().state as { notice?: string } | null)?.notice;
  const [params] = useSearchParams();
  const [role, setRole] = useState<'candidate' | 'company'>(params.get('role') === 'company' ? 'company' : 'candidate');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={user.role === 'candidate' ? '/humpty' : '/dumpty'} replace />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const u = mode === 'login' ? await login(email, password) : await signup({ email, name, password, role });
      nav(u.role === 'candidate' ? '/humpty' : '/dumpty', { replace: true });
    } catch (err) {
      setError(mode === 'signup' && err instanceof ApiError && err.status === 409 ? DUPLICATE_SIGNUP : err instanceof Error ? err.message : 'something went wrong');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack" style={{ maxWidth: 480, margin: '0 auto' }}>
      <PixelPanel title={mode === 'login' ? 'Log in' : 'Create account'} tone="glass">
        <form className="stack" onSubmit={submit}>
          {mode === 'signup' && <EmailNotice where="signup" />}
          {mode === 'signup' && (
            <fieldset className="row" style={{ border: 0, padding: 0 }}>
              <legend className="small muted">I am…</legend>
              <PixelButton variant={role === 'candidate' ? 'primary' : 'secondary'} size="sm" aria-pressed={role === 'candidate'} onClick={() => setRole('candidate')}>
                <Sprite who="humpty" scale={1} label="" /> a candidate
              </PixelButton>
              <PixelButton variant={role === 'company' ? 'primary' : 'secondary'} size="sm" aria-pressed={role === 'company'} onClick={() => setRole('company')}>
                <Sprite who="dumpty" scale={1} label="" /> hiring
              </PixelButton>
            </fieldset>
          )}
          {mode === 'signup' && <PixelInput label="Name" value={name} onChange={(e) => setName(e.target.value)} required minLength={1} maxLength={80} autoComplete="name" />}
          <PixelInput label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
          <PixelInput label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} hint={mode === 'signup' ? 'At least 8 characters.' : undefined} />
          {notice && <p role="status" className="small">{notice}</p>}
          {error && <p className="err" role="alert">{error}</p>}
          <PixelButton type="submit" loading={busy}>{mode === 'login' ? 'Log in' : 'Create account'}</PixelButton>
          <p className="small muted">
            {mode === 'login' ? <>New here? <Link to="/signup">Create an account</Link> · <Link to="/forgot">Forgot password?</Link></> : <>Have an account? <Link to="/login">Log in</Link></>}
          </p>
        </form>
      </PixelPanel>
    </div>
  );
}
