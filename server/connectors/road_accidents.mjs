import crypto from 'node:crypto';
import { PROVINCES } from './provinces.mjs';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

const DDC_RTDDI_PKG_URL = 'https://opendata.ddc.moph.go.th/api/3/action/package_show?id=dip-rtddi';
const DDC_RATE_PKG_URL = 'https://opendata.ddc.moph.go.th/api/3/action/package_show?id=dip-02';

function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

/**
 * Parses DDC 3-base road accident fatality CSV rows and fixes upstream swapped Acc_Lat / Acc_long.
 */
export function parseRoadAccidentCsv(csvText) {
  const lines = String(csvText || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return { rows: [], gpsFixedCount: 0 };
  const headers = splitCsvLine(lines[0]).map((h) => h.trim());
  const idx = (name) => headers.findIndex((h) => h.toLowerCase() === name.toLowerCase());

  const iProv = idx('Dead_Prov') >= 0 ? idx('Dead_Prov') : idx('Province');
  const iDist = idx('Acc_District') >= 0 ? idx('Acc_District') : idx('District');
  const iSex = idx('Sex');
  const iVehicle = idx('Vehicle');
  const iLat = idx('Acc_Lat');
  const iLon = idx('Acc_long');
  const iYear = idx('DEAD_YEAR_TH');

  let gpsFixedCount = 0;
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    if (cols.length < 5) continue;
    let lat = iLat >= 0 ? Number(cols[iLat]) : NaN;
    let lon = iLon >= 0 ? Number(cols[iLon]) : NaN;
    let hasGps = false;
    if (Number.isFinite(lat) && Number.isFinite(lon) && lat !== 0 && lon !== 0) {
      if (lat >= 95 && lat <= 107 && lon >= 5 && lon <= 21) {
        const tmp = lat;
        lat = lon;
        lon = tmp;
        gpsFixedCount++;
      }
      if (lat >= 5 && lat <= 21.5 && lon >= 97 && lon <= 106.5) hasGps = true;
    }
    rows.push({
      year_be: iYear >= 0 ? String(cols[iYear] || '').trim() : '',
      province: iProv >= 0 ? String(cols[iProv] || '').trim() : '',
      district: iDist >= 0 ? String(cols[iDist] || '').trim() : '',
      sex: iSex >= 0 ? String(cols[iSex] || '').trim() : '',
      vehicle: iVehicle >= 0 ? String(cols[iVehicle] || '').trim() : '',
      has_gps: hasGps,
    });
  }
  return { rows, gpsFixedCount };
}

function parseSimpleCsvObjects(csvText) {
  const lines = String(csvText || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const headers = splitCsvLine(lines[0]).map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const cols = splitCsvLine(line);
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = String(cols[i] ?? '').trim();
    });
    return obj;
  });
}

/**
 * Fetches Thailand 3-base integrated road accident fatality data (ThaiRSC + Police + MOPH)
 * published by Department of Disease Control (กรมควบคุมโรค) Open Data.
 */
