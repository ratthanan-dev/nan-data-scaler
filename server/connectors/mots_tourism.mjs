import crypto from 'node:crypto';
import JSZip from 'jszip';
import { PROVINCES } from './provinces.mjs';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

const KAGGLE_TOURISM_ZIP_URL =
  'https://www.kaggle.com/api/v1/datasets/download/patimakornsrinamen/thailand-domestic-tourism-by-province-2019-2026';
const MOTS_SOURCE_URL = 'https://www.mots.go.th/news/category/820';

function parseCsvLine(line) {
  const fields = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

function parseCsvObjects(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];
  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = parseCsvLine(lines[i]);
    const obj = {};
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j]] = vals[j] !== undefined ? vals[j].trim() : '';
    }
    rows.push(obj);
  }
  return rows;
}

function normalizeProvinceName(raw) {
  return String(raw || '')
    .trim()
    .replace(/^จังหวัด\s*/, '')
    .replace(/^จ\.\s*/, '')
    .replace(/กรุงเทพฯ/g, 'กรุงเทพมหานคร')
    .replace(/ศรีษะเกษ/g, 'ศรีสะเกษ')
    .replace(/ประจวบศิรีขันธ์|ประจวบคิรีขันธ์/g, 'ประจวบคีรีขันธ์')
    .replace(/กาฬสินธ์ุ/g, 'กาฬสินธุ์')
    .trim();
}

const PROVINCE_BY_NAME = new Map(PROVINCES.map((p) => [p.name_th, p]));

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function round2(v) {
  return Number(Number(v || 0).toFixed(2));
}

function roundInt(v) {
  return Math.round(Number(v || 0));
}

function statusTh(s) {
  if (s === 'revised') return 'ปรับปรุงแล้ว (R)';
  if (s === 'preliminary') return 'เบื้องต้น (P)';
  return s || '—';
}

