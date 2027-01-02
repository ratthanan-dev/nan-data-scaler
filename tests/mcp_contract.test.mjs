import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createGovDataMcpServer } from '../server/mcp.mjs';
import {
  MCP_TOOL_NAMES,
  MCP_RESOURCE_URIS,
  createHttpGovDataBackend,
} from '../server/lib/mcp_shared.mjs';

const longDesc = 'ข'.repeat(320);

function createMockBackend() {
  return {
    async hybridSearch({ q, province }) {
      return {
        query: q,
        province,
        datasets: [
          {
            id: 'bangkok:egp:provinces_summary',
            title: 'สรุป e-GP 77 จังหวัด',
            description: longDesc,
            province_slug: 'bangkok',
          },
        ],
        news: [],
        tabular_records: [
          {
            row_index: 0,
            record_data: { จังหวัด: 'น่าน', มูลค่า: 100 },
            row_text: 'น่าน 100 should be stripped',
          },
        ],
      };
    },
    async listDatasets({ province }) {
      return {
        province,
        total: 1,
        items: [{ id: 'nan:ds:1', title: 'ชุดข้อมูลน่าน', description: longDesc }],
      };
    },
    async getDatasetDetail(id) {
      if (id === 'missing') return null;
      return {
        dataset: { id, title: 'รายละเอียด', raw_metadata: { huge: true } },
        resources: [{ id: 'res-1', format: 'CSV', extracted_text: 'ก'.repeat(400) }],
        sample_records: Array.from({ length: 10 }, (_, i) => ({
          row_index: i,
          record_data: { idx: i },
          row_text: `row-${i}`,
        })),
      };
    },
    async queryTabularRecords({ datasetId, province, q, limit }) {
      return {
        dataset_id: datasetId,
        province,
        q,
        limit,
        items: [{ row_index: 0, record_data: { a: 1 }, row_text: 'drop-me' }],
      };
    },
    async aggregateTabularData({ datasetId, groupBy, metricField, agg }) {
      return {
        source: 'server_scan',
        dataset_id: datasetId,
        group_by: groupBy || null,
        metric_field: metricField || null,
        agg: agg || 'sum',
        total_rows_scanned: 250,
        matched_rows: 250,
        overall: { count: 250, sum: 12345 },
        total_groups: 2,
        groups: [{ key: 'ภาคเหนือ', value: 7000, count: 100 }],
      };
    },
    async compareProvinces({ provinces, sortBy }) {
      return {
        total_matched: provinces.length || 2,
        sort_by: sortBy || 'egp_contract_m',
        items: [{ province_slug: 'nan', egp_contract_m: 120, egp_per_capita_thb: 250 }],
      };
    },
    async getEntityProfile({ type, query }) {
      if (query === 'missing-entity') return null;
      return {
        entity: { type: type === 'auto' ? 'contractor' : type, name: query },
        summary: { egp_total_million_thb: 45 },
        dataset_ids: ['bangkok:egp:top_contractors'],
        disclaimers: [],
      };
    },
    async getEnvironment() {
      return {
        source: 'mock_cache',
        items: [
          { province_slug: 'nan', metric_type: 'air_quality', station_name: 'S1', primary_value: 45, primary_unit: 'µg/m³', status_label: 'ปานกลาง', observed_at: '2027-01-01T00:00:00Z', metrics: { pm25: 45, extra_unused: 'nope' } },
          { province_slug: 'chiangmai', metric_type: 'hotspot', station_name: 'H1', primary_value: 12, primary_unit: 'จุด', status_label: 'ปานกลาง', observed_at: '2027-01-01T00:00:00Z' },
          { province_slug: 'tak', metric_type: 'dam_storage', station_name: 'D1', primary_value: 80, primary_unit: '%', status_label: 'ปกติ', observed_at: '2027-01-01T00:00:00Z' },
          { province_slug: 'chiangrai', metric_type: 'earthquake', station_name: 'E1', primary_value: 3.1, primary_unit: 'M', status_label: 'เบา', observed_at: '2027-01-01T00:00:00Z' },
        ],
      };
    },
    async listNews({ province }) {
      return [{ id: 'n1', province_slug: province, title: 'ข่าวทดสอบ' }];
    },
    async listProvinces() {
      return [
        { slug: 'nan', code: '55', name_th: 'น่าน', name_en: 'Nan', region: 'เหนือ', district_count: 15, is_active: true },
        { slug: 'bangkok', code: '10', name_th: 'กรุงเทพมหานคร', name_en: 'Bangkok', region: 'กลาง', district_count: 50, is_active: true },
      ];
    },
    async listSources(province) {
      return [
        {
          id: `${province === 'all' ? 'nan' : province}_gdcatalog`,
          name: 'GD Catalog',
          agency: 'สสช.',
          source_type: 'ckan_api',
          base_url: 'https://example.go.th',
          last_status: 'ok',
          record_count: 100,
          last_synced_at: '2027-01-01T00:00:00Z',
        },
      ];
    },
    async getHubStats(province) {
      return { province, datasets_count: 30000 };
    },
    async ask({ question, province }) {
      return {
        answer: `คำตอบสำหรับ ${question}`,
        province_used: province,
        province_label: 'ไทย (77 จังหวัด)',
        mode: 'grounded_rag',
        citations: [{ id: 'c1', title: 'ชุดข้อมูลอ้างอิง' }],
        follow_ups: ['ถามต่อได้'],
        generated_at: '2027-01-01T00:00:00Z',
      };
    },
  };
}

