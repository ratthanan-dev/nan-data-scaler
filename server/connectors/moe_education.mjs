import crypto from 'node:crypto';
import { PROVINCES } from './provinces.mjs';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

const MOE_BASE = 'https://exchange-api.moe.go.th/api/openv1';

async function fetchMoeJson(endpoint, year, term, fetchImpl) {
  const res = await fetchImpl(`${MOE_BASE}/${endpoint}/${year}/${term}`, {
    headers: { 'User-Agent': 'ThaiGovDataHub/3.5 (moe-education)' },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`MOE ${endpoint} HTTP ${res.status}`);
  return res.json();
}

/**
 * Fetches live Ministry of Education (ศธ.) open datasets:
 * - Schools by province (GetopenData4) & G-code students by province (GetopenData37)
 * - National students by grade level & gender (GetopenData3)
 * - Schools by agency (GetopenData2)
 */
export async function fetchMoeEducationBundle({ year = '2567', term = '2', fetchImpl = fetch } = {}) {
  const nowIso = new Date().toISOString();
  const datasets = [];
  const resources = [];
  const tabularRecords = [];

  try {
    const [byAgencyRaw, byGradeRaw, schoolsProvRaw, gcodeProvRaw] = await Promise.all([
      fetchMoeJson('GetopenData2', year, term, fetchImpl).catch(() => []),
      fetchMoeJson('GetopenData3', year, term, fetchImpl).catch(() => []),
      fetchMoeJson('GetopenData4', year, term, fetchImpl).catch(() => []),
      fetchMoeJson('GetopenData37', year, term, fetchImpl).catch(() => []),
    ]);

    const provByCode = new Map(PROVINCES.map((p) => [String(Number(p.code)), p]));
    const gcodeByCode = new Map();
    for (const r of Array.isArray(gcodeProvRaw) ? gcodeProvRaw : []) {
      const code = String(Number(r.provinceID));
      gcodeByCode.set(code, (Number(r.countBoy) || 0) + (Number(r.countGirl) || 0));
    }

    const pList = [];
    for (const r of Array.isArray(schoolsProvRaw) ? schoolsProvRaw : []) {
      const code = String(Number(r.provinceID));
      const p = provByCode.get(code);
      if (!p) continue;
      pList.push({
        จังหวัด: p.name_th,
        province_slug: p.slug,
        ภาค: p.region,
        ปีการศึกษา: year,
        จำนวนสถานศึกษา: Number(r.dataI1) || 0,
        'นักเรียนกลุ่ม G-code': gcodeByCode.get(code) || 0,
      });
    }
    pList.sort((a, b) => b.จำนวนสถานศึกษา - a.จำนวนสถานศึกษา);
    const pRows = pList.map((r, i) => ({ อันดับ: i + 1, ...r }));

    if (pRows.length > 0) {
      const dsId = 'bangkok:moe:education_provinces_77';
      const resId = `${dsId}:res:table`;
      const hash = crypto.createHash('sha256').update(`${dsId}:${year}:${pRows.length}`).digest('hex');
      const sText = `การศึกษา สถานศึกษา โรงเรียน นักเรียน 77 จังหวัด กระทรวงศึกษาธิการ ศธ. ปี ${year}`;
      const emb = await generateEmbedding(sText);
      datasets.push({
        id: dsId,
        external_id: 'moe_education_provinces_77',
        province_slug: 'bangkok',
        source_id: 'bangkok_moe_education',
        title: `สรุปจำนวนสถานศึกษาและนักเรียนกลุ่ม G-code 77 จังหวัด (ศธ. ปี ${year}/${term})`,
        description: `ข้อมูลเปิดจากสำนักงานปลัดกระทรวงศึกษาธิการ แสดงจำนวนสถานศึกษาทั่วประเทศและนักเรียนที่ไม่มีหลักฐานทางทะเบียนราษฎร (G-code) จำแนกรายจังหวัด`,
        organization: 'กระทรวงศึกษาธิการ (MOE Open API)',
        category: 'education',
        tags: ['การศึกษา', 'โรงเรียน', 'สถานศึกษา', 'ศธ.', '77 จังหวัด', String(year)],
        formats: ['API', 'JSON', 'TABLE'],
        license: 'Open Government Data (กระทรวงศึกษาธิการ)',
        update_frequency: 'annual',
        source_url: 'https://data.go.th/dataset/gdpublish-dataset-15-57',
        source_created_at: nowIso,
        source_modified_at: nowIso,
        content_hash: hash,
        search_text: sText,
        embedding: formatEmbeddingForDb(emb),
        raw_metadata: { year, term, provinces: pRows.length },
        fetched_at: nowIso,
        updated_at: nowIso,
      });
      resources.push({
        id: resId,
        dataset_id: dsId,
        name: `ตารางสถานศึกษา 77 จังหวัด ปี ${year}/${term}`,
        format: 'TABLE',
        url: `${MOE_BASE}/GetopenData4/${year}/${term}`,
        size_bytes: null,
        mimetype: 'application/json',
        last_modified: nowIso,
        row_count: pRows.length,
        columns: Object.keys(pRows[0]),
        extracted_text: pRows.slice(0, 6).map((r) => `${r.อันดับ}. ${r.จังหวัด}: ${r.จำนวนสถานศึกษา.toLocaleString()} แห่ง`).join('\n'),
        content_hash: hash,
        hydrated_at: nowIso,
      });
      pRows.forEach((rec, i) => {
        tabularRecords.push({
          dataset_id: dsId,
          resource_id: resId,
          province_slug: 'bangkok',
          row_index: i + 1,
          record_data: rec,
          row_text: `${rec.จังหวัด} ${rec.province_slug} ${rec.ภาค} สถานศึกษา ${rec.จำนวนสถานศึกษา} โรงเรียน นักเรียน G-code ${rec['นักเรียนกลุ่ม G-code']}`,
        });
      });
    }

    const gradeRows = (Array.isArray(byGradeRaw) ? byGradeRaw : []).map((r, i) => {
      const boy = Number(r.countBoy) || 0;
      const girl = Number(r.countGirl) || 0;
      return {
        ลำดับ: i + 1,
        ระดับการศึกษา: String(r.educationLevelNameThai || '').trim(),
        ชั้นเรียน: String(r.gradeLevelNameThai || '').trim(),
        นักเรียนชาย: boy,
        นักเรียนหญิง: girl,
        รวมทั้งหมด: boy + girl,
      };
    });
    if (gradeRows.length > 0) {
      const dsId = 'bangkok:moe:students_by_grade';
      const resId = `${dsId}:res:table`;
      const hash = crypto.createHash('sha256').update(`${dsId}:${year}:${gradeRows.length}`).digest('hex');
      const sText = `จำนวนนักเรียน นิสิต นักศึกษา จำแนกตามระดับการศึกษาและชั้นเรียน ศธ. ปี ${year}`;
      const emb = await generateEmbedding(sText);
      datasets.push({
        id: dsId,
        external_id: 'moe_students_by_grade',
        province_slug: 'bangkok',
        source_id: 'bangkok_moe_education',
        title: `จำนวนนักเรียนทั่วประเทศจำแนกตามระดับและชั้นเรียน (ศธ. ปี ${year}/${term})`,
        description: `สถิติจำนวนนักเรียนชาย หญิง และรวมทุกระดับการศึกษาทั่วประเทศไทย จาก API เปิดของกระทรวงศึกษาธิการ`,
        organization: 'กระทรวงศึกษาธิการ (MOE Open API)',
        category: 'education',
        tags: ['นักเรียน', 'การศึกษา', 'ศธ.', 'ชั้นเรียน', String(year)],
        formats: ['API', 'JSON', 'TABLE'],
        license: 'Open Government Data (กระทรวงศึกษาธิการ)',
        update_frequency: 'annual',
        source_url: 'https://data.go.th/dataset/gdpublish-dataset-15-57',
        source_created_at: nowIso,
        source_modified_at: nowIso,
        content_hash: hash,
        search_text: sText,
        embedding: formatEmbeddingForDb(emb),
        raw_metadata: { year, term, grade_rows: gradeRows.length },
        fetched_at: nowIso,
        updated_at: nowIso,
      });
      resources.push({
        id: resId,
        dataset_id: dsId,
        name: `ตารางจำนวนนักเรียนตามชั้นเรียน ปี ${year}/${term}`,
        format: 'TABLE',
        url: `${MOE_BASE}/GetopenData3/${year}/${term}`,
        size_bytes: null,
        mimetype: 'application/json',
        last_modified: nowIso,
        row_count: gradeRows.length,
        columns: Object.keys(gradeRows[0]),
        extracted_text: gradeRows.slice(0, 6).map((r) => `${r.ชั้นเรียน}: ${r.รวมทั้งหมด.toLocaleString()} คน`).join('\n'),
        content_hash: hash,
        hydrated_at: nowIso,
      });
      gradeRows.forEach((rec, i) => {
        tabularRecords.push({
          dataset_id: dsId,
          resource_id: resId,
          province_slug: 'bangkok',
          row_index: i + 1,
          record_data: rec,
          row_text: `${rec.ระดับการศึกษา} ${rec.ชั้นเรียน} ชาย ${rec.นักเรียนชาย} หญิง ${rec.นักเรียนหญิง} รวม ${rec.รวมทั้งหมด}`,
        });
      });
    }

    const agencyRows = (Array.isArray(byAgencyRaw) ? byAgencyRaw : []).map((r, i) => ({
      อันดับ: i + 1,
      รหัสสังกัด: String(r.departmentID || '').trim(),
      หน่วยงานต้นสังกัด: String(r.departmentNameThai || '').trim(),
      จำนวนสถานศึกษาทั้งหมด: Number(r.dataI1) || 0,
      'สถานศึกษาที่รับ-ส่งข้อมูล/สาขา': Number(r.dataI2) || 0,
      สถานศึกษาหลัก: Number(r.dataI3) || 0,
    }));
    if (agencyRows.length > 0) {
      const dsId = 'bangkok:moe:schools_by_agency';
      const resId = `${dsId}:res:table`;
      const hash = crypto.createHash('sha256').update(`${dsId}:${year}:${agencyRows.length}`).digest('hex');
      const sText = `จำนวนสถานศึกษาจำแนกตามหน่วยงานต้นสังกัด ศธ. สพฐ. อาชีวศึกษา ปี ${year}`;
      const emb = await generateEmbedding(sText);
      datasets.push({
        id: dsId,
        external_id: 'moe_schools_by_agency',
        province_slug: 'bangkok',
        source_id: 'bangkok_moe_education',
        title: `จำนวนสถานศึกษาจำแนกตามสังกัด (ศธ. ปี ${year}/${term})`,
        description: `สรุปจำนวนโรงเรียนและสถานศึกษาทั่วประเทศแยกตามหน่วยงานต้นสังกัด (สพฐ., สอศ., สช., อปท. ฯลฯ)`,
        organization: 'กระทรวงศึกษาธิการ (MOE Open API)',
        category: 'education',
        tags: ['สถานศึกษา', 'สพฐ.', 'ศธ.', 'การศึกษา', String(year)],
        formats: ['API', 'JSON', 'TABLE'],
        license: 'Open Government Data (กระทรวงศึกษาธิการ)',
        update_frequency: 'annual',
        source_url: 'https://data.go.th/dataset/gdpublish-dataset-15-57',
        source_created_at: nowIso,
        source_modified_at: nowIso,
        content_hash: hash,
        search_text: sText,
        embedding: formatEmbeddingForDb(emb),
        raw_metadata: { year, term, agencies: agencyRows.length },
        fetched_at: nowIso,
        updated_at: nowIso,
      });
      resources.push({
        id: resId,
        dataset_id: dsId,
        name: `ตารางสถานศึกษาตามสังกัด ปี ${year}/${term}`,
        format: 'TABLE',
        url: `${MOE_BASE}/GetopenData2/${year}/${term}`,
        size_bytes: null,
        mimetype: 'application/json',
        last_modified: nowIso,
        row_count: agencyRows.length,
        columns: Object.keys(agencyRows[0]),
        extracted_text: agencyRows.slice(0, 6).map((r) => `${r.หน่วยงานต้นสังกัด}: ${r.จำนวนสถานศึกษาทั้งหมด.toLocaleString()} แห่ง`).join('\n'),
        content_hash: hash,
        hydrated_at: nowIso,
      });
      agencyRows.forEach((rec, i) => {
        tabularRecords.push({
          dataset_id: dsId,
          resource_id: resId,
          province_slug: 'bangkok',
          row_index: i + 1,
          record_data: rec,
          row_text: `${rec.หน่วยงานต้นสังกัด} สถานศึกษา ${rec.จำนวนสถานศึกษาทั้งหมด} แห่ง`,
        });
      });
    }

    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults: {
        bangkok_moe_education: { ok: datasets.length > 0, count: datasets.length },
      },
      summary: { datasets: datasets.length, provinces: pRows.length, grades: gradeRows.length, agencies: agencyRows.length },
    };
  } catch (err) {
    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults: { bangkok_moe_education: { ok: false, count: 0, error: err.message } },
    };
  }
}
