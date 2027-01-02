import { getActiveProvinces } from '../../connectors/provinces.mjs';
import { ACTIVE_SLUGS, formatProvinceShort } from './province_scope.mjs';
import { formatThaiTime } from './formatters.mjs';

// ============================================================
// Mode A: Multi-Key LLM Synthesis (Gemini -> Groq -> Grounded RAG)
// ============================================================

export function parseApiKeys(...rawValues) {
  const out = [];
  const seen = new Set();
  for (const raw of rawValues) {
    if (!raw) continue;
    for (const part of String(raw).split(/[\s,;]+/)) {
      const key = part.trim().replace(/^["']|["']$/g, '');
      if (!key || key.startsWith('$') || seen.has(key)) continue;
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

export function createKeyPool(name) {
  return {
    name,
    cursor: 0,
    cooldowns: new Map(),
  };
}

export function pickPoolKeys(pool, keys, now = Date.now()) {
  if (!Array.isArray(keys) || keys.length === 0) return [];
  const start = pool.cursor % keys.length;
  pool.cursor = (start + 1) % keys.length;

  const ready = [];
  for (let offset = 0; offset < keys.length; offset++) {
    const idx = (start + offset) % keys.length;
    const key = keys[idx];
    const until = pool.cooldowns.get(key) || 0;
    if (until <= now) {
      if (until > 0) pool.cooldowns.delete(key);
      ready.push({ key, slot: idx + 1, total: keys.length });
    }
  }
  return ready;
}

export function markKeyCooldown(pool, key, status, now = Date.now()) {
  let ms = 15_000;
  if (status === 401 || status === 403) ms = 600_000;
  else if (status === 429) ms = 60_000;
  pool.cooldowns.set(key, now + ms);
}

const geminiKeyPool = createKeyPool('gemini');
const groqKeyPool = createKeyPool('groq');

export function getGeminiKeys() {
  return parseApiKeys(
    process.env.GOOGLE_GEMINI_API_KEY,
    process.env.GEMINI_API_KEYS,
    process.env.GEMINI_API_KEY
  );
}

export function getGroqKeys() {
  return parseApiKeys(process.env.GROQ_API_KEY, process.env.GROQ_API_KEYS);
}

export function getLlmProviderSummary() {
  return {
    gemini_keys: getGeminiKeys().length,
    groq_keys: getGroqKeys().length,
  };
}

export function buildCompactContextForLlm(scope, intents, ctx) {
  const compact = {
    current_time_th: formatThaiTime(new Date().toISOString()),
    province_scope: scope.provinceLabel,
    province_slug: scope.effectiveProvince,
    unlaunched_province: scope.unlaunchedProvince,
    active_province_names: getActiveProvinces().map((p) => p.name_th),
    intents,
    stats: ctx.stats
      ? {
          datasets_count: ctx.stats.datasets_count,
          resources_count: ctx.stats.resources_count,
          tabular_records_count: ctx.stats.tabular_records_count,
          env_readings_count: ctx.stats.env_readings_count,
          news_count: ctx.stats.news_count,
          last_synced_at: ctx.stats.last_synced_at,
        }
      : null,
  };

  const matchedSet = new Set(scope.matchedActive || []);
  const prioritizeMatched = (rows) => {
    if (matchedSet.size === 0) return rows;
    return [
      ...rows.filter((r) => matchedSet.has(r.province_slug)),
      ...rows.filter((r) => !matchedSet.has(r.province_slug)),
    ];
  };

  if (ctx.env.hotspots.length > 0) {
    compact.hotspots = {
      total_24h: ctx.env.totalHotspots,
      provinces: prioritizeMatched(ctx.env.hotspots).slice(0, 15).map((r) => ({
        province: formatProvinceShort(r.province_slug),
        count_24h: r.primary_value,
        status: r.status_label,
        max_frp_mw: r.metrics?.max_frp_mw ?? null,
        observed_at: r.observed_at,
      })),
    };
  }
  if (ctx.env.air.length > 0) {
    const baseList =
      scope.effectiveProvince === 'all'
        ? prioritizeMatched([
            ...ctx.env.air.filter((r) => matchedSet.has(r.province_slug)),
            ...ctx.env.airTopDistinct,
          ]).filter((r, i, arr) => arr.findIndex((x) => x.id === r.id) === i)
        : ctx.env.air;
    compact.pm25 = {
      total_stations: ctx.env.air.length,
      stations: baseList.slice(0, 15).map((r) => ({
        province: formatProvinceShort(r.province_slug),
        station: r.station_name,
        district: r.district,
        pm25_ug_m3: r.primary_value,
        aqi: r.metrics?.aqi ?? null,
        status: r.status_label,
        observed_at: r.observed_at,
      })),
    };
  }
  if (ctx.env.dams.length > 0) {
    compact.dams = prioritizeMatched(ctx.env.dams).slice(0, 50).map((d) => ({
      province: formatProvinceShort(d.province_slug),
      name: d.station_name,
      storage_pct: d.primary_value,
      storage_mcm: d.metrics?.dam_storage_mcm ?? null,
      basin: d.metrics?.basin ?? null,
      status: d.status_label,
      observed_at: d.observed_at,
    }));
  }
  if (ctx.env.water.length > 0) {
    compact.water_levels = ctx.env.water.slice(0, 8).map((w) => ({
      province: formatProvinceShort(w.province_slug),
      station: w.station_name,
      river: w.metrics?.river ?? null,
      value: w.primary_value,
      unit: w.primary_unit,
      status: w.status_label,
      diff_wl_bank: w.metrics?.diff_wl_bank ?? null,
      diff_wl_bank_text: w.metrics?.diff_wl_bank_text ?? null,
      observed_at: w.observed_at,
    }));
  }
  if (ctx.env.rain.length > 0) {
    compact.rainfall_24h = ctx.env.rain.slice(0, 6).map((r) => ({
      province: formatProvinceShort(r.province_slug),
      station: r.station_name,
      mm: r.primary_value,
      status: r.status_label,
      observed_at: r.observed_at,
    }));
  }
  if (ctx.env.weather.length > 0) {
    compact.weather = ctx.env.weather.slice(0, 8).map((w) => ({
      province: formatProvinceShort(w.province_slug),
      station: w.station_name,
      temp_c: w.primary_value,
      min_temp_c: w.metrics?.min_temp_c ?? null,
      max_temp_c: w.metrics?.max_temp_c ?? null,
      humidity_pct: w.metrics?.relative_humidity_pct ?? null,
      status: w.status_label,
      observed_at: w.observed_at,
    }));
  }
  if ((ctx.earthquakes?.rows?.length || 0) > 0 || (ctx.env.earthquakes?.length || 0) > 0) {
    compact.earthquakes = {
      source: 'กองเฝ้าระวังแผ่นดินไหว กรมอุตุนิยมวิทยา (TMD)',
      total_tracked: ctx.earthquakes?.total || ctx.env.earthquakes?.length || 0,
      province_events: (ctx.earthquakes?.provinceRows || []).slice(0, 6).map((r) => r.record_data),
      recent_events: (ctx.earthquakes?.rows || []).slice(0, 12).map((r) => r.record_data),
      live_telemetry: (ctx.env.earthquakes || []).slice(0, 6).map((r) => ({
        province: formatProvinceShort(r.province_slug),
        origin: r.station_name,
        magnitude: r.primary_value,
        depth_km: r.metrics?.depth_km ?? null,
        status: r.status_label,
        in_thailand: r.metrics?.in_thailand ?? null,
        observed_at: r.observed_at,
        link: r.metrics?.link ?? null,
      })),
    };
  }
  if (ctx.traffy.rows.length > 0 || ctx.traffy.provinceStat || (ctx.traffy.topProvinces?.length || 0) > 0) {
    compact.traffy = {
      province_stat: ctx.traffy.provinceStat || null,
      top_provinces_77: (ctx.traffy.topProvinces || []).slice(0, 15),
      live_feed_label: ctx.traffy.liveLabel || null,
      total_synced: ctx.traffy.total,
      filtered_by: ctx.traffy.filteredBy,
      by_category: ctx.traffy.byCategory,
      by_status: ctx.traffy.byStatus,
      latest_tickets: ctx.traffy.rows.slice(0, 10).map((r) => r.record_data),
    };
  }
  if (ctx.districts.rows.length > 0) {
    compact.districts = {
      dataset_id: ctx.districts.datasetId,
      total: ctx.districts.total,
      rows: ctx.districts.rows.slice(0, 50).map((r) => r.record_data),
    };
  }
  if (ctx.news.length > 0) {
    compact.news = ctx.news.slice(0, 6).map((n) => ({
      province: formatProvinceShort(n.province_slug),
      title: n.title,
      agency: n.agency,
      published_at: n.published_at,
      url: n.url,
    }));
  }
  if (ctx.search.datasets.length > 0) {
    compact.datasets = ctx.search.datasets.slice(0, 6).map((d) => ({
      id: d.id,
      province: formatProvinceShort(d.province_slug),
      title: d.title,
      organization: d.organization,
      formats: d.formats,
      updated_at: d.source_modified_at || d.updated_at,
      description: String(d.description || '').slice(0, 180),
    }));
  }
  if (ctx.search.tabular_records.length > 0) {
    compact.tabular_samples = ctx.search.tabular_records.slice(0, 6).map((r) => ({
      dataset_id: r.dataset_id,
      data: r.record_data,
    }));
  }
  const ov = ctx.oversight;
  if (ov) {
    if ((ov.saoReports?.length || 0) > 0 || (ov.saoEntitiesTotal || 0) > 0) {
      compact.sao_oversight = {
        audited_entities_total: ov.saoEntitiesTotal || 0,
        audited_entities_sample: (ov.saoEntities || []).slice(0, 10).map((r) => r.record_data),
        audit_reports_total: ov.saoReportsTotal || 0,
        audit_reports: (ov.saoReports || []).slice(0, 8).map((r) => r.record_data),
      };
    }
    if ((ov.naccItems?.length || 0) > 0) {
      compact.nacc_oversight = {
        total: ov.naccTotal || 0,
        items: (ov.naccItems || []).slice(0, 8).map((r) => r.record_data),
        legal_note: 'การชี้มูลของ ป.ป.ช. ยังไม่ถือเป็นที่สุด ผู้ถูกกล่าวหายังเป็นผู้บริสุทธิ์จนกว่าศาลจะมีคำพิพากษาถึงที่สุด',
      };
    }
    if ((ov.crossNews?.length || 0) > 0 || (ov.crossDatasets?.length || 0) > 0) {
      compact.cross_province_oversight = {
        datasets: (ov.crossDatasets || []).slice(0, 6).map((d) => ({
          province: formatProvinceShort(d.province_slug),
          title: d.title,
          organization: d.organization,
        })),
        recent_items: (ov.crossNews || []).slice(0, 10).map((n) => ({
          province: formatProvinceShort(n.province_slug),
          title: n.title,
          agency: n.agency,
          published_at: n.published_at,
        })),
      };
    }
  }
  if ((ctx.nationalBudget?.ministries?.length || 0) > 0) {
    compact.national_budget = {
      source: 'WeVis Thailand Open Budget / สำนักงบประมาณ (พ.ศ. 2568–2570)',
      total_fy2570_note: 'รวมวงเงิน พ.ร.บ. งบประมาณฯ ปี 2570 = 3,788,000 ล้านบาท (3.788 ล้านล้านบาท)',
      ministries: ctx.nationalBudget.ministries.slice(0, 33),
      top_agencies: (ctx.nationalBudget.agencies || []).slice(0, 10),
      top_items: (ctx.nationalBudget.topItems || []).slice(0, 10),
      selected_province_explicit_budget: ctx.nationalBudget.selectedProvinceRow || null,
      provinces_top: (ctx.nationalBudget.provinces || []).slice(0, 15),
    };
  }
  if ((ctx.bmaProcurement?.agencies?.length || 0) > 0) {
    compact.bma_procurement = {
      source: 'กรุงเทพมหานคร / Open Contracting Partnership (Publication 158, CC BY 4.0)',
      agencies_top: ctx.bmaProcurement.agencies.slice(0, 12),
      suppliers_top: (ctx.bmaProcurement.suppliers || []).slice(0, 10),
      contracts_top: (ctx.bmaProcurement.contracts || []).slice(0, 10),
    };
  }
  const egp = ctx.egpProcurement || {};
  if (
    egp.provinceSummary ||
    (egp.provinces77?.length || 0) > 0 ||
    (egp.provinceContracts?.length || 0) > 0 ||
    (egp.singleBidder?.length || 0) > 0
  ) {
    compact.cgd_egp_procurement = {
      source: 'กรมบัญชีกลาง e-GP Open Data Batch ตุลาคม 2569 · 199,083 สัญญา · 77 จังหวัด · 79,243.25 ล้านบาท',
      national_totals_oct_2569: {
        unique_projects: 197502,
        valid_contracts: 199083,
        total_budget_million_thb: 83447.26,
        total_contract_million_thb: 79243.25,
        ebidding_contracts: 5649,
        ebidding_million_thb: 35591.39,
        direct_contracts: 192298,
        single_bidder_ebidding_projects: 1094,
        single_bidder_ebidding_million_thb: 7896.98,
      },
      province_summary: egp.provinceSummary || null,
      provinces_77_top: (egp.provinces77 || []).slice(0, 15),
      top_agencies: (egp.topAgencies || []).slice(0, 10),
      top_contractors: (egp.topContractors || []).slice(0, 10),
      top_contracts: (egp.topContracts || []).slice(0, 10),
      province_contracts: (egp.provinceContracts || []).slice(0, 12),
      province_agencies_and_contractors: (egp.provinceAgenciesAndContractors || []).slice(0, 16),
      single_bidder_ebidding_top: (egp.singleBidder || []).slice(0, 10),
      single_bidder_note:
        'single_bidder_ebidding เป็นตัวชี้วัดเชิงสถิติด้านจำนวนผู้ยื่นเสนอราคาเท่านั้น มิได้หมายความหรือกล่าวหาว่ามีการทุจริตหรือผิดกฎหมาย',
    };
  }
  if ((ctx.law?.catA2026?.length || 0) > 0 || (ctx.law?.latestNotices?.length || 0) > 0) {
    compact.open_law = {
      source: 'Open Law Data Thailand (สลค. ราชกิจจานุเบกษา 2569 + กฤษฎีกา 2568, CC BY 4.0)',
      ratchakitcha_2026_cat_a: (ctx.law.catA2026 || []).slice(0, 12),
      ratchakitcha_latest_notices: (ctx.law.latestNotices || []).slice(0, 10),
      krisdika_2025_laws: (ctx.law.krisdika2025 || []).slice(0, 10),
    };
  }
  if (
    (ctx.court?.yearlyStats?.length || 0) > 0 ||
    (ctx.court?.topSections?.length || 0) > 0 ||
    (ctx.court?.justices?.length || 0) > 0
  ) {
    compact.constitutional_court = {
      source: 'สำนักงานศาลรัฐธรรมนูญ Open Data (opendata.constitutionalcourt.or.th)',
      yearly_stats: (ctx.court.yearlyStats || []).slice(0, 10),
      constitution_sections: (ctx.court.topSections || []).slice(0, 12),
      justices: (ctx.court.justices || []).slice(0, 12),
      case_duration: (ctx.court.durations || []).slice(0, 9),
      official_portals: (ctx.court.catalog || []).slice(0, 8),
    };
  }
  if (
    (ctx.court?.cojCorruption?.length || 0) > 0 ||
    (ctx.court?.cojMoneyLaundering?.length || 0) > 0 ||
    (ctx.court?.cojSecurity?.length || 0) > 0
  ) {
    compact.courts_of_justice = {
      source: 'สำนักงานศาลยุติธรรม COJ Open Data (opendata.coj.go.th)',
      corruption_cases: (ctx.court.cojCorruption || []).slice(0, 15),
      money_laundering_and_assets: (ctx.court.cojMoneyLaundering || []).slice(0, 35),
      security_and_terrorism: (ctx.court.cojSecurity || []).slice(0, 15),
    };
  }
  if ((ctx.court?.supremeLandmark?.length || 0) > 0 || (ctx.court?.supremeCriminal?.length || 0) > 0) {
    compact.supreme_court = {
      source: 'ศาลฎีกา / ThaiLawOnline (CC BY 4.0) & TSCC Academic Corpus',
      landmark_decisions: (ctx.court.supremeLandmark || []).slice(0, 15),
      criminal_corpus_tscc: (ctx.court.supremeCriminal || []).slice(0, 10),
    };
  }
  if ((ctx.court?.adminLessons?.length || 0) > 0 || (ctx.court?.adminPublications?.length || 0) > 0) {
    compact.administrative_court = {
      source: 'สำนักงานศาลปกครอง (ACL Library — aclib.admincourt.go.th)',
      case_lessons: (ctx.court.adminLessons || []).slice(0, 15),
      publications: (ctx.court.adminPublications || []).slice(0, 8),
    };
  }
  if (
    compact.constitutional_court ||
    compact.courts_of_justice ||
    compact.supreme_court ||
    compact.administrative_court
  ) {
    compact.courts_coverage_note =
      'เชื่อมต่อข้อมูลครบทั้ง 3 ระบบศาลพลเรือนไทยแล้ว (ศาลรัฐธรรมนูญ, ศาลยุติธรรม/ศาลฎีกา, ศาลปกครอง); มีเพียงศาลทหารที่ไม่มี Open Data API สาธารณะ';
  }
  if ((ctx.parliament?.voteEvents?.length || 0) > 0 || (ctx.parliament?.bills?.length || 0) > 0) {
    compact.parliament = {
      source: 'WeVis Politigraph Open GraphQL API',
      vote_events: (ctx.parliament.voteEvents || []).slice(0, 12),
      bills: (ctx.parliament.bills || []).slice(0, 12),
      organizations: (ctx.parliament.organizations || []).slice(0, 15),
    };
  }
  if (ctx.tourism?.provinceSummary || (ctx.tourism?.summary77?.length || 0) > 0) {
    compact.mots_tourism = {
      source: 'กระทรวงการท่องเที่ยวและกีฬา (MOTS · 2562–ก.ย. 2569)',
      province_summary: ctx.tourism.provinceSummary || null,
      province_series_20rows: (ctx.tourism.provinceMonthly || []).slice(0, 20),
      top_provinces_77: (ctx.tourism.summary77 || []).slice(0, 15),
    };
  }
  if (ctx.search.isAudit) {
    compact.finance_audit_note = {
      can_detect_fraud_or_suspicious: false,
      official_audit_sources: ['e-GP (gprocurement.go.th)', 'ป.ป.ช. (nacc.go.th)', 'สตง. (audit.go.th)'],
    };
  }

  return compact;
}

export function buildLlmSystemPrompt() {
  return (
    `คุณคือผู้ช่วย AI ของศูนย์ข้อมูลเปิดภาครัฐไทย (ครอบคลุมครบทั้ง ${ACTIVE_SLUGS.size} จังหวัดทั่วประเทศไทย) พร้อมข้อมูล 928 อำเภอ/เขต (DOPA), จัดซื้อจัดจ้างภาครัฐ e-GP 77 จังหวัด (กรมบัญชีกลาง ต.ค. 2569: 199,083 สัญญา), งบประมาณแผ่นดิน พ.ศ. 2568–2570 (WeVis Open Budget), จัดซื้อจัดจ้าง กทม. (OCDS Publication 158), ราชกิจจานุเบกษา 2569/กฤษฎีกา 2568 (Open Law Data Thailand), รัฐสภา/ผลลงมติ (WeVis Politigraph), ข้อมูล 3 ระบบศาลไทย (ศาลรัฐธรรมนูญ + ศาลยุติธรรม COJ/ศาลฎีกา + ศาลปกครอง), สถิติท่องเที่ยว 77 จังหวัด (MOTS 2562–2569), รายงานแผ่นดินไหว TMD และ Traffy Fondue\n` +
    'กติกาสำคัญ:\n' +
    '1. ตอบเป็นภาษาไทยที่กระชับ เป็นธรรมชาติ อ่านง่าย ใช้หัวข้อ ### และรายการ - กับตัวหนา **ตัวเลขสำคัญ** (ห้ามใช้ตาราง Markdown เพราะหน้าจอมือถือแสดงเป็นหัวข้อและรายการ)\n' +
    '2. ใช้เฉพาะข้อเท็จจริง ตัวเลข ชื่อสถานี ชื่อชุดข้อมูล ชื่อหน่วยงาน และเวลาจาก CONTEXT ที่ให้มาเท่านั้น ห้ามเดาหรือแต่งข้อมูลขึ้นเองเด็ดขาด\n' +
    '3. หากข้อมูลเป็นจังหวัดที่ยังไม่เปิด (unlaunched_province) หรือไม่มีข้อมูลนั้นใน CONTEXT ให้แจ้งตรงๆ อย่างสุภาพ พร้อมแนะนำจังหวัดหรือหัวข้อที่มีข้อมูลในระบบ\n' +
    '4. ระบุหน่วยและวันเวลาอ้างอิงให้ชัดเจนเมื่อกล่าวถึงค่าตรวจวัดหรืองบประมาณ\n' +
    '5. หากผู้ใช้ถามเรื่องงบที่น่าสงสัย ทุจริต ป.ป.ช. สตง. หรือ e-bidding ผู้เสนอราคารายเดียว ให้ชี้แจงว่าระบบไม่ได้ตัดสินความผิดเอง สำหรับ single_bidder_ebidding (ผู้เสนอราคารายเดียว) จาก cgd_egp_procurement ให้ระบุชัดเจนว่าเป็นเพียงตัวชี้วัดระดับการแข่งขันเชิงสถิติจากข้อมูลเปิดกรมบัญชีกลาง ไม่ใช่ข้อกล่าวหาหรือหลักฐานการทุจริต และหากมีข้อมูลจริงจาก sao_oversight หรือ nacc_oversight ให้สรุปประเด็นสำคัญอย่างตรงไปตรงมาพร้อมหมายเหตุทางกฎหมายว่าการชี้มูลของ ป.ป.ช. ยังไม่ถือเป็นที่สุดจนกว่าศาลจะมีคำพิพากษาถึงที่สุด และแนะนำแหล่งทางการ (e-GP, ป.ป.ช., สตง.) เพิ่มเติม\n' +
    '6. หากมีชุดข้อมูลใน CONTEXT ให้แนะนำสั้นๆ ท้ายคำตอบว่าสามารถกดปุ่มแหล่งอ้างอิงด้านล่างเพื่อเปิดดูตารางและไฟล์ดาวน์โหลดได้'
  );
}

export function buildLlmUserPrompt(message, scope, intents, ctx) {
  const contextJson = JSON.stringify(buildCompactContextForLlm(scope, intents, ctx));
  return `CONTEXT (ข้อมูลจริงจากฐานข้อมูลกลาง):\n${contextJson}\n\nคำถามผู้ใช้:\n${message}`;
}

class LlmProviderError extends Error {
  constructor(message, { status = 0, retryableKey = true } = {}) {
    super(message);
    this.status = status;
    this.retryableKey = retryableKey;
  }
}

async function synthesizeWithGeminiKey(apiKey, systemPrompt, history, userPrompt, timeoutMs) {
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const contents = [];
  const safeHistory = Array.isArray(history) ? history.slice(-6) : [];
  for (const turn of safeHistory) {
    const role = turn?.role === 'assistant' || turn?.role === 'model' ? 'model' : 'user';
    const text = String(turn?.content || '').trim().slice(0, 600);
    if (!text) continue;
    contents.push({ role, parts: [{ text }] });
  }
  contents.push({ role: 'user', parts: [{ text: userPrompt }] });

  const generationConfig = {
    temperature: 0.2,
    maxOutputTokens: 1200,
  };
  if (model.startsWith('gemini-2.5')) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const isInvalidKey = res.status === 400 && /API_KEY_INVALID|API key not valid/i.test(errText);
    const effectiveStatus = isInvalidKey ? 401 : res.status;
    throw new LlmProviderError(`Gemini HTTP ${effectiveStatus}`, {
      status: effectiveStatus,
      retryableKey: effectiveStatus !== 400,
    });
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts
    ?.filter((p) => !p?.thought)
    .map((p) => p?.text || '')
    .join('')
    .trim();
  if (!text) {
    throw new LlmProviderError('Gemini returned empty text', { status: 502, retryableKey: true });
  }
  return text;
}

async function synthesizeWithGroqKey(apiKey, systemPrompt, history, userPrompt, timeoutMs) {
  const model = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
  const messages = [{ role: 'system', content: systemPrompt }];
  const safeHistory = Array.isArray(history) ? history.slice(-6) : [];
  for (const turn of safeHistory) {
    const role = turn?.role === 'assistant' || turn?.role === 'model' ? 'assistant' : 'user';
    const text = String(turn?.content || '').trim().slice(0, 600);
    if (!text) continue;
    messages.push({ role, content: text });
  }
  messages.push({ role: 'user', content: userPrompt });

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.2,
      max_tokens: 1200,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const effectiveStatus = res.status;
    throw new LlmProviderError(`Groq HTTP ${effectiveStatus}`, {
      status: effectiveStatus,
      retryableKey: effectiveStatus !== 400,
    });
  }

  const data = await res.json();
  const text = String(data?.choices?.[0]?.message?.content || '').trim();
  if (!text) {
    throw new LlmProviderError('Groq returned empty text', { status: 502, retryableKey: true });
  }
  return text;
}

async function tryProviderPool({ pool, keys, invoke, deadline }) {
  const candidates = pickPoolKeys(pool, keys);
  for (const { key, slot, total } of candidates) {
    const remaining = deadline - Date.now();
    if (remaining < 1500) break;
    const timeoutMs = Math.min(10_000, remaining);
    try {
      return await invoke(key, timeoutMs);
    } catch (err) {
      const status = err instanceof LlmProviderError ? err.status : 0;
      const retryableKey = err instanceof LlmProviderError ? err.retryableKey : true;
      markKeyCooldown(pool, key, status);
      const reason = status ? `HTTP ${status}` : err?.name || 'network_error';
      console.warn(`[ask-ai] ${pool.name} key #${slot}/${total} failed (${reason})`);
      if (!retryableKey) break;
    }
  }
  return '';
}

export async function synthesizeWithLlmProviders(message, history, scope, intents, ctx) {
  const geminiKeys = getGeminiKeys();
  const groqKeys = getGroqKeys();
  if (geminiKeys.length === 0 && groqKeys.length === 0) {
    return { answer: '', mode: 'grounded_rag' };
  }

  const systemPrompt = buildLlmSystemPrompt();
  const userPrompt = buildLlmUserPrompt(message, scope, intents, ctx);
  const deadline = Date.now() + 18_000;

  if (geminiKeys.length > 0) {
    const geminiAnswer = await tryProviderPool({
      pool: geminiKeyPool,
      keys: geminiKeys,
      deadline,
      invoke: (key, timeoutMs) =>
        synthesizeWithGeminiKey(key, systemPrompt, history, userPrompt, timeoutMs),
    });
    if (geminiAnswer) return { answer: geminiAnswer, mode: 'gemini' };
  }

  if (groqKeys.length > 0) {
    const groqAnswer = await tryProviderPool({
      pool: groqKeyPool,
      keys: groqKeys,
      deadline,
      invoke: (key, timeoutMs) =>
        synthesizeWithGroqKey(key, systemPrompt, history, userPrompt, timeoutMs),
    });
    if (groqAnswer) return { answer: groqAnswer, mode: 'groq' };
  }

  return { answer: '', mode: 'grounded_rag' };
}

function combineSignals(timeoutMs, externalSignal) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!externalSignal) return timeoutSignal;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([timeoutSignal, externalSignal]);
  }
  const ac = new AbortController();
  const abortFrom = (sig) => {
    if (!ac.signal.aborted) ac.abort(sig.reason);
  };
  if (externalSignal.aborted) abortFrom(externalSignal);
  else externalSignal.addEventListener('abort', () => abortFrom(externalSignal), { once: true });
  timeoutSignal.addEventListener('abort', () => abortFrom(timeoutSignal), { once: true });
  return ac.signal;
}

async function parseSseLines(bodyStream, onDataLine, signal) {
  if (!bodyStream) return;
  const reader = bodyStream.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  try {
    while (true) {
      if (signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') continue;
        onDataLine(dataStr);
      }
    }
    if (buffer.trim().startsWith('data:')) {
      const dataStr = buffer.trim().slice(5).trim();
      if (dataStr && dataStr !== '[DONE]') onDataLine(dataStr);
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore stream cancel errors
    }
  }
}

async function streamWithGeminiKey(apiKey, systemPrompt, history, userPrompt, timeoutMs, { onDelta, signal } = {}) {
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const contents = [];
  const safeHistory = Array.isArray(history) ? history.slice(-6) : [];
  for (const turn of safeHistory) {
    const role = turn?.role === 'assistant' || turn?.role === 'model' ? 'model' : 'user';
    const text = String(turn?.content || '').trim().slice(0, 600);
    if (!text) continue;
    contents.push({ role, parts: [{ text }] });
  }
  contents.push({ role: 'user', parts: [{ text: userPrompt }] });

  const generationConfig = {
    temperature: 0.2,
    maxOutputTokens: 1200,
  };
  if (model.startsWith('gemini-2.5')) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig,
    }),
    signal: combineSignals(timeoutMs, signal),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const isInvalidKey = res.status === 400 && /API_KEY_INVALID|API key not valid/i.test(errText);
    const effectiveStatus = isInvalidKey ? 401 : res.status;
    throw new LlmProviderError(`Gemini HTTP ${effectiveStatus}`, {
      status: effectiveStatus,
      retryableKey: effectiveStatus !== 400,
    });
  }

  let fullText = '';
  await parseSseLines(
    res.body,
    (dataStr) => {
      try {
        const parsed = JSON.parse(dataStr);
        const chunk = parsed?.candidates?.[0]?.content?.parts
          ?.filter((p) => !p?.thought)
          .map((p) => p?.text || '')
          .join('');
        if (chunk) {
          fullText += chunk;
          onDelta?.(chunk);
        }
      } catch {
        // ignore malformed SSE chunk
      }
    },
    signal
  );

  if (!fullText.trim()) {
    throw new LlmProviderError('Gemini stream returned empty text', { status: 502, retryableKey: true });
  }
  return fullText.trim();
}

