import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../server/index.mjs';
import { verifySyncAuth } from '../server/lib/sync_auth.mjs';

let server;
let baseUrl;

before(async () => {
  const app = createApp({
    distDir: null,
    runtimeConfig: { serviceId: 'test-hub', defaultProvince: 'nan' },
    firebaseConfig: { apiKey: 'test-key' },
    getLlmProviderSummary: () => ({ gemini_keys: 2, groq_keys: 1 }),
    getHubStats: async (province) => ({ province, datasets_count: 100 }),
    listProvinces: async () => [{ slug: 'nan', name_th: 'น่าน' }],
    listSources: async () => [{ id: 'nan_gdcatalog' }],
    listDatasets: async () => ({ items: [{ id: 'd1' }], total: 1, limit: 20, offset: 0 }),
    getDatasetDetail: async (id) => (id === 'existing' ? { dataset: { id }, resources: [], sample_records: [] } : null),
    queryTabularRecords: async ({ datasetId }) => ({ dataset_id: datasetId, items: [], total: 0 }),
    hybridSearch: async ({ q, province }) => ({ query: q, province, datasets: [], news: [], tabular_records: [] }),
    listEnvironmentReadings: async () => [{ id: 'e1', metric_type: 'air_quality' }],
    fetchEnvironmentReadings: async () => ({ readings: [{ id: 'live-1', metric_type: 'air_quality' }], sourceResults: {} }),
    listNews: async () => [{ id: 'n1', title: 'ประกาศทดสอบ' }],
    listSyncRuns: async () => [],
    upsertRows: async () => 1,
    clearReadCaches: () => {},
    checkAskRateLimit: () => ({ allowed: true, retryAfterSec: 0 }),
    askGovDataAssistant: async ({ message, province }) => ({
      answer: `mock:${message}`,
      province_used: province,
      citations: [{ id: 'c1' }],
      follow_ups: [],
    }),
    verifySyncAuth: (req, opts) =>
      verifySyncAuth(req, {
        ...opts,
        env: { SYNC_API_SECRET: 'ci-secret', SYNC_ADMIN_UIDS: 'admin-uid' },
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          async json() {
            return { users: [{ localId: 'regular-user', email: 'u@example.com', emailVerified: true }] };
          },
        }),
      }),
    verifyAdminAuth: (req, opts) =>
      verifySyncAuth(req, {
        ...opts,
        env: { SYNC_API_SECRET: 'ci-secret', ADMIN_UIDS: 'admin-uid' },
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          async json() {
            return { users: [{ localId: 'regular-user', email: 'u@example.com', emailVerified: true }] };
          },
        }),
      }),
    searchEntities: async ({ q }) => ({ query: q, count: 1, items: [{ type: 'province', name: 'จังหวัดน่าน' }] }),
    getEntityProfile: async ({ query }) => (query === 'missing' ? null : { entity: { type: 'province', name: query }, summary: {}, dataset_ids: [] }),
    aggregateTabularData: async ({ datasetId }) => ({ dataset_id: datasetId, total_rows_scanned: 500, overall: { sum: 999 } }),
    compareProvinces: async () => ({ total_matched: 2, items: [{ province_slug: 'nan' }] }),
    listConnectorAlerts: async () => [],
    listAllSubmissions: async () => [{ id: 1, title: 'ทดสอบ', status: 'pending' }],
    reviewSubmission: async (id, body) => ({ submission: { id: Number(id), status: body.status }, registered_source: body.register_source ? { id: `nan_community_${id}` } : null }),
    buildSitemapDatasetsXml: async (origin) => `<urlset><url><loc>${origin}/dataset/test</loc></url></urlset>`,
  });

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise((resolve) => server?.close(resolve));
});

