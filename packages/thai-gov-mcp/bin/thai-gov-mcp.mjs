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
import { z } from 'zod';

const DEFAULT_API_URL = 'https://thailand-gov-data.cloud.run';
const VERSION = '0.3.0';
const PROVINCE_DESC =
  'Province slug: all (all 77 Thai provinces), North 17 (nan, chiangmai, chiangrai, lampang, lamphun, phrae, phayao, maehongson, uttaradit, phitsanulok, sukhothai, tak, phetchabun, nakhonsawan, kamphaengphet, phichit, uthaithani), Central 19 (bangkok, samutprakan, nonthaburi, pathumthani, ayutthaya, angthong, lopburi, singburi, chainat, saraburi, nakhonnayok, ratchaburi, kanchanaburi, suphanburi, nakhonpathom, samutsakhon, samutsongkhram, phetchaburi, prachuapkhirikhan), Northeast/Isan 20 (nakhonratchasima, buriram, surin, sisaket, ubonratchathani, yasothon, chaiyaphum, amnatcharoen, buengkan, nongbualamphu, khonkaen, udonthani, loei, nongkhai, mahasarakham, roiet, kalasin, sakonnakhon, nakhonphanom, mukdahan), East 7 (chonburi, rayong, chanthaburi, trat, chachoengsao, prachinburi, sakaeo), South 14 (nakhonsithammarat, krabi, phangnga, phuket, suratthani, ranong, chumphon, songkhla, satun, trang, phatthalung, pattani, yala, narathiwat)';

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
BMA OCDS, Royal Gazette/Krisdika, Parliament (Politigraph), MOTS Tourism, SAO/NACC oversight,
Traffy Fondue, Air4Thai PM2.5, ThaiWater rivers/dams, NASA FIRMS hotspots, TMD weather & earthquakes.`);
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

async function postJson(pathStr, body) {
  const res = await fetch(`${API_URL}${pathStr}`, {
    method: 'POST',
    headers: {
      'User-Agent': `thai-gov-mcp/${VERSION}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    throw new Error(`API HTTP ${res.status} (${pathStr}): ${(await res.text()).slice(0, 300)}`);
  }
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
    grouped[region].push({
      slug: p.slug,
      name_th: p.name_th,
      code: p.code,
      districts: p.district_count,
    });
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
      if (r.metrics[k] !== undefined && r.metrics[k] !== null && r.metrics[k] !== '') {
        picked[k] = r.metrics[k];
      }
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
      summaryByType[t] = {
        count: 1,
        max_value: val,
        unit: r.primary_unit || '',
        top_station: r.station_name || '',
        top_province: r.province_slug || '',
      };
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
    const orderedKeys = [
      ...ENV_PRIORITY_ORDER.filter((k) => groups.has(k)),
      ...[...groups.keys()].filter((k) => !ENV_PRIORITY_ORDER.includes(k)),
    ];
    const idxMap = new Map(orderedKeys.map((k) => [k, 0]));
    while (selected.length < safeLimit) {
      let addedAny = false;
      for (const k of orderedKeys) {
        if (selected.length >= safeLimit) break;
        const arr = groups.get(k);
        const i = idxMap.get(k);
        if (i < arr.length) {
          selected.push(arr[i]);
          idxMap.set(k, i + 1);
          addedAny = true;
        }
      }
      if (!addedAny) break;
    }
  } else {
    selected = rows.slice(0, safeLimit);
  }

  return {
    total_available: rows.length,
    returned: selected.length,
    summary_by_type: summaryByType,
    items: selected.map(compactEnvReading),
  };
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
  'Search Thai government open datasets (all 77 provinces, CGD e-GP, National Budget, BMA OCDS, Royal Gazette, Parliament, MOTS Tourism, Traffy Fondue), official news, and hydrated CSV/XLSX/JSON tabular records.',
  {
    query: z.string().describe('Search keyword in Thai or English (e.g. e-GP น่าน, งบประมาณ 2570, แผ่นดินไหว, PM2.5)'),
    province: z.string().optional().default('all').describe(PROVINCE_DESC),
    category: z.string().optional().describe('agriculture, health, environment, demographics, tourism, economy, education, infrastructure, law'),
    type: z.enum(['all', 'datasets', 'news', 'tabular']).optional().default('all'),
    limit: z.number().int().min(1).max(30).optional().default(10),
  },
  async ({ query, province, category, type, limit }) => {
    const params = new URLSearchParams({ q: query, province, type, limit: String(limit) });
    if (category) params.set('category', category);
    const data = await fetchJson(`/api/v1/search?${params}`);
    const compact = {
      query: data.query,
      province: data.province,
      datasets: (data.datasets || []).map(compactDataset),
      news: data.news || [],
      tabular_records: (data.tabular_records || []).map(compactTabularRow),
    };
    return { content: [{ type: 'text', text: toCompactJson(compact) }] };
  }
);

