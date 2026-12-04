import type { Health } from '../../api';

/** true / false when the server says, null while health is unknown. */
export function emailConfigured(h: Health | null): boolean | null {
  if (!h) return null;
  const v = h.emailConfigured ?? h.mail?.emailConfigured;
  if (typeof v === 'boolean') return v;
  return h.mail ? h.mail.delivery !== 'local-outbox' : null;
}

/** Only an explicit "no email on this server" counts, never an unknown. */
export const emailIsOff = (h: Health | null): boolean => emailConfigured(h) === false;

/** Footer line. null = say nothing (demo data off, or not known yet). */
export function demoNotice(h: Health | null): string | null {
  return h?.demoMode === true ? 'Demo mode: sample people and jobs are fictional.' : null;
}

/** The account page label. "confirmed" only when the server has verified it and could actually have mailed a link. */
export function emailStatusLabel(verified: boolean | undefined, configured: boolean | null): string {
  if (!verified) return '(not confirmed)';
  if (configured === true) return '(confirmed)';
  if (configured === false) return '(not checked: this server does not send email)';
  return '';
}

export interface RouteInfo {
  /** document.title page part; null = site name only */
  title: string | null;
  /** sr-only h1 the chrome supplies; null = the page renders its own h1 */
  h1: string | null;
}

const HUMPTY_TABS: Record<string, string> = {
  home: 'Home', explore: 'Explore', chat: 'Chat', tracker: 'Tracker', intros: 'Introductions', mock: 'Mock interview', salary: 'Salary check', settings: 'Settings',
};
const DUMPTY_TABS: Record<string, string> = { brief: 'Brief', candidates: 'Candidates', pipeline: 'Pipeline', settings: 'Fairness and hooks' };

/** Title and heading for a URL. Unknown paths are the 404 page, which has its own visible h1. */
export function routeInfo(pathname: string, search = ''): RouteInfo {
  const path = pathname.replace(/\/+$/, '') || '/';
  const tab = new URLSearchParams(search).get('tab') ?? '';
  const simple: Record<string, string> = {
    '/login': 'Log in', '/signup': 'Create account', '/forgot': 'Forgot your password', '/reset': 'Choose a new password',
    '/verify': 'Confirm your email', '/outbox': 'Outbox', '/account': 'Your account', '/admin': 'Server admin', '/humpty/privacy': 'Privacy and decisions',
  };
  if (path === '/') return { title: null, h1: null };
  if (path === '/docs') return { title: 'How it works', h1: null };
  // the public pages render their own visible h1 and refine the title once their data is in
  if (path === '/jobs') return { title: 'Open roles', h1: null };
  if (path.startsWith('/jobs/')) return { title: 'Open role', h1: null };
  if (path === '/join') return { title: 'Invitation', h1: null };
  if (simple[path]) return { title: simple[path], h1: simple[path] };
  if (path === '/humpty') {
    const t = HUMPTY_TABS[tab];
    return { title: t ? `${t} · Humpty` : 'Humpty', h1: `Humpty, your job search${t ? `: ${t}` : ''}` };
  }
  if (path === '/dumpty') return { title: 'Dumpty', h1: 'Dumpty, your open roles' };
  if (path.startsWith('/dumpty/')) {
    const t = DUMPTY_TABS[tab];
    return { title: t ? `${t} · Dumpty role` : 'Dumpty role', h1: `Dumpty, role workspace${t ? `: ${t}` : ''}` };
  }
  if (path.startsWith('/humpty/')) return routeInfo('/humpty', search);
  return { title: 'Page not found', h1: null };
}