describe('MCP shared module parity', () => {
  it('keeps server/lib/mcp_shared.mjs and packages/thai-gov-mcp/lib/mcp_shared.mjs byte-identical', () => {
    const serverSrc = fs.readFileSync('server/lib/mcp_shared.mjs', 'utf8');
    const pkgSrc = fs.readFileSync('packages/thai-gov-mcp/lib/mcp_shared.mjs', 'utf8');
    assert.equal(pkgSrc, serverSrc);
  });
});

describe('MCP protocol contract via InMemoryTransport', () => {
  let client;
  let mcpServer;

  after(async () => {
    await client?.close().catch(() => {});
    await mcpServer?.close().catch(() => {});
  });

  it('registers all 11 tools and 7 resources and satisfies compact JSON contracts', async () => {
    mcpServer = createGovDataMcpServer(createMockBackend());
    client = new Client({ name: 'contract-test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([mcpServer.connect(serverTransport), client.connect(clientTransport)]);

    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map((t) => t.name).sort(),
      [...MCP_TOOL_NAMES].sort()
    );

    const { resources } = await client.listResources();
    assert.deepEqual(
      resources.map((r) => r.uri).sort(),
      [...MCP_RESOURCE_URIS].sort()
    );

    // 1. search_gov_data: truncates description and omits row_text
    const searchRes = await client.callTool({
      name: 'search_gov_data',
      arguments: { query: 'e-GP', province: 'all' },
    });
    const searchJson = JSON.parse(searchRes.content[0].text);
    assert.ok(searchJson.datasets[0].description.length <= 241);
    assert.equal('row_text' in searchJson.tabular_records[0], false);

    // 2. get_dataset_detail: strips raw_metadata, honors sample_limit, returns isError on missing
    const detailRes = await client.callTool({
      name: 'get_dataset_detail',
      arguments: { dataset_id: 'bangkok:egp:provinces_summary', sample_limit: 3 },
    });
    const detailJson = JSON.parse(detailRes.content[0].text);
    assert.equal('raw_metadata' in detailJson.dataset, false);
    assert.equal(detailJson.sample_records.length, 3);
    assert.ok(detailJson.resources[0].extracted_text.length <= 301);

    const missingRes = await client.callTool({
      name: 'get_dataset_detail',
      arguments: { dataset_id: 'missing' },
    });
    assert.equal(missingRes.isError, true);

    // 3. get_realtime_environment: summary_by_type + priority round-robin slice
    const envRes = await client.callTool({
      name: 'get_realtime_environment',
      arguments: { province: 'all', metric_type: 'all', limit: 2 },
    });
    const envJson = JSON.parse(envRes.content[0].text);
    assert.equal(envJson.total_available, 4);
    assert.equal(envJson.returned, 2);
    assert.equal(envJson.source, 'mock_cache');
    assert.deepEqual(
      envJson.items.map((x) => x.type),
      ['air_quality', 'hotspot']
    );
    assert.equal(envJson.summary_by_type.dam_storage.max_value, 80);

    // 4. list_provinces_and_sources: summary mode vs single-province mode
    const allProvRes = await client.callTool({
      name: 'list_provinces_and_sources',
      arguments: { province: 'all' },
    });
    const allProvJson = JSON.parse(allProvRes.content[0].text);
    assert.ok(allProvJson.provinces_by_region['เหนือ']);
    assert.equal(allProvJson.sources_summary.total, 1);

    const nanProvRes = await client.callTool({
      name: 'list_provinces_and_sources',
      arguments: { province: 'nan' },
    });
    const nanProvJson = JSON.parse(nanProvRes.content[0].text);
    assert.equal(nanProvJson.province.slug, 'nan');
    assert.equal(nanProvJson.sources.length, 1);

    // 5. aggregate_tabular_data, compare_provinces, get_entity_profile
    const aggRes = await client.callTool({
      name: 'aggregate_tabular_data',
      arguments: { dataset_id: 'bangkok:egp:provinces_summary', group_by: 'ภาค', metric_field: 'มูลค่าสัญญารวม (ล้านบาท)', agg: 'sum' },
    });
    const aggJson = JSON.parse(aggRes.content[0].text);
    assert.equal(aggJson.total_rows_scanned, 250);
    assert.equal(aggJson.overall.sum, 12345);

    const cmpRes = await client.callTool({
      name: 'compare_provinces',
      arguments: { provinces: ['nan', 'chiangmai'], sort_by: 'egp_per_capita_thb' },
    });
    const cmpJson = JSON.parse(cmpRes.content[0].text);
    assert.equal(cmpJson.items[0].egp_per_capita_thb, 250);

    const entRes = await client.callTool({
      name: 'get_entity_profile',
      arguments: { query: 'บริษัท ทดสอบ จำกัด' },
    });
    const entJson = JSON.parse(entRes.content[0].text);
    assert.equal(entJson.entity.name, 'บริษัท ทดสอบ จำกัด');

    const missingEntRes = await client.callTool({
      name: 'get_entity_profile',
      arguments: { query: 'missing-entity' },
    });
    assert.equal(missingEntRes.isError, true);

    // 6. ask_gov_data
    const askRes = await client.callTool({
      name: 'ask_gov_data',
      arguments: { question: 'สรุป e-GP', province: 'all' },
    });
    const askJson = JSON.parse(askRes.content[0].text);
    assert.equal(askJson.mode, 'grounded_rag');
    assert.equal(askJson.citations.length, 1);

    // 6. Resources
    const provResource = await client.readResource({ uri: 'govdata://provinces' });
    const provList = JSON.parse(provResource.contents[0].text);
    assert.equal(provList.length, 2);

    const summaryResource = await client.readResource({ uri: 'govdata://thailand/summary' });
    const summaryJson = JSON.parse(summaryResource.contents[0].text);
    assert.equal(summaryJson.province_count, 2);
  });
});

describe('createHttpGovDataBackend', () => {
  it('encodes queries, maps 404 to null on detail, falls back to search for tabular, and posts ask payload', async () => {
    const calls = [];
    const backend = createHttpGovDataBackend('https://example.test/', {
      fetchImpl: async (url, init = {}) => {
        calls.push({ url, method: init.method || 'GET', body: init.body });
        if (url.includes('/datasets/missing')) {
          return { ok: false, status: 404, async text() { return 'not found'; } };
        }
        if (url.includes('/api/v1/search')) {
          return { ok: true, status: 200, async json() { return { tabular_records: [{ row_index: 0 }] }; } };
        }
        return { ok: true, status: 200, async json() { return { ok: true }; } };
      },
    });

    assert.equal(await backend.getDatasetDetail('missing'), null);
    const tab = await backend.queryTabularRecords({ province: 'nan', q: 'ข้าวโพด', limit: 5 });
    assert.equal(tab.total, 1);
    assert.ok(calls.some((c) => c.url.includes('/api/v1/search?q=') && c.url.includes('type=tabular')));

    await backend.ask({ question: 'ทดสอบถาม', province: 'bangkok' });
    const askCall = calls.find((c) => c.method === 'POST');
    assert.ok(askCall);
    assert.equal(askCall.url, 'https://example.test/api/v1/ask');
    assert.deepEqual(JSON.parse(askCall.body), { message: 'ทดสอบถาม', province: 'bangkok' });
  });
});