async function streamWithGroqKey(apiKey, systemPrompt, history, userPrompt, timeoutMs, { onDelta, signal } = {}) {
  const model = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
  const messages = [{ role: 'system', content: systemPrompt }];
  const safeHistory = Array.isArray(history) ? history.slice(-6) : [];
  for (const turn of safeHistory) {
    const role = turn?.role === 'assistant' || turn?.role === 'model' ? 'assistant' : 'user';
    const text = String(turn?.content || '').trim().slice(0, 600);
    if (!text) continue;
    messages.push({ role, content: text });
  }
  messages.push({ role: 'user', content: userPrompt });

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.2,
      max_tokens: 1200,
      stream: true,
    }),
    signal: combineSignals(timeoutMs, signal),
  });

  if (!res.ok) {
    const effectiveStatus = res.status;
    throw new LlmProviderError(`Groq HTTP ${effectiveStatus}`, {
      status: effectiveStatus,
      retryableKey: effectiveStatus !== 400,
    });
  }

  let fullText = '';
  await parseSseLines(
    res.body,
    (dataStr) => {
      try {
        const parsed = JSON.parse(dataStr);
        const chunk = parsed?.choices?.[0]?.delta?.content || '';
        if (chunk) {
          fullText += chunk;
          onDelta?.(chunk);
        }
      } catch {
        // ignore malformed SSE chunk
      }
    },
    signal
  );

  if (!fullText.trim()) {
    throw new LlmProviderError('Groq stream returned empty text', { status: 502, retryableKey: true });
  }
  return fullText.trim();
}

