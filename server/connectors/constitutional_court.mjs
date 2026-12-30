import crypto from 'node:crypto';
import readXlsxFile from 'read-excel-file/node';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

const CKAN_PORTAL = 'https://opendata.constitutionalcourt.or.th';
const CKAN_SEARCH_URL = `${CKAN_PORTAL}/api/3/action/package_search?rows=50`;
const RULINGS_PORTAL_URL = 'https://constitutionalcourt.or.th/th/USearchList?cat=7&subcat=33';
const ORDERS_PORTAL_URL = 'https://constitutionalcourt.or.th/th/USearchList?cat=7&subcat=8';
const SOURCE_ID = 'bangkok_constitutional_court';
const PROVINCE_SLUG = 'bangkok';
const AGENCY = 'สำนักงานศาลรัฐธรรมนูญ (Open Data)';
const LICENSE = 'Open Data (สำนักงานศาลรัฐธรรมนูญ)';
const UPDATE_FREQ = 'รายวัน/รายเดือน';

const UA = { 'User-Agent': 'ThaiGovDataHub/3.4 (open-data-sync)' };

function cleanStr(val) {
  return String(val ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sha256(str) {
  return crypto.createHash('sha256').update(String(str)).digest('hex');
}

async function fetchBuffer(url, timeoutMs = 25000) {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`Fetch failed (${url}): HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function fetchJson(url, timeoutMs = 20000) {
  const res = await fetch(url, { headers: { ...UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`JSON fetch failed (${url}): HTTP ${res.status}`);
  return res.json();
}

async function fetchText(url, timeoutMs = 20000) {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`Text fetch failed (${url}): HTTP ${res.status}`);
  return res.text();
}

async function readXlsxRows(url) {
  const buf = await fetchBuffer(url);
  const sheets = await readXlsxFile(buf);
  return Array.isArray(sheets) && sheets[0]?.data ? sheets[0].data : Array.isArray(sheets) ? sheets : [];
}

function parseSimpleCsv(text) {
  const cleanText = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleanText[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cleanStr(field));
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && cleanText[i + 1] === '\n') i++;
      row.push(cleanStr(field));
      field = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(cleanStr(field));
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

function parseCaseIdScore(id) {
  const m = String(id).match(/^(\d+)\s*\/\s*(\d{4})$/);
  if (!m) return { year: 0, num: 0 };
  return { year: Number(m[2]) || 0, num: Number(m[1]) || 0 };
}

function cleanCaseIds(rawStr, maxItems = 12) {
  const seen = new Set();
  const items = [];
  for (const part of cleanStr(rawStr).split(',')) {
    const token = cleanStr(part);
    if (!token || seen.has(token)) continue;
    seen.add(token);
    items.push(token);
  }
  items.sort((a, b) => {
    const sa = parseCaseIdScore(a);
    const sb = parseCaseIdScore(b);
    if (sb.year !== sa.year) return sb.year - sa.year;
    if (sb.num !== sa.num) return sb.num - sa.num;
    return b.localeCompare(a, 'en');
  });
  return {
    count: items.length,
    latest: items.slice(0, maxItems).join(', '),
    has2569: items.some((x) => x.endsWith('/2569')),
  };
}

function toIntOrNull(val) {
  if (val === null || val === undefined || cleanStr(val) === '') return null;
  const n = Number(String(val).replace(/,/g, '').trim());
  return Number.isFinite(n) ? Math.round(n) : null;
}

function makeTabularRows({ datasetId, resourceId, rows, prefixKeyword = 'ศาลรัฐธรรมนูญ' }) {
  return rows.map((recordData, idx) => ({
    dataset_id: datasetId,
    resource_id: resourceId,
    province_slug: PROVINCE_SLUG,
    row_index: idx,
    record_data: recordData,
    row_text: `${prefixKeyword} ${Object.values(recordData)
      .filter((v) => v !== null && v !== undefined && v !== '')
      .join(' ')}`.slice(0, 2000),
  }));
}

/**
 * Fetches official Constitutional Court Open Data from opendata.constitutionalcourt.or.th (CKAN API).
 */
export async function fetchConstitutionalCourtBundle() {
  const nowIso = new Date().toISOString();
  const datasets = [];
  const resources = [];
  const tabularRecords = [];

  try {
    const catalogJson = await fetchJson(CKAN_SEARCH_URL);
    if (!catalogJson?.success || !Array.isArray(catalogJson?.result?.results)) {
      throw new Error('Unexpected CKAN package_search response from Constitutional Court Open Data');
    }
    const pkgs = catalogJson.result.results;
    const pkgMap = new Map(pkgs.map((p) => [p.name, p]));

    const getRes = (pkgName, idx = 0) => pkgMap.get(pkgName)?.resources?.[idx] || null;
    const getUpdated = (pkgName) => pkgMap.get(pkgName)?.metadata_modified || nowIso;

    const rulingsStatRes = getRes('rulings_orders_stat');
    const caseStatRes = getRes('case_stat');
    const constRelateRes = getRes('constitution_relate');
    const constRelateStatRes = getRes('constitution_relate_stat');
    const judgeRes = getRes('judge_all');
    const timeUsedResources = pkgMap.get('time_used')?.resources || [];

    // Fetch all tabular files in parallel
    const [rulingsStatRows, caseStatCsv, constRelateRows, judgeCsv, ...timeUsedParsed] = await Promise.all([
      rulingsStatRes?.url ? readXlsxRows(rulingsStatRes.url) : Promise.resolve([]),
      caseStatRes?.url ? fetchText(caseStatRes.url) : Promise.resolve(''),
      constRelateRes?.url ? readXlsxRows(constRelateRes.url) : Promise.resolve([]),
      judgeRes?.url ? fetchText(judgeRes.url) : Promise.resolve(''),
      ...timeUsedResources.map(async (r) => ({
        resource: r,
        rows: r?.url ? await readXlsxRows(r.url) : [],
      })),
    ]);

    // ------------------------------------------------------------
    // 1. Yearly Case Stats (2541–2569)
    // ------------------------------------------------------------
    const yearMap = new Map();
    let nullYearRulings = 0;
    let nullYearOrders = 0;

    for (const row of rulingsStatRows.slice(1)) {
      const yStr = cleanStr(row?.[0]);
      const rulings = toIntOrNull(row?.[1]) ?? 0;
      const orders = toIntOrNull(row?.[2]) ?? 0;
      if (!/^\d{4}$/.test(yStr)) {
        nullYearRulings += rulings;
        nullYearOrders += orders;
        continue;
      }
      const cur = yearMap.get(yStr) || {
        year: yStr,
        incoming: null,
        rulings: null,
        orders: null,
        dismissed: null,
        completed: null,
        pending: null,
      };
      cur.rulings = rulings;
      cur.orders = orders;
      yearMap.set(yStr, cur);
    }

    const caseCsvRows = parseSimpleCsv(caseStatCsv);
    for (const row of caseCsvRows.slice(1)) {
      const yStr = cleanStr(row?.[0]);
      if (!/^\d{4}$/.test(yStr)) continue;
      const cur = yearMap.get(yStr) || {
        year: yStr,
        incoming: null,
        rulings: null,
        orders: null,
        dismissed: null,
        completed: null,
        pending: null,
      };
      cur.incoming = toIntOrNull(row?.[1]);
      if (cur.rulings === null) cur.rulings = toIntOrNull(row?.[2]);
      cur.dismissed = toIntOrNull(row?.[3]);
      cur.completed = toIntOrNull(row?.[4]);
      cur.pending = toIntOrNull(row?.[5]);
      yearMap.set(yStr, cur);
    }

    const yearlyList = [...yearMap.values()].sort((a, b) => Number(b.year) - Number(a.year));
    const totalRulings = yearlyList.reduce((acc, r) => acc + (r.rulings || 0), 0) + nullYearRulings;
    const totalOrders = yearlyList.reduce((acc, r) => acc + (r.orders || 0), 0) + nullYearOrders;
    const latestYear = yearlyList[0] || {};
    const yearlyCols = [
      'ปี พ.ศ.',
      'จำนวนเรื่องเข้าสู่ศาล',
      'จำนวนคำวินิจฉัย',
      'จำนวนคำสั่ง',
      'ไม่รับ/จำหน่าย/ยก',
      'ดำเนินการเสร็จสิ้น',
      'เรื่องค้างยกไป',
    ];
    const yearlyData = yearlyList.map((r) => ({
      'ปี พ.ศ.': r.year,
      จำนวนเรื่องเข้าสู่ศาล: r.incoming,
      จำนวนคำวินิจฉัย: r.rulings,
      จำนวนคำสั่ง: r.orders,
      'ไม่รับ/จำหน่าย/ยก': r.dismissed,
      ดำเนินการเสร็จสิ้น: r.completed,
      เรื่องค้างยกไป: r.pending,
    }));

    const ds1Id = 'bangkok:ccourt:yearly_case_stats';
    const ds1Modified = getUpdated('rulings_orders_stat');
    const ds1Hash = sha256(`${ds1Id}:${ds1Modified}:${yearlyList.length}:${totalRulings}:${totalOrders}`);
    const ds1Emb = await generateEmbedding(
      `ศาลรัฐธรรมนูญ สถิติคดีรายปี คำวินิจฉัย คำสั่ง จำนวนเรื่อง พ.ศ. 2541 ถึง ${latestYear.year || '2569'} Constitutional Court Thailand case statistics rulings orders`
    );
    datasets.push({
      id: ds1Id,
      external_id: 'ccourt_yearly_case_stats',
      province_slug: PROVINCE_SLUG,
      source_id: SOURCE_ID,
      title: `สถิติคดี คำวินิจฉัย และคำสั่งศาลรัฐธรรมนูญรายปี (พ.ศ. 2541–${latestYear.year || '2569'})`,
      description: `รวบรวมสถิติรายปีจำนวนเรื่องเข้าสู่ศาล คำวินิจฉัย คำสั่ง เรื่องไม่รับ/จำหน่าย/ยก เรื่องเสร็จสิ้น และเรื่องค้างยกไปของศาลรัฐธรรมนูญ (${yearlyList.length} ปี, คำวินิจฉัยสะสม ${totalRulings.toLocaleString()} เรื่อง, คำสั่งสะสม ${totalOrders.toLocaleString()} เรื่อง)`,
      organization: AGENCY,
      category: 'law',
      tags: ['ศาลรัฐธรรมนูญ', 'สถิติคดี', 'คำวินิจฉัย', 'คำสั่งศาล', '2541-2569', 'ccourt'],
      formats: ['XLSX', 'CSV', 'HTML', 'TABLE'],
      license: LICENSE,
      update_frequency: UPDATE_FREQ,
      source_url: `${CKAN_PORTAL}/dataset/rulings_orders_stat`,
      source_created_at: null,
      source_modified_at: ds1Modified,
      content_hash: ds1Hash,
      search_text: `ศาลรัฐธรรมนูญ สถิติคดี คำวินิจฉัย คำสั่ง จำนวนคดี รายปี พ.ศ. 2541 ${latestYear.year || '2569'} constitutional court`,
      embedding: formatEmbeddingForDb(ds1Emb),
      raw_metadata: {
        total_years: yearlyList.length,
        total_rulings: totalRulings,
        total_orders: totalOrders,
        unassigned_year_rulings: nullYearRulings,
        unassigned_year_orders: nullYearOrders,
        latest_year: latestYear.year || null,
        latest_year_rulings: latestYear.rulings ?? null,
        latest_year_orders: latestYear.orders ?? null,
      },
      fetched_at: nowIso,
      updated_at: nowIso,
    });

    const ds1ResId = `${ds1Id}:table`;
    resources.push(
      {
        id: ds1ResId,
        dataset_id: ds1Id,
        name: `ตารางสถิติคดี คำวินิจฉัย และคำสั่งรายปี (${yearlyData.length} ปี)`,
        format: 'TABLE',
        url: rulingsStatRes?.url || `${CKAN_PORTAL}/dataset/rulings_orders_stat`,
        size_bytes: rulingsStatRes?.size || null,
        mimetype: 'application/json',
        last_modified: ds1Modified,
        row_count: yearlyData.length,
        columns: yearlyCols,
        extracted_text: `ปีล่าสุด พ.ศ. ${latestYear.year || '-'}: คำวินิจฉัย ${latestYear.rulings ?? '-'} เรื่อง, คำสั่ง ${latestYear.orders ?? '-'} เรื่อง`,
        content_hash: ds1Hash,
        hydrated_at: nowIso,
      },
      {
        id: `${ds1Id}:case_csv`,
        dataset_id: ds1Id,
        name: 'ไฟล์ต้นฉบับจำนวนคดีของศาลรัฐธรรมนูญ (CSV)',
        format: 'CSV',
        url: caseStatRes?.url || `${CKAN_PORTAL}/dataset/case_stat`,
        size_bytes: caseStatRes?.size || null,
        mimetype: 'text/csv',
        last_modified: caseStatRes?.last_modified || getUpdated('case_stat'),
        row_count: caseCsvRows.length - 1,
        columns: ['ปี', 'จำนวนเรื่อง', 'คำวินิจฉัย(ก)', 'ไม่รับ_จำหน่าย_ยก', 'เสร็จสิ้น', 'เรื่องค้าง_ยกไป'],
        extracted_text: '',
        content_hash: sha256(caseStatRes?.url || 'case_csv'),
        hydrated_at: null,
      },
      {
        id: `${ds1Id}:rulings_portal`,
        dataset_id: ds1Id,
        name: 'ฐานสืบค้นคำวินิจฉัยกลางศาลรัฐธรรมนูญ (ทางการ)',
        format: 'HTML',
        url: RULINGS_PORTAL_URL,
        size_bytes: null,
        mimetype: 'text/html',
        last_modified: null,
        row_count: null,
        columns: [],
        extracted_text: '',
        content_hash: sha256(RULINGS_PORTAL_URL),
        hydrated_at: null,
      },
      {
        id: `${ds1Id}:orders_portal`,
        dataset_id: ds1Id,
        name: 'ฐานสืบค้นคำสั่งศาลรัฐธรรมนูญ (ทางการ)',
        format: 'HTML',
        url: ORDERS_PORTAL_URL,
        size_bytes: null,
        mimetype: 'text/html',
        last_modified: null,
        row_count: null,
        columns: [],
        extracted_text: '',
        content_hash: sha256(ORDERS_PORTAL_URL),
        hydrated_at: null,
      }
    );
    tabularRecords.push(...makeTabularRows({ datasetId: ds1Id, resourceId: ds1ResId, rows: yearlyData }));

    // ------------------------------------------------------------
    // 2. Constitution Articles & Laws Cited in Rulings/Orders
    // ------------------------------------------------------------
    const parsedSections = [];
    for (const row of constRelateRows.slice(1)) {
      const law = cleanStr(row?.[0]);
      if (!law) continue;
      const rulingsCount = toIntOrNull(row?.[1]) ?? 0;
      const rulingInfo = cleanCaseIds(row?.[2], 12);
      const ordersCount = toIntOrNull(row?.[3]) ?? 0;
      const orderInfo = cleanCaseIds(row?.[4], 12);
      parsedSections.push({
        law,
        rulingsCount,
        ordersCount,
        total: rulingsCount + ordersCount,
        latestRulings: rulingInfo.latest,
        latestOrders: orderInfo.latest,
        has2569: rulingInfo.has2569 || orderInfo.has2569,
      });
    }
    parsedSections.sort((a, b) => b.total - a.total || b.rulingsCount - a.rulingsCount);

    const rowsMentioning2569 = parsedSections.filter((s) => s.has2569);
    const pickedKeys = new Set();
    const selectedSections = [];
    for (const item of [...parsedSections.slice(0, 200), ...rowsMentioning2569.slice(0, 80)]) {
      const key = `${item.law}|${item.rulingsCount}|${item.ordersCount}`;
      if (pickedKeys.has(key)) continue;
      pickedKeys.add(key);
      selectedSections.push(item);
    }
    selectedSections.sort((a, b) => b.total - a.total || b.rulingsCount - a.rulingsCount);

    const sectionCols = [
      'อันดับ',
      'กฎหมาย/มาตรารัฐธรรมนูญ',
      'จำนวนคำวินิจฉัย',
      'จำนวนคำสั่ง',
      'รวมทั้งหมด',
      'เลขที่คำวินิจฉัยล่าสุด',
      'เลขที่คำสั่งล่าสุด',
    ];
    const sectionData = selectedSections.map((s, idx) => ({
      อันดับ: idx + 1,
      'กฎหมาย/มาตรารัฐธรรมนูญ': s.law,
      จำนวนคำวินิจฉัย: s.rulingsCount,
      จำนวนคำสั่ง: s.ordersCount,
      รวมทั้งหมด: s.total,
      เลขที่คำวินิจฉัยล่าสุด: s.latestRulings || '-',
      เลขที่คำสั่งล่าสุด: s.latestOrders || '-',
    }));

    const ds2Id = 'bangkok:ccourt:constitution_sections';
    const ds2Modified = getUpdated('constitution_relate');
    const ds2Hash = sha256(`${ds2Id}:${ds2Modified}:${parsedSections.length}:${sectionData[0]?.รวมทั้งหมด || 0}`);
    const ds2Emb = await generateEmbedding(
      [
        'ศาลรัฐธรรมนูญ มาตรารัฐธรรมนูญ กฎหมายที่เกี่ยวข้อง คำวินิจฉัย คำสั่ง เลขที่คำวินิจฉัย 2569 มาตรา 213 มาตรา 212 มาตรา 26 มาตรา 27',
        ...sectionData.slice(0, 20).map((r) => r['กฎหมาย/มาตรารัฐธรรมนูญ']),
      ]
        .join(' ')
        .slice(0, 4000)
    );
    datasets.push({
      id: ds2Id,
      external_id: 'ccourt_constitution_sections',
      province_slug: PROVINCE_SLUG,
      source_id: SOURCE_ID,
      title: `รัฐธรรมนูญและมาตราที่ถูกอ้างอิงในคำวินิจฉัยและคำสั่งศาลรัฐธรรมนูญ (คัด top ${sectionData.length} จาก ${parsedSections.length.toLocaleString()} รายการ)`,
      description: `รวบรวมบทกฎหมายและมาตรารัฐธรรมนูญที่เกี่ยวข้องกับคำวินิจฉัยและคำสั่งศาลรัฐธรรมนูญ จากทั้งหมด ${parsedSections.length.toLocaleString()} รายการ (มีรายการที่อ้างถึงคดีปี 2569 จำนวน ${rowsMentioning2569.length.toLocaleString()} รายการ) พร้อมเลขที่คำวินิจฉัยและคำสั่งล่าสุด`,
      organization: AGENCY,
      category: 'law',
      tags: ['ศาลรัฐธรรมนูญ', 'รัฐธรรมนูญ', 'มาตรา', 'คำวินิจฉัย', 'คำสั่งศาล', '2569', 'ccourt'],
      formats: ['XLSX', 'TABLE'],
      license: LICENSE,
      update_frequency: UPDATE_FREQ,
      source_url: `${CKAN_PORTAL}/dataset/constitution_relate`,
      source_created_at: null,
      source_modified_at: ds2Modified,
      content_hash: ds2Hash,
      search_text: [
        'ศาลรัฐธรรมนูญ มาตรารัฐธรรมนูญ กฎหมายที่เกี่ยวข้อง คำวินิจฉัย คำสั่ง 2569 constitutional court sections',
        ...sectionData.slice(0, 25).map((r) => r['กฎหมาย/มาตรารัฐธรรมนูญ']),
      ]
        .join(' ')
        .slice(0, 4000),
      embedding: formatEmbeddingForDb(ds2Emb),
      raw_metadata: {
        total_laws_articles: parsedSections.length,
        rows_mentioning_2569: rowsMentioning2569.length,
        hydrated_rows: sectionData.length,
      },
      fetched_at: nowIso,
      updated_at: nowIso,
    });

    const ds2ResId = `${ds2Id}:table`;
    resources.push(
      {
        id: ds2ResId,
        dataset_id: ds2Id,
        name: `ตารางมาตรารัฐธรรมนูญและกฎหมายที่ถูกอ้างอิงมากที่สุด + คดีปี 2569 (${sectionData.length} แถว)`,
        format: 'TABLE',
        url: constRelateRes?.url || `${CKAN_PORTAL}/dataset/constitution_relate`,
        size_bytes: constRelateRes?.size || null,
        mimetype: 'application/json',
        last_modified: ds2Modified,
        row_count: sectionData.length,
        columns: sectionCols,
        extracted_text: sectionData
          .slice(0, 3)
          .map((r) => `${r.อันดับ}. ${r['กฎหมาย/มาตรารัฐธรรมนูญ']} (${r.รวมทั้งหมด} ครั้ง)`)
          .join(' | '),
        content_hash: ds2Hash,
        hydrated_at: nowIso,
      },
      ...(constRelateStatRes?.url
        ? [
            {
              id: `${ds2Id}:stat_xlsx`,
              dataset_id: ds2Id,
              name: 'สถิติรัฐธรรมนูญและมาตราที่เกี่ยวข้อง (XLSX ต้นฉบับ)',
              format: 'XLSX',
              url: constRelateStatRes.url,
              size_bytes: constRelateStatRes.size || null,
              mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              last_modified: constRelateStatRes.last_modified || getUpdated('constitution_relate_stat'),
              row_count: parsedSections.length,
              columns: ['รัฐธรรมนูญและมาตรา', 'จำนวนคำวินิจฉัย', 'จำนวนคำสั่ง'],
              extracted_text: '',
              content_hash: sha256(constRelateStatRes.url),
              hydrated_at: null,
            },
          ]
        : [])
    );
    tabularRecords.push(...makeTabularRows({ datasetId: ds2Id, resourceId: ds2ResId, rows: sectionData }));

    // ------------------------------------------------------------
    // 3. Current Constitutional Court Justices
    // ------------------------------------------------------------
    const judgeRowsRaw = parseSimpleCsv(judgeCsv).slice(1);
    const judgeCols = ['ลำดับ', 'ชื่อ-สกุล', 'ตำแหน่ง', 'สถานะการดำรงตำแหน่ง'];
    const judgeData = judgeRowsRaw
      .filter((r) => cleanStr(r[1]))
      .map((r, idx) => ({
        ลำดับ: toIntOrNull(r[0]) ?? idx + 1,
        'ชื่อ-สกุล': cleanStr(r[1]),
        ตำแหน่ง: cleanStr(r[2]),
        สถานะการดำรงตำแหน่ง: cleanStr(r[3]),
      }));

    const ds3Id = 'bangkok:ccourt:justices';
    const ds3Modified = getUpdated('judge_all');
    const ds3Hash = sha256(`${ds3Id}:${ds3Modified}:${judgeData.length}:${judgeData.map((j) => j['ชื่อ-สกุล']).join('|')}`);
    const ds3Emb = await generateEmbedding(
      `รายชื่อตุลาการศาลรัฐธรรมนูญ ประธานศาลรัฐธรรมนูญ ชุดปัจจุบัน ${judgeData.map((j) => j['ชื่อ-สกุล']).join(' ')}`
    );
    datasets.push({
      id: ds3Id,
      external_id: 'ccourt_justices',
      province_slug: PROVINCE_SLUG,
      source_id: SOURCE_ID,
      title: `รายชื่อตุลาการศาลรัฐธรรมนูญที่ดำรงตำแหน่งอยู่ (${judgeData.length} ท่าน)`,
      description: `รายชื่อประธานศาลรัฐธรรมนูญและตุลาการศาลรัฐธรรมนูญที่อยู่ระหว่างปฏิบัติหน้าที่ จากระบบข้อมูลเปิดสำนักงานศาลรัฐธรรมนูญ`,
      organization: AGENCY,
      category: 'law',
      tags: ['ศาลรัฐธรรมนูญ', 'ตุลาการ', 'ประธานศาลรัฐธรรมนูญ', 'ccourt'],
      formats: ['CSV', 'TABLE'],
      license: LICENSE,
      update_frequency: UPDATE_FREQ,
      source_url: `${CKAN_PORTAL}/dataset/judge_all`,
      source_created_at: null,
      source_modified_at: ds3Modified,
      content_hash: ds3Hash,
      search_text: `รายชื่อตุลาการศาลรัฐธรรมนูญ ประธานศาลรัฐธรรมนูญ ${judgeData.map((j) => `${j['ชื่อ-สกุล']} ${j.ตำแหน่ง}`).join(' ')}`,
      embedding: formatEmbeddingForDb(ds3Emb),
      raw_metadata: { justices_count: judgeData.length },
      fetched_at: nowIso,
      updated_at: nowIso,
    });

    const ds3ResId = `${ds3Id}:table`;
    resources.push({
      id: ds3ResId,
      dataset_id: ds3Id,
      name: `ตารางรายชื่อตุลาการศาลรัฐธรรมนูญ (${judgeData.length} ท่าน)`,
      format: 'TABLE',
      url: judgeRes?.url || `${CKAN_PORTAL}/dataset/judge_all`,
      size_bytes: judgeRes?.size || null,
      mimetype: 'text/csv',
      last_modified: ds3Modified,
      row_count: judgeData.length,
      columns: judgeCols,
      extracted_text: judgeData.map((j) => `${j.ลำดับ}. ${j['ชื่อ-สกุล']} (${j.ตำแหน่ง})`).join(', ').slice(0, 500),
      content_hash: ds3Hash,
      hydrated_at: nowIso,
    });
    tabularRecords.push(...makeTabularRows({ datasetId: ds3Id, resourceId: ds3ResId, rows: judgeData, prefixKeyword: 'ศาลรัฐธรรมนูญ ตุลาการ' }));

    // ------------------------------------------------------------
    // 4. Case Duration Summary (2566–2568)
    // ------------------------------------------------------------
    const durationCols = [
      'ปี พ.ศ.',
      'ผลการพิจารณาคดี',
      'จำนวนเรื่อง',
      'น้อยกว่า 30 วัน',
      'น้อยกว่า 60 วัน',
      'น้อยกว่า 90 วัน',
      'น้อยกว่า 120 วัน',
      'น้อยกว่า 180 วัน',
      'น้อยกว่า 240 วัน',
      'น้อยกว่า 300 วัน',
      'น้อยกว่า 365 วัน',
      'มากกว่า 1 ปี',
    ];
    const durationData = [];
    for (const entry of timeUsedParsed) {
      const rName = cleanStr(entry.resource?.name);
      const rUrl = cleanStr(entry.resource?.url);
      // Extract year from resource name first (upstream 2566 file URL has typo time_used_2556.xlsx)
      const yMatch = rName.match(/25\d{2}/) || rUrl.match(/25\d{2}/);
      const year = yMatch ? yMatch[0] : 'ไม่ระบุ';
      for (const row of (entry.rows || []).slice(1)) {
        const resultLabel = cleanStr(row?.[0]);
        if (!resultLabel) continue;
        durationData.push({
          'ปี พ.ศ.': year,
          ผลการพิจารณาคดี: resultLabel,
          จำนวนเรื่อง: toIntOrNull(row?.[1]),
          'น้อยกว่า 30 วัน': toIntOrNull(row?.[2]),
          'น้อยกว่า 60 วัน': toIntOrNull(row?.[3]),
          'น้อยกว่า 90 วัน': toIntOrNull(row?.[4]),
          'น้อยกว่า 120 วัน': toIntOrNull(row?.[5]),
          'น้อยกว่า 180 วัน': toIntOrNull(row?.[6]),
          'น้อยกว่า 240 วัน': toIntOrNull(row?.[7]),
          'น้อยกว่า 300 วัน': toIntOrNull(row?.[8]),
          'น้อยกว่า 365 วัน': toIntOrNull(row?.[9]),
          'มากกว่า 1 ปี': toIntOrNull(row?.[10]),
        });
      }
    }
    durationData.sort((a, b) => Number(b['ปี พ.ศ.']) - Number(a['ปี พ.ศ.']));

    const ds4Id = 'bangkok:ccourt:case_duration';
    const ds4Modified = getUpdated('time_used');
    const ds4Hash = sha256(`${ds4Id}:${ds4Modified}:${durationData.length}`);
    const ds4Emb = await generateEmbedding(
      'ศาลรัฐธรรมนูญ สรุประยะเวลาการพิจารณาคดี คำวินิจฉัย คำสั่ง จำนวนวัน ปี 2566 2567 2568'
    );
    datasets.push({
      id: ds4Id,
      external_id: 'ccourt_case_duration',
      province_slug: PROVINCE_SLUG,
      source_id: SOURCE_ID,
      title: `สรุประยะเวลาการพิจารณาคดีศาลรัฐธรรมนูญ (พ.ศ. 2566–2568)`,
      description: `สถิติระยะเวลาการพิจารณาคดีตั้งแต่รับเรื่องจนมีคำวินิจฉัยหรือคำสั่ง แยกช่วงเวลาตั้งแต่น้อยกว่า 30 วัน ถึงมากกว่า 1 ปี (${durationData.length} แถว)`,
      organization: AGENCY,
      category: 'law',
      tags: ['ศาลรัฐธรรมนูญ', 'ระยะเวลาพิจารณาคดี', 'สถิติคดี', '2566-2568', 'ccourt'],
      formats: ['XLSX', 'TABLE'],
      license: LICENSE,
      update_frequency: 'รายปี',
      source_url: `${CKAN_PORTAL}/dataset/time_used`,
      source_created_at: null,
      source_modified_at: ds4Modified,
      content_hash: ds4Hash,
      search_text: 'ศาลรัฐธรรมนูญ ระยะเวลาพิจารณาคดี คำวินิจฉัย คำสั่ง 2566 2567 2568 case duration',
      embedding: formatEmbeddingForDb(ds4Emb),
      raw_metadata: { rows: durationData.length, files: timeUsedResources.length },
      fetched_at: nowIso,
      updated_at: nowIso,
    });

    const ds4ResId = `${ds4Id}:table`;
    resources.push({
      id: ds4ResId,
      dataset_id: ds4Id,
      name: `ตารางสรุประยะเวลาการพิจารณาคดี (${durationData.length} แถว)`,
      format: 'TABLE',
      url: timeUsedResources[timeUsedResources.length - 1]?.url || `${CKAN_PORTAL}/dataset/time_used`,
      size_bytes: null,
      mimetype: 'application/json',
      last_modified: ds4Modified,
      row_count: durationData.length,
      columns: durationCols,
      extracted_text: '',
      content_hash: ds4Hash,
      hydrated_at: nowIso,
    });
    tabularRecords.push(...makeTabularRows({ datasetId: ds4Id, resourceId: ds4ResId, rows: durationData }));

    // ------------------------------------------------------------
    // 5. Complete Portal Catalog Links (all 9 CKAN packages)
    // ------------------------------------------------------------
    const catalogCols = ['รหัสชุดข้อมูล', 'ชื่อชุดข้อมูล', 'ชื่อทรัพยากร', 'รูปแบบไฟล์', 'วันที่อัปเดต', 'ลิงก์ทางการ'];
    const catalogData = [];
    for (const pkg of pkgs) {
      for (const r of pkg.resources || []) {
        catalogData.push({
          รหัสชุดข้อมูล: cleanStr(pkg.name),
          ชื่อชุดข้อมูล: cleanStr(pkg.title),
          ชื่อทรัพยากร: cleanStr(r.name),
          รูปแบบไฟล์: cleanStr(r.format || 'LINK').toUpperCase(),
          วันที่อัปเดต: cleanStr(r.last_modified || pkg.metadata_modified).slice(0, 10),
          ลิงก์ทางการ: cleanStr(r.url || `${CKAN_PORTAL}/dataset/${pkg.name}`),
        });
      }
    }

    const ds5Id = 'bangkok:ccourt:catalog_links';
    const ds5Hash = sha256(`${ds5Id}:${pkgs.length}:${catalogData.length}:${ds1Modified}`);
    const ds5Emb = await generateEmbedding(
      `คลังบัญชีชุดข้อมูลเปิดและลิงก์ทางการสำนักงานศาลรัฐธรรมนูญ ${pkgs.map((p) => p.title).join(' ')}`
    );
    datasets.push({
      id: ds5Id,
      external_id: 'ccourt_catalog_links',
      province_slug: PROVINCE_SLUG,
      source_id: SOURCE_ID,
      title: `บัญชีชุดข้อมูลเปิดและรายงานการเงินสำนักงานศาลรัฐธรรมนูญ (${pkgs.length} ชุดข้อมูล · ${catalogData.length} ลิงก์)`,
      description: `ดัชนีรวมลิงก์ไฟล์ทางการทั้งหมดจากพอร์ทัล Open Data ศาลรัฐธรรมนูญ รวมถึงรายงานการเงินปีงบประมาณ 2568 (PDF), คำวินิจฉัยกลาง และคำสั่งศาล`,
      organization: AGENCY,
      category: 'law',
      tags: ['ศาลรัฐธรรมนูญ', 'Open Data', 'รายงานการเงิน', 'CKAN', 'ccourt'],
      formats: ['PDF', 'XLSX', 'CSV', 'HTML', 'TABLE'],
      license: LICENSE,
      update_frequency: UPDATE_FREQ,
      source_url: CKAN_PORTAL,
      source_created_at: null,
      source_modified_at: ds1Modified,
      content_hash: ds5Hash,
      search_text: `ศาลรัฐธรรมนูญ บัญชีชุดข้อมูลเปิด รายงานการเงิน ${pkgs.map((p) => `${p.name} ${p.title}`).join(' ')}`,
      embedding: formatEmbeddingForDb(ds5Emb),
      raw_metadata: { ckan_packages: pkgs.length, resource_links: catalogData.length },
      fetched_at: nowIso,
      updated_at: nowIso,
    });

    const ds5ResId = `${ds5Id}:table`;
    resources.push({
      id: ds5ResId,
      dataset_id: ds5Id,
      name: `ตารางลิงก์ชุดข้อมูลเปิดศาลรัฐธรรมนูญ (${catalogData.length} รายการ)`,
      format: 'TABLE',
      url: CKAN_SEARCH_URL,
      size_bytes: null,
      mimetype: 'application/json',
      last_modified: ds1Modified,
      row_count: catalogData.length,
      columns: catalogCols,
      extracted_text: '',
      content_hash: ds5Hash,
      hydrated_at: nowIso,
    });
    tabularRecords.push(...makeTabularRows({ datasetId: ds5Id, resourceId: ds5ResId, rows: catalogData }));

    const summary = {
      ckan_packages: pkgs.length,
      yearly_rows: yearlyData.length,
      total_rulings: totalRulings,
      total_orders: totalOrders,
      total_sections_source: parsedSections.length,
      hydrated_sections: sectionData.length,
      rows_mentioning_2569: rowsMentioning2569.length,
      justices: judgeData.length,
      duration_rows: durationData.length,
      catalog_links: catalogData.length,
    };

    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults: {
        [SOURCE_ID]: {
          ok: true,
          count: datasets.length,
          note: `OK (${datasets.length} datasets, ${tabularRecords.length} rows, rulings=${totalRulings}, orders=${totalOrders})`,
        },
      },
      summary,
    };
  } catch (err) {
    return {
      datasets: [],
      resources: [],
      tabularRecords: [],
      newsItems: [],
      sourceResults: {
        [SOURCE_ID]: {
          ok: false,
          count: 0,
          error: err.message,
          note: `Failed: ${err.message}`,
        },
      },
      summary: { error: err.message },
    };
  }
}
