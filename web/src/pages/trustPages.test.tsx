// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth';
import { resetAdminCache } from '../hooks/useIsAdmin';
import { AdminPage } from './admin/AdminPage';
import { ClaimReviews } from './admin/ClaimReviews';
import { FederationAdmin } from './admin/FederationAdmin';
import { FederatedIntros } from './dumpty/FederatedIntros';
import { DecisionList, FederationInbox, ShareAcrossServers } from './humpty/PrivacyPage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
type Call = { method: string; path: string; body?: unknown };

let host: HTMLDivElement;
let root: Root;
let calls: Call[];
let routes: Record<string, (c: Call) => Response>;

const click = async (el: Element | null) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await flush(); };
const byText = (sel: string, text: string): HTMLElement | null => [...host.querySelectorAll<HTMLElement>(sel)].find((e) => e.textContent?.includes(text)) ?? null;
const render = async (ui: React.ReactNode) => { await act(async () => root.render(ui)); await flush(); };

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  calls = [];
  routes = {};
  resetAdminCache();
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    const c: Call = { method: init?.method ?? 'GET', path, body: init?.body ? JSON.parse(init.body as string) : undefined };
    calls.push(c);
    const key = `${c.method} ${path.split('?')[0]}`;
    const h = routes[key];
    return h ? h(c) : json({ error: `unmocked ${key}` }, 500);
  }));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const review = { id: 'rv_1', user_id: 'u1', user_email: 'boss@acme.test', user_name: 'Bo Boss', provider: 'greenhouse', token: 'acme', domain: 'acme-hiring.io', company: 'Acme', reason: 'acme-hiring.io does not look like Acme', status: 'pending', note: '', created_at: '2026-12-04T10:00:00Z', decided_by: null, decided_at: null };

