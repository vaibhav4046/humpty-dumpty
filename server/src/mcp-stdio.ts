// MCP over stdio for a RUNNING Humpty & Dumpty instance, for clients that launch a local command (Claude Desktop, Claude Code, Cursor).
//   HD_URL=http://localhost:8787 HD_TOKEN=hdp_... node --experimental-sqlite server/src/mcp-stdio.ts
// It is a relay: JSON-RPC from the client's stdin goes to POST <HD_URL>/api/mcp with the token, and the answers come back on stdout.
// It opens no database and holds no tool logic, so the tools and the consent rules are exactly the server's. docs/MCP.md.
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { isJSONRPCRequest } from '@modelcontextprotocol/sdk/types.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';

const fail = (msg: string): never => { process.stderr.write(`humpty-dumpty mcp: ${msg}\n`); process.exit(1); };

const base = process.env.HD_URL?.trim().replace(/\/+$/, '') || 'http://localhost:8787';
const token = process.env.HD_TOKEN?.trim();
if (!token) fail('set HD_TOKEN to a personal access token (create one on your Account page, "Connect an AI tool").');
let endpoint: URL;
try { endpoint = new URL(`${base}/api/mcp`); } catch { fail(`HD_URL is not a valid URL: ${base}`); }

const upstream = new StreamableHTTPClientTransport(endpoint!, { requestInit: { headers: { authorization: `Bearer ${token}` } } });
const local = new StdioServerTransport();

/** A request the server could not be reached for still gets an answer, so the client does not wait forever. */
const answerWithError = async (m: JSONRPCMessage, message: string): Promise<void> => {
  if (isJSONRPCRequest(m)) await local.send({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message } });
  else process.stderr.write(`humpty-dumpty mcp: ${message}\n`);
};

local.onmessage = (m) => { upstream.send(m).catch((e: unknown) => void answerWithError(m, `could not reach ${endpoint.href}: ${e instanceof Error ? e.message : String(e)}`)); };
upstream.onmessage = (m) => { void local.send(m); };
upstream.onerror = (e) => process.stderr.write(`humpty-dumpty mcp: ${e.message}\n`);
local.onclose = () => { void upstream.close().finally(() => process.exit(0)); };

await upstream.start();
await local.start();
