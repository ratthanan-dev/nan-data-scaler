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

export function createGovDataMcpServer() {
  const server = new McpServer({
    name: 'nan-gov-data-hub',
    version: '2.0.0',
  });

  // 1. Unified hybrid search
  server.tool(
    'search_gov_data',
    'ค้นหาข้อมูลเปิดภาครัฐ ข่าวประกาศ และข้อมูลตาราง (แบบ Hybrid คำสำคัญ + Vector Embedding) พร้อมลิงก์แหล่งอ้างอิงและวันที่อัปเดต',
    {
      query: z.string().describe('คำค้นภาษาไทยหรืออังกฤษ เช่น ขยะ, ข้าว, ปัว, PM2.5, โรงพยาบาล'),
      province: z.string().optional().default('nan').describe('slug จังหวัด เช่น nan (ค่าเริ่มต้น)'),
      category: z.string().optional().describe('หมวดหมู่ เช่น agriculture, health, environment, demographics, tourism, economy, education, infrastructure'),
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
    'แสดงรายการชุดข้อมูลเปิดภาครัฐจังหวัดน่าน กรองตามหมวดหมู่ รูปแบบไฟล์ (CSV, XLSX, PDF, TABLE) หรือหน่วยงานได้',
    {
      province: z.string().optional().default('nan'),
      category: z.string().optional(),
      format: z.string().optional().describe('เช่น CSV, XLSX, PDF, JSON, TABLE'),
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
    'ดูรายละเอียดชุดข้อมูล ลิงก์ดาวน์โหลดไฟล์ทั้งหมด (CSV/XLSX/PDF) ชื่อคอลัมน์ และตัวอย่างข้อมูลแถวตาราง',
    {
      dataset_id: z.string().describe('รหัส id ของชุดข้อมูล เช่น nan:ref:dopa_districts_55'),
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
    'สืบค้นตัวเลขและแถวข้อมูลตารางจริงจากชุดข้อมูลที่แตกตารางแล้ว เช่น 15 อำเภอจังหวัดน่าน หรือไฟล์ CSV จากหน่วยงานรัฐ',
    {
      dataset_id: z.string().optional().describe('รหัสชุดข้อมูล (เว้นว่างเพื่อค้นทุกตารางในจังหวัด)'),
      province: z.string().optional().default('nan'),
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

  // 5. Real-time environmental telemetry
  server.tool(
    'get_realtime_environment',
    'ดึงค่าตรวจวัดสิ่งแวดล้อมล่าสุดของจังหวัดน่าน: ฝุ่น PM2.5/AQI (Air4Thai + Open-Meteo), ระดับน้ำท่า และฝนสะสม 24 ชม. (ThaiWater/สสน.), อุณหภูมิ/อากาศ (กรมอุตุฯ TMD)',
    {
      province: z.string().optional().default('nan'),
      metric_type: z
        .enum(['all', 'air_quality', 'air_quality_model', 'water_level', 'rainfall', 'weather'])
        .optional()
        .default('all'),
    },
    async ({ province, metric_type }) => {
      const cached = liveEnvCache.get(province);
      let rows = cached?.readings?.length ? cached.readings : await listEnvironmentReadings({ province, metricType: metric_type });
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
    'ดึงข่าวประกาศและภารกิจราชการจังหวัดน่านล่าสุด',
    {
      province: z.string().optional().default('nan'),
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
      province: z.string().optional().default('nan'),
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

  // Resources
  server.resource('provinces', 'govdata://provinces', async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: 'application/json',
        text: JSON.stringify(await listProvinces(), null, 2),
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
