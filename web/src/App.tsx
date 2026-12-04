import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { Layout } from './components/Layout';
import { useAuth } from './auth';
import { Landing } from './pages/Landing';
import { AuthPage } from './pages/AuthPage';
import { HumptyApp } from './pages/HumptyApp';
import { DumptyApp } from './pages/DumptyApp';
import { OutboxPage } from './pages/OutboxPage';
import { DocsPage } from './pages/DocsPage';
import { NotFound } from './pages/NotFound';
import { AccountPage, ForgotPage, ResetPage, VerifyPage } from './pages/AccountPages';
import { JobPage, JobsPage, JoinPage } from './pages/public/PublicPages';
import { AdminPage } from './pages/admin/AdminPage';
import { PrivacyPage } from './pages/humpty/PrivacyPage';

function Guard({ role }: { role?: 'candidate' | 'company' }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <p className="app-loading">Loading…</p>;
  if (!user) return <Navigate to="/login" state={{ from: loc.pathname, role }} replace />;
  if (role && user.role !== role) return <Navigate to={user.role === 'candidate' ? '/humpty' : '/dumpty'} replace />;
  return <Outlet />;
}

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Landing />} />
        <Route path="login" element={<AuthPage mode="login" />} />
        <Route path="signup" element={<AuthPage mode="signup" />} />
        <Route path="docs" element={<DocsPage />} />
        <Route path="forgot" element={<ForgotPage />} />
        <Route path="reset" element={<ResetPage />} />
        <Route path="verify" element={<VerifyPage />} />
        <Route path="jobs" element={<JobsPage />} />
        <Route path="jobs/:id" element={<JobPage />} />
        <Route path="join" element={<JoinPage />} />
        <Route element={<Guard role="candidate" />}>
          <Route path="humpty/privacy" element={<PrivacyPage />} />
          <Route path="humpty/*" element={<HumptyApp />} />
        </Route>
        <Route element={<Guard role="company" />}>
          <Route path="dumpty/*" element={<DumptyApp />} />
        </Route>
        <Route element={<Guard />}>
          <Route path="outbox" element={<OutboxPage />} />
          <Route path="account" element={<AccountPage />} />
          <Route path="admin" element={<AdminPage />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
