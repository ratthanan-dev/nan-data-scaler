import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PROVINCES, buildDefaultSources } from '../server/connectors/provinces.mjs';
import {
  EMBEDDING_DIM,
  localHashEmbed,
  formatEmbeddingForDb,
  formatEmbeddingParam,
} from '../server/lib/embeddings.mjs';

function cosine(a, b) {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

describe('PROVINCES registry', () => {
  it('contains all 77 active Thai provinces with unique slugs/codes and 928 districts', () => {
    assert.equal(PROVINCES.length, 77);
    assert.equal(PROVINCES.every((p) => p.is_active === true), true);

    const slugs = new Set(PROVINCES.map((p) => p.slug));
    const codes = new Set(PROVINCES.map((p) => p.code));
    assert.equal(slugs.size, 77);
    assert.equal(codes.size, 77);

    const totalDistricts = PROVINCES.reduce((sum, p) => sum + p.district_count, 0);
    assert.equal(totalDistricts, 928);

    for (const p of PROVINCES) {
      assert.ok(
        p.latitude >= 5 && p.latitude <= 21.5,
        `Invalid latitude for ${p.slug}: ${p.latitude}`
      );
      assert.ok(
        p.longitude >= 97 && p.longitude <= 106.5,
        `Invalid longitude for ${p.slug}: ${p.longitude}`
      );
    }
  });
});

describe('buildDefaultSources', () => {
  it('builds unique sources including national budget, e-GP, and courts for bangkok', () => {
    const sources = buildDefaultSources('bangkok');
    const ids = sources.map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(ids.includes('bangkok_govspending'));
    assert.ok(ids.includes('bangkok_constitutional_court'));
    assert.ok(ids.includes('bangkok_coj_opendata'));
    assert.ok(ids.includes('bangkok_supreme_court'));
    assert.ok(ids.includes('bangkok_admin_court'));
  });

  it('builds unique CKAN/env/oversight sources for nan', () => {
    const sources = buildDefaultSources('nan');
    const ids = sources.map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(sources.some((s) => s.source_type === 'ckan_api' && s.id === 'nan_gdcatalog'));
    assert.ok(ids.some((id) => id.includes('air4thai')));
    assert.ok(ids.some((id) => id.includes('sao') || id.includes('nacc')));
  });
});

describe('embeddings helpers', () => {
  it('produces L2-normalized 256-dim vector for non-empty text and zero vector for empty text', () => {
    const empty = localHashEmbed('');
    assert.equal(empty.length, EMBEDDING_DIM);
    assert.equal(empty.every((v) => v === 0), true);

    const vec = localHashEmbed('ฝุ่น PM2.5 เชียงใหม่');
    assert.equal(vec.length, EMBEDDING_DIM);
    const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0));
    assert.ok(Math.abs(norm - 1) < 0.01, `Expected norm ≈ 1, got ${norm}`);
  });

  it('scores semantically closer Thai phrases higher than unrelated text', () => {
    const q = localHashEmbed('ฝุ่น PM2.5 เชียงใหม่');
    const related = localHashEmbed('ค่าฝุ่น PM2.5 จังหวัดเชียงใหม่');
    const unrelated = localHashEmbed('คำพิพากษาศาลฎีกา');
    assert.ok(cosine(q, related) > cosine(q, unrelated));
  });

  it('formats valid 256-dim vectors and returns null for invalid inputs', () => {
    const vec = localHashEmbed('hello world');
    const dbVal = formatEmbeddingForDb(vec);
    const paramVal = formatEmbeddingParam(vec);
    assert.equal(typeof dbVal, 'string');
    assert.ok(dbVal.startsWith('[') && dbVal.endsWith(']'));
    assert.equal(typeof paramVal, 'string');
    assert.ok(paramVal.startsWith('[') && paramVal.endsWith(']'));
    assert.equal(formatEmbeddingForDb([1, 2, 3]), null);
    assert.equal(formatEmbeddingParam(null), null);
  });
});
