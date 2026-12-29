import crypto from 'node:crypto';
import { PROVINCES } from './provinces.mjs';
import { httpGetJson } from '../lib/http.mjs';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

const BANGKOK_TRAFFY_URL = 'https://publicapi.traffy.in.th/share/teamchadchart/search?limit=100';
const TRAFFY_STAT_79_URL =
  'https://api.traffy.in.th/postgrest/stat_snapshots?crontab_query_id=eq.79&select=crontab_query_id,stats_data,updated_at';
const TRAFFY_STAT_80_URL =
  'https://api.traffy.in.th/postgrest/stat_snapshots?crontab_query_id=eq.80&select=crontab_query_id,stats_data,updated_at';
const PHUKET_TRAFFY_URL =
  'https://api.traffy.in.th/premium-org-fondue/geojson/v2?org_key=phuket&limit=100';
const HATYAI_TRAFFY_URL =
  'https://api.traffy.in.th/premium-org-fondue/geojson/v2?org_key=hatyaiflood&limit=100';

function normalizeThaiProvinceName(raw) {
  return String(raw || '')
    .trim()
    .replace(/^จังหวัด\s*/, '')
    .replace(/^จ\.\s*/, '')
    .replace(/ประจวบคิรีขันธ์/g, 'ประจวบคีรีขันธ์')
    .replace(/กาฬสินธ์ุ/g, 'กาฬสินธุ์')
    .replace(/กรุงเทพฯ/g, 'กรุงเทพมหานคร')
    .trim();
}

const PROVINCE_BY_NAME = new Map(PROVINCES.map((p) => [p.name_th, p]));

async function buildBangkokLiveReports(nowIso) {
  const data = await httpGetJson(BANGKOK_TRAFFY_URL, { timeoutMs: 12000 });
  const rows = Array.isArray(data?.results) ? data.results : [];
  const totalAllTime = Number(data?.total || rows.length);
  if (rows.length === 0) return null;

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

  const dataset = {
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
  };

  const resource = {
    id: resourceId,
    dataset_id: datasetId,
    name: 'รายงานปัญหาเมือง กทม. ล่าสุด 100 รายการ (Traffy Fondue API)',
    format: 'JSON',
    url: BANGKOK_TRAFFY_URL,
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
  };

  const tabularRecords = rows.map((r, idx) => {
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
    return {
      dataset_id: datasetId,
      resource_id: resourceId,
      province_slug: 'bangkok',
      row_index: idx + 1,
      record_data: rec,
      row_text: `${rec.ticket_id} ${rec.สถานะ} ${rec.ประเภท} ${rec.ที่อยู่} ${rec.รายละเอียด}`.slice(0, 1500),
    };
  });

  return { dataset, resource, tabularRecords, count: rows.length };
}

