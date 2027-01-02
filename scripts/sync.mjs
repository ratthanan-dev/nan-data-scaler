#!/usr/bin/env node
/**
 * Incremental batch sync pipeline for Thai Open Government Data Hub.
 * Usage:
 *   node scripts/sync.mjs --province nan|north|active|all|chiangmai,chiangrai [--source all|phase1|ckan|env|news|geo|oversight|earthquake|traffy|budget|procurement|law|parliament|court|ccourt|coj|supreme|admincourt|tourism] [--full] [--hydrate-limit N] [--export-snapshot] [--snapshot-only]
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  PROVINCES,
  WAVE2_SLUGS,
  WAVE3_CENTRAL_SLUGS,
  WAVE4_ISAN_SLUGS,
  WAVE5_EAST_SLUGS,
  WAVE5_SOUTH_SLUGS,
  WAVE5_FINAL_SLUGS,
  getProvince,
  getActiveProvinces,
  getNorthActiveProvinces,
  getCentralActiveProvinces,
  getIsanActiveProvinces,
  getEastActiveProvinces,
  getSouthActiveProvinces,
  getProvinceDbRows,
  buildDefaultSources,
} from '../server/connectors/provinces.mjs';
import { fetchCkanDatasets } from '../server/connectors/ckan.mjs';
import { fetchEnvironmentReadingsBatch } from '../server/connectors/environment.mjs';
import { fetchProvincialNews } from '../server/connectors/news.mjs';
import { buildThaiGeoDataBatch } from '../server/connectors/thai_geo.mjs';
import { fetchEarthquakeBundle } from '../server/connectors/earthquakes.mjs';
import { fetchTraffyDataBatch } from '../server/connectors/traffy.mjs';
import { fetchOversightDataBatch } from '../server/connectors/oversight.mjs';
import { fetchNationalBudgetBundle } from '../server/connectors/national_budget.mjs';
import { fetchBmaProcurementBundle } from '../server/connectors/bma_procurement.mjs';
import { fetchOpenLawBundle } from '../server/connectors/open_law.mjs';
import { fetchPolitigraphBundle } from '../server/connectors/politigraph.mjs';
import { fetchConstitutionalCourtBundle } from '../server/connectors/constitutional_court.mjs';
import {
  fetchCojOpenDataBundle,
  fetchSupremeCourtBundle,
  fetchAdminCourtBundle,
} from '../server/connectors/thai_courts.mjs';
import { fetchMotsTourismBatch } from '../server/connectors/mots_tourism.mjs';
import { buildCgdEgpBundle } from '../server/connectors/cgd_egp.mjs';
import { buildAutoEgpTimeseriesBundle } from '../server/connectors/cgd_egp_auto.mjs';
import { fetchDopaPopulationBundle } from '../server/connectors/dopa_population.mjs';
import { fetchDbdContractorsBundle } from '../server/connectors/dbd_juristic.mjs';
import { fetchMophHdcBundle } from '../server/connectors/moph_hdc.mjs';
import { fetchMoeEducationBundle } from '../server/connectors/moe_education.mjs';
import { fetchRoadAccidentsBundle } from '../server/connectors/road_accidents.mjs';
import { computeNextFailureState, dispatchFailureAlerts } from '../server/lib/observability.mjs';

const args = process.argv.slice(2);
function getFlag(name, fallback = '') {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}
const hasFlag = (name) => args.includes(`--${name}`);

const provinceArg = getFlag('province', 'nan').trim().toLowerCase();
const sourceFilter = getFlag('source', 'all').trim().toLowerCase();
const egpDir = getFlag('egp-dir', '').trim();
const egpFiles = getFlag('egp-files', '').trim();
const egpUrls = getFlag('egp-urls', '').trim();
const egpManifest = getFlag('egp-manifest', '').trim();
const sourceSet = new Set(sourceFilter.split(',').map((s) => s.trim()).filter(Boolean));
const PHASE1_SOURCES = new Set(['budget', 'procurement', 'ocp', 'law', 'ratchakitcha', 'parliament', 'politigraph', 'court', 'ccourt', 'coj', 'supreme', 'admincourt', 'tourism', 'mots']);
const PHASE3_SOURCES = new Set(['dopa', 'population', 'dbd', 'hdc', 'health', 'moe', 'education', 'road', 'accident', 'egp-auto']);
const wantSource = (...names) =>
  sourceSet.has('all') ||
  (sourceSet.has('phase1') && names.some((n) => PHASE1_SOURCES.has(n))) ||
  (sourceSet.has('phase3') && names.some((n) => PHASE3_SOURCES.has(n))) ||
  names.some((n) => sourceSet.has(n));
const exportSnapshot = hasFlag('export-snapshot');
const snapshotOnly = hasFlag('snapshot-only');
const isFull = hasFlag('full');
const hydrateLimitFlag = Number(getFlag('hydrate-limit', '0'));
const defaultHydrateLimit = hydrateLimitFlag > 0 ? hydrateLimitFlag : isFull ? 140 : 30;

function resolveTargetSlugs(raw) {
  if (raw === 'north') return getNorthActiveProvinces().map((p) => p.slug);
  if (raw === 'central') return getCentralActiveProvinces().map((p) => p.slug);
  if (raw === 'isan' || raw === 'northeast' || raw === 'wave4') return [...WAVE4_ISAN_SLUGS];
  if (raw === 'east') return getEastActiveProvinces().map((p) => p.slug);
  if (raw === 'south') return getSouthActiveProvinces().map((p) => p.slug);
  if (raw === 'wave5' || raw === 'east-south') return [...WAVE5_FINAL_SLUGS];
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
  const runNationalPhase1 =
    wantSource('budget') ||
    wantSource('procurement', 'ocp') ||
    wantSource('law', 'ratchakitcha') ||
    wantSource('parliament', 'politigraph') ||
    wantSource('court', 'ccourt', 'coj', 'supreme', 'admincourt');
  const runExplicitEgp = sourceSet.has('egp') || sourceSet.has('cgd') || Boolean(egpDir) || Boolean(egpFiles);
  const statusSlugs =
    (runNationalPhase1 || runExplicitEgp) && !targetSlugs.includes('bangkok')
      ? [...targetSlugs, 'bangkok']
      : [...targetSlugs];

  const perProvinceSources = new Map(statusSlugs.map((slug) => [slug, buildDefaultSources(slug)]));
  const perProvinceStatus = new Map(statusSlugs.map((slug) => [slug, new Map()]));
  const perProvinceErrors = new Map(statusSlugs.map((slug) => [slug, []]));
  const perProvinceStats = new Map(statusSlugs.map((slug) => [slug, { checked: 0, inserted: 0, updated: 0, skipped: 0 }]));

  // 1. Seed provinces (DB column projection only!) & default sources once
  if (db) {
    console.log(`[sync] Upserting ${PROVINCES.length} provinces & default sources...`);
    await db.upsertRows('provinces', getProvinceDbRows(), { chunkSize: 30 });
    const allSources = statusSlugs.flatMap((slug) => perProvinceSources.get(slug));
    await db.upsertRows('data_sources', allSources, { chunkSize: 60 });
  }

  const snapshotByProvince = new Map(
    targetSlugs.map((slug) => [
      slug,
      { province: slug, generated_at: startedAt, datasets: [], resources: [], env_readings: [], news: [] },
    ])
  );

  // 2. Shared-fetch batch environmental telemetry (Air4Thai, Open-Meteo, ThaiWater levels/rain/dams, TMD, NASA FIRMS)
  if (wantSource('env')) {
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
        if (!wantSource('earthquake') && env.readings.some((r) => r.metric_type === 'earthquake')) {
          if (targetSlugs.length >= PROVINCES.length) {
            await db.deleteWhere('env_readings', 'metric_type=eq.earthquake');
          } else {
            const inList = targetSlugs.map((s) => `"${s}"`).join(',');
            await db.deleteWhere(
              'env_readings',
              `metric_type=eq.earthquake&province_slug=in.(${encodeURIComponent(inList)})`
            );
          }
        }
        await db.upsertRows('env_readings', env.readings, { chunkSize: 80 });
      }
    } catch (err) {
      globalErrors.push(`env_batch: ${err.message}`);
      console.error('[sync] Env batch error:', err.message);
    }
  }

  // 2a. Shared-fetch batch DOPA 928 districts / 7,436 subdistricts across all requested provinces
  if (wantSource('geo')) {
    console.log(`[sync] Batch-building DOPA district/subdistrict reference tables for ${targetSlugs.length} provinces...`);
    try {
      const geo = await buildThaiGeoDataBatch(targetSlugs);
      for (const ds of geo.datasets) {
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
      for (const r of geo.resources) {
        const slug = r.dataset_id.split(':')[0];
        snapshotByProvince.get(slug)?.resources.push(r);
      }
      for (const [sourceId, res] of Object.entries(geo.sourceResults)) {
        const matchedSlug = targetSlugs.find((slug) => sourceId.startsWith(`${slug}_`));
        if (matchedSlug) {
          perProvinceStatus.get(matchedSlug).set(sourceId, res);
          if (!res.ok) perProvinceErrors.get(matchedSlug).push(`${sourceId}: ${res.error}`);
        }
        if (!res.ok) globalErrors.push(`${sourceId}: ${res.error}`);
      }
      console.log(
        `[sync] Geo batch built: datasets=${geo.datasets.length} districts=${geo.totalDistricts} rows=${geo.tabularRecords.length}`
      );
      if (db && geo.datasets.length > 0) {
        await db.upsertRows('datasets', geo.datasets, { chunkSize: 30 });
      }
      if (db && geo.resources.length > 0) {
        await db.upsertRows('dataset_resources', geo.resources, { chunkSize: 30 });
      }
      if (db && geo.tabularRecords.length > 0) {
        await batchDeleteTabularRecords(db, geo.resources.map((r) => r.id), 25);
        await db.insertRows('tabular_records', geo.tabularRecords, { chunkSize: 200 });
      }
    } catch (err) {
      globalErrors.push(`geo_batch: ${err.message}`);
      console.error('[sync] Geo batch error:', err.message);
    }
  }

  // 2b. Shared-fetch real-time TMD Earthquakes (env_readings + 80-row dataset on Bangkok/national)
  if (wantSource('earthquake')) {
    console.log(`[sync] Batch-fetching real-time TMD earthquakes for ${targetSlugs.length} provinces...`);
    try {
      const eq = await fetchEarthquakeBundle(targetSlugs);
      for (const r of eq.readings) {
        const ps = perProvinceStats.get(r.province_slug);
        if (ps) {
          ps.checked++;
          ps.inserted++;
        }
        totalStats.checked++;
        totalStats.inserted++;
        snapshotByProvince.get(r.province_slug)?.env_readings.push(r);
      }
      for (const ds of eq.datasets) {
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
      for (const r of eq.resources) {
        const slug = r.dataset_id.split(':')[0];
        snapshotByProvince.get(slug)?.resources.push(r);
      }
      for (const [sourceId, res] of Object.entries(eq.sourceResults)) {
        const matchedSlug = targetSlugs.find((slug) => sourceId.startsWith(`${slug}_`));
        if (matchedSlug) {
          perProvinceStatus.get(matchedSlug).set(sourceId, res);
          if (!res.ok) perProvinceErrors.get(matchedSlug).push(`${sourceId}: ${res.error}`);
        }
        if (!res.ok) globalErrors.push(`${sourceId}: ${res.error}`);
      }
      console.log(
        `[sync] Earthquake batch fetched: events=${eq.eventCount} readings=${eq.readings.length} datasets=${eq.datasets.length} rows=${eq.tabularRecords.length}`
      );
      if (db && eq.eventCount > 0) {
        if (targetSlugs.length >= PROVINCES.length) {
          await db.deleteWhere('env_readings', 'metric_type=eq.earthquake');
        } else {
          const inList = targetSlugs.map((s) => `"${s}"`).join(',');
          await db.deleteWhere(
            'env_readings',
            `metric_type=eq.earthquake&province_slug=in.(${encodeURIComponent(inList)})`
          );
        }
        if (eq.readings.length > 0) {
          await db.upsertRows('env_readings', eq.readings, { chunkSize: 80 });
        }
      }
      if (db && eq.datasets.length > 0) {
        await db.upsertRows('datasets', eq.datasets, { chunkSize: 20 });
      }
      if (db && eq.resources.length > 0) {
        await db.upsertRows('dataset_resources', eq.resources, { chunkSize: 20 });
      }
      if (db && eq.tabularRecords.length > 0) {
        await batchDeleteTabularRecords(db, eq.resources.map((r) => r.id), 25);
        await db.insertRows('tabular_records', eq.tabularRecords, { chunkSize: 150 });
      }
    } catch (err) {
      globalErrors.push(`earthquake_batch: ${err.message}`);
      console.error('[sync] Earthquake batch error:', err.message);
    }
  }

  // 2c. Shared-fetch Traffy Fondue (Bangkok live + 77-province stats + Phuket + Songkhla/Hat Yai)
  if (wantSource('traffy')) {
    const traffyTargets = targetSlugs.filter((s) => s === 'bangkok' || s === 'phuket' || s === 'songkhla');
    if (traffyTargets.length > 0) {
      console.log(`[sync] Batch-fetching Traffy Fondue for [${traffyTargets.join(',')}]...`);
      try {
        const tf = await fetchTraffyDataBatch(traffyTargets);
        for (const ds of tf.datasets) {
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
        for (const r of tf.resources) {
          const slug = r.dataset_id.split(':')[0];
          snapshotByProvince.get(slug)?.resources.push(r);
        }
        for (const [sourceId, res] of Object.entries(tf.sourceResults)) {
          const matchedSlug = targetSlugs.find((slug) => sourceId.startsWith(`${slug}_`));
          if (matchedSlug) {
            perProvinceStatus.get(matchedSlug).set(sourceId, res);
            if (!res.ok) perProvinceErrors.get(matchedSlug).push(`${sourceId}: ${res.error}`);
          }
          if (!res.ok) globalErrors.push(`${sourceId}: ${res.error}`);
        }
        console.log(
          `[sync] Traffy batch fetched: datasets=${tf.datasets.length} resources=${tf.resources.length} rows=${tf.tabularRecords.length}`
        );
        if (db && tf.datasets.length > 0) {
          await db.upsertRows('datasets', tf.datasets, { chunkSize: 20 });
        }
        if (db && tf.resources.length > 0) {
          await db.upsertRows('dataset_resources', tf.resources, { chunkSize: 20 });
        }
        if (db && tf.tabularRecords.length > 0) {
          await batchDeleteTabularRecords(db, tf.resources.map((r) => r.id), 25);
          await db.insertRows('tabular_records', tf.tabularRecords, { chunkSize: 200 });
        }
      } catch (err) {
        globalErrors.push(`traffy_batch: ${err.message}`);
        console.error('[sync] Traffy batch error:', err.message);
      }
    }
  }

  // 2d. Shared-fetch batch NACC (ป.ป.ช.) & SAO (สตง.) oversight datasets, audit findings, and audited entity registries
  if (wantSource('oversight', 'sao', 'nacc')) {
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

  async function persistBundle(label, bundle) {
    const datasets = bundle.datasets || [];
    const resources = bundle.resources || [];
    const tabularRecords = bundle.tabularRecords || [];
    const newsItems = bundle.newsItems || [];
    const sourceResults = bundle.sourceResults || {};

    for (const ds of datasets) {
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
    for (const r of resources) {
      const slug = r.dataset_id.split(':')[0];
      snapshotByProvince.get(slug)?.resources.push(r);
    }
    for (const n of newsItems) {
      const { embedding, ...rest } = n;
      snapshotByProvince.get(n.province_slug)?.news.push(rest);
    }
    for (const [sourceId, res] of Object.entries(sourceResults)) {
      const matchedSlug = statusSlugs.find((slug) => sourceId.startsWith(`${slug}_`));
      if (matchedSlug) {
        perProvinceStatus.get(matchedSlug).set(sourceId, res);
        if (!res.ok) perProvinceErrors.get(matchedSlug).push(`${sourceId}: ${res.error || res.note}`);
      }
      if (!res.ok) globalErrors.push(`${sourceId}: ${res.error || res.note}`);
    }
    console.log(
      `[sync] ${label}: datasets=${datasets.length} resources=${resources.length} rows=${tabularRecords.length} news=${newsItems.length}`,
      bundle.summary ? JSON.stringify(bundle.summary) : ''
    );
    if (db && datasets.length > 0) {
      await db.upsertRows('datasets', datasets, { chunkSize: 30 });
    }
    if (db && resources.length > 0) {
      await db.upsertRows('dataset_resources', resources, { chunkSize: 30 });
    }
    if (db && tabularRecords.length > 0) {
      await batchDeleteTabularRecords(db, resources.map((r) => r.id), 25);
      await db.insertRows('tabular_records', tabularRecords, { chunkSize: 150 });
    }
    if (db && newsItems.length > 0) {
      await db.upsertRows('gov_news', newsItems, { chunkSize: 30 });
    }
  }

  // 2e. Phase 1: Thailand National Budget FY 2568–2570 (WeVis Open Budget)
  if (wantSource('budget')) {
    console.log('[sync] Fetching WeVis Thailand National Budget FY 2568–2570...');
    try {
      const budget = await fetchNationalBudgetBundle();
      await persistBundle('National Budget (WeVis)', budget);
    } catch (err) {
      globalErrors.push(`budget_batch: ${err.message}`);
      console.error('[sync] National budget error:', err.message);
    }
  }

  // 2f. Phase 1: BMA OCDS Procurement Bulk (Open Contracting Partnership Publication 158)
  if (wantSource('procurement', 'ocp')) {
    console.log('[sync] Streaming BMA OCDS Procurement (OCP Publication 158)...');
    try {
      const ocp = await fetchBmaProcurementBundle();
      await persistBundle('BMA Procurement (OCP)', ocp);
    } catch (err) {
      globalErrors.push(`procurement_batch: ${err.message}`);
      console.error('[sync] BMA procurement error:', err.message);
    }
  }

  // 2g. Phase 1: Royal Gazette 2026 & Krisdika 2025 (Open Law Data Thailand)
  if (wantSource('law', 'ratchakitcha')) {
    console.log('[sync] Fetching Royal Gazette 2026 & Krisdika 2025 (Open Law Data Thailand)...');
    try {
      const law = await fetchOpenLawBundle();
      await persistBundle('Open Law (Ratchakitcha/Krisdika)', law);
    } catch (err) {
      globalErrors.push(`law_batch: ${err.message}`);
      console.error('[sync] Open Law error:', err.message);
    }
  }

  // 2h. Phase 1: Thai Parliament Bills, Votes & Organizations (WeVis Politigraph GraphQL)
  if (wantSource('parliament', 'politigraph')) {
    console.log('[sync] Fetching WeVis Politigraph GraphQL data...');
    try {
      const pol = await fetchPolitigraphBundle();
      await persistBundle('Politigraph (Parliament)', pol);
    } catch (err) {
      globalErrors.push(`parliament_batch: ${err.message}`);
      console.error('[sync] Politigraph error:', err.message);
    }
  }

  // 2h-2. Constitutional Court Open Data (CKAN API: opendata.constitutionalcourt.or.th)
  if (wantSource('court', 'ccourt')) {
    console.log('[sync] Fetching Constitutional Court Open Data (opendata.constitutionalcourt.or.th)...');
    try {
      const ccourt = await fetchConstitutionalCourtBundle();
      await persistBundle('Constitutional Court (Open Data)', ccourt);
    } catch (err) {
      globalErrors.push(`court_batch: ${err.message}`);
      console.error('[sync] Constitutional Court error:', err.message);
    }
  }

  // 2h-3. Courts of Justice (COJ) Open Data (opendata.coj.go.th)
  if (wantSource('court', 'coj')) {
    console.log('[sync] Fetching Courts of Justice Open Data (opendata.coj.go.th)...');
    try {
      const coj = await fetchCojOpenDataBundle();
      await persistBundle('Courts of Justice (COJ Open Data)', coj);
    } catch (err) {
      globalErrors.push(`coj_batch: ${err.message}`);
      console.error('[sync] COJ Open Data error:', err.message);
    }
  }

  // 2h-4. Supreme Court of Thailand (ThaiLawOnline CC BY 4.0 + TSCC Criminal Corpus)
  if (wantSource('court', 'supreme')) {
    console.log('[sync] Fetching Supreme Court Open Datasets (ThaiLawOnline + TSCC)...');
    try {
      const supreme = await fetchSupremeCourtBundle();
      await persistBundle('Supreme Court (Landmark & TSCC)', supreme);
    } catch (err) {
      globalErrors.push(`supreme_batch: ${err.message}`);
      console.error('[sync] Supreme Court error:', err.message);
    }
  }

  // 2h-5. Administrative Courts (ACL Library: aclib.admincourt.go.th)
  if (wantSource('court', 'admincourt')) {
    console.log('[sync] Fetching Administrative Court case lessons & publications (aclib.admincourt.go.th)...');
    try {
      const adminCourt = await fetchAdminCourtBundle();
      await persistBundle('Administrative Court (ACL Library)', adminCourt);
    } catch (err) {
      globalErrors.push(`admincourt_batch: ${err.message}`);
      console.error('[sync] Administrative Court error:', err.message);
    }
  }

  // 2i. Phase 1: MOTS 77-Province Tourism Statistics (2019–2026)
  if (wantSource('tourism', 'mots')) {
    console.log(`[sync] Fetching MOTS 77-province tourism dataset for ${targetSlugs.length} provinces...`);
    try {
      const tour = await fetchMotsTourismBatch(targetSlugs);
      await persistBundle('MOTS Tourism', tour);
    } catch (err) {
      globalErrors.push(`tourism_batch: ${err.message}`);
      console.error('[sync] MOTS tourism error:', err.message);
    }
  }

  // 2j. Phase 2: CGD e-GP 77-Province Open Data CSV Batch (explicit opt-in only so CI stays green)
  if (sourceSet.has('egp') || sourceSet.has('cgd') || Boolean(egpDir) || Boolean(egpFiles)) {
    const inputPaths = [
      ...egpDir.split(',').map((s) => s.trim()).filter(Boolean),
      ...egpFiles.split(',').map((s) => s.trim()).filter(Boolean),
    ];
    if (inputPaths.length === 0) {
      globalErrors.push('egp_batch: --egp-dir or --egp-files is required when running --source egp');
      console.error('[sync] CGD e-GP skipped: pass --egp-dir <dir> or --egp-files <csv1,csv2>');
    } else {
      console.log(`[sync] Parsing CGD e-GP batch inputs=${JSON.stringify(inputPaths)} for ${targetSlugs.length} provinces...`);
      try {
        const existingMonthlyRows = db ? await db.fetchAllTabularRows({ datasetId: 'bangkok:egp:monthly_timeseries', maxRows: 200 }).catch(() => []) : [];
        const existingProvinceMonthlyRows = db ? await db.fetchAllTabularRows({ datasetId: 'bangkok:egp:provinces_monthly_timeseries', maxRows: 10000 }).catch(() => []) : [];
        const egpBundle = await buildCgdEgpBundle({ inputPaths, targetSlugs, existingMonthlyRows, existingProvinceMonthlyRows });
        await persistBundle('CGD e-GP 77-Province Procurement', egpBundle);
      } catch (err) {
        globalErrors.push(`egp_batch: ${err.message}`);
        console.error('[sync] CGD e-GP error:', err.message);
      }
    }
  }

  // 2k. Phase 3: Automated e-GP discovery / multi-month URL ingestion
  if (wantSource('egp-auto') || Boolean(egpUrls) || Boolean(egpManifest)) {
    console.log('[sync] Running automated e-GP discovery / time-series sync...');
    try {
      const urls = [...egpUrls.split(',').map((s) => s.trim()).filter(Boolean)];
      const existingMonthlyRows = db ? await db.fetchAllTabularRows({ datasetId: 'bangkok:egp:monthly_timeseries', maxRows: 200 }).catch(() => []) : [];
      const existingProvinceMonthlyRows = db ? await db.fetchAllTabularRows({ datasetId: 'bangkok:egp:provinces_monthly_timeseries', maxRows: 10000 }).catch(() => []) : [];
      const egpAuto = await buildAutoEgpTimeseriesBundle({
        batchUrls: urls,
        manifestPath: egpManifest,
        targetSlugs,
        existingMonthlyRows,
        existingProvinceMonthlyRows,
      });
      await persistBundle('CGD e-GP Automated Pipeline', egpAuto);
    } catch (err) {
      globalErrors.push(`egp_auto: ${err.message}`);
      console.error('[sync] e-GP auto error:', err.message);
    }
  }

  // 2l. Phase 3: DOPA Civil Registration Population (77 provinces + district/subdistrict)
  if (wantSource('dopa', 'population')) {
    console.log(`[sync] Fetching DOPA population registry for ${targetSlugs.length} provinces...`);
    try {
      const dopa = await fetchDopaPopulationBundle(targetSlugs);
      await persistBundle('DOPA Population', dopa);
    } catch (err) {
      globalErrors.push(`dopa_population: ${err.message}`);
      console.error('[sync] DOPA population error:', err.message);
    }
  }

  // 2m. Phase 3: DBD Open Data Juristic Persons (linked to top e-GP/BMA contractors)
  if (wantSource('dbd')) {
    console.log('[sync] Fetching DBD juristic person profiles for top e-GP/BMA contractors...');
    try {
      let contractorRows = [];
      if (db) {
        const [egpCo, bmaSup] = await Promise.all([
          db.queryTabularRecords({ datasetId: 'bangkok:egp:top_contractors', limit: 60 }).catch(() => ({ items: [] })),
          db.queryTabularRecords({ datasetId: 'bangkok:ocp:bma_procurement_top_suppliers', limit: 30 }).catch(() => ({ items: [] })),
        ]);
        contractorRows = [...(egpCo.items || []), ...(bmaSup.items || [])];
      }
      const dbd = await fetchDbdContractorsBundle({ contractorRows, limit: 60 });
      await persistBundle('DBD Juristic Registry', dbd);
    } catch (err) {
      globalErrors.push(`dbd_juristic: ${err.message}`);
      console.error('[sync] DBD error:', err.message);
    }
  }

  // 2n. Phase 3: MOPH HDC Public Health Indicators
  if (wantSource('hdc', 'health')) {
    console.log(`[sync] Fetching MOPH HDC public health indicators for ${targetSlugs.length} provinces...`);
    try {
      const hdc = await fetchMophHdcBundle(targetSlugs);
      await persistBundle('MOPH HDC Health', hdc);
    } catch (err) {
      globalErrors.push(`moph_hdc: ${err.message}`);
      console.error('[sync] MOPH HDC error:', err.message);
    }
  }

  // 2o. Phase 3: MOE Education Open API
  if (wantSource('moe', 'education')) {
    console.log('[sync] Fetching MOE education statistics...');
    try {
      const moe = await fetchMoeEducationBundle();
      await persistBundle('MOE Education', moe);
    } catch (err) {
      globalErrors.push(`moe_education: ${err.message}`);
      console.error('[sync] MOE education error:', err.message);
    }
  }

  // 2p. Phase 3: DDC 3-Base / ThaiRSC Road Accident Statistics
  if (wantSource('road', 'accident')) {
    console.log('[sync] Fetching DDC 3-base / ThaiRSC road accident fatalities...');
    try {
      const road = await fetchRoadAccidentsBundle();
      await persistBundle('DDC/ThaiRSC Road Accidents', road);
    } catch (err) {
      globalErrors.push(`road_accidents: ${err.message}`);
      console.error('[sync] Road accidents error:', err.message);
    }
  }

  const allSourceUpdates = [];
  const allSyncRuns = [];

  // 3. Per-province CKAN catalog (CSV + XLSX + JSON) and News RSS
  for (const province of targetSlugs) {
    const pStart = new Date().toISOString();
    const pStats = perProvinceStats.get(province);
    const pStatus = perProvinceStatus.get(province);
    const pErrors = perProvinceErrors.get(province);
    const snap = snapshotByProvince.get(province);

    // 3b. CKAN GD Catalog (paginated up to 1000 + incremental + CSV/XLSX/JSON hydration)
    if (wantSource('ckan')) {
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
    if (wantSource('news')) {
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
      if (sourceUpdates.length > 0) allSourceUpdates.push(...sourceUpdates);
      allSyncRuns.push({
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
      });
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

  if (db) {
    const finishedAtExtra = new Date().toISOString();
    for (const slug of statusSlugs) {
      if (targetSlugs.includes(slug)) continue;
      const pStatus = perProvinceStatus.get(slug);
      const sourceUpdates = perProvinceSources
        .get(slug)
        .filter((s) => pStatus.has(s.id))
        .map((s) => {
          const res = pStatus.get(s.id);
          return {
            ...s,
            last_synced_at: finishedAtExtra,
            last_status: res.ok ? (res.note ? 'skipped' : 'ok') : 'error',
            record_count: res.count ?? 0,
            updated_at: finishedAtExtra,
          };
        });
      if (sourceUpdates.length > 0) allSourceUpdates.push(...sourceUpdates);
    }
    if (allSourceUpdates.length > 0) {
      console.log(`[sync] Batch-updating ${allSourceUpdates.length} data_sources statuses with observability tracking...`);
      let prevById = new Map();
      try {
        const existing = await db.adminPostgrest('data_sources?select=id,consecutive_failures&limit=2000', { method: 'GET' });
        if (Array.isArray(existing)) {
          prevById = new Map(existing.map((r) => [r.id, r]));
        }
      } catch {
        // Pre-migration schema without consecutive_failures column
      }

      const threshold = Number(process.env.ALERT_FAILURE_THRESHOLD || 3);
      const alertCandidates = [];
      const enrichedUpdates = allSourceUpdates.map((u) => {
        const prev = prevById.get(u.id);
        const resLike = {
          ok: u.last_status !== 'error',
          note: u.last_status === 'skipped' ? 'skipped' : '',
          error: u.last_status === 'error' ? 'connector sync error' : '',
        };
        const nextState = computeNextFailureState(prev, resLike, u.last_synced_at);
        if (nextState.consecutive_failures >= threshold) {
          alertCandidates.push({
            source_id: u.id,
            id: u.id,
            province_slug: u.province_slug,
            consecutive_failures: nextState.consecutive_failures,
            last_error: nextState.last_error || '',
            severity: 'critical',
            status: 'open',
          });
        }
        return {
          ...u,
          consecutive_failures: nextState.consecutive_failures,
          last_error: nextState.last_error,
        };
      });

      try {
        await db.upsertRows('data_sources', enrichedUpdates, { chunkSize: 60 });
      } catch {
        // Graceful fallback if observability migration has not yet been applied
        await db.upsertRows('data_sources', allSourceUpdates, { chunkSize: 60 });
      }

      if (alertCandidates.length > 0) {
        const dispatch = await dispatchFailureAlerts(alertCandidates, { threshold });
        try {
          await db.insertRows(
            'connector_alerts',
            alertCandidates.map((a) => ({
              source_id: a.source_id,
              province_slug: a.province_slug,
              consecutive_failures: a.consecutive_failures,
              last_error: a.last_error,
              severity: a.severity,
              status: 'open',
              notified_channels: dispatch.channels || [],
            })),
            { chunkSize: 30 }
          );
        } catch {
          // connector_alerts table not migrated yet
        }
      }
    }
    if (allSyncRuns.length > 0) {
      console.log(`[sync] Batch-inserting ${allSyncRuns.length} sync_runs logs...`);
      await db.insertRows('sync_runs', allSyncRuns, { chunkSize: 80 });
    }
  }

  console.log('[sync] DONE:', totalStats, globalErrors.length ? `Warnings(${globalErrors.length}): ${globalErrors.slice(0, 5).join(' | ')}` : '');
}

main().catch((err) => {
  console.error('[sync] FATAL:', err);
  process.exit(1);
});