const MONTH_TH_SHORT = ['', 'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

/**
 * Downloads the compiled MOTS 77-province tourism dataset (2019-01 to 2026-09) ONCE per sync
 * and builds the national 77-province summary + per-province 20-row series.
 */
export async function fetchMotsTourismBatch(targetSlugs = []) {
  const nowIso = new Date().toISOString();
  const datasets = [];
  const resources = [];
  const tabularRecords = [];
  const sourceResults = {};

  try {
    const res = await fetch(KAGGLE_TOURISM_ZIP_URL, {
      method: 'GET',
      headers: { 'User-Agent': 'Mozilla/5.0 (ThaiGovDataHub/3.2)' },
      signal: AbortSignal.timeout(35000),
    });
    if (!res.ok) {
      throw new Error(`MOTS tourism archive download failed: HTTP ${res.status}`);
    }
    const buf = await res.arrayBuffer();
    const zip = await JSZip.loadAsync(buf);

    const wideFile = zip.file('thailand_domestic_tourism_2019_2026_wide.csv');
    const nationalFile = zip.file('national_totals_monthly.csv');
    if (!wideFile) {
      throw new Error('thailand_domestic_tourism_2019_2026_wide.csv not found in ZIP');
    }

    const wideText = await wideFile.async('string');
    const wideRows = parseCsvObjects(wideText);
    const nationalRows = nationalFile ? parseCsvObjects(await nationalFile.async('string')) : [];

    // Group by province slug
    const bySlug = new Map();
    let latestYm = '';
    const unmatched = new Set();

    for (const r of wideRows) {
      const pName = normalizeProvinceName(r.province_th);
      const pObj = PROVINCE_BY_NAME.get(pName);
      if (!pObj) {
        unmatched.add(r.province_th);
        continue;
      }
      const year = Number(r.year);
      const month = Number(r.month);
      const ym = `${year}-${String(month).padStart(2, '0')}`;
      if (ym > latestYm) latestYm = ym;

      if (!bySlug.has(pObj.slug)) bySlug.set(pObj.slug, []);
      bySlug.get(pObj.slug).push({
        year,
        month,
        ym,
        occupancy: num(r.occupancy_rate_pct),
        guests: num(r.guests),
        visitorsTotal: num(r.visitors_total),
        visitorsThai: num(r.visitors_thai),
        visitorsForeign: num(r.visitors_foreign),
        revenueTotal: num(r.revenue_total_mthb),
        revenueThai: num(r.revenue_thai_mthb),
        revenueForeign: num(r.revenue_foreign_mthb),
        status: r.status || '',
      });
    }

    // National totals summary (by year) from national_totals_monthly.csv
    const natByYear = new Map();
    for (const r of nationalRows) {
      const yr = Number(r.year);
      if (!yr) continue;
      if (!natByYear.has(yr)) natByYear.set(yr, { occSum: 0, occN: 0, visitorsTotal: 0, visitorsThai: 0, visitorsForeign: 0, revenueTotal: 0, revenueThai: 0, revenueForeign: 0 });
      const ny = natByYear.get(yr);
      const val = num(r.value);
      switch (r.measure) {
        case 'occupancy_rate_pct': ny.occSum += val; ny.occN += 1; break;
        case 'visitors_total': ny.visitorsTotal += val; break;
        case 'visitors_thai': ny.visitorsThai += val; break;
        case 'visitors_foreign': ny.visitorsForeign += val; break;
        case 'revenue_total_mthb': ny.revenueTotal += val; break;
        case 'revenue_thai_mthb': ny.revenueThai += val; break;
        case 'revenue_foreign_mthb': ny.revenueForeign += val; break;
        default: break;
      }
    }
    const nationalAnnual = Object.fromEntries(
      [...natByYear.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([yr, v]) => [
          String(yr + 543),
          {
            visitors_total: roundInt(v.visitorsTotal),
            visitors_thai: roundInt(v.visitorsThai),
            visitors_foreign: roundInt(v.visitorsForeign),
            revenue_total_mthb: round2(v.revenueTotal),
            revenue_thai_mthb: round2(v.revenueThai),
            revenue_foreign_mthb: round2(v.revenueForeign),
            avg_occupancy_pct: v.occN > 0 ? round2(v.occSum / v.occN) : null,
          },
        ])
    );

    // 1. National 77-Province Comparison Dataset
    const includeNational = targetSlugs.includes('bangkok') || targetSlugs.length >= 10;
    if (includeNational) {
      const compRows = [];
      for (const p of PROVINCES) {
        const list = bySlug.get(p.slug) || [];
        const y25 = list.filter((x) => x.year === 2025);
        const y25ytd = list.filter((x) => x.year === 2025 && x.month <= 9);
        const y26ytd = list.filter((x) => x.year === 2026);
        const rev25 = y25.reduce((s, x) => s + x.revenueTotal, 0);
        const rev25ytd = y25ytd.reduce((s, x) => s + x.revenueTotal, 0);
        const rev26ytd = y26ytd.reduce((s, x) => s + x.revenueTotal, 0);
        const yoy9m = rev25ytd > 0 ? round2(((rev26ytd - rev25ytd) / rev25ytd) * 100) : null;
        compRows.push({
          province: p,
          visitors25: roundInt(y25.reduce((s, x) => s + x.visitorsTotal, 0)),
          thai25: roundInt(y25.reduce((s, x) => s + x.visitorsThai, 0)),
          foreign25: roundInt(y25.reduce((s, x) => s + x.visitorsForeign, 0)),
          rev25: round2(rev25),
          occ25: y25.length > 0 ? round2(y25.reduce((s, x) => s + x.occupancy, 0) / y25.length) : 0,
          visitors26ytd: roundInt(y26ytd.reduce((s, x) => s + x.visitorsTotal, 0)),
          rev26ytd: round2(rev26ytd),
          yoy9m,
        });
      }
      compRows.sort((a, b) => b.rev25 - a.rev25);

      const sumCols = [
        'อันดับ',
        'จังหวัด',
        'province_slug',
        'ภูมิภาค',
        'ผู้เยี่ยมเยือน 2568 (คน)',
        'ชาวไทย 2568 (คน)',
        'ชาวต่างชาติ 2568 (คน)',
        'รายได้รวม 2568 (ล้านบาท)',
        'อัตราเข้าพักเฉลี่ย 2568 (%)',
        'ผู้เยี่ยมเยือน ม.ค.-ก.ย. 2569 (คน)',
        'รายได้ ม.ค.-ก.ย. 2569 (ล้านบาท)',
        'รายได้ 9 เดือน เทียบปีก่อน (%)',
      ];
      const sumRecords = compRows.map((c, idx) => ({
        อันดับ: idx + 1,
        จังหวัด: c.province.name_th,
        province_slug: c.province.slug,
        ภูมิภาค: c.province.region,
        'ผู้เยี่ยมเยือน 2568 (คน)': c.visitors25,
        'ชาวไทย 2568 (คน)': c.thai25,
        'ชาวต่างชาติ 2568 (คน)': c.foreign25,
        'รายได้รวม 2568 (ล้านบาท)': c.rev25,
        'อัตราเข้าพักเฉลี่ย 2568 (%)': c.occ25,
        'ผู้เยี่ยมเยือน ม.ค.-ก.ย. 2569 (คน)': c.visitors26ytd,
        'รายได้ ม.ค.-ก.ย. 2569 (ล้านบาท)': c.rev26ytd,
        'รายได้ 9 เดือน เทียบปีก่อน (%)': c.yoy9m,
      }));

      const dsId = 'bangkok:mots:tourism_77_provinces_summary';
      const hash = crypto
        .createHash('sha256')
        .update(`${dsId}:${latestYm}:${wideRows.length}`)
        .digest('hex');
      const searchText = [
        'สถิติท่องเที่ยว 77 จังหวัดทั่วไทย ผู้เยี่ยมเยือน รายได้ท่องเที่ยว อัตราเข้าพัก ก.ท่องเที่ยวฯ MOTS 2568 2569',
        ...sumRecords.slice(0, 20).map((r) => `${r.จังหวัด} ${r['รายได้รวม 2568 (ล้านบาท)']} ล้านบาท`),
      ].join(' ').slice(0, 4000);
      const emb = await generateEmbedding(searchText);

      datasets.push({
        id: dsId,
        external_id: 'mots_tourism_77_provinces_summary',
        province_slug: 'bangkok',
        source_id: 'bangkok_mots_tourism',
        title: `สถิตินักท่องเที่ยวและรายได้ท่องเที่ยวครบ 77 จังหวัดทั่วไทย ปี 2568–2569 (MOTS)`,
        description:
          `ตารางจัดอันดับและเปรียบเทียบสถิติท่องเที่ยวครบ 77 จังหวัดจากกระทรวงการท่องเที่ยวและกีฬา (MOTS) รวมข้อมูลปี 2568 เต็มปีและปี 2569 (ม.ค.–ก.ย.) ครอบคลุมจำนวนผู้เยี่ยมเยือนไทย/ต่างชาติ รายได้รวม และอัตราการเข้าพักเฉลี่ย`,
        organization: 'กระทรวงการท่องเที่ยวและกีฬา (MOTS)',
        category: 'tourism',
        tags: ['ท่องเที่ยว', '77 จังหวัด', 'ผู้เยี่ยมเยือน', 'รายได้ท่องเที่ยว', 'อัตราเข้าพัก', 'MOTS', '2568', '2569'],
        formats: ['CSV', 'TABLE'],
        license: 'Public Statistics (MOTS / Kaggle compiled)',
        update_frequency: 'monthly',
        source_url: MOTS_SOURCE_URL,
        source_created_at: nowIso,
        source_modified_at: nowIso,
        content_hash: hash,
        search_text: searchText,
        embedding: formatEmbeddingForDb(emb),
        raw_metadata: {
          latest_month: latestYm,
          source_rows: wideRows.length,
          unmatched_provinces: [...unmatched],
          national_annual: nationalAnnual,
        },
        fetched_at: nowIso,
        updated_at: nowIso,
      });
      const resId = `${dsId}:res:table`;
      resources.push({
        id: resId,
        dataset_id: dsId,
        name: 'ตารางเปรียบเทียบสถิติท่องเที่ยวครบ 77 จังหวัด (ปี 2568–2569)',
        format: 'TABLE',
        url: MOTS_SOURCE_URL,
        size_bytes: null,
        mimetype: 'application/json',
        last_modified: nowIso,
        row_count: sumRecords.length,
        columns: sumCols,
        extracted_text: sumRecords
          .slice(0, 8)
          .map((r) => `${r.อันดับ}. ${r.จังหวัด}: รายได้ ${Number(r['รายได้รวม 2568 (ล้านบาท)']).toLocaleString()} ล้านบาท (${Number(r['ผู้เยี่ยมเยือน 2568 (คน)']).toLocaleString()} คน)`)
          .join('\n')
          .slice(0, 2000),
        content_hash: hash,
        hydrated_at: nowIso,
      });
      for (let i = 0; i < sumRecords.length; i++) {
        const rec = sumRecords[i];
        tabularRecords.push({
          dataset_id: dsId,
          resource_id: resId,
          province_slug: 'bangkok',
          row_index: i + 1,
          record_data: rec,
          row_text: `${rec.อันดับ} ${rec.จังหวัด} ${rec.ภูมิภาค} ผู้เยี่ยมเยือน 2568 ${rec['ผู้เยี่ยมเยือน 2568 (คน)']} รายได้ ${rec['รายได้รวม 2568 (ล้านบาท)']} ล้าน รายได้ 2569 ${rec['รายได้ ม.ค.-ก.ย. 2569 (ล้านบาท)']} ล้าน`.slice(0, 1500),
        });
      }
    }

    // 2. Per-Province 20-Row Datasets (8 annual + 12 latest months)
    const pCols = [
      'ช่วงเวลา',
      'ระดับข้อมูล',
      'ผู้เยี่ยมเยือนรวม (คน)',
      'ชาวไทย (คน)',
      'ชาวต่างชาติ (คน)',
      'ผู้เข้าพัก (คน)',
      'รายได้รวม (ล้านบาท)',
      'รายได้ไทย (ล้านบาท)',
      'รายได้ต่างชาติ (ล้านบาท)',
      'อัตราเข้าพัก (%)',
      'สถานะข้อมูล',
    ];

    for (const slug of targetSlugs) {
      const pObj = PROVINCE_BY_NAME.size ? PROVINCES.find((x) => x.slug === slug) : null;
      const list = bySlug.get(slug);
      if (!pObj || !list || list.length === 0) {
        sourceResults[`${slug}_mots_tourism`] = { ok: false, count: 0, error: 'No MOTS rows for province' };
        continue;
      }

      const annualRows = [];
      for (const yr of [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]) {
        const sub = list.filter((x) => x.year === yr);
        if (sub.length === 0) continue;
        const be = yr + 543;
        const label = sub.length === 12 ? `ปี ${be}` : `ปี ${be} (${MONTH_TH_SHORT[sub[0].month]}-${MONTH_TH_SHORT[sub[sub.length - 1].month]})`;
        const statuses = new Set(sub.map((x) => x.status));
        const stLabel = statuses.has('preliminary') && statuses.has('revised')
          ? 'บางส่วนเบื้องต้น (R/P)'
          : statuses.has('preliminary')
            ? 'เบื้องต้น (P)'
            : 'ปรับปรุงแล้ว (R)';
        annualRows.push({
          ช่วงเวลา: label,
          ระดับข้อมูล: 'รายปี',
          'ผู้เยี่ยมเยือนรวม (คน)': roundInt(sub.reduce((s, x) => s + x.visitorsTotal, 0)),
          'ชาวไทย (คน)': roundInt(sub.reduce((s, x) => s + x.visitorsThai, 0)),
          'ชาวต่างชาติ (คน)': roundInt(sub.reduce((s, x) => s + x.visitorsForeign, 0)),
          'ผู้เข้าพัก (คน)': roundInt(sub.reduce((s, x) => s + x.guests, 0)),
          'รายได้รวม (ล้านบาท)': round2(sub.reduce((s, x) => s + x.revenueTotal, 0)),
          'รายได้ไทย (ล้านบาท)': round2(sub.reduce((s, x) => s + x.revenueThai, 0)),
          'รายได้ต่างชาติ (ล้านบาท)': round2(sub.reduce((s, x) => s + x.revenueForeign, 0)),
          'อัตราเข้าพัก (%)': round2(sub.reduce((s, x) => s + x.occupancy, 0) / sub.length),
          สถานะข้อมูล: stLabel,
        });
      }

      const sortedMonths = [...list].sort((a, b) => a.ym.localeCompare(b.ym));
      const latest12 = sortedMonths.slice(-12).map((m) => ({
        ช่วงเวลา: `${MONTH_TH_SHORT[m.month]} ${m.year + 543}`,
        ระดับข้อมูล: 'รายเดือน',
        'ผู้เยี่ยมเยือนรวม (คน)': roundInt(m.visitorsTotal),
        'ชาวไทย (คน)': roundInt(m.visitorsThai),
        'ชาวต่างชาติ (คน)': roundInt(m.visitorsForeign),
        'ผู้เข้าพัก (คน)': roundInt(m.guests),
        'รายได้รวม (ล้านบาท)': round2(m.revenueTotal),
        'รายได้ไทย (ล้านบาท)': round2(m.revenueThai),
        'รายได้ต่างชาติ (ล้านบาท)': round2(m.revenueForeign),
        'อัตราเข้าพัก (%)': round2(m.occupancy),
        สถานะข้อมูล: statusTh(m.status),
      }));

      const provTable = [...annualRows, ...latest12];
      const y25Summary = annualRows.find((r) => r.ช่วงเวลา === 'ปี 2568');
      const dsId = `${slug}:mots:tourism_monthly`;
      const hash = crypto.createHash('sha256').update(`${dsId}:${latestYm}:${provTable.length}`).digest('hex');
      const provText = slug === 'bangkok' ? 'กรุงเทพมหานคร' : `จังหวัด${pObj.name_th}`;
      const searchText = [
        `สถิติท่องเที่ยว ${provText} ${pObj.name_en} ผู้เยี่ยมเยือน รายได้ท่องเที่ยว อัตราเข้าพัก MOTS 2562 2568 2569`,
        y25Summary ? `ปี 2568 ผู้เยี่ยมเยือน ${y25Summary['ผู้เยี่ยมเยือนรวม (คน)']} คน รายได้ ${y25Summary['รายได้รวม (ล้านบาท)']} ล้านบาท` : '',
      ].join(' ').slice(0, 4000);
      const emb = await generateEmbedding(searchText);

      datasets.push({
        id: dsId,
        external_id: `mots_tourism_${slug}`,
        province_slug: slug,
        source_id: `${slug}_mots_tourism`,
        title: `สถิตินักท่องเที่ยวและรายได้ท่องเที่ยว${provText} พ.ศ. 2562–2569 (MOTS)`,
        description:
          `สรุปสถิติผู้เยี่ยมเยือนไทย/ต่างชาติ ผู้เข้าพัก รายได้จากการท่องเที่ยว และอัตราการเข้าพักของ${provText} แบบรายปี (2562–2569) และรายเดือนล่าสุด 12 เดือน จากกระทรวงการท่องเที่ยวและกีฬา (MOTS)`,
        organization: 'กระทรวงการท่องเที่ยวและกีฬา (MOTS)',
        category: 'tourism',
        tags: [pObj.name_th, 'ท่องเที่ยว', 'ผู้เยี่ยมเยือน', 'รายได้ท่องเที่ยว', 'อัตราเข้าพัก', 'MOTS'],
        formats: ['CSV', 'TABLE'],
        license: 'Public Statistics (MOTS / Kaggle compiled)',
        update_frequency: 'monthly',
        source_url: MOTS_SOURCE_URL,
        source_created_at: nowIso,
        source_modified_at: nowIso,
        content_hash: hash,
        search_text: searchText,
        embedding: formatEmbeddingForDb(emb),
        raw_metadata: { latest_month: latestYm, source_months: list.length, y2568: y25Summary || null },
        fetched_at: nowIso,
        updated_at: nowIso,
      });

      const resId = `${dsId}:res:table`;
      resources.push({
        id: resId,
        dataset_id: dsId,
        name: `ตารางสถิติท่องเที่ยว${provText} รายปีและ 12 เดือนล่าสุด`,
        format: 'TABLE',
        url: MOTS_SOURCE_URL,
        size_bytes: null,
        mimetype: 'application/json',
        last_modified: nowIso,
        row_count: provTable.length,
        columns: pCols,
        extracted_text: annualRows
          .slice(-4)
          .map((r) => `${r.ช่วงเวลา}: ${Number(r['ผู้เยี่ยมเยือนรวม (คน)']).toLocaleString()} คน · รายได้ ${Number(r['รายได้รวม (ล้านบาท)']).toLocaleString()} ล้านบาท`)
          .join('\n')
          .slice(0, 2000),
        content_hash: hash,
        hydrated_at: nowIso,
      });

      for (let i = 0; i < provTable.length; i++) {
        const rec = provTable[i];
        tabularRecords.push({
          dataset_id: dsId,
          resource_id: resId,
          province_slug: slug,
          row_index: i + 1,
          record_data: rec,
          row_text: `${pObj.name_th} ${rec.ช่วงเวลา} ${rec.ระดับข้อมูล} ผู้เยี่ยมเยือน ${rec['ผู้เยี่ยมเยือนรวม (คน)']} รายได้ ${rec['รายได้รวม (ล้านบาท)']} ล้าน เข้าพัก ${rec['อัตราเข้าพัก (%)']}%`.slice(0, 1500),
        });
      }

      sourceResults[`${slug}_mots_tourism`] = { ok: true, count: slug === 'bangkok' && includeNational ? 2 : 1 };
    }

    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults,
      summary: {
        latestMonth: latestYm,
        wideRows: wideRows.length,
        provincesMatched: bySlug.size,
        unmatched: [...unmatched],
        datasetsCreated: datasets.length,
        tabularRowsCreated: tabularRecords.length,
      },
    };
  } catch (err) {
    for (const slug of targetSlugs) {
      sourceResults[`${slug}_mots_tourism`] = { ok: false, count: 0, error: err.message };
    }
    return { datasets, resources, tabularRecords, newsItems: [], sourceResults };
  }
}
