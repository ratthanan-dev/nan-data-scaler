import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';

process.env.DISABLE_REMOTE_EMBEDDINGS = '1';

const { parseDopaHtmlTable, fetchDopaPopulationBundle } = await import('../server/connectors/dopa_population.mjs');
const { fetchDbdContractorsBundle } = await import('../server/connectors/dbd_juristic.mjs');
const { aggregateHdcRows, fetchMophHdcBundle } = await import('../server/connectors/moph_hdc.mjs');
const { fetchMoeEducationBundle } = await import('../server/connectors/moe_education.mjs');
const { parseRoadAccidentCsv, fetchRoadAccidentsBundle } = await import('../server/connectors/road_accidents.mjs');
const { discoverDgaEgpDatasets } = await import('../server/connectors/cgd_egp_auto.mjs');

describe('new open data connectors', () => {
  it('parses DOPA HTML tables and builds province + district population bundle', async () => {
    const html = `<table border='1'>
      <tr><td>ปีเดือน</td><td>รหัสจังหวัด</td><td>ชื่อจังหวัด</td><td>รหัสสำนักทะเบียน</td><td>ชื่อสำนักทะเบียน</td><td>รหัสตำบล</td><td>ชื่อตำบล</td><td>รหัสหมู่บ้าน</td><td>ชื่อหมู่บ้าน</td><td>ชาย</td><td>หญิง</td><td>รวม</td><td>บ้าน</td></tr>
      <tr><td>6712</td><td>55</td><td>น่าน</td><td>5501</td><td>อำเภอเมืองน่าน</td><td>0</td><td>-</td><td>0</td><td>-</td><td>40,000</td><td>42,000</td><td>82,000</td><td>30,000</td></tr>
    </table>`;
    const parsed = parseDopaHtmlTable(html);
    assert.equal(parsed.length, 2);

    const zip = new JSZip();
    zip.file('stat_67/stat_c67.xls', html);
    zip.file('stat_67/stat_a67.xls', html);
    zip.file('stat_67/stat_t67.xls', html);
    const zipBuf = await zip.generateAsync({ type: 'nodebuffer' });

    const bundle = await fetchDopaPopulationBundle(['nan'], {
      fetchImpl: async (url) => {
        if (url.includes('package_show')) {
          return { ok: true, async json() { return { result: { resources: [{ name: 'stat_67', url: 'https://example.test/stat_67.zip' }] } }; } };
        }
        return { ok: true, async arrayBuffer() { return zipBuf; } };
      },
    });
    assert.ok(bundle.datasets.some((d) => d.id === 'bangkok:dopa:population_provinces_77'));
    assert.ok(bundle.datasets.some((d) => d.id === 'nan:dopa:population_districts'));
  });

  it('enriches e-GP contractors via DBD Open API and computes contract-to-capital ratio', async () => {
    const bundle = await fetchDbdContractorsBundle({
      contractorRows: [{ ชื่อคู่สัญญา: 'บริษัท ก จำกัด', เลขประจำตัวผู้เสียภาษี: '0105551234567', จำนวนสัญญา: 2, 'มูลค่าสัญญารวม (ล้านบาท)': 10 }],
      fetchImpl: async () => ({
        ok: true,
        async json() {
          return {
            data: [{
              'cd:OrganizationJuristicPerson': {
                'cd:OrganizationJuristicID': '0105551234567',
                'cd:OrganizationJuristicNameTH': 'บริษัท ก จำกัด',
                'cd:OrganizationJuristicStatus': 'ยังดำเนินกิจการอยู่',
                'cd:OrganizationJuristicRegisterCapital': '2000000',
              },
            }],
          };
        },
      }),
    });
    const rec = bundle.tabularRecords[0].record_data;
    assert.equal(rec['อัตราส่วนมูลค่าสัญญาต่อทุนจดทะเบียน'], 5);
  });

  it('aggregates MOPH HDC rows and builds summary bundle', async () => {
    const st = aggregateHdcRows([{ hospcode: '1', target: 100, result: 60 }, { hospcode: '2', target: 100, result: 40 }], 's_ht_control');
    assert.equal(st.pct, 50);
    assert.equal(st.hospitals, 2);

    const bundle = await fetchMophHdcBundle(['nan'], {
      fetchImpl: async () => ({
        ok: true,
        async json() { return { data: [{ hospcode: '06448', target: 100, result: 55, r_death: 1 }] }; },
      }),
    });
    assert.equal(bundle.sourceResults.bangkok_moph_hdc.ok, true);
  });

  it('builds MOE education bundle from Open API responses', async () => {
    const bundle = await fetchMoeEducationBundle({
      fetchImpl: async (url) => {
        if (url.includes('GetopenData4/')) return { ok: true, async json() { return [{ provinceID: '55', dataI1: 420 }]; } };
        if (url.includes('GetopenData37/')) return { ok: true, async json() { return [{ provinceID: '55', countBoy: '10', countGirl: '15' }]; } };
        if (url.includes('GetopenData3/')) return { ok: true, async json() { return [{ educationLevelNameThai: 'ประถม', gradeLevelNameThai: 'ป.1', countBoy: '100', countGirl: '100' }]; } };
        return { ok: true, async json() { return [{ departmentID: '10', departmentNameThai: 'สพฐ.', dataI1: 29000, dataI2: 100, dataI3: 28900 }]; } };
      },
    });
    assert.equal(bundle.datasets.length, 3);
  });

  it('fixes swapped GPS coordinates in DDC 3-base road accident CSV', async () => {
    const csv = 'ID,DEAD_YEAR_TH,Sex,Acc_District,Dead_Prov,Acc_Lat,Acc_long,Vehicle\n1,2569,ชาย,เมืองน่าน,น่าน,100.773,18.7756,รถจักรยานยนต์\n';
    const parsed = parseRoadAccidentCsv(csv);
    assert.equal(parsed.gpsFixedCount, 1);
    assert.equal(parsed.rows[0].has_gps, true);

    const bundle = await fetchRoadAccidentsBundle({
      fetchImpl: async (url) => {
        if (url.includes('dip-rtddi')) return { ok: true, async json() { return { result: { resources: [{ format: 'CSV', name: '2569', url: 'https://example.test/2569.csv' }] } }; } };
        if (url.includes('dip-02')) return { ok: true, async json() { return { result: { resources: [{ format: 'CSV', name: 'rates', url: 'https://example.test/rates.csv' }] } }; } };
        if (url.includes('rates.csv')) return { ok: true, async text() { return 'Age_group,sex,BE2566\n0-4 ปี,ชาย,7.44\n'; } };
        return { ok: true, async text() { return csv; } };
      },
    });
    assert.equal(bundle.datasets.length, 2);
  });

  it('discovers official DGA e-GP fiscal-year datasets', async () => {
    const list = await discoverDgaEgpDatasets({
      fetchImpl: async () => ({
        ok: true,
        async json() { return { result: { results: [{ name: 'egp-contact-2568', title: 'e-GP 2568', resources: [{ format: 'CSV', name: 'part1', url: 'https://data.go.th/p1.csv' }] }] } }; },
      }),
    });
    assert.equal(list.length, 1);
    assert.equal(list[0].csv_resources.length, 1);
  });
});
