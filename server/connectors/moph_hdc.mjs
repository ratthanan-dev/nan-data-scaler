import crypto from 'node:crypto';
import { PROVINCES } from './provinces.mjs';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

const MOPH_HDC_URL = 'https://opendata.moph.go.th/api/report_data';

export function aggregateHdcRows(rows = [], tableName = '') {
  const hospitals = new Set();
  let targetSum = 0;
  let resultSum = 0;
  let deathSum = 0;

  for (const r of rows) {
    if (r?.hospcode) hospitals.add(String(r.hospcode));
    targetSum += Number(r?.target) || 0;
    resultSum += Number(r?.result) || 0;
    deathSum += Number(r?.r_death) || 0;
  }

  const pct = targetSum > 0 ? Number(((resultSum / targetSum) * 100).toFixed(2)) : null;
  return {
    table: tableName,
    hospitals: hospitals.size,
    target: targetSum,
    result: resultSum,
    deaths: deathSum,
    pct,
  };
}

async function runWithConcurrency(items, concurrency, worker) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await worker(items[idx], idx);
      }
    })
  );
  return out;
}

async function fetchHdcTable(tableName, provinceCode, year, fetchImpl) {
  const res = await fetchImpl(MOPH_HDC_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'ThaiGovDataHub/3.5 (moph-hdc)' },
    body: JSON.stringify({ tableName, year: String(year), province: String(provinceCode), type: 'json' }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) return [];
  const json = await res.json();
  return Array.isArray(json?.data) ? json.data : [];
}

/**
 * Fetches MOPH HDC Open Data indicators (s_ht_control, s_dm_control, s_epidem) across 77 provinces
 * via the official public POST /api/report_data endpoint.
 */
