import { PROVINCES } from '../connectors/provinces.mjs';
import {
  getHubStats as defaultGetHubStats,
  listDatasets as defaultListDatasets,
  listNews as defaultListNews,
  listEnvironmentReadings as defaultListEnvironmentReadings,
  queryTabularRecords as defaultQueryTabularRecords,
} from './db.mjs';
import { parseNumericValue } from './analytics.mjs';

const DBD_API_BASE = 'https://openapi.dbd.go.th/api/v1/juristic_person';

function createSimpleTtlCache(ttlMs, maxEntries) {
  const map = new Map();
  return {
    get(key) {
      const hit = map.get(key);
      if (!hit) return undefined;
      if (hit.expiresAt <= Date.now()) {
        map.delete(key);
        return undefined;
      }
      return hit.value;
    },
    set(key, value) {
      if (map.size >= maxEntries) {
        const oldest = map.keys().next().value;
        if (oldest !== undefined) map.delete(oldest);
      }
      map.set(key, { value, expiresAt: Date.now() + ttlMs });
    },
  };
}

const dbdCache = createSimpleTtlCache(24 * 60 * 60 * 1000, 500);
const profileCache = createSimpleTtlCache(2 * 60 * 1000, 150);

/**
 * Strips Thai legal suffixes/prefixes so cross-dataset matching succeeds reliably.
 */