describe('REST API v1 contract', () => {
  it('serves /api/v1/health with security headers and without X-Powered-By', async () => {
    const res = await fetch(`${baseUrl}/api/v1/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-powered-by'), null);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.deepEqual(body.ai_providers, { gemini_keys: 2, groq_keys: 1 });
  });

  it('serves list/search/env/news endpoints with expected JSON envelopes', async () => {
    const stats = await (await fetch(`${baseUrl}/api/v1/stats?province=nan`)).json();
    assert.equal(stats.province, 'nan');

    const provinces = await (await fetch(`${baseUrl}/api/v1/provinces`)).json();
    assert.equal(provinces.count, 1);

    const sources = await (await fetch(`${baseUrl}/api/v1/sources?province=nan`)).json();
    assert.equal(sources.count, 1);

    const datasets = await (await fetch(`${baseUrl}/api/v1/datasets`)).json();
    assert.equal(datasets.total, 1);

    const search = await (await fetch(`${baseUrl}/api/v1/search?q=pm25&province=nan`)).json();
    assert.equal(search.query, 'pm25');

    const env = await (await fetch(`${baseUrl}/api/v1/environment?province=nan`)).json();
    assert.equal(env.count, 1);
    assert.equal(env.source, 'database');

    const news = await (await fetch(`${baseUrl}/api/v1/news?province=nan`)).json();
    assert.equal(news.count, 1);
  });

  it('returns 200 for existing dataset and 404 for missing dataset', async () => {
    assert.equal((await fetch(`${baseUrl}/api/v1/datasets/existing`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/v1/datasets/missing`)).status, 404);
  });

  it('validates /api/v1/ask payload length and returns grounded response', async () => {
    const emptyRes = await fetch(`${baseUrl}/api/v1/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '   ' }),
    });
    assert.equal(emptyRes.status, 400);

    const longRes = await fetch(`${baseUrl}/api/v1/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'ก'.repeat(801) }),
    });
    assert.equal(longRes.status, 400);

    const okRes = await fetch(`${baseUrl}/api/v1/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'ฝุ่นวันนี้', province: 'nan' }),
    });
    assert.equal(okRes.status, 200);
    const body = await okRes.json();
    assert.equal(body.answer, 'mock:ฝุ่นวันนี้');
    assert.equal(body.citations.length, 1);
  });

  it('enforces auth on POST /api/v1/sync/trigger', async () => {
    const noAuth = await fetch(`${baseUrl}/api/v1/sync/trigger`, { method: 'POST' });
    assert.equal(noAuth.status, 401);

    const nonAdmin = await fetch(`${baseUrl}/api/v1/sync/trigger`, {
      method: 'POST',
      headers: { Authorization: 'Bearer regular-token' },
    });
    assert.equal(nonAdmin.status, 403);

    const valid = await fetch(`${baseUrl}/api/v1/sync/trigger`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Sync-Secret': 'ci-secret' },
      body: JSON.stringify({ province: 'nan' }),
    });
    assert.equal(valid.status, 200);
    const body = await valid.json();
    assert.equal(body.ok, true);
    assert.equal(body.triggered_by, 'sync_secret');
  });

  it('serves discovery endpoints and rejects GET /mcp with 405', async () => {
    const oa = await fetch(`${baseUrl}/openapi.json`);
    assert.equal(oa.status, 200);
    assert.equal((await oa.json()).openapi, '3.1.0');

    const llms = await fetch(`${baseUrl}/llms.txt`);
    assert.equal(llms.status, 200);
    assert.match(llms.headers.get('content-type') || '', /text\/plain/);

    const robots = await fetch(`${baseUrl}/robots.txt`);
    assert.equal(robots.status, 200);

    const sitemap = await fetch(`${baseUrl}/sitemap.xml`);
    assert.equal(sitemap.status, 200);
    assert.match(sitemap.headers.get('content-type') || '', /xml/);

    const mcpGet = await fetch(`${baseUrl}/mcp`);
    assert.equal(mcpGet.status, 405);
    const mcpErr = await mcpGet.json();
    assert.equal(mcpErr.jsonrpc, '2.0');
  });

  it('serves v3.5.0 entity linking, aggregation, observability, and admin moderation endpoints', async () => {
    const entSearch = await (await fetch(`${baseUrl}/api/v1/entities/search?q=nan`)).json();
    assert.equal(entSearch.count, 1);

    assert.equal((await fetch(`${baseUrl}/api/v1/entities/profile?q=nan`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/v1/entities/profile?q=missing`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/v1/entities/profile`)).status, 400);

    const aggRes = await fetch(`${baseUrl}/api/v1/analytics/aggregate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataset_id: 'bangkok:egp:provinces_summary' }),
    });
    assert.equal(aggRes.status, 200);
    assert.equal((await aggRes.json()).overall.sum, 999);

    const cmpRes = await (await fetch(`${baseUrl}/api/v1/analytics/compare-provinces?provinces=nan,chiangmai`)).json();
    assert.equal(cmpRes.total_matched, 2);

    const healthRes = await (await fetch(`${baseUrl}/api/v1/observability/health`)).json();
    assert.ok(healthRes.overall_status);

    const meAnon = await (await fetch(`${baseUrl}/api/v1/admin/me`)).json();
    assert.equal(meAnon.is_admin, false);

    assert.equal((await fetch(`${baseUrl}/api/v1/admin/submissions`)).status, 401);
    const adminList = await fetch(`${baseUrl}/api/v1/admin/submissions`, {
      headers: { 'X-Sync-Secret': 'ci-secret' },
    });
    assert.equal(adminList.status, 200);
    assert.equal((await adminList.json()).count, 1);

    const reviewRes = await fetch(`${baseUrl}/api/v1/admin/submissions/1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Sync-Secret': 'ci-secret' },
      body: JSON.stringify({ status: 'approved', register_source: true }),
    });
    assert.equal(reviewRes.status, 200);
    const reviewBody = await reviewRes.json();
    assert.equal(reviewBody.registered_source.id, 'nan_community_1');
  });
});
