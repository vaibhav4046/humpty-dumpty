import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { PixelWorld, Sprite } from '../pixel';
import { PixelButton } from '../pixel/ui/PixelButton';
import { useAuth } from '../auth';
import { SafeBoundary } from './SafeBoundary';

function sceneFor(path: string): 'meadow' | 'office' | 'night' {
  if (path.startsWith('/dumpty')) return 'office';
  if (path.startsWith('/outbox') || path.startsWith('/docs')) return 'night';
  return 'meadow';
}

export function Layout() {
  const { user, logout } = useAuth();
  const loc = useLocation();
  const nav = useNavigate();
  const scene = sceneFor(loc.pathname);
  const home = user ? (user.role === 'candidate' ? '/humpty' : '/dumpty') : '/';

  return (
    <>
      <SafeBoundary><PixelWorld scene={scene} /></SafeBoundary>
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="app-header px-surface">
        <Link to={home} className="brand" aria-label="Humpty and Dumpty home">
          <Sprite who="humpty" scale={2} state="idle" label="" />
          <span className="brand__name">Humpty<small>&amp;</small>Dumpty</span>
          <Sprite who="dumpty" scale={2} state="idle" label="" />
        </Link>
        <nav className="app-nav" aria-label="Main">
          {user?.role === 'candidate' && <NavLink to="/humpty">Humpty</NavLink>}
          {user?.role === 'company' && <NavLink to="/dumpty">Dumpty</NavLink>}
          {user && <NavLink to="/outbox">Outbox</NavLink>}
          <NavLink to="/docs">How it works</NavLink>
        </nav>
        <div className="app-user">
          {user ? (
            <>
              <span className="app-user__name">{user.name}</span>
              <PixelButton size="sm" variant="secondary" onClick={() => void logout().then(() => nav('/'))}>Sign out</PixelButton>
            </>
          ) : (
            <>
              <PixelButton size="sm" variant="ghost" onClick={() => nav('/login')}>Log in</PixelButton>
              <PixelButton size="sm" onClick={() => nav('/signup')}>Start free</PixelButton>
            </>
          )}
        </div>
      </header>
      <main id="main" className="app-main">
        <Outlet />
      </main>
      <footer className="app-footer">
        <span>Open source (MIT). Fictional demo data. Humpty &amp; Dumpty is an independent re-creation inspired by public descriptions of Jack &amp; Jill; not affiliated.</span>
      </footer>
    </>
  );
}