async function buildNationalProvinceStats(nowIso) {
  const [stat80Res, stat79Res] = await Promise.allSettled([
    httpGetJson(TRAFFY_STAT_80_URL, { timeoutMs: 12000 }),
    httpGetJson(TRAFFY_STAT_79_URL, { timeoutMs: 12000 }),
  ]);

  if (stat80Res.status !== 'fulfilled') {
    throw stat80Res.reason || new Error('Traffy stat_snapshots 80 failed');
  }

  const snap80 = Array.isArray(stat80Res.value) ? stat80Res.value[0] : null;
  const rawRows = Array.isArray(snap80?.stats_data) ? snap80.stats_data : [];
  if (rawRows.length === 0) return null;

  const snap79 =
    stat79Res.status === 'fulfilled' && Array.isArray(stat79Res.value) ? stat79Res.value[0] : null;
  const overviewMetrics = Array.isArray(snap79?.stats_data) ? snap79.stats_data : [];
  const overallStats = overviewMetrics.find((m) => m.metric_type === 'overall_stats')?.data || {};
  const ratingStats = overviewMetrics.find((m) => m.metric_type === 'rating_30days')?.data || {};
  const topProblems = overviewMetrics.find((m) => m.metric_type === 'top_problems_30days')?.data || [];

  const sorted = [...rawRows].sort(
    (a, b) => (Number(b.total_messages) || 0) - (Number(a.total_messages) || 0)
  );
  const totalNationalReports = Number(
    overallStats.total_reports || sorted.reduce((sum, r) => sum + (Number(r.total_messages) || 0), 0)
  );
  const snapshotUpdatedAt = snap80?.updated_at || nowIso;

  const datasetId = 'bangkok:traffy:national_province_stats';
  const resourceId = `${datasetId}:res:all_77`;
  const searchText = [
    'สถิติ Traffy Fondue 77 จังหวัดทั่วไทย เรื่องแจ้งสะสม อัตราแก้ไขสำเร็จ หน่วยงานที่ใช้งาน เปรียบเทียบจังหวัด',
    ...sorted
      .slice(0, 30)
      .map((r) => `${r.province_name} ${r.total_messages} เรื่อง แก้ไข ${r.finish_percentage}%`),
  ]
    .join(' ')
    .slice(0, 4000);

  const embedding = await generateEmbedding(searchText);
  const contentHash = crypto
    .createHash('sha256')
    .update(`${snapshotUpdatedAt}:${sorted.length}:${totalNationalReports}`)
    .digest('hex');

  const dataset = {
    id: datasetId,
    external_id: 'traffy_national_province_stats_77',
    province_slug: 'bangkok',
    source_id: 'bangkok_traffy_fondue',
    title: `สถิติการรับแจ้งและแก้ไขปัญหาเมือง Traffy Fondue ครบ ${sorted.length} จังหวัดทั่วไทย (สะสม ${totalNationalReports.toLocaleString()} เรื่อง)`,
    description:
      'ตารางเปรียบเทียบสถิติการใช้งาน Traffy Fondue ครบ 77 จังหวัดทั่วประเทศ ทั้งจำนวนเรื่องแจ้งสะสม จำนวนหน่วยงาน อัตราการแก้ไขสำเร็จ (%) เวลารับเรื่องมัธยฐาน และเวลาแก้ไขมัธยฐาน จาก PostgREST Stat Snapshots ของ สวทช.',
    organization: 'สวทช. (NECTEC) / Traffy Fondue',
    category: 'infrastructure',
    tags: ['Traffy Fondue', '77 จังหวัด', 'สถิติ', 'ปัญหาเมือง', 'เปรียบเทียบ', 'ทั่วไทย'],
    formats: ['JSON', 'TABLE'],
    license: 'Public Open API (Traffy Fondue Stat Snapshots)',
    update_frequency: 'daily',
    source_url: 'https://fondue.traffy.in.th/',
    source_created_at: snapshotUpdatedAt,
    source_modified_at: snapshotUpdatedAt,
    content_hash: contentHash,
    search_text: searchText,
    embedding: formatEmbeddingForDb(embedding),
    raw_metadata: {
      province_count: sorted.length,
      snapshot_updated_at: snapshotUpdatedAt,
      national_summary: {
        unique_users: overallStats.unique_users ?? null,
        total_reports: totalNationalReports,
        finished_reports: overallStats.finished_reports ?? null,
        average_stars: ratingStats.average_stars ?? null,
        total_raters: ratingStats.total_raters ?? null,
        top_problems_30days: topProblems,
      },
    },
    fetched_at: nowIso,
    updated_at: nowIso,
  };

  const resource = {
    id: resourceId,
    dataset_id: datasetId,
    name: `ตารางสถิติ Traffy Fondue ครบ ${sorted.length} จังหวัดทั่วไทย`,
    format: 'TABLE',
    url: TRAFFY_STAT_80_URL,
    size_bytes: null,
    mimetype: 'application/json',
    last_modified: snapshotUpdatedAt,
    row_count: sorted.length,
    columns: [
      'อันดับ',
      'จังหวัด',
      'province_slug',
      'เรื่องแจ้งสะสม',
      'หน่วยงานที่ใช้งาน',
      'อัตราแก้ไขสำเร็จ (%)',
      'เวลารับเรื่องมัธยฐาน (ชม.)',
      'เวลาแก้ไขมัธยฐาน (วัน)',
      'อัปเดตล่าสุด',
    ],
    extracted_text: sorted
      .slice(0, 10)
      .map(
        (r, i) =>
          `${i + 1}. ${r.province_name}: ${Number(r.total_messages || 0).toLocaleString()} เรื่อง (แก้ไขสำเร็จ ${r.finish_percentage}%)`
      )
      .join('\n')
      .slice(0, 2000),
    content_hash: contentHash,
    hydrated_at: nowIso,
  };

  const tabularRecords = sorted.map((r, idx) => {
    const provName = normalizeThaiProvinceName(r.province_name);
    const provObj = PROVINCE_BY_NAME.get(provName);
    const acceptHrs =
      r.median_accept_time_sec !== null && r.median_accept_time_sec !== undefined
        ? Number((Number(r.median_accept_time_sec) / 3600).toFixed(1))
        : null;
    const finishDays =
      r.median_finish_time_sec !== null && r.median_finish_time_sec !== undefined
        ? Number((Number(r.median_finish_time_sec) / 86400).toFixed(1))
        : null;
    const rec = {
      อันดับ: idx + 1,
      จังหวัด: provName,
      province_slug: provObj?.slug || '',
      เรื่องแจ้งสะสม: Number(r.total_messages || 0),
      หน่วยงานที่ใช้งาน: Number(r.total_agencies || 0),
      'อัตราแก้ไขสำเร็จ (%)': Number(r.finish_percentage ?? 0),
      'เวลารับเรื่องมัธยฐาน (ชม.)': acceptHrs,
      'เวลาแก้ไขมัธยฐาน (วัน)': finishDays,
      อัปเดตล่าสุด: String(r.last_activity || snapshotUpdatedAt),
    };
    return {
      dataset_id: datasetId,
      resource_id: resourceId,
      province_slug: 'bangkok',
      row_index: idx + 1,
      record_data: rec,
      row_text: `อันดับ ${rec['อันดับ']} จังหวัด${provName} ${provName} ${rec.province_slug} Traffy Fondue เรื่องแจ้งสะสม ${rec['เรื่องแจ้งสะสม']} หน่วยงาน ${rec['หน่วยงานที่ใช้งาน']} แก้ไขสำเร็จ ${rec['อัตราแก้ไขสำเร็จ (%)']}%`.slice(
        0,
        1500
      ),
    };
  });

  return { dataset, resource, tabularRecords, count: sorted.length };
}

