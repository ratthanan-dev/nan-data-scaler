import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { initializeApp, getApps } from 'firebase/app';
import { getSql } from 'firebase/sql';
import { GoogleAuth } from 'google-auth-library';
import { generateEmbedding, formatEmbeddingParam } from './embeddings.mjs';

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
// Public Read Queries (via firebase/sql SDK running as `anon`)
// ============================================================

const DATASET_LIST_COLS =
  'id,external_id,province_slug,source_id,title,description,organization,category,tags,formats,license,update_frequency,source_url,source_modified_at,fetched_at,updated_at';

export async function getHubStats(province = 'all') {
  const p = province && province !== 'all' ? province : null;
  const res = await sql.rpc('get_hub_stats', { p_province: p });
  if (!res.success) throw new Error(res.error?.message || 'get_hub_stats failed');
  return res.data;
}

export async function listProvinces() {
  const res = await sql
    .from('provinces')
    .select('*')
    .order('is_active', { ascending: false })
    .order('code', { ascending: true });
  if (!res.success) throw new Error(res.error?.message || 'listProvinces failed');
  return res.data || [];
}

const sourcesCache = new Map();
const SOURCES_CACHE_TTL_MS = 60_000;

export async function listSources(province = 'all') {
  const key = province && province !== 'all' ? province : 'all';
  const cached = sourcesCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.items;
  }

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
  const items = [...rawItems].sort((a, b) => {
    const tCmp = String(a.source_type || '').localeCompare(String(b.source_type || ''), 'en');
    if (tCmp !== 0) return tCmp;
    return String(a.name || '').localeCompare(String(b.name || ''), 'th');
  });
  sourcesCache.set(key, { expiresAt: Date.now() + SOURCES_CACHE_TTL_MS, items });
  return items;
}

export async function listDatasets({ province = 'all', q = '', category = '', organization = '', format = '', limit = 20, offset = 0 } = {}) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 100));
  const safeOffset = Math.max(0, Number(offset) || 0);

  let builder = sql
    .from('datasets')
    .select(DATASET_LIST_COLS, { count: 'exact' })
    .order('source_modified_at', { ascending: false, nullsFirst: false })
    .order('updated_at', { ascending: false });

  if (province && province !== 'all') builder = builder.eq('province_slug', province);
  if (category && category !== 'all') builder = builder.eq('category', category);
  if (organization) builder = builder.ilike('organization', `%${organization.trim()}%`);
  if (format && format !== 'all') builder = builder.contains('formats', [format.trim().toUpperCase()]);
  if (q && q.trim()) {
    const term = q.trim().replace(/[(),"']/g, ' ').trim();
    if (term) builder = builder.ilike('search_text', `%${term}%`);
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
}

export async function getDatasetDetail(id) {
  const dsRes = await sql
    .from('datasets')
    .select(`${DATASET_LIST_COLS},raw_metadata`)
    .eq('id', id)
    .maybeSingle();
  if (!dsRes.success) throw new Error(dsRes.error?.message || 'getDatasetDetail failed');
  if (!dsRes.data) return null;

  const [resFiles, sampleRows] = await Promise.all([
    sql.from('dataset_resources').select('*').eq('dataset_id', id).order('format', { ascending: true }),
    sql.from('tabular_records').select('id,row_index,record_data,row_text').eq('dataset_id', id).order('row_index', { ascending: true }).limit(25),
  ]);

  return {
    dataset: dsRes.data,
    resources: resFiles.success ? resFiles.data || [] : [],
    sample_records: sampleRows.success ? sampleRows.data || [] : [],
  };
}

export async function queryTabularRecords({ datasetId = '', province = 'all', q = '', limit = 50, offset = 0 } = {}) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 50, 200));
  const safeOffset = Math.max(0, Number(offset) || 0);

  let builder = sql
    .from('tabular_records')
    .select('id,dataset_id,resource_id,province_slug,row_index,record_data,row_text,created_at', { count: 'exact' })
    .order('row_index', { ascending: true });

  if (datasetId) builder = builder.eq('dataset_id', datasetId);
  if (province && province !== 'all') builder = builder.eq('province_slug', province);
  if (q && q.trim()) builder = builder.ilike('row_text', `%${q.trim()}%`);

  builder = builder.range(safeOffset, safeOffset + safeLimit - 1);
  const res = await builder;
  if (!res.success) throw new Error(res.error?.message || 'queryTabularRecords failed');
  return {
    items: res.data || [],
    total: res.count ?? (res.data || []).length,
    limit: safeLimit,
    offset: safeOffset,
  };
}

