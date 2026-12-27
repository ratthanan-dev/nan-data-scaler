import crypto from 'node:crypto';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

/**
 * Official DOPA administrative structure for all 15 districts (อำเภอ) of Nan Province (code 55).
 * Stored as structured tabular records so AI models can query exact district codes, coordinates, and subdistrict counts.
 */
const NAN_DISTRICTS = [
  { dopa_code: '5501', name_th: 'เมืองน่าน', name_en: 'Mueang Nan', subdistricts: 11, lat: 18.7756, lng: 100.7730, highlights: 'ศาลากลางจังหวัดน่าน, วัดภูมินทร์, เทศบาลเมืองน่าน, ท่าอากาศยานน่านนคร' },
  { dopa_code: '5502', name_th: 'แม่จริม', name_en: 'Mae Charim', subdistricts: 5, lat: 18.7022, lng: 100.9994, highlights: 'อุทยานแห่งชาติแม่จริม, ล่องแก่งน้ำว้า' },
  { dopa_code: '5503', name_th: 'บ้านหลวง', name_en: 'Ban Luang', subdistricts: 4, lat: 18.8556, lng: 100.4408, highlights: 'เส้นทางเชื่อมต่อจังหวัดพะเยา, พื้นที่เกษตรกรรม' },
  { dopa_code: '5504', name_th: 'นาน้อย', name_en: 'Na Noi', subdistricts: 7, lat: 18.3167, lng: 100.7167, highlights: 'เสาดินนาน้อย, อุทยานแห่งชาติศรีน่าน, ดอยเสมอดาว' },
  { dopa_code: '5505', name_th: 'ปัว', name_en: 'Pua', subdistricts: 12, lat: 19.1778, lng: 100.9167, highlights: 'วัดภูเก็ต, ศูนย์กลางน่านตอนบน, พื้นที่เกษตรอินทรีย์' },
  { dopa_code: '5506', name_th: 'ท่าวังผา', name_en: 'Tha Wang Pha', subdistricts: 10, lat: 19.1153, lng: 100.8069, highlights: 'สถานีอุตุนิยมวิทยาท่าวังผา, ชุมชนไทลื้อบ้านหนองบัว' },
  { dopa_code: '5507', name_th: 'เวียงสา', name_en: 'Wiang Sa', subdistricts: 17, lat: 18.5750, lng: 100.7500, highlights: 'สถานีวัดน้ำสำคัญตอนล่างลุ่มน้ำน่าน, ทางหลวง 101' },
  { dopa_code: '5508', name_th: 'ทุ่งช้าง', name_en: 'Thung Chang', subdistricts: 4, lat: 19.4167, lng: 100.8833, highlights: 'พื้นที่ชายแดนไทย-ลาว, พิพิธภัณฑ์ทหาร' },
  { dopa_code: '5509', name_th: 'เชียงกลาง', name_en: 'Chiang Klang', subdistricts: 6, lat: 19.2917, lng: 100.8667, highlights: 'พระธาตุจอมทอง, พื้นที่เกษตรลุ่มน้ำน่าน' },
  { dopa_code: '5510', name_th: 'นาหมื่น', name_en: 'Na Muen', subdistricts: 4, lat: 18.1833, lng: 100.6667, highlights: 'ปากนาย, เขื่อนสิริกิติ์ตอนบน, รอยต่ออุตรดิตถ์' },
  { dopa_code: '5511', name_th: 'สันติสุข', name_en: 'Santi Suk', subdistricts: 3, lat: 18.9250, lng: 100.9083, highlights: 'สะพานน้ำมวบ, พื้นที่ต้นน้ำภูเขา' },
  { dopa_code: '5512', name_th: 'บ่อเกลือ', name_en: 'Bo Kluea', subdistricts: 4, lat: 19.1467, lng: 101.1539, highlights: 'บ่อเกลือสินเธาว์ภูเขาโบราณ, บ้านสะปัน, อุทยานแห่งชาติขุนน่าน' },
  { dopa_code: '5513', name_th: 'สองแคว', name_en: 'Song Khwae', subdistricts: 3, lat: 19.3583, lng: 100.6917, highlights: 'รอยต่อจังหวัดพะเยา, พื้นที่ป่าอนุรักษ์' },
  { dopa_code: '5514', name_th: 'ภูเพียง', name_en: 'Phu Phiang', subdistricts: 7, lat: 18.7583, lng: 100.8083, highlights: 'พระธาตุแช่แห้ง, สถานีวัดน้ำท่าเมืองน่าน' },
  { dopa_code: '5515', name_th: 'เฉลิมพระเกียรติ', name_en: 'Chaloem Phra Kiat', subdistricts: 2, lat: 19.5667, lng: 101.0833, highlights: 'ด่านสากลห้วยโก๋น, สถานี Air4Thai รพ.เฉลิมพระเกียรติ' },
];

