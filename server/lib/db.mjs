import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { initializeApp, getApps } from 'firebase/app';
import { getSql } from 'firebase/sql';
import { GoogleAuth } from 'google-auth-library';
import { localHashEmbed, generateQueryEmbedding, formatEmbeddingParam } from './embeddings.mjs';
import { expandThaiQueryTerms, fuseReciprocalRank } from './hybrid_rrf.mjs';
import { PROVINCES, getProvince } from '../connectors/provinces.mjs';

function readJson(relPath) {
  const full = path.resolve(process.cwd(), relPath);
  return JSON.parse(fs.readFileSync(full, 'utf-8'));
}

export const firebaseConfig = readJson('firebase-applet-config.json');
export const runtimeConfig = readJson('config/runtime.json');

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
export const sql = getSql(app, {
  location: runtimeConfig.location,
  serviceId: runtimeConfig.serviceId,
});

const googleAuth = new GoogleAuth({
  scopes: ['https://www.googleapis.com/auth/cloud-platform'],
});

const POSTGREST_BASE = `https://firebasedataconnect.googleapis.com/v1/projects/${runtimeConfig.projectId}/locations/${runtimeConfig.location}/services/${runtimeConfig.serviceId}/postgrest`;

// Lightweight in-memory cache for live environmental polling fallback
export const liveEnvCache = new Map();

export function hasGcloud() {
  const check = spawnSync('which', ['gcloud'], { encoding: 'utf-8' });
  return check.status === 0;
}

/**
 * Execute an admin PostgREST request (runs as service_role, bypassing RLS).
 * Uses `gcloud alpha firebase sql rest` locally / in CLI, and ADC/metadata OAuth on Cloud Run.
 */
