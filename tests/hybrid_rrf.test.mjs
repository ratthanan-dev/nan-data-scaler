import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  THAI_SEMANTIC_CONCEPTS,
  expandThaiQueryTerms,
  extractConceptFeatures,
  fuseReciprocalRank,
} from '../server/lib/hybrid_rrf.mjs';
import { localHashEmbed } from '../server/lib/embeddings.mjs';

function cosine(a, b) {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

describe('Thai semantic concept expansion', () => {
  it('expands น้ำท่วม to include อุทกภัย and โรงพยาบาล to include สาธารณสุข', () => {
    assert.ok(THAI_SEMANTIC_CONCEPTS.flood.includes('อุทกภัย'));
    assert.ok(THAI_SEMANTIC_CONCEPTS.health.includes('สาธารณสุข'));

    const flood = expandThaiQueryTerms('น้ำท่วม');
    assert.ok(flood.concepts.includes('flood'));
    assert.ok(flood.synonyms.includes('อุทกภัย'));
    assert.equal(flood.synonyms.includes('น้ำท่วม'), false);

    const health = expandThaiQueryTerms('โรงพยาบาล');
    assert.ok(health.concepts.includes('health'));
    assert.ok(health.synonyms.includes('สาธารณสุข'));
    assert.equal(health.synonyms.includes('โรงพยาบาล'), false);
  });

  it('extracts concept keys cleanly and handles empty input', () => {
    assert.deepEqual(extractConceptFeatures(''), []);
    const hits = extractConceptFeatures('สถานการณ์ฝุ่น PM2.5 และไฟป่าเชียงใหม่');
    assert.ok(hits.includes('air'));
    assert.ok(hits.includes('fire'));
  });
});

describe('Concept-enriched localHashEmbed', () => {
  it('scores synonym pairs higher than unrelated Thai phrases', () => {
    const floodSim = cosine(localHashEmbed('น้ำท่วม'), localHashEmbed('อุทกภัย'));
    const floodUnrelated = cosine(localHashEmbed('น้ำท่วม'), localHashEmbed('คำพิพากษาศาลฎีกา'));
    assert.ok(floodSim > floodUnrelated, `Expected floodSim (${floodSim}) > unrelated (${floodUnrelated})`);

    const healthSim = cosine(localHashEmbed('โรงพยาบาล'), localHashEmbed('สาธารณสุข'));
    const healthUnrelated = cosine(localHashEmbed('โรงพยาบาล'), localHashEmbed('ผลการลงมติรัฐสภา'));
    assert.ok(healthSim > healthUnrelated, `Expected healthSim (${healthSim}) > unrelated (${healthUnrelated})`);
  });
});

describe('fuseReciprocalRank', () => {
  it('boosts documents matching multiple lists and respects limit', () => {
    const fused = fuseReciprocalRank(
      [
        {
          source: 'pgvector',
          weight: 1.0,
          items: [
            { id: 'doc-a', title: 'A' },
            { id: 'doc-shared', title: 'Shared' },
            { id: 'doc-b', title: 'B' },
          ],
        },
        {
          source: 'keyword',
          weight: 1.0,
          items: [
            { id: 'doc-shared', title: 'Shared', organization: 'Org S' },
            { id: 'doc-c', title: 'C' },
          ],
        },
      ],
      { k: 60, limit: 3 }
    );

    assert.equal(fused.length, 3);
    assert.equal(fused[0].id, 'doc-shared');
    assert.equal(fused[0].organization, 'Org S');
    assert.deepEqual(fused[0].match_sources.sort(), ['keyword', 'pgvector']);
    assert.ok(fused[0].score > fused[1].score);
  });

  it('handles empty input lists safely', () => {
    assert.deepEqual(fuseReciprocalRank([]), []);
    assert.deepEqual(fuseReciprocalRank([{ source: 'keyword', items: [] }]), []);
  });
});

describe('pgvector HNSW & Hybrid RRF migration SQL', () => {
  it('defines HNSW cosine indexes, RRF search_gov_datasets RPC, and user_ai_sessions RLS', () => {
    const sqlText = fs.readFileSync('sql/migrations/20270102120000_hybrid_rrf_hnsw.sql', 'utf8');
    assert.match(sqlText, /USING hnsw \(embedding public\.vector_cosine_ops\)/);
    assert.match(sqlText, /datasets_embedding_hnsw_idx/);
    assert.match(sqlText, /gov_news_embedding_hnsw_idx/);
    assert.match(sqlText, /CREATE OR REPLACE FUNCTION public\.search_gov_datasets/);
    assert.match(sqlText, /FULL OUTER JOIN vector_ranked/);
    assert.match(sqlText, /CREATE TABLE IF NOT EXISTS public\.user_ai_sessions/);
    assert.match(sqlText, /ENABLE ROW LEVEL SECURITY/);
  });
});
