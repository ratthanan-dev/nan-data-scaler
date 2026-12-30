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

const PROVINCE_DESC =
  'slug จังหวัด: all (ครบทั้ง 77 จังหวัดทั่วไทย), ภาคเหนือ 17 จังหวัด (nan, chiangmai, chiangrai, lampang, lamphun, phrae, phayao, maehongson, uttaradit, phitsanulok, sukhothai, tak, phetchabun, nakhonsawan, kamphaengphet, phichit, uthaithani), ภาคกลาง 19 จังหวัด (bangkok, samutprakan, nonthaburi, pathumthani, ayutthaya, angthong, lopburi, singburi, chainat, saraburi, nakhonnayok, ratchaburi, kanchanaburi, suphanburi, nakhonpathom, samutsakhon, samutsongkhram, phetchaburi, prachuapkhirikhan), ภาคตะวันออกเฉียงเหนือ 20 จังหวัด (nakhonratchasima, buriram, surin, sisaket, ubonratchathani, yasothon, chaiyaphum, amnatcharoen, buengkan, nongbualamphu, khonkaen, udonthani, loei, nongkhai, mahasarakham, roiet, kalasin, sakonnakhon, nakhonphanom, mukdahan), ภาคตะวันออก 7 จังหวัด (chonburi, rayong, chanthaburi, trat, chachoengsao, prachinburi, sakaeo) และภาคใต้ 14 จังหวัด (nakhonsithammarat, krabi, phangnga, phuket, suratthani, ranong, chumphon, songkhla, satun, trang, phatthalung, pattani, yala, narathiwat)';

