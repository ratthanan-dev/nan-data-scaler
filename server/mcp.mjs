import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  getHubStats,
  hybridSearch,
  listDatasets,
  getDatasetDetail,
  queryTabularRecords,
  listEnvironmentReadings,
  listNews,
  listProvinces,
  listSources,
  liveEnvCache,
} from './lib/db.mjs';
import { askGovDataAssistant } from './lib/ai_assistant.mjs';

const PROVINCE_DESC =
  'slug จังหวัด: all (ครบทั้ง 77 จังหวัดทั่วไทย), ภาคเหนือ 17 จังหวัด (nan, chiangmai, chiangrai, lampang, lamphun, phrae, phayao, maehongson, uttaradit, phitsanulok, sukhothai, tak, phetchabun, nakhonsawan, kamphaengphet, phichit, uthaithani), ภาคกลาง 19 จังหวัด (bangkok, samutprakan, nonthaburi, pathumthani, ayutthaya, angthong, lopburi, singburi, chainat, saraburi, nakhonnayok, ratchaburi, kanchanaburi, suphanburi, nakhonpathom, samutsakhon, samutsongkhram, phetchaburi, prachuapkhirikhan), ภาคตะวันออกเฉียงเหนือ 20 จังหวัด (nakhonratchasima, buriram, surin, sisaket, ubonratchathani, yasothon, chaiyaphum, amnatcharoen, buengkan, nongbualamphu, khonkaen, udonthani, loei, nongkhai, mahasarakham, roiet, kalasin, sakonnakhon, nakhonphanom, mukdahan), ภาคตะวันออก 7 จังหวัด (chonburi, rayong, chanthaburi, trat, chachoengsao, prachinburi, sakaeo) และภาคใต้ 14 จังหวัด (nakhonsithammarat, krabi, phangnga, phuket, suratthani, ranong, chumphon, songkhla, satun, trang, phatthalung, pattani, yala, narathiwat)';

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
  return {
    total: sources.length,
    by_type: byType,
    by_status: byStatus,
  };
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
  return {
    ...d,
    description: truncateText(d.description, 240),
  };
}

function compactTabularRow(row) {
  if (row && row.record_data && typeof row.record_data === 'object') {
    const { row_text: _omit, ...rest } = row;
    return rest;
  }
  return row;
}

