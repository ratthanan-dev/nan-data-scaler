import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DISABLE_REMOTE_EMBEDDINGS = '1';

const { buildCgdEgpBundle } = await import('../server/connectors/cgd_egp.mjs');

const tempDirs = [];

after(() => {
  for (const d of tempDirs) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('buildCgdEgpBundle', () => {
  it('detects swapped filenames by headers, deduplicates budget, flags single-bidder e-bidding, and fixes swapped GPS', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cgd-egp-test-'));
    tempDirs.push(tmpDir);

    // Deliberately swapped filenames!
    // Coords file named "bidders.csv" (swapped lat/lon: 100.5018 is lon, 13.7563 is lat)
    const coordsHeader = 'เลขที่โครงการ|ชนิดพิกัด|คำอธิบาย|ละติจูด|ลองติจูด';
    const coordsRow = '69100000001|จุด|สำนักงานเขตพระนคร|100.5018|13.7563';
    fs.writeFileSync(path.join(tmpDir, 'bidders.csv'), `${coordsHeader}\n${coordsRow}\n`, 'utf8');

    // Bidders file named "coords.csv" (exactly 7 columns, 1 unique bidder for project 69100000001)
    const biddersHeader = 'เลขที่โครงการ|ลำดับ|ชื่อโครงการ|เลขประจำตัวผู้เสียภาษี|ชื่อผู้เสนอราคา|ราคาที่เสนอ|สถานะ';
    const biddersRow = '69100000001|1|โครงการทดสอบก่อสร้าง|0105559999999|บริษัท ทดสอบ จำกัด|10000000|ผ่าน';
    fs.writeFileSync(path.join(tmpDir, 'coords.csv'), `${biddersHeader}\n${biddersRow}\n`, 'utf8');

    // Completed contracts file
    const completedHeader = 'เลขที่โครงการ|เลขคุมสัญญาบน_EGP|สถานะ';
    const completedRow = '69100000001|691014000001|เสร็จสิ้น';
    fs.writeFileSync(path.join(tmpDir, 'completed.csv'), `${completedHeader}\n${completedRow}\n`, 'utf8');

    // Master contracts file (23 columns; 2 contracts sharing the same project PID & budget 10,000,000)
    const masterHeader = [
      'เลขที่โครงการ', 'ชื่อโครงการ', 'ประเภทหน่วยงาน', 'รหัสหน่วยงาน', 'ชื่อหน่วยงาน',
      'รหัสหน่วยงานย่อย', 'ชื่อหน่วยงานย่อย', 'รหัสอำเภอ', 'อำเภอ', 'จังหวัดของหน่วยงานย่อย',
      'รหัสจังหวัด', 'งบประมาณ', 'ราคากลาง', 'วิธีการจัดซื้อจัดจ้าง', 'ประเภทจัดหา',
      'เลขประจำตัวผู้เสียภาษี', 'ชื่อผู้ชนะ', 'มูลค่าสัญญา', 'เลขคุมสัญญาบน_EGP', 'เลขที่สัญญา',
      'วันที่ลงนาม', 'สถานะสัญญา', 'ประเภทผู้ประกอบการ',
    ].join('|');
    const c1 = [
      '69100000001', 'โครงการทดสอบก่อสร้างถนน', 'ส่วนราชการ', 'D001', 'กรมทางหลวงทดสอบ',
      'S001', 'สำนักก่อสร้างทดสอบ', '1001', 'พระนคร', 'กรุงเทพมหานคร',
      '10', '10000000', '9800000', 'ประกวดราคาอิเล็กทรอนิกส์ (e-bidding)', 'งานก่อสร้าง',
      '0105559999999', 'บริษัท ทดสอบ จำกัด', '6000000', '691014000001', 'สญ.1/2569',
      '05/10/2569', 'ลงนามแล้ว', 'นิติบุคคล',
    ].join('|');
    const c2 = [
      '69100000001', 'โครงการทดสอบก่อสร้างถนน', 'ส่วนราชการ', 'D001', 'กรมทางหลวงทดสอบ',
      'S001', 'สำนักก่อสร้างทดสอบ', '1001', 'พระนคร', 'กรุงเทพมหานคร',
      '10', '10000000', '9800000', 'ประกวดราคาอิเล็กทรอนิกส์ (e-bidding)', 'งานก่อสร้าง',
      '0105559999999', 'บริษัท ทดสอบ จำกัด', '3500000', '691014000002', 'สญ.2/2569',
      '06/10/2569', 'ลงนามแล้ว', 'นิติบุคคล',
    ].join('|');
    fs.writeFileSync(path.join(tmpDir, 'master.csv'), `${masterHeader}\n${c1}\n${c2}\n`, 'utf8');

    const bundle = await buildCgdEgpBundle({ inputPaths: [tmpDir], targetSlugs: ['bangkok'] });

    const provSummaryDs = bundle.datasets.find((d) => d.id === 'bangkok:egp:provinces_summary');
    assert.ok(provSummaryDs, 'Expected bangkok:egp:provinces_summary dataset');
    // Budget must be deduplicated across the 2 contracts sharing PID 69100000001 (10M, not 20M)
    assert.equal(provSummaryDs.raw_metadata.unique_projects, 1);
    assert.equal(provSummaryDs.raw_metadata.valid_contracts, 2);
    assert.equal(provSummaryDs.raw_metadata.total_budget_million_thb, 10);
    assert.equal(provSummaryDs.raw_metadata.total_contract_million_thb, 9.5);
    assert.equal(provSummaryDs.raw_metadata.single_bidder_ebidding_projects, 1);
    assert.equal(provSummaryDs.raw_metadata.completed_contracts, 1);
    assert.equal(provSummaryDs.raw_metadata.gps_swapped_fixed, 1);

    const singleBidderDs = bundle.datasets.find((d) => d.id === 'bangkok:egp:single_bidder_ebidding');
    assert.ok(singleBidderDs, 'Expected bangkok:egp:single_bidder_ebidding dataset');
    assert.equal(singleBidderDs.raw_metadata.total_single_bidder_ebidding_projects, 1);

    const dsIds = bundle.datasets.map((d) => d.id);
    assert.equal(new Set(dsIds).size, dsIds.length, 'Dataset IDs must be unique');
    const resIds = bundle.resources.map((r) => r.id);
    assert.equal(new Set(resIds).size, resIds.length, 'Resource IDs must be unique');

    const nationalTopContractsRows = bundle.tabularRecords.filter(
      (r) => r.dataset_id === 'bangkok:egp:national_top_contracts'
    );
    assert.equal(nationalTopContractsRows.length, 2);
    assert.ok('จังหวัด' in nationalTopContractsRows[0].record_data);
    assert.equal(nationalTopContractsRows[0].record_data['พิกัดก่อสร้าง (lat,lon)'], '13.7563, 100.5018');
    assert.equal(nationalTopContractsRows[0].record_data.สถานะเสร็จสิ้น, 'เสร็จสิ้นแล้ว');

    const bkkTopContractsRows = bundle.tabularRecords.filter(
      (r) => r.dataset_id === 'bangkok:egp:top_contracts'
    );
    assert.equal(bkkTopContractsRows.length, 2);
    assert.ok('อำเภอ/เขต' in bkkTopContractsRows[0].record_data);

    // Multi-month time-series accumulation test
    const bundleWithHistory = await buildCgdEgpBundle({
      inputPaths: [tmpDir],
      targetSlugs: ['bangkok'],
      existingMonthlyRows: [
        { งวดข้อมูล: '256909', 'เดือน/ปี': 'กันยายน 2569 (256909)', ปีงบประมาณ: 2569, จำนวนโครงการ: 100, จำนวนสัญญา: 120, 'มูลค่าสัญญารวม (ล้านบาท)': 50 },
      ],
      existingProvinceMonthlyRows: [
        { งวดข้อมูล: '256909', จังหวัด: 'กรุงเทพมหานคร', province_slug: 'bangkok', จำนวนสัญญา: 120, 'มูลค่าสัญญารวม (ล้านบาท)': 50 },
      ],
    });
    const tsRows = bundleWithHistory.tabularRecords
      .filter((r) => r.dataset_id === 'bangkok:egp:monthly_timeseries')
      .map((r) => r.record_data);
    assert.equal(tsRows.length, 2);
    assert.deepEqual(tsRows.map((r) => r['งวดข้อมูล']), ['256909', '256910']);
    const provTsRows = bundleWithHistory.tabularRecords
      .filter((r) => r.dataset_id === 'bangkok:egp:provinces_monthly_timeseries')
      .map((r) => r.record_data);
    assert.equal(provTsRows.length, 2);
  });
});
