import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { initializeApp, getApps } from 'firebase/app';
import { getSql } from 'firebase/sql';
import { GoogleAuth } from 'google-auth-library';
import { localHashEmbed } from './embeddings.mjs';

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

export async function listDatasets({ province = 'all', q = '', category = '', organization = '', format = '', limit = 20, offset = 0 } = {}) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 100));
  const safeOffset = Math.max(0, Number(offset) || 0);
  const p = province && province !== 'all' ? province : 'all';
  const cleanQ = String(q || '').trim();
  const cleanCat = category && category !== 'all' ? category : '';
  const cleanOrg = String(organization || '').trim();
  const cleanFmt = format && format !== 'all' ? format.trim().toUpperCase() : '';
  const cacheKey = JSON.stringify([p, cleanQ, cleanCat, cleanOrg, cleanFmt, safeLimit, safeOffset]);

  return datasetsListCache.getOrLoad(cacheKey, async () => {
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

async function searchDatasetsFast({ cleanQ, tokens, province, category, safeLimit }) {
  const p = province && province !== 'all' ? province : '';
  const cat = category && category !== 'all' ? category : '';

  const runQuery = async (tokList, lim) => {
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
    const rows = await runQuery([], safeLimit);
    return rows.map((d) => ({ ...d, score: 0.5 }));
  }

  const candidateLimit = Math.min(Math.max(safeLimit * 4, 40), 80);
  let candidates = await runQuery(tokens.slice(0, 3), candidateLimit);

  if (candidates.length === 0 && tokens.length > 1) {
    const byLen = [...tokens].sort((a, b) => b.length - a.length);
    for (const fallbackTok of byLen.slice(0, 2)) {
      candidates = await runQuery([fallbackTok], candidateLimit);
      if (candidates.length > 0) break;
    }
  }

  if (candidates.length === 0) return [];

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

    return {
      ...d,
      score: Number(score.toFixed(4)),
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const modCmp = String(b.source_modified_at || '').localeCompare(String(a.source_modified_at || ''));
    if (modCmp !== 0) return modCmp;
    return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
  });

  return scored.slice(0, safeLimit);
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
    };

    const tasks = [];
    if (searchType === 'all' || searchType === 'datasets') {
      tasks.push(
        searchDatasetsFast({ cleanQ, tokens, province: p, category: cat, safeLimit })
          .then((rows) => {
            out.datasets = rows;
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
        const dsFallback = await searchDatasetsFast({ cleanQ, tokens, province: p, category: cat, safeLimit: 3 }).catch(
          () => []
        );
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
