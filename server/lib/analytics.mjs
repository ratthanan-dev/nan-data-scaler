import { PROVINCES } from '../connectors/provinces.mjs';
import {
  fetchAllTabularRows as defaultFetchAllTabularRows,
  tryRpcAggregateTabular as defaultTryRpcAggregateTabular,
  queryTabularRecords as defaultQueryTabularRecords,
  listEnvironmentReadings as defaultListEnvironmentReadings,
} from './db.mjs';

const VALID_AGGS = new Set(['sum', 'avg', 'min', 'max', 'count', 'distinct_count']);

function roundNum(val, digits = 4) {
  if (val === null || val === undefined || !Number.isFinite(val)) return null;
  const factor = 10 ** digits;
  return Math.round(val * factor) / factor;
}

/**
 * Safely parses numeric values from Thai/English formatted strings (commas, %, currency text).
 * Returns null for empty, dash, or non-numeric strings.
 */
export function parseNumericValue(val) {
  if (val === null || val === undefined || typeof val === 'boolean') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const s = String(val).trim();
  if (!s || s === '-' || s === '—' || s === '–' || s.toLowerCase() === 'n/a' || s.toLowerCase() === 'null') {
    return null;
  }
  const cleaned = s
    .replace(/,/g, '')
    .replace(/(?:ล้านบาท|บาท|เปอร์เซ็นต์|คน|สัญญา|โครงการ|เรื่อง|แห่ง|ราย|จุด|%|THB|thb)/gi, '')
    .trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function rowMatchesFilters(recordData, filters) {
  if (!filters || typeof filters !== 'object' || Array.isArray(filters)) return true;
  const data = recordData && typeof recordData === 'object' ? recordData : {};
  for (const [field, cond] of Object.entries(filters)) {
    if (cond === undefined || cond === null || cond === '') continue;
    const rawVal = data[field];
    const strVal = String(rawVal ?? '').trim();
    if (typeof cond === 'object' && !Array.isArray(cond)) {
      if (cond.eq !== undefined && cond.eq !== null && strVal.toLowerCase() !== String(cond.eq).trim().toLowerCase()) {
        return false;
      }
      if (cond.contains !== undefined && cond.contains !== null && !strVal.toLowerCase().includes(String(cond.contains).trim().toLowerCase())) {
        return false;
      }
      const numVal = parseNumericValue(rawVal);
      if (cond.gte !== undefined && cond.gte !== null) {
        const minV = Number(cond.gte);
        if (numVal === null || (Number.isFinite(minV) && numVal < minV)) return false;
      }
      if (cond.lte !== undefined && cond.lte !== null) {
        const maxV = Number(cond.lte);
        if (numVal === null || (Number.isFinite(maxV) && numVal > maxV)) return false;
      }
    } else {
      const condStr = String(cond).trim().toLowerCase();
      if (!strVal.toLowerCase().includes(condStr)) return false;
    }
  }
  return true;
}

function computeStats(rows, metricField) {
  const count = rows.length;
  let numericCount = 0;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  const distinct = new Set();

  if (metricField) {
    for (const r of rows) {
      const raw = r.record_data?.[metricField];
      const str = String(raw ?? '').trim();
      if (str && str !== '—' && str !== '-') distinct.add(str);
      const n = parseNumericValue(raw);
      if (n !== null) {
        numericCount++;
        sum += n;
        if (n < min) min = n;
        if (n > max) max = n;
      }
    }
  }

  return {
    count,
    numeric_count: numericCount,
    distinct_count: metricField ? distinct.size : 0,
    sum: numericCount > 0 ? roundNum(sum, 4) : null,
    avg: numericCount > 0 ? roundNum(sum / numericCount, 4) : null,
    min: numericCount > 0 ? roundNum(min, 4) : null,
    max: numericCount > 0 ? roundNum(max, 4) : null,
  };
}

function pickPrimaryValue(stats, agg) {
  switch (agg) {
    case 'sum':
      return stats.sum ?? 0;
    case 'avg':
      return stats.avg ?? 0;
    case 'min':
      return stats.min ?? 0;
    case 'max':
      return stats.max ?? 0;
    case 'distinct_count':
      return stats.distinct_count ?? 0;
    case 'count':
    default:
      return stats.count ?? 0;
  }
}

/**
 * Exact server-side tabular aggregation (sum/avg/min/max/count/distinct_count) across full datasets
 * (not limited to 100 rows). Tries the SQL RPC first when no structured filters are supplied, then
 * falls back cleanly to paginated row scanning.
 */
export async function aggregateTabularData(params = {}, deps = {}) {
  const {
    datasetId = '',
    province = 'all',
    q = '',
    groupBy = '',
    metricField = '',
    agg = 'sum',
    filters = null,
    sortOrder = 'desc',
    limit = 20,
    maxRows = 10_000,
  } = params;

  const {
    tryRpcAggregateTabular = defaultTryRpcAggregateTabular,
    fetchAllTabularRows = defaultFetchAllTabularRows,
    queryTabularRecords = defaultQueryTabularRecords,
  } = deps;

  const safeAgg = VALID_AGGS.has(String(agg || '').toLowerCase()) ? String(agg).toLowerCase() : 'sum';
  const safeSort = String(sortOrder || '').toLowerCase() === 'asc' ? 'asc' : 'desc';
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 100));
  const cleanDsId = String(datasetId || '').trim();
  const cleanProv = province && province !== 'all' ? String(province).trim() : 'all';
  const cleanQ = String(q || '').trim();
  const cleanGroupBy = String(groupBy || '').trim();
  const cleanMetric = String(metricField || '').trim();
  const hasFilters = Boolean(filters && typeof filters === 'object' && Object.keys(filters).length > 0);

  if (cleanDsId && !hasFilters && typeof tryRpcAggregateTabular === 'function') {
    const rpcRes = await tryRpcAggregateTabular({
      datasetId: cleanDsId,
      province: cleanProv,
      q: cleanQ,
      groupBy: cleanGroupBy,
      metricField: cleanMetric,
      agg: safeAgg,
      sortOrder: safeSort,
      limit: safeLimit,
    });
    if (rpcRes && typeof rpcRes === 'object' && rpcRes.overall) {
      return rpcRes;
    }
  }

  let rows = [];
  if (typeof fetchAllTabularRows === 'function') {
    rows = await fetchAllTabularRows({
      datasetId: cleanDsId,
      province: cleanProv,
      q: cleanQ,
      maxRows,
    });
  } else {
    const fallback = await queryTabularRecords({
      datasetId: cleanDsId,
      province: cleanProv,
      q: cleanQ,
      limit: Math.min(200, maxRows),
    });
    rows = fallback?.items || [];
  }

  const totalScanned = rows.length;
  const matched = hasFilters ? rows.filter((r) => rowMatchesFilters(r.record_data, filters)) : rows;
  const availableColumns =
    matched.length > 0 && matched[0]?.record_data && typeof matched[0].record_data === 'object'
      ? Object.keys(matched[0].record_data)
      : rows.length > 0 && rows[0]?.record_data && typeof rows[0].record_data === 'object'
        ? Object.keys(rows[0].record_data)
        : [];

  const overall = computeStats(matched, cleanMetric);

  let groups = [];
  let totalGroups = 0;
  if (cleanGroupBy) {
    const bucketMap = new Map();
    for (const r of matched) {
      const rawKey = r.record_data?.[cleanGroupBy];
      const key = rawKey !== undefined && rawKey !== null && String(rawKey).trim() !== '' ? String(rawKey).trim() : 'ไม่ระบุ';
      let arr = bucketMap.get(key);
      if (!arr) {
        arr = [];
        bucketMap.set(key, arr);
      }
      arr.push(r);
    }
    totalGroups = bucketMap.size;
    groups = [...bucketMap.entries()].map(([key, items]) => {
      const st = computeStats(items, cleanMetric);
      return {
        key,
        value: pickPrimaryValue(st, safeAgg),
        ...st,
      };
    });
    groups.sort((a, b) => {
      const diff = safeSort === 'asc' ? a.value - b.value : b.value - a.value;
      if (diff !== 0) return diff;
      return String(a.key).localeCompare(String(b.key), 'th');
    });
    groups = groups.slice(0, safeLimit);
  }

  return {
    source: 'server_scan',
    dataset_id: cleanDsId || 'all',
    province: cleanProv,
    query: cleanQ,
    group_by: cleanGroupBy || null,
    metric_field: cleanMetric || null,
    agg: safeAgg,
    sort_order: safeSort,
    total_rows_scanned: totalScanned,
    matched_rows: matched.length,
    available_columns: availableColumns,
    overall,
    total_groups: totalGroups,
    groups,
  };
}

