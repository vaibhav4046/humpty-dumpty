import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Sprite } from '../../pixel';
import { PixelButton } from '../../pixel/ui/PixelButton';
import { useAuth } from '../../auth';
import { useIsAdmin } from '../../hooks/useIsAdmin';

/** Brand, nav and account buttons. Under 760px the nav and buttons fold into a menu button. */
export function SiteHeader() {
  const { user, logout } = useAuth();
  const isAdmin = useIsAdmin();
  const loc = useLocation();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const home = user ? (user.role === 'candidate' ? '/humpty' : '/dumpty') : '/';

  useEffect(() => { setOpen(false); }, [loc.pathname]);

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>('a, button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      btn.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <header className="app-header px-surface">
      <Link to={home} className="brand" aria-label="Humpty and Dumpty home">
        <Sprite who="humpty" scale={2} state="idle" label="" />
        <span className="brand__name">Humpty<small>&amp;</small>Dumpty</span>
        <Sprite who="dumpty" scale={2} state="idle" label="" />
      </Link>
      <button ref={btn} type="button" className="px-btn px-btn--secondary px-btn--sm app-menu-btn" aria-expanded={open} aria-controls="app-menu" onClick={() => setOpen((o) => !o)}>
        {open ? 'Close' : 'Menu'}
      </button>
      <div id="app-menu" ref={menu} className={`app-menu${open ? ' is-open' : ''}`}>
        <nav className="app-nav" aria-label="Main">
          {user?.role === 'candidate' && <NavLink to="/humpty">Humpty</NavLink>}
          {user?.role === 'company' && <NavLink to="/dumpty">Dumpty</NavLink>}
          {user && <NavLink to="/outbox">Outbox</NavLink>}
          {user && <NavLink to="/account">Account</NavLink>}
          {user && isAdmin === true && <NavLink to="/admin">Admin</NavLink>}
          {!user && <NavLink to="/jobs">Jobs</NavLink>}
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
      </div>
    </header>
  );
}
