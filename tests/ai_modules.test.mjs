import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  fmtNum,
  sortByPrimaryDesc,
  topDistinctByProvince,
  latestObserved,
  pickTraffyFilter,
  pickNewsFilter,
  pickOversightEntityFilter,
  summarizeRecord,
} from '../server/lib/ai/formatters.mjs';
import {
  isFinanceAuditQuery,
  pickFinanceTerms,
  scoreFinanceDataset,
  extractSearchQuery,
} from '../server/lib/ai/intents.mjs';
import { buildCitations, buildFollowUps } from '../server/lib/ai/citations.mjs';
import { synthesizeGroundedThai } from '../server/lib/ai/synthesizer.mjs';
import {
  buildCompactContextForLlm,
  buildLlmSystemPrompt,
  buildLlmUserPrompt,
} from '../server/lib/ai/llm_pool.mjs';
import { createEmptyContext } from '../server/lib/ai/retrieval.mjs';

describe('ai/formatters', () => {
  it('formats numbers, sorts readings, deduplicates provinces, and picks latest timestamp', () => {
    assert.equal(fmtNum(null), '—');
    assert.equal(fmtNum(1234.5, 1), '1,234.5');

    const rows = [
      { province_slug: 'nan', primary_value: 20, observed_at: '2027-01-01T01:00:00Z' },
      { province_slug: 'nan', primary_value: 40, observed_at: '2027-01-01T03:00:00Z' },
      { province_slug: 'chiangmai', primary_value: 35, observed_at: '2027-01-01T02:00:00Z' },
    ];
    const sorted = sortByPrimaryDesc(rows);
    assert.deepEqual(sorted.map((r) => r.primary_value), [40, 35, 20]);
    assert.deepEqual(topDistinctByProvince(sorted, 2).map((r) => r.province_slug), ['nan', 'chiangmai']);
    assert.equal(latestObserved(rows), '2027-01-01T03:00:00Z');
  });

  it('extracts domain filters and summarizes records', () => {
    assert.equal(pickTraffyFilter('ปัญหาทางเท้าพังแถวสีลม'), 'ทางเท้า');
    assert.equal(pickNewsFilter('ข่าวประกาศล่าสุด กทม. น้ำท่วม'), 'น้ำท่วม');
    assert.equal(pickOversightEntityFilter('ตรวจสอบงบ อบต.ปัว ปี 2569'), 'ปัว');
    assert.equal(summarizeRecord({ a: 1, b: 'hello', c: '' }), 'a: 1 · b: hello');
  });
});

describe('ai/intents', () => {
  it('detects finance audit queries, picks terms, scores datasets, and cleans search queries', () => {
    assert.equal(isFinanceAuditQuery('งบโครงการนี้น่าสงสัยหรือเปล่า'), true);
    assert.equal(isFinanceAuditQuery('อากาศเชียงใหม่วันนี้'), false);

    assert.ok(pickFinanceTerms('ตรวจสอบงบจัดซื้อและรายจ่าย').includes('จัดซื้อ'));
    assert.ok(
      scoreFinanceDataset({ title: 'งบประมาณรายจ่ายประจำปี 2569', tags: ['งบประมาณ'], description: '' }, 'งบประมาณ') >
        scoreFinanceDataset({ title: 'ข้อมูลแหล่งท่องเที่ยวประจำปีงบประมาณ 2569', tags: [], description: '' }, 'งบประมาณ')
    );

    const extracted = extractSearchQuery('ช่วยหาข้อมูลขยะจังหวัดน่านหน่อยครับ', ['nan']);
    assert.ok(extracted.query.includes('ขยะ'));
  });
});

describe('ai/citations and ai/synthesizer', () => {
  it('deduplicates and caps citations at 6 and synthesizes neutral statistical framing for single-bidder e-GP', () => {
    const scope = {
      effectiveProvince: 'all',
      provinceLabel: 'ไทย (77 จังหวัด)',
      unlaunchedProvince: null,
    };
    const intents = ['egp_procurement', 'court', 'air_quality'];
    const ctx = createEmptyContext();
    ctx.egpProcurement.provinces77 = [
      { จังหวัด: 'กรุงเทพมหานคร', province_slug: 'bangkok', จำนวนสัญญา: 100, 'มูลค่าสัญญารวม (ล้านบาท)': 500, 'e-bidding ผู้เสนอราคารายเดียว (โครงการ)': 3 },
    ];
    ctx.egpProcurement.topContracts = [
      { อันดับ: 1, จังหวัด: 'กรุงเทพมหานคร', หน่วยงาน: 'กรมทดสอบ', ชื่อโครงการ: 'ก่อสร้างสะพาน', คู่สัญญา: 'บริษัท ก จำกัด', 'มูลค่าสัญญา (บาท)': 12000000 },
    ];
    ctx.egpProcurement.singleBidder = [
      { อันดับ: 1, จังหวัด: 'กรุงเทพมหานคร', หน่วยงาน: 'กรมทดสอบ', ชื่อโครงการ: 'โครงการ e-bidding ทดสอบ', คู่สัญญา: 'บริษัท ข จำกัด', 'มูลค่าสัญญา (บาท)': 5000000, 'ส่วนต่างจากราคากลาง (%)': -1.2 },
    ];
    ctx.court.yearlyStats = [{ ปี: '2568', เรื่องรับไว้พิจารณา: 120, คำวินิจฉัย: 40 }];
    ctx.env.air = [{ province_slug: 'chiangmai', station_name: 'สถานีทดสอบ', primary_value: 38, primary_unit: 'µg/m³', status_label: 'ปานกลาง', observed_at: '2027-01-01T00:00:00Z' }];
    ctx.env.airTopDistinct = ctx.env.air;

    const citations = buildCitations(scope, intents, ctx);
    assert.ok(citations.length >= 1 && citations.length <= 6);
    assert.equal(new Set(citations.map((c) => c.id)).size, citations.length);

    const followUps = buildFollowUps(scope, intents);
    assert.ok(Array.isArray(followUps) && followUps.length > 0);

    const answer = synthesizeGroundedThai('โครงการ e-bidding ผู้เสนอราคารายเดียว', scope, intents, ctx);
    assert.ok(answer.includes('โครงการ e-bidding ทดสอบ'));
    assert.match(answer, /สถิติ|ไม่ใช่ข้อกล่าวหา|มิได้หมายความ/);

    const compact = buildCompactContextForLlm(scope, intents, ctx);
    assert.equal(compact.province_slug, 'all');
    assert.ok(buildLlmSystemPrompt().includes('single_bidder_ebidding'));
    assert.ok(buildLlmUserPrompt('ทดสอบ', scope, intents, ctx).includes('CONTEXT'));
  });
});