// 2. List datasets with filters
server.tool(
  'list_datasets',
  'List Thai open government datasets filtered by province, category, format (CSV, XLSX, PDF, JSON, JSONL, GRAPHQL, TABLE), or keyword.',
  {
    province: z.string().optional().default('all').describe(PROVINCE_DESC),
    category: z.string().optional(),
    format: z.string().optional().describe('e.g. CSV, XLSX, PDF, JSON, JSONL, GRAPHQL, TABLE'),
    q: z.string().optional(),
    limit: z.number().int().min(1).max(50).optional().default(15),
  },
  async ({ province, category, format, q, limit }) => {
    const params = new URLSearchParams({ province, limit: String(limit) });
    if (category) params.set('category', category);
    if (format) params.set('format', format);
    if (q) params.set('q', q);
    const data = await fetchJson(`/api/v1/datasets?${params}`);
    const compact = { ...data, items: (data.items || []).map(compactDataset) };
    return { content: [{ type: 'text', text: toCompactJson(compact) }] };
  }
);

// 3. Get dataset detail (token-safe sample_limit)
server.tool(
  'get_dataset_detail',
  'Get full dataset metadata, downloadable files (CSV/XLSX/JSON/PDF), extracted columns, and sample tabular rows (defaults to 8 sample rows for token efficiency).',
  {
    dataset_id: z.string().describe('Dataset ID (e.g. bangkok:egp:provinces_summary, nan:egp:top_contracts, nan:ref:dopa_districts_55)'),
    sample_limit: z.number().int().min(0).max(25).optional().default(8),
  },
  async ({ dataset_id, sample_limit }) => {
    const detail = await fetchJson(`/api/v1/datasets/${encodeURIComponent(dataset_id)}`);
    const { raw_metadata: _omitRaw, ...datasetMeta } = detail.dataset || {};
    const allSamples = detail.sample_records || [];
    const slicedSamples = allSamples.slice(0, sample_limit).map((r) => ({
      row_index: r.row_index,
      record_data: r.record_data,
    }));
    const compact = {
      dataset: datasetMeta,
      resources: (detail.resources || []).map((res) => ({
        ...res,
        extracted_text: truncateText(res.extracted_text, 300),
      })),
      sample_records: slicedSamples,
      sample_records_total_returned: slicedSamples.length,
      ...(allSamples.length > sample_limit
        ? { hint: `Showing ${slicedSamples.length} of ${allSamples.length} sample rows. Use query_tabular_data for more rows.` }
        : {}),
    };
    return { content: [{ type: 'text', text: toCompactJson(compact) }] };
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
      data = { ...data, items: (data.items || []).map(compactTabularRow) };
    } else {
      const params = new URLSearchParams({ q: query, province, type: 'tabular', limit: String(limit) });
      const searchRes = await fetchJson(`/api/v1/search?${params}`);
      data = {
        query: searchRes.query,
        province: searchRes.province,
        tabular_records: (searchRes.tabular_records || []).map(compactTabularRow),
      };
    }
    return { content: [{ type: 'text', text: toCompactJson(data) }] };
  }
);

// 5. Real-time environment + dams + hotspots + earthquakes (token-safe summary + slice)
server.tool(
  'get_realtime_environment',
  'Get compact latest PM2.5/AQI (Air4Thai & Open-Meteo), river water levels, 24h rainfall, major dam storage (ThaiWater), 24h wildfire hotspots (NASA FIRMS VIIRS), weather, and earthquakes (TMD) with summary_by_type.',
  {
    province: z.string().optional().default('all').describe(PROVINCE_DESC),
    metric_type: z
      .enum(['all', 'air_quality', 'air_quality_model', 'water_level', 'rainfall', 'dam_storage', 'hotspot', 'weather', 'earthquake'])
      .optional()
      .default('all'),
    limit: z.number().int().min(1).max(200).optional().default(25),
  },
  async ({ province, metric_type, limit }) => {
    const data = await fetchJson(
      `/api/v1/environment?province=${encodeURIComponent(province)}&type=${encodeURIComponent(metric_type)}`
    );
    const sliced = summarizeAndSliceEnv(data.items || [], { metricType: metric_type, limit });
    return {
      content: [
        {
          type: 'text',
          text: toCompactJson({
            province: data.province || province,
            metric_type: data.type || metric_type,
            source: data.source || 'database',
            ...sliced,
          }),
        },
      ],
    };
  }
);

