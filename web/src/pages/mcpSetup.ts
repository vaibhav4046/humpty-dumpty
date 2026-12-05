// Copy-paste setup for connecting an AI tool to this server over MCP. Pure, so it is unit-tested; the panel is McpConnect.tsx.
// Claude Code and Cursor speak HTTP to /api/mcp directly; Claude Desktop launches a local command (server/src/mcp-stdio.ts).

export interface TokenView { id: string; name: string; hint: string; createdAt: string; expiresAt: string | null; lastUsedAt: string | null; scope?: 'read' | 'write' }

export const TOKEN_PLACEHOLDER = 'YOUR_TOKEN';
export const SERVER_NAME = 'humpty-dumpty';

const clean = (origin: string): string => origin.replace(/\/+$/, '');
export const mcpEndpoint = (origin: string): string => `${clean(origin)}/api/mcp`;

export interface Snippet { id: 'claude-code' | 'claude-desktop' | 'cursor'; label: string; where: string; text: string }

export function snippets(origin: string, token: string = TOKEN_PLACEHOLDER): Snippet[] {
  const url = mcpEndpoint(origin);
  const json = (v: unknown): string => JSON.stringify(v, null, 2);
  return [
    {
      id: 'claude-code', label: 'Claude Code', where: 'Run once in a terminal',
      text: `claude mcp add --transport http ${SERVER_NAME} ${url} --header "Authorization: Bearer ${token}"`,
    },
    {
      id: 'claude-desktop', label: 'Claude Desktop', where: 'Add to claude_desktop_config.json, then restart Claude Desktop. Needs Node 24 and a copy of this repository.',
      text: json({ mcpServers: { [SERVER_NAME]: { command: 'node', args: ['--experimental-sqlite', '/path/to/humpty-dumpty/server/src/mcp-stdio.ts'], env: { HD_URL: clean(origin), HD_TOKEN: token } } } }),
    },
    {
      id: 'cursor', label: 'Cursor', where: 'Add to ~/.cursor/mcp.json (or .cursor/mcp.json in a project)',
      text: json({ mcpServers: { [SERVER_NAME]: { url, headers: { Authorization: `Bearer ${token}` } } } }),
    },
  ];
}

/** "never" or "in 30 days" style text for a token row. */
export function expiryLabel(t: Pick<TokenView, 'expiresAt'>, now = Date.now()): string {
  if (!t.expiresAt) return 'never expires';
  const ms = Date.parse(t.expiresAt) - now;
  if (!Number.isFinite(ms)) return 'never expires';
  if (ms <= 0) return 'expired';
  const days = Math.ceil(ms / 86_400_000);
  return `expires in ${days} day${days === 1 ? '' : 's'}`;
}

export const lastUsedLabel = (t: Pick<TokenView, 'lastUsedAt'>): string => (t.lastUsedAt ? `last used ${t.lastUsedAt.slice(0, 10)}` : 'never used');