function resolveProvinceMatch(token) {
  const clean = String(token || '').trim().toLowerCase();
  if (!clean) return null;
  const bare = clean.replace(/^(?:จังหวัด|จ\.)/g, '').trim();
  return (
    PROVINCES.find(
      (p) =>
        p.slug === clean ||
        p.code === clean ||
        p.name_th.toLowerCase() === clean ||
        p.name_th.toLowerCase() === bare ||
        p.name_en.toLowerCase() === clean ||
        (clean === 'กทม' || clean === 'กทม.' || clean === 'bkk') && p.slug === 'bangkok'
    ) || null
  );
}

const DEFAULT_COMPARE_METRICS = [
  'egp',
  'budget',
  'population',
  'tourism',
  'traffy',
  'health',
  'education',
  'road_safety',
  'pm25',
];

function matchRowProvince(row, provBySlug, provByName) {
  const d = row?.record_data || {};
  const slug = String(d.province_slug || '').trim().toLowerCase();
  if (slug && provBySlug.has(slug)) return slug;
  const rawName = String(d['จังหวัด'] || d.province_th || d.province || '').replace(/^(?:จังหวัด|จ\.)/g, '').trim();
  if (rawName && provByName.has(rawName)) return provByName.get(rawName).slug;
  return null;
}