export async function listEnvironmentReadings({ province = 'all', metricType = 'all' } = {}) {
  if ((!province || province === 'all') && (!metricType || metricType === 'all')) {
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
      quotas.map(([mt, lim]) => {
        let q = sql.from('env_readings').select('*').eq('metric_type', mt);
        if (mt === 'earthquake') {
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

  if (province && province !== 'all') builder = builder.eq('province_slug', province);
  if (metricType && metricType !== 'all') builder = builder.eq('metric_type', metricType);

  const res = await builder.limit(250);
  if (!res.success) throw new Error(res.error?.message || 'listEnvironmentReadings failed');
  return res.data || [];
}

export async function listNews({ province = 'all', q = '', limit = 20 } = {}) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 50));
  let builder = sql
    .from('gov_news')
    .select('id,province_slug,source_id,title,summary,url,agency,published_at,tags,fetched_at')
    .order('published_at', { ascending: false, nullsFirst: false });

  if (province && province !== 'all') builder = builder.eq('province_slug', province);
  if (q && q.trim()) builder = builder.ilike('title', `%${q.trim()}%`);

  const res = await builder.limit(safeLimit);
  if (!res.success) throw new Error(res.error?.message || 'listNews failed');
  return res.data || [];
}

export async function listSyncRuns({ province = 'all', limit = 15 } = {}) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 15, 50));
  let builder = sql.from('sync_runs').select('*').order('started_at', { ascending: false });
  if (province && province !== 'all') builder = builder.eq('province_slug', province);
  const res = await builder.limit(safeLimit);
  if (!res.success) throw new Error(res.error?.message || 'listSyncRuns failed');
  return res.data || [];
}

export async function hybridSearch({ q = '', province = 'all', category = '', type = 'all', limit = 10 } = {}) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 10, 50));
  const cleanQ = String(q || '').trim();
  const embedVec = cleanQ ? await generateEmbedding(cleanQ) : null;
  const embedParam = embedVec ? formatEmbeddingParam(embedVec) : null;

  const out = {
    query: cleanQ,
    province,
    datasets: [],
    news: [],
    tabular_records: [],
  };

  const tasks = [];
  if (type === 'all' || type === 'datasets') {
    tasks.push(
      sql
        .rpc('search_gov_datasets', {
          p_query: cleanQ,
          p_query_embedding: embedParam,
          p_province: province && province !== 'all' ? province : null,
          p_category: category && category !== 'all' ? category : null,
          p_limit: safeLimit,
        })
        .then((res) => {
          out.datasets = res.success ? res.data || [] : [];
        })
    );
  }
  if (type === 'all' || type === 'news') {
    tasks.push(
      listNews({ province, q: cleanQ, limit: Math.min(safeLimit, 15) })
        .then((rows) => {
          out.news = rows;
        })
        .catch(() => {
          out.news = [];
        })
    );
  }
  if (type === 'all' || type === 'tabular') {
    tasks.push(
      sql
        .rpc('search_tabular_records', {
          p_query: cleanQ,
          p_dataset_id: null,
          p_province: province && province !== 'all' ? province : null,
          p_limit: Math.min(safeLimit, 20),
        })
        .then((res) => {
          out.tabular_records = res.success ? res.data || [] : [];
        })
    );
  }

  await Promise.all(tasks);
  return out;
}
