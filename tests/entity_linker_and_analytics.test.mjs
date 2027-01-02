import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseNumericValue,
  aggregateTabularData,
  compareProvinces,
} from '../server/lib/analytics.mjs';
import {
  normalizeEntityName,
  detectEntityType,
  normalizeDbdApiPayload,
  getEntityProfile,
} from '../server/lib/entity_linker.mjs';

describe('analytics helpers', () => {
  it('parses Thai/English formatted numbers safely', () => {
    assert.equal(parseNumericValue('1,234.56'), 1234.56);
    assert.equal(parseNumericValue('45.2%'), 45.2);
    assert.equal(parseNumericValue('500 ล้านบาท'), 500);
    assert.equal(parseNumericValue('—'), null);
    assert.equal(parseNumericValue(''), null);
  });

  it('aggregates >100 rows accurately with group_by and filters', async () => {
    const fakeRows = Array.from({ length: 250 }, (_, i) => ({
      id: i + 1,
      record_data: {
        ภาค: i < 100 ? 'ภาคเหนือ' : 'ภาคกลาง',
        มูลค่า: i < 100 ? 10 : 20,
      },
    }));
    const res = await aggregateTabularData(
      {
        datasetId: 'mock:egp',
        groupBy: 'ภาค',
        metricField: 'มูลค่า',
        agg: 'sum',
      },
      {
        tryRpcAggregateTabular: async () => null,
        fetchAllTabularRows: async () => fakeRows,
      }
    );
    assert.equal(res.total_rows_scanned, 250);
    assert.equal(res.overall.sum, 100 * 10 + 150 * 20);
    assert.equal(res.groups[0].key, 'ภาคกลาง');
    assert.equal(res.groups[0].value, 3000);
    assert.equal(res.groups[1].key, 'ภาคเหนือ');
    assert.equal(res.groups[1].value, 1000);
  });

  it('compares provinces and computes per-capita metrics', async () => {
    const res = await compareProvinces(
      { provinces: ['nan', 'chiangmai'], sortBy: 'budget_per_capita_thb', sortOrder: 'desc' },
      {
        fetchAllTabularRows: async ({ datasetId }) => {
          if (datasetId === 'bangkok:dopa:population_provinces_77') {
            return [
              { record_data: { province_slug: 'nan', จังหวัด: 'น่าน', ประชากรทั้งหมด: 500_000 } },
              { record_data: { province_slug: 'chiangmai', จังหวัด: 'เชียงใหม่', ประชากรทั้งหมด: 1_000_000 } },
            ];
          }
          if (datasetId === 'bangkok:wevis:budget_2570_provinces') {
            return [
              { record_data: { province_slug: 'nan', จังหวัด: 'น่าน', 'งบที่ระบุจังหวัด ปี 2570 (ล้านบาท)': 2000 } },
              { record_data: { province_slug: 'chiangmai', จังหวัด: 'เชียงใหม่', 'งบที่ระบุจังหวัด ปี 2570 (ล้านบาท)': 3000 } },
            ];
          }
          return [];
        },
        listEnvironmentReadings: async () => [],
      }
    );
    assert.equal(res.items[0].province_slug, 'nan');
    assert.equal(res.items[0].budget_per_capita_thb, 4000);
    assert.equal(res.items[1].budget_per_capita_thb, 3000);
  });
});

describe('entity_linker', () => {
  it('normalizes Thai legal entity names and detects entity type', () => {
    assert.equal(normalizeEntityName('บริษัท ทดสอบ จำกัด (มหาชน)'), 'ทดสอบ');
    assert.equal(detectEntityType('0105559999999'), 'contractor');
    assert.equal(detectEntityType('กรมทางหลวง'), 'agency');
    assert.equal(detectEntityType('เชียงใหม่'), 'province');
  });

  it('normalizes DBD API payload and links contractor profile across datasets', async () => {
    const dbdPayload = {
      data: [
        {
          'cd:OrganizationJuristicPerson': {
            'cd:OrganizationJuristicID': '0105559999999',
            'cd:OrganizationJuristicNameTH': 'บริษัท ทดสอบ จำกัด',
            'cd:OrganizationJuristicNameEN': 'TEST CO., LTD.',
            'cd:OrganizationJuristicType': 'บริษัทจำกัด',
            'cd:OrganizationJuristicRegisterDate': '20200115',
            'cd:OrganizationJuristicStatus': 'ยังดำเนินกิจการอยู่',
            'cd:OrganizationJuristicRegisterCapital': '5000000.00',
            'cd:OrganizationJuristicPaidUpCapital': '5000000.00',
            'cd:OrganizationJuristicObjective': {
              'td:JuristicObjective': { 'td:JuristicObjectiveCode': '41002', 'td:JuristicObjectiveTextTH': 'ก่อสร้างอาคาร' },
            },
          },
        },
      ],
    };
    const norm = normalizeDbdApiPayload(dbdPayload);
    assert.equal(norm.register_capital_thb, 5000000);
    assert.equal(norm.register_date, '2020-01-15');

    const profile = await getEntityProfile(
      { type: 'contractor', query: 'บริษัท ทดสอบ จำกัด', taxId: '0105559999999' },
      {
        fetchImpl: async () => ({ ok: true, status: 200, async json() { return dbdPayload; } }),
        queryTabularRecords: async ({ datasetId }) => {
          if (datasetId === 'bangkok:egp:top_contractors') {
            return { items: [{ record_data: { อันดับ: 5, ชื่อคู่สัญญา: 'บริษัท ทดสอบ จำกัด', เลขประจำตัวผู้เสียภาษี: '0105559999999', จำนวนสัญญา: 3, 'มูลค่าสัญญารวม (ล้านบาท)': 25 } }] };
          }
          if (datasetId === 'bangkok:egp:single_bidder_ebidding') {
            return { items: [{ record_data: { ชื่อโครงการ: 'โครงการ ก', 'มูลค่าสัญญา (บาท)': 10000000 } }] };
          }
          return { items: [] };
        },
        listNews: async () => [],
      }
    );
    assert.equal(profile.entity.type, 'contractor');
    assert.equal(profile.summary.egp_total_million_thb, 25);
    assert.equal(profile.summary.contract_to_capital_ratio, 5);
    assert.equal(profile.summary.single_bidder_count, 1);
    assert.ok(profile.disclaimers.some((d) => d.includes('สถิติ')));
  });
});
