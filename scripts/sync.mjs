#!/usr/bin/env node
/**
 * Incremental sync pipeline for Thai Open Government Data Hub.
 * Usage:
 *   node scripts/sync.mjs --province nan [--source all|ckan|env|news|geo] [--export-snapshot] [--snapshot-only]
 */
import fs from 'node:fs';
import path from 'node:path';
import { PROVINCES, buildDefaultSources } from '../server/connectors/provinces.mjs';
import { fetchCkanDatasets } from '../server/connectors/ckan.mjs';
import { fetchEnvironmentReadings } from '../server/connectors/environment.mjs';
import { fetchProvincialNews } from '../server/connectors/news.mjs';
import { buildNanReferenceData } from '../server/connectors/nan_geo.mjs';

const args = process.argv.slice(2);
function getFlag(name, fallback = '') {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}
const hasFlag = (name) => args.includes(`--${name}`);

const province = getFlag('province', 'nan');
const sourceFilter = getFlag('source', 'all');
const exportSnapshot = hasFlag('export-snapshot');
const snapshotOnly = hasFlag('snapshot-only');

async function loadDbIfNeeded() {
  if (snapshotOnly) return null;
  return import('../server/lib/db.mjs');
}

async function main() {
  const startedAt = new Date().toISOString();
  console.log(`[sync] Starting incremental sync for province="${province}" source="${sourceFilter}" snapshotOnly=${snapshotOnly}`);

  const db = await loadDbIfNeeded();
  const sources = buildDefaultSources(province);
  const stats = { checked: 0, inserted: 0, updated: 0, skipped: 0 };
  const errors = [];
  const sourceStatusMap = new Map();

  // 1. Seed provinces & default sources
  if (db) {
    console.log('[sync] Upserting provinces & data sources...');
    await db.upsertRows('provinces', PROVINCES, { chunkSize: 20 });
    await db.upsertRows('data_sources', sources, { chunkSize: 20 });
  }

  // Load existing dataset hashes for incremental skip
  const existingHashes = new Map();
  if (db && (sourceFilter === 'all' || sourceFilter === 'ckan')) {
    try {
      const existing = await db.adminPostgrest(
        `datasets?select=id,content_hash&province_slug=eq.${encodeURIComponent(province)}&limit=1000`,
        { method: 'GET' }
      );
      if (Array.isArray(existing)) {
        for (const row of existing) existingHashes.set(row.id, row.content_hash);
      }
      console.log(`[sync] Loaded ${existingHashes.size} existing dataset hashes for incremental diff.`);
    } catch (err) {
      console.warn('[sync] Could not load existing hashes:', err.message);
    }
  }

  const snapshot = {
    province,
    generated_at: startedAt,
    datasets: [],
    resources: [],
    env_readings: [],
    news: [],
  };

  // 2. Administrative reference dataset (Nan 15 DOPA districts)
  if (province === 'nan' && (sourceFilter === 'all' || sourceFilter === 'geo')) {
    console.log('[sync] Building Nan 15 DOPA districts reference table...');
    const geo = await buildNanReferenceData();
    stats.checked += 1;
    stats.inserted += geo.datasets.length;
    sourceStatusMap.set('nan_civic_geo', geo.sourceResult);
    snapshot.datasets.push(...geo.datasets.map(({ embedding, ...rest }) => rest));
    snapshot.resources.push(...geo.resources);
    if (db) {
      await db.upsertRows('datasets', geo.datasets, { chunkSize: 10 });
      await db.upsertRows('dataset_resources', geo.resources, { chunkSize: 10 });
      for (const r of geo.resources) {
        await db.deleteWhere('tabular_records', `resource_id=eq.${encodeURIComponent(r.id)}`);
      }
      await db.insertRows('tabular_records', geo.tabularRecords, { chunkSize: 25 });
    }
  }

  // 3. CKAN GD Catalog (paginated + incremental)
  if (sourceFilter === 'all' || sourceFilter === 'ckan') {
    console.log(`[sync] Fetching ${province}.gdcatalog.go.th CKAN catalog...`);
    const ckan = await fetchCkanDatasets(province, {
      maxDatasets: 400,
      hydrateLimit: hasFlag('full') ? 200 : 40,
      existingHashes: hasFlag('full') ? new Map() : existingHashes,
    });
    stats.checked += ckan.stats.checked;
    stats.inserted += ckan.stats.inserted;
    stats.updated += ckan.stats.updated;
    stats.skipped += ckan.stats.skipped;
    for (const [k, v] of Object.entries(ckan.sourceResults)) sourceStatusMap.set(k, v);
    console.log(
      `[sync] CKAN fetched: checked=${ckan.stats.checked}, inserted=${ckan.stats.inserted}, updated=${ckan.stats.updated}, skipped=${ckan.stats.skipped}, resources=${ckan.resources.length}, tabularRows=${ckan.tabularRecords.length}`
    );

    snapshot.datasets.push(...ckan.datasets.map(({ embedding, ...rest }) => rest));
    snapshot.resources.push(...ckan.resources);

    if (db && ckan.datasets.length > 0) {
      await db.upsertRows('datasets', ckan.datasets, { chunkSize: 25 });
    }
    if (db && ckan.resources.length > 0) {
      await db.upsertRows('dataset_resources', ckan.resources, { chunkSize: 30 });
    }
    if (db && ckan.tabularRecords.length > 0) {
      const resourceIds = [...new Set(ckan.tabularRecords.map((r) => r.resource_id))];
      for (const rid of resourceIds) {
        await db.deleteWhere('tabular_records', `resource_id=eq.${encodeURIComponent(rid)}`);
      }
      await db.insertRows('tabular_records', ckan.tabularRecords, { chunkSize: 40 });
    }
  }

  // 4. Live environmental telemetry (Air4Thai, Open-Meteo, ThaiWater, TMD)
  if (sourceFilter === 'all' || sourceFilter === 'env') {
    console.log(`[sync] Fetching live environmental telemetry for ${province}...`);
    const env = await fetchEnvironmentReadings(province);
    stats.checked += env.readings.length;
    stats.inserted += env.readings.length;
    for (const [k, v] of Object.entries(env.sourceResults)) {
      sourceStatusMap.set(k, v);
      if (!v.ok) errors.push(`${k}: ${v.error}`);
    }
    console.log(`[sync] Environment readings: ${env.readings.length}`, env.sourceResults);
    snapshot.env_readings.push(...env.readings);
    if (db && env.readings.length > 0) {
      await db.upsertRows('env_readings', env.readings, { chunkSize: 30 });
    }
  }

  // 5. Provincial news RSS
  if (sourceFilter === 'all' || sourceFilter === 'news') {
    console.log(`[sync] Fetching provincial government news RSS for ${province}...`);
    const news = await fetchProvincialNews(province, { limit: 30 });
    stats.checked += news.items.length;
    stats.inserted += news.items.length;
    sourceStatusMap.set(`${province}_news_rss`, news.sourceResult);
    if (!news.sourceResult.ok) errors.push(`${province}_news_rss: ${news.sourceResult.error}`);
    console.log(`[sync] News items: ${news.items.length}`);
    snapshot.news.push(...news.items.map(({ embedding, ...rest }) => rest));
    if (db && news.items.length > 0) {
      await db.upsertRows('gov_news', news.items, { chunkSize: 15 });
    }
  }

  // 6. Update data_sources status + log sync_runs
  const finishedAt = new Date().toISOString();
  if (db) {
    const sourceUpdates = sources
      .filter((s) => sourceStatusMap.has(s.id))
      .map((s) => {
        const res = sourceStatusMap.get(s.id);
        return {
          ...s,
          last_synced_at: finishedAt,
          last_status: res.ok ? (res.note ? 'skipped' : 'ok') : 'error',
          record_count: res.count ?? 0,
          updated_at: finishedAt,
        };
      });
    if (sourceUpdates.length > 0) {
      await db.upsertRows('data_sources', sourceUpdates, { chunkSize: 20 });
    }
    await db.insertRows('sync_runs', [
      {
        province_slug: province,
        source_id: null,
        trigger_type: process.env.GITHUB_ACTIONS ? 'github_actions' : 'cli',
        status: errors.length > 0 && stats.inserted === 0 && stats.skipped === 0 ? 'failed' : 'completed',
        items_checked: stats.checked,
        items_inserted: stats.inserted,
        items_updated: stats.updated,
        items_skipped: stats.skipped,
        error_message: errors.length > 0 ? errors.join('; ').slice(0, 1000) : null,
        started_at: startedAt,
        finished_at: finishedAt,
      },
    ]);
  }

  // 7. Export JSON snapshot (for GitHub Actions or offline inspection)
  if (exportSnapshot) {
    const snapDir = path.resolve(process.cwd(), 'data/snapshots');
    fs.mkdirSync(snapDir, { recursive: true });
    const outPath = path.join(snapDir, `${province}_latest.json`);
    fs.writeFileSync(
      outPath,
      JSON.stringify(
        {
          province,
          generated_at: finishedAt,
          stats,
          source_status: Object.fromEntries(sourceStatusMap.entries()),
          datasets_count: snapshot.datasets.length,
          datasets_preview: snapshot.datasets.slice(0, 25),
          env_readings: snapshot.env_readings,
          news: snapshot.news.slice(0, 20),
        },
        null,
        2
      )
    );
    console.log(`[sync] Exported snapshot to ${outPath}`);
  }

  console.log('[sync] DONE:', stats, errors.length ? `Warnings: ${errors.join(' | ')}` : '');
}

main().catch((err) => {
  console.error('[sync] FATAL:', err);
  process.exit(1);
});
