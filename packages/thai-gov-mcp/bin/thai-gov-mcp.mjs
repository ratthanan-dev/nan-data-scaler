#!/usr/bin/env node
/**
 * thai-gov-mcp — Open-source stdio MCP server for Thai Open Government Data Hub (All 77 Provinces).
 * Works out of the box with Claude Desktop, Cursor, VS Code, Windsurf, and any MCP client.
 *
 * Usage:
 *   npx -y thai-gov-mcp
 *   npx -y thai-gov-mcp --url https://your-hub.example.com
 *   npx -y thai-gov-mcp --self-test
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createHttpGovDataBackend, registerGovDataMcp } from '../lib/mcp_shared.mjs';

const DEFAULT_API_URL = 'https://thailand-gov-data.cloud.run';
const VERSION = '0.3.0';

const argv = process.argv.slice(2);
if (argv.includes('--version') || argv.includes('-v')) {
  console.log(VERSION);
  process.exit(0);
}
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`thai-gov-mcp v${VERSION} — MCP server for Thai Open Government Data Hub (77 Provinces)

Usage:
  npx -y thai-gov-mcp                 Start stdio MCP server
  npx -y thai-gov-mcp --url <URL>     Override Hub API base URL
  npx -y thai-gov-mcp --self-test     Verify live API connectivity and print stats JSON
  npx -y thai-gov-mcp --version       Print package version
  npx -y thai-gov-mcp --help          Show this help message

Environment Variables:
  GOVDATA_API_URL   Hub API base URL (default: ${DEFAULT_API_URL})

Coverage: All 77 Thai provinces (928 districts), CGD e-GP procurement, National Budget,
BMA OCDS, Royal Gazette/Krisdika, Parliament (Politigraph), 3 Thai court systems
(Constitutional Court, COJ/Supreme Court, Administrative Courts), MOTS Tourism,
SAO/NACC oversight, Traffy Fondue, Air4Thai PM2.5, ThaiWater rivers/dams,
NASA FIRMS hotspots, TMD weather & earthquakes.`);
  process.exit(0);
}

function getFlagValue(flag) {
  const idx = argv.indexOf(flag);
  return idx >= 0 && argv[idx + 1] ? argv[idx + 1] : '';
}

const API_URL = (getFlagValue('--url') || process.env.GOVDATA_API_URL || DEFAULT_API_URL).replace(/\/$/, '');

async function fetchSelfTestJson(pathStr) {
  const res = await fetch(`${API_URL}${pathStr}`, {
    headers: {
      'User-Agent': `thai-gov-mcp/${VERSION}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`API HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

if (argv.includes('--self-test')) {
  try {
    const [health, stats] = await Promise.all([
      fetchSelfTestJson('/api/v1/health'),
      fetchSelfTestJson('/api/v1/stats?province=all'),
    ]);
    console.log(JSON.stringify({ ok: true, api_url: API_URL, health, stats }, null, 2));
    process.exit(0);
  } catch (err) {
    console.error(JSON.stringify({ ok: false, api_url: API_URL, error: err.message }, null, 2));
    process.exit(1);
  }
}

const server = new McpServer({
  name: 'thai-gov-mcp',
  version: VERSION,
});

registerGovDataMcp(
  server,
  createHttpGovDataBackend(API_URL, { userAgent: `thai-gov-mcp/${VERSION}` })
);

const transport = new StdioServerTransport();
await server.connect(transport);