export function createGovDataMcpServer() {
  const server = new McpServer({
    name: 'thai-gov-data-hub',
    version: '3.3.0',
  });

  // 1. Unified hybrid search
  server.tool(
    'search_gov_data',
    'ค้นหาข้อมูลเปิดภาครัฐไทย (ครบ 77 จังหวัด / 928 อำเภอ DOPA + จัดซื้อจัดจ้าง e-GP 77 จังหวัด กรมบัญชีกลาง + งบประมาณแผ่นดิน 2568–2570 WeVis + จัดซื้อจัดจ้าง กทม. OCDS + ราชกิจจานุเบกษา/กฤษฎีกา + รัฐสภา Politigraph + สถิติท่องเที่ยว 77 จังหวัด MOTS + แผ่นดินไหว TMD + Traffy Fondue) ข่าวประกาศ และข้อมูลตารางแบบ Hybrid',
    {
      query: z.string().describe('คำค้นภาษาไทยหรืออังกฤษ เช่น e-GP น่าน, จัดซื้อจัดจ้าง 77 จังหวัด, ผู้เสนอราคารายเดียว, งบประมาณ 2570, จัดซื้อจัดจ้าง กทม, ราชกิจจานุเบกษา, ผลโหวตสภา, ท่องเที่ยว เชียงใหม่, แผ่นดินไหว, Traffy, PM2.5'),
      province: z.string().optional().default('all').describe(PROVINCE_DESC),
      category: z.string().optional().describe('หมวดหมู่ เช่น agriculture, health, environment, demographics, tourism, economy, education, infrastructure, law'),
      type: z.enum(['all', 'datasets', 'news', 'tabular']).optional().default('all'),
      limit: z.number().int().min(1).max(30).optional().default(10),
    },
    async ({ query, province, category, type, limit }) => {
      const results = await hybridSearch({ q: query, province, category, type, limit });
      return {
        content: [{ type: 'text', text: JSON.stringify(results, null, 2) }],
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
      return {
        content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
      };
    }
  );

  // 3. Get dataset detail
  server.tool(
    'get_dataset_detail',
    'ดูรายละเอียดชุดข้อมูล ลิงก์ดาวน์โหลดไฟล์ทั้งหมด (CSV/XLSX/JSON/PDF) ชื่อคอลัมน์ และตัวอย่างข้อมูลแถวตาราง',
    {
      dataset_id: z.string().describe('รหัส id เช่น bangkok:egp:provinces_summary, bangkok:egp:top_agencies, bangkok:egp:top_contractors, bangkok:egp:top_contracts, bangkok:egp:single_bidder_ebidding, nan:egp:top_contracts, nan:egp:agencies_and_contractors, bangkok:wevis:budget_2570_ministries, bangkok:ocp:bma_procurement_agencies, bangkok:openlaw:ratchakitcha_2026_laws, bangkok:politigraph:vote_events, bangkok:mots:tourism_77_provinces_summary, chiangmai:mots:tourism_monthly, bangkok:tmd:earthquakes_latest'),
    },
    async ({ dataset_id }) => {
      const detail = await getDatasetDetail(dataset_id);
      if (!detail) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Dataset not found: ${dataset_id}` }],
        };
      }
      return {
        content: [{ type: 'text', text: JSON.stringify(detail, null, 2) }],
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
      return {
        content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
      };
    }
  );

  // 5. Real-time environmental telemetry + hotspots + dams + earthquakes
  server.tool(
    'get_realtime_environment',
    'ดึงค่าตรวจวัดสิ่งแวดล้อมล่าสุด: ฝุ่น PM2.5/AQI (Air4Thai + Open-Meteo), ระดับน้ำท่า/ฝน 24 ชม./เขื่อนหลัก (ThaiWater สสน.), จุดความร้อนไฟป่า 24 ชม. (NASA FIRMS VIIRS), อากาศ และแผ่นดินไหว (TMD)',
    {
      province: z.string().optional().default('all').describe(PROVINCE_DESC),
      metric_type: z
        .enum(['all', 'air_quality', 'air_quality_model', 'water_level', 'rainfall', 'dam_storage', 'hotspot', 'weather', 'earthquake'])
        .optional()
        .default('all'),
    },
    async ({ province, metric_type }) => {
      const cached = liveEnvCache.get(province);
      let rows = cached?.readings?.length
        ? cached.readings
        : await listEnvironmentReadings({ province, metricType: metric_type });
      if (cached?.readings?.length && metric_type !== 'all') {
        rows = rows.filter((r) => r.metric_type === metric_type);
      }
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                province,
                metric_type,
                count: rows.length,
                source: cached?.readings?.length ? 'live_cache' : 'database',
                items: rows,
              },
              null,
              2
            ),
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
        content: [{ type: 'text', text: JSON.stringify({ province, count: items.length, items }, null, 2) }],
      };
    }
  );

  // 7. Provinces and data sources
  server.tool(
    'list_provinces_and_sources',
    'ดูรายชื่อจังหวัดที่รองรับ แหล่งข้อมูลภาครัฐที่เชื่อมต่อ สถานะการอัปเดตล่าสุด และสถิติรวม',
    {
      province: z.string().optional().default('all').describe(PROVINCE_DESC),
    },
    async ({ province }) => {
      const [provinces, sources, stats] = await Promise.all([
        listProvinces(),
        listSources(province),
        getHubStats(province),
      ]);
      return {
        content: [{ type: 'text', text: JSON.stringify({ stats, provinces, sources }, null, 2) }],
      };
    }
  );

  // Resources (keep nan/* for backward compatibility + add north/*)
  server.resource('provinces', 'govdata://provinces', async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: JSON.stringify(await listProvinces(), null, 2),
      },
    ],
  }));

  server.resource('north-summary', 'govdata://north/summary', async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: JSON.stringify(
          {
            stats: await getHubStats('all'),
            provinces: await listProvinces(),
          },
          null,
          2
        ),
      },
    ],
  }));

  server.resource('north-environment', 'govdata://north/environment', async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: JSON.stringify(await listEnvironmentReadings({ province: 'all', metricType: 'all' }), null, 2),
      },
    ],
  }));

  server.resource('nan-summary', 'govdata://nan/summary', async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: JSON.stringify(
          {
            stats: await getHubStats('nan'),
            sources: await listSources('nan'),
          },
          null,
          2
        ),
      },
    ],
  }));

  server.resource('nan-environment', 'govdata://nan/environment', async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: JSON.stringify(await listEnvironmentReadings({ province: 'nan', metricType: 'all' }), null, 2),
      },
    ],
  }));

  return server;
}