export async function fetchMophHdcBundle(
  provinceSlugs = [],
  { year = '2568', fallbackYear = '2567', concurrency = 5, fetchImpl = fetch } = {}
) {
  const nowIso = new Date().toISOString();
  const datasets = [];
  const resources = [];
  const tabularRecords = [];

  try {
    const wanted =
      Array.isArray(provinceSlugs) && provinceSlugs.length > 0
        ? PROVINCES.filter((p) => provinceSlugs.includes(p.slug))
        : PROVINCES;

    const results = await runWithConcurrency(wanted, concurrency, async (p) => {
      let usedYear = String(year);
      let [htRows, dmRows, epiRows] = await Promise.all([
        fetchHdcTable('s_ht_control', p.code, usedYear, fetchImpl).catch(() => []),
        fetchHdcTable('s_dm_control', p.code, usedYear, fetchImpl).catch(() => []),
        fetchHdcTable('s_epidem', p.code, usedYear, fetchImpl).catch(() => []),
      ]);
      if (htRows.length === 0 && dmRows.length === 0 && epiRows.length === 0 && fallbackYear) {
        usedYear = String(fallbackYear);
        [htRows, dmRows, epiRows] = await Promise.all([
          fetchHdcTable('s_ht_control', p.code, usedYear, fetchImpl).catch(() => []),
          fetchHdcTable('s_dm_control', p.code, usedYear, fetchImpl).catch(() => []),
          fetchHdcTable('s_epidem', p.code, usedYear, fetchImpl).catch(() => []),
        ]);
      }
      const ht = aggregateHdcRows(htRows, 's_ht_control');
      const dm = aggregateHdcRows(dmRows, 's_dm_control');
      const epi = aggregateHdcRows(epiRows, 's_epidem');
      return {
        จังหวัด: p.name_th,
        province_slug: p.slug,
        ภาค: p.region,
        ปีงบประมาณ: usedYear,
        'ความดันควบคุมได้ (%)': ht.pct ?? '—',
        'ผู้ป่วยความดันกลุ่มเป้าหมาย': ht.target,
        'เบาหวานควบคุมได้ (%)': dm.pct ?? '—',
        'ผู้ป่วยเบาหวานกลุ่มเป้าหมาย': dm.target,
        ผู้ป่วยโรคติดต่อเฝ้าระวัง: epi.result,
        เสียชีวิตโรคติดต่อเฝ้าระวัง: epi.deaths,
        หน่วยบริการที่รายงาน: Math.max(ht.hospitals, dm.hospitals, epi.hospitals),
      };
    });

    const rows = results.filter((r) => r.หน่วยบริการที่รายงาน > 0 || r.ผู้ป่วยโรคติดต่อเฝ้าระวัง > 0 || r.ผู้ป่วยความดันกลุ่มเป้าหมาย > 0);
    if (rows.length === 0) {
      return {
        datasets,
        resources,
        tabularRecords,
        newsItems: [],
        sourceResults: { bangkok_moph_hdc: { ok: false, count: 0, error: 'MOPH HDC returned empty records' } },
      };
    }

    const dsId = 'bangkok:moph:hdc_provinces_summary';
    const resId = `${dsId}:res:table`;
    const cols = Object.keys(rows[0]);
    const hash = crypto.createHash('sha256').update(`${dsId}:${year}:${rows.length}`).digest('hex');
    const searchText = `สาธารณสุข HDC กระทรวงสาธารณสุข ความดัน เบาหวาน โรคติดต่อเฝ้าระวัง 77 จังหวัด ปี ${year}`;
    const emb = await generateEmbedding(searchText);

    datasets.push({
      id: dsId,
      external_id: 'moph_hdc_provinces_summary',
      province_slug: 'bangkok',
      source_id: 'bangkok_moph_hdc',
      title: `สรุปตัวชี้วัดสาธารณสุข ${rows.length} จังหวัด (MOPH HDC · ความดัน เบาหวาน โรคติดต่อ)`,
      description: `รวบรวมตัวชี้วัดจากคลังข้อมูลสุขภาพ (Health Data Center: HDC) กระทรวงสาธารณสุข ครอบคลุมร้อยละการควบคุมโรคความดันโลหิตสูง เบาหวาน และผู้ป่วยโรคติดต่อเฝ้าระวังรายจังหวัด`,
      organization: 'กระทรวงสาธารณสุข (HDC Open Data)',
      category: 'health',
      tags: ['สาธารณสุข', 'HDC', 'สธ.', 'เบาหวาน', 'ความดัน', 'โรคติดต่อ', String(year)],
      formats: ['JSON', 'TABLE'],
      license: 'Open Government Data (กระทรวงสาธารณสุข)',
      update_frequency: 'monthly',
      source_url: 'https://opendata.moph.go.th/',
      source_created_at: nowIso,
      source_modified_at: nowIso,
      content_hash: hash,
      search_text: searchText,
      embedding: formatEmbeddingForDb(emb),
      raw_metadata: { year, provinces_with_data: rows.length, tables: ['s_ht_control', 's_dm_control', 's_epidem'] },
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    resources.push({
      id: resId,
      dataset_id: dsId,
      name: `ตารางตัวชี้วัดสาธารณสุข HDC (${rows.length} จังหวัด)`,
      format: 'TABLE',
      url: MOPH_HDC_URL,
      size_bytes: null,
      mimetype: 'application/json',
      last_modified: nowIso,
      row_count: rows.length,
      columns: cols,
      extracted_text: rows.slice(0, 6).map((r) => `${r.จังหวัด}: ความดัน ${r['ความดันควบคุมได้ (%)']}% · เบาหวาน ${r['เบาหวานควบคุมได้ (%)']}%`).join('\n'),
      content_hash: hash,
      hydrated_at: nowIso,
    });
    rows.forEach((rec, i) => {
      tabularRecords.push({
        dataset_id: dsId,
        resource_id: resId,
        province_slug: 'bangkok',
        row_index: i + 1,
        record_data: rec,
        row_text: `${rec.จังหวัด} ${rec.province_slug} ${rec.ภาค} สาธารณสุข HDC ความดัน ${rec['ความดันควบคุมได้ (%)']} เบาหวาน ${rec['เบาหวานควบคุมได้ (%)']} โรคติดต่อ ${rec.ผู้ป่วยโรคติดต่อเฝ้าระวัง}`,
      });
    });

    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults: { bangkok_moph_hdc: { ok: true, count: rows.length } },
      summary: { provinces: rows.length, year },
    };
  } catch (err) {
    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults: { bangkok_moph_hdc: { ok: false, count: 0, error: err.message } },
    };
  }
}