export async function adminPostgrest(
  relPath,
  { method = 'GET', body = null, prefer = '', extraHeaders = {} } = {}
) {
  const cleanPath = relPath.replace(/^\/+/, '');
  if (!process.env.K_SERVICE && hasGcloud()) {
    const args = [
      'alpha',
      'firebase',
      'sql',
      'rest',
      cleanPath,
      `--service=${runtimeConfig.serviceId}`,
      `--location=${runtimeConfig.location}`,
      `--project=${runtimeConfig.projectId}`,
      `--billing-project=${runtimeConfig.projectId}`,
      `--request=${method.toUpperCase()}`,
      '--quiet',
    ];
    if (prefer) args.push(`--header=Prefer: ${prefer}`);
    for (const [k, v] of Object.entries(extraHeaders)) {
      args.push(`--header=${k}: ${v}`);
    }
    const opts = { encoding: 'utf-8', maxBuffer: 20 * 1024 * 1024 };
    if (body !== null && body !== undefined) {
      args.push('--json=@-');
      opts.input = typeof body === 'string' ? body : JSON.stringify(body);
    }
    const res = spawnSync('gcloud', args, opts);
    if (res.status !== 0) {
      throw new Error(`adminPostgrest failed (${cleanPath}): ${res.stderr || res.stdout}`);
    }
    const out = (res.stdout || '').trim();
    if (!out) return null;
    try {
      return JSON.parse(out);
    } catch {
      return out;
    }
  }

  // Cloud Run / ADC direct HTTPS path
  const client = await googleAuth.getClient();
  const tokenObj = await client.getAccessToken();
  const token = typeof tokenObj === 'string' ? tokenObj : tokenObj?.token;
  const headers = {
    Authorization: `Bearer ${token}`,
    'X-Goog-User-Project': runtimeConfig.projectId,
    Accept: 'application/json',
    ...extraHeaders,
  };
  if (prefer) headers.Prefer = prefer;
  if (body !== null && body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${POSTGREST_BASE}/${cleanPath}`, {
    method: method.toUpperCase(),
    headers,
    body: body !== null && body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`PostgREST HTTP ${res.status} (${cleanPath}): ${text.slice(0, 400)}`);
    err.status = res.status;
    throw err;
  }
  return text ? JSON.parse(text) : null;
}

export async function upsertRows(table, rows, { chunkSize = 40, onConflict = '' } = {}) {
  if (!rows || rows.length === 0) return 0;
  const pathStr = onConflict ? `${table}?on_conflict=${encodeURIComponent(onConflict)}` : table;
  let total = 0;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    await adminPostgrest(pathStr, {
      method: 'POST',
      body: chunk,
      prefer: 'resolution=merge-duplicates,return=minimal',
    });
    total += chunk.length;
  }
  return total;
}

export async function insertRows(table, rows, { chunkSize = 40, returnRepresentation = false } = {}) {
  if (!rows || rows.length === 0) return [];
  const out = [];
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const res = await adminPostgrest(table, {
      method: 'POST',
      body: chunk,
      prefer: returnRepresentation ? 'return=representation' : 'return=minimal',
    });
    if (Array.isArray(res)) out.push(...res);
  }
  return out;
}

export async function deleteWhere(table, filterQuery) {
  await adminPostgrest(`${table}?${filterQuery}`, {
    method: 'DELETE',
    prefer: 'return=minimal',
  });
}

// ============================================================
// Bounded TTL Cache & In-Flight Request Coalescing
// ============================================================

function createTtlCache({ ttlMs = 60_000, maxEntries = 200 } = {}) {
  const store = new Map();
  const inFlight = new Map();
  return {
    async getOrLoad(key, loader) {
      const now = Date.now();
      const hit = store.get(key);
      if (hit && hit.expiresAt > now) return hit.value;
      if (inFlight.has(key)) return inFlight.get(key);
      const promise = Promise.resolve()
        .then(loader)
        .then((value) => {
          if (store.size >= maxEntries) {
            const oldestKey = store.keys().next().value;
            if (oldestKey !== undefined) store.delete(oldestKey);
          }
          store.set(key, { expiresAt: Date.now() + ttlMs, value });
          inFlight.delete(key);
          return value;
        })
        .catch((err) => {
          inFlight.delete(key);
          throw err;
        });
      inFlight.set(key, promise);
      return promise;
    },
    clear() {
      store.clear();
    },
  };
}

const hubStatsCache = createTtlCache({ ttlMs: 60_000, maxEntries: 100 });
const provincesCache = createTtlCache({ ttlMs: 300_000, maxEntries: 5 });
const sourcesCache = createTtlCache({ ttlMs: 60_000, maxEntries: 100 });
const datasetsListCache = createTtlCache({ ttlMs: 60_000, maxEntries: 200 });
const datasetDetailCache = createTtlCache({ ttlMs: 120_000, maxEntries: 200 });
const tabularCache = createTtlCache({ ttlMs: 60_000, maxEntries: 250 });
const envReadingsCache = createTtlCache({ ttlMs: 60_000, maxEntries: 150 });
const newsCache = createTtlCache({ ttlMs: 60_000, maxEntries: 150 });
const hybridSearchCache = createTtlCache({ ttlMs: 90_000, maxEntries: 300 });
const analyticsMapCache = createTtlCache({ ttlMs: 180_000, maxEntries: 80 });
const analyticsChartsCache = createTtlCache({ ttlMs: 180_000, maxEntries: 80 });
const analyticsCompareCache = createTtlCache({ ttlMs: 120_000, maxEntries: 120 });
const nationalSummariesCache = createTtlCache({ ttlMs: 180_000, maxEntries: 5 });
const analyticsRowsCache = createTtlCache({ ttlMs: 120_000, maxEntries: 60 });

export function clearReadCaches() {
  hubStatsCache.clear();
  provincesCache.clear();
  sourcesCache.clear();
  datasetsListCache.clear();
  datasetDetailCache.clear();
  tabularCache.clear();
  envReadingsCache.clear();
  newsCache.clear();
  hybridSearchCache.clear();
  analyticsMapCache.clear();
  analyticsChartsCache.clear();
  analyticsCompareCache.clear();
  nationalSummariesCache.clear();
  analyticsRowsCache.clear();
}

function tokenizeSearchQuery(rawQuery) {
  const parts = String(rawQuery || '')
    .trim()
    .split(/\s+/)
    .map((tok) => tok.replace(/[(),"'%_\\]/g, '').trim())
    .filter(Boolean);
  const seen = new Set();
  const tokens = [];
  for (const tok of parts) {
    if (tok.length < 2) continue;
    const key = tok.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tokens.push(tok);
    if (tokens.length >= 4) break;
  }
  if (tokens.length === 0 && parts.length > 0) {
    return [parts[0]];
  }
  return tokens;
}

function cosineSim(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot > 0 ? dot : 0;
}

// ============================================================
// Public Read Queries (via firebase/sql SDK running as `anon`)
// ============================================================

const DATASET_LIST_COLS =
  'id,external_id,province_slug,source_id,title,description,organization,category,tags,formats,license,update_frequency,source_url,source_modified_at,fetched_at,updated_at';
const TABULAR_COLS = 'id,dataset_id,resource_id,province_slug,row_index,record_data,row_text,created_at';

export async function getHubStats(province = 'all') {
  const p = province && province !== 'all' ? province : 'all';
  return hubStatsCache.getOrLoad(p, async () => {
    const res = await sql.rpc('get_hub_stats', { p_province: p === 'all' ? null : p });
    if (!res.success) throw new Error(res.error?.message || 'get_hub_stats failed');
    return res.data;
  });
}

export async function listProvinces() {
  return provincesCache.getOrLoad('all', async () => {
    const res = await sql
      .from('provinces')
      .select('*')
      .order('is_active', { ascending: false })
      .order('code', { ascending: true });
    if (!res.success) throw new Error(res.error?.message || 'listProvinces failed');
    return res.data || [];
  });
}

export async function listSources(province = 'all') {
  const key = province && province !== 'all' ? province : 'all';
  return sourcesCache.getOrLoad(key, async () => {
    let rawItems = [];
    if (key === 'all') {
      const [p1, p2] = await Promise.all([
        sql.from('data_sources').select('*').order('id', { ascending: true }).range(0, 999),
        sql.from('data_sources').select('*').order('id', { ascending: true }).range(1000, 1999),
      ]);
      if (!p1.success) throw new Error(p1.error?.message || 'listSources page 1 failed');
      if (!p2.success) throw new Error(p2.error?.message || 'listSources page 2 failed');
      rawItems = [...(p1.data || []), ...(p2.data || [])];
    } else {
      const res = await sql.from('data_sources').select('*').eq('province_slug', key).limit(100);
      if (!res.success) throw new Error(res.error?.message || 'listSources failed');
      rawItems = res.data || [];
    }
    return [...rawItems].sort((a, b) => {
      const tCmp = String(a.source_type || '').localeCompare(String(b.source_type || ''), 'en');
      if (tCmp !== 0) return tCmp;
      return String(a.name || '').localeCompare(String(b.name || ''), 'th');
    });
  });
}

export async function listDatasets({
  province = 'all',
  q = '',
  category = '',
  organization = '',
  format = '',
  limit = 20,
  offset = 0,
  hybrid = false,
} = {}) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 100));
  const safeOffset = Math.max(0, Number(offset) || 0);
  const p = province && province !== 'all' ? province : 'all';
  const cleanQ = String(q || '').trim();
  const cleanCat = category && category !== 'all' ? category : '';
  const cleanOrg = String(organization || '').trim();
  const cleanFmt = format && format !== 'all' ? format.trim().toUpperCase() : '';
  const useHybrid = Boolean(hybrid && cleanQ && !cleanOrg);
  const cacheKey = JSON.stringify([p, cleanQ, cleanCat, cleanOrg, cleanFmt, safeLimit, safeOffset, useHybrid]);

  return datasetsListCache.getOrLoad(cacheKey, async () => {
    if (useHybrid) {
      const tokens = tokenizeSearchQuery(cleanQ);
      const targetLim = Math.min(Math.max(safeOffset + safeLimit, safeLimit), 100);
      const { items: rawItems, meta } = await searchDatasetsHybridRrf({
        cleanQ,
        tokens,
        province: p,
        category: cleanCat,
        safeLimit: cleanFmt ? Math.min(targetLim * 2, 100) : targetLim,
      });
      const filtered = cleanFmt
        ? rawItems.filter((d) => Array.isArray(d.formats) && d.formats.some((f) => String(f).toUpperCase() === cleanFmt))
        : rawItems;
      return {
        items: filtered.slice(safeOffset, safeOffset + safeLimit),
        total: filtered.length,
        limit: safeLimit,
        offset: safeOffset,
        search_meta: meta,
      };
    }

    let builder = sql
      .from('datasets')
      .select(DATASET_LIST_COLS, { count: 'exact' })
      .order('source_modified_at', { ascending: false, nullsFirst: false })
      .order('updated_at', { ascending: false });

    if (p !== 'all') builder = builder.eq('province_slug', p);
    if (cleanCat) builder = builder.eq('category', cleanCat);
    if (cleanOrg) builder = builder.ilike('organization', `%${cleanOrg}%`);
    if (cleanFmt) builder = builder.contains('formats', [cleanFmt]);
    if (cleanQ) {
      const tokens = tokenizeSearchQuery(cleanQ).slice(0, 3);
      for (const tok of tokens) {
        builder = builder.ilike('search_text', `%${tok}%`);
      }
    }

    builder = builder.range(safeOffset, safeOffset + safeLimit - 1);
    const res = await builder;
    if (!res.success) throw new Error(res.error?.message || 'listDatasets failed');
    return {
      items: res.data || [],
      total: res.count ?? (res.data || []).length,
      limit: safeLimit,
      offset: safeOffset,
    };
  });
}

export async function getDatasetDetail(id) {
  const key = String(id || '').trim();
  if (!key) return null;
  return datasetDetailCache.getOrLoad(key, async () => {
    const dsRes = await sql
      .from('datasets')
      .select(`${DATASET_LIST_COLS},raw_metadata`)
      .eq('id', key)
      .maybeSingle();
    if (!dsRes.success) throw new Error(dsRes.error?.message || 'getDatasetDetail failed');
    if (!dsRes.data) return null;

    const [resFiles, sampleRows] = await Promise.all([
      sql.from('dataset_resources').select('*').eq('dataset_id', key).order('format', { ascending: true }),
      sql
        .from('tabular_records')
        .select('id,row_index,record_data,row_text')
        .eq('dataset_id', key)
        .order('row_index', { ascending: true })
        .limit(25),
    ]);

    return {
      dataset: dsRes.data,
      resources: resFiles.success ? resFiles.data || [] : [],
      sample_records: sampleRows.success ? sampleRows.data || [] : [],
    };
  });
}

export async function queryTabularRecords({ datasetId = '', province = 'all', q = '', limit = 50, offset = 0 } = {}) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 50, 200));
  const safeOffset = Math.max(0, Number(offset) || 0);
  const dsId = String(datasetId || '').trim();
  const p = province && province !== 'all' ? province : 'all';
  const cleanQ = String(q || '').trim();
  const cacheKey = JSON.stringify([dsId, p, cleanQ, safeLimit, safeOffset]);

  return tabularCache.getOrLoad(cacheKey, async () => {
    const buildQuery = (tokens) => {
      let builder = sql
        .from('tabular_records')
        .select(TABULAR_COLS, { count: 'exact' })
        .order('row_index', { ascending: true });
      if (dsId) builder = builder.eq('dataset_id', dsId);
      if (p !== 'all') builder = builder.eq('province_slug', p);
      for (const tok of tokens) {
        builder = builder.ilike('row_text', `%${tok}%`);
      }
      return builder.range(safeOffset, safeOffset + safeLimit - 1);
    };

    const tokens = cleanQ ? tokenizeSearchQuery(cleanQ).slice(0, 3) : [];
    let res = await buildQuery(tokens);
    if (!res.success) throw new Error(res.error?.message || 'queryTabularRecords failed');

    if ((res.data || []).length === 0 && tokens.length > 1) {
      const sorted = [...tokens].sort((a, b) => b.length - a.length);
      const fallbackRes = await buildQuery([sorted[0]]);
      if (fallbackRes.success && (fallbackRes.data || []).length > 0) {
        res = fallbackRes;
      }
    }

    return {
      items: res.data || [],
      total: res.count ?? (res.data || []).length,
      limit: safeLimit,
      offset: safeOffset,
    };
  });
}

export async function listEnvironmentReadings({ province = 'all', metricType = 'all' } = {}) {
  const p = province && province !== 'all' ? province : 'all';
  const mt = metricType && metricType !== 'all' ? metricType : 'all';
  const cacheKey = JSON.stringify([p, mt]);

  return envReadingsCache.getOrLoad(cacheKey, async () => {
    if (p === 'all' && mt === 'all') {
      const quotas = [
        ['air_quality', 220],
        ['air_quality_model', 80],
        ['dam_storage', 50],
        ['hotspot', 80],
        ['weather', 180],
        ['water_level', 120],
        ['rainfall', 60],
        ['earthquake', 40],
      ];
      const results = await Promise.all(
        quotas.map(([metric, lim]) => {
          let q = sql.from('env_readings').select('*').eq('metric_type', metric);
          if (metric === 'earthquake') {
            q = q.order('observed_at', { ascending: false, nullsFirst: false });
          } else {
            q = q
              .order('primary_value', { ascending: false, nullsFirst: false })
              .order('observed_at', { ascending: false, nullsFirst: false });
          }
          return q.limit(lim);
        })
      );
      const merged = [];
      for (const r of results) {
        if (r.success && Array.isArray(r.data)) merged.push(...r.data);
      }
      return merged;
    }

    let builder = sql
      .from('env_readings')
      .select('*')
      .order('metric_type', { ascending: true })
      .order('observed_at', { ascending: false, nullsFirst: false });

    if (p !== 'all') builder = builder.eq('province_slug', p);
    if (mt !== 'all') builder = builder.eq('metric_type', mt);

    const res = await builder.limit(250);
    if (!res.success) throw new Error(res.error?.message || 'listEnvironmentReadings failed');
    return res.data || [];
  });
}

export async function listNews({ province = 'all', q = '', limit = 20 } = {}) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 50));
  const p = province && province !== 'all' ? province : 'all';
  const cleanQ = String(q || '').trim();
  const cacheKey = JSON.stringify([p, cleanQ, safeLimit]);

  return newsCache.getOrLoad(cacheKey, async () => {
    let builder = sql
      .from('gov_news')
      .select('id,province_slug,source_id,title,summary,url,agency,published_at,tags,fetched_at')
      .order('published_at', { ascending: false, nullsFirst: false });

    if (p !== 'all') builder = builder.eq('province_slug', p);
    if (cleanQ) {
      const tokens = tokenizeSearchQuery(cleanQ).slice(0, 3);
      for (const tok of tokens) {
        builder = builder.ilike('title', `%${tok}%`);
      }
    }

    const res = await builder.limit(safeLimit);
    if (!res.success) throw new Error(res.error?.message || 'listNews failed');
    return res.data || [];
  });
}

export async function listSyncRuns({ province = 'all', limit = 15 } = {}) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 15, 50));
  let builder = sql.from('sync_runs').select('*').order('started_at', { ascending: false });
  if (province && province !== 'all') builder = builder.eq('province_slug', province);
  const res = await builder.limit(safeLimit);
  if (!res.success) throw new Error(res.error?.message || 'listSyncRuns failed');
  return res.data || [];
}

function withQueryTimeout(promise, ms = 3500) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('query_timeout')), ms);
    }),
  ]);
}

function scoreKeywordCandidates(candidates, cleanQ, tokens) {
  const qLower = cleanQ.toLowerCase();
  const tokLowers = tokens.map((t) => t.toLowerCase());
  const qVec = localHashEmbed(cleanQ);

  const scored = candidates.map((d) => {
    const titleL = String(d.title || '').toLowerCase();
    const orgL = String(d.organization || '').toLowerCase();
    const descL = String(d.description || '').toLowerCase();
    const tagsL = Array.isArray(d.tags) ? d.tags.join(' ').toLowerCase() : '';
    const metaL = `${orgL} ${descL}`;

    let score = 0;
    if (titleL.includes(qLower)) score += 0.45;
    if (orgL.includes(qLower)) score += 0.15;
    if (descL.includes(qLower)) score += 0.12;

    if (tokLowers.length > 0) {
      let titleHits = 0;
      let tagHits = 0;
      let metaHits = 0;
      for (const tl of tokLowers) {
        if (titleL.includes(tl)) titleHits++;
        if (tagsL.includes(tl)) tagHits++;
        if (metaL.includes(tl)) metaHits++;
      }
      score += (titleHits / tokLowers.length) * 0.35;
      score += (tagHits / tokLowers.length) * 0.15;
      score += (metaHits / tokLowers.length) * 0.12;
    }

    const docText = `${d.title || ''} ${d.organization || ''} ${Array.isArray(d.tags) ? d.tags.join(' ') : ''} ${String(d.description || '').slice(0, 200)}`;
    score += cosineSim(qVec, localHashEmbed(docText)) * 0.35;

    return { ...d, score: Number(score.toFixed(4)) };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const modCmp = String(b.source_modified_at || '').localeCompare(String(a.source_modified_at || ''));
    if (modCmp !== 0) return modCmp;
    return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
  });
  return scored;
}

async function searchDatasetsHybridRrf({ cleanQ, tokens, province, category, safeLimit }) {
  const p = province && province !== 'all' ? province : '';
  const cat = category && category !== 'all' ? category : '';

  const runIlikeQuery = async (tokList, lim) => {
    let builder = sql
      .from('datasets')
      .select(DATASET_LIST_COLS)
      .order('source_modified_at', { ascending: false, nullsFirst: false })
      .order('updated_at', { ascending: false });
    if (p) builder = builder.eq('province_slug', p);
    if (cat) builder = builder.eq('category', cat);
    for (const tok of tokList) {
      builder = builder.ilike('search_text', `%${tok}%`);
    }
    const res = await builder.limit(lim);
    return res.success ? res.data || [] : [];
  };

  if (!cleanQ) {
    const rows = await runIlikeQuery([], safeLimit);
    return {
      items: rows.map((d) => ({ ...d, score: 0.5, match_sources: ['default'] })),
      meta: {
        engine: 'default_list',
        rrf_k: 60,
        expanded_terms: [],
        pgvector_hits: 0,
        keyword_hits: rows.length,
        synonym_hits: 0,
      },
    };
  }

  const candidateLimit = Math.min(Math.max(safeLimit * 3, 30), 60);
  const { synonyms } = expandThaiQueryTerms(cleanQ, { maxSynonyms: 6 });
  const topSynonyms = synonyms.slice(0, 3);
  const qVec = await generateQueryEmbedding(cleanQ).catch(() => localHashEmbed(cleanQ));
  const embParam = formatEmbeddingParam(qVec);

  let rpcOk = false;
  let pgvectorItems = [];
  let keywordItems = [];
  let synonymItems = [];

  const pgvectorTask = embParam
    ? withQueryTimeout(
        sql.rpc('search_gov_datasets', {
          p_query: cleanQ,
          p_query_embedding: embParam,
          p_province: p || null,
          p_category: cat || null,
          p_limit: candidateLimit,
        }),
        3500
      )
        .then((res) => {
          if (res?.success && Array.isArray(res.data)) {
            rpcOk = true;
            pgvectorItems = res.data;
          }
        })
        .catch(() => {})
    : Promise.resolve();

  const keywordTask = (async () => {
    let candidates = await runIlikeQuery(tokens.slice(0, 3), candidateLimit);
    if (candidates.length === 0 && tokens.length > 1) {
      const byLen = [...tokens].sort((a, b) => b.length - a.length);
      for (const fallbackTok of byLen.slice(0, 2)) {
        candidates = await runIlikeQuery([fallbackTok], candidateLimit);
        if (candidates.length > 0) break;
      }
    }
    if (candidates.length > 0) {
      keywordItems = scoreKeywordCandidates(candidates, cleanQ, tokens);
    }
  })().catch(() => {});

  const synonymTask = topSynonyms.length
    ? Promise.all(
        topSynonyms.map((syn) =>
          withQueryTimeout(runIlikeQuery([syn], Math.min(candidateLimit, 20)), 2500).catch(() => [])
        )
      )
        .then((lists) => {
          const seen = new Set();
          const mergedSyn = [];
          for (const list of lists) {
            for (const row of list) {
              if (!row?.id || seen.has(row.id)) continue;
              seen.add(row.id);
              mergedSyn.push(row);
            }
          }
          if (mergedSyn.length > 0) {
            synonymItems = scoreKeywordCandidates(mergedSyn, `${cleanQ} ${topSynonyms.join(' ')}`, [
              ...tokens,
              ...topSynonyms,
            ]);
          }
        })
        .catch(() => {})
    : Promise.resolve();

  await Promise.all([pgvectorTask, keywordTask, synonymTask]);

  const fused = fuseReciprocalRank(
    [
      { source: 'pgvector', weight: 1.0, items: pgvectorItems },
      { source: 'keyword', weight: 1.0, items: keywordItems },
      { source: 'synonym', weight: 0.72, items: synonymItems },
    ],
    { k: 60, limit: safeLimit }
  );

  return {
    items: fused,
    meta: {
      engine: rpcOk ? 'hybrid_rrf_pgvector' : 'hybrid_rrf_fallback',
      rrf_k: 60,
      expanded_terms: synonyms.slice(0, 6),
      pgvector_hits: pgvectorItems.length,
      keyword_hits: keywordItems.length,
      synonym_hits: synonymItems.length,
    },
  };
}

async function searchTabularFast({ tokens, province, lim }) {
  let builder = sql
    .from('tabular_records')
    .select(TABULAR_COLS)
    .order('dataset_id', { ascending: true })
    .order('row_index', { ascending: true });
  if (province && province !== 'all') builder = builder.eq('province_slug', province);
  for (const tok of tokens) {
    builder = builder.ilike('row_text', `%${tok}%`);
  }
  const res = await builder.limit(lim);
  return res.success ? res.data || [] : [];
}

export async function hybridSearch({ q = '', province = 'all', category = '', type = 'all', limit = 10 } = {}) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 10, 50));
  const cleanQ = String(q || '').trim();
  const p = province && province !== 'all' ? province : 'all';
  const cat = category && category !== 'all' ? category : '';
  const searchType = type || 'all';
  const cacheKey = JSON.stringify([cleanQ, p, cat, searchType, safeLimit]);

  return hybridSearchCache.getOrLoad(cacheKey, async () => {
    const tokens = cleanQ ? tokenizeSearchQuery(cleanQ) : [];
    const out = {
      query: cleanQ,
      province: p,
      datasets: [],
      news: [],
      tabular_records: [],
      search_meta: null,
    };

    const tasks = [];
    if (searchType === 'all' || searchType === 'datasets') {
      tasks.push(
        searchDatasetsHybridRrf({ cleanQ, tokens, province: p, category: cat, safeLimit })
          .then(({ items, meta }) => {
            out.datasets = items;
            out.search_meta = meta;
          })
          .catch(() => {
            out.datasets = [];
          })
      );
    }
    if (searchType === 'all' || searchType === 'news') {
      tasks.push(
        listNews({ province: p, q: cleanQ, limit: Math.min(safeLimit, 15) })
          .then((rows) => {
            out.news = rows;
          })
          .catch(() => {
            out.news = [];
          })
      );
    }
    if (searchType === 'all' || searchType === 'tabular') {
      tasks.push(
        searchTabularFast({ tokens: tokens.slice(0, 3), province: p, lim: Math.min(safeLimit, 20) })
          .then((rows) => {
            out.tabular_records = rows;
          })
          .catch(() => {
            out.tabular_records = [];
          })
      );
    }

    await Promise.all(tasks);

    // Fallback: if direct tabular row_text match is empty (e.g. "e-GP น่าน" where "e-GP" is in dataset title/id),
    // pull sample rows from the top matched datasets first, then fall back to the longest single token.
    if ((searchType === 'all' || searchType === 'tabular') && out.tabular_records.length === 0 && cleanQ) {
      let topIds = out.datasets.slice(0, 3).map((d) => d.id).filter(Boolean);
      if (topIds.length === 0 && searchType === 'tabular') {
        const dsFallback = await searchDatasetsHybridRrf({ cleanQ, tokens, province: p, category: cat, safeLimit: 3 })
          .then((r) => r.items)
          .catch(() => []);
        topIds = dsFallback.map((d) => d.id).filter(Boolean);
      }

      if (topIds.length > 0) {
        const sampleRes = await sql
          .from('tabular_records')
          .select(TABULAR_COLS)
          .in('dataset_id', topIds)
          .order('dataset_id', { ascending: true })
          .order('row_index', { ascending: true })
          .limit(Math.min(safeLimit, 6));
        if (sampleRes.success && Array.isArray(sampleRes.data) && sampleRes.data.length > 0) {
          out.tabular_records = sampleRes.data;
        }
      }

      if (out.tabular_records.length === 0 && tokens.length > 1) {
        const longestTok = [...tokens].sort((a, b) => b.length - a.length)[0];
        out.tabular_records = await searchTabularFast({
          tokens: [longestTok],
          province: p,
          lim: Math.min(safeLimit, 10),
        }).catch(() => []);
      }
    }

    return out;
  });
}

// ============================================================
// Visual Analytics Aggregators (Map, Charts, 2–5 Province Compare)
// ============================================================

const PROVINCE_BY_NAME_TH = new Map(PROVINCES.map((p) => [p.name_th, p]));
const PROVINCE_BY_SLUG = new Map(PROVINCES.map((p) => [p.slug, p]));

export function parseLatLon(raw) {
  const s = String(raw || '').trim();
  if (!s || s === '—' || s === '-') return null;
  const m = s.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  let lat = Number(m[1]);
  let lon = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  // Defensive auto-swap if lat/lon appear reversed
  if (lat >= 92 && lat <= 112 && lon >= 0 && lon <= 26) {
    [lat, lon] = [lon, lat];
  }
  if (lat < 0 || lat > 26 || lon < 92 || lon > 112) return null;
  return { lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6)) };
}

function resolveSlugFromRecord(rec) {
  const direct = String(rec?.province_slug || '').trim().toLowerCase();
  if (direct && PROVINCE_BY_SLUG.has(direct)) return direct;
  const rawName = String(rec?.['จังหวัด'] || '')
    .trim()
    .replace(/^จังหวัด\s*/, '')
    .replace(/^จ\.\s*/, '')
    .replace(/กรุงเทพฯ/g, 'กรุงเทพมหานคร');
  return PROVINCE_BY_NAME_TH.get(rawName)?.slug || '';
}

function toNumberOrNull(v) {
  if (v === null || v === undefined || v === '' || v === '—') return null;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

async function loadNationalSummariesMap() {
  return nationalSummariesCache.getOrLoad('all', async () => {
    const [egpRes, tourRes, budRes, traffyRes] = await Promise.all([
      queryTabularRecords({ datasetId: 'bangkok:egp:provinces_summary', limit: 80 }).catch(() => ({ items: [] })),
      queryTabularRecords({ datasetId: 'bangkok:mots:tourism_77_provinces_summary', limit: 80 }).catch(() => ({ items: [] })),
      queryTabularRecords({ datasetId: 'bangkok:wevis:budget_2570_provinces', limit: 80 }).catch(() => ({ items: [] })),
      queryTabularRecords({ datasetId: 'bangkok:traffy:national_province_stats', limit: 80 }).catch(() => ({ items: [] })),
    ]);

    const provincesSummary = {};
    const ensure = (slug) => {
      if (!provincesSummary[slug]) {
        provincesSummary[slug] = { egp: null, tourism: null, budget: null, traffy: null };
      }
      return provincesSummary[slug];
    };

    for (const p of PROVINCES) ensure(p.slug);

    let egpContractMthb = 0;
    let egpContracts = 0;
    let egpGpsProjects = 0;
    let tourismRev2568Mthb = 0;

    for (const row of egpRes.items || []) {
      const r = row.record_data || {};
      const slug = resolveSlugFromRecord(r);
      if (!slug) continue;
      const valM = toNumberOrNull(r['มูลค่าสัญญารวม (ล้านบาท)']) ?? 0;
      const cts = toNumberOrNull(r['จำนวนสัญญา']) ?? 0;
      const gps = toNumberOrNull(r['โครงการก่อสร้างมีพิกัด GPS']) ?? 0;
      egpContractMthb += valM;
      egpContracts += cts;
      egpGpsProjects += gps;
      ensure(slug).egp = {
        rank: toNumberOrNull(r['อันดับ']),
        projects: toNumberOrNull(r['จำนวนโครงการ']),
        contracts: cts,
        budget_mthb: toNumberOrNull(r['วงเงินงบประมาณรวม (ล้านบาท)']),
        contract_mthb: valM,
        savings_pct: toNumberOrNull(r['ประหยัดงบ (%)']),
        direct_contracts: toNumberOrNull(r['วิธีเฉพาะเจาะจง (สัญญา)']),
        direct_mthb: toNumberOrNull(r['วิธีเฉพาะเจาะจง (ล้านบาท)']),
        ebidding_contracts: toNumberOrNull(r['วิธี e-bidding (สัญญา)']),
        ebidding_mthb: toNumberOrNull(r['วิธี e-bidding (ล้านบาท)']),
        single_bidder_projects: toNumberOrNull(r['e-bidding ผู้เสนอราคารายเดียว (โครงการ)']),
        gps_projects: gps,
        completed_contracts: toNumberOrNull(r['สัญญาเสร็จสิ้นแล้ว']),
        period: String(r['งวดข้อมูล'] || ''),
      };
    }

    for (const row of tourRes.items || []) {
      const r = row.record_data || {};
      const slug = resolveSlugFromRecord(r);
      if (!slug) continue;
      const rev2568 = toNumberOrNull(r['รายได้รวม 2568 (ล้านบาท)']) ?? 0;
      tourismRev2568Mthb += rev2568;
      ensure(slug).tourism = {
        rank: toNumberOrNull(r['อันดับ']),
        visitors_2568: toNumberOrNull(r['ผู้เยี่ยมเยือน 2568 (คน)']),
        thai_2568: toNumberOrNull(r['ชาวไทย 2568 (คน)']),
        foreign_2568: toNumberOrNull(r['ชาวต่างชาติ 2568 (คน)']),
        revenue_2568_mthb: rev2568,
        occupancy_2568_pct: toNumberOrNull(r['อัตราเข้าพักเฉลี่ย 2568 (%)']),
        visitors_2569_ytd: toNumberOrNull(r['ผู้เยี่ยมเยือน ม.ค.-ก.ย. 2569 (คน)']),
        revenue_2569_ytd_mthb: toNumberOrNull(r['รายได้ ม.ค.-ก.ย. 2569 (ล้านบาท)']),
        yoy_9m_pct: toNumberOrNull(r['รายได้ 9 เดือน เทียบปีก่อน (%)']),
      };
    }

    for (const row of budRes.items || []) {
      const r = row.record_data || {};
      const slug = resolveSlugFromRecord(r);
      if (!slug) continue;
      ensure(slug).budget = {
        rank: toNumberOrNull(r['อันดับ']),
        budget_2570_mthb: toNumberOrNull(r['งบที่ระบุจังหวัด ปี 2570 (ล้านบาท)']),
        budget_2569_mthb: toNumberOrNull(r['งบที่ระบุจังหวัด ปี 2569 (ล้านบาท)']),
        items_2570: toNumberOrNull(r['จำนวนรายการปี 2570']),
        top_agencies: String(r['หน่วยรับงบหลักในจังหวัด'] || ''),
      };
    }

    for (const row of traffyRes.items || []) {
      const r = row.record_data || {};
      const slug = resolveSlugFromRecord(r);
      if (!slug) continue;
      ensure(slug).traffy = {
        rank: toNumberOrNull(r['อันดับ']),
        total_reports: toNumberOrNull(r['เรื่องแจ้งสะสม']),
        active_agencies: toNumberOrNull(r['หน่วยงานที่ใช้งาน']),
        resolve_rate_pct: toNumberOrNull(r['อัตราแก้ไขสำเร็จ (%)']),
        median_hours: toNumberOrNull(r['เวลารับเรื่องมัธยฐาน (ชม.)']),
      };
    }

    return {
      provinces_summary: provincesSummary,
      totals: {
        egp_contract_mthb: Number(egpContractMthb.toFixed(2)),
        egp_contracts: egpContracts,
        egp_gps_projects: egpGpsProjects,
        tourism_rev_2568_mthb: Number(tourismRev2568Mthb.toFixed(2)),
      },
    };
  });
}

function buildConstructionPin(row, { sourceKind = 'egp', fallbackProvinceSlug = '' } = {}) {
  const r = row?.record_data || {};
  const coords = parseLatLon(r['พิกัดก่อสร้าง (lat,lon)']);
  if (!coords) return null;
  const projectId = String(r['เลขที่โครงการ'] || `${sourceKind}-${row.row_index}`).trim();
  const slug = resolveSlugFromRecord(r) || fallbackProvinceSlug || String(row.province_slug || '');
  const provName = String(r['จังหวัด'] || PROVINCE_BY_SLUG.get(slug)?.name_th || slug);
  return {
    id: projectId,
    province_slug: slug,
    province_name: provName,
    agency: String(r['หน่วยงาน'] || ''),
    title: String(r['ชื่อโครงการ'] || '').slice(0, 220),
    contractor: String(r['คู่สัญญา'] || ''),
    method: String(r['วิธีจัดซื้อจัดจ้าง'] || (sourceKind === 'single_bidder' ? 'e-bidding (ผู้เสนอราคารายเดียว)' : '')),
    value_thb: toNumberOrNull(r['มูลค่าสัญญา (บาท)']),
    budget_thb: toNumberOrNull(r['งบประมาณ (บาท)']),
    bidder_count: toNumberOrNull(r['จำนวนผู้เสนอราคา']),
    sign_date: String(r['วันที่ลงนาม'] || ''),
    single_bidder: sourceKind === 'single_bidder' || toNumberOrNull(r['จำนวนผู้เสนอราคา']) === 1,
    lat: coords.lat,
    lon: coords.lon,
  };
}

export async function getAnalyticsMapData({ province = 'all' } = {}) {
  const p = province && province !== 'all' && PROVINCE_BY_SLUG.has(province) ? province : 'all';
  return analyticsMapCache.getOrLoad(p, async () => {
    const regionalHubs = ['chiangmai', 'khonkaen', 'chonburi', 'phuket', 'songkhla', 'nan'];
    const hubSlugs = p !== 'all' ? [p] : regionalHubs;

    const [summaries, eqRes, natTopRes, singleRes, ...hubResList] = await Promise.all([
      loadNationalSummariesMap(),
      queryTabularRecords({ datasetId: 'bangkok:tmd:earthquakes_latest', limit: 80 }).catch(() => ({ items: [] })),
      queryTabularRecords({ datasetId: 'bangkok:egp:national_top_contracts', limit: 200 }).catch(() => ({ items: [] })),
      queryTabularRecords({ datasetId: 'bangkok:egp:single_bidder_ebidding', limit: 150 }).catch(() => ({ items: [] })),
      ...hubSlugs.map((slug) =>
        queryTabularRecords({ datasetId: `${slug}:egp:top_contracts`, limit: 30 })
          .then((res) => ({ slug, items: res.items || [] }))
          .catch(() => ({ slug, items: [] }))
      ),
    ]);

    let nationalItems = natTopRes.items || [];
    if (nationalItems.length === 0) {
      const fallbackTop = await queryTabularRecords({ datasetId: 'bangkok:egp:top_contracts', limit: 200 }).catch(() => ({
        items: [],
      }));
      nationalItems = fallbackTop.items || [];
    }

    const pinMap = new Map();
    const addPin = (pin) => {
      if (!pin || pinMap.has(pin.id)) return;
      if (p !== 'all' && pin.province_slug !== p) return;
      pinMap.set(pin.id, pin);
    };

    for (const row of nationalItems) {
      addPin(buildConstructionPin(row, { sourceKind: 'egp', fallbackProvinceSlug: 'bangkok' }));
    }
    for (const row of singleRes.items || []) {
      addPin(buildConstructionPin(row, { sourceKind: 'single_bidder', fallbackProvinceSlug: 'bangkok' }));
    }
    for (const hub of hubResList) {
      for (const row of hub.items) {
        addPin(buildConstructionPin(row, { sourceKind: 'egp', fallbackProvinceSlug: hub.slug }));
      }
    }

    const constructionPins = [...pinMap.values()].sort((a, b) => (b.value_thb ?? 0) - (a.value_thb ?? 0));

    const earthquakePins = [];
    for (const row of eqRes.items || []) {
      const r = row.record_data || {};
      const coords = parseLatLon(r['พิกัด']);
      if (!coords) continue;
      earthquakePins.push({
        id: `eq-${row.row_index}`,
        magnitude: toNumberOrNull(r['ขนาด (M)']),
        depth_km: toNumberOrNull(r['ความลึก (กม.)']),
        level: String(r['ระดับ'] || ''),
        origin: String(r['จุดศูนย์กลาง'] || ''),
        area: String(r['พื้นที่'] || ''),
        in_thailand: String(r['ในไทย'] || '') === 'ใช่',
        datetime_th: String(r['วันเวลาไทย'] || ''),
        url: String(r['ลิงก์'] || ''),
        lat: coords.lat,
        lon: coords.lon,
      });
    }

    return {
      province: p,
      provinces_summary: summaries.provinces_summary,
      construction_pins: constructionPins,
      earthquake_pins: earthquakePins,
      totals: summaries.totals,
    };
  });
}

function parseTourismSeries(items) {
  const annual = [];
  const monthly = [];
  for (const row of items || []) {
    const r = row.record_data || {};
    const point = {
      period: String(r['ช่วงเวลา'] || ''),
      level: String(r['ระดับข้อมูล'] || ''),
      visitors_total: toNumberOrNull(r['ผู้เยี่ยมเยือนรวม (คน)']) ?? 0,
      visitors_thai: toNumberOrNull(r['ชาวไทย (คน)']) ?? 0,
      visitors_foreign: toNumberOrNull(r['ชาวต่างชาติ (คน)']) ?? 0,
      guests: toNumberOrNull(r['ผู้เข้าพัก (คน)']) ?? 0,
      revenue_total_mthb: toNumberOrNull(r['รายได้รวม (ล้านบาท)']) ?? 0,
      revenue_thai_mthb: toNumberOrNull(r['รายได้ไทย (ล้านบาท)']) ?? 0,
      revenue_foreign_mthb: toNumberOrNull(r['รายได้ต่างชาติ (ล้านบาท)']) ?? 0,
      occupancy_pct: toNumberOrNull(r['อัตราเข้าพัก (%)']) ?? 0,
      status: String(r['สถานะข้อมูล'] || ''),
    };
    if (point.level === 'รายปี') annual.push(point);
    else if (point.level === 'รายเดือน') monthly.push(point);
  }
  return { annual, monthly };
}

export async function getAnalyticsChartsData({ province = 'chiangmai' } = {}) {
  const slug = province && province !== 'all' && PROVINCE_BY_SLUG.has(province) ? province : 'chiangmai';
  return analyticsChartsCache.getOrLoad(slug, async () => {
    const [minRes, tourSeriesRes, topTourRes] = await Promise.all([
      queryTabularRecords({ datasetId: 'bangkok:wevis:budget_2570_ministries', limit: 40 }).catch(() => ({ items: [] })),
      queryTabularRecords({ datasetId: `${slug}:mots:tourism_monthly`, limit: 25 }).catch(() => ({ items: [] })),
      queryTabularRecords({ datasetId: 'bangkok:mots:tourism_77_provinces_summary', limit: 15 }).catch(() => ({ items: [] })),
    ]);

    const budgetMinistries = (minRes.items || []).map((row) => {
      const r = row.record_data || {};
      return {
        rank: toNumberOrNull(r['อันดับ']),
        ministry: String(r['กระทรวง/กลุ่มหน่วยงาน'] || ''),
        budget_2570_mthb: toNumberOrNull(r['งบปี 2570 (ล้านบาท)']) ?? 0,
        budget_2569_mthb: toNumberOrNull(r['งบปี 2569 (ล้านบาท)']) ?? 0,
        budget_2568_mthb: toNumberOrNull(r['งบปี 2568 (ล้านบาท)']) ?? 0,
        change_pct: toNumberOrNull(r['เปลี่ยนแปลง 69→70 (%)']),
        share_pct: toNumberOrNull(r['สัดส่วนปี 2570 (%)']) ?? 0,
        items_2570: toNumberOrNull(r['จำนวนรายการปี 2570']) ?? 0,
        agencies_count: toNumberOrNull(r['จำนวนหน่วยรับงบ']) ?? 0,
      };
    });

    const parsedSeries = parseTourismSeries(tourSeriesRes.items);
    const tourismTopProvinces = (topTourRes.items || []).map((row) => {
      const r = row.record_data || {};
      return {
        rank: toNumberOrNull(r['อันดับ']),
        province_slug: resolveSlugFromRecord(r),
        province_name: String(r['จังหวัด'] || ''),
        region: String(r['ภูมิภาค'] || ''),
        visitors_2568: toNumberOrNull(r['ผู้เยี่ยมเยือน 2568 (คน)']) ?? 0,
        revenue_2568_mthb: toNumberOrNull(r['รายได้รวม 2568 (ล้านบาท)']) ?? 0,
        occupancy_2568_pct: toNumberOrNull(r['อัตราเข้าพักเฉลี่ย 2568 (%)']) ?? 0,
        yoy_9m_pct: toNumberOrNull(r['รายได้ 9 เดือน เทียบปีก่อน (%)']),
      };
    });

    return {
      budget_ministries: budgetMinistries,
      tourism_province: {
        slug,
        name_th: PROVINCE_BY_SLUG.get(slug)?.name_th || slug,
        ...parsedSeries,
      },
      tourism_top_provinces: tourismTopProvinces,
    };
  });
}

export async function getAnalyticsCompareData(slugs = []) {
  const uniqueSlugs = [...new Set((slugs || []).map((s) => String(s || '').trim().toLowerCase()).filter((s) => PROVINCE_BY_SLUG.has(s)))].slice(0, 5);
  const key = [...uniqueSlugs].sort().join(',');

  return analyticsCompareCache.getOrLoad(key, async () => {
    const [summaries, perProvinceRaw] = await Promise.all([
      loadNationalSummariesMap(),
      Promise.all(
        uniqueSlugs.map(async (slug) => {
          const [envRows, tourRes] = await Promise.all([
            listEnvironmentReadings({ province: slug, metricType: 'all' }).catch(() => []),
            queryTabularRecords({ datasetId: `${slug}:mots:tourism_monthly`, limit: 25 }).catch(() => ({ items: [] })),
          ]);
          const airRows = envRows
            .filter((r) => r.metric_type === 'air_quality' || r.metric_type === 'air_quality_model')
            .sort((a, b) => (b.primary_value ?? -1) - (a.primary_value ?? -1));
          const hotspots = envRows.filter((r) => r.metric_type === 'hotspot');
          const dams = envRows.filter((r) => r.metric_type === 'dam_storage' && typeof r.primary_value === 'number');
          const weather = envRows.filter((r) => r.metric_type === 'weather' && typeof r.primary_value === 'number');
          const parsedTour = parseTourismSeries(tourRes.items);
          return { slug, airRows, hotspots, dams, weather, parsedTour };
        })
      ),
    ]);

    const perProvince = perProvinceRaw.map(({ slug, airRows, hotspots, dams, weather, parsedTour }) => {
      const pInfo = getProvince(slug);
      const s = summaries.provinces_summary[slug] || { egp: null, tourism: null, budget: null, traffy: null };
      return {
        slug,
        code: pInfo.code,
        name_th: pInfo.name_th,
        name_en: pInfo.name_en,
        region: pInfo.region,
        district_count: pInfo.district_count,
        pm25: airRows[0]?.primary_value ?? null,
        pm25_status: airRows[0]?.status_label || null,
        hotspots_24h: hotspots.reduce((sum, h) => sum + (Number(h.primary_value) || 0), 0),
        dam_avg_pct:
          dams.length > 0
            ? Number((dams.reduce((sum, d) => sum + Number(d.primary_value), 0) / dams.length).toFixed(1))
            : null,
        dam_count: dams.length,
        temp_c: weather[0]?.primary_value ?? null,
        egp: s.egp,
        tourism: s.tourism,
        budget: s.budget,
        traffy: s.traffy,
        tourism_monthly: parsedTour.monthly,
      };
    });

    return { provinces: perProvince };
  });
}

export async function fetchAllTabularRows({ datasetId = '', province = 'all', q = '', maxRows = 10_000 } = {}) {
  const dsId = String(datasetId || '').trim();
  const p = province && province !== 'all' ? province : 'all';
  const cleanQ = String(q || '').trim();
  const safeMax = Math.max(1, Math.min(Number(maxRows) || 10_000, 20_000));
  const cacheKey = JSON.stringify([dsId, p, cleanQ, safeMax]);

  return analyticsRowsCache.getOrLoad(cacheKey, async () => {
    const tokens = cleanQ ? tokenizeSearchQuery(cleanQ).slice(0, 3) : [];
    const pageSize = 1000;
    const out = [];
    for (let offset = 0; offset < safeMax; offset += pageSize) {
      const end = Math.min(offset + pageSize - 1, safeMax - 1);
      let builder = sql
        .from('tabular_records')
        .select('id,dataset_id,province_slug,row_index,record_data')
        .order('row_index', { ascending: true });
      if (dsId) builder = builder.eq('dataset_id', dsId);
      if (p !== 'all') builder = builder.eq('province_slug', p);
      for (const tok of tokens) {
        builder = builder.ilike('row_text', `%${tok}%`);
      }
      const res = await builder.range(offset, end);
      if (!res.success) throw new Error(res.error?.message || 'fetchAllTabularRows failed');
      const chunk = res.data || [];
      out.push(...chunk);
      if (chunk.length < pageSize) break;
    }
    return out;
  });
}

export async function tryRpcAggregateTabular({
  datasetId,
  province = 'all',
  q = '',
  groupBy = '',
  metricField = '',
  agg = 'sum',
  sortOrder = 'desc',
  limit = 20,
} = {}) {
  if (!datasetId) return null;
  try {
    const res = await sql.rpc('aggregate_tabular_records', {
      p_dataset_id: datasetId,
      p_province: province && province !== 'all' ? province : null,
      p_query: String(q || '').trim(),
      p_group_by: groupBy || null,
      p_metric_field: metricField || null,
      p_agg: agg || 'sum',
      p_sort_order: sortOrder || 'desc',
      p_limit: Math.max(1, Math.min(Number(limit) || 20, 100)),
    });
    if (!res.success || !res.data || typeof res.data !== 'object') return null;
    return res.data;
  } catch {
    return null;
  }
}

export async function listConnectorAlerts({ status = 'open', limit = 30 } = {}) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 30, 100));
  try {
    let builder = sql
      .from('connector_alerts')
      .select('*')
      .order('created_at', { ascending: false });
    if (status && status !== 'all') builder = builder.eq('status', status);
    const res = await builder.limit(safeLimit);
    if (!res.success) return [];
    return res.data || [];
  } catch {
    return [];
  }
}
