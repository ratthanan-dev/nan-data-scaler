import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import compression from 'compression';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  getHubStats as defaultGetHubStats,
  listProvinces as defaultListProvinces,
  listSources as defaultListSources,
  listDatasets as defaultListDatasets,
  getDatasetDetail as defaultGetDatasetDetail,
  queryTabularRecords as defaultQueryTabularRecords,
  listEnvironmentReadings as defaultListEnvironmentReadings,
  listNews as defaultListNews,
  listSyncRuns as defaultListSyncRuns,
  listConnectorAlerts as defaultListConnectorAlerts,
  hybridSearch as defaultHybridSearch,
  getAnalyticsMapData as defaultGetAnalyticsMapData,
  getAnalyticsChartsData as defaultGetAnalyticsChartsData,
  getAnalyticsCompareData as defaultGetAnalyticsCompareData,
  clearReadCaches as defaultClearReadCaches,
  liveEnvCache as defaultLiveEnvCache,
  runtimeConfig as defaultRuntimeConfig,
  firebaseConfig as defaultFirebaseConfig,
  upsertRows as defaultUpsertRows,
} from './lib/db.mjs';
import { createGovDataMcpServer as defaultCreateGovDataMcpServer } from './mcp.mjs';
import { buildOpenApiSpec, buildSwaggerHtml, buildLlmsTxt } from './openapi.mjs';
import { fetchEnvironmentReadings as defaultFetchEnvironmentReadings } from './connectors/environment.mjs';
import {
  askGovDataAssistant as defaultAskGovDataAssistant,
  askGovDataAssistantStream as defaultAskGovDataAssistantStream,
  checkAskRateLimit as defaultCheckAskRateLimit,
  getLlmProviderSummary as defaultGetLlmProviderSummary,
} from './lib/ai_assistant.mjs';
import { verifySyncAuth as defaultVerifySyncAuth, verifyAdminAuth as defaultVerifyAdminAuth } from './lib/sync_auth.mjs';
import {
  searchEntities as defaultSearchEntities,
  getEntityProfile as defaultGetEntityProfile,
} from './lib/entity_linker.mjs';
import {
  aggregateTabularData as defaultAggregateTabularData,
  compareProvinces as defaultCompareProvinces,
} from './lib/analytics.mjs';
import { evaluateConnectorHealth as defaultEvaluateConnectorHealth } from './lib/observability.mjs';
import {
  listAllSubmissions as defaultListAllSubmissions,
  reviewSubmission as defaultReviewSubmission,
} from './lib/admin_moderation.mjs';
import {
  buildRobotsTxt,
  buildOpenSearchXml,
  buildSitemapIndexXml,
  buildSitemapPagesXml,
  buildSitemapDatasetsXml as defaultBuildSitemapDatasetsXml,
  renderSeoPage as defaultRenderSeoPage,
} from './seo.mjs';

const DEFAULT_PORT = Number(process.env.PORT || 8080);