async function buildCityGeoJsonReports({
  provinceSlug,
  sourceId,
  datasetId,
  externalId,
  url,
  timeoutMs,
  titlePrefix,
  description,
  organization,
  sourceUrl,
  tags,
  strictProvinceTh,
  nowIso,
}) {
  const data = await httpGetJson(url, { timeoutMs });
  const features = Array.isArray(data?.features) ? data.features : [];
  const totalAllTime = Number(data?.total || features.length);

  const filtered = features.filter((f) => {
    const p = normalizeThaiProvinceName(f?.properties?.province);
    if (strictProvinceTh) return p === strictProvinceTh;
    return true;
  });

  if (filtered.length === 0) return null;

  const resourceId = `${datasetId}:res:latest_100`;
  const searchText = [
    `${titlePrefix} Traffy Fondue ปัญหาเมือง`,
    ...filtered
      .slice(0, 30)
      .map((f) => `${f.properties?.district || ''} ${f.properties?.address || ''} ${f.properties?.description || ''}`),
  ]
    .join(' ')
    .slice(0, 4000);

  const embedding = await generateEmbedding(searchText);
  const firstTicket = filtered[0]?.properties?.ticket_id || '';
  const contentHash = crypto
    .createHash('sha256')
    .update(`${firstTicket}:${filtered.length}:${totalAllTime}`)
    .digest('hex');

  const dataset = {
    id: datasetId,
    external_id: externalId,
    province_slug: provinceSlug,
    source_id: sourceId,
    title: `${titlePrefix} (Traffy Fondue · สะสม ${totalAllTime.toLocaleString()} เรื่อง)`,
    description,
    organization,
    category: 'infrastructure',
    tags,
    formats: ['JSON', 'TABLE'],
    license: 'Public Open API (Traffy Fondue)',
    update_frequency: 'hourly',
    source_url: sourceUrl,
    source_created_at: nowIso,
    source_modified_at: nowIso,
    content_hash: contentHash,
    search_text: searchText,
    embedding: formatEmbeddingForDb(embedding),
    raw_metadata: {
      total_all_time: totalAllTime,
      sample_fetched: features.length,
      filtered_province_count: filtered.length,
    },
    fetched_at: nowIso,
    updated_at: nowIso,
  };

  const resource = {
    id: resourceId,
    dataset_id: datasetId,
    name: `รายงานล่าสุด ${filtered.length} รายการ (${titlePrefix})`,
    format: 'JSON',
    url,
    size_bytes: null,
    mimetype: 'application/json',
    last_modified: nowIso,
    row_count: totalAllTime,
    columns: ['ticket_id', 'สถานะ', 'ประเภท', 'อำเภอ', 'หน่วยงาน', 'ที่อยู่', 'รายละเอียด', 'เวลาแจ้ง', 'พิกัด'],
    extracted_text: filtered
      .slice(0, 5)
      .map((f) => {
        const pr = f.properties || {};
        return `${pr.ticket_id || ''} [${pr.state || ''}] ${pr.address || ''}: ${String(pr.description || '').slice(0, 120)}`;
      })
      .join('\n')
      .slice(0, 2000),
    content_hash: contentHash,
    hydrated_at: nowIso,
  };

  const tabularRecords = filtered.map((f, idx) => {
    const pr = f.properties || {};
    const typeList = Array.isArray(pr.problem_type_fondue)
      ? pr.problem_type_fondue
      : Array.isArray(pr.problem_type_abdul)
        ? pr.problem_type_abdul
        : [];
    const orgList = Array.isArray(pr.org) ? pr.org.filter(Boolean).slice(0, 3) : [];
    const coords = Array.isArray(f.geometry?.coordinates) ? f.geometry.coordinates.join(',') : '';
    const rec = {
      ticket_id: String(pr.ticket_id || ''),
      สถานะ: String(pr.state || pr.status || ''),
      ประเภท: typeList.filter(Boolean).join(', ') || 'ทั่วไป',
      อำเภอ: String(pr.district || ''),
      หน่วยงาน: orgList.join(', '),
      ที่อยู่: String(pr.address || '').slice(0, 240),
      รายละเอียด: String(pr.description || '').replace(/\s+/g, ' ').slice(0, 350),
      เวลาแจ้ง: String(pr.timestamp || ''),
      พิกัด: coords,
    };
    return {
      dataset_id: datasetId,
      resource_id: resourceId,
      province_slug: provinceSlug,
      row_index: idx + 1,
      record_data: rec,
      row_text: `${rec.ticket_id} ${rec.สถานะ} ${rec.ประเภท} ${rec.อำเภอ} ${rec.หน่วยงาน} ${rec.ที่อยู่} ${rec.รายละเอียด}`.slice(
        0,
        1500
      ),
    };
  });

  return { dataset, resource, tabularRecords, count: filtered.length };
}

