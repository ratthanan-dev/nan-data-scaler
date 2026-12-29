import crypto from 'node:crypto';
import { httpGetJson } from '../lib/http.mjs';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

/**
 * Official DOPA administrative structure for all 50 districts (เขต) of Bangkok (code 10).
 */
const BANGKOK_DISTRICTS = [
  ['1001', 'พระนคร', 'Phra Nakhon', 'กรุงเทพกลาง'],
  ['1002', 'ดุสิต', 'Dusit', 'กรุงเทพกลาง'],
  ['1003', 'หนองจอก', 'Nong Chok', 'กรุงเทพตะวันออก'],
  ['1004', 'บางรัก', 'Bang Rak', 'กรุงเทพใต้'],
  ['1005', 'บางเขน', 'Bang Khen', 'กรุงเทพเหนือ'],
  ['1006', 'บางกะปิ', 'Bang Kapi', 'กรุงเทพตะวันออก'],
  ['1007', 'ปทุมวัน', 'Pathum Wan', 'กรุงเทพใต้'],
  ['1008', 'ป้อมปราบศัตรูพ่าย', 'Pom Prap Sattru Phai', 'กรุงเทพกลาง'],
  ['1009', 'พระโขนง', 'Phra Khanong', 'กรุงเทพใต้'],
  ['1010', 'มีนบุรี', 'Min Buri', 'กรุงเทพตะวันออก'],
  ['1011', 'ลาดกระบัง', 'Lat Krabang', 'กรุงเทพตะวันออก'],
  ['1012', 'ยานนาวา', 'Yan Nawa', 'กรุงเทพใต้'],
  ['1013', 'สัมพันธวงศ์', 'Samphanthawong', 'กรุงเทพกลาง'],
  ['1014', 'พญาไท', 'Phaya Thai', 'กรุงเทพกลาง'],
  ['1015', 'ธนบุรี', 'Thon Buri', 'กรุงธนเหนือ'],
  ['1016', 'บางกอกใหญ่', 'Bangkok Yai', 'กรุงธนเหนือ'],
  ['1017', 'ห้วยขวาง', 'Huai Khwang', 'กรุงเทพกลาง'],
  ['1018', 'คลองสาน', 'Khlong San', 'กรุงธนเหนือ'],
  ['1019', 'ตลิ่งชัน', 'Taling Chan', 'กรุงธนเหนือ'],
  ['1020', 'บางกอกน้อย', 'Bangkok Noi', 'กรุงธนเหนือ'],
  ['1021', 'บางขุนเทียน', 'Bang Khun Thian', 'กรุงธนใต้'],
  ['1022', 'ภาษีเจริญ', 'Phasi Charoen', 'กรุงธนใต้'],
  ['1023', 'หนองแขม', 'Nong Khaem', 'กรุงธนใต้'],
  ['1024', 'ราษฎร์บูรณะ', 'Rat Burana', 'กรุงธนใต้'],
  ['1025', 'บางพลัด', 'Bang Phlat', 'กรุงธนเหนือ'],
  ['1026', 'ดินแดง', 'Din Daeng', 'กรุงเทพกลาง'],
  ['1027', 'บึงกุ่ม', 'Bueng Kum', 'กรุงเทพตะวันออก'],
  ['1028', 'สาทร', 'Sathon', 'กรุงเทพใต้'],
  ['1029', 'บางซื่อ', 'Bang Sue', 'กรุงเทพเหนือ'],
  ['1030', 'จตุจักร', 'Chatuchak', 'กรุงเทพเหนือ'],
  ['1031', 'บางคอแหลม', 'Bang Kho Laem', 'กรุงเทพใต้'],
  ['1032', 'ประเวศ', 'Prawet', 'กรุงเทพตะวันออก'],
  ['1033', 'คลองเตย', 'Khlong Toei', 'กรุงเทพใต้'],
  ['1034', 'สวนหลวง', 'Suan Luang', 'กรุงเทพใต้'],
  ['1035', 'จอมทอง', 'Chom Thong', 'กรุงธนเหนือ'],
  ['1036', 'ดอนเมือง', 'Don Mueang', 'กรุงเทพเหนือ'],
  ['1037', 'ราชเทวี', 'Ratchathewi', 'กรุงเทพกลาง'],
  ['1038', 'ลาดพร้าว', 'Lat Phrao', 'กรุงเทพเหนือ'],
  ['1039', 'วัฒนา', 'Watthana', 'กรุงเทพใต้'],
  ['1040', 'บางแค', 'Bang Khae', 'กรุงธนใต้'],
  ['1041', 'หลักสี่', 'Lak Si', 'กรุงเทพเหนือ'],
  ['1042', 'สายไหม', 'Sai Mai', 'กรุงเทพเหนือ'],
  ['1043', 'คันนายาว', 'Khan Na Yao', 'กรุงเทพตะวันออก'],
  ['1044', 'สะพานสูง', 'Saphan Sung', 'กรุงเทพตะวันออก'],
  ['1045', 'วังทองหลาง', 'Wang Thonglang', 'กรุงเทพกลาง'],
  ['1046', 'คลองสามวา', 'Khlong Sam Wa', 'กรุงเทพตะวันออก'],
  ['1047', 'บางนา', 'Bang Na', 'กรุงเทพใต้'],
  ['1048', 'ทวีวัฒนา', 'Thawi Watthana', 'กรุงธนเหนือ'],
  ['1049', 'ทุ่งครุ', 'Thung Khru', 'กรุงธนใต้'],
  ['1050', 'บางบอน', 'Bang Bon', 'กรุงธนใต้'],
];

