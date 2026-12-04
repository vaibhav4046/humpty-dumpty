import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Role } from '../../../shared/types.ts';
import { INSTRUCTIONS, RESOURCES, ToolError, toError, toResult, toolsFor } from './tools.ts';
import type { Call } from './tools.ts';

export const MCP_SERVER_NAME = 'humpty-dumpty';
export const MCP_SERVER_VERSION = '0.1.0';

/**
 * One MCP server for one signed-in person. Only the tools of that person's role are registered, so a candidate token does not
 * even see the employer tools (the routes behind them refuse a candidate too: two independent checks).
 */
export function buildMcpServer(role: Role, call: Call): McpServer {
  const server = new McpServer({ name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION }, { instructions: INSTRUCTIONS });

  for (const t of toolsFor(role)) {
    server.registerTool(t.name, { title: t.title, description: t.description, inputSchema: t.input, annotations: t.annotations }, async (args) => {
      try {
        return toResult(await t.run(args as Record<string, unknown>, call));
      } catch (e) {
        if (!(e instanceof ToolError)) process.stderr.write(`[mcp] ${t.name} failed: ${e instanceof Error ? e.stack : String(e)}\n`);
        return toError(e instanceof ToolError ? e : new Error('tool failed'));
      }
    });
  }

  for (const r of RESOURCES.filter((x) => x.role === role)) {
    server.registerResource(r.name, r.uri, { title: r.title, description: r.description, mimeType: 'application/json' }, async (uri) => ({
      contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(await r.read(call)) }],
    }));
  }
  return server;
}
