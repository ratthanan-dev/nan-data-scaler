#!/usr/bin/env node
/**
 * CLI for Thai Open Government Data Hub (All 77 Provinces — v3.4.0)
 * Usage:
 *   node cli/govdata.mjs stats [province] [--province all|nan|chiangmai|...]
 *   node cli/govdata.mjs sources [province] [--province all|nan|...]
 *   node cli/govdata.mjs search "<query>" [--province all] [--limit 10]
 *   node cli/govdata.mjs datasets [--province all] [--q ...] [--category ...] [--format ...] [--limit 15]
 *   node cli/govdata.mjs detail <dataset_id>
 *   node cli/govdata.mjs records <dataset_id> [--q ...] [--limit 30]
 *   node cli/govdata.mjs env [province] [--province all] [--type all|air_quality|water_level|rainfall|dam_storage|hotspot|weather|earthquake]
 *   node cli/govdata.mjs news [province] [--province all] [--limit 10]
 *   node cli/govdata.mjs ask "<question>" [--province all]
 *   node cli/govdata.mjs sync [--province north|active|nan] [--source all] [--full]
 */
import { spawn } from 'node:child_process';

const args = process.argv.slice(2);
const cmd = args[0] || 'help';
const baseUrl = (process.env.GOVDATA_API_URL || 'https://thailand-gov-data.cloud.run').replace(/\/$/, '');

function getFlag(name, fallback = '') {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

function resolveProvinceArg(allowPositional = false) {
  const flagged = getFlag('province', '');
  if (flagged) return flagged;
  if (allowPositional && args[1] && !args[1].startsWith('-')) {
    return args[1];
  }
  return 'all';
}

async function apiGet(pathStr) {
  const res = await fetch(`${baseUrl}${pathStr}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}

async function apiPost(pathStr, body) {
  const res = await fetch(`${baseUrl}${pathStr}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}

async function main() {
  if (cmd === 'sync') {
    const province = resolveProvinceArg(false);
    const source = getFlag('source', 'all');
    const extra = args.includes('--full') ? ['--full'] : [];
    const child = spawn(
      process.execPath,
      ['scripts/sync.mjs', '--province', province === 'all' ? 'active' : province, '--source', source, ...extra],
      { stdio: 'inherit' }
    );
    child.on('exit', (code) => process.exit(code ?? 0));
    return;
  }

  if (cmd === 'stats') {
    const province = resolveProvinceArg(true);
    console.log(JSON.stringify(await apiGet(`/api/v1/stats?province=${encodeURIComponent(province)}`), null, 2));
  } else if (cmd === 'sources') {
    const province = resolveProvinceArg(true);
    console.log(JSON.stringify(await apiGet(`/api/v1/sources?province=${encodeURIComponent(province)}`), null, 2));
  } else if (cmd === 'search') {
    const q = args[1] || '';
    const province = resolveProvinceArg(false);
    const limit = getFlag('limit', '10');
    console.log(
      JSON.stringify(
        await apiGet(`/api/v1/search?q=${encodeURIComponent(q)}&province=${encodeURIComponent(province)}&limit=${limit}`),
        null,
        2
      )
    );
  } else if (cmd === 'datasets') {
    const province = resolveProvinceArg(false);
    const q = getFlag('q', '');
    const cat = getFlag('category', '');
    const fmt = getFlag('format', '');
    const limit = getFlag('limit', '15');
    const params = new URLSearchParams({ province, q, category: cat, format: fmt, limit });
    console.log(JSON.stringify(await apiGet(`/api/v1/datasets?${params}`), null, 2));
  } else if (cmd === 'detail') {
    const datasetId = args[1] || '';
    if (!datasetId) throw new Error('Usage: detail <dataset_id>');
    console.log(JSON.stringify(await apiGet(`/api/v1/datasets/${encodeURIComponent(datasetId)}`), null, 2));
  } else if (cmd === 'records') {
    const datasetId = args[1] || '';
    if (!datasetId) throw new Error('Usage: records <dataset_id> [--q ...] [--limit 30]');
    const q = getFlag('q', '');
    const limit = getFlag('limit', '30');
    const params = new URLSearchParams({ q, limit });
    console.log(JSON.stringify(await apiGet(`/api/v1/datasets/${encodeURIComponent(datasetId)}/records?${params}`), null, 2));
  } else if (cmd === 'env') {
    const province = resolveProvinceArg(true);
    const type = getFlag('type', 'all');
    console.log(
      JSON.stringify(
        await apiGet(`/api/v1/environment?province=${encodeURIComponent(province)}&type=${encodeURIComponent(type)}`),
        null,
        2
      )
    );
  } else if (cmd === 'news') {
    const province = resolveProvinceArg(true);
    const limit = getFlag('limit', '10');
    console.log(
      JSON.stringify(
        await apiGet(`/api/v1/news?province=${encodeURIComponent(province)}&limit=${limit}`),
        null,
        2
      )
    );
  } else if (cmd === 'ask') {
    const message = args[1] || '';
    if (!message) throw new Error('Usage: ask "<question>" [--province all]');
    const province = resolveProvinceArg(false);
    console.log(JSON.stringify(await apiPost('/api/v1/ask', { message, province }), null, 2));
  } else {
    console.log(`Thai Open Government Data Hub CLI v3.4.0 — All 77 Provinces (API: ${baseUrl})
Commands:
  stats [province] [--province all|nan|chiangmai|...]
  sources [province] [--province all|nan|...]
  search "<query>" [--province all] [--limit 10]
  datasets [--province all] [--q ...] [--category ...] [--format ...] [--limit 15]
  detail <dataset_id>
  records <dataset_id> [--q ...] [--limit 30]
  env [province] [--province all] [--type all|air_quality|water_level|rainfall|dam_storage|hotspot|weather|earthquake]
  news [province] [--province all] [--limit 10]
  ask "<question>" [--province all]
  sync [--province north|active|nan] [--source all|ckan|env|news|geo] [--full]`);
  }
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