/**
 * Builds the official 50 BMA districts (DOPA codes 1001–1050) reference dataset.
 */
export async function buildBangkokDistrictsData() {
  const nowIso = new Date().toISOString();
  const datasetId = 'bangkok:ref:dopa_districts_50';
  const resourceId = `${datasetId}:res:districts_table`;
  const searchText = [
    'รายชื่อเขตกรุงเทพมหานคร 50 เขต กทม รหัสกรมการปกครอง DOPA กลุ่มเขต',
    ...BANGKOK_DISTRICTS.map(([code, th, en, zone]) => `${code} เขต${th} ${en} ${zone}`),
  ].join(' ');
  const embedding = await generateEmbedding(searchText);
  const contentHash = crypto.createHash('sha256').update(JSON.stringify(BANGKOK_DISTRICTS)).digest('hex');

  const dataset = {
    id: datasetId,
    external_id: 'dopa_districts_50',
    province_slug: 'bangkok',
    source_id: 'bangkok_civic_geo',
    title: 'ข้อมูลโครงสร้างการปกครอง 50 เขต กรุงเทพมหานคร (รหัส DOPA และกลุ่มเขต)',
    description:
      'ตารางอ้างอิง 50 เขตของกรุงเทพมหานคร พร้อมรหัสกรมการปกครอง (1001–1050) ชื่อภาษาไทย/อังกฤษ และกลุ่มเขตปฏิบัติราชการ 6 กลุ่ม สำหรับสืบค้นข้อมูลเชิงพื้นที่ กทม.',
    organization: 'กรมการปกครอง (DOPA) / กรุงเทพมหานคร',
    category: 'demographics',
    tags: ['กรุงเทพมหานคร', 'กทม', '50 เขต', 'DOPA', 'รหัสปกครอง'],
    formats: ['JSON', 'TABLE'],
    license: 'Open Government Data (Public Reference)',
    update_frequency: 'annual',
    source_url: 'https://stat.bora.dopa.go.th/',
    source_created_at: nowIso,
    source_modified_at: nowIso,
    content_hash: contentHash,
    search_text: searchText.slice(0, 4000),
    embedding: formatEmbeddingForDb(embedding),
    raw_metadata: { district_total: BANGKOK_DISTRICTS.length, province_code: '10' },
    fetched_at: nowIso,
    updated_at: nowIso,
  };

  const resource = {
    id: resourceId,
    dataset_id: datasetId,
    name: 'ตาราง 50 เขต กรุงเทพมหานคร (DOPA Code 1001–1050)',
    format: 'TABLE',
    url: 'https://stat.bora.dopa.go.th/',
    size_bytes: null,
    mimetype: 'application/json',
    last_modified: nowIso,
    row_count: BANGKOK_DISTRICTS.length,
    columns: ['รหัสเขต', 'ชื่อเขต', 'district_en', 'กลุ่มเขต'],
    extracted_text: BANGKOK_DISTRICTS.slice(0, 15).map(([c, th, en, z]) => `${c} เขต${th} (${en}) · ${z}`).join('\n'),
    content_hash: contentHash,
    hydrated_at: nowIso,
  };

  const tabularRecords = BANGKOK_DISTRICTS.map(([code, th, en, zone], idx) => ({
    dataset_id: datasetId,
    resource_id: resourceId,
    province_slug: 'bangkok',
    row_index: idx + 1,
    record_data: {
      รหัสเขต: code,
      ชื่อเขต: `เขต${th}`,
      district_en: en,
      กลุ่มเขต: zone,
    },
    row_text: `${code} เขต${th} ${en} ${zone} กรุงเทพมหานคร`,
  }));

  return {
    datasets: [dataset],
    resources: [resource],
    tabularRecords,
    sourceResult: { ok: true, count: BANGKOK_DISTRICTS.length },
  };
}

/**
 * Builds structured Bangkok civic datasets:
 * 1. Official 50 BMA districts (DOPA codes 1001–1050)
 * 2. Live civic problem reports from Bangkok Traffy Fondue Open Public API (latest 100 tickets)
 */
