#!/usr/bin/env node
/**
 * Local stdio MCP bridge proxying tool calls to the deployed Thai Open Government Data Hub API (v3.4.0).
 * Set GOVDATA_API_URL to override the default Hub URL (https://thailand-gov-data.cloud.run).
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const API_URL = (process.env.GOVDATA_API_URL || 'https://thailand-gov-data.cloud.run').replace(/\/$/, '');

const ENV_PRIORITY_ORDER = [
  'air_quality',
  'hotspot',
  'dam_storage',
  'earthquake',
  'water_level',
  'rainfall',
  'weather',
  'air_quality_model',
];

const COMPACT_METRIC_KEYS = [
  'aqi',
  'pm25',
  'pm10',
  'temp_c',
  'humidity',
  'rain_24h',
  'storage_pct',
  'magnitude',
  'depth_km',
  'confidence',
  'frp',
];

async function fetchJson(pathStr) {
  const res = await fetch(`${API_URL}${pathStr}`, {
    headers: { Accept: 'application/json', 'User-Agent': 'thai-gov-data-hub-bridge/3.4.0' },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`API HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

async function postJson(pathStr, body) {
  const res = await fetch(`${API_URL}${pathStr}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': 'thai-gov-data-hub-bridge/3.4.0',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`API HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

function toCompactJson(obj) {
  return JSON.stringify(obj);
}

function truncateText(value, maxLen) {
  const s = String(value || '');
  return s.length > maxLen ? `${s.slice(0, maxLen)}…` : s;
}

function compactSource(s) {
  return {
    id: s.id,
    name: s.name,
    agency: s.agency,
    source_type: s.source_type,
    base_url: s.base_url,
    last_status: s.last_status,
    record_count: s.record_count,
    last_synced_at: s.last_synced_at,
  };
}

function compactProvince(p) {
  return {
    slug: p.slug,
    code: p.code,
    name_th: p.name_th,
    name_en: p.name_en,
    region: p.region,
    district_count: p.district_count,
    is_active: p.is_active,
  };
}

function groupProvincesByRegion(provinces) {
  const grouped = {};
  for (const p of provinces) {
    const region = p.region || 'other';
    if (!grouped[region]) grouped[region] = [];
    grouped[region].push({ slug: p.slug, name_th: p.name_th, code: p.code, districts: p.district_count });
  }
  return grouped;
}

function summarizeSources(sources) {
  const byType = {};
  const byStatus = {};
  for (const s of sources) {
    const t = s.source_type || 'unknown';
    const st = s.last_status || 'unknown';
    byType[t] = (byType[t] || 0) + 1;
    byStatus[st] = (byStatus[st] || 0) + 1;
  }
  return { total: sources.length, by_type: byType, by_status: byStatus };
}

function compactEnvReading(r) {
  const item = {
    province: r.province_slug,
    type: r.metric_type,
    station: r.station_name,
    value: r.primary_value,
    unit: r.primary_unit,
    status: r.status_label,
    observed_at: r.observed_at,
  };
  if (r.district) item.district = r.district;
  if (typeof r.latitude === 'number') item.lat = Number(r.latitude.toFixed(4));
  if (typeof r.longitude === 'number') item.lon = Number(r.longitude.toFixed(4));
  if (r.metrics && typeof r.metrics === 'object') {
    const picked = {};
    for (const k of COMPACT_METRIC_KEYS) {
      if (r.metrics[k] !== undefined && r.metrics[k] !== null && r.metrics[k] !== '') picked[k] = r.metrics[k];
    }
    if (Object.keys(picked).length > 0) item.metrics = picked;
  }
  return item;
}

function summarizeAndSliceEnv(rows, { metricType = 'all', limit = 25 } = {}) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 25, 200));
  const summaryByType = {};
  const groups = new Map();
  for (const r of rows) {
    const t = r.metric_type || 'other';
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t).push(r);
    const cur = summaryByType[t];
    const val = typeof r.primary_value === 'number' ? r.primary_value : null;
    if (!cur) {
      summaryByType[t] = { count: 1, max_value: val, unit: r.primary_unit || '', top_station: r.station_name || '', top_province: r.province_slug || '' };
    } else {
      cur.count++;
      if (val !== null && (cur.max_value === null || val > cur.max_value)) {
        cur.max_value = val;
        cur.unit = r.primary_unit || cur.unit;
        cur.top_station = r.station_name || cur.top_station;
        cur.top_province = r.province_slug || cur.top_province;
      }
    }
  }
  let selected = [];
  if (metricType === 'all' && rows.length > safeLimit) {
    const orderedKeys = [...ENV_PRIORITY_ORDER.filter((k) => groups.has(k)), ...[...groups.keys()].filter((k) => !ENV_PRIORITY_ORDER.includes(k))];
    const idxMap = new Map(orderedKeys.map((k) => [k, 0]));
    while (selected.length < safeLimit) {
      let added = false;
      for (const k of orderedKeys) {
        if (selected.length >= safeLimit) break;
        const arr = groups.get(k);
        const i = idxMap.get(k);
        if (i < arr.length) {
          selected.push(arr[i]);
          idxMap.set(k, i + 1);
          added = true;
        }
      }
      if (!added) break;
    }
  } else {
    selected = rows.slice(0, safeLimit);
  }
  return { total_available: rows.length, returned: selected.length, summary_by_type: summaryByType, items: selected.map(compactEnvReading) };
}

function compactDataset(d) {
  return { ...d, description: truncateText(d.description, 240) };
}

function compactTabularRow(row) {
  if (row && row.record_data && typeof row.record_data === 'object') {
    const { row_text: _omit, ...rest } = row;
    return rest;
  }
  return row;
}

const server = new McpServer({
  name: 'thai-gov-data-hub-bridge',
  version: '3.4.0',
});

server.tool(
  'search_gov_data',
  'Search Thai government open datasets (all 77 provinces, CGD e-GP, National Budget, BMA OCDS, Royal Gazette, Parliament, MOTS Tourism, Traffy Fondue), news, and hydrated CSV/XLSX/JSON rows.',
  {
    query: z.string().describe('Search keyword in Thai or English'),
    province: z.string().optional().default('all'),
    category: z.string().optional(),
    type: z.enum(['all', 'datasets', 'news', 'tabular']).optional().default('all'),
    limit: z.number().int().min(1).max(30).optional().default(10),
  },
  async ({ query, province, category, type, limit }) => {
    const params = new URLSearchParams({ q: query, province, type, limit: String(limit) });
    if (category) params.set('category', category);
    const data = await fetchJson(`/api/v1/search?${params}`);
    return {
      content: [
        {
          type: 'text',
          text: toCompactJson({
            query: data.query,
            province: data.province,
            datasets: (data.datasets || []).map(compactDataset),
            news: data.news || [],
            tabular_records: (data.tabular_records || []).map(compactTabularRow),
          }),
        },
      ],
    };
  }
);

server.tool(
  'list_datasets',
  'List Thai open government datasets filtered by province (77 provinces or all), category, format, or keyword.',
  {
    province: z.string().optional().default('all'),
    category: z.string().optional(),
    format: z.string().optional(),
    q: z.string().optional(),
    limit: z.number().int().min(1).max(50).optional().default(15),
  },
  async ({ province, category, format, q, limit }) => {
    const params = new URLSearchParams({ province, limit: String(limit) });
    if (category) params.set('category', category);
    if (format) params.set('format', format);
    if (q) params.set('q', q);
    const data = await fetchJson(`/api/v1/datasets?${params}`);
    return { content: [{ type: 'text', text: toCompactJson({ ...data, items: (data.items || []).map(compactDataset) }) }] };
  }
);

server.tool(
  'get_dataset_detail',
  'Get full dataset metadata, downloadable files (CSV/XLSX/JSON/PDF), and sample tabular rows by dataset ID.',
  {
    dataset_id: z.string(),
    sample_limit: z.number().int().min(0).max(25).optional().default(8),
  },
  async ({ dataset_id, sample_limit }) => {
    const detail = await fetchJson(`/api/v1/datasets/${encodeURIComponent(dataset_id)}`);
    const { raw_metadata: _omitRaw, ...datasetMeta } = detail.dataset || {};
    const allSamples = detail.sample_records || [];
    const slicedSamples = allSamples.slice(0, sample_limit).map((r) => ({ row_index: r.row_index, record_data: r.record_data }));
    return {
      content: [
        {
          type: 'text',
          text: toCompactJson({
            dataset: datasetMeta,
            resources: (detail.resources || []).map((res) => ({ ...res, extracted_text: truncateText(res.extracted_text, 300) })),
            sample_records: slicedSamples,
            sample_records_total_returned: slicedSamples.length,
            ...(allSamples.length > sample_limit ? { hint: `Showing ${slicedSamples.length} of ${allSamples.length} sample rows. Use query_tabular_data for more.` } : {}),
          }),
        },
      ],
    };
  }
);

server.tool(
  'query_tabular_data',
  'Query exact structured table rows inside a hydrated dataset (CSV/XLSX/JSON/reference table).',
  {
    dataset_id: z.string().optional(),
    province: z.string().optional().default('all'),
    query: z.string().optional().default(''),
    limit: z.number().int().min(1).max(100).optional().default(30),
  },
  async ({ dataset_id, province, query, limit }) => {
    let data;
    if (dataset_id) {
      const params = new URLSearchParams({ q: query, limit: String(limit) });
      data = await fetchJson(`/api/v1/datasets/${encodeURIComponent(dataset_id)}/records?${params}`);
      data = { ...data, items: (data.items || []).map(compactTabularRow) };
    } else {
      const params = new URLSearchParams({ q: query, province, type: 'tabular', limit: String(limit) });
      const searchRes = await fetchJson(`/api/v1/search?${params}`);
      data = { query: searchRes.query, province: searchRes.province, tabular_records: (searchRes.tabular_records || []).map(compactTabularRow) };
    }
    return { content: [{ type: 'text', text: toCompactJson(data) }] };
  }
);

server.tool(
  'get_realtime_environment',
  'Get compact latest PM2.5, AQI, river water levels, 24h rainfall, major dam storage, 24h wildfire hotspots (NASA FIRMS VIIRS), weather, and TMD earthquakes with summary_by_type.',
  {
    province: z.string().optional().default('all'),
    metric_type: z
      .enum(['all', 'air_quality', 'air_quality_model', 'water_level', 'rainfall', 'dam_storage', 'hotspot', 'weather', 'earthquake'])
      .optional()
      .default('all'),
    limit: z.number().int().min(1).max(200).optional().default(25),
  },
  async ({ province, metric_type, limit }) => {
    const data = await fetchJson(`/api/v1/environment?province=${encodeURIComponent(province)}&type=${encodeURIComponent(metric_type)}`);
    return {
      content: [
        {
          type: 'text',
          text: toCompactJson({
            province: data.province || province,
            metric_type: data.type || metric_type,
            source: data.source || 'database',
            ...summarizeAndSliceEnv(data.items || [], { metricType: metric_type, limit }),
          }),
        },
      ],
    };
  }
);

server.tool(
  'get_provincial_news',
  'Get latest official announcements and government news for a province or all 77 provinces.',
  {
    province: z.string().optional().default('all'),
    query: z.string().optional().default(''),
    limit: z.number().int().min(1).max(30).optional().default(15),
  },
  async ({ province, query, limit }) => {
    const params = new URLSearchParams({ province, limit: String(limit) });
    if (query) params.set('q', query);
    const data = await fetchJson(`/api/v1/news?${params}`);
    return { content: [{ type: 'text', text: toCompactJson(data) }] };
  }
);

server.tool(
  'list_provinces_and_sources',
  'List all 77 Thai provinces grouped by region, hub stats, and connected data source summary.',
  {
    province: z.string().optional().default('all'),
    include_all_sources: z.boolean().optional().default(false),
  },
  async ({ province, include_all_sources }) => {
    const [stats, provincesRes, sourcesRes] = await Promise.all([
      fetchJson(`/api/v1/stats?province=${encodeURIComponent(province)}`),
      fetchJson('/api/v1/provinces'),
      fetchJson(`/api/v1/sources?province=${encodeURIComponent(province)}`),
    ]);
    const provinces = provincesRes.items || [];
    const sources = sourcesRes.items || [];
    const payload =
      !province || province === 'all'
        ? {
            stats,
            province_count: provinces.length,
            provinces_by_region: groupProvincesByRegion(provinces),
            sources_summary: summarizeSources(sources),
            ...(include_all_sources
              ? { sources_sample: sources.slice(0, 100).map(compactSource), sources_truncated: sources.length > 100 }
              : { hint: 'Specify province for province sources or set include_all_sources=true for the first 100 sources.' }),
          }
        : {
            stats,
            province: provinces.find((p) => p.slug === province) ? compactProvince(provinces.find((p) => p.slug === province)) : { slug: province },
            sources_count: sources.length,
            sources: sources.map(compactSource),
          };
    return { content: [{ type: 'text', text: toCompactJson(payload) }] };
  }
);

server.tool(
  'ask_gov_data',
  'Ask a Thai or English question about Thai government open data across all 77 provinces with grounded RAG citations.',
  {
    question: z.string().min(1).max(800),
    province: z.string().optional().default('all'),
  },
  async ({ question, province }) => {
    const data = await postJson('/api/v1/ask', { message: question, province });
    return {
      content: [
        {
          type: 'text',
          text: toCompactJson({
            answer: data.answer,
            province_used: data.province_used,
            province_label: data.province_label,
            mode: data.mode,
            citations: data.citations,
            follow_ups: data.follow_ups,
            generated_at: data.generated_at,
          }),
        },
      ],
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