/**
 * Batch-fetches Traffy Fondue datasets:
 * - Bangkok live tickets (`bangkok:traffy:live_reports`) + 77-province stats (`bangkok:traffy:national_province_stats`)
 * - Phuket live tickets (`phuket:traffy:live_reports`)
 * - Songkhla / Hat Yai live tickets (`songkhla:traffy:live_reports`, strictly filtered to Songkhla)
 */
export async function fetchTraffyDataBatch(provinceSlugs = []) {
  const uniqueSlugs = new Set(provinceSlugs.filter(Boolean));
  const nowIso = new Date().toISOString();

  const datasets = [];
  const resources = [];
  const tabularRecords = [];
  const sourceResults = {};

  if (uniqueSlugs.has('bangkok')) {
    const [bkkLiveRes, statsRes] = await Promise.allSettled([
      buildBangkokLiveReports(nowIso),
      buildNationalProvinceStats(nowIso),
    ]);
    let okCount = 0;
    let totalRows = 0;
    const errs = [];
    for (const res of [bkkLiveRes, statsRes]) {
      if (res.status === 'fulfilled' && res.value) {
        datasets.push(res.value.dataset);
        resources.push(res.value.resource);
        tabularRecords.push(...res.value.tabularRecords);
        okCount++;
        totalRows += res.value.count;
      } else if (res.status === 'rejected') {
        errs.push(res.reason?.message || 'Traffy fetch error');
      }
    }
    sourceResults.bangkok_traffy_fondue =
      okCount > 0
        ? { ok: true, count: totalRows, ...(errs.length ? { note: errs.join('; ') } : {}) }
        : { ok: false, count: 0, error: errs.join('; ') || 'No Bangkok Traffy data' };
  }

  if (uniqueSlugs.has('phuket')) {
    try {
      const phuket = await buildCityGeoJsonReports({
        provinceSlug: 'phuket',
        sourceId: 'phuket_traffy_fondue',
        datasetId: 'phuket:traffy:live_reports',
        externalId: 'traffy_fondue_phuket_live',
        url: PHUKET_TRAFFY_URL,
        timeoutMs: 15000,
        titlePrefix: 'ข้อมูลรับแจ้งปัญหาเมืองจังหวัดภูเก็ต ล่าสุด',
        description:
          'ข้อมูลเปิดเรื่องร้องเรียนและแจ้งปัญหาเมืองจังหวัดภูเก็ตผ่านระบบ Traffy Fondue (ป้าย ถนน แสงสว่าง ขยะ จราจร น้ำท่วม) อัปเดตต่อเนื่องจาก Public GeoJSON API',
        organization: 'จังหวัดภูเก็ต / สวทช. (NECTEC)',
        sourceUrl: 'https://fondue.traffy.in.th/phuket',
        tags: ['ภูเก็ต', 'Traffy Fondue', 'ปัญหาเมือง', 'ร้องเรียน', 'เทศบาล'],
        strictProvinceTh: 'ภูเก็ต',
        nowIso,
      });
      if (phuket) {
        datasets.push(phuket.dataset);
        resources.push(phuket.resource);
        tabularRecords.push(...phuket.tabularRecords);
        sourceResults.phuket_traffy_fondue = { ok: true, count: phuket.count };
      } else {
        sourceResults.phuket_traffy_fondue = { ok: true, count: 0 };
      }
    } catch (err) {
      sourceResults.phuket_traffy_fondue = { ok: false, count: 0, error: err.message };
    }
  }

  if (uniqueSlugs.has('songkhla')) {
    try {
      const songkhla = await buildCityGeoJsonReports({
        provinceSlug: 'songkhla',
        sourceId: 'songkhla_traffy_fondue',
        datasetId: 'songkhla:traffy:live_reports',
        externalId: 'traffy_fondue_songkhla_live',
        url: HATYAI_TRAFFY_URL,
        timeoutMs: 25000,
        titlePrefix: 'ข้อมูลศูนย์รับแจ้งปัญหาและน้ำท่วมหาดใหญ่–สงขลา ล่าสุด',
        description:
          'ข้อมูลเปิดจากศูนย์รับแจ้งปัญหาและช่วยเหลือน้ำท่วมหาดใหญ่–สงขลา ผ่านระบบ Traffy Fondue (คัดกรองเฉพาะพื้นที่จังหวัดสงขลาจาก Public GeoJSON API)',
        organization: 'หาดใหญ่–สงขลา / สวทช. (NECTEC)',
        sourceUrl: 'https://fondue.traffy.in.th/hatyaiflood',
        tags: ['สงขลา', 'หาดใหญ่', 'Traffy Fondue', 'น้ำท่วม', 'ปัญหาเมือง'],
        strictProvinceTh: 'สงขลา',
        nowIso,
      });
      if (songkhla) {
        datasets.push(songkhla.dataset);
        resources.push(songkhla.resource);
        tabularRecords.push(...songkhla.tabularRecords);
        sourceResults.songkhla_traffy_fondue = { ok: true, count: songkhla.count };
      } else {
        sourceResults.songkhla_traffy_fondue = { ok: true, count: 0 };
      }
    } catch (err) {
      sourceResults.songkhla_traffy_fondue = { ok: false, count: 0, error: err.message };
    }
  }

  return { datasets, resources, tabularRecords, sourceResults };
}