export function createGovDataMcpServer() {
  const server = new McpServer({
    name: 'thai-gov-data-hub',
    version: '3.4.0',
  });

  // 1. Unified hybrid search
  server.tool(
    'search_gov_data',
    'ค้นหาข้อมูลเปิดภาครัฐไทย (ครบ 77 จังหวัด / 928 อำเภอ DOPA + จัดซื้อจัดจ้าง e-GP 77 จังหวัด กรมบัญชีกลาง + งบประมาณแผ่นดิน 2568–2570 WeVis + จัดซื้อจัดจ้าง กทม. OCDS + ราชกิจจานุเบกษา/กฤษฎีกา + รัฐสภา Politigraph + ครบ 3 ระบบศาลไทย: ศาลรัฐธรรมนูญ / ศาลยุติธรรม COJ / ศาลฎีกา / ศาลปกครอง + สถิติท่องเที่ยว 77 จังหวัด MOTS + แผ่นดินไหว TMD + Traffy Fondue) ข่าวประกาศ และข้อมูลตารางแบบ Hybrid',
    {
      query: z.string().describe('คำค้นภาษาไทยหรืออังกฤษ เช่น ศาลรัฐธรรมนูญ, ศาลฎีกา, คดีทุจริต, คดีฟอกเงิน, ศาลปกครอง, ตุลาการ, มาตรา 213, e-GP น่าน, งบประมาณ 2570, จัดซื้อจัดจ้าง กทม, ราชกิจจานุเบกษา, ผลโหวตสภา, ท่องเที่ยว เชียงใหม่, แผ่นดินไหว, Traffy, PM2.5'),
      province: z.string().optional().default('all').describe(PROVINCE_DESC),
      category: z.string().optional().describe('หมวดหมู่ เช่น agriculture, health, environment, demographics, tourism, economy, education, infrastructure, law'),
      type: z.enum(['all', 'datasets', 'news', 'tabular']).optional().default('all'),
      limit: z.number().int().min(1).max(30).optional().default(10),
    },
    async ({ query, province, category, type, limit }) => {
      const results = await hybridSearch({ q: query, province, category, type, limit });
      const compact = {
        query: results.query,
        province: results.province,
        datasets: (results.datasets || []).map(compactDataset),
        news: results.news || [],
        tabular_records: (results.tabular_records || []).map(compactTabularRow),
      };
      return {
        content: [{ type: 'text', text: toCompactJson(compact) }],
      };
    }
  );

  // 2. List datasets with filters
  server.tool(
    'list_datasets',
    'แสดงรายการชุดข้อมูลเปิดภาครัฐ กรองตามจังหวัด หมวดหมู่ รูปแบบไฟล์ (CSV, XLSX, PDF, JSON, JSONL, GRAPHQL, TABLE) หรือหน่วยงานได้',
    {
      province: z.string().optional().default('all').describe(PROVINCE_DESC),
      category: z.string().optional(),
      format: z.string().optional().describe('เช่น CSV, XLSX, PDF, JSON, JSONL, GRAPHQL, TABLE'),
      q: z.string().optional(),
      limit: z.number().int().min(1).max(50).optional().default(15),
    },
    async ({ province, category, format, q, limit }) => {
      const res = await listDatasets({ province, category, format, q, limit });
      const compact = {
        ...res,
        items: (res.items || []).map(compactDataset),
      };
      return {
        content: [{ type: 'text', text: toCompactJson(compact) }],
      };
    }
  );

  // 3. Get dataset detail (token-safe sample_limit)
  server.tool(
    'get_dataset_detail',
    'ดูรายละเอียดชุดข้อมูล ลิงก์ดาวน์โหลดไฟล์ทั้งหมด (CSV/XLSX/JSON/PDF) ชื่อคอลัมน์ และตัวอย่างข้อมูลแถวตาราง (จำกัด sample_limit เพื่อประหยัด token)',
    {
      dataset_id: z.string().describe('รหัส id เช่น bangkok:ccourt:yearly_case_stats, bangkok:ccourt:constitution_sections, bangkok:ccourt:justices, bangkok:coj:corruption_cases, bangkok:coj:money_laundering_and_assets, bangkok:supreme_court:landmark_decisions, bangkok:supreme_court:criminal_corpus_tscc, bangkok:admincourt:case_lessons, bangkok:egp:provinces_summary, bangkok:wevis:budget_2570_ministries, bangkok:ocp:bma_procurement_agencies, bangkok:openlaw:ratchakitcha_2026_laws, bangkok:politigraph:vote_events, bangkok:mots:tourism_77_provinces_summary, bangkok:tmd:earthquakes_latest'),
      sample_limit: z.number().int().min(0).max(25).optional().default(8),
    },
    async ({ dataset_id, sample_limit }) => {
      const detail = await getDatasetDetail(dataset_id);
      if (!detail) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Dataset not found: ${dataset_id}` }],
        };
      }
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
          ? {
              hint: `แสดงตัวอย่าง ${slicedSamples.length} จาก ${allSamples.length} แถวแรก ใช้ query_tabular_data เพื่อดึงแถวเพิ่มเติม`,
            }
          : {}),
      };
      return {
        content: [{ type: 'text', text: toCompactJson(compact) }],
      };
    }
  );

  // 4. Query tabular records directly
  server.tool(
    'query_tabular_data',
    'สืบค้นตัวเลขและแถวข้อมูลตารางจริงจากชุดข้อมูลที่แตกตารางแล้ว (รองรับไฟล์ CSV, XLSX, JSON และตาราง DOPA 928 อำเภอ, แผ่นดินไหว TMD, Traffy Fondue)',
    {
      dataset_id: z.string().optional().describe('รหัสชุดข้อมูล (เว้นว่างเพื่อค้นทุกตารางในจังหวัดที่เลือก)'),
      province: z.string().optional().default('all').describe(PROVINCE_DESC),
      query: z.string().optional().default(''),
      limit: z.number().int().min(1).max(100).optional().default(30),
    },
    async ({ dataset_id, province, query, limit }) => {
      const res = await queryTabularRecords({ datasetId: dataset_id, province, q: query, limit });
      const compact = {
        ...res,
        items: (res.items || []).map(compactTabularRow),
      };
      return {
        content: [{ type: 'text', text: toCompactJson(compact) }],
      };
    }
  );

  // 5. Real-time environmental telemetry + hotspots + dams + earthquakes (token-safe summary + balanced slice)
  server.tool(
    'get_realtime_environment',
    'ดึงค่าตรวจวัดสิ่งแวดล้อมล่าสุดแบบกระชับพร้อมสรุปรายประเภท: ฝุ่น PM2.5/AQI (Air4Thai + Open-Meteo), ระดับน้ำท่า/ฝน 24 ชม./เขื่อนหลัก (ThaiWater สสน.), จุดความร้อนไฟป่า 24 ชม. (NASA FIRMS VIIRS), อากาศ และแผ่นดินไหว (TMD)',
    {
      province: z.string().optional().default('all').describe(PROVINCE_DESC),
      metric_type: z
        .enum(['all', 'air_quality', 'air_quality_model', 'water_level', 'rainfall', 'dam_storage', 'hotspot', 'weather', 'earthquake'])
        .optional()
        .default('all'),
      limit: z.number().int().min(1).max(200).optional().default(25),
    },
    async ({ province, metric_type, limit }) => {
      const cached = liveEnvCache.get(province);
      let rows = cached?.readings?.length
        ? cached.readings
        : await listEnvironmentReadings({ province, metricType: metric_type });
      if (cached?.readings?.length && metric_type !== 'all') {
        rows = rows.filter((r) => r.metric_type === metric_type);
      }
      const sliced = summarizeAndSliceEnv(rows, { metricType: metric_type, limit });
      return {
        content: [
          {
            type: 'text',
            text: toCompactJson({
              province,
              metric_type,
              source: cached?.readings?.length ? 'live_cache' : 'database',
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
    'ดึงข่าวประกาศและภารกิจราชการจังหวัดล่าสุด',
    {
      province: z.string().optional().default('all').describe(PROVINCE_DESC),
      query: z.string().optional().default(''),
      limit: z.number().int().min(1).max(30).optional().default(15),
    },
    async ({ province, query, limit }) => {
      const items = await listNews({ province, q: query, limit });
      return {
        content: [{ type: 'text', text: toCompactJson({ province, count: items.length, items }) }],
      };
    }
  );

  // 7. Provinces and data sources (token-safe summary by default)
  server.tool(
    'list_provinces_and_sources',
    'ดูรายชื่อจังหวัดที่รองรับ 77 จังหวัด สถิติรวม และสรุปแหล่งข้อมูลภาครัฐที่เชื่อมต่อ (ระบุ province เพื่อดูรายการแหล่งข้อมูลเฉพาะจังหวัดนั้น หรือเปิด include_all_sources=true เพื่อดูตัวอย่าง 100 แหล่งแรก)',
    {
      province: z.string().optional().default('all').describe(PROVINCE_DESC),
      include_all_sources: z.boolean().optional().default(false),
    },
    async ({ province, include_all_sources }) => {
      const [provinces, sources, stats] = await Promise.all([
        listProvinces(),
        listSources(province),
        getHubStats(province),
      ]);

      let payload;
      if (!province || province === 'all') {
        payload = {
          stats,
          province_count: provinces.length,
          provinces_by_region: groupProvincesByRegion(provinces),
          sources_summary: summarizeSources(sources),
          ...(include_all_sources
            ? {
                sources_sample: sources.slice(0, 100).map(compactSource),
                sources_truncated: sources.length > 100,
              }
            : {
                hint: 'ระบุ province (เช่น nan, chiangmai, bangkok) เพื่อดูแหล่งข้อมูลของจังหวัดนั้น หรือตั้ง include_all_sources=true เพื่อดูตัวอย่าง 100 แหล่งแรก',
              }),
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

      return {
        content: [{ type: 'text', text: toCompactJson(payload) }],
      };
    }
  );

  // 8. Grounded Thai RAG Q&A Assistant
  server.tool(
    'ask_gov_data',
    'ถามคำถามภาษาไทยหรืออังกฤษเกี่ยวกับข้อมูลเปิดภาครัฐทั้ง 77 จังหวัด (จัดซื้อจัดจ้าง e-GP, งบประมาณ 2568–2570, จัดซื้อ กทม., กฎหมาย/รัฐสภา, ครบ 3 ระบบศาลไทย: ศาลรัฐธรรมนูญ/ศาลยุติธรรม/ศาลฎีกา/ศาลปกครอง, ท่องเที่ยว MOTS, ป.ป.ช./สตง., Traffy Fondue, PM2.5, เขื่อน, น้ำ, แผ่นดินไหว, ไฟป่า) พร้อมคำตอบอ้างอิงจริง (RAG)',
    {
      question: z.string().min(1).max(800).describe('คำถามภาษาไทยหรืออังกฤษ'),
      province: z.string().optional().default('all').describe(PROVINCE_DESC),
    },
    async ({ question, province }) => {
      const result = await askGovDataAssistant({ message: question, province });
      return {
        content: [
          {
            type: 'text',
            text: toCompactJson({
              answer: result.answer,
              province_used: result.province_used,
              province_label: result.province_label,
              mode: result.mode,
              citations: result.citations,
              follow_ups: result.follow_ups,
              generated_at: result.generated_at,
            }),
          },
        ],
      };
    }
  );

  // Resources (keep nan/* and north/* for backward compatibility + add thailand/*)
  server.resource('provinces', 'govdata://provinces', async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: toCompactJson((await listProvinces()).map(compactProvince)),
      },
    ],
  }));

  const buildNationalSummary = async () => {
    const [stats, provinces] = await Promise.all([getHubStats('all'), listProvinces()]);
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
        text: toCompactJson(await buildNationalSummary()),
      },
    ],
  }));

  server.resource('thailand-environment', 'govdata://thailand/environment', async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: toCompactJson(
          summarizeAndSliceEnv(await listEnvironmentReadings({ province: 'all', metricType: 'all' }), {
            metricType: 'all',
            limit: 60,
          })
        ),
      },
    ],
  }));

  server.resource('north-summary', 'govdata://north/summary', async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: toCompactJson(await buildNationalSummary()),
      },
    ],
  }));

  server.resource('north-environment', 'govdata://north/environment', async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: toCompactJson(
          summarizeAndSliceEnv(await listEnvironmentReadings({ province: 'all', metricType: 'all' }), {
            metricType: 'all',
            limit: 60,
          })
        ),
      },
    ],
  }));

  server.resource('nan-summary', 'govdata://nan/summary', async (uri) => {
    const [stats, sources] = await Promise.all([getHubStats('nan'), listSources('nan')]);
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: toCompactJson({
            stats,
            sources_count: sources.length,
            sources: sources.map(compactSource),
          }),
        },
      ],
    };
  });

  server.resource('nan-environment', 'govdata://nan/environment', async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: toCompactJson(
          summarizeAndSliceEnv(await listEnvironmentReadings({ province: 'nan', metricType: 'all' }), {
            metricType: 'all',
            limit: 60,
          })
        ),
      },
    ],
  }));

  return server;
}
