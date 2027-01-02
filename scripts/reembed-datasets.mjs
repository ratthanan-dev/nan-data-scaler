#!/usr/bin/env node
/**
 * Re-embeds existing `datasets.embedding` vectors using the concept-enriched
 * localHashEmbed / Gemini embedding pipeline and patches them via PostgREST.
 *
 * Usage:
 *   node scripts/reembed-datasets.mjs [--province all|<slug>] [--limit N]
 */
import { listDatasets, adminPostgrest } from '../server/lib/db.mjs';
import { generateEmbedding, formatEmbeddingForDb } from '../server/lib/embeddings.mjs';

const args = process.argv.slice(2);
function getFlag(name, fallback = '') {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

const province = getFlag('province', 'all').trim().toLowerCase();
const limitArg = Number(getFlag('limit', '100')) || 100;
const pageSize = Math.min(limitArg, 100);

async function main() {
  console.log(`[reembed] Starting re-embedding for province="${province}" limit=${limitArg}`);
  let processed = 0;
  let updated = 0;
  let offset = 0;

  while (processed < limitArg) {
    const batchLimit = Math.min(pageSize, limitArg - processed);
    const res = await listDatasets({ province, limit: batchLimit, offset });
    const items = res.items || [];
    if (items.length === 0) break;

    for (const ds of items) {
      const text = [
        ds.title || '',
        ds.description || '',
        ds.organization || '',
        Array.isArray(ds.tags) ? ds.tags.join(' ') : '',
      ]
        .join(' ')
        .trim()
        .slice(0, 4000);

      const vec = await generateEmbedding(text);
      const formatted = formatEmbeddingForDb(vec);
      if (!formatted) continue;

      await adminPostgrest(`datasets?id=eq.${encodeURIComponent(ds.id)}`, {
        method: 'PATCH',
        body: { embedding: formatted },
        prefer: 'return=minimal',
      });
      updated += 1;
    }

    processed += items.length;
    offset += items.length;
    console.log(`[reembed] Progress: ${processed}/${Math.min(limitArg, res.total)} (updated=${updated})`);
    if (items.length < batchLimit) break;
  }

  console.log(`[reembed] Done. Total processed=${processed}, updated=${updated}`);
}

main().catch((err) => {
  console.error('[reembed] Failed:', err.message);
  process.exit(1);
});
