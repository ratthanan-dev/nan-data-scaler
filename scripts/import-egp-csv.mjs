#!/usr/bin/env node
/**
 * Standalone CGD e-GP 77-Province Open Data CSV Batch Importer.
 *
 * Usage:
 *   node scripts/import-egp-csv.mjs --dir <dir1[,dir2]> [--files <f1,f2>] [--province all|nan,chiangmai] [--dry-run]
 *   node scripts/import-egp-csv.mjs --help
 *
 * Detects CSV role strictly from pipe-delimited header columns (safe against CGD filename swaps)
 * and automatically corrects CGD's swapped latitude/longitude coordinates.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PROVINCES, getActiveProvinces, getProvinceDbRows, buildDefaultSources } from '../server/connectors/provinces.mjs';
import { buildCgdEgpBundle } from '../server/connectors/cgd_egp.mjs';
import { buildAutoEgpTimeseriesBundle } from '../server/connectors/cgd_egp_auto.mjs';

const args = process.argv.slice(2);
function getFlag(name, fallback = '') {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}
const hasFlag = (name) => args.includes(`--${name}`);

if (hasFlag('help') || hasFlag('h')) {
  console.log(`CGD e-GP 77-Province Batch CSV Importer (Thai Open Government Data Hub)

Usage:
  node scripts/import-egp-csv.mjs --dir <path1[,path2]> [--files <file1,file2>] [--province all|nan,chiangmai] [--dry-run]

Options:
  --dir <paths>        Comma-separated folder(s) containing CGD e-GP pipe-delimited CSV or ZIP files
  --files <paths>      Comma-separated CSV or ZIP file paths
  --province <slugs>   "all" (default, 77 provinces) or comma-separated province slugs
  --dry-run            Parse and print verification summary without writing to database
  --help, -h           Show this help message

Notes:
  - Header-based role detection handles CGD's swapped filenames (#3 vs #4) automatically.
  - Auto-corrects CGD's swapped latitude/longitude columns in construction GPS CSV.
  - Deduplicates project budgets by เลขที่โครงการ and contracts by (เลขที่โครงการ, เลขคุมสัญญาบน_EGP).
`);
  process.exit(0);
}

const dirArg = getFlag('dir', '').trim();
const dirRootArg = getFlag('dir-root', '').trim();
const filesArg = getFlag('files', '').trim();
const urlsArg = getFlag('urls', '').trim();
const provinceArg = getFlag('province', 'all').trim().toLowerCase();
const dryRun = hasFlag('dry-run');
const mergeExisting = hasFlag('merge-existing') || !hasFlag('no-merge');

const inputPaths = [
  ...dirArg.split(',').map((s) => s.trim()).filter(Boolean),
  ...filesArg.split(',').map((s) => s.trim()).filter(Boolean),
];
const remoteUrls = urlsArg.split(',').map((s) => s.trim()).filter(Boolean);

if (dirRootArg && fs.existsSync(dirRootArg)) {
  const entries = fs.readdirSync(dirRootArg, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const d of entries) {
    inputPaths.push(path.join(dirRootArg, d.name));
  }
}

if (inputPaths.length === 0 && remoteUrls.length === 0) {
  console.error('[import-egp-csv] Error: please provide --dir, --dir-root, --files, and/or --urls. Run with --help for usage.');
  process.exit(1);
}

function resolveSlugs(raw) {
  if (!raw || raw === 'all' || raw === 'active') return getActiveProvinces().map((p) => p.slug);
  const valid = new Set(PROVINCES.map((p) => p.slug));
  const picked = raw.split(',').map((s) => s.trim()).filter((s) => valid.has(s));
  return picked.length > 0 ? [...new Set(picked)] : ['nan'];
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
  const startedAt = new Date().toISOString();
  const targetSlugs = resolveSlugs(provinceArg);
  console.log(`[import-egp-csv] Parsing inputs=${JSON.stringify(inputPaths)} provinces=${targetSlugs.length} dryRun=${dryRun}`);

  const db = dryRun ? null : await import('../server/lib/db.mjs');
  let existingMonthlyRows = [];
  let existingProvinceMonthlyRows = [];
  if (db && mergeExisting) {
    try {
      const [mRes, pmRes] = await Promise.all([
        db.fetchAllTabularRows({ datasetId: 'bangkok:egp:monthly_timeseries', maxRows: 200 }),
        db.fetchAllTabularRows({ datasetId: 'bangkok:egp:provinces_monthly_timeseries', maxRows: 10000 }),
      ]);
      existingMonthlyRows = mRes || [];
      existingProvinceMonthlyRows = pmRes || [];
      console.log(`[import-egp-csv] Loaded existing time-series: monthly=${existingMonthlyRows.length} provMonthly=${existingProvinceMonthlyRows.length}`);
    } catch {
      console.log('[import-egp-csv] No prior e-GP time-series found — starting fresh.');
    }
  }

  const bundle =
    remoteUrls.length > 0 && inputPaths.length === 0
      ? await buildAutoEgpTimeseriesBundle({
          batchUrls: remoteUrls,
          targetSlugs,
          existingMonthlyRows,
          existingProvinceMonthlyRows,
        })
      : await buildCgdEgpBundle({
          inputPaths,
          targetSlugs,
          existingMonthlyRows,
          existingProvinceMonthlyRows,
        });
  console.log('[import-egp-csv] Summary:', JSON.stringify(bundle.summary, null, 2));

  if (dryRun) {
    console.log('[import-egp-csv] Dry run complete — no database writes performed.');
    return;
  }
  const statusSlugs =
    targetSlugs.includes('bangkok') || targetSlugs.length >= PROVINCES.length
      ? [...new Set(targetSlugs)]
      : [...new Set([...targetSlugs, 'bangkok'])];

  console.log(`[import-egp-csv] Upserting ${PROVINCES.length} provinces & ${statusSlugs.length} e-GP data sources...`);
  await db.upsertRows('provinces', getProvinceDbRows(), { chunkSize: 30 });
  const egpSources = statusSlugs.flatMap((slug) =>
    buildDefaultSources(slug).filter((s) => s.id === `${slug}_govspending`)
  );
  await db.upsertRows('data_sources', egpSources, { chunkSize: 60 });

  console.log(`[import-egp-csv] Upserting ${bundle.datasets.length} datasets...`);
  await db.upsertRows('datasets', bundle.datasets, { chunkSize: 25 });

  console.log(`[import-egp-csv] Upserting ${bundle.resources.length} dataset_resources...`);
  await db.upsertRows('dataset_resources', bundle.resources, { chunkSize: 25 });

  console.log(`[import-egp-csv] Replacing ${bundle.tabularRecords.length} tabular_records...`);
  await batchDeleteTabularRecords(db, bundle.resources.map((r) => r.id), 25);
  await db.insertRows('tabular_records', bundle.tabularRecords, { chunkSize: 150 });

  const finishedAt = new Date().toISOString();
  const sourceUpdates = egpSources
    .filter((s) => bundle.sourceResults[s.id])
    .map((s) => {
      const res = bundle.sourceResults[s.id];
      return {
        ...s,
        last_synced_at: finishedAt,
        last_status: res.ok ? 'ok' : 'error',
        record_count: res.count ?? 0,
        updated_at: finishedAt,
      };
    });
  if (sourceUpdates.length > 0) {
    await db.upsertRows('data_sources', sourceUpdates, { chunkSize: 60 });
  }

  const syncRuns = targetSlugs.map((slug) => ({
    province_slug: slug,
    source_id: `${slug}_govspending`,
    trigger_type: 'cli',
    status: bundle.sourceResults[`${slug}_govspending`]?.ok ? 'completed' : 'failed',
    items_checked: bundle.sourceResults[`${slug}_govspending`]?.count ?? 0,
    items_inserted: bundle.sourceResults[`${slug}_govspending`]?.count ?? 0,
    items_updated: 0,
    items_skipped: 0,
    error_message: null,
    started_at: startedAt,
    finished_at: finishedAt,
  }));
  await db.insertRows('sync_runs', syncRuns, { chunkSize: 80 });

  console.log(`[import-egp-csv] DONE: datasets=${bundle.datasets.length} rows=${bundle.tabularRecords.length}`);
}

main().catch((err) => {
  console.error('[import-egp-csv] FATAL:', err);
  process.exit(1);
});