describe('AdminPage', () => {
  it('turns a non-admin away without ever calling an admin endpoint', async () => {
    routes['GET /api/me'] = () => json({ user: { id: 'u2', email: 'x@y.test', name: 'X', role: 'candidate', verified: true } });
    routes['GET /api/settings'] = () => json({ settings: {}, meta: { isAdmin: false, emailAvailable: false, role: 'candidate' } });
    await render(<MemoryRouter><AuthProvider><AdminPage /></AuthProvider></MemoryRouter>);
    expect(host.textContent).toContain('Admin only');
    expect(calls.some((c) => c.path.startsWith('/api/admin'))).toBe(false);
  });

  it('shows the three tabs to the admin and moves between them with the keyboard', async () => {
    routes['GET /api/me'] = () => json({ user: { id: 'u1', email: 'boss@acme.test', name: 'Bo', role: 'company', verified: true } });
    routes['GET /api/settings'] = () => json({ settings: {}, meta: { isAdmin: true, emailAvailable: false, role: 'company' } });
    routes['GET /api/admin/domain-reviews'] = () => json({ reviews: [] });
    routes['GET /api/admin/federation'] = () => json({ enabled: true, instance: { id: 'hdf_1', publicKey: 'KEY', name: 'Home' }, peers: [] });
    routes['GET /api/health'] = () => json({ ok: true, llm: { provider: 'none', model: '', available: false, note: '', mode: 'off' }, embeddings: { model: '', available: null }, jobs: 4, candidates: 1 });
    await render(<MemoryRouter><AuthProvider><AdminPage /></AuthProvider></MemoryRouter>);
    const tabs = [...host.querySelectorAll('[role="tab"]')].map((t) => t.textContent);
    expect(tabs).toEqual(['Claim reviews', 'Federation', 'Health']);
    expect(host.textContent).toContain('Nothing is waiting');
    const list = host.querySelector('[role="tablist"]') as HTMLElement;
    await act(async () => { list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
    await flush();
    expect(host.textContent).toContain('Home');
    await act(async () => { list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
    await flush();
    expect(host.textContent).toContain('Jobs stored');
    expect(host.textContent).toContain('does not report it');
  });
});

describe('ClaimReviews', () => {
  it('lists a pending claim with who, board, domain and reason, and approves it with a note', async () => {
    let pending = [review];
    routes['GET /api/admin/domain-reviews'] = () => json({ reviews: pending });
    routes['POST /api/admin/domain-reviews/rv_1/approve'] = () => { pending = []; return json({ review: { ...review, status: 'approved' } }); };
    await render(<ClaimReviews />);
    for (const t of ['Bo Boss', 'boss@acme.test', 'greenhouse:acme', 'acme-hiring.io', 'does not look like Acme']) expect(host.textContent).toContain(t);
    await act(async () => {
      const input = host.querySelector('input') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'checked their site');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(host.querySelector('button[aria-label^="Approve"]'));
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: '/api/admin/domain-reviews/rv_1/approve', body: { note: 'checked their site' } });
    expect(host.textContent).toContain('Nothing is waiting');
  });

  it('shows the server error and keeps the claim when the decision fails', async () => {
    routes['GET /api/admin/domain-reviews'] = () => json({ reviews: [review] });
    routes['POST /api/admin/domain-reviews/rv_1/reject'] = () => json({ error: 'this request was already approved' }, 409);
    await render(<ClaimReviews />);
    await click(host.querySelector('button[aria-label^="Reject"]'));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('already approved');
    expect(host.textContent).toContain('acme-hiring.io');
  });

  it('shows a retry when loading fails', async () => {
    routes['GET /api/admin/domain-reviews'] = () => json({ error: 'only the server admin can do this' }, 403);
    await render(<ClaimReviews />);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('only the server admin');
    expect(byText('button', 'Try again')).toBeTruthy();
  });
});

describe('FederationAdmin', () => {
  const peer = { id: 'peer_1', url: 'https://b.example', host: 'b.example', instanceId: 'hdf_b', name: 'B', addedAt: 'x', lastSyncAt: '2026-12-04T09:00:00Z', lastOkAt: null, lastError: 'bad signature', roles: 0, cards: 0 };
  it('shows identity and a failing peer, syncs one peer, and removes only after confirming', async () => {
    let peers = [peer];
    routes['GET /api/admin/federation'] = () => json({ enabled: true, instance: { id: 'hdf_home', publicKey: 'PUBKEY', name: 'Home' }, peers });
    routes['POST /api/admin/federation/sync'] = () => json({ results: [{ peerId: 'peer_1', ok: false, error: 'bad signature' }], answersDelivered: 0 });
    routes['DELETE /api/admin/federation/peers/peer_1'] = () => { peers = []; return json({ ok: true }); };
    await render(<FederationAdmin />);
    expect(host.textContent).toContain('hdf_home');
    expect(host.textContent).toContain('PUBKEY');
    expect(host.textContent).toContain('last sync failed');
    expect(host.textContent).toContain('Last error: bad signature');
    await click(host.querySelector('button[aria-label="Sync b.example now"]'));
    expect(calls.find((c) => c.path === '/api/admin/federation/sync')?.body).toEqual({ peerId: 'peer_1' });
    expect(host.textContent).toContain('b.example: failed. bad signature');
    await click(host.querySelector('button[aria-label="Remove b.example"]'));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await click(byText('button', 'Yes, remove'));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(true);
    expect(host.textContent).toContain('No peers yet');
  });

  it('adds a peer and reports what the first sync brought', async () => {
    routes['GET /api/admin/federation'] = () => json({ enabled: true, instance: { id: 'hdf_home', publicKey: 'K', name: 'Home' }, peers: [] });
    routes['POST /api/admin/federation/peers'] = () => json({ peer: { ...peer, lastError: null }, sync: { peerId: 'peer_1', ok: true, roles: 3, cards: 2 } });
    await render(<FederationAdmin />);
    await act(async () => {
      const input = host.querySelector('input[type="url"]') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'https://b.example');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { (host.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await flush();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ url: 'https://b.example' });
    expect(host.textContent).toContain('b.example: 3 roles, 2 candidate cards');
  });

  it('says plainly when federation is off', async () => {
    routes['GET /api/admin/federation'] = () => json({ enabled: false, instance: { id: 'hdf_home', publicKey: 'K', name: 'Home' }, peers: [] });
    await render(<FederationAdmin />);
    expect(host.textContent).toContain('HD_FEDERATION=off');
    expect((byText('button', 'Add and sync') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('privacy page parts', () => {
  const consent = { discoverable: true, shareAcrossInstances: false, active: false, shared: ['seniority', 'up to 12 skills'], neverShared: ['name', 'email'], note: 'You appear on other servers only while BOTH are on.' };
  it('toggles sharing across servers and shows what is and is not shared', async () => {
    routes['GET /api/federation/consent'] = () => json(consent);
    routes['POST /api/federation/consent'] = (c) => json({ discoverable: true, shareAcrossInstances: (c.body as { share: boolean }).share, active: true }); // the real POST omits shared/neverShared/note
    await render(<ShareAcrossServers />);
    expect(host.textContent).toContain('Not visible on other servers');
    expect(host.textContent).toContain('seniority, up to 12 skills');
    expect(host.textContent).toContain('name, email');
    await click(host.querySelector('input[type="checkbox"]'));
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ share: true });
    expect(host.textContent).toContain('Visible on other servers');
    expect(host.textContent).toContain('seniority, up to 12 skills'); // the lists survive the POST answer
  });

  const fed = { id: 'fi_1', direction: 'in', status: 'requested', peer: { id: 'p', name: 'B', host: 'b.example' }, role: { title: 'Backend dev', company: 'Acme', ref: 'r1' }, pitch: 'We like your skills', createdAt: '2026-12-04T09:00:00Z', decidedAt: null, contact: null, willShare: ['your name', 'your email'], willNotShare: ['CV text'] };
  it('says nothing is shared until yes, and declining sends accept:false', async () => {
    routes['GET /api/federation/intros'] = () => json({ intros: [fed] });
    routes['POST /api/federation/intros/fi_1/decide'] = () => json({ ok: true, status: 'declined', delivered: true, intro: { ...fed, status: 'declined', answerDelivered: true } });
    await render(<FederationInbox />);
    expect(host.textContent).toContain('Backend dev at Acme');
    expect(host.textContent).toContain('Nothing about you has been shared');
    await click(byText('button', 'No thanks'));
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ accept: false });
    expect(host.textContent).toContain('You declined. Nothing was shared.');
    expect(byText('button', 'Yes, share')).toBeNull();
  });

  it('shows the error when answering fails and keeps the buttons', async () => {
    routes['GET /api/federation/intros'] = () => json({ intros: [fed] });
    routes['POST /api/federation/intros/fi_1/decide'] = () => json({ error: 'federation is off on this server (HD_FEDERATION=off)' }, 404);
    await render(<FederationInbox />);
    await click(byText('button', 'Yes, share'));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('federation is off');
    expect(byText('button', 'Yes, share')).toBeTruthy();
  });

  it('lists automated decisions with reasons and how to override, and pages older ones', async () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({ id: 100 - i, ts: '2026-12-04T10:00:00Z', kind: 'shortlist.produced', subject: 'u', actor: 'e', ref: 'r', automated: true, inputs: { rank: 1, of: 3 }, outcome: { score: 80, fit: 'Strong' }, reasons: ['skills match'], yourPart: 'subject', howToOverride: 'Switch off discoverable.' }));
    routes['GET /api/me/decisions'] = (c) => json(c.path.includes('before=') ? { note: 'n', decisions: [{ ...rows[0], id: 5 }], next: 5 } : { note: 'Automated decisions this server logged.', decisions: rows, next: 51 });
    await render(<DecisionList />);
    expect(host.textContent).toContain('You were placed on an employer shortlist');
    expect(host.textContent).toContain('Fit: Strong (score 80)');
    expect(host.textContent).toContain('skills match');
    expect(host.textContent).toContain('Switch off discoverable.');
    expect(host.querySelectorAll('li.trust-decision').length).toBe(50);
    await click(byText('button', 'Show older'));
    expect(calls.at(-1)?.path).toContain('before=51');
    expect(host.querySelectorAll('li.trust-decision').length).toBe(51);
    expect(byText('button', 'Show older')).toBeNull();
  });

  it('has an empty state for decisions', async () => {
    routes['GET /api/me/decisions'] = () => json({ note: '', decisions: [], next: null });
    await render(<DecisionList />);
    expect(host.textContent).toContain('Nothing yet');
  });
});

describe('FederatedIntros (employer pipeline)', () => {
  it('renders nothing when there are no cross-server intros for the role', async () => {
    routes['GET /api/federation/intros'] = () => json({ intros: [{ id: 'x', direction: 'out', status: 'requested', peer: null, role: { title: 'T', company: 'C', ref: 'other' }, pitch: '', createdAt: 'x', decidedAt: null, contact: null }] });
    await render(<FederatedIntros roleId="mine" refreshKey={0} />);
    expect(host.textContent).toBe('');
  });
  it('shows waiting, accepted-with-contact and failed intros for this role only', async () => {
    const base = { direction: 'out', peer: { id: 'p', name: 'B', host: 'b.example' }, role: { title: 'T', company: 'C', ref: 'mine' }, pitch: '', createdAt: 'x', decidedAt: null, contact: null };
    routes['GET /api/federation/intros'] = () => json({ intros: [
      { ...base, id: '1', status: 'requested' },
      { ...base, id: '2', status: 'accepted', contact: { name: 'Ann', email: 'ann@x.test' } },
      { ...base, id: '3', status: 'failed', error: 'could not reach b.example' },
    ] });
    await render(<FederatedIntros roleId="mine" refreshKey={0} />);
    expect(host.textContent).toContain('waiting for the candidate');
    expect(host.textContent).toContain('ann@x.test');
    expect(host.textContent).toContain('could not reach b.example');
  });
});
