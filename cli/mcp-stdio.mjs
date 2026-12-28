#!/usr/bin/env node
/**
 * Local stdio MCP bridge proxying tool calls to the deployed Thai Open Government Data Hub API.
 * Set GOVDATA_API_URL to override the default Cloud Run Hub URL.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const API_URL = (
  process.env.GOVDATA_API_URL || 'https://nan-gov-data-hub-16017480817.asia-southeast1.run.app'
).replace(/\/$/, '');

async function fetchJson(pathStr) {
  const res = await fetch(`${API_URL}${pathStr}`);
  if (!res.ok) throw new Error(`API HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}

const server = new McpServer({
  name: 'thai-gov-data-hub-bridge',
  version: '2.1.0',
});

server.tool(
  'search_gov_data',
  'Search Thai government open datasets, news announcements, and hydrated CSV/XLSX/JSON tabular records (Upper North 9 provinces).',
  {
    query: z.string().describe('Search keyword in Thai or English'),
    province: z.string().optional().default('all'),
    category: z.string().optional(),
    limit: z.number().int().min(1).max(30).optional().default(10),
  },
  async ({ query, province, category, limit }) => {
    const params = new URLSearchParams({ q: query, province, limit: String(limit) });
    if (category) params.set('category', category);
    const data = await fetchJson(`/api/v1/search?${params}`);
    return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
  }
);

server.tool(
  'get_realtime_environment',
  'Get latest PM2.5, AQI, river water levels, 24h rainfall, major dam storage, 24h wildfire hotspots (NASA FIRMS VIIRS), and weather observations.',
  {
    province: z.string().optional().default('all'),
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

server.tool(
  'get_dataset_detail',
  'Get full dataset metadata, downloadable files (CSV/XLSX/JSON/PDF), and sample tabular rows by dataset ID.',
  { dataset_id: z.string() },
  async ({ dataset_id }) => {
    const data = await fetchJson(`/api/v1/datasets/${encodeURIComponent(dataset_id)}`);
    return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
  }
);

server.tool(
  'query_tabular_data',
  'Query exact structured table rows inside a hydrated dataset (CSV/XLSX/JSON/reference table).',
  {
    dataset_id: z.string(),
    query: z.string().optional().default(''),
    limit: z.number().int().min(1).max(100).optional().default(30),
  },
  async ({ dataset_id, query, limit }) => {
    const params = new URLSearchParams({ q: query, limit: String(limit) });
    const data = await fetchJson(`/api/v1/datasets/${encodeURIComponent(dataset_id)}/records?${params}`);
    return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
  }
);

server.tool(
  'get_provincial_news',
  'Get latest official announcements and government news for a province or all active provinces.',
  {
    province: z.string().optional().default('all'),
    limit: z.number().int().min(1).max(30).optional().default(15),
  },
  async ({ province, limit }) => {
    const data = await fetchJson(`/api/v1/news?province=${encodeURIComponent(province)}&limit=${limit}`);
    return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
