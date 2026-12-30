import crypto from 'node:crypto';
import readXlsxFile from 'read-excel-file/node';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

const PROVINCE_SLUG = 'bangkok';
const UA = { 'User-Agent': 'ThaiGovDataHub/3.4 (open-data-sync)' };

// Source 1: Courts of Justice (COJ) Official CKAN
const COJ_PORTAL = 'https://opendata.coj.go.th';
const COJ_SEARCH_URL = `${COJ_PORTAL}/api/3/action/package_search?rows=50`;
const COJ_SOURCE_ID = 'bangkok_coj_opendata';
const COJ_AGENCY = 'สำนักงานศาลยุติธรรม (COJ Open Data)';

// Source 2: Supreme Court of Thailand Open Datasets
const SUPREME_SOURCE_ID = 'bangkok_supreme_court';
const THAILAW_PAGE_URL = 'https://www.thailawonline.com/th/datasets/thai-supreme-court-decisions/';
const THAILAW_CSV_URL = 'https://www.thailawonline.com/wp-content/uploads/datasets/thai-supreme-court-decisions.csv';
const TSCC_REPO_URL = 'https://github.com/KevinMercury/tscc-dataset';
const TSCC_JUDGEMENT_URL = 'https://raw.githubusercontent.com/KevinMercury/tscc-dataset/master/tscc_v0.1-judgement.csv';
const TSCC_LAW_URL = 'https://raw.githubusercontent.com/KevinMercury/tscc-dataset/master/tscc_v0.1-law.csv';

// Source 3: Administrative Courts (ACL Library)
const ADMIN_SOURCE_ID = 'bangkok_admin_court';
const ADMIN_AGENCY = 'สำนักงานศาลปกครอง (ACL Library)';
const ACLIB_BASE = 'https://aclib.admincourt.go.th';
const ADMIN_SEARCH_URL = 'https://www.admincourt.go.th/admincourt/site/05SearchSuit.html';
const ADMIN_CAT_LESSONS = '06f2edd29687aa3e46b5a7b631327d46'; // กลุ่มที่ 6 อุทาหรณ์จากคดีปกครอง
const ADMIN_CAT_PUBLICATIONS = '4d5dd95e25eeedb853ba6fe90a70941c'; // กลุ่มที่ 5 สิ่งพิมพ์/เอกสารวิชาการ

const THAI_MONTHS = {
  มกราคม: '01',
  กุมภาพันธ์: '02',
  มีนาคม: '03',
  เมษายน: '04',
  พฤษภาคม: '05',
  มิถุนายน: '06',
  กรกฎาคม: '07',
  สิงหาคม: '08',
  กันยายน: '09',
  ตุลาคม: '10',
  พฤศจิกายน: '11',
  ธันวาคม: '12',
};

const CODE_LABELS = {
  CCC: 'ป.พ.พ. (CCC)',
  PC: 'ป.อ. (PC)',
  CPC: 'ป.วิ.พ. (CPC)',
  LC: 'ป.ที่ดิน (LC)',
};

const TOPIC_TH = {
  'Family law': 'กฎหมายครอบครัว',
  'Property law': 'กฎหมายทรัพย์สิน',
  'Succession and wills': 'มรดกและพินัยกรรม',
  'Contracts and leases': 'สัญญาและสัญญาเช่า',
  'Offences against life and body': 'ความผิดต่อชีวิตและร่างกาย',
  'Criminal liability and defences': 'ความรับผิดทางอาญาและเหตุยกเว้นโทษ',
  'Obligations and torts': 'หนี้และละเมิด',
  'General principles': 'หลักกฎหมายทั่วไป',
  'Property offences and fraud': 'ความผิดเกี่ยวกับทรัพย์และฉ้อโกง',
  'Sexual offences and liberty': 'ความผิดทางเพศและเสรีภาพ',
  'Offences against state and officials': 'ความผิดต่อรัฐและเจ้าพนักงาน',
  'Forgery and counterfeiting': 'ปลอมเอกสารและเงินตรา',
};

const TSCC_CAT_TH = {
  LB: 'ความผิดต่อชีวิตและร่างกาย',
  P: 'ความผิดเกี่ยวกับทรัพย์',
  F: 'ความผิดต่อชื่อเสียง/หมิ่นประมาท',
};

