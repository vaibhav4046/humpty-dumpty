// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { McpConnectPanel } from './McpConnect';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe('McpConnectPanel', () => {
  let host: HTMLDivElement;
  let calls: Array<{ method: string; path: string; body?: string }>;
  let list: unknown[];
  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    calls = []; list = [];
    vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
      calls.push({ method: init?.method ?? 'GET', path, body: init?.body as string | undefined });
      if (init?.method === 'POST') {
        list = [{ id: 'pat_1', name: 'Claude Code', hint: 'hdp_AbCd…', createdAt: '2026-12-04T00:00:00Z', expiresAt: null, lastUsedAt: null }];
        return json({ token: 'hdp_SECRETSECRET', ...(list[0] as object) });
      }
      if (init?.method === 'DELETE') { list = []; return json({ ok: true }); }
      return json({ tokens: list });
    }));
  });
  afterEach(() => { host.remove(); vi.unstubAllGlobals(); });

  it('creates a token, shows it once inside the setup, lists it, and revokes it', async () => {
    const root = createRoot(host);
    await act(async () => root.render(<McpConnectPanel />));
    await flush();
    expect(host.textContent).toContain('Connect an AI tool (MCP)');
    expect(host.textContent).not.toContain('hdp_SECRETSECRET');

    const input = host.querySelector('input') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'Claude Code');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { (host.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await flush();

    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: '/api/tokens', body: JSON.stringify({ name: 'Claude Code' }) });
    expect(host.textContent).toContain('shown once');
    expect(host.textContent).toContain('claude mcp add --transport http humpty-dumpty');
    expect(host.textContent).toContain('hdp_SECRETSECRET');
    expect(host.textContent).toContain('hdp_AbCd…');

    await act(async () => { (host.querySelector('button[aria-label="Revoke Claude Code"]') as HTMLButtonElement).click(); });
    await flush();
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/api/tokens/pat_1')).toBe(true);
    expect(host.textContent).not.toContain('hdp_SECRETSECRET');
    await act(async () => root.unmount());
  });
});