export async function buildNanReferenceData() {
  const nowIso = new Date().toISOString();
  const datasetId = 'nan:ref:dopa_districts_55';
  const resourceId = `${datasetId}:res:districts_table`;

  const searchText = [
    'รายชื่ออำเภอจังหวัดน่าน 15 อำเภอ รหัสกรมการปกครอง DOPA พิกัด ตำบล',
    ...NAN_DISTRICTS.map((d) => `${d.dopa_code} อำเภอ${d.name_th} ${d.name_en} ${d.highlights}`),
  ].join(' ');
  const embedding = await generateEmbedding(searchText);
  const contentHash = crypto.createHash('sha256').update(JSON.stringify(NAN_DISTRICTS)).digest('hex');

  const dataset = {
    id: datasetId,
    external_id: 'dopa_districts_55',
    province_slug: 'nan',
    source_id: 'nan_civic_geo',
    title: 'ข้อมูลโครงสร้างการปกครอง 15 อำเภอ จังหวัดน่าน (รหัส DOPA และพิกัด)',
    description: 'ตารางข้อมูลอ้างอิงกลาง 15 อำเภอของจังหวัดน่าน พร้อมรหัสกรมการปกครอง (5501–5515) จำนวนตำบล พิกัดภูมิศาสตร์ และสถานที่สำคัญสำหรับให้ AI สืบค้นข้อมูลเชิงพื้นที่และตารางได้โดยตรง',
    organization: 'กรมการปกครอง (DOPA) / ข้อมูลอ้างอิงกลาง',
    category: 'demographics',
    tags: ['น่าน', 'อำเภอ', 'รหัสปกครอง', 'DOPA', 'พิกัด', 'ตำบล'],
    formats: ['JSON', 'TABLE'],
    license: 'Open Government Data (Public Reference)',
    update_frequency: 'annual',
    source_url: 'https://stat.bora.dopa.go.th/',
    source_created_at: nowIso,
    source_modified_at: nowIso,
    content_hash: contentHash,
    search_text: searchText.slice(0, 4000),
    embedding: formatEmbeddingForDb(embedding),
    raw_metadata: { district_total: NAN_DISTRICTS.length, province_code: '55' },
    fetched_at: nowIso,
    updated_at: nowIso,
  };

  const resource = {
    id: resourceId,
    dataset_id: datasetId,
    name: 'ตาราง 15 อำเภอ จังหวัดน่าน (DOPA Code 5501–5515)',
    format: 'TABLE',
    url: 'https://stat.bora.dopa.go.th/',
    size_bytes: null,
    mimetype: 'application/json',
    last_modified: nowIso,
    row_count: NAN_DISTRICTS.length,
    columns: ['dopa_code', 'name_th', 'name_en', 'subdistricts', 'lat', 'lng', 'highlights'],
    extracted_text: NAN_DISTRICTS.map((d) => `${d.dopa_code} อ.${d.name_th} (${d.name_en}) ${d.subdistricts} ตำบล`).join('\n'),
    content_hash: contentHash,
    hydrated_at: nowIso,
  };

  const tabularRecords = NAN_DISTRICTS.map((d, idx) => ({
    dataset_id: datasetId,
    resource_id: resourceId,
    province_slug: 'nan',
    row_index: idx + 1,
    record_data: {
      รหัสอำเภอ: d.dopa_code,
      ชื่ออำเภอ: `อำเภอ${d.name_th}`,
      district_en: d.name_en,
      จำนวนตำบล: d.subdistricts,
      latitude: d.lat,
      longitude: d.lng,
      สถานที่สำคัญ: d.highlights,
    },
    row_text: `${d.dopa_code} อำเภอ${d.name_th} ${d.name_en} จำนวนตำบล ${d.subdistricts} ${d.highlights}`,
  }));

  return {
    datasets: [dataset],
    resources: [resource],
    tabularRecords,
    sourceResult: { ok: true, count: tabularRecords.length },
  };
}