function cleanStr(val) {
  return String(val ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sha256(str) {
  return crypto.createHash('sha256').update(String(str)).digest('hex');
}

function decodeHtml(str) {
  return cleanStr(
    String(str ?? '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&quot;/gi, '"')
      .replace(/&#0*39;|&apos;/gi, "'")
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
      .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCharCode(parseInt(h, 16)))
  );
}

function parseThaiGregorianDate(str) {
  const s = cleanStr(str);
  const m = s.match(/(\d{1,2})\s+([^\s]+)\s+(\d{4})/);
  if (!m) return null;
  const day = m[1].padStart(2, '0');
  const month = THAI_MONTHS[m[2]];
  let year = Number(m[3]);
  if (!month || !Number.isFinite(year)) return null;
  if (year > 2400) year -= 543;
  return `${year}-${month}-${day}T00:00:00.000Z`;
}

function parseCsv(text) {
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

function csvToObjects(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => cleanStr(h));
  return rows.slice(1).map((r) => {
    const obj = {};
    for (let i = 0; i < header.length; i++) {
      obj[header[i]] = r[i] ?? '';
    }
    return obj;
  });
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

async function fetchText(url, timeoutMs = 25000) {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`Text fetch failed (${url}): HTTP ${res.status}`);
  return res.text();
}

async function readXlsxRows(url) {
  const buf = await fetchBuffer(url);
  const sheets = await readXlsxFile(buf);
  return Array.isArray(sheets) && sheets[0]?.data ? sheets[0].data : Array.isArray(sheets) ? sheets : [];
}

function toNumOrStr(val) {
  if (val === null || val === undefined) return '-';
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  const s = cleanStr(val);
  if (!s || s === '-') return '-';
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) ? n : s;
}

function makeTabularRows({ datasetId, resourceId, rows, prefixKeyword }) {
  return rows.map((recordData, idx) => ({
    dataset_id: datasetId,
    resource_id: resourceId,
    province_slug: PROVINCE_SLUG,
    row_index: idx,
    record_data: recordData,
    row_text: `${prefixKeyword} ${Object.values(recordData)
      .filter((v) => v !== null && v !== undefined && v !== '' && v !== '-')
      .join(' ')}`.slice(0, 2000),
  }));
}

// ============================================================
// 1. Courts of Justice (COJ) Open Data — opendata.coj.go.th
// ============================================================

export async function fetchCojOpenDataBundle() {
  const nowIso = new Date().toISOString();
  const datasets = [];
  const resources = [];
  const tabularRecords = [];

  try {
    const catalogJson = await fetchJson(COJ_SEARCH_URL);
    if (!catalogJson?.success || !Array.isArray(catalogJson?.result?.results)) {
      throw new Error('Unexpected CKAN package_search response from opendata.coj.go.th');
    }
    const pkgMap = new Map(catalogJson.result.results.map((p) => [p.name, p]));
    const getRes = (pkgName) => pkgMap.get(pkgName)?.resources?.[0] || null;
    const getMod = (pkgName) => pkgMap.get(pkgName)?.metadata_modified || nowIso;

    const rCorrupt = getRes('corruption-2026');
    const rMlCases = getRes('ml-cases-2026');
    const rMlPen = getRes('ml-penalties-2026');
    const rAsset = getRes('civil-asset-2026');
    const rSecurity = getRes('security-cases-2026');
    const rTerror = getRes('terrorim-2026');

    const [corruptRows, mlCaseRows, mlPenRows, assetRows, secRows, terrorRows] = await Promise.all([
      rCorrupt?.url ? readXlsxRows(rCorrupt.url) : Promise.resolve([]),
      rMlCases?.url ? readXlsxRows(rMlCases.url) : Promise.resolve([]),
      rMlPen?.url ? readXlsxRows(rMlPen.url) : Promise.resolve([]),
      rAsset?.url ? readXlsxRows(rAsset.url) : Promise.resolve([]),
      rSecurity?.url ? readXlsxRows(rSecurity.url) : Promise.resolve([]),
      rTerror?.url ? readXlsxRows(rTerror.url) : Promise.resolve([]),
    ]);

    // 1A. Corruption Cases
    const corruptCols = ['ปี พ.ศ.', 'ศาล', 'ประเภทความผิด', 'ยื่นฟ้องต่อศาล', 'คดีถึงที่สุดแล้ว', 'หน่วยวัด'];
    const corruptData = corruptRows
      .slice(1)
      .filter((r) => cleanStr(r?.[0]))
      .map((r) => ({
        'ปี พ.ศ.': String(cleanStr(r[0])),
        ศาล: cleanStr(r[1]),
        ประเภทความผิด: cleanStr(r[2]),
        ยื่นฟ้องต่อศาล: toNumOrStr(r[3]),
        คดีถึงที่สุดแล้ว: toNumOrStr(r[4]),
        หน่วยวัด: cleanStr(r[5]) || 'คดี',
      }));

    const ds1Id = 'bangkok:coj:corruption_cases';
    const ds1Mod = getMod('corruption-2026');
    const ds1Hash = sha256(`${ds1Id}:${ds1Mod}:${corruptData.length}`);
    const ds1Emb = await generateEmbedding(
      'ศาลยุติธรรม สถิติคดีทุจริต ประมวลกฎหมายอาญา ศาลชั้นต้น ศาลอุทธรณ์ ศาลฎีกา ยื่นฟ้อง คดีถึงที่สุด COJ corruption'
    );
    datasets.push({
      id: ds1Id,
      external_id: 'coj_corruption_cases',
      province_slug: PROVINCE_SLUG,
      source_id: COJ_SOURCE_ID,
      title: `สถิติการดำเนินคดีทุจริตตามประมวลกฎหมายอาญา — ศาลยุติธรรม (${corruptData.length} รายการ)`,
      description:
        'จำนวนคดีทุจริตต่อตำแหน่งหน้าที่ราชการและตำแหน่งหน้าที่ในการยุติธรรม แยกตามศาลชั้นต้น ศาลอุทธรณ์ และศาลฎีกา จากระบบบัญชีข้อมูลเปิดสำนักงานศาลยุติธรรม',
      organization: COJ_AGENCY,
      category: 'law',
      tags: ['ศาลยุติธรรม', 'COJ', 'คดีทุจริต', 'ศาลฎีกา', 'ศาลอุทธรณ์', 'ศาลชั้นต้น'],
      formats: ['XLSX', 'TABLE'],
      license: 'Open Data (สำนักงานศาลยุติธรรม)',
      update_frequency: 'รายปี',
      source_url: `${COJ_PORTAL}/dataset/corruption-2026`,
      source_created_at: null,
      source_modified_at: ds1Mod,
      content_hash: ds1Hash,
      search_text: 'ศาลยุติธรรม COJ สถิติคดีทุจริต ทุจริตต่อตำแหน่งหน้าที่ราชการ ศาลชั้นต้น ศาลอุทธรณ์ ศาลฎีกา ยื่นฟ้อง คดีถึงที่สุด',
      embedding: formatEmbeddingForDb(ds1Emb),
      raw_metadata: { rows: corruptData.length },
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    const ds1ResId = `${ds1Id}:table`;
    resources.push(
      {
        id: ds1ResId,
        dataset_id: ds1Id,
        name: `ตารางสถิติคดีทุจริตศาลยุติธรรม (${corruptData.length} แถว)`,
        format: 'TABLE',
        url: rCorrupt?.url || `${COJ_PORTAL}/dataset/corruption-2026`,
        size_bytes: rCorrupt?.size || null,
        mimetype: 'application/json',
        last_modified: ds1Mod,
        row_count: corruptData.length,
        columns: corruptCols,
        extracted_text: corruptData.slice(0, 3).map((r) => `${r['ปี พ.ศ.']} ${r.ศาล} ${r.ประเภทความผิด}: ฟ้อง ${r.ยื่นฟ้องต่อศาล}`).join(' | '),
        content_hash: ds1Hash,
        hydrated_at: nowIso,
      },
      ...(rCorrupt?.url
        ? [
            {
              id: `${ds1Id}:xlsx`,
              dataset_id: ds1Id,
              name: cleanStr(rCorrupt.name) || 'corruption.xlsx',
              format: 'XLSX',
              url: rCorrupt.url,
              size_bytes: rCorrupt.size || null,
              mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              last_modified: rCorrupt.last_modified || ds1Mod,
              row_count: corruptData.length,
              columns: corruptCols,
              extracted_text: '',
              content_hash: sha256(rCorrupt.url),
              hydrated_at: null,
            },
          ]
        : [])
    );
    tabularRecords.push(...makeTabularRows({ datasetId: ds1Id, resourceId: ds1ResId, rows: corruptData, prefixKeyword: 'ศาลยุติธรรม COJ คดีทุจริต' }));

    // 1B. Money Laundering & Civil Asset Forfeiture
    const mlCols = ['ปี พ.ศ.', 'หมวดสถิติ', 'ศาล', 'ประเภท/รายละเอียด', 'จำนวน/มูลค่า', 'หน่วยวัด'];
    const mlData = [];
    for (const r of mlCaseRows.slice(1)) {
      if (!cleanStr(r?.[0])) continue;
      mlData.push({
        'ปี พ.ศ.': String(cleanStr(r[0])),
        หมวดสถิติ: 'คดีอาญาฟอกเงิน',
        ศาล: 'ทุกศาลตามรายการ',
        'ประเภท/รายละเอียด': cleanStr(r[1]),
        'จำนวน/มูลค่า': toNumOrStr(r[2]),
        หน่วยวัด: cleanStr(r[3]),
      });
    }
    for (const r of mlPenRows.slice(1)) {
      if (!cleanStr(r?.[0])) continue;
      mlData.push({
        'ปี พ.ศ.': String(cleanStr(r[0])),
        หมวดสถิติ: 'การลงโทษคดีฟอกเงิน',
        ศาล: cleanStr(r[1]),
        'ประเภท/รายละเอียด': `${cleanStr(r[2])} — ${cleanStr(r[3])}`,
        'จำนวน/มูลค่า': toNumOrStr(r[4]),
        หน่วยวัด: cleanStr(r[5]),
      });
    }
    for (const r of assetRows.slice(1)) {
      if (!cleanStr(r?.[0])) continue;
      mlData.push({
        'ปี พ.ศ.': String(cleanStr(r[0])),
        หมวดสถิติ: 'ดำเนินการกับทรัพย์สิน (ปปง.)',
        ศาล: 'ศาลแพ่ง/ศาลยุติธรรม',
        'ประเภท/รายละเอียด': cleanStr(r[1]),
        'จำนวน/มูลค่า': toNumOrStr(r[2]),
        หน่วยวัด: cleanStr(r[3]),
      });
    }

    const ds2Id = 'bangkok:coj:money_laundering_and_assets';
    const ds2Mod = getMod('ml-penalties-2026');
    const ds2Hash = sha256(`${ds2Id}:${ds2Mod}:${mlData.length}`);
    const ds2Emb = await generateEmbedding(
      'ศาลยุติธรรม สถิติคดีอาญาฟอกเงิน การลงโทษ ยึดทรัพย์ มูลค่าทรัพย์สิน ปปง. COJ money laundering AMLO civil asset forfeiture'
    );
    datasets.push({
      id: ds2Id,
      external_id: 'coj_money_laundering_and_assets',
      province_slug: PROVINCE_SLUG,
      source_id: COJ_SOURCE_ID,
      title: `สถิติคดีฟอกเงิน การลงโทษ และการยึดทรัพย์สิน (ปปง.) — ศาลยุติธรรม (${mlData.length} รายการ)`,
      description:
        'รวมสถิติคดีอาญาฟอกเงิน ค่าปรับ/โทษจำคุกแยกตามศาลชั้นต้น-อุทธรณ์-ฎีกา และสถิติมูลค่าทรัพย์สินที่ศาลมีคำสั่งยึดตาม พ.ร.บ.ป้องกันและปราบปรามการฟอกเงิน',
      organization: COJ_AGENCY,
      category: 'law',
      tags: ['ศาลยุติธรรม', 'COJ', 'ฟอกเงิน', 'ยึดทรัพย์', 'ปปง.', 'AMLO'],
      formats: ['XLSX', 'TABLE'],
      license: 'Open Data (สำนักงานศาลยุติธรรม)',
      update_frequency: 'รายปี',
      source_url: `${COJ_PORTAL}/dataset/civil-asset-2026`,
      source_created_at: null,
      source_modified_at: ds2Mod,
      content_hash: ds2Hash,
      search_text: 'ศาลยุติธรรม COJ คดีฟอกเงิน ยึดทรัพย์ ปปง. ค่าปรับ มูลค่าทรัพย์สิน ศาลชั้นต้น ศาลอุทธรณ์ ศาลฎีกา',
      embedding: formatEmbeddingForDb(ds2Emb),
      raw_metadata: { rows: mlData.length },
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    const ds2ResId = `${ds2Id}:table`;
    resources.push(
      {
        id: ds2ResId,
        dataset_id: ds2Id,
        name: `ตารางรวมสถิติคดีฟอกเงินและยึดทรัพย์สิน (${mlData.length} แถว)`,
        format: 'TABLE',
        url: rAsset?.url || `${COJ_PORTAL}/dataset/civil-asset-2026`,
        size_bytes: null,
        mimetype: 'application/json',
        last_modified: ds2Mod,
        row_count: mlData.length,
        columns: mlCols,
        extracted_text: '',
        content_hash: ds2Hash,
        hydrated_at: nowIso,
      },
      ...[
        ['ml_cases', rMlCases],
        ['ml_penalties', rMlPen],
        ['asset', rAsset],
      ]
        .filter(([, r]) => Boolean(r?.url))
        .map(([k, r]) => ({
          id: `${ds2Id}:${k}_xlsx`,
          dataset_id: ds2Id,
          name: cleanStr(r.name) || `${k}.xlsx`,
          format: 'XLSX',
          url: r.url,
          size_bytes: r.size || null,
          mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          last_modified: r.last_modified || ds2Mod,
          row_count: null,
          columns: [],
          extracted_text: '',
          content_hash: sha256(r.url),
          hydrated_at: null,
        }))
    );
    tabularRecords.push(...makeTabularRows({ datasetId: ds2Id, resourceId: ds2ResId, rows: mlData, prefixKeyword: 'ศาลยุติธรรม COJ ฟอกเงิน ยึดทรัพย์' }));

    // 1C. Security & Terrorism Cases
    const secCols = ['ปี พ.ศ.', 'หมวดคดี', 'ประเภท/ขั้นตอน', 'รายการ', 'ศาลชั้นต้น', 'ศาลอุทธรณ์', 'ศาลฎีกา', 'รวม/จำนวน', 'หน่วยวัด'];
    const secData = [];
    for (const r of secRows.slice(1)) {
      if (!cleanStr(r?.[0])) continue;
      secData.push({
        'ปี พ.ศ.': String(cleanStr(r[0])),
        หมวดคดี: 'คดีความมั่นคงสะสม',
        'ประเภท/ขั้นตอน': cleanStr(r[1]),
        รายการ: cleanStr(r[2]),
        ศาลชั้นต้น: '-',
        ศาลอุทธรณ์: '-',
        ศาลฎีกา: '-',
        'รวม/จำนวน': toNumOrStr(r[3]),
        หน่วยวัด: cleanStr(r[4]),
      });
    }
    for (const r of terrorRows.slice(1)) {
      if (!cleanStr(r?.[0])) continue;
      const c1 = toNumOrStr(r[3]);
      const c2 = toNumOrStr(r[4]);
      const c3 = toNumOrStr(r[5]);
      const sum = typeof c1 === 'number' && typeof c2 === 'number' && typeof c3 === 'number' ? c1 + c2 + c3 : '-';
      secData.push({
        'ปี พ.ศ.': String(cleanStr(r[0])),
        หมวดคดี: 'คดีก่อการร้าย (ป.อ. ม.135/1–135/2)',
        'ประเภท/ขั้นตอน': cleanStr(r[1]),
        รายการ: cleanStr(r[2]),
        ศาลชั้นต้น: c1,
        ศาลอุทธรณ์: c2,
        ศาลฎีกา: c3,
        'รวม/จำนวน': sum,
        หน่วยวัด: cleanStr(r[6]),
      });
    }

    const ds3Id = 'bangkok:coj:security_and_terrorism';
    const ds3Mod = getMod('security-cases-2026');
    const ds3Hash = sha256(`${ds3Id}:${ds3Mod}:${secData.length}`);
    const ds3Emb = await generateEmbedding(
      'ศาลยุติธรรม สถิติคดีความมั่นคง คดีก่อการร้าย มาตรา 135/1 135/2 COJ security terrorism'
    );
    datasets.push({
      id: ds3Id,
      external_id: 'coj_security_and_terrorism',
      province_slug: PROVINCE_SLUG,
      source_id: COJ_SOURCE_ID,
      title: `สถิติคดีความมั่นคงและคดีก่อการร้าย — ศาลยุติธรรม (${secData.length} รายการ)`,
      description:
        'สถิติคดีความมั่นคงสะสมและสถิติการลงโทษคดีก่อการร้ายตามประมวลกฎหมายอาญา มาตรา 135/1, 135/2 แยกตามศาลชั้นต้น ศาลอุทธรณ์ และศาลฎีกา',
      organization: COJ_AGENCY,
      category: 'law',
      tags: ['ศาลยุติธรรม', 'COJ', 'คดีความมั่นคง', 'ก่อการร้าย'],
      formats: ['XLSX', 'TABLE'],
      license: 'Open Data (สำนักงานศาลยุติธรรม)',
      update_frequency: 'รายปี',
      source_url: `${COJ_PORTAL}/dataset/security-cases-2026`,
      source_created_at: null,
      source_modified_at: ds3Mod,
      content_hash: ds3Hash,
      search_text: 'ศาลยุติธรรม COJ สถิติคดีความมั่นคง คดีก่อการร้าย ม.135/1 135/2',
      embedding: formatEmbeddingForDb(ds3Emb),
      raw_metadata: { rows: secData.length },
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    const ds3ResId = `${ds3Id}:table`;
    resources.push(
      {
        id: ds3ResId,
        dataset_id: ds3Id,
        name: `ตารางสถิติคดีความมั่นคงและก่อการร้าย (${secData.length} แถว)`,
        format: 'TABLE',
        url: rSecurity?.url || `${COJ_PORTAL}/dataset/security-cases-2026`,
        size_bytes: null,
        mimetype: 'application/json',
        last_modified: ds3Mod,
        row_count: secData.length,
        columns: secCols,
        extracted_text: '',
        content_hash: ds3Hash,
        hydrated_at: nowIso,
      },
      ...[
        ['security', rSecurity],
        ['terror', rTerror],
      ]
        .filter(([, r]) => Boolean(r?.url))
        .map(([k, r]) => ({
          id: `${ds3Id}:${k}_xlsx`,
          dataset_id: ds3Id,
          name: cleanStr(r.name) || `${k}.xlsx`,
          format: 'XLSX',
          url: r.url,
          size_bytes: r.size || null,
          mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          last_modified: r.last_modified || ds3Mod,
          row_count: null,
          columns: [],
          extracted_text: '',
          content_hash: sha256(r.url),
          hydrated_at: null,
        }))
    );
    tabularRecords.push(...makeTabularRows({ datasetId: ds3Id, resourceId: ds3ResId, rows: secData, prefixKeyword: 'ศาลยุติธรรม COJ ความมั่นคง ก่อการร้าย' }));

    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults: {
        [COJ_SOURCE_ID]: {
          ok: true,
          count: datasets.length,
          note: `OK (${datasets.length} datasets, ${tabularRecords.length} rows)`,
        },
      },
      summary: {
        ckan_packages: catalogJson.result.results.length,
        corruption_rows: corruptData.length,
        ml_asset_rows: mlData.length,
        security_rows: secData.length,
      },
    };
  } catch (err) {
    return {
      datasets: [],
      resources: [],
      tabularRecords: [],
      newsItems: [],
      sourceResults: {
        [COJ_SOURCE_ID]: { ok: false, count: 0, error: err.message, note: `Failed: ${err.message}` },
      },
      summary: { error: err.message },
    };
  }
}

// ============================================================
// 2. Supreme Court of Thailand (ThaiLawOnline + TSCC)
// ============================================================

export async function fetchSupremeCourtBundle() {
  const nowIso = new Date().toISOString();
  const datasets = [];
  const resources = [];
  const tabularRecords = [];

  try {
    const [thailawCsv, tsccJudgCsv, tsccLawCsv] = await Promise.all([
      fetchText(THAILAW_CSV_URL),
      fetchText(TSCC_JUDGEMENT_URL, 35000),
      fetchText(TSCC_LAW_URL),
    ]);

    // 2A. ThaiLawOnline 502 Landmark Supreme Court Decisions (CC BY 4.0)
    const landmarkObjs = csvToObjects(thailawCsv);
    landmarkObjs.sort((a, b) => Number(b.year_be || 0) - Number(a.year_be || 0));

    const landmarkCols = ['เลขคำพิพากษาฎีกา', 'ปี พ.ศ.', 'ประมวลกฎหมายหลัก', 'มาตราที่อ้างถึง', 'หมวดคดี', 'ประเด็นสำคัญ', 'ลิงก์อ้างอิง'];
    const landmarkData = landmarkObjs.map((o) => {
      const codeRaw = cleanStr(o.primary_code);
      const topicEn = cleanStr(o.topic);
      const topicTh = TOPIC_TH[topicEn];
      return {
        เลขคำพิพากษาฎีกา: cleanStr(o.decision_number),
        'ปี พ.ศ.': cleanStr(o.year_be),
        ประมวลกฎหมายหลัก: CODE_LABELS[codeRaw] || codeRaw,
        มาตราที่อ้างถึง: cleanStr(o.sections_cited),
        หมวดคดี: topicTh ? `${topicTh} (${topicEn})` : topicEn,
        ประเด็นสำคัญ: cleanStr(o.title_en),
        ลิงก์อ้างอิง: cleanStr(o.url),
      };
    });

    const ds1Id = 'bangkok:supreme_court:landmark_decisions';
    const ds1Hash = sha256(`${ds1Id}:${landmarkData.length}:${landmarkData[0]?.เลขคำพิพากษาฎีกา || ''}`);
    const ds1Emb = await generateEmbedding(
      `คำพิพากษาศาลฎีกาไทย Supreme Court decisions 2489 ถึง 2569 ป.พ.พ. ป.อ. ครอบครัว ทรัพย์สิน มรดก สัญญา ละเมิด อาญา บิตคอยน์`
    );
    datasets.push({
      id: ds1Id,
      external_id: 'supreme_court_landmark_decisions',
      province_slug: PROVINCE_SLUG,
      source_id: SUPREME_SOURCE_ID,
      title: `คลังคำพิพากษาศาลฎีกาสำคัญของไทย พ.ศ. 2489–2569 (${landmarkData.length} ฎีกา · CC BY 4.0)`,
      description:
        'ดัชนีคำพิพากษาศาลฎีกาที่คัดสรรพร้อมเลขฎีกา ปี พ.ศ. มาตราที่อ้างถึง (ป.พ.พ., ป.อ., ป.วิ.พ., ป.ที่ดิน) หมวดคดี และลิงก์คำพิพากษาฉบับเต็ม/บทสรุปสองภาษา (CC BY 4.0 จาก ThaiLawOnline)',
      organization: 'ศาลฎีกา / ThaiLawOnline (CC BY 4.0)',
      category: 'law',
      tags: ['ศาลฎีกา', 'คำพิพากษาฎีกา', 'ป.พ.พ.', 'ป.อ.', '2489-2569', 'CC BY 4.0'],
      formats: ['CSV', 'TABLE'],
      license: 'CC BY 4.0 (ThaiLawOnline)',
      update_frequency: 'รายสัปดาห์/รายเดือน',
      source_url: THAILAW_PAGE_URL,
      source_created_at: null,
      source_modified_at: landmarkObjs[0]?.date_added ? `${landmarkObjs[0].date_added}T00:00:00.000Z` : nowIso,
      content_hash: ds1Hash,
      search_text: 'ศาลฎีกา คำพิพากษาศาลฎีกา เลขฎีกา 2569 2568 ป.พ.พ. ป.อ. กฎหมายครอบครัว ทรัพย์สิน มรดก สัญญา อาญา บิตคอยน์',
      embedding: formatEmbeddingForDb(ds1Emb),
      raw_metadata: { decisions_count: landmarkData.length, latest_year_be: landmarkData[0]?.['ปี พ.ศ.'] || null },
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    const ds1ResId = `${ds1Id}:table`;
    resources.push(
      {
        id: ds1ResId,
        dataset_id: ds1Id,
        name: `ตารางคำพิพากษาศาลฎีกาสำคัญ (${landmarkData.length} ฎีกา)`,
        format: 'TABLE',
        url: THAILAW_CSV_URL,
        size_bytes: Buffer.byteLength(thailawCsv, 'utf8'),
        mimetype: 'application/json',
        last_modified: nowIso,
        row_count: landmarkData.length,
        columns: landmarkCols,
        extracted_text: landmarkData.slice(0, 3).map((r) => `ฎีกาที่ ${r.เลขคำพิพากษาฎีกา}: ${r.ประเด็นสำคัญ}`).join(' | ').slice(0, 500),
        content_hash: ds1Hash,
        hydrated_at: nowIso,
      },
      {
        id: `${ds1Id}:csv`,
        dataset_id: ds1Id,
        name: 'thai-supreme-court-decisions.csv (CC BY 4.0)',
        format: 'CSV',
        url: THAILAW_CSV_URL,
        size_bytes: Buffer.byteLength(thailawCsv, 'utf8'),
        mimetype: 'text/csv',
        last_modified: nowIso,
        row_count: landmarkData.length,
        columns: landmarkCols,
        extracted_text: '',
        content_hash: sha256(THAILAW_CSV_URL),
        hydrated_at: null,
      }
    );
    tabularRecords.push(...makeTabularRows({ datasetId: ds1Id, resourceId: ds1ResId, rows: landmarkData, prefixKeyword: 'ศาลฎีกา คำพิพากษาฎีกา' }));

    // 2B. TSCC Thai Supreme Court Criminal Cases Corpus (1,207 issues -> balanced 300 rows)
    const lawObjs = csvToObjects(tsccLawCsv);
    const lawMap = new Map();
    for (const l of lawObjs) {
      const id = cleanStr(l.lawid);
      const sec = cleanStr(l.lawsection);
      if (id) lawMap.set(id, sec ? `มาตรา ${sec}` : id);
    }

    const judgObjs = csvToObjects(tsccJudgCsv);
    const stripDiscr = (s) => cleanStr(String(s || '').replace(/<\/?discr>/gi, ' '));
    const mapIssue = (j) => {
      const lawCodes = cleanStr(j.lawids)
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);
      const lawLabels = lawCodes.map((c) => lawMap.get(c) || c).join(', ');
      const catCode = cleanStr(j.category);
      return {
        issueid: cleanStr(j.issueid),
        catCode,
        yearNum: Number(j.year) || 0,
        row: {
          เลขคำพิพากษาฎีกา: cleanStr(j.dekaid),
          'ปี พ.ศ.': cleanStr(j.year),
          หมวดคดีอาญา: TSCC_CAT_TH[catCode] || catCode,
          'มาตรา ป.อ.': lawLabels || '-',
          ข้อเท็จจริงโดยย่อ: stripDiscr(j.fact).slice(0, 280),
          แนวคำวินิจฉัยศาลฎีกา: stripDiscr(j.decision).slice(0, 280),
          ผลความผิด: cleanStr(j.isguilty) === '1' ? 'มีความผิด' : 'ไม่ผิด/ยกฟ้อง',
        },
      };
    };

    const mappedIssues = judgObjs.map(mapIssue);
    mappedIssues.sort((a, b) => b.yearNum - a.yearNum);

    const quotas = { LB: 120, P: 120, F: 60 };
    const counts = { LB: 0, P: 0, F: 0 };
    const seenIssues = new Set();
    const tsccData = [];
    for (const item of mappedIssues) {
      if (!item.issueid || seenIssues.has(item.issueid)) continue;
      const cap = quotas[item.catCode];
      if (cap !== undefined && counts[item.catCode] >= cap) continue;
      seenIssues.add(item.issueid);
      if (cap !== undefined) counts[item.catCode]++;
      tsccData.push(item.row);
      if (tsccData.length >= 300) break;
    }

    const tsccCols = ['เลขคำพิพากษาฎีกา', 'ปี พ.ศ.', 'หมวดคดีอาญา', 'มาตรา ป.อ.', 'ข้อเท็จจริงโดยย่อ', 'แนวคำวินิจฉัยศาลฎีกา', 'ผลความผิด'];
    const ds2Id = 'bangkok:supreme_court:criminal_corpus_tscc';
    const ds2Hash = sha256(`${ds2Id}:${judgObjs.length}:${tsccData.length}`);
    const ds2Emb = await generateEmbedding(
      'ศาลฎีกา คดีอาญา TSCC ประมวลกฎหมายอาญา ความผิดต่อชีวิตและร่างกาย ทรัพย์ หมิ่นประมาท ข้อเท็จจริง คำวินิจฉัย'
    );
    datasets.push({
      id: ds2Id,
      external_id: 'supreme_court_criminal_corpus_tscc',
      province_slug: PROVINCE_SLUG,
      source_id: SUPREME_SOURCE_ID,
      title: `คลังคำพิพากษาศาลฎีกาคดีอาญา (TSCC — คัด ${tsccData.length} จาก ${judgObjs.length.toLocaleString()} ประเด็น)`,
      description:
        'ชุดข้อมูลวิจัยคำพิพากษาศาลฎีกาไทยคดีอาญา 3 หมวด (ชีวิตและร่างกาย, ทรัพย์, ชื่อเสียง/หมิ่นประมาท) พร้อมมาตรา ป.อ. ข้อเท็จจริงโดยย่อ แนวคำวินิจฉัย และผลตัดสิน (อ้างอิง TSCC ACDT 2018)',
      organization: 'ศาลฎีกา / TSCC Academic Corpus (GitHub)',
      category: 'law',
      tags: ['ศาลฎีกา', 'คดีอาญา', 'TSCC', 'ประมวลกฎหมายอาญา', 'หมิ่นประมาท', 'ลักทรัพย์'],
      formats: ['CSV', 'TABLE'],
      license: 'Academic Open Dataset (TSCC)',
      update_frequency: 'ชุดข้อมูลอ้างอิง',
      source_url: TSCC_REPO_URL,
      source_created_at: null,
      source_modified_at: nowIso,
      content_hash: ds2Hash,
      search_text: 'ศาลฎีกา คดีอาญา TSCC ประมวลกฎหมายอาญา ชีวิตและร่างกาย ทรัพย์ หมิ่นประมาท ยกฟ้อง มีความผิด',
      embedding: formatEmbeddingForDb(ds2Emb),
      raw_metadata: { source_issues: judgObjs.length, law_provisions: lawObjs.length, hydrated_rows: tsccData.length },
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    const ds2ResId = `${ds2Id}:table`;
    resources.push(
      {
        id: ds2ResId,
        dataset_id: ds2Id,
        name: `ตารางคำพิพากษาศาลฎีกาคดีอาญา TSCC (${tsccData.length} ประเด็น)`,
        format: 'TABLE',
        url: TSCC_JUDGEMENT_URL,
        size_bytes: Buffer.byteLength(tsccJudgCsv, 'utf8'),
        mimetype: 'application/json',
        last_modified: nowIso,
        row_count: tsccData.length,
        columns: tsccCols,
        extracted_text: '',
        content_hash: ds2Hash,
        hydrated_at: nowIso,
      },
      {
        id: `${ds2Id}:law_csv`,
        dataset_id: ds2Id,
        name: 'tscc_v0.1-law.csv (ตัวบทมาตรา ป.อ. 122 บท)',
        format: 'CSV',
        url: TSCC_LAW_URL,
        size_bytes: Buffer.byteLength(tsccLawCsv, 'utf8'),
        mimetype: 'text/csv',
        last_modified: nowIso,
        row_count: lawObjs.length,
        columns: ['lawid', 'lawcode', 'lawsection', 'category', 'content'],
        extracted_text: '',
        content_hash: sha256(TSCC_LAW_URL),
        hydrated_at: null,
      }
    );
    tabularRecords.push(...makeTabularRows({ datasetId: ds2Id, resourceId: ds2ResId, rows: tsccData, prefixKeyword: 'ศาลฎีกา คำพิพากษา คดีอาญา TSCC' }));

    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults: {
        [SUPREME_SOURCE_ID]: {
          ok: true,
          count: datasets.length,
          note: `OK (${datasets.length} datasets, ${tabularRecords.length} rows)`,
        },
      },
      summary: {
        landmark_rows: landmarkData.length,
        tscc_source_issues: judgObjs.length,
        tscc_hydrated_rows: tsccData.length,
        law_provisions: lawObjs.length,
      },
    };
  } catch (err) {
    return {
      datasets: [],
      resources: [],
      tabularRecords: [],
      newsItems: [],
      sourceResults: {
        [SUPREME_SOURCE_ID]: { ok: false, count: 0, error: err.message, note: `Failed: ${err.message}` },
      },
      summary: { error: err.message },
    };
  }
}

// ============================================================
// 3. Administrative Courts (ACL Library) — aclib.admincourt.go.th
// ============================================================

function extractAclibCards(html, categoryLabel) {
  const out = [];
  const parts = String(html || '').split('<a class="card-block stretched-link');
  for (const part of parts.slice(1)) {
    const href = part.match(/href="([^"]+)"/)?.[1] || '';
    const titleRaw = part.match(/class="h5[^"]*">([\s\S]*?)<\/p>/)?.[1] || '';
    const dateRaw = part.match(/<small class="me-3">([^<]+)<\/small>/)?.[1] || '';
    const title = decodeHtml(titleRaw);
    const date = decodeHtml(dateRaw);
    if (href && title) {
      out.push({
        href,
        title,
        date,
        category: categoryLabel,
      });
    }
  }
  return out;
}

async function fetchAclibPages(categoryId, categoryLabel, totalPages, concurrency = 5) {
  const results = [];
  for (let i = 1; i <= totalPages; i += concurrency) {
    const batch = [];
    for (let p = i; p < Math.min(i + concurrency, totalPages + 1); p++) {
      const url = `${ACLIB_BASE}/article/list-page?page=${p}&category=${categoryId}&level=parent`;
      batch.push(
        fetchText(url, 15000)
          .then((html) => extractAclibCards(html, categoryLabel))
          .catch(() => [])
      );
    }
    const pagesData = await Promise.all(batch);
    for (const cards of pagesData) results.push(...cards);
  }
  const seen = new Set();
  const deduped = [];
  for (const item of results) {
    if (seen.has(item.href)) continue;
    seen.add(item.href);
    deduped.push(item);
  }
  return deduped;
}

export async function fetchAdminCourtBundle() {
  const nowIso = new Date().toISOString();
  const datasets = [];
  const resources = [];
  const tabularRecords = [];
  const newsItems = [];

  try {
    const [lessons, publications] = await Promise.all([
      fetchAclibPages(ADMIN_CAT_LESSONS, 'อุทาหรณ์จากคดีปกครอง', 15, 5),
      fetchAclibPages(ADMIN_CAT_PUBLICATIONS, 'สิ่งพิมพ์/เอกสารวิชาการ', 4, 4),
    ]);

    if (lessons.length === 0 && publications.length === 0) {
      throw new Error('No items extracted from aclib.admincourt.go.th');
    }

    // 3A. Case Lessons (กลุ่มที่ 6 อุทาหรณ์จากคดีปกครอง)
    const lessonCols = ['วันที่เผยแพร่', 'ชื่อเรื่อง/ประเด็นคดีปกครอง', 'หมวดหมู่', 'ลิงก์ทางการ'];
    const lessonData = lessons.map((l) => ({
      วันที่เผยแพร่: l.date,
      'ชื่อเรื่อง/ประเด็นคดีปกครอง': l.title,
      หมวดหมู่: l.category,
      ลิงก์ทางการ: l.href,
    }));

    const ds1Id = 'bangkok:admincourt:case_lessons';
    const ds1Hash = sha256(`${ds1Id}:${lessonData.length}:${lessonData[0]?.ลิงก์ทางการ || ''}`);
    const ds1Emb = await generateEmbedding(
      [
        'ศาลปกครอง อุทาหรณ์จากคดีปกครอง คำพิพากษาศาลปกครองสูงสุด หน่วยงานรัฐ ท้องถิ่น อบจ. เทศบาล จัดซื้อจัดจ้าง ละเลยหน้าที่',
        ...lessonData.slice(0, 20).map((r) => r['ชื่อเรื่อง/ประเด็นคดีปกครอง']),
      ]
        .join(' ')
        .slice(0, 4000)
    );
    datasets.push({
      id: ds1Id,
      external_id: 'admincourt_case_lessons',
      province_slug: PROVINCE_SLUG,
      source_id: ADMIN_SOURCE_ID,
      title: `อุทาหรณ์และแนวคำพิพากษาคดีปกครอง — ศาลปกครอง (${lessonData.length} เรื่องล่าสุด)`,
      description:
        'รวมบทความอุทาหรณ์จากคดีปกครองและคำพิพากษาสำคัญของศาลปกครองสูงสุดและศาลปกครองชั้นต้น เช่น คดีท้องถิ่น อบจ. เทศบาล สัญญาทางปกครอง และวินัยข้าราชการ จากศูนย์การเรียนรู้สำนักงานศาลปกครอง',
      organization: ADMIN_AGENCY,
      category: 'law',
      tags: ['ศาลปกครอง', 'อุทาหรณ์คดีปกครอง', 'คำพิพากษาศาลปกครอง', 'กฎหมายปกครอง', 'admincourt'],
      formats: ['HTML', 'TABLE'],
      license: 'Open Access (สำนักงานศาลปกครอง)',
      update_frequency: 'รายสัปดาห์',
      source_url: `${ACLIB_BASE}/article/all`,
      source_created_at: null,
      source_modified_at: parseThaiGregorianDate(lessonData[0]?.วันที่เผยแพร่) || nowIso,
      content_hash: ds1Hash,
      search_text: [
        'ศาลปกครอง อุทาหรณ์คดีปกครอง คำพิพากษาศาลปกครองสูงสุด อบจ. เทศบาล ราชการส่วนท้องถิ่น',
        ...lessonData.slice(0, 25).map((r) => r['ชื่อเรื่อง/ประเด็นคดีปกครอง']),
      ]
        .join(' ')
        .slice(0, 4000),
      embedding: formatEmbeddingForDb(ds1Emb),
      raw_metadata: { lessons_count: lessonData.length },
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    const ds1ResId = `${ds1Id}:table`;
    resources.push(
      {
        id: ds1ResId,
        dataset_id: ds1Id,
        name: `ตารางอุทาหรณ์จากคดีปกครอง (${lessonData.length} เรื่อง)`,
        format: 'TABLE',
        url: `${ACLIB_BASE}/article/all`,
        size_bytes: null,
        mimetype: 'application/json',
        last_modified: nowIso,
        row_count: lessonData.length,
        columns: lessonCols,
        extracted_text: lessonData.slice(0, 3).map((r) => r['ชื่อเรื่อง/ประเด็นคดีปกครอง']).join(' | ').slice(0, 500),
        content_hash: ds1Hash,
        hydrated_at: nowIso,
      },
      {
        id: `${ds1Id}:search_portal`,
        dataset_id: ds1Id,
        name: 'ระบบสืบค้นคำพิพากษาและคำสั่งศาลปกครอง (ทางการ)',
        format: 'HTML',
        url: ADMIN_SEARCH_URL,
        size_bytes: null,
        mimetype: 'text/html',
        last_modified: null,
        row_count: null,
        columns: [],
        extracted_text: '',
        content_hash: sha256(ADMIN_SEARCH_URL),
        hydrated_at: null,
      }
    );
    tabularRecords.push(...makeTabularRows({ datasetId: ds1Id, resourceId: ds1ResId, rows: lessonData, prefixKeyword: 'ศาลปกครอง อุทาหรณ์คดีปกครอง' }));

    // 3B. Publications & Ruling Compilations (กลุ่มที่ 5 สิ่งพิมพ์/เอกสารวิชาการ)
    const pubCols = ['วันที่เผยแพร่', 'ชื่อเอกสาร/แนวคำวินิจฉัย', 'หมวดหมู่', 'ลิงก์ทางการ'];
    const pubData = publications.map((p) => ({
      วันที่เผยแพร่: p.date,
      'ชื่อเอกสาร/แนวคำวินิจฉัย': p.title,
      หมวดหมู่: p.category,
      ลิงก์ทางการ: p.href,
    }));

    const ds2Id = 'bangkok:admincourt:publications';
    const ds2Hash = sha256(`${ds2Id}:${pubData.length}:${pubData[0]?.ลิงก์ทางการ || ''}`);
    const ds2Emb = await generateEmbedding(
      [
        'ศาลปกครอง รวมบทความ แนวคำวินิจฉัย รายงานประจำปี เอกสารวิชาการ หลักกฎหมายคดีปกครอง',
        ...pubData.slice(0, 20).map((r) => r['ชื่อเอกสาร/แนวคำวินิจฉัย']),
      ]
        .join(' ')
        .slice(0, 4000)
    );
    datasets.push({
      id: ds2Id,
      external_id: 'admincourt_publications',
      province_slug: PROVINCE_SLUG,
      source_id: ADMIN_SOURCE_ID,
      title: `คลังสิ่งพิมพ์และแนวคำวินิจฉัยศาลปกครอง (${pubData.length} รายการ)`,
      description:
        'รวมหนังสือแนวคำวินิจฉัยศาลปกครอง คู่มือฟ้องคดีปกครองอิเล็กทรอนิกส์ และเอกสารวิชาการจากศูนย์การเรียนรู้สำนักงานศาลปกครอง',
      organization: ADMIN_AGENCY,
      category: 'law',
      tags: ['ศาลปกครอง', 'แนวคำวินิจฉัย', 'เอกสารวิชาการ', 'admincourt'],
      formats: ['HTML', 'TABLE'],
      license: 'Open Access (สำนักงานศาลปกครอง)',
      update_frequency: 'รายเดือน',
      source_url: `${ACLIB_BASE}/home/elibrary`,
      source_created_at: null,
      source_modified_at: parseThaiGregorianDate(pubData[0]?.วันที่เผยแพร่) || nowIso,
      content_hash: ds2Hash,
      search_text: [
        'ศาลปกครอง รวมแนวคำวินิจฉัย เอกสารวิชาการ รายงานประจำปี',
        ...pubData.slice(0, 25).map((r) => r['ชื่อเอกสาร/แนวคำวินิจฉัย']),
      ]
        .join(' ')
        .slice(0, 4000),
      embedding: formatEmbeddingForDb(ds2Emb),
      raw_metadata: { publications_count: pubData.length },
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    const ds2ResId = `${ds2Id}:table`;
    resources.push(
      {
        id: ds2ResId,
        dataset_id: ds2Id,
        name: `ตารางคลังสิ่งพิมพ์และแนวคำวินิจฉัยศาลปกครอง (${pubData.length} รายการ)`,
        format: 'TABLE',
        url: `${ACLIB_BASE}/home/elibrary`,
        size_bytes: null,
        mimetype: 'application/json',
        last_modified: nowIso,
        row_count: pubData.length,
        columns: pubCols,
        extracted_text: '',
        content_hash: ds2Hash,
        hydrated_at: nowIso,
      },
      {
        id: `${ds2Id}:search_portal`,
        dataset_id: ds2Id,
        name: 'ระบบสืบค้นคำพิพากษาและคำสั่งศาลปกครอง (ทางการ)',
        format: 'HTML',
        url: ADMIN_SEARCH_URL,
        size_bytes: null,
        mimetype: 'text/html',
        last_modified: null,
        row_count: null,
        columns: [],
        extracted_text: '',
        content_hash: sha256(`${ADMIN_SEARCH_URL}:pub`),
        hydrated_at: null,
      }
    );
    tabularRecords.push(...makeTabularRows({ datasetId: ds2Id, resourceId: ds2ResId, rows: pubData, prefixKeyword: 'ศาลปกครอง แนวคำวินิจฉัย เอกสารวิชาการ' }));

    // Emit latest 15 case lessons as official gov_news items
    for (const item of lessons.slice(0, 15)) {
      const slug = item.href.split('/').pop() || sha256(item.href).slice(0, 12);
      const emb = await generateEmbedding(`ศาลปกครอง ${item.title}`);
      newsItems.push({
        id: `bangkok:admincourt:news:${slug}`,
        province_slug: PROVINCE_SLUG,
        source_id: ADMIN_SOURCE_ID,
        title: `[ศาลปกครอง] ${item.title}`,
        summary: `อุทาหรณ์จากคดีปกครอง เผยแพร่เมื่อ ${item.date || 'ล่าสุด'} โดยสำนักงานศาลปกครอง`,
        url: item.href,
        agency: 'สำนักงานศาลปกครอง',
        published_at: parseThaiGregorianDate(item.date) || nowIso,
        tags: ['ศาลปกครอง', 'อุทาหรณ์คดีปกครอง', 'กฎหมายปกครอง'],
        embedding: formatEmbeddingForDb(emb),
        fetched_at: nowIso,
      });
    }

    return {
      datasets,
      resources,
      tabularRecords,
      newsItems,
      sourceResults: {
        [ADMIN_SOURCE_ID]: {
          ok: true,
          count: datasets.length,
          note: `OK (${datasets.length} datasets, ${tabularRecords.length} rows, ${newsItems.length} news)`,
        },
      },
      summary: {
        case_lessons: lessonData.length,
        publications: pubData.length,
        news_items: newsItems.length,
      },
    };
  } catch (err) {
    return {
      datasets: [],
      resources: [],
      tabularRecords: [],
      newsItems: [],
      sourceResults: {
        [ADMIN_SOURCE_ID]: { ok: false, count: 0, error: err.message, note: `Failed: ${err.message}` },
      },
      summary: { error: err.message },
    };
  }
}
