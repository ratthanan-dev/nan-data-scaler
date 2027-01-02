import { getProvince } from '../../connectors/provinces.mjs';
import { listDatasets, queryTabularRecords, listNews, hybridSearch } from '../db.mjs';
import { getCachedStats, getCachedEnv, getCachedProvinces } from './rate_limit_cache.mjs';
import { isFinanceAuditQuery, pickFinanceTerms, scoreFinanceDataset, extractSearchQuery } from './intents.mjs';
import { sortByPrimaryDesc, topDistinctByProvince, pickTraffyFilter, pickNewsFilter, pickOversightEntityFilter } from './formatters.mjs';

export function createEmptyContext() {
  return {
    stats: null,
    provinces: [],
    env: { air: [], airTopDistinct: [], hotspots: [], totalHotspots: 0, dams: [], water: [], rain: [], weather: [], earthquakes: [], rawCount: 0 },
    earthquakes: { datasetId: '', rows: [], provinceRows: [], total: 0 },
    traffy: { liveDatasetId: '', liveLabel: '', liveUrl: '', rows: [], total: 0, filteredBy: '', byCategory: {}, byStatus: {}, nationalStatsDatasetId: '', provinceStat: null, topProvinces: [], nationalStatsTotal: 0 },
    districts: { datasetId: '', rows: [], total: 0 },
    nationalBudget: { ministries: [], agencies: [], topItems: [], provinces: [], selectedProvinceRow: null },
    bmaProcurement: { agencies: [], suppliers: [], contracts: [] },
    egpProcurement: { provinces77: [], provinceSummary: null, topAgencies: [], topContractors: [], topContracts: [], topContractsDatasetId: 'bangkok:egp:national_top_contracts', singleBidder: [], provinceContracts: [], provinceAgenciesAndContractors: [] },
    law: { catA2026: [], latestNotices: [], krisdika2025: [] },
    court: {
      yearlyStats: [],
      topSections: [],
      justices: [],
      durations: [],
      catalog: [],
      cojCorruption: [],
      cojMoneyLaundering: [],
      cojSecurity: [],
      supremeLandmark: [],
      supremeCriminal: [],
      adminLessons: [],
      adminPublications: [],
    },
    parliament: { bills: [], voteEvents: [], organizations: [] },
    tourism: { summary77: [], provinceSummary: null, provinceMonthly: [] },
    egpTimeseries: [],
    dopaPopulation: { summary77: [], provinceRow: null, districts: [] },
    dbdRegistry: [],
    mophHdc: { summary77: [], provinceRow: null },
    moeEducation: { summary77: [], provinceRow: null, byGrade: [] },
    roadAccidents: { summary77: [], provinceRow: null, yearlyRates: [] },
    news: [],
    oversight: { saoReports: [], saoReportsTotal: 0, saoReportsDatasetId: '', saoEntities: [], saoEntitiesTotal: 0, saoEntitiesDatasetId: '', naccItems: [], naccTotal: 0, naccDatasetId: '', crossDatasets: [], crossNews: [] },
    search: { query: '', finance: false, isAudit: false, isCategoryFallback: false, fallbackKeyword: '', datasets: [], tabular_records: [], news: [] },
  };
}

// ============================================================
// Grounded Context Retrieval
// ============================================================

