import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { PixelButton } from '../pixel/ui/PixelButton';
import { PixelInput } from '../pixel/ui/PixelInput';
import { PixelPanel } from '../pixel/ui/PixelPanel';

/** The existing erase flow (DELETE /api/me with the password), shared by the account page and the privacy page. */
export function DeleteAccountPanel({ role }: { role: 'candidate' | 'company' }) {
  const { logout } = useAuth();
  const nav = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const erase = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await api.deleteAccount(password); await logout(); nav('/', { replace: true }); } catch (err) { setError(err instanceof Error ? err.message : 'something went wrong'); } finally { setBusy(false); }
  };
  return (
    <PixelPanel title="Delete my account" tone="glass">
      <p className="small">This permanently deletes your profile{role === 'company' ? ', your roles (including any listed on the job board) and their pipelines' : ', your tracker and your introductions'}. It cannot be undone.</p>
      {!confirm ? <PixelButton variant="secondary" onClick={() => setConfirm(true)}>Delete my account…</PixelButton> : (
        <form className="stack" onSubmit={(e) => void erase(e)}>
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
  );
}