/**
 * Cross-province comparison joining e-GP, National Budget FY 2570, DOPA Population, MOTS Tourism,
 * Traffy Fondue, MOPH HDC Health, MOE Education, DDC Road Safety, and live environment telemetry.
 * Automatically computes per-capita metrics whenever population data is available.
 */
export async function compareProvinces(params = {}, deps = {}) {
  const {
    provinces = [],
    region = '',
    metrics = DEFAULT_COMPARE_METRICS,
    sortBy = 'egp_contract_m',
    sortOrder = 'desc',
    limit = 15,
  } = params;

  const {
    fetchAllTabularRows = defaultFetchAllTabularRows,
    listEnvironmentReadings = defaultListEnvironmentReadings,
  } = deps;

  const safeLimit = Math.max(1, Math.min(Number(limit) || 15, 77));
  const safeSort = String(sortOrder || '').toLowerCase() === 'asc' ? 'asc' : 'desc';
  const metricSet = new Set(
    (Array.isArray(metrics) && metrics.length > 0 ? metrics : DEFAULT_COMPARE_METRICS).map((m) =>
      String(m || '').trim().toLowerCase()
    )
  );
  const needPop =
    metricSet.has('population') ||
    metricSet.has('budget') ||
    metricSet.has('egp') ||
    metricSet.has('tourism') ||
    metricSet.has('road_safety') ||
    String(sortBy).includes('per_capita') ||
    String(sortBy).includes('per_100k');

  const provBySlug = new Map(PROVINCES.map((p) => [p.slug, p]));
  const provByName = new Map(PROVINCES.map((p) => [p.name_th.trim(), p]));

  const requestedList = Array.isArray(provinces)
    ? provinces
    : String(provinces || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

  let targetProvs = PROVINCES;
  if (requestedList.length > 0) {
    const matched = [];
    const seen = new Set();
    for (const tok of requestedList) {
      const p = resolveProvinceMatch(tok);
      if (p && !seen.has(p.slug)) {
        seen.add(p.slug);
        matched.push(p);
      }
    }
    if (matched.length > 0) targetProvs = matched;
  } else if (region && region !== 'all') {
    const regLower = String(region).trim().toLowerCase();
    const filtered = PROVINCES.filter(
      (p) => p.region.toLowerCase().includes(regLower) || (p.subregion || '').toLowerCase().includes(regLower)
    );
    if (filtered.length > 0) targetProvs = filtered;
  }

  const recordMap = new Map(
    targetProvs.map((p) => [
      p.slug,
      {
        province_slug: p.slug,
        province_name_th: p.name_th,
        province_name_en: p.name_en,
        region: p.region,
      },
    ])
  );
  const datasetsUsed = [];
  const loadRows = async (dsId) => {
    try {
      const rows = await fetchAllTabularRows({ datasetId: dsId, province: 'all', maxRows: 500 });
      if (rows && rows.length > 0) datasetsUsed.push(dsId);
      return rows || [];
    } catch {
      return [];
    }
  };

  const tasks = [];

  if (metricSet.has('egp')) {
    tasks.push(
      loadRows('bangkok:egp:provinces_summary').then((rows) => {
        for (const r of rows) {
          const slug = matchRowProvince(r, provBySlug, provByName);
          if (!slug || !recordMap.has(slug)) continue;
          const d = r.record_data || {};
          Object.assign(recordMap.get(slug), {
            egp_projects: parseNumericValue(d['จำนวนโครงการ']),
            egp_contracts: parseNumericValue(d['จำนวนสัญญา']),
            egp_budget_m: parseNumericValue(d['วงเงินงบประมาณรวม (ล้านบาท)']),
            egp_contract_m: parseNumericValue(d['มูลค่าสัญญารวม (ล้านบาท)']),
            egp_direct_contracts: parseNumericValue(d['วิธีเฉพาะเจาะจง (สัญญา)']),
            egp_ebidding_contracts: parseNumericValue(d['วิธี e-bidding (สัญญา)']),
            egp_single_bidder: parseNumericValue(d['e-bidding ผู้เสนอราคารายเดียว (โครงการ)']),
          });
        }
      })
    );
  }

  if (metricSet.has('budget')) {
    tasks.push(
      loadRows('bangkok:wevis:budget_2570_provinces').then((rows) => {
        for (const r of rows) {
          const slug = matchRowProvince(r, provBySlug, provByName);
          if (!slug || !recordMap.has(slug)) continue;
          const d = r.record_data || {};
          Object.assign(recordMap.get(slug), {
            budget_2570_m: parseNumericValue(d['งบที่ระบุจังหวัด ปี 2570 (ล้านบาท)']),
            budget_2569_m: parseNumericValue(d['งบที่ระบุจังหวัด ปี 2569 (ล้านบาท)']),
            budget_items_2570: parseNumericValue(d['จำนวนรายการปี 2570']),
          });
        }
      })
    );
  }

  if (needPop) {
    tasks.push(
      loadRows('bangkok:dopa:population_provinces_77').then((rows) => {
        for (const r of rows) {
          const slug = matchRowProvince(r, provBySlug, provByName);
          if (!slug || !recordMap.has(slug)) continue;
          const d = r.record_data || {};
          Object.assign(recordMap.get(slug), {
            population: parseNumericValue(d['ประชากรทั้งหมด'] ?? d['จำนวนประชากรทั้งหมด']),
            households: parseNumericValue(d['จำนวนบ้าน (หลังคาเรือน)'] ?? d['ครัวเรือน']),
            population_yoy_pct: parseNumericValue(d['เปลี่ยนแปลง YoY (%)']),
          });
        }
      })
    );
  }

  if (metricSet.has('tourism')) {
    tasks.push(
      loadRows('bangkok:mots:tourism_77_provinces_summary').then((rows) => {
        for (const r of rows) {
          const slug = matchRowProvince(r, provBySlug, provByName);
          if (!slug || !recordMap.has(slug)) continue;
          const d = r.record_data || {};
          Object.assign(recordMap.get(slug), {
            tourism_visitors_2568: parseNumericValue(d['ผู้เยี่ยมเยือน 2568 (คน)']),
            tourism_revenue_2568_m: parseNumericValue(d['รายได้รวม 2568 (ล้านบาท)']),
            tourism_revenue_2569_m: parseNumericValue(d['รายได้ ม.ค.-ก.ย. 2569 (ล้านบาท)']),
          });
        }
      })
    );
  }

  if (metricSet.has('traffy')) {
    tasks.push(
      loadRows('bangkok:traffy:national_province_stats').then((rows) => {
        for (const r of rows) {
          const slug = matchRowProvince(r, provBySlug, provByName);
          if (!slug || !recordMap.has(slug)) continue;
          const d = r.record_data || {};
          Object.assign(recordMap.get(slug), {
            traffy_reports: parseNumericValue(d['เรื่องแจ้งสะสม']),
            traffy_solve_rate_pct: parseNumericValue(d['อัตราแก้ไขสำเร็จ (%)']),
          });
        }
      })
    );
  }

  if (metricSet.has('health')) {
    tasks.push(
      loadRows('bangkok:moph:hdc_provinces_summary').then((rows) => {
        for (const r of rows) {
          const slug = matchRowProvince(r, provBySlug, provByName);
          if (!slug || !recordMap.has(slug)) continue;
          const d = r.record_data || {};
          Object.assign(recordMap.get(slug), {
            hdc_ht_control_pct: parseNumericValue(d['ความดันควบคุมได้ (%)']),
            hdc_dm_control_pct: parseNumericValue(d['เบาหวานควบคุมได้ (%)']),
            hdc_epidem_cases: parseNumericValue(d['ผู้ป่วยโรคติดต่อเฝ้าระวัง']),
          });
        }
      })
    );
  }

  if (metricSet.has('education')) {
    tasks.push(
      loadRows('bangkok:moe:education_provinces_77').then((rows) => {
        for (const r of rows) {
          const slug = matchRowProvince(r, provBySlug, provByName);
          if (!slug || !recordMap.has(slug)) continue;
          const d = r.record_data || {};
          Object.assign(recordMap.get(slug), {
            moe_schools: parseNumericValue(d['จำนวนสถานศึกษา']),
            moe_gcode_students: parseNumericValue(d['นักเรียนกลุ่ม G-code']),
          });
        }
      })
    );
  }

  if (metricSet.has('road_safety')) {
    tasks.push(
      loadRows('bangkok:ddc:road_accidents_provinces_77').then((rows) => {
        for (const r of rows) {
          const slug = matchRowProvince(r, provBySlug, provByName);
          if (!slug || !recordMap.has(slug)) continue;
          const d = r.record_data || {};
          Object.assign(recordMap.get(slug), {
            road_deaths: parseNumericValue(d['ผู้เสียชีวิตล่าสุด']),
            road_deaths_per_100k: parseNumericValue(d['อัตราเสียชีวิตต่อแสนประชากร']),
          });
        }
      })
    );
  }

  if (metricSet.has('pm25')) {
    tasks.push(
      listEnvironmentReadings({ province: 'all', metricType: 'all' })
        .then((envRows) => {
          for (const e of envRows || []) {
            const rec = recordMap.get(e.province_slug);
            if (!rec) continue;
            if (e.metric_type === 'air_quality' || e.metric_type === 'air_quality_model') {
              const v = parseNumericValue(e.primary_value);
              if (v !== null && (rec.pm25_max === undefined || v > rec.pm25_max)) {
                rec.pm25_max = roundNum(v, 1);
              }
            } else if (e.metric_type === 'hotspot') {
              const v = parseNumericValue(e.primary_value);
              if (v !== null) rec.hotspots_24h = (rec.hotspots_24h || 0) + v;
            }
          }
        })
        .catch(() => {})
    );
  }

  await Promise.all(tasks);

  // Compute per-capita derived metrics
  const items = [];
  for (const rec of recordMap.values()) {
    const pop = rec.population;
    if (pop && pop > 0) {
      if (rec.budget_2570_m !== undefined && rec.budget_2570_m !== null) {
        rec.budget_per_capita_thb = roundNum((rec.budget_2570_m * 1_000_000) / pop, 2);
      }
      if (rec.egp_contract_m !== undefined && rec.egp_contract_m !== null) {
        rec.egp_per_capita_thb = roundNum((rec.egp_contract_m * 1_000_000) / pop, 2);
      }
      if (rec.tourism_revenue_2568_m !== undefined && rec.tourism_revenue_2568_m !== null) {
        rec.tourism_revenue_per_capita_thb = roundNum((rec.tourism_revenue_2568_m * 1_000_000) / pop, 2);
      }
      if ((rec.road_deaths_per_100k === undefined || rec.road_deaths_per_100k === null) && rec.road_deaths !== undefined && rec.road_deaths !== null) {
        rec.road_deaths_per_100k = roundNum((rec.road_deaths / pop) * 100_000, 2);
      }
    }
    items.push(rec);
  }

  const resolvedSortBy = String(sortBy || 'egp_contract_m').trim();
  items.sort((a, b) => {
    const av = a[resolvedSortBy];
    const bv = b[resolvedSortBy];
    const aHas = typeof av === 'number' && Number.isFinite(av);
    const bHas = typeof bv === 'number' && Number.isFinite(bv);
    if (!aHas && !bHas) return a.province_name_th.localeCompare(b.province_name_th, 'th');
    if (!aHas) return 1;
    if (!bHas) return -1;
    return safeSort === 'asc' ? av - bv : bv - av;
  });

  const sumField = (key) => {
    let total = 0;
    let found = 0;
    for (const it of items) {
      if (typeof it[key] === 'number' && Number.isFinite(it[key])) {
        total += it[key];
        found++;
      }
    }
    return found > 0 ? roundNum(total, 2) : null;
  };

  const summary = {
    provinces_count: items.length,
    total_population: sumField('population'),
    total_egp_contract_m: sumField('egp_contract_m'),
    total_egp_contracts: sumField('egp_contracts'),
    total_budget_2570_m: sumField('budget_2570_m'),
    total_tourism_revenue_2568_m: sumField('tourism_revenue_2568_m'),
    total_road_deaths: sumField('road_deaths'),
    total_hotspots_24h: sumField('hotspots_24h'),
  };

  return {
    total_matched: items.length,
    sort_by: resolvedSortBy,
    sort_order: safeSort,
    metrics_requested: [...metricSet],
    region: region || 'all',
    summary,
    datasets_used: [...new Set(datasetsUsed)],
    items: items.slice(0, safeLimit),
  };
}