// 6. Official news
server.tool(
  'get_provincial_news',
  'Get latest official announcements and government news for a province or all 77 provinces.',
  {
    province: z.string().optional().default('all').describe(PROVINCE_DESC),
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

// 7. Provinces & data sources (token-safe summary by default)
server.tool(
  'list_provinces_and_sources',
  'List all 77 Thai provinces grouped by region, aggregate hub stats, and connected source summary. Pass a specific province slug for its sources or include_all_sources=true for the first 100 sources.',
  {
    province: z.string().optional().default('all').describe(PROVINCE_DESC),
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

    let payload;
    if (!province || province === 'all') {
      payload = {
        stats,
        province_count: provinces.length,
        provinces_by_region: groupProvincesByRegion(provinces),
        sources_summary: summarizeSources(sources),
        ...(include_all_sources
          ? { sources_sample: sources.slice(0, 100).map(compactSource), sources_truncated: sources.length > 100 }
          : { hint: 'Specify province (e.g. nan, chiangmai, bangkok) for province sources, or set include_all_sources=true for the first 100 sources.' }),
      };
    } else {
      const matched = provinces.find((p) => p.slug === province);
      payload = {
        stats,
        province: matched ? compactProvince(matched) : { slug: province },
        sources_count: sources.length,
        sources: sources.map(compactSource),
      };
    }

    return { content: [{ type: 'text', text: toCompactJson(payload) }] };
  }
);

// 8. Grounded Thai RAG Q&A Assistant
server.tool(
  'ask_gov_data',
  'Ask a Thai or English question about Thai government open data across all 77 provinces (e-GP, National Budget, BMA OCDS, Law/Parliament, Tourism, SAO/NACC, Traffy Fondue, PM2.5, dams, water, earthquakes, hotspots) with grounded citations.',
  {
    question: z.string().min(1).max(800).describe('Question in Thai or English'),
    province: z.string().optional().default('all').describe(PROVINCE_DESC),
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

// MCP Resources (national thailand/* + backward-compatible north/* & nan/*)
server.resource('provinces', 'govdata://provinces', async (uri) => {
  const res = await fetchJson('/api/v1/provinces');
  return {
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: toCompactJson((res.items || []).map(compactProvince)),
      },
    ],
  };
});

const fetchNationalSummary = async () => {
  const [stats, provincesRes] = await Promise.all([
    fetchJson('/api/v1/stats?province=all'),
    fetchJson('/api/v1/provinces'),
  ]);
  const provinces = provincesRes.items || [];
  return {
    stats,
    province_count: provinces.length,
    provinces_by_region: groupProvincesByRegion(provinces),
  };
};

server.resource('thailand-summary', 'govdata://thailand/summary', async (uri) => ({
  contents: [
    {
      uri: uri.href,
      mimeType: 'application/json',
      text: toCompactJson(await fetchNationalSummary()),
    },
  ],
}));

server.resource('thailand-environment', 'govdata://thailand/environment', async (uri) => {
  const env = await fetchJson('/api/v1/environment?province=all&type=all');
  return {
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: toCompactJson(summarizeAndSliceEnv(env.items || [], { metricType: 'all', limit: 60 })),
      },
    ],
  };
});

server.resource('north-summary', 'govdata://north/summary', async (uri) => ({
  contents: [
    {
      uri: uri.href,
      mimeType: 'application/json',
      text: toCompactJson(await fetchNationalSummary()),
    },
  ],
}));

server.resource('north-environment', 'govdata://north/environment', async (uri) => {
  const env = await fetchJson('/api/v1/environment?province=all&type=all');
  return {
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: toCompactJson(summarizeAndSliceEnv(env.items || [], { metricType: 'all', limit: 60 })),
      },
    ],
  };
});

server.resource('nan-summary', 'govdata://nan/summary', async (uri) => {
  const [stats, sourcesRes] = await Promise.all([
    fetchJson('/api/v1/stats?province=nan'),
    fetchJson('/api/v1/sources?province=nan'),
  ]);
  const sources = sourcesRes.items || [];
  return {
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: toCompactJson({ stats, sources_count: sources.length, sources: sources.map(compactSource) }),
      },
    ],
  };
});

server.resource('nan-environment', 'govdata://nan/environment', async (uri) => {
  const env = await fetchJson('/api/v1/environment?province=nan&type=all');
  return {
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: toCompactJson(summarizeAndSliceEnv(env.items || [], { metricType: 'all', limit: 60 })),
      },
    ],
  };
});

const transport = new StdioServerTransport();
await server.connect(transport);