export function createApp(deps = {}) {
  const {
    getHubStats = defaultGetHubStats,
    listProvinces = defaultListProvinces,
    listSources = defaultListSources,
    listDatasets = defaultListDatasets,
    getDatasetDetail = defaultGetDatasetDetail,
    queryTabularRecords = defaultQueryTabularRecords,
    listEnvironmentReadings = defaultListEnvironmentReadings,
    listNews = defaultListNews,
    listSyncRuns = defaultListSyncRuns,
    listConnectorAlerts = defaultListConnectorAlerts,
    hybridSearch = defaultHybridSearch,
    getAnalyticsMapData = defaultGetAnalyticsMapData,
    getAnalyticsChartsData = defaultGetAnalyticsChartsData,
    getAnalyticsCompareData = defaultGetAnalyticsCompareData,
    searchEntities = defaultSearchEntities,
    getEntityProfile = defaultGetEntityProfile,
    aggregateTabularData = defaultAggregateTabularData,
    compareProvinces = defaultCompareProvinces,
    evaluateConnectorHealth = defaultEvaluateConnectorHealth,
    listAllSubmissions = defaultListAllSubmissions,
    reviewSubmission = defaultReviewSubmission,
    clearReadCaches = defaultClearReadCaches,
    liveEnvCache = defaultLiveEnvCache,
    runtimeConfig = defaultRuntimeConfig,
    firebaseConfig = defaultFirebaseConfig,
    upsertRows = defaultUpsertRows,
    createGovDataMcpServer = defaultCreateGovDataMcpServer,
    fetchEnvironmentReadings = defaultFetchEnvironmentReadings,
    askGovDataAssistant = defaultAskGovDataAssistant,
    askGovDataAssistantStream = defaultAskGovDataAssistantStream,
    checkAskRateLimit = defaultCheckAskRateLimit,
    getLlmProviderSummary = defaultGetLlmProviderSummary,
    verifySyncAuth = defaultVerifySyncAuth,
    verifyAdminAuth = defaultVerifyAdminAuth,
    buildSitemapDatasetsXml = defaultBuildSitemapDatasetsXml,
    renderSeoPage = defaultRenderSeoPage,
    distDir = path.resolve(process.cwd(), 'dist'),
    port = DEFAULT_PORT,
  } = deps;

  const app = express();
  app.disable('x-powered-by');
  app.use(cors());
  app.use(
    compression({
      threshold: 1024,
      filter: (req, res) => {
        if (req.headers['x-no-compression'] || req.path === '/mcp' || req.path === '/api/v1/ask/stream') return false;
        const ct = String(res.getHeader('Content-Type') || '');
        if (ct.includes('text/event-stream')) return false;
        return compression.filter(req, res);
      },
    })
  );
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(express.json({ limit: '4mb' }));

  function getOrigin(req) {
    const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
    const host = req.get('x-forwarded-host') || req.get('host') || `localhost:${port}`;
    return `${proto}://${host}`;
  }

  // ============================================================
  // AI Discovery, OpenAPI & Swagger Docs
  // ============================================================

  app.get('/openapi.json', (req, res) => {
    res.set('Cache-Control', 'public, max-age=300');
    res.json(buildOpenApiSpec(getOrigin(req)));
  });

  app.get('/docs', (req, res) => {
    res.type('html').send(buildSwaggerHtml(getOrigin(req)));
  });

  app.get('/llms.txt', (req, res) => {
    res.set('Cache-Control', 'public, max-age=300');
    res.type('text/plain; charset=utf-8').send(buildLlmsTxt(getOrigin(req)));
  });

  // ============================================================
  // Remote MCP Server (Streamable HTTP, stateless per request)
  // ============================================================

  app.post('/mcp', async (req, res) => {
    try {
      const server = createGovDataMcpServer();
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });
      res.on('close', () => {
        transport.close().catch(() => {});
        server.close().catch(() => {});
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error('MCP error:', err);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: err.message || 'Internal MCP server error' },
          id: null,
        });
      }
    }
  });

  app.get('/mcp', (_req, res) => {
    res.status(405).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed. Use POST /mcp for stateless Streamable HTTP MCP.' },
      id: null,
    });
  });

  app.delete('/mcp', (_req, res) => {
    res.status(405).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Session termination not needed in stateless mode.' },
      id: null,
    });
  });

  // ============================================================
  // REST API v1
  // ============================================================

  app.get('/api/v1/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: runtimeConfig.serviceId,
      default_province: runtimeConfig.defaultProvince,
      ai_providers: getLlmProviderSummary(),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/v1/stats', async (req, res) => {
    try {
      const province = String(req.query.province || 'all');
      const stats = await getHubStats(province);
      res.set('Cache-Control', 'public, max-age=60');
      res.json(stats);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/v1/provinces', async (_req, res) => {
    try {
      const items = await listProvinces();
      res.set('Cache-Control', 'public, max-age=300');
      res.json({ count: items.length, items });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/v1/sources', async (req, res) => {
    try {
      const province = String(req.query.province || 'all');
      const items = await listSources(province);
      res.set('Cache-Control', 'public, max-age=60');
      res.json({ province, count: items.length, items });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/v1/datasets', async (req, res) => {
    try {
      const data = await listDatasets({
        province: String(req.query.province || 'all'),
        q: String(req.query.q || ''),
        category: String(req.query.category || ''),
        organization: String(req.query.organization || ''),
        format: String(req.query.format || ''),
        limit: Number(req.query.limit || 20),
        offset: Number(req.query.offset || 0),
        hybrid: String(req.query.hybrid || '').toLowerCase() === 'true' || req.query.hybrid === '1',
      });
      res.set('Cache-Control', 'public, max-age=60');
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/v1/datasets/:id', async (req, res) => {
    try {
      const detail = await getDatasetDetail(req.params.id);
      if (!detail) return res.status(404).json({ error: 'Dataset not found' });
      res.set('Cache-Control', 'public, max-age=60');
      res.json(detail);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/v1/datasets/:id/records', async (req, res) => {
    try {
      const data = await queryTabularRecords({
        datasetId: req.params.id,
        province: 'all',
        q: String(req.query.q || ''),
        limit: Number(req.query.limit || 50),
        offset: Number(req.query.offset || 0),
      });
      res.set('Cache-Control', 'public, max-age=60');
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/v1/search', async (req, res) => {
    try {
      const data = await hybridSearch({
        q: String(req.query.q || ''),
        province: String(req.query.province || 'all'),
        category: String(req.query.category || ''),
        type: String(req.query.type || 'all'),
        limit: Number(req.query.limit || 10),
      });
      res.set('Cache-Control', 'public, max-age=60');
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/v1/environment', async (req, res) => {
    try {
      const province = String(req.query.province || 'all');
      const metricType = String(req.query.type || 'all');
      const wantLive = String(req.query.live || '').toLowerCase() === 'true';

      let items = [];
      let source = 'database';

      if (wantLive) {
        const live = await fetchEnvironmentReadings(province);
        if (live.readings.length > 0) {
          liveEnvCache.set(province, { readings: live.readings, updatedAt: new Date().toISOString() });
          items = metricType === 'all' ? live.readings : live.readings.filter((r) => r.metric_type === metricType);
          source = 'live_upstream';
        }
      }

      if (items.length === 0) {
        items = await listEnvironmentReadings({ province, metricType });
      }

      res.set('Cache-Control', wantLive ? 'no-store' : 'public, max-age=30');
      res.json({
        province,
        type: metricType,
        source,
        count: items.length,
        items,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/v1/news', async (req, res) => {
    try {
      const province = String(req.query.province || 'all');
      const items = await listNews({
        province,
        q: String(req.query.q || ''),
        limit: Number(req.query.limit || 20),
      });
      res.set('Cache-Control', 'public, max-age=60');
      res.json({ province, count: items.length, items });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/v1/sync/runs', async (req, res) => {
    try {
      const province = String(req.query.province || 'all');
      const items = await listSyncRuns({ province, limit: Number(req.query.limit || 15) });
      res.set('Cache-Control', 'public, max-age=60');
      res.json({ province, count: items.length, items });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ============================================================
  // Visual Analytics Endpoints (Map, Charts, 2–5 Province Compare)
  // ============================================================

  app.get('/api/v1/analytics/map', async (req, res) => {
    try {
      const province = String(req.query.province || 'all').trim().toLowerCase() || 'all';
      const data = await getAnalyticsMapData({ province });
      res.set('Cache-Control', 'public, max-age=180');
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/v1/analytics/charts', async (req, res) => {
    try {
      const province = String(req.query.province || 'chiangmai').trim().toLowerCase() || 'chiangmai';
      const data = await getAnalyticsChartsData({ province });
      res.set('Cache-Control', 'public, max-age=180');
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/v1/analytics/compare', async (req, res) => {
    const raw = String(req.query.provinces || '').trim();
    const slugs = [...new Set(raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))];
    if (slugs.length < 2 || slugs.length > 5) {
      return res.status(400).json({
        error: 'กรุณาระบุจังหวัดสำหรับเปรียบเทียบ 2 ถึง 5 จังหวัด (เช่น ?provinces=bangkok,chiangmai,phuket)',
      });
    }
    try {
      const data = await getAnalyticsCompareData(slugs);
      if (!data || !Array.isArray(data.provinces) || data.provinces.length < 2) {
        return res.status(400).json({ error: 'พบจังหวัดที่ถูกต้องน้อยกว่า 2 จังหวัด กรุณาตรวจสอบ slug จังหวัด' });
      }
      res.set('Cache-Control', 'public, max-age=120');
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ============================================================
  // Cross-Dataset Entity Linking Endpoints
  // ============================================================

  app.get('/api/v1/entities/search', async (req, res) => {
    try {
      const data = await searchEntities({
        q: String(req.query.q || ''),
        type: String(req.query.type || 'all'),
        province: String(req.query.province || 'all'),
        limit: Number(req.query.limit || 20),
      });
      res.set('Cache-Control', 'public, max-age=60');
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/v1/entities/profile', async (req, res) => {
    const q = String(req.query.q || req.query.name || '').trim();
    const taxId = String(req.query.tax_id || '').trim();
    if (!q && !taxId) {
      return res.status(400).json({ error: 'กรุณาระบุชื่อ Entity (q) หรือเลขนิติบุคคล 13 หลัก (tax_id)' });
    }
    try {
      const profile = await getEntityProfile({
        type: String(req.query.type || 'auto'),
        query: q,
        taxId,
        province: String(req.query.province || 'all'),
        liveDbd: String(req.query.live_dbd || 'true').toLowerCase() !== 'false',
      });
      if (!profile) return res.status(404).json({ error: 'Entity not found' });
      res.set('Cache-Control', 'public, max-age=60');
      res.json(profile);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/v1/entities/:type/:identifier', async (req, res) => {
    try {
      const rawId = decodeURIComponent(req.params.identifier || '').trim();
      const t = String(req.params.type || 'auto').trim().toLowerCase();
      const isTax = /^\d{13}$/.test(rawId);
      const profile = await getEntityProfile({
        type: t,
        query: isTax ? '' : rawId,
        taxId: isTax ? rawId : '',
        province: String(req.query.province || 'all'),
      });
      if (!profile) return res.status(404).json({ error: 'Entity not found' });
      res.set('Cache-Control', 'public, max-age=60');
      res.json(profile);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ============================================================
  // Server-Side Aggregation & Per-Capita Province Comparison
  // ============================================================

  app.post('/api/v1/analytics/aggregate', async (req, res) => {
    const datasetId = String(req.body?.dataset_id || req.body?.datasetId || '').trim();
    if (!datasetId) {
      return res.status(400).json({ error: 'กรุณาระบุ dataset_id' });
    }
    try {
      const data = await aggregateTabularData({
        datasetId,
        province: String(req.body?.province || 'all'),
        q: String(req.body?.query || req.body?.q || ''),
        groupBy: String(req.body?.group_by || req.body?.groupBy || ''),
        metricField: String(req.body?.metric_field || req.body?.metricField || ''),
        agg: String(req.body?.agg || 'sum'),
        filters: req.body?.filters || null,
        sortOrder: String(req.body?.sort_order || req.body?.sortOrder || 'desc'),
        limit: Number(req.body?.limit || 20),
      });
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/v1/analytics/aggregate', async (req, res) => {
    const datasetId = String(req.query.dataset_id || '').trim();
    if (!datasetId) {
      return res.status(400).json({ error: 'กรุณาระบุ dataset_id' });
    }
    try {
      const data = await aggregateTabularData({
        datasetId,
        province: String(req.query.province || 'all'),
        q: String(req.query.query || req.query.q || ''),
        groupBy: String(req.query.group_by || ''),
        metricField: String(req.query.metric_field || ''),
        agg: String(req.query.agg || 'sum'),
        sortOrder: String(req.query.sort_order || 'desc'),
        limit: Number(req.query.limit || 20),
      });
      res.set('Cache-Control', 'public, max-age=60');
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/v1/analytics/compare-provinces', async (req, res) => {
    try {
      const provsRaw = String(req.query.provinces || '').trim();
      const metricsRaw = String(req.query.metrics || '').trim();
      const data = await compareProvinces({
        provinces: provsRaw ? provsRaw.split(',').map((s) => s.trim()).filter(Boolean) : [],
        region: String(req.query.region || ''),
        metrics: metricsRaw ? metricsRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
        sortBy: String(req.query.sort_by || 'egp_contract_m'),
        sortOrder: String(req.query.sort_order || 'desc'),
        limit: Number(req.query.limit || 15),
      });
      res.set('Cache-Control', 'public, max-age=60');
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ============================================================
  // Observability & Admin Moderation Endpoints
  // ============================================================

  app.get('/api/v1/observability/health', async (req, res) => {
    try {
      const province = String(req.query.province || 'all');
      const [sources, syncRuns, alerts] = await Promise.all([
        listSources(province),
        listSyncRuns({ province, limit: 50 }),
        listConnectorAlerts({ status: 'open', limit: 30 }),
      ]);
      const health = evaluateConnectorHealth({
        sources,
        syncRuns,
        alerts,
        failureThreshold: Number(process.env.ALERT_FAILURE_THRESHOLD || 3),
        staleHours: Number(process.env.ALERT_STALE_HOURS || 48),
      });
      res.set('Cache-Control', 'no-store');
      res.json(health);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/v1/admin/me', async (req, res) => {
    const auth = await verifyAdminAuth(req, { apiKey: firebaseConfig.apiKey });
    if (!auth.authorized) {
      return res.json({ is_admin: false });
    }
    res.json({
      is_admin: true,
      by: auth.by,
      uid: auth.uid || null,
      email: auth.email || null,
    });
  });

  app.get('/api/v1/admin/submissions', async (req, res) => {
    const auth = await verifyAdminAuth(req, { apiKey: firebaseConfig.apiKey });
    if (!auth.authorized) {
      return res.status(auth.status || 401).json({ error: auth.error || 'Unauthorized' });
    }
    try {
      const status = String(req.query.status || 'all');
      const items = await listAllSubmissions({ status, limit: Number(req.query.limit || 50) });
      res.set('Cache-Control', 'no-store');
      res.json({ status, count: items.length, items });
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  });

  app.patch('/api/v1/admin/submissions/:id', async (req, res) => {
    const auth = await verifyAdminAuth(req, { apiKey: firebaseConfig.apiKey });
    if (!auth.authorized) {
      return res.status(auth.status || 401).json({ error: auth.error || 'Unauthorized' });
    }
    try {
      const result = await reviewSubmission(req.params.id, {
        status: req.body?.status,
        review_notes: req.body?.review_notes || '',
        register_source: req.body?.register_source === true,
        reviewer: auth.email || auth.uid || auth.by || 'admin',
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  });

  function validateAskRequest(req, res) {
    const clientIp = String(req.get('x-forwarded-for') || '').split(',')[0].trim() || req.ip || 'unknown';
    const rate = checkAskRateLimit(clientIp);
    if (!rate.allowed) {
      res.set('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({
        error: `คุณส่งคำถามถี่เกินไป กรุณารอ ${rate.retryAfterSec} วินาทีแล้วลองใหม่อีกครั้ง`,
      });
      return null;
    }

    const message = String(req.body?.message || '').trim();
    if (!message) {
      res.status(400).json({ error: 'กรุณาพิมพ์คำถามที่ต้องการสอบถาม' });
      return null;
    }
    if (message.length > 800) {
      res.status(400).json({ error: 'คำถามยาวเกิน 800 ตัวอักษร กรุณาย่อให้กระชับขึ้น' });
      return null;
    }

    return {
      message,
      province: String(req.body?.province || 'all'),
      history: Array.isArray(req.body?.history) ? req.body.history.slice(-6) : [],
    };
  }

  async function handleAskStream(req, res) {
    const payload = validateAskRequest(req, res);
    if (!payload) return;

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const ac = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) ac.abort();
    };
    res.on('close', onClose);

    const writeEvent = (eventName, data) => {
      if (res.writableEnded || ac.signal.aborted) return;
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      await askGovDataAssistantStream({
        ...payload,
        onEvent: writeEvent,
        signal: ac.signal,
      });
    } catch (err) {
      console.error('Ask AI stream error:', err);
      writeEvent('error', { error: 'ไม่สามารถประมวลผลคำถามได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง' });
    } finally {
      res.off('close', onClose);
      if (!res.writableEnded) res.end();
    }
  }

  app.post('/api/v1/ask/stream', handleAskStream);

  app.post('/api/v1/ask', async (req, res) => {
    const wantsStream =
      req.body?.stream === true ||
      String(req.get('accept') || '').toLowerCase().includes('text/event-stream');
    if (wantsStream) {
      return handleAskStream(req, res);
    }

    const payload = validateAskRequest(req, res);
    if (!payload) return;

    try {
      const result = await askGovDataAssistant(payload);
      res.json(result);
    } catch (err) {
      console.error('Ask AI error:', err);
      res.status(500).json({ error: 'ไม่สามารถประมวลผลคำถามได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง' });
    }
  });

  app.post('/api/v1/sync/trigger', async (req, res) => {
    const auth = await verifySyncAuth(req, { apiKey: firebaseConfig.apiKey });
    if (!auth.authorized) {
      return res.status(auth.status || 401).json({ error: auth.error || 'Unauthorized' });
    }
    const province = String(req.body?.province || 'all');
    try {
      const live = await fetchEnvironmentReadings(province);
      liveEnvCache.set(province, {
        readings: live.readings,
        updatedAt: new Date().toISOString(),
      });
      let persisted = false;
      let note = '';
      try {
        await upsertRows('env_readings', live.readings, { chunkSize: 30 });
        persisted = true;
      } catch (dbErr) {
        note = `Updated live cache; DB write skipped (${dbErr.message.slice(0, 140)})`;
      }
      clearReadCaches();
      res.json({
        ok: true,
        province,
        triggered_by: auth.by,
        env_readings_refreshed: live.readings.length,
        persisted_to_db: persisted,
        source_results: live.sourceResults,
        note,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ============================================================
  // Search Engine Discovery (robots.txt, OpenSearch, XML Sitemaps)
  // ============================================================

  app.get('/robots.txt', (req, res) => {
    res
      .type('text/plain; charset=utf-8')
      .set('Cache-Control', 'public, max-age=3600')
      .send(buildRobotsTxt(getOrigin(req)));
  });

  app.get('/opensearch.xml', (req, res) => {
    res
      .type('application/opensearchdescription+xml; charset=utf-8')
      .set('Cache-Control', 'public, max-age=86400')
      .send(buildOpenSearchXml(getOrigin(req)));
  });

  app.get('/sitemap.xml', (req, res) => {
    res
      .type('application/xml; charset=utf-8')
      .set('Cache-Control', 'public, max-age=3600')
      .send(buildSitemapIndexXml(getOrigin(req)));
  });

  app.get('/sitemap-pages.xml', (req, res) => {
    res
      .type('application/xml; charset=utf-8')
      .set('Cache-Control', 'public, max-age=3600')
      .send(buildSitemapPagesXml(getOrigin(req)));
  });

  app.get('/sitemap-datasets.xml', async (req, res) => {
    try {
      const xml = await buildSitemapDatasetsXml(getOrigin(req));
      res.type('application/xml; charset=utf-8').set('Cache-Control', 'public, max-age=3600').send(xml);
    } catch (err) {
      res.status(500).type('text/plain').send(`Sitemap generation error: ${err.message}`);
    }
  });

  // ============================================================
  // Static SPA Hosting & Server-Side SEO HTML Injection (./dist)
  // ============================================================

  if (distDir && fs.existsSync(distDir)) {
    const assetsDir = path.join(distDir, 'assets');
    if (fs.existsSync(assetsDir)) {
      app.use('/assets', express.static(assetsDir, { maxAge: '365d', immutable: true }));
    }
    app.use(express.static(distDir, { index: false, maxAge: '7d' }));

    let cachedIndexTemplate = null;
    let cachedIndexMtimeMs = 0;
    const getIndexTemplate = () => {
      const indexPath = path.join(distDir, 'index.html');
      if (!fs.existsSync(indexPath)) return null;
      const stat = fs.statSync(indexPath);
      if (cachedIndexTemplate && stat.mtimeMs === cachedIndexMtimeMs) {
        return cachedIndexTemplate;
      }
      cachedIndexMtimeMs = stat.mtimeMs;
      cachedIndexTemplate = fs.readFileSync(indexPath, 'utf-8');
      return cachedIndexTemplate;
    };

    const isCloudRun = Boolean(process.env.K_SERVICE);

    app.use(async (req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path.startsWith('/mcp')) {
        return next();
      }
      const templateHtml = getIndexTemplate();
      if (!templateHtml) return next();
      try {
        const { status, html } = await renderSeoPage({
          templateHtml,
          req,
          origin: getOrigin(req),
        });
        res
          .status(status)
          .type('text/html; charset=utf-8')
          .set('Cache-Control', status === 200 && isCloudRun ? 'public, max-age=300' : 'no-cache')
          .send(html);
      } catch (err) {
        console.error('SSR SEO render fallback:', err.message);
        res.type('text/html; charset=utf-8').set('Cache-Control', 'no-cache').send(templateHtml);
      }
    });
  }

  return app;
}

const isMainModule =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
  const app = createApp();
  app.listen(DEFAULT_PORT, HOST, () => {
    console.log(`Thai Open Government Data Hub listening at http://localhost:${DEFAULT_PORT}`);
  });
}
