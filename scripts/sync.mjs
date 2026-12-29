#!/usr/bin/env node
/**
 * Incremental batch sync pipeline for Thai Open Government Data Hub.
 * Usage:
 *   node scripts/sync.mjs --province nan|north|active|all|chiangmai,chiangrai [--source all|ckan|env|news|geo] [--full] [--hydrate-limit N] [--export-snapshot] [--snapshot-only]
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  PROVINCES,
  WAVE2_SLUGS,
  WAVE3_CENTRAL_SLUGS,
  WAVE4_ISAN_SLUGS,
  getProvince,
  getActiveProvinces,
  getNorthActiveProvinces,
  getCentralActiveProvinces,
  getIsanActiveProvinces,
  getProvinceDbRows,
  buildDefaultSources,
} from '../server/connectors/provinces.mjs';
import { fetchCkanDatasets } from '../server/connectors/ckan.mjs';
import { fetchEnvironmentReadingsBatch } from '../server/connectors/environment.mjs';
import { fetchProvincialNews } from '../server/connectors/news.mjs';
import { buildNanReferenceData } from '../server/connectors/nan_geo.mjs';
import { buildBangkokCivicData } from '../server/connectors/bangkok_civic.mjs';
import { fetchOversightDataBatch } from '../server/connectors/oversight.mjs';

const args = process.argv.slice(2);
function getFlag(name, fallback = '') {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}
const hasFlag = (name) => args.includes(`--${name}`);

const provinceArg = getFlag('province', 'nan').trim().toLowerCase();
const sourceFilter = getFlag('source', 'all').trim().toLowerCase();
const exportSnapshot = hasFlag('export-snapshot');
const snapshotOnly = hasFlag('snapshot-only');
const isFull = hasFlag('full');
const hydrateLimitFlag = Number(getFlag('hydrate-limit', '0'));
const defaultHydrateLimit = hydrateLimitFlag > 0 ? hydrateLimitFlag : isFull ? 140 : 30;

function resolveTargetSlugs(raw) {
  if (raw === 'north') return getNorthActiveProvinces().map((p) => p.slug);
  if (raw === 'central') return getCentralActiveProvinces().map((p) => p.slug);
  if (raw === 'isan' || raw === 'northeast' || raw === 'wave4') return [...WAVE4_ISAN_SLUGS];
  if (raw === 'wave2') return [...WAVE2_SLUGS];
  if (raw === 'wave3' || raw === 'central-new') return [...WAVE3_CENTRAL_SLUGS];
  if (raw === 'active' || raw === 'all') return getActiveProvinces().map((p) => p.slug);
  const validSet = new Set(PROVINCES.map((p) => p.slug));
  const parts = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && validSet.has(s));
  return parts.length > 0 ? [...new Set(parts)] : ['nan'];
}

async function loadDbIfNeeded() {
  if (snapshotOnly) return null;
  return import('../server/lib/db.mjs');
}

async function batchDeleteTabularRecords(db, resourceIds, chunkSize = 25) {
  const uniqueIds = [...new Set(resourceIds.filter(Boolean))];
  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    const chunk = uniqueIds.slice(i, i + chunkSize);
    const inList = chunk.map((id) => `"${id.replace(/"/g, '\\"')}"`).join(',');
    await db.deleteWhere('tabular_records', `resource_id=in.(${encodeURIComponent(inList)})`);
  }
}

async function main() {
  const targetSlugs = resolveTargetSlugs(provinceArg);
  const startedAt = new Date().toISOString();
  console.log(
    `[sync] Starting sync for provinces=[${targetSlugs.join(',')}] source="${sourceFilter}" full=${isFull} hydrateLimit=${defaultHydrateLimit} snapshotOnly=${snapshotOnly}`
  );

  const db = await loadDbIfNeeded();
  const totalStats = { checked: 0, inserted: 0, updated: 0, skipped: 0, hydratedResources: 0 };
  const globalErrors = [];

  // Map province -> source statuses & stats for clean per-province logging
  const perProvinceSources = new Map(targetSlugs.map((slug) => [slug, buildDefaultSources(slug)]));
  const perProvinceStatus = new Map(targetSlugs.map((slug) => [slug, new Map()]));
  const perProvinceErrors = new Map(targetSlugs.map((slug) => [slug, []]));
  const perProvinceStats = new Map(targetSlugs.map((slug) => [slug, { checked: 0, inserted: 0, updated: 0, skipped: 0 }]));

  // 1. Seed provinces (DB column projection only!) & default sources once
  if (db) {
    console.log(`[sync] Upserting ${PROVINCES.length} provinces & default sources...`);
    await db.upsertRows('provinces', getProvinceDbRows(), { chunkSize: 30 });
    const allSources = targetSlugs.flatMap((slug) => perProvinceSources.get(slug));
    await db.upsertRows('data_sources', allSources, { chunkSize: 60 });
  }

  const snapshotByProvince = new Map(
    targetSlugs.map((slug) => [
      slug,
      { province: slug, generated_at: startedAt, datasets: [], resources: [], env_readings: [], news: [] },
    ])
  );

  // 2. Shared-fetch batch environmental telemetry (Air4Thai, Open-Meteo, ThaiWater levels/rain/dams, TMD, NASA FIRMS)
  if (sourceFilter === 'all' || sourceFilter === 'env') {
    console.log(`[sync] Batch-fetching live environmental + hotspot + dam telemetry for ${targetSlugs.length} provinces...`);
    try {
      const env = await fetchEnvironmentReadingsBatch(targetSlugs);
      for (const r of env.readings) {
        const ps = perProvinceStats.get(r.province_slug);
        if (ps) {
          ps.checked++;
          ps.inserted++;
        }
        totalStats.checked++;
        totalStats.inserted++;
        snapshotByProvince.get(r.province_slug)?.env_readings.push(r);
      }
      for (const [sourceId, res] of Object.entries(env.sourceResults)) {
        const matchedSlug = targetSlugs.find((slug) => sourceId.startsWith(`${slug}_`));
        if (matchedSlug) {
          perProvinceStatus.get(matchedSlug).set(sourceId, res);
          if (!res.ok) perProvinceErrors.get(matchedSlug).push(`${sourceId}: ${res.error}`);
        }
        if (!res.ok) globalErrors.push(`${sourceId}: ${res.error}`);
      }
      console.log(`[sync] Env batch fetched: totalReadings=${env.readings.length}`);
      if (db && env.readings.length > 0) {
        await db.upsertRows('env_readings', env.readings, { chunkSize: 80 });
      }
    } catch (err) {
      globalErrors.push(`env_batch: ${err.message}`);
      console.error('[sync] Env batch error:', err.message);
    }
  }

  // 2b. Shared-fetch batch NACC (ป.ป.ช.) & SAO (สตง.) oversight datasets, audit findings, and audited entity registries
  if (sourceFilter === 'all' || sourceFilter === 'oversight' || sourceFilter === 'sao' || sourceFilter === 'nacc') {
    console.log(`[sync] Batch-fetching SAO (สตง.) & NACC (ป.ป.ช.) oversight data for ${targetSlugs.length} provinces...`);
    try {
      const ov = await fetchOversightDataBatch(targetSlugs);
      for (const ds of ov.datasets) {
        const ps = perProvinceStats.get(ds.province_slug);
        if (ps) {
          ps.checked++;
          ps.inserted++;
        }
        totalStats.checked++;
        totalStats.inserted++;
        const { embedding, ...rest } = ds;
        snapshotByProvince.get(ds.province_slug)?.datasets.push(rest);
      }
      for (const r of ov.resources) {
        const slug = r.dataset_id.split(':')[0];
        snapshotByProvince.get(slug)?.resources.push(r);
      }
      for (const n of ov.newsItems) {
        const { embedding, ...rest } = n;
        snapshotByProvince.get(n.province_slug)?.news.push(rest);
      }
      for (const [sourceId, res] of Object.entries(ov.sourceResults)) {
        const matchedSlug = targetSlugs.find((slug) => sourceId.startsWith(`${slug}_`));
        if (matchedSlug) {
          perProvinceStatus.get(matchedSlug).set(sourceId, res);
          if (!res.ok) perProvinceErrors.get(matchedSlug).push(`${sourceId}: ${res.error || res.note}`);
        }
        if (!res.ok) globalErrors.push(`${sourceId}: ${res.error || res.note}`);
      }
      console.log(
        `[sync] Oversight batch fetched: datasets=${ov.datasets.length} resources=${ov.resources.length} rows=${ov.tabularRecords.length} news=${ov.newsItems.length}`
      );
      if (db && ov.datasets.length > 0) {
        await db.upsertRows('datasets', ov.datasets, { chunkSize: 30 });
      }
      if (db && ov.resources.length > 0) {
        await db.upsertRows('dataset_resources', ov.resources, { chunkSize: 30 });
      }
      if (db && ov.tabularRecords.length > 0) {
        await batchDeleteTabularRecords(db, ov.resources.map((r) => r.id), 25);
        await db.insertRows('tabular_records', ov.tabularRecords, { chunkSize: 200 });
      }
      if (db && ov.newsItems.length > 0) {
        await db.upsertRows('gov_news', ov.newsItems, { chunkSize: 30 });
      }
    } catch (err) {
      globalErrors.push(`oversight_batch: ${err.message}`);
      console.error('[sync] Oversight batch error:', err.message);
    }
  }

  // 3. Per-province geo reference, CKAN catalog (CSV + XLSX + JSON), and News RSS
  for (const province of targetSlugs) {
    const pStart = new Date().toISOString();
    const pStats = perProvinceStats.get(province);
    const pStatus = perProvinceStatus.get(province);
    const pErrors = perProvinceErrors.get(province);
    const snap = snapshotByProvince.get(province);

    // 3a. Administrative reference & civic datasets (Nan 15 DOPA districts / Bangkok 50 districts + Traffy Fondue)
    if (province === 'nan' && (sourceFilter === 'all' || sourceFilter === 'geo')) {
      try {
        console.log('[sync][nan] Building Nan 15 DOPA districts reference table...');
        const geo = await buildNanReferenceData();
        pStats.checked += 1;
        pStats.inserted += geo.datasets.length;
        totalStats.checked += 1;
        totalStats.inserted += geo.datasets.length;
        pStatus.set('nan_civic_geo', geo.sourceResult);
        snap.datasets.push(...geo.datasets.map(({ embedding, ...rest }) => rest));
        snap.resources.push(...geo.resources);
        if (db) {
          await db.upsertRows('datasets', geo.datasets, { chunkSize: 20 });
          await db.upsertRows('dataset_resources', geo.resources, { chunkSize: 20 });
          await batchDeleteTabularRecords(db, geo.resources.map((r) => r.id), 25);
          await db.insertRows('tabular_records', geo.tabularRecords, { chunkSize: 100 });
        }
      } catch (err) {
        pErrors.push(`nan_civic_geo: ${err.message}`);
        globalErrors.push(`nan_civic_geo: ${err.message}`);
      }
    }

    if (province === 'bangkok' && (sourceFilter === 'all' || sourceFilter === 'geo' || sourceFilter === 'traffy')) {
      try {
        console.log('[sync][bangkok] Building Bangkok 50 districts + Traffy Fondue live civic reports...');
        const bkk = await buildBangkokCivicData();
        pStats.checked += bkk.datasets.length;
        pStats.inserted += bkk.datasets.length;
        totalStats.checked += bkk.datasets.length;
        totalStats.inserted += bkk.datasets.length;
        for (const [k, v] of Object.entries(bkk.sourceResults)) {
          pStatus.set(k, v);
          if (!v.ok) {
            pErrors.push(`${k}: ${v.error}`);
            globalErrors.push(`${k}: ${v.error}`);
          }
        }
        console.log(
          `[sync][bangkok] Civic built: datasets=${bkk.datasets.length} resources=${bkk.resources.length} rows=${bkk.tabularRecords.length}`
        );
        snap.datasets.push(...bkk.datasets.map(({ embedding, ...rest }) => rest));
        snap.resources.push(...bkk.resources);
        if (db && bkk.datasets.length > 0) {
          await db.upsertRows('datasets', bkk.datasets, { chunkSize: 20 });
          await db.upsertRows('dataset_resources', bkk.resources, { chunkSize: 20 });
          await batchDeleteTabularRecords(db, bkk.resources.map((r) => r.id), 25);
          await db.insertRows('tabular_records', bkk.tabularRecords, { chunkSize: 150 });
        }
      } catch (err) {
        pErrors.push(`bangkok_civic: ${err.message}`);
        globalErrors.push(`bangkok_civic: ${err.message}`);
      }
    }

    // 3b. CKAN GD Catalog (paginated up to 1000 + incremental + CSV/XLSX/JSON hydration)
    if (sourceFilter === 'all' || sourceFilter === 'ckan') {
      try {
        const existingHashes = new Map();
        if (db && !isFull) {
          try {
            const existing = await db.adminPostgrest(
              `datasets?select=id,content_hash&province_slug=eq.${encodeURIComponent(province)}&limit=1000`,
              { method: 'GET' }
            );
            if (Array.isArray(existing)) {
              for (const row of existing) existingHashes.set(row.id, row.content_hash);
            }
          } catch (err) {
            console.warn(`[sync][${province}] Could not load existing hashes:`, err.message);
          }
        }
        console.log(`[sync][${province}] Fetching ${getProvince(province).gdcatalog_url} (existingHashes=${existingHashes.size})...`);
        const ckan = await fetchCkanDatasets(province, {
          maxDatasets: 1000,
          hydrateLimit: defaultHydrateLimit,
          existingHashes,
        });
        for (const k of ['checked', 'inserted', 'updated', 'skipped']) {
          pStats[k] += ckan.stats[k] || 0;
          totalStats[k] += ckan.stats[k] || 0;
        }
        totalStats.hydratedResources += ckan.stats.hydratedResources || 0;
        for (const [k, v] of Object.entries(ckan.sourceResults)) {
          pStatus.set(k, v);
          if (!v.ok) {
            pErrors.push(`${k}: ${v.error}`);
            globalErrors.push(`${k}: ${v.error}`);
          }
        }
        console.log(
          `[sync][${province}] CKAN: checked=${ckan.stats.checked} ins=${ckan.stats.inserted} upd=${ckan.stats.updated} skip=${ckan.stats.skipped} res=${ckan.resources.length} rows=${ckan.tabularRecords.length} hydrated=${JSON.stringify(ckan.stats.hydratedByFormat || {})}`
        );

        snap.datasets.push(...ckan.datasets.map(({ embedding, ...rest }) => rest));
        snap.resources.push(...ckan.resources);

        if (db && ckan.datasets.length > 0) {
          await db.upsertRows('datasets', ckan.datasets, { chunkSize: 80 });
        }
        if (db && ckan.resources.length > 0) {
          await db.upsertRows('dataset_resources', ckan.resources, { chunkSize: 150 });
        }
        if (db && ckan.tabularRecords.length > 0) {
          const resourceIds = ckan.tabularRecords.map((r) => r.resource_id);
          await batchDeleteTabularRecords(db, resourceIds, 25);
          await db.insertRows('tabular_records', ckan.tabularRecords, { chunkSize: 200 });
        }
      } catch (err) {
        console.error(`[sync][${province}] CKAN failed:`, err.message);
        pErrors.push(`${province}_gdcatalog: ${err.message}`);
        globalErrors.push(`${province}_gdcatalog: ${err.message}`);
        pStatus.set(`${province}_gdcatalog`, { ok: false, count: 0, error: err.message });
      }
    }

    // 3c. Provincial news RSS
    if (sourceFilter === 'all' || sourceFilter === 'news') {
      try {
        console.log(`[sync][${province}] Fetching news RSS...`);
        const news = await fetchProvincialNews(province, { limit: 25 });
        pStats.checked += news.items.length;
        pStats.inserted += news.items.length;
        totalStats.checked += news.items.length;
        totalStats.inserted += news.items.length;
        pStatus.set(`${province}_news_rss`, news.sourceResult);
        if (!news.sourceResult.ok) {
          pErrors.push(`${province}_news_rss: ${news.sourceResult.error}`);
          globalErrors.push(`${province}_news_rss: ${news.sourceResult.error}`);
        }
        console.log(`[sync][${province}] News items: ${news.items.length}`);
        snap.news.push(...news.items.map(({ embedding, ...rest }) => rest));
        if (db && news.items.length > 0) {
          await db.upsertRows('gov_news', news.items, { chunkSize: 30 });
        }
      } catch (err) {
        pErrors.push(`${province}_news_rss: ${err.message}`);
        globalErrors.push(`${province}_news_rss: ${err.message}`);
      }
      if (targetSlugs.length > 1 && province !== targetSlugs[targetSlugs.length - 1]) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    }

    const finishedAt = new Date().toISOString();
    if (db) {
      const sourceUpdates = perProvinceSources
        .get(province)
        .filter((s) => pStatus.has(s.id))
        .map((s) => {
          const res = pStatus.get(s.id);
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
          status: pErrors.length > 0 && pStats.inserted === 0 && pStats.skipped === 0 ? 'failed' : 'completed',
          items_checked: pStats.checked,
          items_inserted: pStats.inserted,
          items_updated: pStats.updated,
          items_skipped: pStats.skipped,
          error_message: pErrors.length > 0 ? pErrors.join('; ').slice(0, 1000) : null,
          started_at: pStart,
          finished_at: finishedAt,
        },
      ]);
    }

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
            stats: pStats,
            source_status: Object.fromEntries(pStatus.entries()),
            datasets_count: snap.datasets.length,
            datasets_preview: snap.datasets.slice(0, 25),
            env_readings: snap.env_readings,
            news: snap.news.slice(0, 20),
          },
          null,
          2
        )
      );
      console.log(`[sync][${province}] Exported snapshot to ${outPath}`);
    }
  }

  console.log('[sync] DONE:', totalStats, globalErrors.length ? `Warnings(${globalErrors.length}): ${globalErrors.slice(0, 5).join(' | ')}` : '');
}

main().catch((err) => {
  console.error('[sync] FATAL:', err);
  process.exit(1);
});
