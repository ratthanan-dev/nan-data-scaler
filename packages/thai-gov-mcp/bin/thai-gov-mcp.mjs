#!/usr/bin/env node
/**
 * thai-gov-mcp — Open-source stdio MCP server for Thai Open Government Data Hub.
 * Works out of the box with Claude Desktop, Cursor, VS Code, Windsurf, and any MCP client.
 *
 * Usage:
 *   npx -y thai-gov-mcp
 *   npx -y thai-gov-mcp --url https://your-hub.example.com
 *   npx -y thai-gov-mcp --self-test
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const DEFAULT_API_URL = 'https://nan-gov-data-hub-16017480817.asia-southeast1.run.app';
const VERSION = '0.2.0';
const PROVINCE_DESC =
  'Province slug: all (all 18 active provinces), Upper North (nan, chiangmai, chiangrai, lampang, lamphun, phrae, phayao, maehongson, uttaradit), Lower North (phitsanulok, sukhothai, tak, phetchabun, nakhonsawan, kamphaengphet, phichit, uthaithani), and bangkok';

const argv = process.argv.slice(2);
if (argv.includes('--version') || argv.includes('-v')) {
  console.log(VERSION);
  process.exit(0);
}
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`thai-gov-mcp v${VERSION} — MCP server for Thai Open Government Data Hub

Usage:
  npx -y thai-gov-mcp                 Start stdio MCP server
  npx -y thai-gov-mcp --url <URL>     Override Hub API base URL
  npx -y thai-gov-mcp --self-test     Verify live API connectivity and print stats JSON
  npx -y thai-gov-mcp --version       Print package version
  npx -y thai-gov-mcp --help          Show this help message

Environment Variables:
  GOVDATA_API_URL   Hub API base URL (default: ${DEFAULT_API_URL})

Active Provinces (18 live: all 17 Northern provinces + Bangkok):
  Upper North: nan, chiangmai, chiangrai, lampang, lamphun, phrae, phayao, maehongson, uttaradit
  Lower North: phitsanulok, sukhothai, tak, phetchabun, nakhonsawan, kamphaengphet, phichit, uthaithani
  Capital:     bangkok`);
  process.exit(0);
}

function getFlagValue(flag) {
  const idx = argv.indexOf(flag);
  return idx >= 0 && argv[idx + 1] ? argv[idx + 1] : '';
}

const API_URL = (getFlagValue('--url') || process.env.GOVDATA_API_URL || DEFAULT_API_URL).replace(/\/$/, '');

async function fetchJson(pathStr) {
  const res = await fetch(`${API_URL}${pathStr}`, {
    headers: {
      'User-Agent': `thai-gov-mcp/${VERSION}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    throw new Error(`API HTTP ${res.status} (${pathStr}): ${(await res.text()).slice(0, 300)}`);
  }
  return res.json();
}

if (argv.includes('--self-test')) {
  try {
    const [health, stats] = await Promise.all([
      fetchJson('/api/v1/health'),
      fetchJson('/api/v1/stats?province=all'),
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

// 1. Unified hybrid search
server.tool(
  'search_gov_data',
  'Search Thai government open datasets, official news, and hydrated CSV/XLSX/JSON tabular records (Hybrid keyword + vector search).',
  {
    query: z.string().describe('Search keyword in Thai or English (e.g. ขยะ, ข้าว, เชียงใหม่, ปัว, PM2.5)'),
    province: z.string().optional().default('all').describe(PROVINCE_DESC),
    category: z.string().optional().describe('agriculture, health, environment, demographics, tourism, economy, education, infrastructure'),
    type: z.enum(['all', 'datasets', 'news', 'tabular']).optional().default('all'),
    limit: z.number().int().min(1).max(30).optional().default(10),
  },
  async ({ query, province, category, type, limit }) => {
    const params = new URLSearchParams({ q: query, province, type, limit: String(limit) });
    if (category) params.set('category', category);
    const data = await fetchJson(`/api/v1/search?${params}`);
    return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
  }
);

// 2. List datasets with filters
server.tool(
  'list_datasets',
  'List Thai open government datasets filtered by province, category, format (CSV, XLSX, PDF, JSON, TABLE), or keyword.',
  {
    province: z.string().optional().default('all').describe(PROVINCE_DESC),
    category: z.string().optional(),
    format: z.string().optional().describe('e.g. CSV, XLSX, PDF, JSON, TABLE'),
    q: z.string().optional(),
    limit: z.number().int().min(1).max(50).optional().default(15),
  },
  async ({ province, category, format, q, limit }) => {
    const params = new URLSearchParams({ province, limit: String(limit) });
    if (category) params.set('category', category);
    if (format) params.set('format', format);
    if (q) params.set('q', q);
    const data = await fetchJson(`/api/v1/datasets?${params}`);
    return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
  }
);

// 3. Get dataset detail
server.tool(
  'get_dataset_detail',
  'Get full dataset metadata, downloadable files (CSV/XLSX/JSON/PDF), extracted columns, and sample tabular rows by dataset ID.',
  { dataset_id: z.string().describe('Dataset ID (e.g. nan:ref:dopa_districts_55)') },
  async ({ dataset_id }) => {
    const data = await fetchJson(`/api/v1/datasets/${encodeURIComponent(dataset_id)}`);
    return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
  }
);

// 4. Query tabular records directly
server.tool(
  'query_tabular_data',
  'Query exact structured table rows inside a hydrated CSV, XLSX, JSON, or reference dataset.',
  {
    dataset_id: z.string().optional().describe('Dataset ID (omit to search across all tables in the province)'),
    province: z.string().optional().default('all').describe(PROVINCE_DESC),
    query: z.string().optional().default(''),
    limit: z.number().int().min(1).max(100).optional().default(30),
  },
  async ({ dataset_id, province, query, limit }) => {
    let data;
    if (dataset_id) {
      const params = new URLSearchParams({ q: query, limit: String(limit) });
      data = await fetchJson(`/api/v1/datasets/${encodeURIComponent(dataset_id)}/records?${params}`);
    } else {
      const params = new URLSearchParams({ q: query, province, type: 'tabular', limit: String(limit) });
      data = await fetchJson(`/api/v1/search?${params}`);
    }
    return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
  }
);

// 5. Real-time environment + dams + hotspots
server.tool(
  'get_realtime_environment',
  'Get latest PM2.5/AQI (Air4Thai & Open-Meteo), river water levels, 24h rainfall, major dam storage (ThaiWater), 24h wildfire hotspots (NASA FIRMS VIIRS), and weather (TMD).',
  {
    province: z.string().optional().default('all').describe(PROVINCE_DESC),
    metric_type: z
      .enum(['all', 'air_quality', 'air_quality_model', 'water_level', 'rainfall', 'dam_storage', 'hotspot', 'weather'])
      .optional()
      .default('all'),
  },
  async ({ province, metric_type }) => {
    const data = await fetchJson(
      `/api/v1/environment?province=${encodeURIComponent(province)}&type=${encodeURIComponent(metric_type)}`
    );
    return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
  }
);

// 6. Official news
server.tool(
  'get_provincial_news',
  'Get latest official announcements and government news for a province or all active provinces.',
  {
    province: z.string().optional().default('all').describe(PROVINCE_DESC),
    query: z.string().optional().default(''),
    limit: z.number().int().min(1).max(30).optional().default(15),
  },
  async ({ province, query, limit }) => {
    const params = new URLSearchParams({ province, limit: String(limit) });
    if (query) params.set('q', query);
    const data = await fetchJson(`/api/v1/news?${params}`);
    return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
  }
);

// 7. Provinces & data sources
server.tool(
  'list_provinces_and_sources',
  'List supported Thai provinces, connected government data sources, sync status, and aggregate hub statistics.',
  {
    province: z.string().optional().default('all').describe(PROVINCE_DESC),
  },
  async ({ province }) => {
    const [stats, provinces, sources] = await Promise.all([
      fetchJson(`/api/v1/stats?province=${encodeURIComponent(province)}`),
      fetchJson('/api/v1/provinces'),
      fetchJson(`/api/v1/sources?province=${encodeURIComponent(province)}`),
    ]);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            { stats, provinces: provinces.items, sources: sources.items },
            null,
            2
          ),
        },
      ],
    };
  }
);

// MCP Resources
server.resource('provinces', 'govdata://provinces', async (uri) => ({
  contents: [
    {
      uri: uri.href,
      mimeType: 'application/json',
      text: JSON.stringify(await fetchJson('/api/v1/provinces'), null, 2),
    },
  ],
}));

server.resource('north-summary', 'govdata://north/summary', async (uri) => {
  const [stats, provinces] = await Promise.all([
    fetchJson('/api/v1/stats?province=all'),
    fetchJson('/api/v1/provinces'),
  ]);
  return {
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: JSON.stringify({ stats, provinces: provinces.items }, null, 2),
      },
    ],
  };
});

server.resource('north-environment', 'govdata://north/environment', async (uri) => ({
  contents: [
    {
      uri: uri.href,
      mimeType: 'application/json',
      text: JSON.stringify(await fetchJson('/api/v1/environment?province=all&type=all'), null, 2),
    },
  ],
}));

const transport = new StdioServerTransport();
await server.connect(transport);
