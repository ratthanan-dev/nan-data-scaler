import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildOpenApiSpec, buildLlmsTxt } from '../server/openapi.mjs';
import {
  buildRobotsTxt,
  buildOpenSearchXml,
  buildSitemapIndexXml,
  buildSitemapPagesXml,
  encodeDatasetPathId,
} from '../server/seo.mjs';

const ORIGIN = 'https://thailand-gov-data.cloud.run';

describe('OpenAPI & llms.txt', () => {
  it('builds valid OpenAPI 3.1.0 spec for v3.5.0 with core endpoints', () => {
    const spec = buildOpenApiSpec(ORIGIN);
    assert.equal(spec.openapi, '3.1.0');
    assert.equal(spec.info.version, '3.5.0');
    assert.equal(spec.servers[0].url, ORIGIN);
    for (const p of [
      '/api/v1/health',
      '/api/v1/stats',
      '/api/v1/search',
      '/api/v1/datasets',
      '/api/v1/ask',
      '/api/v1/environment',
      '/api/v1/entities/search',
      '/api/v1/entities/profile',
      '/api/v1/analytics/aggregate',
      '/api/v1/analytics/compare-provinces',
      '/api/v1/observability/health',
      '/api/v1/admin/submissions',
    ]) {
      assert.ok(spec.paths[p], `Missing OpenAPI path ${p}`);
    }
  });

  it('builds llms.txt including MCP, ask_gov_data, e-GP, new v3.5.0 tools, and court dataset IDs', () => {
    const txt = buildLlmsTxt(ORIGIN);
    assert.ok(txt.includes(`${ORIGIN}/mcp`));
    assert.ok(txt.includes('ask_gov_data'));
    assert.ok(txt.includes('aggregate_tabular_data'));
    assert.ok(txt.includes('compare_provinces'));
    assert.ok(txt.includes('get_entity_profile'));
    assert.ok(txt.includes('bangkok:egp:provinces_summary'));
    assert.ok(txt.includes('bangkok:egp:monthly_timeseries'));
    assert.ok(txt.includes('bangkok:dopa:population_provinces_77'));
    assert.ok(txt.includes('bangkok:egp:national_top_contracts'));
    assert.ok(txt.includes('bangkok:ccourt:yearly_case_stats'));
    assert.ok(txt.includes('bangkok:supreme_court:landmark_decisions'));
  });
});

describe('SEO discovery helpers', () => {
  it('preserves colons in encodeDatasetPathId', () => {
    assert.equal(encodeDatasetPathId('bangkok:egp:top_contracts'), 'bangkok:egp:top_contracts');
  });

  it('generates valid robots.txt, OpenSearch XML, and sitemap index', () => {
    const robots = buildRobotsTxt(ORIGIN);
    assert.ok(robots.includes(`Sitemap: ${ORIGIN}/sitemap.xml`));

    const osXml = buildOpenSearchXml(ORIGIN);
    assert.ok(osXml.includes('<OpenSearchDescription'));
    assert.ok(osXml.includes(ORIGIN));

    const indexXml = buildSitemapIndexXml(ORIGIN);
    assert.ok(indexXml.includes('<sitemapindex'));
    assert.ok(indexXml.includes(`${ORIGIN}/sitemap-pages.xml`));
    assert.ok(indexXml.includes(`${ORIGIN}/sitemap-datasets.xml`));
  });

  it('includes all 77 /province/ URLs in sitemap-pages.xml', () => {
    const pagesXml = buildSitemapPagesXml(ORIGIN);
    assert.ok(pagesXml.includes('<urlset'));
    const matches = pagesXml.match(/\/province\/[^<]+/g) || [];
    assert.equal(matches.length, 77);
  });
});
