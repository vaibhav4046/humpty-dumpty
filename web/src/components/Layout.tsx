import { Outlet, useLocation } from 'react-router-dom';
import { PixelWorld } from '../pixel';
import { PixelButton } from '../pixel/ui/PixelButton';
import { api } from '../api';
import { useAuth } from '../auth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useHealth } from '../hooks/useHealth';
import { SafeBoundary } from './SafeBoundary';
import { SiteHeader } from './chrome/SiteHeader';
import { demoNotice, routeInfo } from './chrome/status';
import { useActiveTabVisible } from './chrome/useActiveTabVisible';
import '../styles/chrome.css';

function sceneFor(path: string): 'meadow' | 'office' | 'night' {
  if (path.startsWith('/dumpty')) return 'office';
  if (path.startsWith('/outbox') || path.startsWith('/docs')) return 'night';
  return 'meadow';
}

export function Layout() {
  const { user, refresh } = useAuth();
  const loc = useLocation();
  const scene = sceneFor(loc.pathname);
  const info = routeInfo(loc.pathname, loc.search);
  const demo = demoNotice(useHealth());
  useDocumentTitle(info.title);
  useActiveTabVisible();

  return (
    <>
      <SafeBoundary><PixelWorld scene={scene} /></SafeBoundary>
      <a className="skip-link" href="#main">Skip to content</a>
      <SiteHeader />
      {user && user.verified === false && (
        <div className="notice" role="status">
          <span>Confirm your email to be introduced to people. We sent a link to {user.email}.</span>
          <PixelButton size="sm" variant="secondary" onClick={() => void api.resendVerification().then(() => refresh()).catch(() => undefined)}>Resend</PixelButton>
        </div>
      )}
      <main id="main" tabIndex={-1} className="app-main">
        {info.h1 && <h1 className="px-sr-only">{info.h1}</h1>}
        <Outlet />
      </main>
      <footer className="app-footer">
        <span>Open source (MIT). {demo ? `${demo} ` : ''}Humpty &amp; Dumpty is an independent re-creation inspired by public descriptions of Jack &amp; Jill; not affiliated.</span>
      </footer>
    </>
  );
}
