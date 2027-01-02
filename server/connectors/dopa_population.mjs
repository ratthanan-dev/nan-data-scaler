import crypto from 'node:crypto';
import JSZip from 'jszip';
import { PROVINCES } from './provinces.mjs';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

const DOPA_CKAN_URL = 'https://catalog.dopa.go.th/api/3/action/package_show?id=dopa-star';
const DOPA_PORTAL_URL = 'https://catalog.dopa.go.th/dataset/dopa-star';

function stripTags(s) {
  return String(s || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseIntTh(s) {
  const cleaned = String(s || '').replace(/,/g, '').trim();
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

/**
 * Parses HTML table rows stored inside DOPA `stat_cXX.xls`, `stat_aXX.xls`, and `stat_tXX.xls`.
 */
export function parseDopaHtmlTable(html) {
  const rows = [];
  const trMatches = String(html || '').matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi);
  for (const m of trMatches) {
    const cells = [];
    for (const c of m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)) {
      cells.push(stripTags(c[1]));
    }
    if (cells.length >= 10) rows.push(cells);
  }
  return rows;
}

function pickStatZipResources(resources = []) {
  const parsed = [];
  for (const r of resources) {
    const url = String(r?.url || '');
    const m = url.match(/stat_(\d{2})\.zip/i) || String(r?.name || '').match(/25(\d{2})/);
    if (!m || !url.toLowerCase().endsWith('.zip')) continue;
    const yy = Number(m[1]);
    if (!Number.isFinite(yy)) continue;
    parsed.push({ yy, beYear: 2500 + yy, url, name: r.name || `stat_${yy}.zip` });
  }
  parsed.sort((a, b) => b.yy - a.yy);
  const seen = new Set();
  const out = [];
  for (const p of parsed) {
    if (seen.has(p.yy)) continue;
    seen.add(p.yy);
    out.push(p);
  }
  return out;
}

/**
 * Downloads DOPA civil registration population archives (latest 2 years for YoY %),
 * parsing province totals (77 provinces) and district/subdistrict counts.
 */
export async function fetchDopaPopulationBundle(provinceSlugs = [], { fetchImpl = fetch } = {}) {
  const nowIso = new Date().toISOString();
  const datasets = [];
  const resources = [];
  const tabularRecords = [];
  const sourceResults = {};

  try {
    const pkgRes = await fetchImpl(DOPA_CKAN_URL, {
      headers: { 'User-Agent': 'ThaiGovDataHub/3.5 (dopa-population)' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!pkgRes.ok) throw new Error(`DOPA CKAN HTTP ${pkgRes.status}`);
    const pkgJson = await pkgRes.json();
    const candidates = pickStatZipResources(pkgJson?.result?.resources || []);
    if (candidates.length === 0) throw new Error('No stat_XX.zip resources found in DOPA catalog');

    const latest = candidates[0];
    const prev = candidates[1] || null;

    const downloadZip = async (url) => {
      const r = await fetchImpl(url, {
        headers: { 'User-Agent': 'ThaiGovDataHub/3.5 (dopa-population)' },
        signal: AbortSignal.timeout(25_000),
      });
      if (!r.ok) throw new Error(`DOPA ZIP HTTP ${r.status}`);
      return JSZip.loadAsync(Buffer.from(await r.arrayBuffer()));
    };

    const [latestZip, prevZip] = await Promise.all([
      downloadZip(latest.url),
      prev ? downloadZip(prev.url).catch(() => null) : Promise.resolve(null),
    ]);

    const readZipHtml = async (zip, prefix) => {
      if (!zip) return '';
      const entryName = Object.keys(zip.files).find((k) => !zip.files[k].dir && k.toLowerCase().includes(prefix.toLowerCase()));
      return entryName ? zip.files[entryName].async('string') : '';
    };

    const [cHtml, aHtml, tHtml, prevCHtml] = await Promise.all([
      readZipHtml(latestZip, 'stat_c'),
      readZipHtml(latestZip, 'stat_a'),
      readZipHtml(latestZip, 'stat_t'),
      readZipHtml(prevZip, 'stat_c'),
    ]);

    const provByCode = new Map(PROVINCES.map((p) => [String(Number(p.code)), p]));
    const prevPopByCode = new Map();
    for (const cells of parseDopaHtmlTable(prevCHtml).slice(1)) {
      const code = String(Number(cells[1]));
      if (provByCode.has(code)) {
        prevPopByCode.set(code, parseIntTh(cells[11]));
      }
    }

    const provRowsRaw = [];
    for (const cells of parseDopaHtmlTable(cHtml).slice(1)) {
      const code = String(Number(cells[1]));
      const p = provByCode.get(code);
      if (!p) continue;
      const male = parseIntTh(cells[9]);
      const female = parseIntTh(cells[10]);
      const total = parseIntTh(cells[11]) || male + female;
      const households = parseIntTh(cells[12]);
      const prevTotal = prevPopByCode.get(code) || 0;
      const yoyPct = prevTotal > 0 ? Number((((total - prevTotal) / prevTotal) * 100).toFixed(2)) : null;
      provRowsRaw.push({
        p,
        period: cells[0] || `${latest.yy}12`,
        male,
        female,
        total,
        households,
        prevTotal: prevTotal || null,
        yoyPct,
      });
    }

    provRowsRaw.sort((a, b) => b.total - a.total);
    const totalNationalPop = provRowsRaw.reduce((s, x) => s + x.total, 0);

    // Build 77-province summary dataset on bangkok
    const p77Cols = [
      'อันดับ',
      'จังหวัด',
      'province_slug',
      'ภาค',
      'ปี พ.ศ.',
      'ประชากรชาย',
      'ประชากรหญิง',
      'ประชากรทั้งหมด',
      'จำนวนบ้าน (หลังคาเรือน)',
      'ประชากรปีก่อน',
      'เปลี่ยนแปลง YoY (%)',
    ];
    const p77Rows = provRowsRaw.map((x, idx) => ({
      อันดับ: idx + 1,
      จังหวัด: x.p.name_th,
      province_slug: x.p.slug,
      ภาค: x.p.region,
      'ปี พ.ศ.': latest.beYear,
      ประชากรชาย: x.male,
      ประชากรหญิง: x.female,
      ประชากรทั้งหมด: x.total,
      'จำนวนบ้าน (หลังคาเรือน)': x.households,
      ประชากรปีก่อน: x.prevTotal ?? '—',
      'เปลี่ยนแปลง YoY (%)': x.yoyPct ?? '—',
    }));

    const p77Id = 'bangkok:dopa:population_provinces_77';
    const p77ResId = `${p77Id}:res:table`;
    const p77Hash = crypto.createHash('sha256').update(`${p77Id}:${latest.beYear}:${totalNationalPop}`).digest('hex');
    const p77Search = `สถิติจำนวนประชากร ทะเบียนราษฎร 77 จังหวัด ปี ${latest.beYear} กรมการปกครอง DOPA ประชากรชาย หญิง หลังคาเรือน ${totalNationalPop}`;
    const p77Emb = await generateEmbedding(p77Search);

    datasets.push({
      id: p77Id,
      external_id: 'dopa_population_provinces_77',
      province_slug: 'bangkok',
      source_id: 'bangkok_dopa_population',
      title: `สถิติประชากรและจำนวนบ้าน 77 จังหวัดทั่วไทย ปี พ.ศ. ${latest.beYear} (กรมการปกครอง DOPA)`,
      description: `ข้อมูลทางการจากสำนักบริหารการทะเบียน กรมการปกครอง รวมประชากรทั่วประเทศ ${totalNationalPop.toLocaleString()} คน จำแนกชาย/หญิง หลังคาเรือน และอัตราเปลี่ยนแปลง YoY เพื่อใช้คำนวณงบประมาณและจัดซื้อจัดจ้างต่อหัวประชากร`,
      organization: 'สำนักบริหารการทะเบียน กรมการปกครอง (DOPA)',
      category: 'demographics',
      tags: ['ประชากร', 'ทะเบียนราษฎร', 'DOPA', '77 จังหวัด', 'หลังคาเรือน', String(latest.beYear)],
      formats: ['XLS', 'ZIP', 'TABLE'],
      license: 'Open Government Data (กรมการปกครอง)',
      update_frequency: 'annual',
      source_url: DOPA_PORTAL_URL,
      source_created_at: nowIso,
      source_modified_at: nowIso,
      content_hash: p77Hash,
      search_text: p77Search,
      embedding: formatEmbeddingForDb(p77Emb),
      raw_metadata: { year_be: latest.beYear, prev_year_be: prev?.beYear || null, national_total: totalNationalPop },
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    resources.push({
      id: p77ResId,
      dataset_id: p77Id,
      name: `ตารางประชากร 77 จังหวัด ปี ${latest.beYear}`,
      format: 'TABLE',
      url: latest.url,
      size_bytes: null,
      mimetype: 'application/json',
      last_modified: nowIso,
      row_count: p77Rows.length,
      columns: p77Cols,
      extracted_text: p77Rows.slice(0, 8).map((r) => `${r.อันดับ}. ${r.จังหวัด}: ${r.ประชากรทั้งหมด.toLocaleString()} คน`).join('\n'),
      content_hash: p77Hash,
      hydrated_at: nowIso,
    });
    p77Rows.forEach((rec, i) => {
      tabularRecords.push({
        dataset_id: p77Id,
        resource_id: p77ResId,
        province_slug: 'bangkok',
        row_index: i + 1,
        record_data: rec,
        row_text: `${rec.จังหวัด} ${rec.province_slug} ${rec.ภาค} ประชากร ${rec.ประชากรทั้งหมด} หลังคาเรือน ${rec['จำนวนบ้าน (หลังคาเรือน)']} ปี ${latest.beYear}`,
      });
    });

    // Subdistrict lookup per district (stat_t)
    const subByDistrict = new Map();
    for (const cells of parseDopaHtmlTable(tHtml).slice(1)) {
      const pCode = String(Number(cells[1]));
      const regCode = String(cells[3] || '').trim();
      const subName = String(cells[6] || '').trim();
      const pop = parseIntTh(cells[11]);
      if (!pCode || !regCode || !subName || subName === '-') continue;
      const key = `${pCode}|${regCode}`;
      if (!subByDistrict.has(key)) subByDistrict.set(key, []);
      subByDistrict.get(key).push({ name: subName, pop });
    }

    // District rows grouped by province (stat_a)
    const distByProv = new Map();
    for (const cells of parseDopaHtmlTable(aHtml).slice(1)) {
      const pCode = String(Number(cells[1]));
      const regCode = String(cells[3] || '').trim();
      const regName = String(cells[4] || '').trim();
      if (!provByCode.has(pCode) || !regCode || regCode === '0' || !regName || regName === '-') continue;
      if (!distByProv.has(pCode)) distByProv.set(pCode, []);
      const subs = (subByDistrict.get(`${pCode}|${regCode}`) || []).sort((a, b) => b.pop - a.pop);
      distByProv.get(pCode).push({
        รหัสสำนักทะเบียน: regCode,
        อำเภอ_สำนักทะเบียน: regName,
        'ปี พ.ศ.': latest.beYear,
        ประชากรชาย: parseIntTh(cells[9]),
        ประชากรหญิง: parseIntTh(cells[10]),
        ประชากรทั้งหมด: parseIntTh(cells[11]),
        'จำนวนบ้าน (หลังคาเรือน)': parseIntTh(cells[12]),
        จำนวนตำบล_แขวง: subs.length,
        ตำบลประชากรสูงสุด: subs.slice(0, 3).map((s) => `${s.name} (${s.pop.toLocaleString()})`).join(', ') || '—',
      });
    }

    const wantedSet = new Set(
      Array.isArray(provinceSlugs) && provinceSlugs.length > 0
        ? provinceSlugs
        : PROVINCES.map((p) => p.slug)
    );
    const dCols = [
      'รหัสสำนักทะเบียน',
      'อำเภอ/สำนักทะเบียน',
      'ปี พ.ศ.',
      'ประชากรชาย',
      'ประชากรหญิง',
      'ประชากรทั้งหมด',
      'จำนวนบ้าน (หลังคาเรือน)',
      'จำนวนตำบล/แขวง',
      'ตำบลประชากรสูงสุด',
    ];

    for (const p of PROVINCES) {
      if (!wantedSet.has(p.slug)) continue;
      const pCode = String(Number(p.code));
      const dRaw = (distByProv.get(pCode) || []).sort((a, b) => b.ประชากรทั้งหมด - a.ประชากรทั้งหมด);
      if (dRaw.length === 0) continue;
      const dRows = dRaw.map((x) => ({
        รหัสสำนักทะเบียน: x.รหัสสำนักทะเบียน,
        'อำเภอ/สำนักทะเบียน': x.อำเภอ_สำนักทะเบียน,
        'ปี พ.ศ.': x['ปี พ.ศ.'],
        ประชากรชาย: x.ประชากรชาย,
        ประชากรหญิง: x.ประชากรหญิง,
        ประชากรทั้งหมด: x.ประชากรทั้งหมด,
        'จำนวนบ้าน (หลังคาเรือน)': x['จำนวนบ้าน (หลังคาเรือน)'],
        'จำนวนตำบล/แขวง': x.จำนวนตำบล_แขวง,
        ตำบลประชากรสูงสุด: x.ตำบลประชากรสูงสุด,
      }));
      const dsId = `${p.slug}:dopa:population_districts`;
      const resId = `${dsId}:res:table`;
      const hash = crypto.createHash('sha256').update(`${dsId}:${latest.beYear}:${dRows.length}`).digest('hex');
      const sText = `ประชากรรายอำเภอและตำบล ${p.name_th} ปี ${latest.beYear} DOPA ${dRows.slice(0, 15).map((r) => r['อำเภอ/สำนักทะเบียน']).join(' ')}`;
      const emb = await generateEmbedding(sText);

      datasets.push({
        id: dsId,
        external_id: `dopa_pop_districts_${p.code}`,
        province_slug: p.slug,
        source_id: `${p.slug}_dopa_population`,
        title: `ประชากรรายอำเภอ/สำนักทะเบียนและตำบล ${p.slug === 'bangkok' ? p.name_th : `จังหวัด${p.name_th}`} (ปี ${latest.beYear})`,
        description: `สถิติประชากรแยกตามอำเภอ/เขต/เทศบาล (${dRows.length} สำนักทะเบียน) พร้อมจำนวนหลังคาเรือนและตำบลประชากรสูงสุดจากกรมการปกครอง DOPA`,
        organization: 'สำนักบริหารการทะเบียน กรมการปกครอง (DOPA)',
        category: 'demographics',
        tags: ['ประชากร', 'รายอำเภอ', 'ตำบล', 'DOPA', p.name_th, String(latest.beYear)],
        formats: ['XLS', 'ZIP', 'TABLE'],
        license: 'Open Government Data (กรมการปกครอง)',
        update_frequency: 'annual',
        source_url: DOPA_PORTAL_URL,
        source_created_at: nowIso,
        source_modified_at: nowIso,
        content_hash: hash,
        search_text: sText.slice(0, 4000),
        embedding: formatEmbeddingForDb(emb),
        raw_metadata: { year_be: latest.beYear, district_rows: dRows.length },
        fetched_at: nowIso,
        updated_at: nowIso,
      });
      resources.push({
        id: resId,
        dataset_id: dsId,
        name: `ตารางประชากรรายอำเภอ ${p.name_th} ปี ${latest.beYear}`,
        format: 'TABLE',
        url: latest.url,
        size_bytes: null,
        mimetype: 'application/json',
        last_modified: nowIso,
        row_count: dRows.length,
        columns: dCols,
        extracted_text: dRows.slice(0, 6).map((r) => `${r['อำเภอ/สำนักทะเบียน']}: ${r.ประชากรทั้งหมด.toLocaleString()} คน`).join('\n'),
        content_hash: hash,
        hydrated_at: nowIso,
      });
      dRows.forEach((rec, i) => {
        tabularRecords.push({
          dataset_id: dsId,
          resource_id: resId,
          province_slug: p.slug,
          row_index: i + 1,
          record_data: rec,
          row_text: `${p.name_th} ${rec['อำเภอ/สำนักทะเบียน']} ประชากร ${rec.ประชากรทั้งหมด} ตำบล ${rec.ตำบลประชากรสูงสุด}`.slice(0, 1500),
        });
      });

      sourceResults[`${p.slug}_dopa_population`] = { ok: true, count: dRows.length };
    }
    if (sourceResults.bangkok_dopa_population) {
      sourceResults.bangkok_dopa_population.count += 1;
    } else {
      sourceResults.bangkok_dopa_population = { ok: true, count: 1 };
    }

    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults,
      summary: { yearBe: latest.beYear, provinces: p77Rows.length, nationalTotal: totalNationalPop },
    };
  } catch (err) {
    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults: {
        bangkok_dopa_population: { ok: false, count: 0, error: err.message },
      },
    };
  }
}
