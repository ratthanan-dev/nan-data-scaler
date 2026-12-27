#!/usr/bin/env node
/**
 * CLI for Thai Open Government Data Hub (Nan Pilot)
 * Usage:
 *   node cli/govdata.mjs stats [--province nan]
 *   node cli/govdata.mjs search "ขยะ" [--province nan]
 *   node cli/govdata.mjs datasets [--category environment] [--limit 10]
 *   node cli/govdata.mjs env [--type air_quality]
 *   node cli/govdata.mjs news [--limit 10]
 *   node cli/govdata.mjs sync [--province nan] [--source all]
 */
import { spawn } from 'node:child_process';

const args = process.argv.slice(2);
const cmd = args[0] || 'help';
const baseUrl = (process.env.GOVDATA_API_URL || 'http://localhost:8080').replace(/\/$/, '');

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
  const province = getFlag('province', 'nan');
  if (cmd === 'sync') {
    const source = getFlag('source', 'all');
    const child = spawn(process.execPath, ['scripts/sync.mjs', '--province', province, '--source', source], {
      stdio: 'inherit',
    });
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
  stats [--province nan]
  search "<query>" [--province nan] [--limit 10]
  datasets [--q ...] [--category ...] [--limit 15]
  env [--province nan] [--type all|air_quality|water_level|rainfall|weather]
  news [--province nan] [--limit 10]
  sync [--province nan] [--source all|ckan|env|news|geo]`);
  }
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