export function normalizeEntityName(raw) {
  const original = String(raw || '').trim();
  const normalized = original
    .replace(/\(มหาชน\)/g, ' ')
    .replace(/บริษัท/g, ' ')
    .replace(/ห้างหุ้นส่วนจำกัด|ห้างหุ้นส่วนสามัญนิติบุคคล|ห้างหุ้นส่วน/g, ' ')
    .replace(/\b(?:บมจ\.|บจก\.|หจก\.)/g, ' ')
    .replace(/จำกัด/g, ' ')
    .replace(/^(?:จังหวัด|จ\.)/g, ' ')
    .replace(/[()[\]{}"']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return normalized || original;
}

export function findProvinceEntity(query) {
  const clean = String(query || '').trim().toLowerCase();
  if (!clean) return null;
  const bare = clean.replace(/^(?:จังหวัด|จ\.)/g, '').trim();
  if (clean === 'กทม' || clean === 'กทม.' || clean === 'bkk') {
    return PROVINCES.find((p) => p.slug === 'bangkok') || null;
  }
  return (
    PROVINCES.find(
      (p) =>
        p.slug === clean ||
        p.name_th.toLowerCase() === clean ||
        p.name_th.toLowerCase() === bare ||
        p.name_en.toLowerCase() === clean
    ) || null
  );
}

export function detectEntityType(query, hint = 'auto') {
  const cleanHint = String(hint || 'auto').trim().toLowerCase();
  if (['province', 'agency', 'contractor'].includes(cleanHint)) return cleanHint;
  const raw = String(query || '').trim();
  if (/^\d{13}$/.test(raw)) return 'contractor';
  if (findProvinceEntity(raw)) return 'province';
  if (/บริษัท|ห้างหุ้นส่วน|หจก\.|บจก\.|บมจ\.|จำกัด|คอร์ปอเรชั่น|เอ็นจิเนียริ่ง|ก่อสร้าง|เทรดดิ้ง|คอนสตรัคชั่น|อินเตอร์เนชั่นแนล/i.test(raw)) {
    return 'contractor';
  }
  if (/กรม|กระทรวง|สำนักงาน|สำนัก|เทศบาล|อบจ\.|อบต\.|องค์การ|มหาวิทยาลัย|โรงพยาบาล|จังหวัด|ศูนย์|กอง|สถาบัน|การไฟฟ้า|การประปา|รพ\./.test(raw)) {
    return 'agency';
  }
  return 'agency';
}

function parseDbdAddress(addrObj) {
  if (!addrObj || typeof addrObj !== 'object') return '';
  const a = addrObj['cr:AddressType'] || addrObj;
  const parts = [
    a['cd:Address'],
    a['cd:Building'] ? `อาคาร${a['cd:Building']}` : '',
    a['cd:Floor'] ? `ชั้น ${a['cd:Floor']}` : '',
    a['cd:Moo'] ? `หมู่ ${a['cd:Moo']}` : '',
    a['cd:Soi'] ? `ซอย${a['cd:Soi']}` : '',
    a['cd:Road'] ? `ถนน${a['cd:Road']}` : '',
    a['cd:CitySubDivision']?.['cr:CitySubDivisionTextTH'],
    a['cd:City']?.['cr:CityTextTH'],
    a['cd:CountrySubDivision']?.['cr:CountrySubDivisionTextTH'],
  ]
    .map((x) => String(x || '').trim())
    .filter(Boolean);
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

export function normalizeDbdApiPayload(payload) {
  const item = payload?.data?.[0]?.['cd:OrganizationJuristicPerson'];
  if (!item || typeof item !== 'object') return null;
  const objNode = item['cd:OrganizationJuristicObjective']?.['td:JuristicObjective'];
  const objective = Array.isArray(objNode) ? objNode[0] : objNode;
  const rawDate = String(item['cd:OrganizationJuristicRegisterDate'] || '').trim();
  const formattedDate = /^\d{8}$/.test(rawDate)
    ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`
    : rawDate;
  const addrNode = item['cd:OrganizationJuristicAddress']?.['cr:AddressType'] || {};
  return {
    juristic_id: String(item['cd:OrganizationJuristicID'] || '').trim(),
    name_th: String(item['cd:OrganizationJuristicNameTH'] || '').trim(),
    name_en: String(item['cd:OrganizationJuristicNameEN'] || '').trim(),
    juristic_type: String(item['cd:OrganizationJuristicType'] || '').trim(),
    register_date: formattedDate,
    status: String(item['cd:OrganizationJuristicStatus'] || '').trim(),
    register_capital_thb: parseNumericValue(item['cd:OrganizationJuristicRegisterCapital']),
    paid_up_capital_thb: parseNumericValue(item['cd:OrganizationJuristicPaidUpCapital']),
    objective_code: String(objective?.['td:JuristicObjectiveCode'] || '').trim(),
    objective_th: String(objective?.['td:JuristicObjectiveTextTH'] || '').trim(),
    address: parseDbdAddress(item['cd:OrganizationJuristicAddress']),
    province_th: String(addrNode?.['cd:CountrySubDivision']?.['cr:CountrySubDivisionTextTH'] || '').trim(),
    source_url: 'https://datawarehouse.dbd.go.th/',
  };
}

/**
 * Live lookup of a Thai juristic person from DBD Open API (no API key required).
 * Cached for 24 hours; returns null gracefully if unreachable or invalid tax ID.
 */
export async function lookupDbdJuristicPerson(taxId, { fetchImpl = fetch } = {}) {
  const cleanId = String(taxId || '').replace(/\D/g, '').trim();
  if (!/^\d{13}$/.test(cleanId)) return null;
  const cached = dbdCache.get(cleanId);
  if (cached !== undefined) return cached;

  try {
    const res = await fetchImpl(`${DBD_API_BASE}/${cleanId}`, {
      headers: {
        'User-Agent': 'ThaiGovDataHub/3.5 (entity-linker)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      dbdCache.set(cleanId, null);
      return null;
    }
    const json = await res.json();
    const parsed = normalizeDbdApiPayload(json);
    dbdCache.set(cleanId, parsed);
    return parsed;
  } catch {
    return null;
  }
}

async function safeQueryRows(queryFn, datasetId, q, limit, province = 'all') {
  try {
    const res = await queryFn({ datasetId, q, limit, province });
    return res?.items || [];
  } catch {
    return [];
  }
}

/**
 * Searches cross-dataset entities (provinces, government agencies, and contractors/suppliers).
 * Returns curated top featured entities when query is empty.
 */
export async function searchEntities({ q = '', type = 'all', province = 'all', limit = 20 } = {}, deps = {}) {
  const { queryTabularRecords = defaultQueryTabularRecords } = deps;
  const cleanQ = String(q || '').trim();
  const coreQ = normalizeEntityName(cleanQ);
  const safeType = ['all', 'province', 'agency', 'contractor'].includes(type) ? type : 'all';
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 50));
  const cleanProv = province && province !== 'all' ? String(province).trim().toLowerCase() : 'all';

  const items = [];
  const seen = new Set();
  const push = (it) => {
    if (!it?.name) return;
    const key = `${it.type}:${normalizeEntityName(it.name).toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    items.push(it);
  };

  if (safeType === 'all' || safeType === 'province') {
    const matchingProvs = cleanQ
      ? PROVINCES.filter((p) => {
          const ql = cleanQ.toLowerCase();
          return (
            p.slug.includes(ql) ||
            p.name_th.includes(cleanQ.replace(/^(?:จังหวัด|จ\.)/, '').trim()) ||
            p.name_en.toLowerCase().includes(ql)
          );
        })
      : PROVINCES.filter((p) => ['bangkok', 'chiangmai', 'nan', 'khonkaen', 'chonburi', 'phuket', 'songkhla'].includes(p.slug));
    for (const p of matchingProvs.slice(0, 8)) {
      push({
        type: 'province',
        id: p.slug,
        name: p.slug === 'bangkok' ? p.name_th : `จังหวัด${p.name_th}`,
        subtitle: `${p.region} · ${p.district_count} อำเภอ/เขต`,
        province_slug: p.slug,
        sources: ['e-GP', 'งบประมาณ 2570', 'DOPA', 'MOTS', 'สตง./ป.ป.ช.'],
      });
    }
  }

  const tasks = [];
  const searchTerm = coreQ || '';

  if (safeType === 'all' || safeType === 'contractor') {
    tasks.push(
      safeQueryRows(queryTabularRecords, 'bangkok:egp:top_contractors', searchTerm, cleanQ ? 12 : 6).then((rows) => {
        for (const r of rows) {
          const d = r.record_data || {};
          const name = String(d['ชื่อคู่สัญญา'] || '').trim();
          const taxId = String(d['เลขประจำตัวผู้เสียภาษี'] || '').replace(/\D/g, '');
          push({
            type: 'contractor',
            id: taxId || name,
            name,
            tax_id: taxId.length === 13 ? taxId : undefined,
            subtitle: `e-GP อันดับ #${d['อันดับ'] ?? '—'} · ${d['จำนวนสัญญา'] ?? 0} สัญญา · ${d['มูลค่าสัญญารวม (ล้านบาท)'] ?? 0} ล้านบาท`,
            value_million_thb: parseNumericValue(d['มูลค่าสัญญารวม (ล้านบาท)']),
            sources: ['e-GP', ...(taxId.length === 13 ? ['DBD'] : [])],
          });
        }
      }),
      safeQueryRows(queryTabularRecords, 'bangkok:ocp:bma_procurement_top_suppliers', searchTerm, cleanQ ? 8 : 4).then((rows) => {
        for (const r of rows) {
          const d = r.record_data || {};
          const name = String(d['ชื่อผู้รับจ้าง/ผู้ขาย'] || '').trim();
          const taxId = String(d['เลขทะเบียนนิติบุคคล/รหัส'] || '').replace(/\D/g, '');
          push({
            type: 'contractor',
            id: taxId || name,
            name,
            tax_id: taxId.length === 13 ? taxId : undefined,
            subtitle: `กทม. OCDS · ${d['จำนวนงานที่ชนะประมูล'] ?? 0} งาน · ${d['มูลค่าที่ได้รับรวม (ล้านบาท)'] ?? 0} ล้านบาท`,
            value_million_thb: parseNumericValue(d['มูลค่าที่ได้รับรวม (ล้านบาท)']),
            sources: ['กทม. OCDS'],
          });
        }
      })
    );
  }

  if (safeType === 'all' || safeType === 'agency') {
    tasks.push(
      safeQueryRows(queryTabularRecords, 'bangkok:egp:top_agencies', searchTerm, cleanQ ? 12 : 6).then((rows) => {
        for (const r of rows) {
          const d = r.record_data || {};
          push({
            type: 'agency',
            id: String(d['ชื่อหน่วยงาน'] || '').trim(),
            name: String(d['ชื่อหน่วยงาน'] || '').trim(),
            subtitle: `e-GP อันดับ #${d['อันดับ'] ?? '—'} · ${d['จังหวัดหลัก'] || ''} · ${d['มูลค่าสัญญารวม (ล้านบาท)'] ?? 0} ล้านบาท`,
            value_million_thb: parseNumericValue(d['มูลค่าสัญญารวม (ล้านบาท)']),
            sources: ['e-GP', 'งบประมาณ 2570'],
          });
        }
      }),
      safeQueryRows(queryTabularRecords, 'bangkok:wevis:budget_2570_agencies', searchTerm, cleanQ ? 8 : 4).then((rows) => {
        for (const r of rows) {
          const d = r.record_data || {};
          push({
            type: 'agency',
            id: String(d['หน่วยรับงบประมาณ'] || '').trim(),
            name: String(d['หน่วยรับงบประมาณ'] || '').trim(),
            subtitle: `${d['กระทรวง'] || ''} · งบปี 2570 ${d['งบปี 2570 (ล้านบาท)'] ?? 0} ล้านบาท`,
            value_million_thb: parseNumericValue(d['งบปี 2570 (ล้านบาท)']),
            sources: ['งบประมาณ 2570'],
          });
        }
      }),
      safeQueryRows(queryTabularRecords, 'bangkok:ocp:bma_procurement_agencies', searchTerm, cleanQ ? 6 : 3).then((rows) => {
        for (const r of rows) {
          const d = r.record_data || {};
          push({
            type: 'agency',
            id: String(d['หน่วยงาน กทม.'] || '').trim(),
            name: String(d['หน่วยงาน กทม.'] || '').trim(),
            subtitle: `กทม. OCDS · ${d['จำนวนสัญญา'] ?? 0} สัญญา · ${d['มูลค่าสัญญารวม (ล้านบาท)'] ?? 0} ล้านบาท`,
            value_million_thb: parseNumericValue(d['มูลค่าสัญญารวม (ล้านบาท)']),
            sources: ['กทม. OCDS'],
          });
        }
      })
    );
  }

  if (cleanProv !== 'all') {
    tasks.push(
      safeQueryRows(queryTabularRecords, `${cleanProv}:egp:agencies_and_contractors`, searchTerm, 12, cleanProv).then((rows) => {
        for (const r of rows) {
          const d = r.record_data || {};
          const grp = String(d['กลุ่ม'] || '');
          const inferredType = grp.includes('ผู้รับจ้าง') || grp.includes('คู่สัญญา') ? 'contractor' : 'agency';
          if (safeType !== 'all' && safeType !== inferredType) continue;
          const taxMatch = String(d['รายละเอียดเพิ่มเติม'] || '').match(/(\d{13})/);
          push({
            type: inferredType,
            id: taxMatch?.[1] || String(d['ชื่อหน่วยงาน/คู่สัญญา'] || '').trim(),
            name: String(d['ชื่อหน่วยงาน/คู่สัญญา'] || '').trim(),
            tax_id: taxMatch?.[1],
            province_slug: cleanProv,
            subtitle: `${grp} · ${d['จำนวนสัญญา'] ?? 0} สัญญา · ${d['มูลค่าสัญญารวม (ล้านบาท)'] ?? 0} ล้านบาท`,
            value_million_thb: parseNumericValue(d['มูลค่าสัญญารวม (ล้านบาท)']),
            sources: ['e-GP'],
          });
        }
      })
    );
  }

  await Promise.all(tasks);

  return {
    query: cleanQ,
    type: safeType,
    province: cleanProv,
    count: Math.min(items.length, safeLimit),
    items: items.slice(0, safeLimit),
  };
}

/**
 * Builds a unified cross-dataset Entity Profile joining e-GP, National Budget FY 2570, BMA OCDS,
 * DOPA Population, DBD Juristic Persons, MOPH HDC Health, MOE Education, DDC Road Safety,
 * SAO/NACC Oversight, 3 Thai Court Systems, Royal Gazette/Laws, and official news.
 */
export async function getEntityProfile(
  { type = 'auto', query = '', taxId = '', province = 'all', liveDbd = true } = {},
  deps = {}
) {
  const {
    getHubStats = defaultGetHubStats,
    listDatasets = defaultListDatasets,
    listNews = defaultListNews,
    listEnvironmentReadings = defaultListEnvironmentReadings,
    queryTabularRecords = defaultQueryTabularRecords,
    fetchImpl = fetch,
  } = deps;

  const rawQuery = String(query || '').trim();
  const cleanTaxId = String(taxId || (/^\d{13}$/.test(rawQuery) ? rawQuery : '')).replace(/\D/g, '');
  const resolvedType = detectEntityType(cleanTaxId && !rawQuery ? cleanTaxId : rawQuery, type);
  const coreQuery = normalizeEntityName(rawQuery || cleanTaxId);

  const cacheKey = JSON.stringify([resolvedType, coreQuery.toLowerCase(), cleanTaxId, province, liveDbd]);
  const cached = profileCache.get(cacheKey);
  if (cached) return cached;

  const datasetIds = new Set();
  const disclaimers = [];
  const track = (id, rows) => {
    if (rows && rows.length > 0) datasetIds.add(id);
    return rows || [];
  };

  let entity = {
    type: resolvedType,
    name: rawQuery || cleanTaxId,
    normalized_name: coreQuery,
    tax_id: cleanTaxId.length === 13 ? cleanTaxId : null,
    province_slug: province !== 'all' ? province : null,
  };
  let summary = {};
  let sections = {};

  if (resolvedType === 'province') {
    const provObj = findProvinceEntity(rawQuery) || findProvinceEntity(province);
    if (!provObj) {
      return null;
    }
    const slug = provObj.slug;
    entity = {
      type: 'province',
      name: slug === 'bangkok' ? provObj.name_th : `จังหวัด${provObj.name_th}`,
      name_th: provObj.name_th,
      name_en: provObj.name_en,
      code: provObj.code,
      region: provObj.region,
      district_count: provObj.district_count,
      province_slug: slug,
      tax_id: null,
    };

    const [
      stats,
      egpSumRows,
      egpTopContracts,
      egpAgCo,
      egpSingleBidder,
      egpMonthly,
      budgetRows,
      dopaProvRows,
      dopaDistRows,
      saoReports,
      saoEntities,
      naccItems,
      tourismRows,
      traffyRows,
      healthRows,
      eduRows,
      roadRows,
      envReadings,
      newsItems,
      bmaAgencies,
    ] = await Promise.all([
      getHubStats(slug).catch(() => null),
      safeQueryRows(queryTabularRecords, 'bangkok:egp:provinces_summary', provObj.name_th, 5),
      safeQueryRows(queryTabularRecords, `${slug}:egp:top_contracts`, '', 20, slug),
      safeQueryRows(queryTabularRecords, `${slug}:egp:agencies_and_contractors`, '', 30, slug),
      safeQueryRows(queryTabularRecords, 'bangkok:egp:single_bidder_ebidding', provObj.name_th, 15),
      safeQueryRows(queryTabularRecords, 'bangkok:egp:provinces_monthly_timeseries', provObj.name_th, 24),
      safeQueryRows(queryTabularRecords, 'bangkok:wevis:budget_2570_provinces', provObj.name_th, 5),
      safeQueryRows(queryTabularRecords, 'bangkok:dopa:population_provinces_77', provObj.name_th, 5),
      safeQueryRows(queryTabularRecords, `${slug}:dopa:population_districts`, '', 60, slug),
      safeQueryRows(queryTabularRecords, `${slug}:sao:audit_reports`, '', 12, slug),
      safeQueryRows(queryTabularRecords, `${slug}:sao:audited_entities`, '', 15, slug),
      safeQueryRows(queryTabularRecords, `${slug}:nacc:cases_and_ita`, '', 12, slug),
      safeQueryRows(queryTabularRecords, 'bangkok:mots:tourism_77_provinces_summary', provObj.name_th, 5),
      safeQueryRows(queryTabularRecords, 'bangkok:traffy:national_province_stats', provObj.name_th, 5),
      safeQueryRows(queryTabularRecords, 'bangkok:moph:hdc_provinces_summary', provObj.name_th, 5),
      safeQueryRows(queryTabularRecords, 'bangkok:moe:education_provinces_77', provObj.name_th, 5),
      safeQueryRows(queryTabularRecords, 'bangkok:ddc:road_accidents_provinces_77', provObj.name_th, 5),
      listEnvironmentReadings({ province: slug, metricType: 'all' }).catch(() => []),
      listNews({ province: slug, limit: 8 }).catch(() => []),
      slug === 'bangkok'
        ? safeQueryRows(queryTabularRecords, 'bangkok:ocp:bma_procurement_agencies', '', 12)
        : Promise.resolve([]),
    ]);

    const pickProvRow = (rows) =>
      rows.find((r) => r.record_data?.province_slug === slug)?.record_data || rows[0]?.record_data || null;

    const egpSum = pickProvRow(track('bangkok:egp:provinces_summary', egpSumRows));
    const budget = pickProvRow(track('bangkok:wevis:budget_2570_provinces', budgetRows));
    const dopaPop = pickProvRow(track('bangkok:dopa:population_provinces_77', dopaProvRows));
    const tourism = pickProvRow(track('bangkok:mots:tourism_77_provinces_summary', tourismRows));
    const traffy = pickProvRow(track('bangkok:traffy:national_province_stats', traffyRows));
    const health = pickProvRow(track('bangkok:moph:hdc_provinces_summary', healthRows));
    const education = pickProvRow(track('bangkok:moe:education_provinces_77', eduRows));
    const roadSafety = pickProvRow(track('bangkok:ddc:road_accidents_provinces_77', roadRows));

    track(`${slug}:egp:top_contracts`, egpTopContracts);
    track(`${slug}:egp:agencies_and_contractors`, egpAgCo);
    track('bangkok:egp:single_bidder_ebidding', egpSingleBidder);
    track('bangkok:egp:provinces_monthly_timeseries', egpMonthly);
    track(`${slug}:dopa:population_districts`, dopaDistRows);
    track(`${slug}:sao:audit_reports`, saoReports);
    track(`${slug}:sao:audited_entities`, saoEntities);
    track(`${slug}:nacc:cases_and_ita`, naccItems);
    if (slug === 'bangkok') track('bangkok:ocp:bma_procurement_agencies', bmaAgencies);

    const pop = parseNumericValue(dopaPop?.['ประชากรทั้งหมด'] ?? dopaPop?.['จำนวนประชากรทั้งหมด']);
    const egpM = parseNumericValue(egpSum?.['มูลค่าสัญญารวม (ล้านบาท)']);
    const budgetM = parseNumericValue(budget?.['งบที่ระบุจังหวัด ปี 2570 (ล้านบาท)']);
    const tourRevM = parseNumericValue(tourism?.['รายได้รวม 2568 (ล้านบาท)']);
    const roadDeaths = parseNumericValue(roadSafety?.['ผู้เสียชีวิตล่าสุด']);

    const airMax = (envReadings || [])
      .filter((r) => r.metric_type === 'air_quality' || r.metric_type === 'air_quality_model')
      .reduce((m, r) => Math.max(m, parseNumericValue(r.primary_value) ?? -Infinity), -Infinity);
    const hotspots = (envReadings || [])
      .filter((r) => r.metric_type === 'hotspot')
      .reduce((s, r) => s + (parseNumericValue(r.primary_value) ?? 0), 0);

    summary = {
      datasets_count: stats?.datasets_count ?? null,
      population: pop,
      egp_contracts: parseNumericValue(egpSum?.['จำนวนสัญญา']),
      egp_total_million_thb: egpM,
      egp_single_bidder_projects: parseNumericValue(egpSum?.['e-bidding ผู้เสนอราคารายเดียว (โครงการ)']),
      egp_per_capita_thb: pop && egpM !== null ? Number(((egpM * 1_000_000) / pop).toFixed(2)) : null,
      budget_2570_million_thb: budgetM,
      budget_per_capita_thb: pop && budgetM !== null ? Number(((budgetM * 1_000_000) / pop).toFixed(2)) : null,
      tourism_revenue_2568_million_thb: tourRevM,
      tourism_per_capita_thb: pop && tourRevM !== null ? Number(((tourRevM * 1_000_000) / pop).toFixed(2)) : null,
      road_deaths: roadDeaths,
      road_deaths_per_100k:
        parseNumericValue(roadSafety?.['อัตราเสียชีวิตต่อแสนประชากร']) ??
        (pop && roadDeaths !== null ? Number(((roadDeaths / pop) * 100_000).toFixed(2)) : null),
      pm25_max: Number.isFinite(airMax) ? Number(airMax.toFixed(1)) : null,
      hotspots_24h: hotspots,
      oversight_items_count: saoReports.length + naccItems.length,
    };

    sections = {
      egp_summary: egpSum,
      egp_monthly: egpMonthly.map((r) => r.record_data),
      egp_contracts: egpTopContracts.map((r) => r.record_data),
      egp_agencies_and_contractors: egpAgCo.map((r) => r.record_data),
      single_bidder: egpSingleBidder.map((r) => r.record_data),
      budget_2570: budget,
      bma_ocds_agencies: bmaAgencies.map((r) => r.record_data),
      population: dopaPop,
      population_districts: dopaDistRows.map((r) => r.record_data),
      tourism,
      traffy,
      health,
      education,
      road_safety: roadSafety,
      sao_reports: saoReports.map((r) => r.record_data),
      sao_entities: saoEntities.map((r) => r.record_data),
      nacc_items: naccItems.map((r) => r.record_data),
      news: newsItems,
    };

    if (egpSingleBidder.length > 0) {
      disclaimers.push('ข้อมูล e-bidding ผู้เสนอราคารายเดียวเป็นตัวชี้วัดระดับการแข่งขันเชิงสถิติจากข้อมูลเปิดกรมบัญชีกลาง มิได้หมายความหรือกล่าวหาว่ามีการทุจริต');
    }
    if (naccItems.length > 0) {
      disclaimers.push('การชี้มูลของ ป.ป.ช. ยังไม่ถือเป็นที่สุด ผู้ถูกกล่าวหายังเป็นผู้บริสุทธิ์จนกว่าศาลจะมีคำพิพากษาถึงที่สุด');
    }
  } else if (resolvedType === 'contractor') {
    const qTerm = coreQuery || cleanTaxId;
    const [
      egpTopCoRows,
      egpNatContracts,
      egpSingleBidder,
      bmaSupRows,
      bmaContractRows,
      dbdRegistryRows,
      supremeRows,
      adminCourtRows,
      lawCatARows,
      lawLatestRows,
      newsItems,
      provEgpRows,
    ] = await Promise.all([
      safeQueryRows(queryTabularRecords, 'bangkok:egp:top_contractors', cleanTaxId || qTerm, 10),
      safeQueryRows(queryTabularRecords, 'bangkok:egp:national_top_contracts', qTerm, 20),
      safeQueryRows(queryTabularRecords, 'bangkok:egp:single_bidder_ebidding', qTerm, 15),
      safeQueryRows(queryTabularRecords, 'bangkok:ocp:bma_procurement_top_suppliers', cleanTaxId || qTerm, 10),
      safeQueryRows(queryTabularRecords, 'bangkok:ocp:bma_procurement_contracts', qTerm, 15),
      safeQueryRows(queryTabularRecords, 'bangkok:dbd:egp_contractors_registry', cleanTaxId || qTerm, 5),
      safeQueryRows(queryTabularRecords, 'bangkok:supreme_court:landmark_decisions', qTerm, 8),
      safeQueryRows(queryTabularRecords, 'bangkok:admincourt:case_lessons', qTerm, 8),
      safeQueryRows(queryTabularRecords, 'bangkok:openlaw:ratchakitcha_2026_laws', qTerm, 8),
      safeQueryRows(queryTabularRecords, 'bangkok:openlaw:ratchakitcha_latest', qTerm, 8),
      listNews({ province: 'all', q: qTerm, limit: 8 }).catch(() => []),
      province && province !== 'all'
        ? safeQueryRows(queryTabularRecords, `${province}:egp:top_contracts`, qTerm, 15, province)
        : Promise.resolve([]),
    ]);

    track('bangkok:egp:top_contractors', egpTopCoRows);
    track('bangkok:egp:national_top_contracts', egpNatContracts);
    track('bangkok:egp:single_bidder_ebidding', egpSingleBidder);
    track('bangkok:ocp:bma_procurement_top_suppliers', bmaSupRows);
    track('bangkok:ocp:bma_procurement_contracts', bmaContractRows);
    track('bangkok:dbd:egp_contractors_registry', dbdRegistryRows);
    track('bangkok:supreme_court:landmark_decisions', supremeRows);
    track('bangkok:admincourt:case_lessons', adminCourtRows);
    track('bangkok:openlaw:ratchakitcha_2026_laws', lawCatARows);
    track('bangkok:openlaw:ratchakitcha_latest', lawLatestRows);
    if (province !== 'all') track(`${province}:egp:top_contracts`, provEgpRows);

    const topCo = egpTopCoRows[0]?.record_data || null;
    const bmaSup = bmaSupRows[0]?.record_data || null;
    const dbdRow = dbdRegistryRows[0]?.record_data || null;

    const inferredTaxId =
      cleanTaxId ||
      String(topCo?.['เลขประจำตัวผู้เสียภาษี'] || '').replace(/\D/g, '') ||
      String(bmaSup?.['เลขทะเบียนนิติบุคคล/รหัส'] || '').replace(/\D/g, '') ||
      String(dbdRow?.['เลขทะเบียนนิติบุคคล'] || '').replace(/\D/g, '');

    let dbdProfile = dbdRow
      ? {
          juristic_id: String(dbdRow['เลขทะเบียนนิติบุคคล'] || ''),
          name_th: String(dbdRow['ชื่อนิติบุคคล'] || ''),
          name_en: String(dbdRow['ชื่อภาษาอังกฤษ'] || ''),
          juristic_type: String(dbdRow['ประเภทนิติบุคคล'] || ''),
          register_date: String(dbdRow['วันที่จดทะเบียน'] || ''),
          status: String(dbdRow['สถานะกิจการ'] || ''),
          register_capital_thb: parseNumericValue(dbdRow['ทุนจดทะเบียน (บาท)']),
          paid_up_capital_thb: parseNumericValue(dbdRow['ทุนชำระแล้ว (บาท)']),
          objective_th: String(dbdRow['วัตถุประสงค์ธุรกิจ'] || ''),
          address: String(dbdRow['ที่อยู่สำนักงานใหญ่'] || ''),
          source_url: 'https://datawarehouse.dbd.go.th/',
        }
      : null;

    if (!dbdProfile && liveDbd && /^\d{13}$/.test(inferredTaxId)) {
      dbdProfile = await lookupDbdJuristicPerson(inferredTaxId, { fetchImpl });
    }

    const displayName =
      topCo?.['ชื่อคู่สัญญา'] ||
      bmaSup?.['ชื่อผู้รับจ้าง/ผู้ขาย'] ||
      dbdProfile?.name_th ||
      rawQuery ||
      inferredTaxId;

    entity = {
      type: 'contractor',
      name: displayName,
      normalized_name: coreQuery,
      tax_id: /^\d{13}$/.test(inferredTaxId) ? inferredTaxId : null,
      province_slug: province !== 'all' ? province : null,
    };

    const allContracts = [...egpNatContracts.map((r) => r.record_data), ...provEgpRows.map((r) => r.record_data)];
    const egpTotalM =
      parseNumericValue(topCo?.['มูลค่าสัญญารวม (ล้านบาท)']) ??
      (allContracts.length > 0
        ? Number((allContracts.reduce((s, c) => s + (parseNumericValue(c['มูลค่าสัญญา (บาท)']) || 0), 0) / 1e6).toFixed(2))
        : 0);
    const sbTotalM =
      egpSingleBidder.length > 0
        ? Number((egpSingleBidder.reduce((s, r) => s + (parseNumericValue(r.record_data?.['มูลค่าสัญญา (บาท)']) || 0), 0) / 1e6).toFixed(2))
        : 0;
    const bmaTotalM = parseNumericValue(bmaSup?.['มูลค่าที่ได้รับรวม (ล้านบาท)']) ?? 0;
    const regCap = dbdProfile?.register_capital_thb;

    const oversightMentions = (newsItems || []).filter((n) => /ป\.?ป\.?ช\.?|สตง\.?|ทุจริต/.test(n.title || ''));
    const courtItems = [
      ...supremeRows.map((r) => ({ court: 'ศาลฎีกา', ...r.record_data })),
      ...adminCourtRows.map((r) => ({ court: 'ศาลปกครอง', ...r.record_data })),
    ];
    const lawItems = [...lawCatARows.map((r) => r.record_data), ...lawLatestRows.map((r) => r.record_data)];

    summary = {
      egp_national_rank: parseNumericValue(topCo?.['อันดับ']),
      egp_contracts_count: parseNumericValue(topCo?.['จำนวนสัญญา']) ?? allContracts.length,
      egp_total_million_thb: egpTotalM,
      egp_provinces_count: parseNumericValue(topCo?.['จำนวนจังหวัดที่รับงาน']),
      egp_agencies_count: parseNumericValue(topCo?.['จำนวนหน่วยงานที่ทำสัญญา']),
      single_bidder_count: egpSingleBidder.length,
      single_bidder_million_thb: sbTotalM,
      bma_awards_count: parseNumericValue(bmaSup?.['จำนวนงานที่ชนะประมูล']) ?? bmaContractRows.length,
      bma_total_million_thb: bmaTotalM,
      dbd_register_capital_thb: regCap,
      dbd_status: dbdProfile?.status || null,
      contract_to_capital_ratio: regCap && regCap > 0 && egpTotalM > 0 ? Number(((egpTotalM * 1_000_000) / regCap).toFixed(2)) : null,
      oversight_mentions: oversightMentions.length,
      court_mentions: courtItems.length,
      law_mentions: lawItems.length,
    };

    sections = {
      dbd_profile: dbdProfile,
      egp_summary: topCo,
      egp_contracts: allContracts.slice(0, 25),
      single_bidder: egpSingleBidder.map((r) => r.record_data),
      bma_supplier_summary: bmaSup,
      bma_contracts: bmaContractRows.map((r) => r.record_data),
      oversight_mentions: oversightMentions,
      court_cases: courtItems,
      laws: lawItems,
      news: newsItems,
    };

    disclaimers.push('ข้อมูล e-bidding ผู้เสนอราคารายเดียว และอัตราส่วนมูลค่าสัญญาต่อทุนจดทะเบียน เป็นตัวชี้วัดเชิงสถิติเพื่อการตรวจสอบข้อมูลเปิดเท่านั้น มิได้หมายความหรือกล่าวหาว่ามีการทุจริตหรือผิดกฎหมาย');
    if (oversightMentions.length > 0) {
      disclaimers.push('การกล่าวถึงในข่าว ป.ป.ช./สตง. เป็นการเชื่อมโยงตามคำค้นอัตโนมัติ กรุณาตรวจสอบรายละเอียดต้นฉบับ ทั้งนี้การชี้มูลของ ป.ป.ช. ยังไม่ถือเป็นที่สุดจนกว่าศาลจะมีคำพิพากษาถึงที่สุด');
    }
  } else {
    // Agency profile
    const qTerm = coreQuery;
    const [
      egpAgRows,
      egpNatContracts,
      egpSingleBidder,
      budgetAgRows,
      budgetItemRows,
      bmaAgRows,
      bmaContractRows,
      supremeRows,
      adminCourtRows,
      lawCatARows,
      lawLatestRows,
      matchedDatasets,
      newsItems,
      saoEntRows,
      saoRepRows,
      naccRows,
    ] = await Promise.all([
      safeQueryRows(queryTabularRecords, 'bangkok:egp:top_agencies', qTerm, 10),
      safeQueryRows(queryTabularRecords, 'bangkok:egp:national_top_contracts', qTerm, 20),
      safeQueryRows(queryTabularRecords, 'bangkok:egp:single_bidder_ebidding', qTerm, 15),
      safeQueryRows(queryTabularRecords, 'bangkok:wevis:budget_2570_agencies', qTerm, 10),
      safeQueryRows(queryTabularRecords, 'bangkok:wevis:budget_2570_top_items', qTerm, 12),
      safeQueryRows(queryTabularRecords, 'bangkok:ocp:bma_procurement_agencies', qTerm, 10),
      safeQueryRows(queryTabularRecords, 'bangkok:ocp:bma_procurement_contracts', qTerm, 15),
      safeQueryRows(queryTabularRecords, 'bangkok:supreme_court:landmark_decisions', qTerm, 8),
      safeQueryRows(queryTabularRecords, 'bangkok:admincourt:case_lessons', qTerm, 8),
      safeQueryRows(queryTabularRecords, 'bangkok:openlaw:ratchakitcha_2026_laws', qTerm, 8),
      safeQueryRows(queryTabularRecords, 'bangkok:openlaw:ratchakitcha_latest', qTerm, 8),
      listDatasets({ province, q: qTerm, limit: 8 }).then((r) => r?.items || []).catch(() => []),
      listNews({ province, q: qTerm, limit: 8 }).catch(() => []),
      province !== 'all'
        ? safeQueryRows(queryTabularRecords, `${province}:sao:audited_entities`, qTerm, 10, province)
        : Promise.resolve([]),
      province !== 'all'
        ? safeQueryRows(queryTabularRecords, `${province}:sao:audit_reports`, qTerm, 10, province)
        : Promise.resolve([]),
      province !== 'all'
        ? safeQueryRows(queryTabularRecords, `${province}:nacc:cases_and_ita`, qTerm, 10, province)
        : Promise.resolve([]),
    ]);

    track('bangkok:egp:top_agencies', egpAgRows);
    track('bangkok:egp:national_top_contracts', egpNatContracts);
    track('bangkok:egp:single_bidder_ebidding', egpSingleBidder);
    track('bangkok:wevis:budget_2570_agencies', budgetAgRows);
    track('bangkok:wevis:budget_2570_top_items', budgetItemRows);
    track('bangkok:ocp:bma_procurement_agencies', bmaAgRows);
    track('bangkok:ocp:bma_procurement_contracts', bmaContractRows);
    track('bangkok:supreme_court:landmark_decisions', supremeRows);
    track('bangkok:admincourt:case_lessons', adminCourtRows);
    track('bangkok:openlaw:ratchakitcha_2026_laws', lawCatARows);
    track('bangkok:openlaw:ratchakitcha_latest', lawLatestRows);
    if (province !== 'all') {
      track(`${province}:sao:audited_entities`, saoEntRows);
      track(`${province}:sao:audit_reports`, saoRepRows);
      track(`${province}:nacc:cases_and_ita`, naccRows);
    }

    const egpAg = egpAgRows[0]?.record_data || null;
    const budgetAg = budgetAgRows[0]?.record_data || null;
    const bmaAg = bmaAgRows[0]?.record_data || null;

    entity = {
      type: 'agency',
      name: egpAg?.['ชื่อหน่วยงาน'] || budgetAg?.['หน่วยรับงบประมาณ'] || bmaAg?.['หน่วยงาน กทม.'] || rawQuery,
      normalized_name: coreQuery,
      tax_id: null,
      province_slug: province !== 'all' ? province : null,
      primary_province_th: egpAg?.['จังหวัดหลัก'] || null,
      ministry: budgetAg?.['กระทรวง'] || null,
    };

    const courtItems = [
      ...supremeRows.map((r) => ({ court: 'ศาลฎีกา', ...r.record_data })),
      ...adminCourtRows.map((r) => ({ court: 'ศาลปกครอง', ...r.record_data })),
    ];
    const lawItems = [...lawCatARows.map((r) => r.record_data), ...lawLatestRows.map((r) => r.record_data)];
    const oversightNews = (newsItems || []).filter((n) => /ป\.?ป\.?ช\.?|สตง\.?|ทุจริต/.test(n.title || ''));

    summary = {
      egp_national_rank: parseNumericValue(egpAg?.['อันดับ']),
      egp_contracts_count: parseNumericValue(egpAg?.['จำนวนสัญญา']) ?? egpNatContracts.length,
      egp_total_million_thb: parseNumericValue(egpAg?.['มูลค่าสัญญารวม (ล้านบาท)']) ?? 0,
      single_bidder_count: parseNumericValue(egpAg?.['e-bidding ผู้เสนอราคารายเดียว (โครงการ)']) ?? egpSingleBidder.length,
      budget_2570_million_thb: parseNumericValue(budgetAg?.['งบปี 2570 (ล้านบาท)']),
      budget_2569_million_thb: parseNumericValue(budgetAg?.['งบปี 2569 (ล้านบาท)']),
      bma_contracts_count: parseNumericValue(bmaAg?.['จำนวนสัญญา']),
      bma_total_million_thb: parseNumericValue(bmaAg?.['มูลค่าสัญญารวม (ล้านบาท)']),
      datasets_count: matchedDatasets.length,
      oversight_mentions: saoRepRows.length + naccRows.length + oversightNews.length,
      court_mentions: courtItems.length,
      law_mentions: lawItems.length,
    };

    sections = {
      egp_summary: egpAg,
      egp_contracts: egpNatContracts.map((r) => r.record_data),
      single_bidder: egpSingleBidder.map((r) => r.record_data),
      budget_summary: budgetAg,
      budget_top_items: budgetItemRows.map((r) => r.record_data),
      bma_agency_summary: bmaAg,
      bma_contracts: bmaContractRows.map((r) => r.record_data),
      sao_entities: saoEntRows.map((r) => r.record_data),
      sao_reports: saoRepRows.map((r) => r.record_data),
      nacc_items: naccRows.map((r) => r.record_data),
      oversight_mentions: oversightNews,
      court_cases: courtItems,
      laws: lawItems,
      datasets: matchedDatasets,
      news: newsItems,
    };

    if (egpSingleBidder.length > 0 || summary.single_bidder_count > 0) {
      disclaimers.push('ข้อมูล e-bidding ผู้เสนอราคารายเดียวเป็นตัวชี้วัดระดับการแข่งขันเชิงสถิติจากข้อมูลเปิดกรมบัญชีกลาง มิได้หมายความหรือกล่าวหาว่ามีการทุจริต');
    }
    if (naccRows.length > 0 || oversightNews.length > 0) {
      disclaimers.push('การชี้มูลของ ป.ป.ช. ยังไม่ถือเป็นที่สุด ผู้ถูกกล่าวหายังเป็นผู้บริสุทธิ์จนกว่าศาลจะมีคำพิพากษาถึงที่สุด');
    }
  }

  const result = {
    entity,
    summary,
    sections,
    disclaimers,
    dataset_ids: [...datasetIds],
    generated_at: new Date().toISOString(),
  };

  profileCache.set(cacheKey, result);
  return result;
}
