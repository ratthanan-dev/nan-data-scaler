#!/usr/bin/env node
/**
 * CLI for Thai Open Government Data Hub (Upper North 9 provinces, scaling to 77)
 * Usage:
 *   node cli/govdata.mjs stats [--province all|nan|chiangmai|...]
 *   node cli/govdata.mjs search "ขยะ" [--province all]
 *   node cli/govdata.mjs datasets [--province all] [--category environment] [--limit 10]
 *   node cli/govdata.mjs env [--province all] [--type all|air_quality|water_level|rainfall|dam_storage|hotspot|weather]
 *   node cli/govdata.mjs news [--province all] [--limit 10]
 *   node cli/govdata.mjs sync [--province north|nan|active] [--source all] [--full]
 */
import { spawn } from 'node:child_process';

const args = process.argv.slice(2);
const cmd = args[0] || 'help';
const baseUrl = (
  process.env.GOVDATA_API_URL || 'https://nan-gov-data-hub-16017480817.asia-southeast1.run.app'
).replace(/\/$/, '');

function getFlag(name, fallback = '') {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

async function apiGet(pathStr) {
  const res = await fetch(`${baseUrl}${pathStr}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}

async function main() {
  const province = getFlag('province', 'all');
  if (cmd === 'sync') {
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
    console.log(JSON.stringify(await apiGet(`/api/v1/stats?province=${encodeURIComponent(province)}`), null, 2));
  } else if (cmd === 'search') {
    const q = args[1] || '';
    const limit = getFlag('limit', '10');
    console.log(
      JSON.stringify(
        await apiGet(`/api/v1/search?q=${encodeURIComponent(q)}&province=${encodeURIComponent(province)}&limit=${limit}`),
        null,
        2
      )
    );
  } else if (cmd === 'datasets') {
    const q = getFlag('q', '');
    const cat = getFlag('category', '');
    const limit = getFlag('limit', '15');
    console.log(
      JSON.stringify(
        await apiGet(
          `/api/v1/datasets?province=${encodeURIComponent(province)}&q=${encodeURIComponent(q)}&category=${encodeURIComponent(cat)}&limit=${limit}`
        ),
        null,
        2
      )
    );
  } else if (cmd === 'env') {
    const type = getFlag('type', 'all');
    console.log(
      JSON.stringify(
        await apiGet(`/api/v1/environment?province=${encodeURIComponent(province)}&type=${encodeURIComponent(type)}`),
        null,
        2
      )
    );
  } else if (cmd === 'news') {
    const limit = getFlag('limit', '10');
    console.log(
      JSON.stringify(
        await apiGet(`/api/v1/news?province=${encodeURIComponent(province)}&limit=${limit}`),
        null,
        2
      )
    );
  } else {
    console.log(`Thai Open Government Data Hub CLI (API: ${baseUrl})
Commands:
  stats [--province all|nan|chiangmai|...]
  search "<query>" [--province all] [--limit 10]
  datasets [--province all] [--q ...] [--category ...] [--limit 15]
  env [--province all] [--type all|air_quality|water_level|rainfall|dam_storage|hotspot|weather]
  news [--province all] [--limit 10]
  sync [--province north|active|nan] [--source all|ckan|env|news|geo] [--full]`);
  }
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