export async function retrieveContext(message, scope, intents) {
  const { effectiveProvince, matchedActive } = scope;
  const needEarthquake = intents.includes('earthquake');
  const needEnv = intents.some((i) =>
    ['air_quality', 'hotspot', 'dam_storage', 'water_level', 'rainfall', 'weather', 'earthquake', 'stats_overview'].includes(i)
  );
  const needTraffy = intents.includes('traffy');
  const needDistricts = intents.includes('districts');
  const needNews = intents.includes('news') || intents.includes('stats_overview');
  const needFinance = intents.includes('finance');
  const needNationalBudget =
    intents.includes('national_budget') || (needFinance && (effectiveProvince === 'all' || /2570|2569|2568|กระทรวง|แผ่นดิน/.test(message)));
  const needBmaProcurement =
    intents.includes('bma_procurement') || (needFinance && effectiveProvince === 'bangkok');
  const needEgpProcurement =
    intents.includes('egp_procurement') ||
    needFinance ||
    (intents.includes('oversight') && /จัดซื้อ|จัดจ้าง|สัญญา|e-?gp|ประมูล|e-?bidding|คู่สัญญา/.test(message));
  const needLaw = intents.includes('law');
  const needCourt = intents.includes('court');
  const needParliament = intents.includes('parliament');
  const needTourism = intents.includes('tourism');
  const needPopulation = intents.includes('population');
  const needDbd = intents.includes('dbd_juristic');
  const needHealthHdc = intents.includes('health_hdc');
  const needEducationMoe = intents.includes('education_moe');
  const needRoadAccident = intents.includes('road_accident');
  const needOversight = intents.includes('oversight') || (needFinance && isFinanceAuditQuery(message));
  const needDatasets =
    intents.includes('datasets') ||
    (!needEnv && !needTraffy && !needDistricts && !needNews && !needOversight && !needNationalBudget && !needBmaProcurement && !needEgpProcurement && !needLaw && !needCourt && !needParliament && !needTourism);

  const { query: searchQuery, fallbackKeyword } = extractSearchQuery(message, matchedActive);
  const traffyFilter = needTraffy ? pickTraffyFilter(message) : '';
  const newsFilter = needNews && !intents.includes('stats_overview') ? pickNewsFilter(message) : '';

  const ctx = {
    stats: null,
    provinces: [],
    env: {
      air: [],
      airTopDistinct: [],
      hotspots: [],
      totalHotspots: 0,
      dams: [],
      water: [],
      rain: [],
      weather: [],
      earthquakes: [],
      rawCount: 0,
    },
    earthquakes: {
      datasetId: '',
      rows: [],
      provinceRows: [],
      total: 0,
    },
    traffy: {
      liveDatasetId: '',
      liveLabel: '',
      liveUrl: '',
      rows: [],
      total: 0,
      filteredBy: '',
      byCategory: {},
      byStatus: {},
      nationalStatsDatasetId: '',
      provinceStat: null,
      topProvinces: [],
      nationalStatsTotal: 0,
    },
    districts: {
      datasetId: '',
      rows: [],
      total: 0,
    },
    nationalBudget: {
      ministries: [],
      agencies: [],
      topItems: [],
      provinces: [],
      selectedProvinceRow: null,
    },
    bmaProcurement: {
      agencies: [],
      suppliers: [],
      contracts: [],
    },
    egpProcurement: {
      provinces77: [],
      provinceSummary: null,
      topAgencies: [],
      topContractors: [],
      topContracts: [],
      singleBidder: [],
      provinceContracts: [],
      provinceAgenciesAndContractors: [],
    },
    law: {
      catA2026: [],
      latestNotices: [],
      krisdika2025: [],
    },
    court: {
      yearlyStats: [],
      topSections: [],
      justices: [],
      durations: [],
      catalog: [],
      cojCorruption: [],
      cojMoneyLaundering: [],
      cojSecurity: [],
      supremeLandmark: [],
      supremeCriminal: [],
      adminLessons: [],
      adminPublications: [],
    },
    parliament: {
      bills: [],
      voteEvents: [],
      organizations: [],
    },
    tourism: {
      summary77: [],
      provinceSummary: null,
      provinceMonthly: [],
    },
    egpTimeseries: [],
    dopaPopulation: { summary77: [], provinceRow: null, districts: [] },
    dbdRegistry: [],
    mophHdc: { summary77: [], provinceRow: null },
    moeEducation: { summary77: [], provinceRow: null, byGrade: [] },
    roadAccidents: { summary77: [], provinceRow: null, yearlyRates: [] },
    news: [],
    oversight: {
      saoReports: [],
      saoReportsTotal: 0,
      saoReportsDatasetId: '',
      saoEntities: [],
      saoEntitiesTotal: 0,
      saoEntitiesDatasetId: '',
      naccItems: [],
      naccTotal: 0,
      naccDatasetId: '',
      crossDatasets: [],
      crossNews: [],
    },
    search: {
      query: searchQuery,
      finance: needFinance,
      isAudit: needFinance && isFinanceAuditQuery(message),
      isCategoryFallback: false,
      fallbackKeyword,
      datasets: [],
      tabular_records: [],
      news: [],
    },
  };

  const tasks = [
    getCachedStats(effectiveProvince)
      .then((s) => {
        ctx.stats = s;
      })
      .catch(() => {}),
    getCachedProvinces()
      .then((p) => {
        ctx.provinces = p;
      })
      .catch(() => {}),
  ];

  if (needEnv) {
    tasks.push(
      getCachedEnv(effectiveProvince)
        .then((rows) => {
          ctx.env.rawCount = rows.length;
          const airRows = sortByPrimaryDesc(
            rows.filter((r) => r.metric_type === 'air_quality' || r.metric_type === 'air_quality_model')
          );
          ctx.env.air = airRows;
          ctx.env.airTopDistinct =
            effectiveProvince === 'all' ? topDistinctByProvince(airRows, 30) : airRows.slice(0, 6);

          const hsRows = sortByPrimaryDesc(rows.filter((r) => r.metric_type === 'hotspot'));
          ctx.env.hotspots = hsRows;
          ctx.env.totalHotspots = hsRows.reduce((sum, r) => sum + (Number(r.primary_value) || 0), 0);

          ctx.env.dams = sortByPrimaryDesc(rows.filter((r) => r.metric_type === 'dam_storage'));
          ctx.env.water = sortByPrimaryDesc(rows.filter((r) => r.metric_type === 'water_level'));
          ctx.env.rain = sortByPrimaryDesc(rows.filter((r) => r.metric_type === 'rainfall'));
          ctx.env.weather = [...rows.filter((r) => r.metric_type === 'weather')].sort(
            (a, b) => (Number(a.primary_value) || 999) - (Number(b.primary_value) || 999)
          );
          ctx.env.earthquakes = [...rows.filter((r) => r.metric_type === 'earthquake')]
            .filter((r) => (effectiveProvince === 'all' ? true : r.metrics?.in_thailand === true))
            .sort((a, b) => (new Date(b.observed_at || 0).getTime() || 0) - (new Date(a.observed_at || 0).getTime() || 0));
        })
        .catch(() => {})
    );
  }

  if (needEarthquake) {
    tasks.push(
      queryTabularRecords({ datasetId: 'bangkok:tmd:earthquakes_latest', q: '', limit: 30 })
        .then((res) => {
          const items = res.items || [];
          const provName = effectiveProvince !== 'all' ? getProvince(effectiveProvince)?.name_th || '' : '';
          const provinceRows = provName
            ? items.filter((r) => String(r.row_text || '').includes(provName))
            : [];
          ctx.earthquakes = {
            datasetId: items.length > 0 ? 'bangkok:tmd:earthquakes_latest' : '',
            rows: items,
            provinceRows,
            total: res.total || items.length,
          };
        })
        .catch(() => {})
    );
  }

  if (needTraffy) {
    tasks.push(
      (async () => {
        const isRankingOnly =
          effectiveProvince === 'all' &&
          /อันดับ|เยอะสุด|มากสุด|น้อยสุด|สูงสุด|เปรียบเทียบ|สถิติ|77\s*จังหวัด|จังหวัดไหน/.test(message);

        const liveFeedMap = {
          bangkok: {
            datasetId: 'bangkok:traffy:live_reports',
            label: 'รายงานแจ้งปัญหาเมือง กทม. (Traffy Fondue ล่าสุด)',
            url: 'https://fondue.traffy.in.th/bangkok',
          },
          phuket: {
            datasetId: 'phuket:traffy:live_reports',
            label: 'รายงานแจ้งปัญหาเมืองจังหวัดภูเก็ต (Traffy Fondue ล่าสุด)',
            url: 'https://fondue.traffy.in.th/phuket',
          },
          songkhla: {
            datasetId: 'songkhla:traffy:live_reports',
            label: 'ศูนย์รับแจ้งปัญหาและน้ำท่วมหาดใหญ่–สงขลา (Traffy Fondue ล่าสุด)',
            url: 'https://fondue.traffy.in.th/hatyaiflood',
          },
        };

        const targetFeed =
          liveFeedMap[effectiveProvince] || (effectiveProvince === 'all' && !isRankingOnly ? liveFeedMap.bangkok : null);

        const statsPromise =
          effectiveProvince !== 'all'
            ? queryTabularRecords({
                datasetId: 'bangkok:traffy:national_province_stats',
                q: getProvince(effectiveProvince)?.name_th || '',
                limit: 5,
              }).catch(() => ({ items: [], total: 0 }))
            : queryTabularRecords({
                datasetId: 'bangkok:traffy:national_province_stats',
                q: '',
                limit: 20,
              }).catch(() => ({ items: [], total: 0 }));

        const livePromise = targetFeed
          ? (async () => {
              let res = await queryTabularRecords({
                datasetId: targetFeed.datasetId,
                q: traffyFilter,
                limit: 20,
              });
              let usedFilter = traffyFilter;
              if (res.items.length === 0 && traffyFilter) {
                res = await queryTabularRecords({
                  datasetId: targetFeed.datasetId,
                  q: '',
                  limit: 20,
                });
                usedFilter = '';
              }
              return { res, usedFilter };
            })().catch(() => ({ res: { items: [], total: 0 }, usedFilter: '' }))
          : Promise.resolve({ res: { items: [], total: 0 }, usedFilter: '' });

        const [statsRes, liveOut] = await Promise.all([statsPromise, livePromise]);
        const liveRows = liveOut.res.items || [];
        const byCategory = {};
        const byStatus = {};
        for (const row of liveRows) {
          const cat = String(row.record_data?.['ประเภท'] || 'ไม่ระบุ');
          const st = String(row.record_data?.['สถานะ'] || 'ไม่ระบุ');
          byCategory[cat] = (byCategory[cat] || 0) + 1;
          byStatus[st] = (byStatus[st] || 0) + 1;
        }

        const statsItems = statsRes.items || [];
        const provinceStat =
          effectiveProvince !== 'all'
            ? statsItems.find((r) => r.record_data?.province_slug === effectiveProvince)?.record_data ||
              statsItems[0]?.record_data ||
              null
            : null;

        ctx.traffy = {
          liveDatasetId: targetFeed && liveRows.length > 0 ? targetFeed.datasetId : '',
          liveLabel: targetFeed ? targetFeed.label : '',
          liveUrl: targetFeed ? targetFeed.url : '',
          rows: liveRows,
          total: liveOut.res.total || 0,
          filteredBy: liveOut.usedFilter,
          byCategory,
          byStatus,
          nationalStatsDatasetId: statsItems.length > 0 ? 'bangkok:traffy:national_province_stats' : '',
          provinceStat,
          topProvinces: effectiveProvince === 'all' ? statsItems.map((r) => r.record_data) : [],
          nationalStatsTotal: statsRes.total || statsItems.length,
        };
      })().catch(() => {})
    );
  }

  if (needDistricts) {
    const targetProv = effectiveProvince !== 'all' ? getProvince(effectiveProvince) : null;
    const dsId =
      effectiveProvince === 'bangkok'
        ? 'bangkok:ref:dopa_districts_50'
        : targetProv
          ? `${targetProv.slug}:ref:dopa_districts_${targetProv.code}`
          : '';
    if (dsId) {
      tasks.push(
        queryTabularRecords({ datasetId: dsId, q: '', limit: 60 })
          .then((res) => {
            ctx.districts = { datasetId: dsId, rows: res.items, total: res.total };
          })
          .catch(() => {})
      );
    }
  }

  if (needNews) {
    tasks.push(
      (async () => {
        let items = await listNews({ province: effectiveProvince, q: newsFilter, limit: 8 });
        if (items.length === 0 && newsFilter) {
          items = await listNews({ province: effectiveProvince, q: '', limit: 8 });
        }
        ctx.news = items;
      })().catch(() => {})
    );
  }

  if (needOversight) {
    tasks.push(
      (async () => {
        if (effectiveProvince !== 'all') {
          const saoRepId = `${effectiveProvince}:sao:audit_reports`;
          const saoEntId = `${effectiveProvince}:sao:audited_entities`;
          const naccId = `${effectiveProvince}:nacc:cases_and_ita`;
          const entFilter = pickOversightEntityFilter(message);

          const [saoRep, naccRes, saoEnt] = await Promise.all([
            queryTabularRecords({ datasetId: saoRepId, q: '', limit: 10 }).catch(() => ({ items: [], total: 0 })),
            queryTabularRecords({ datasetId: naccId, q: '', limit: 10 }).catch(() => ({ items: [], total: 0 })),
            queryTabularRecords({ datasetId: saoEntId, q: entFilter, limit: 12 }).catch(() => ({ items: [], total: 0 })),
          ]);

          let entRows = saoEnt.items || [];
          let entTotal = saoEnt.total || 0;
          if (entRows.length === 0 && entFilter) {
            const fallbackEnt = await queryTabularRecords({ datasetId: saoEntId, q: '', limit: 12 }).catch(() => ({
              items: [],
              total: 0,
            }));
            entRows = fallbackEnt.items || [];
            entTotal = fallbackEnt.total || 0;
          }

          ctx.oversight = {
            saoReports: saoRep.items || [],
            saoReportsTotal: saoRep.total || 0,
            saoReportsDatasetId: (saoRep.items || []).length > 0 ? saoRepId : '',
            saoEntities: entRows,
            saoEntitiesTotal: entTotal,
            saoEntitiesDatasetId: entTotal > 0 ? saoEntId : '',
            naccItems: naccRes.items || [],
            naccTotal: naccRes.total || 0,
            naccDatasetId: (naccRes.items || []).length > 0 ? naccId : '',
            crossDatasets: [],
            crossNews: [],
          };
        } else {
          const [saoDs, naccDs, naccNews, saoNews] = await Promise.all([
            listDatasets({ province: 'all', q: 'สตง.', limit: 8 }).catch(() => ({ items: [] })),
            listDatasets({ province: 'all', q: 'ป.ป.ช.', limit: 8 }).catch(() => ({ items: [] })),
            listNews({ province: 'all', q: 'ป.ป.ช.', limit: 8 }).catch(() => []),
            listNews({ province: 'all', q: 'สตง.', limit: 8 }).catch(() => []),
          ]);
          const seenDs = new Set();
          const crossDatasets = [];
          for (const d of [...(naccDs.items || []), ...(saoDs.items || [])]) {
            if (!d?.id || seenDs.has(d.id)) continue;
            seenDs.add(d.id);
            crossDatasets.push(d);
          }
          const seenN = new Set();
          const crossNews = [];
          for (const n of [...(naccNews || []), ...(saoNews || [])]) {
            if (!n?.id || seenN.has(n.id)) continue;
            seenN.add(n.id);
            crossNews.push(n);
          }
          crossNews.sort((a, b) => (new Date(b.published_at || 0).getTime() || 0) - (new Date(a.published_at || 0).getTime() || 0));
          ctx.oversight = {
            saoReports: [],
            saoReportsTotal: 0,
            saoReportsDatasetId: '',
            saoEntities: [],
            saoEntitiesTotal: 0,
            saoEntitiesDatasetId: '',
            naccItems: [],
            naccTotal: 0,
            naccDatasetId: '',
            crossDatasets: crossDatasets.slice(0, 10),
            crossNews: crossNews.slice(0, 12),
          };
        }
      })().catch(() => {})
    );
  }

  const extractPhase1Query = (raw, extraStopRe) => {
    const cleaned = String(raw || '')
      .replace(extraStopRe, ' ')
      .replace(/และ|หรือ|กับ|ของ|ใน|ที่|จาก|ให้|ได้|มี|เป็น|เรื่อง|อะไรบ้าง|อะไร|ไหน|บ้าง|ทั้งหมด|รวม|อันดับ|แรก|สูงสุด|มากสุด|มากที่สุด|น้อยสุด|ล่าสุด|ปัจจุบัน|ตอนนี้|หน่อย|สรุป|ขอ|ดู|หา|ช่วย|แสดง|รายการ|รายละเอียด|ข้อมูล|ระหว่าง|เทียบ|เปรียบเทียบ/g, ' ')
      .replace(/[^\u0E00-\u0E7Fa-zA-Z0-9\s.-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const tokens = cleaned.split(' ').filter((t) => t.length >= 2 && !/^\d{1,4}$/.test(t));
    if (tokens.length === 0) return '';
    const joined = tokens.slice(0, 2).join(' ');
    return joined.length >= 2 && joined.length <= 30 ? joined : '';
  };

  const queryWithFallback = async (datasetId, qTerm, limit) => {
    if (qTerm) {
      const hit = await queryTabularRecords({ datasetId, q: qTerm, limit }).catch(() => ({ items: [] }));
      if ((hit.items || []).length > 0) return hit.items;
    }
    const all = await queryTabularRecords({ datasetId, q: '', limit }).catch(() => ({ items: [] }));
    return all.items || [];
  };

  if (needNationalBudget) {
    tasks.push(
      (async () => {
        const itemQ =
          effectiveProvince === 'all'
            ? extractPhase1Query(searchQuery, /งบประมาณแผ่นดิน|งบประมาณ|งบกระทรวง|งบแผ่นดิน|กระทรวง|หน่วยรับงบ|ปี|พ\.?ศ\.?|2570|2569|2568/g)
            : '';
        const provObj = effectiveProvince !== 'all' ? getProvince(effectiveProvince) : null;
        const [mins, provs, agItems, topItems] = await Promise.all([
          queryTabularRecords({ datasetId: 'bangkok:wevis:budget_2570_ministries', q: '', limit: 35 }).catch(() => ({ items: [] })),
          queryTabularRecords({
            datasetId: 'bangkok:wevis:budget_2570_provinces',
            q: provObj ? provObj.name_th : '',
            limit: provObj ? 5 : 15,
          }).catch(() => ({ items: [] })),
          queryWithFallback('bangkok:wevis:budget_2570_agencies', itemQ || (provObj ? provObj.name_th : ''), 12),
          queryWithFallback('bangkok:wevis:budget_2570_top_items', itemQ || (provObj ? provObj.name_th : ''), 12),
        ]);
        ctx.nationalBudget = {
          ministries: (mins.items || []).map((r) => r.record_data),
          agencies: agItems.map((r) => r.record_data),
          topItems: topItems.map((r) => r.record_data),
          provinces: (provs.items || []).map((r) => r.record_data),
          selectedProvinceRow:
            provObj
              ? (provs.items || []).find((r) => r.record_data?.province_slug === effectiveProvince)?.record_data ||
                (provs.items || [])[0]?.record_data ||
                null
              : null,
        };
      })().catch(() => {})
    );
  }

  if (needBmaProcurement) {
    tasks.push(
      (async () => {
        const qTerm = extractPhase1Query(
          searchQuery,
          /จัดซื้อจัดจ้าง|จัดซื้อ|จัดจ้าง|ผู้รับจ้าง|ผู้ขาย|คู่สัญญา|หน่วยงาน|สำนัก|โครงการ|สัญญา|มูลค่า|วงเงิน|งบประมาณ|ocds|e-?bidding|เฉพาะเจาะจง|รายใด|กทม\.?|กรุงเทพมหานคร|กรุงเทพ/gi
        );
        const [ags, sups, cts] = await Promise.all([
          queryWithFallback('bangkok:ocp:bma_procurement_agencies', qTerm, 15),
          queryWithFallback('bangkok:ocp:bma_procurement_top_suppliers', qTerm, 12),
          queryWithFallback('bangkok:ocp:bma_procurement_contracts', qTerm, 12),
        ]);
        ctx.bmaProcurement = {
          agencies: ags.map((r) => r.record_data),
          suppliers: sups.map((r) => r.record_data),
          contracts: cts.map((r) => r.record_data),
        };
      })().catch(() => {})
    );
  }

  if (needEgpProcurement) {
    tasks.push(
      (async () => {
        const provObj = effectiveProvince !== 'all' ? getProvince(effectiveProvince) : null;
        const qTerm = extractPhase1Query(
          searchQuery,
          /จัดซื้อจัดจ้าง|จัดซื้อ|จัดจ้าง|ผู้รับจ้าง|ผู้ขาย|คู่สัญญา|ผู้เสนอราคา|ผู้เสนอราคารายเดียว|รายเดียว|หน่วยงาน|โครงการ|สัญญา|มูลค่า|วงเงิน|งบประมาณ|ราคากลาง|กรมบัญชีกลาง|e-?gp|e-?bidding|ประกวดราคา|เฉพาะเจาะจง|ตุลาคม|เดือน|ปี|2569|77\s*จังหวัด|จังหวัด/gi
        );
        const askSingleBidder = /รายเดียว|ผู้เสนอราคารายเดียว|แข่งขัน|e-?bidding/i.test(message);

        const sumRes = queryTabularRecords({
          datasetId: 'bangkok:egp:provinces_summary',
          q: provObj ? provObj.name_th : '',
          limit: provObj ? 5 : 15,
        }).catch(() => ({ items: [] }));

        if (provObj) {
          const [sumData, pCts, pAc, pSb] = await Promise.all([
            sumRes,
            queryWithFallback(`${effectiveProvince}:egp:top_contracts`, qTerm, 15),
            queryWithFallback(`${effectiveProvince}:egp:agencies_and_contractors`, qTerm, 20),
            askSingleBidder
              ? queryTabularRecords({
                  datasetId: 'bangkok:egp:single_bidder_ebidding',
                  q: provObj.name_th,
                  limit: 10,
                }).catch(() => ({ items: [] }))
              : Promise.resolve({ items: [] }),
          ]);
          const sumItems = sumData.items || [];
          ctx.egpProcurement = {
            provinces77: sumItems.map((r) => r.record_data),
            provinceSummary:
              sumItems.find((r) => r.record_data?.province_slug === effectiveProvince)?.record_data ||
              sumItems[0]?.record_data ||
              null,
            topAgencies: [],
            topContractors: [],
            topContracts: [],
            singleBidder: (pSb.items || []).map((r) => r.record_data),
            provinceContracts: pCts.map((r) => r.record_data),
            provinceAgenciesAndContractors: pAc.map((r) => r.record_data),
          };
        } else {
          const [sumData, ags, cos, natCts, sbs] = await Promise.all([
            sumRes,
            queryWithFallback('bangkok:egp:top_agencies', qTerm, 12),
            queryWithFallback('bangkok:egp:top_contractors', qTerm, 12),
            queryWithFallback('bangkok:egp:national_top_contracts', qTerm, 12),
            queryWithFallback('bangkok:egp:single_bidder_ebidding', qTerm, 12),
          ]);
          let cts = natCts;
          let topContractsDatasetId = 'bangkok:egp:national_top_contracts';
          if (cts.length === 0) {
            cts = await queryWithFallback('bangkok:egp:top_contracts', qTerm, 12);
            if (cts.length > 0) topContractsDatasetId = 'bangkok:egp:top_contracts';
          }
          ctx.egpProcurement = {
            provinces77: (sumData.items || []).map((r) => r.record_data),
            provinceSummary: null,
            topAgencies: ags.map((r) => r.record_data),
            topContractors: cos.map((r) => r.record_data),
            topContracts: cts.map((r) => r.record_data),
            topContractsDatasetId,
            singleBidder: sbs.map((r) => r.record_data),
            provinceContracts: [],
            provinceAgenciesAndContractors: [],
          };
        }
      })().catch(() => {})
    );
  }

  if (needLaw) {
    tasks.push(
      (async () => {
        const qTerm = extractPhase1Query(
          searchQuery,
          /ราชกิจจานุเบกษา|ราชกิจจา|กฤษฎีกา|ประเภท\s*ก|ประเภท|กฎหมาย|ประกาศ|ฉบับ|ปี|พ\.?ศ\.?|2569|2568|2026|2025/g
        );
        const [catA, latest, kris] = await Promise.all([
          queryWithFallback('bangkok:openlaw:ratchakitcha_2026_laws', qTerm, 15),
          queryWithFallback('bangkok:openlaw:ratchakitcha_latest', qTerm, 15),
          queryWithFallback('bangkok:openlaw:krisdika_2025_laws', qTerm, 12),
        ]);
        ctx.law = {
          catA2026: catA.map((r) => r.record_data),
          latestNotices: latest.map((r) => r.record_data),
          krisdika2025: kris.map((r) => r.record_data),
        };
      })().catch(() => {})
    );
  }

  if (needCourt) {
    tasks.push(
      (async () => {
        const msg = String(message || '');
        const wantCcourt = /ศาลรัฐธรรมนูญ|ตุลาการ|รัฐธรรมนูญ.*มาตรา|มาตรา\s*\d+.*รัฐธรรมนูญ|ระยะเวลาพิจารณาคดี|ccourt|constitutional/i.test(msg);
        const wantCoj = /ศาลยุติธรรม|คดีทุจริต|คดีฟอกเงิน|ฟอกเงิน|ยึดทรัพย์|ปปง\.?|คดีความมั่นคง|ก่อการร้าย|\bcoj\b/i.test(msg);
        const wantSupreme = /ศาลฎีกา|คำพิพากษา.*ฎีกา|ฎีกา|คดีอาญา|บิตคอยน์|มรดก|พินัยกรรม|ละเมิด|หมิ่นประมาท|supreme\s*court|tscc/i.test(msg);
        const wantAdmin = /ศาลปกครอง|คดีปกครอง|อุทาหรณ์.*ปกครอง|อบจ\.|เทศบาล|สัญญาทางปกครอง|admincourt/i.test(msg);
        const wantAll = !wantCcourt && !wantCoj && !wantSupreme && !wantAdmin;

        const qTerm = extractPhase1Query(
          searchQuery,
          /ศาลรัฐธรรมนูญ|ศาลยุติธรรม|ศาลฎีกา|ศาลปกครอง|คำพิพากษา|คำวินิจฉัย|คำสั่งศาล|อุทาหรณ์|คดีปกครอง|คดีทุจริต|คดีฟอกเงิน|ตุลาการ|สถิติ|จำนวนคดี|ระยะเวลาพิจารณาคดี|ชุดปัจจุบัน|รายชื่อ|ล่าสุด|มากที่สุด|ถูกอ้างอิง|อ้างอิง|ตัวอย่าง|น่าสนใจ|เกี่ยวข้อง|เกี่ยวกับ|ศาล|ฎีกา|อะไรบ้าง|มีกี่|ข้อมูล|สรุป|ปี|พ\.?ศ\.?|ของ|หรือ/g
        );

        const [
          yearlyRes,
          sectionsRows,
          justicesRes,
          durationRes,
          catalogRes,
          cojCorruptRes,
          cojMlRes,
          cojSecRes,
          supremeLandRows,
          supremeCrimRows,
          adminLessonsRows,
          adminPubRows,
        ] = await Promise.all([
          wantCcourt || wantAll
            ? queryTabularRecords({ datasetId: 'bangkok:ccourt:yearly_case_stats', q: '', limit: 15 }).catch(() => ({ items: [] }))
            : Promise.resolve({ items: [] }),
          wantCcourt || wantAll
            ? queryWithFallback('bangkok:ccourt:constitution_sections', qTerm, 15)
            : Promise.resolve([]),
          wantCcourt || wantAll
            ? queryTabularRecords({ datasetId: 'bangkok:ccourt:justices', q: '', limit: 12 }).catch(() => ({ items: [] }))
            : Promise.resolve({ items: [] }),
          wantCcourt || wantAll
            ? queryTabularRecords({ datasetId: 'bangkok:ccourt:case_duration', q: '', limit: 12 }).catch(() => ({ items: [] }))
            : Promise.resolve({ items: [] }),
          wantCcourt || wantAll
            ? queryTabularRecords({ datasetId: 'bangkok:ccourt:catalog_links', q: '', limit: 12 }).catch(() => ({ items: [] }))
            : Promise.resolve({ items: [] }),
          wantCoj || wantAll
            ? queryTabularRecords({ datasetId: 'bangkok:coj:corruption_cases', q: '', limit: 15 }).catch(() => ({ items: [] }))
            : Promise.resolve({ items: [] }),
          wantCoj || wantAll
            ? queryTabularRecords({ datasetId: 'bangkok:coj:money_laundering_and_assets', q: '', limit: 40 }).catch(() => ({ items: [] }))
            : Promise.resolve({ items: [] }),
          wantCoj || wantAll
            ? queryTabularRecords({ datasetId: 'bangkok:coj:security_and_terrorism', q: '', limit: 15 }).catch(() => ({ items: [] }))
            : Promise.resolve({ items: [] }),
          wantSupreme || wantAll
            ? queryWithFallback('bangkok:supreme_court:landmark_decisions', qTerm || (/2569/.test(msg) ? '2569' : ''), 15)
            : Promise.resolve([]),
          wantSupreme || wantAll
            ? queryWithFallback('bangkok:supreme_court:criminal_corpus_tscc', qTerm, 12)
            : Promise.resolve([]),
          wantAdmin || wantAll
            ? queryWithFallback('bangkok:admincourt:case_lessons', qTerm, 15)
            : Promise.resolve([]),
          wantAdmin || wantAll
            ? queryWithFallback('bangkok:admincourt:publications', qTerm, 10)
            : Promise.resolve([]),
        ]);

        ctx.court = {
          yearlyStats: (yearlyRes.items || []).map((r) => r.record_data),
          topSections: sectionsRows.map((r) => r.record_data),
          justices: (justicesRes.items || []).map((r) => r.record_data),
          durations: (durationRes.items || []).map((r) => r.record_data),
          catalog: (catalogRes.items || []).map((r) => r.record_data),
          cojCorruption: (cojCorruptRes.items || []).map((r) => r.record_data),
          cojMoneyLaundering: (cojMlRes.items || []).map((r) => r.record_data),
          cojSecurity: (cojSecRes.items || []).map((r) => r.record_data),
          supremeLandmark: supremeLandRows.map((r) => r.record_data),
          supremeCriminal: supremeCrimRows.map((r) => r.record_data),
          adminLessons: adminLessonsRows.map((r) => r.record_data),
          adminPublications: adminPubRows.map((r) => r.record_data),
        };
      })().catch(() => {})
    );
  }

  if (needParliament) {
    tasks.push(
      (async () => {
        const qTerm = extractPhase1Query(
          searchQuery,
          /รัฐสภา|สภาผู้แทนราษฎร|สภาผู้แทน|วุฒิสภา|ผลการลงมติ|ลงมติ|ผลโหวต|โหวต|ร่างกฎหมาย|ร่างพ\.?ร\.?บ\.?|กฎหมาย|พรรคการเมือง|พรรค|องค์กร|ญัตติ|สภา|ส\.?ส\.?|ส\.?ว\.?/g
        );
        const [bills, votes, orgs] = await Promise.all([
          queryWithFallback('bangkok:politigraph:bills', qTerm, 15),
          queryWithFallback('bangkok:politigraph:vote_events', qTerm, 15),
          queryWithFallback('bangkok:politigraph:organizations', qTerm, 20),
        ]);
        ctx.parliament = {
          bills: bills.map((r) => r.record_data),
          voteEvents: votes.map((r) => r.record_data),
          organizations: orgs.map((r) => r.record_data),
        };
      })().catch(() => {})
    );
  }

  if (needTourism) {
    tasks.push(
      (async () => {
        const provObj = effectiveProvince !== 'all' ? getProvince(effectiveProvince) : null;
        const [sumRes, provRes] = await Promise.all([
          queryTabularRecords({
            datasetId: 'bangkok:mots:tourism_77_provinces_summary',
            q: provObj ? provObj.name_th : '',
            limit: provObj ? 5 : 15,
          }).catch(() => ({ items: [] })),
          effectiveProvince !== 'all'
            ? queryTabularRecords({ datasetId: `${effectiveProvince}:mots:tourism_monthly`, q: '', limit: 25 }).catch(() => ({ items: [] }))
            : Promise.resolve({ items: [] }),
        ]);
        ctx.tourism = {
          summary77: (sumRes.items || []).map((r) => r.record_data),
          provinceSummary:
            provObj
              ? (sumRes.items || []).find((r) => r.record_data?.province_slug === effectiveProvince)?.record_data || null
              : null,
          provinceMonthly: (provRes.items || []).map((r) => r.record_data),
        };
      })().catch(() => {})
    );
  }

  if (needEgpProcurement) {
    tasks.push(
      queryTabularRecords({ datasetId: 'bangkok:egp:monthly_timeseries', q: '', limit: 24 })
        .then((res) => {
          ctx.egpTimeseries = (res.items || []).map((r) => r.record_data);
        })
        .catch(() => {})
    );
  }

  if (needPopulation) {
    tasks.push(
      (async () => {
        const provObj = effectiveProvince !== 'all' ? getProvince(effectiveProvince) : null;
        const [pop77, popDist] = await Promise.all([
          queryTabularRecords({ datasetId: 'bangkok:dopa:population_provinces_77', q: provObj ? provObj.name_th : '', limit: provObj ? 5 : 15 }).catch(() => ({ items: [] })),
          provObj ? queryTabularRecords({ datasetId: `${effectiveProvince}:dopa:population_districts`, q: '', limit: 30 }).catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
        ]);
        ctx.dopaPopulation = {
          summary77: (pop77.items || []).map((r) => r.record_data),
          provinceRow: provObj ? (pop77.items || []).find((r) => r.record_data?.province_slug === effectiveProvince)?.record_data || (pop77.items || [])[0]?.record_data || null : null,
          districts: (popDist.items || []).map((r) => r.record_data),
        };
      })().catch(() => {})
    );
  }

  if (needDbd) {
    tasks.push(
      queryTabularRecords({ datasetId: 'bangkok:dbd:egp_contractors_registry', q: '', limit: 15 })
        .then((res) => {
          ctx.dbdRegistry = (res.items || []).map((r) => r.record_data);
        })
        .catch(() => {})
    );
  }

  if (needHealthHdc) {
    tasks.push(
      (async () => {
        const provObj = effectiveProvince !== 'all' ? getProvince(effectiveProvince) : null;
        const res = await queryTabularRecords({ datasetId: 'bangkok:moph:hdc_provinces_summary', q: provObj ? provObj.name_th : '', limit: provObj ? 5 : 15 }).catch(() => ({ items: [] }));
        ctx.mophHdc = {
          summary77: (res.items || []).map((r) => r.record_data),
          provinceRow: provObj ? (res.items || []).find((r) => r.record_data?.province_slug === effectiveProvince)?.record_data || (res.items || [])[0]?.record_data || null : null,
        };
      })().catch(() => {})
    );
  }

  if (needEducationMoe) {
    tasks.push(
      (async () => {
        const provObj = effectiveProvince !== 'all' ? getProvince(effectiveProvince) : null;
        const [pRes, gRes] = await Promise.all([
          queryTabularRecords({ datasetId: 'bangkok:moe:education_provinces_77', q: provObj ? provObj.name_th : '', limit: provObj ? 5 : 15 }).catch(() => ({ items: [] })),
          queryTabularRecords({ datasetId: 'bangkok:moe:students_by_grade', q: '', limit: 15 }).catch(() => ({ items: [] })),
        ]);
        ctx.moeEducation = {
          summary77: (pRes.items || []).map((r) => r.record_data),
          provinceRow: provObj ? (pRes.items || []).find((r) => r.record_data?.province_slug === effectiveProvince)?.record_data || (pRes.items || [])[0]?.record_data || null : null,
          byGrade: (gRes.items || []).map((r) => r.record_data),
        };
      })().catch(() => {})
    );
  }

  if (needRoadAccident) {
    tasks.push(
      (async () => {
        const provObj = effectiveProvince !== 'all' ? getProvince(effectiveProvince) : null;
        const [pRes, rRes] = await Promise.all([
          queryTabularRecords({ datasetId: 'bangkok:ddc:road_accidents_provinces_77', q: provObj ? provObj.name_th : '', limit: provObj ? 5 : 15 }).catch(() => ({ items: [] })),
          queryTabularRecords({ datasetId: 'bangkok:ddc:road_accident_rates_yearly', q: '', limit: 10 }).catch(() => ({ items: [] })),
        ]);
        ctx.roadAccidents = {
          summary77: (pRes.items || []).map((r) => r.record_data),
          provinceRow: provObj ? (pRes.items || []).find((r) => r.record_data?.province_slug === effectiveProvince)?.record_data || (pRes.items || [])[0]?.record_data || null : null,
          yearlyRates: (rRes.items || []).map((r) => r.record_data),
        };
      })().catch(() => {})
    );
  }

  if (needDatasets) {
    tasks.push(
      (async () => {
        if (needFinance) {
          const financeTerms = pickFinanceTerms(message);
          const isAudit = isFinanceAuditQuery(message);
          const [lists, tabRes] = await Promise.all([
            Promise.all(
              financeTerms.map((term) =>
                listDatasets({ province: effectiveProvince, q: term, limit: 12 }).catch(() => ({ items: [] }))
              )
            ),
            hybridSearch({ q: financeTerms[0], province: effectiveProvince, type: 'tabular', limit: 5 }).catch(() => ({})),
          ]);
          const seenIds = new Set();
          const scored = [];
          for (const list of lists) {
            for (const d of list.items || []) {
              if (!d?.id || seenIds.has(d.id)) continue;
              seenIds.add(d.id);
              const score = scoreFinanceDataset(d, message);
              if (score > 0) {
                scored.push({ d, score });
              }
            }
          }
          scored.sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            const tA = new Date(a.d.source_modified_at || a.d.updated_at || 0).getTime() || 0;
            const tB = new Date(b.d.source_modified_at || b.d.updated_at || 0).getTime() || 0;
            return tB - tA;
          });
          let datasets = scored.slice(0, 6).map((x) => x.d);
          let isCategoryFallback = false;

          if (datasets.length === 0 && effectiveProvince !== 'all') {
            const econ = await listDatasets({ province: effectiveProvince, category: 'economy', limit: 6 }).catch(() => ({ items: [] }));
            if ((econ.items || []).length > 0) {
              datasets = econ.items.slice(0, 6);
              isCategoryFallback = true;
            }
          }

          const tabular = (tabRes.tabular_records || []).filter((r) =>
            FINANCE_CORE_RE.test(stripFiscalYear(`${r.row_text || ''} ${JSON.stringify(r.record_data || {})}`))
          );

          ctx.search = {
            query: financeTerms.join(' / '),
            finance: true,
            isAudit,
            isCategoryFallback,
            fallbackKeyword,
            datasets,
            tabular_records: tabular,
            news: [],
          };
          return;
        }

        const res = await hybridSearch({
          q: searchQuery,
          province: effectiveProvince,
          type: 'all',
          limit: 8,
        });
        let datasets = res.datasets || [];
        let tabular = res.tabular_records || [];
        if (datasets.length > 0 && (searchQuery || fallbackKeyword)) {
          const kw = (fallbackKeyword || searchQuery).toLowerCase();
          const matched = datasets.filter((d) => {
            const hay = `${d.title || ''} ${d.description || ''} ${(d.tags || []).join(' ')} ${d.organization || ''}`.toLowerCase();
            return hay.includes(kw);
          });
          if (matched.length > 0) datasets = matched;
        }
        if (datasets.length === 0 && fallbackKeyword && fallbackKeyword !== searchQuery) {
          const fallback = await listDatasets({
            province: effectiveProvince,
            q: fallbackKeyword,
            limit: 6,
          });
          datasets = fallback.items || [];
        }
        ctx.search = {
          query: searchQuery,
          finance: false,
          isAudit: false,
          isCategoryFallback: false,
          fallbackKeyword,
          datasets,
          tabular_records: tabular,
          news: res.news || [],
        };
      })().catch(() => {})
    );
  }

  await Promise.all(tasks);
  return ctx;
}

