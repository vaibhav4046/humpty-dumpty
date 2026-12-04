import { describe, expect, it } from 'vitest';
import { expiryLabel, lastUsedLabel, mcpEndpoint, snippets, TOKEN_PLACEHOLDER } from './mcpSetup';

describe('mcpConnect snippets', () => {
  it('points every tool at this server and carries the token', () => {
    const [code, desktop, cursor] = snippets('https://hd.example.com/', 'hdp_abc');
    expect(mcpEndpoint('https://hd.example.com/')).toBe('https://hd.example.com/api/mcp');
    expect(code.text).toBe('claude mcp add --transport http humpty-dumpty https://hd.example.com/api/mcp --header "Authorization: Bearer hdp_abc"');
    const d = JSON.parse(desktop.text).mcpServers['humpty-dumpty'];
    expect(d.command).toBe('node');
    expect(d.args[0]).toBe('--experimental-sqlite');
    expect(d.args[1]).toMatch(/server\/src\/mcp-stdio\.ts$/);
    expect(d.env).toEqual({ HD_URL: 'https://hd.example.com', HD_TOKEN: 'hdp_abc' });
    const c = JSON.parse(cursor.text).mcpServers['humpty-dumpty'];
    expect(c).toEqual({ url: 'https://hd.example.com/api/mcp', headers: { Authorization: 'Bearer hdp_abc' } });
  });

  it('uses a placeholder until a token exists', () => {
    expect(snippets('http://localhost:8787').every((s) => s.text.includes(TOKEN_PLACEHOLDER))).toBe(true);
  });
});

describe('token row labels', () => {
  const now = Date.parse('2026-12-04T00:00:00Z');
  it('describes expiry', () => {
    expect(expiryLabel({ expiresAt: null }, now)).toBe('never expires');
    expect(expiryLabel({ expiresAt: '2026-12-05T00:00:00Z' }, now)).toBe('expires in 1 day');
    expect(expiryLabel({ expiresAt: '2027-01-03T00:00:00Z' }, now)).toBe('expires in 30 days');
    expect(expiryLabel({ expiresAt: '2026-12-01T00:00:00Z' }, now)).toBe('expired');
  });
  it('describes last use', () => {
    expect(lastUsedLabel({ lastUsedAt: null })).toBe('never used');
    expect(lastUsedLabel({ lastUsedAt: '2026-12-03T10:00:00.000Z' })).toBe('last used 2026-12-03');
  });
});