async function tryStreamProviderPool({ pool, keys, invoke, deadline, signal, onDelta }) {
  const candidates = pickPoolKeys(pool, keys);
  for (const { key, slot, total } of candidates) {
    if (signal?.aborted) break;
    const remaining = deadline - Date.now();
    if (remaining < 1500) break;
    const timeoutMs = Math.min(18_000, remaining);
    let emittedChars = 0;
    try {
      return await invoke(key, timeoutMs, (chunk) => {
        emittedChars += chunk.length;
        onDelta?.(chunk);
      });
    } catch (err) {
      if (signal?.aborted) break;
      // Never mix partial tokens from two different keys/providers
      if (emittedChars > 0) {
        console.warn(`[ask-ai-stream] ${pool.name} key #${slot}/${total} interrupted mid-stream`);
        return '__PARTIAL__';
      }
      const status = err instanceof LlmProviderError ? err.status : 0;
      const retryableKey = err instanceof LlmProviderError ? err.retryableKey : true;
      markKeyCooldown(pool, key, status);
      const reason = status ? `HTTP ${status}` : err?.name || 'network_error';
      console.warn(`[ask-ai-stream] ${pool.name} key #${slot}/${total} failed (${reason})`);
      if (!retryableKey) break;
    }
  }
  return '';
}

