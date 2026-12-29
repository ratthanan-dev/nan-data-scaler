import crypto from 'node:crypto';
import { getProvince } from './provinces.mjs';
import { httpGetJson } from '../lib/http.mjs';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';
import { buildNanReferenceData } from './nan_geo.mjs';
import { buildBangkokDistrictsData } from './bangkok_civic.mjs';

const DISTRICTS_URL =
  'https://raw.githubusercontent.com/thailand-geography-data/thailand-geography-json/main/src/districts.json';
const SUBDISTRICTS_URL =
  'https://raw.githubusercontent.com/thailand-geography-data/thailand-geography-json/main/src/subdistricts.json';

/**
 * Fetches official Thailand geography JSON (928 DOPA districts, 7,436 subdistricts)
 * once per batch and builds structured administrative reference tables for all
 * requested provinces, preserving rich custom tables for Nan and Bangkok.
 */
export async function buildThaiGeoDataBatch(provinceSlugs = []) {
  const uniqueSlugs = [...new Set(provinceSlugs.filter(Boolean))];
  const nowIso = new Date().toISOString();

  const datasets = [];
  const resources = [];
  const tabularRecords = [];
  const sourceResults = {};
  let totalDistricts = 0;

  const needRemote = uniqueSlugs.some((slug) => slug !== 'nan' && slug !== 'bangkok');
  let districtsByProvince = new Map();
  let subdistrictsByDistrict = new Map();

  if (needRemote) {
    const [districtsRaw, subdistrictsRaw] = await Promise.all([
      httpGetJson(DISTRICTS_URL, { timeoutMs: 15000 }),
      httpGetJson(SUBDISTRICTS_URL, { timeoutMs: 15000 }),
    ]);

    const districtsList = Array.isArray(districtsRaw) ? districtsRaw : [];
    const subdistrictsList = Array.isArray(subdistrictsRaw) ? subdistrictsRaw : [];

    for (const d of districtsList) {
      const pCode = String(d.provinceCode ?? '').trim();
      if (!pCode) continue;
      if (!districtsByProvince.has(pCode)) districtsByProvince.set(pCode, []);
      districtsByProvince.get(pCode).push(d);
    }

    for (const s of subdistrictsList) {
      const dCode = String(s.districtCode ?? '').trim();
      if (!dCode) continue;
      if (!subdistrictsByDistrict.has(dCode)) subdistrictsByDistrict.set(dCode, []);
      subdistrictsByDistrict.get(dCode).push(s);
    }
  }

  for (const slug of uniqueSlugs) {
    if (slug === 'nan') {
      const nan = await buildNanReferenceData();
      datasets.push(...nan.datasets);
      resources.push(...nan.resources);
      tabularRecords.push(...nan.tabularRecords);
      sourceResults.nan_civic_geo = nan.sourceResult;
      totalDistricts += nan.tabularRecords.length;
      continue;
    }

    if (slug === 'bangkok') {
      const bkk = await buildBangkokDistrictsData();
      datasets.push(...bkk.datasets);
      resources.push(...bkk.resources);
      tabularRecords.push(...bkk.tabularRecords);
      sourceResults.bangkok_civic_geo = bkk.sourceResult;
      totalDistricts += bkk.tabularRecords.length;
      continue;
    }

    const p = getProvince(slug);
    if (!p) continue;

    const pCode = String(Number(p.code));
    const rawDistricts = districtsByProvince.get(pCode) || districtsByProvince.get(String(p.code)) || [];
    const sorted = [...rawDistricts].sort((a, b) => Number(a.districtCode) - Number(b.districtCode));

    if (sorted.length === 0) {
      sourceResults[`${p.slug}_civic_geo`] = {
        ok: false,
        count: 0,
        error: `No DOPA districts found for province code ${p.code}`,
      };
      continue;
    }

    const datasetId = `${p.slug}:ref:dopa_districts_${p.code}`;
    const resourceId = `${datasetId}:res:districts_table`;

    const preparedRows = sorted.map((d) => {
      const dCode = String(d.districtCode ?? '').trim();
      const subList = (subdistrictsByDistrict.get(dCode) || []).sort(
        (a, b) => Number(a.subdistrictCode || 0) - Number(b.subdistrictCode || 0)
      );
      const rawNameTh = String(d.districtNameTh || '').trim();
      const nameTh = rawNameTh.startsWith('อำเภอ') ? rawNameTh : `อำเภอ${rawNameTh}`;
      const nameEn = String(d.districtNameEn || '').trim();
      const postal = String(d.postalCode || '').trim();
      const subNames = subList.map((s) => String(s.subdistrictNameTh || '').trim()).filter(Boolean);
      return {
        dCode,
        nameTh,
        nameEn,
        subCount: subList.length,
        postal,
        subNamesStr: subNames.join(', '),
      };
    });

    const totalSubs = preparedRows.reduce((sum, r) => sum + r.subCount, 0);
    const searchText = [
      `รายชื่ออำเภอจังหวัด${p.name_th} ${p.name_en} ${sorted.length} อำเภอ ${totalSubs} ตำบล รหัสกรมการปกครอง DOPA รหัสไปรษณีย์`,
      ...preparedRows.map((r) => `${r.dCode} ${r.nameTh} ${r.nameEn} ${r.postal} ${r.subNamesStr}`),
    ]
      .join(' ')
      .slice(0, 4000);

    const embedding = await generateEmbedding(searchText);
    const contentHash = crypto
      .createHash('sha256')
      .update(JSON.stringify(preparedRows))
      .digest('hex');

    datasets.push({
      id: datasetId,
      external_id: `dopa_districts_${p.code}`,
      province_slug: p.slug,
      source_id: `${p.slug}_civic_geo`,
      title: `ข้อมูลโครงสร้างการปกครอง ${sorted.length} อำเภอ จังหวัด${p.name_th} (รหัส DOPA และรายชื่อตำบล)`,
      description: `ตารางอ้างอิง ${sorted.length} อำเภอ และ ${totalSubs} ตำบล ของจังหวัด${p.name_th} (${p.name_en}) พร้อมรหัสกรมการปกครอง DOPA รหัสไปรษณีย์ และรายชื่อตำบลครบทุกอำเภอ`,
      organization: 'กรมการปกครอง (DOPA) / ข้อมูลอ้างอิงกลาง',
      category: 'demographics',
      tags: [p.name_th, 'อำเภอ', 'ตำบล', 'รหัสปกครอง', 'DOPA', 'รหัสไปรษณีย์'],
      formats: ['JSON', 'TABLE'],
      license: 'Open Government Data (MIT thailand-geography-json)',
      update_frequency: 'annual',
      source_url: 'https://stat.bora.dopa.go.th/',
      source_created_at: nowIso,
      source_modified_at: nowIso,
      content_hash: contentHash,
      search_text: searchText,
      embedding: formatEmbeddingForDb(embedding),
      raw_metadata: {
        district_total: sorted.length,
        subdistrict_total: totalSubs,
        province_code: p.code,
      },
      fetched_at: nowIso,
      updated_at: nowIso,
    });

    resources.push({
      id: resourceId,
      dataset_id: datasetId,
      name: `ตาราง ${sorted.length} อำเภอ จังหวัด${p.name_th} (DOPA Code ${p.code}xx)`,
      format: 'TABLE',
      url: DISTRICTS_URL,
      size_bytes: null,
      mimetype: 'application/json',
      last_modified: nowIso,
      row_count: sorted.length,
      columns: ['รหัสอำเภอ', 'ชื่ออำเภอ', 'district_en', 'จำนวนตำบล', 'รหัสไปรษณีย์', 'รายชื่อตำบล'],
      extracted_text: preparedRows
        .slice(0, 20)
        .map((r) => `${r.dCode} ${r.nameTh} (${r.nameEn}) ${r.subCount} ตำบล ${r.postal}`)
        .join('\n')
        .slice(0, 2000),
      content_hash: contentHash,
      hydrated_at: nowIso,
    });

    preparedRows.forEach((r, idx) => {
      tabularRecords.push({
        dataset_id: datasetId,
        resource_id: resourceId,
        province_slug: p.slug,
        row_index: idx + 1,
        record_data: {
          รหัสอำเภอ: r.dCode,
          ชื่ออำเภอ: r.nameTh,
          district_en: r.nameEn,
          จำนวนตำบล: r.subCount,
          รหัสไปรษณีย์: r.postal,
          รายชื่อตำบล: r.subNamesStr,
        },
        row_text: `${r.dCode} ${r.nameTh} ${r.nameEn} จังหวัด${p.name_th} ${r.postal} ตำบล ${r.subNamesStr}`.slice(
          0,
          1500
        ),
      });
    });

    sourceResults[`${p.slug}_civic_geo`] = { ok: true, count: sorted.length };
    totalDistricts += sorted.length;
  }

  return {
    datasets,
    resources,
    tabularRecords,
    sourceResults,
    totalDistricts,
  };
}
