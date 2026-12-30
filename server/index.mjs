import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import compression from 'compression';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  getHubStats,
  listProvinces,
  listSources,
  listDatasets,
  getDatasetDetail,
  queryTabularRecords,
  listEnvironmentReadings,
  listNews,
  listSyncRuns,
  hybridSearch,
  clearReadCaches,
  liveEnvCache,
  runtimeConfig,
  firebaseConfig,
  upsertRows,
} from './lib/db.mjs';
import { createGovDataMcpServer } from './mcp.mjs';
import { buildOpenApiSpec, buildSwaggerHtml, buildLlmsTxt } from './openapi.mjs';
import { fetchEnvironmentReadings } from './connectors/environment.mjs';
import { askGovDataAssistant, checkAskRateLimit, getLlmProviderSummary } from './lib/ai_assistant.mjs';
import {
  buildRobotsTxt,
  buildOpenSearchXml,
  buildSitemapIndexXml,
  buildSitemapPagesXml,
  buildSitemapDatasetsXml,
  renderSeoPage,
} from './seo.mjs';

const app = express();
app.disable('x-powered-by');
app.use(cors());
app.use(
  compression({
    threshold: 1024,
    filter: (req, res) => {
      if (req.headers['x-no-compression'] || req.path === '/mcp') return false;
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
  const host = req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

async function verifySyncAuth(req) {
  const configuredSecret = process.env.SYNC_API_SECRET;
  const headerSecret = req.get('x-sync-secret');
  if (configuredSecret && headerSecret && headerSecret === configuredSecret) {
    return { authorized: true, by: 'sync_secret' };
  }
  const authHeader = req.get('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const idToken = authHeader.slice(7).trim();
    try {
      const verifyUrl = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`;
      const r = await fetch(verifyUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(5000),
      });
      if (r.ok) {
        const data = await r.json();
        if (data?.users?.length > 0) {
          return { authorized: true, by: 'firebase_auth', uid: data.users[0].localId };
        }
      }
    } catch {
      return { authorized: false };
    }
  }
  return { authorized: false };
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

app.post('/api/v1/ask', async (req, res) => {
  const clientIp = String(req.get('x-forwarded-for') || '').split(',')[0].trim() || req.ip || 'unknown';
  const rate = checkAskRateLimit(clientIp);
  if (!rate.allowed) {
    res.set('Retry-After', String(rate.retryAfterSec));
    return res.status(429).json({
      error: `คุณส่งคำถามถี่เกินไป กรุณารอ ${rate.retryAfterSec} วินาทีแล้วลองใหม่อีกครั้ง`,
    });
  }

  const message = String(req.body?.message || '').trim();
  if (!message) {
    return res.status(400).json({ error: 'กรุณาพิมพ์คำถามที่ต้องการสอบถาม' });
  }
  if (message.length > 800) {
    return res.status(400).json({ error: 'คำถามยาวเกิน 800 ตัวอักษร กรุณาย่อให้กระชับขึ้น' });
  }

  const province = String(req.body?.province || 'all');
  const history = Array.isArray(req.body?.history) ? req.body.history.slice(-6) : [];

  try {
    const result = await askGovDataAssistant({ message, province, history });
    res.json(result);
  } catch (err) {
    console.error('Ask AI error:', err);
    res.status(500).json({ error: 'ไม่สามารถประมวลผลคำถามได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง' });
  }
});

app.post('/api/v1/sync/trigger', async (req, res) => {
  const auth = await verifySyncAuth(req);
  if (!auth.authorized) {
    return res.status(401).json({ error: 'Unauthorized: provide X-Sync-Secret or valid Firebase Bearer ID token.' });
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

const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  const assetsDir = path.join(distDir, 'assets');
  if (fs.existsSync(assetsDir)) {
    app.use('/assets', express.static(assetsDir, { maxAge: '365d', immutable: true }));
  }
  // Serve static files (icons, manifest, og-image) with 7-day cache; index:false forces `/` through SSR SEO injector
  app.use(express.static(distDir, { index: false, maxAge: '7d' }));

  let cachedIndexTemplate = null;
  const getIndexTemplate = () => {
    if (cachedIndexTemplate) return cachedIndexTemplate;
    const indexPath = path.join(distDir, 'index.html');
    if (!fs.existsSync(indexPath)) return null;
    cachedIndexTemplate = fs.readFileSync(indexPath, 'utf-8');
    return cachedIndexTemplate;
  };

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
        .set('Cache-Control', status === 200 ? 'public, max-age=300' : 'no-store')
        .send(html);
    } catch (err) {
      console.error('SSR SEO render fallback:', err.message);
      res.type('text/html; charset=utf-8').send(templateHtml);
    }
  });
}

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

app.listen(PORT, HOST, () => {
  console.log(`Thai Open Government Data Hub listening at http://localhost:${PORT}`);
});