export async function synthesizeWithLlmProvidersStream(
  message,
  history,
  scope,
  intents,
  ctx,
  { onDelta, signal } = {}
) {
  const geminiKeys = getGeminiKeys();
  const groqKeys = getGroqKeys();
  if (geminiKeys.length === 0 && groqKeys.length === 0) {
    return { answer: '', mode: 'grounded_rag' };
  }

  const systemPrompt = buildLlmSystemPrompt();
  const userPrompt = buildLlmUserPrompt(message, scope, intents, ctx);
  const deadline = Date.now() + 25_000;

  if (geminiKeys.length > 0 && !signal?.aborted) {
    let streamed = '';
    const geminiAnswer = await tryStreamProviderPool({
      pool: geminiKeyPool,
      keys: geminiKeys,
      deadline,
      signal,
      onDelta: (c) => {
        streamed += c;
        onDelta?.(c);
      },
      invoke: (key, timeoutMs, emit) =>
        streamWithGeminiKey(key, systemPrompt, history, userPrompt, timeoutMs, { onDelta: emit, signal }),
    });
    if (geminiAnswer && geminiAnswer !== '__PARTIAL__') return { answer: geminiAnswer, mode: 'gemini' };
    if (geminiAnswer === '__PARTIAL__' && streamed.trim()) return { answer: streamed.trim(), mode: 'gemini' };
  }

  if (groqKeys.length > 0 && !signal?.aborted) {
    let streamed = '';
    const groqAnswer = await tryStreamProviderPool({
      pool: groqKeyPool,
      keys: groqKeys,
      deadline,
      signal,
      onDelta: (c) => {
        streamed += c;
        onDelta?.(c);
      },
      invoke: (key, timeoutMs, emit) =>
        streamWithGroqKey(key, systemPrompt, history, userPrompt, timeoutMs, { onDelta: emit, signal }),
    });
    if (groqAnswer && groqAnswer !== '__PARTIAL__') return { answer: groqAnswer, mode: 'groq' };
    if (groqAnswer === '__PARTIAL__' && streamed.trim()) return { answer: streamed.trim(), mode: 'groq' };
  }

  return { answer: '', mode: 'grounded_rag' };
}