export async function fetchRoadAccidentsBundle({ fetchImpl = fetch } = {}) {
  const nowIso = new Date().toISOString();
  const datasets = [];
  const resources = [];
  const tabularRecords = [];

  try {
    const [rtddiPkg, ratePkg] = await Promise.all([
      fetchImpl(DDC_RTDDI_PKG_URL, { signal: AbortSignal.timeout(12_000) }).then((r) => r.json()),
      fetchImpl(DDC_RATE_PKG_URL, { signal: AbortSignal.timeout(12_000) }).then((r) => r.json()).catch(() => null),
    ]);

    const csvResList = (rtddiPkg?.result?.resources || [])
      .filter((r) => String(r?.format || '').toUpperCase() === 'CSV' && !/datadict/i.test(String(r?.name || '')))
      .filter((r) => /25\d{2}|20\d{2}/.test(`${r?.name || ''} ${r?.url || ''}`));

    csvResList.sort((a, b) => String(b.name || b.url).localeCompare(String(a.name || a.url)));
    const latestRes = csvResList[0];
    const prevRes = csvResList[1] || null;
    if (!latestRes?.url) throw new Error('No annual CSV resource found in dip-rtddi');

    const [latestCsv, prevCsv] = await Promise.all([
      fetchImpl(latestRes.url, { signal: AbortSignal.timeout(20_000) }).then((r) => r.text()),
      prevRes?.url ? fetchImpl(prevRes.url, { signal: AbortSignal.timeout(20_000) }).then((r) => r.text()).catch(() => '') : Promise.resolve(''),
    ]);

    const latestParsed = parseRoadAccidentCsv(latestCsv);
    const prevParsed = prevCsv ? parseRoadAccidentCsv(prevCsv) : { rows: [], gpsFixedCount: 0 };

    const provByName = new Map(PROVINCES.map((p) => [p.name_th.trim(), p]));
    const bucket = new Map(
      PROVINCES.map((p) => [
        p.slug,
        { p, total: 0, prevTotal: 0, male: 0, female: 0, moto: 0, gps: 0, dists: new Map(), yearBe: '' },
      ])
    );

    for (const r of latestParsed.rows) {
      const p = provByName.get(r.province.replace(/^จังหวัด/, '').trim());
      if (!p) continue;
      const b = bucket.get(p.slug);
      b.total++;
      if (!b.yearBe && r.year_be) b.yearBe = r.year_be;
      if (r.sex.includes('ชาย')) b.male++;
      else if (r.sex.includes('หญิง')) b.female++;
      if (r.vehicle.includes('จักรยานยนต์')) b.moto++;
      if (r.has_gps) b.gps++;
      if (r.district) b.dists.set(r.district, (b.dists.get(r.district) || 0) + 1);
    }
    for (const r of prevParsed.rows) {
      const p = provByName.get(r.province.replace(/^จังหวัด/, '').trim());
      if (!p) continue;
      bucket.get(p.slug).prevTotal++;
    }

    const latestYear = latestParsed.rows.find((r) => r.year_be)?.year_be || '2569';
    const sorted = [...bucket.values()].sort((a, b) => b.total - a.total);
    const pRows = sorted.map((b, i) => {
      const topDist = [...b.dists.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] || '—';
      const motoPct = b.total > 0 ? Number(((b.moto / b.total) * 100).toFixed(1)) : 0;
      return {
        อันดับ: i + 1,
        จังหวัด: b.p.name_th,
        province_slug: b.p.slug,
        ภาค: b.p.region,
        ปีล่าสุด: b.yearBe || latestYear,
        ผู้เสียชีวิตล่าสุด: b.total,
        ผู้เสียชีวิตปีก่อน: b.prevTotal || '—',
        ชาย: b.male,
        หญิง: b.female,
        'สัดส่วนจักรยานยนต์ (%)': motoPct,
        จุดที่มีพิกัดGPS: b.gps,
        อำเภอเสี่ยงสูงสุด: topDist,
      };
    });

    const dsId = 'bangkok:ddc:road_accidents_provinces_77';
    const resId = `${dsId}:res:table`;
    const hash = crypto.createHash('sha256').update(`${dsId}:${latestYear}:${latestParsed.rows.length}`).digest('hex');
    const sText = `อุบัติเหตุทางถนน ผู้เสียชีวิต 3 ฐาน ThaiRSC กรมควบคุมโรค 77 จังหวัด ปี ${latestYear} จักรยานยนต์`;
    const emb = await generateEmbedding(sText);

    datasets.push({
      id: dsId,
      external_id: 'ddc_road_accidents_provinces_77',
      province_slug: 'bangkok',
      source_id: 'bangkok_ddc_road_accidents',
      title: `สถิติผู้เสียชีวิตจากอุบัติเหตุทางถนน 77 จังหวัด (3 ฐาน · ปี ${latestYear})`,
      description: `ข้อมูลบูรณาการการเสียชีวิตจากอุบัติเหตุทางถนน 3 ฐาน (กรมควบคุมโรค / ตำรวจ / ศูนย์ข้อมูลอุบัติเหตุ ThaiRSC) จำนวน ${latestParsed.rows.length.toLocaleString()} รายการ พร้อมแก้ไขการสลับพิกัดละติจูด–ลองติจูดอัตโนมัติ (${latestParsed.gpsFixedCount.toLocaleString()} จุด)`,
      organization: 'กรมควบคุมโรค (DDC) / ระบบบูรณาการ 3 ฐาน (ThaiRSC)',
      category: 'health',
      tags: ['อุบัติเหตุทางถนน', '3 ฐาน', 'ThaiRSC', 'กรมควบคุมโรค', '77 จังหวัด', latestYear],
      formats: ['CSV', 'TABLE'],
      license: 'Open Government Data (กรมควบคุมโรค)',
      update_frequency: 'monthly',
      source_url: 'https://opendata.ddc.moph.go.th/',
      source_created_at: nowIso,
      source_modified_at: nowIso,
      content_hash: hash,
      search_text: sText,
      embedding: formatEmbeddingForDb(emb),
      raw_metadata: {
        latest_year_be: latestYear,
        latest_total: latestParsed.rows.length,
        prev_total: prevParsed.rows.length,
        gps_swapped_fixed: latestParsed.gpsFixedCount,
      },
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    resources.push({
      id: resId,
      dataset_id: dsId,
      name: `ตารางผู้เสียชีวิตอุบัติเหตุทางถนน 77 จังหวัด (${latestYear})`,
      format: 'TABLE',
      url: latestRes.url,
      size_bytes: null,
      mimetype: 'text/csv',
      last_modified: nowIso,
      row_count: pRows.length,
      columns: Object.keys(pRows[0]),
      extracted_text: pRows.slice(0, 6).map((r) => `${r.อันดับ}. ${r.จังหวัด}: ${r.ผู้เสียชีวิตล่าสุด} ราย`).join('\n'),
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
        row_text: `${rec.จังหวัด} ${rec.province_slug} ${rec.ภาค} อุบัติเหตุทางถนน เสียชีวิต ${rec.ผู้เสียชีวิตล่าสุด} จักรยานยนต์ ${rec['สัดส่วนจักรยานยนต์ (%)']}% ${rec.อำเภอเสี่ยงสูงสุด}`,
      });
    });

    // Historical fatality rate per 100k by age group & sex
    const rateCsvRes = (ratePkg?.result?.resources || []).find((r) => String(r?.format || '').toUpperCase() === 'CSV');
    if (rateCsvRes?.url) {
      const rateText = await fetchImpl(rateCsvRes.url, { signal: AbortSignal.timeout(12_000) }).then((r) => r.text()).catch(() => '');
      const rateRows = parseSimpleCsvObjects(rateText);
      if (rateRows.length > 0) {
        const rDsId = 'bangkok:ddc:road_accident_rates_yearly';
        const rResId = `${rDsId}:res:table`;
        const rHash = crypto.createHash('sha256').update(`${rDsId}:${rateRows.length}`).digest('hex');
        const rSearch = 'อัตราผู้เสียชีวิตจากอุบัติเหตุทางถนน 3 ฐาน รายปี เพศ ช่วงอายุ 2554-2566 กรมควบคุมโรค';
        const rEmb = await generateEmbedding(rSearch);
        datasets.push({
          id: rDsId,
          external_id: 'ddc_road_accident_rates_yearly',
          province_slug: 'bangkok',
          source_id: 'bangkok_ddc_road_accidents',
          title: 'อัตราผู้เสียชีวิตจากอุบัติเหตุทางถนนรายปี จำแนกตามช่วงอายุและเพศ (3 ฐาน)',
          description: 'อัตราการเสียชีวิตจากอุบัติเหตุทางถนนต่อประชากรแสนคน ย้อนหลังรายปี จำแนกตามช่วงอายุและเพศ จากระบบบูรณาการ 3 ฐาน กรมควบคุมโรค',
          organization: 'กรมควบคุมโรค (DDC)',
          category: 'health',
          tags: ['อุบัติเหตุทางถนน', 'อัตราเสียชีวิต', '3 ฐาน', 'กรมควบคุมโรค'],
          formats: ['CSV', 'TABLE'],
          license: 'Open Government Data (กรมควบคุมโรค)',
          update_frequency: 'annual',
          source_url: 'https://opendata.ddc.moph.go.th/',
          source_created_at: nowIso,
          source_modified_at: nowIso,
          content_hash: rHash,
          search_text: rSearch,
          embedding: formatEmbeddingForDb(rEmb),
          raw_metadata: { row_count: rateRows.length },
          fetched_at: nowIso,
          updated_at: nowIso,
        });
        resources.push({
          id: rResId,
          dataset_id: rDsId,
          name: 'ตารางอัตราเสียชีวิตอุบัติเหตุทางถนนรายปี',
          format: 'TABLE',
          url: rateCsvRes.url,
          size_bytes: null,
          mimetype: 'text/csv',
          last_modified: nowIso,
          row_count: rateRows.length,
          columns: Object.keys(rateRows[0]),
          extracted_text: rateRows.slice(0, 5).map((r) => `${r.Age_group} ${r.sex} BE2566=${r.BE2566}`).join('\n'),
          content_hash: rHash,
          hydrated_at: nowIso,
        });
        rateRows.forEach((rec, i) => {
          tabularRecords.push({
            dataset_id: rDsId,
            resource_id: rResId,
            province_slug: 'bangkok',
            row_index: i + 1,
            record_data: rec,
            row_text: Object.values(rec).join(' ').slice(0, 1500),
          });
        });
      }
    }

    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults: { bangkok_ddc_road_accidents: { ok: true, count: datasets.length } },
      summary: {
        latestYear,
        latestTotal: latestParsed.rows.length,
        gpsSwappedFixed: latestParsed.gpsFixedCount,
        datasets: datasets.length,
      },
    };
  } catch (err) {
    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults: { bangkok_ddc_road_accidents: { ok: false, count: 0, error: err.message } },
    };
  }
}