export async function buildBangkokCivicData() {
  const nowIso = new Date().toISOString();
  const dist = await buildBangkokDistrictsData();
  const datasets = [...dist.datasets];
  const resources = [...dist.resources];
  const tabularRecords = [...dist.tabularRecords];
  const sourceResults = {
    bangkok_civic_geo: dist.sourceResult,
  };

  // 2. Bangkok Traffy Fondue live public reports (latest 100 tickets)
  try {
    const traffyUrl = 'https://publicapi.traffy.in.th/share/teamchadchart/search?limit=100';
    const data = await httpGetJson(traffyUrl, { timeoutMs: 12000 });
    const rows = Array.isArray(data?.results) ? data.results : [];
    const totalAllTime = Number(data?.total || rows.length);

    if (rows.length > 0) {
      const datasetId = 'bangkok:traffy:live_reports';
      const resourceId = `${datasetId}:res:latest_100`;
      const searchText = [
        'Traffy Fondue กรุงเทพมหานคร กทม แจ้งปัญหาเมือง ถนน ทางเท้า น้ำท่วม ขยะ จราจร ไฟส่องสว่าง',
        ...rows.slice(0, 30).map((r) => `${r.address || ''} ${r.description || ''} ${r.state || ''}`),
      ]
        .join(' ')
        .slice(0, 4000);
      const embedding = await generateEmbedding(searchText);
      const contentHash = crypto
        .createHash('sha256')
        .update(`${rows[0]?.ticket_id || ''}:${rows.length}:${totalAllTime}`)
        .digest('hex');

      datasets.push({
        id: datasetId,
        external_id: 'traffy_fondue_live_reports',
        province_slug: 'bangkok',
        source_id: 'bangkok_traffy_fondue',
        title: `ข้อมูลรับแจ้งปัญหาเมือง กทม. ล่าสุด (Traffy Fondue · สะสม ${totalAllTime.toLocaleString()} เรื่อง)`,
        description:
          'ข้อมูลเปิดเรื่องร้องเรียนและแจ้งปัญหาเมืองของกรุงเทพมหานครผ่านระบบ Traffy Fondue (ถนน ทางเท้า น้ำท่วม ขยะ แสงสว่าง จราจร) อัปเดตต่อเนื่องจาก Public API ของ กทม./สวทช.',
        organization: 'กรุงเทพมหานคร (กทม.) / สวทช. (NECTEC)',
        category: 'infrastructure',
        tags: ['กรุงเทพมหานคร', 'กทม', 'Traffy Fondue', 'ปัญหาเมือง', 'ทางเท้า', 'ถนน', 'จราจร'],
        formats: ['JSON', 'TABLE'],
        license: 'Public Open API (BMA / Traffy Fondue)',
        update_frequency: 'hourly',
        source_url: 'https://fondue.traffy.in.th/bangkok',
        source_created_at: nowIso,
        source_modified_at: nowIso,
        content_hash: contentHash,
        search_text: searchText,
        embedding: formatEmbeddingForDb(embedding),
        raw_metadata: { total_all_time: totalAllTime, sample_fetched: rows.length },
        fetched_at: nowIso,
        updated_at: nowIso,
      });

      resources.push({
        id: resourceId,
        dataset_id: datasetId,
        name: 'รายงานปัญหาเมือง กทม. ล่าสุด 100 รายการ (Traffy Fondue API)',
        format: 'JSON',
        url: traffyUrl,
        size_bytes: null,
        mimetype: 'application/json',
        last_modified: nowIso,
        row_count: totalAllTime,
        columns: ['ticket_id', 'สถานะ', 'ประเภท', 'ที่อยู่', 'รายละเอียด', 'เวลาแจ้ง', 'พิกัด'],
        extracted_text: rows
          .slice(0, 5)
          .map((r) => `${r.ticket_id} [${r.state || ''}] ${r.address || ''}: ${String(r.description || '').slice(0, 120)}`)
          .join('\n')
          .slice(0, 2000),
        content_hash: contentHash,
        hydrated_at: nowIso,
      });

      rows.forEach((r, idx) => {
        const types = Array.isArray(r.problem_type_abdul)
          ? r.problem_type_abdul.filter(Boolean).join(', ')
          : String(r.type || '');
        const coords = Array.isArray(r.coords) ? r.coords.join(',') : '';
        const rec = {
          ticket_id: String(r.ticket_id || ''),
          สถานะ: String(r.state || ''),
          ประเภท: types || 'ทั่วไป',
          ที่อยู่: String(r.address || '').slice(0, 240),
          รายละเอียด: String(r.description || '').replace(/\s+/g, ' ').slice(0, 350),
          เวลาแจ้ง: String(r.timestamp || ''),
          พิกัด: coords,
        };
        tabularRecords.push({
          dataset_id: datasetId,
          resource_id: resourceId,
          province_slug: 'bangkok',
          row_index: idx + 1,
          record_data: rec,
          row_text: `${rec.ticket_id} ${rec.สถานะ} ${rec.ประเภท} ${rec.ที่อยู่} ${rec.รายละเอียด}`.slice(0, 1500),
        });
      });

      sourceResults.bangkok_traffy_fondue = { ok: true, count: rows.length };
    } else {
      sourceResults.bangkok_traffy_fondue = { ok: true, count: 0 };
    }
  } catch (err) {
    sourceResults.bangkok_traffy_fondue = { ok: false, count: 0, error: err.message };
  }

  return { datasets, resources, tabularRecords, sourceResults };
}
