import {
  hybridSearch as defaultHybridSearch,
  getDatasetDetail as defaultGetDatasetDetail,
  queryTabularRecords as defaultQueryTabularRecords,
  listEnvironmentReadings as defaultListEnvironmentReadings,
  listNews as defaultListNews,
} from '../db.mjs';
import {
  aggregateTabularData as defaultAggregateTabularData,
  compareProvinces as defaultCompareProvinces,
} from '../analytics.mjs';
import { getEntityProfile as defaultGetEntityProfile } from '../entity_linker.mjs';
import {
  createKeyPool,
  pickPoolKeys,
  markKeyCooldown,
  getGeminiKeys,
  getGroqKeys,
} from './llm_pool.mjs';

const agentGeminiPool = createKeyPool('gemini-agent');
const agentGroqPool = createKeyPool('groq-agent');

export const AGENT_TOOL_DECLARATIONS = [
  {
    name: 'search_gov_data',
    description:
      'ค้นหาชุดข้อมูลเปิดภาครัฐ ข่าวประกาศ และตารางข้อมูลข้ามทั้ง 77 จังหวัด (e-GP, งบประมาณ 2570, กทม. OCDS, กฎหมาย, 3 ระบบศาลไทย, รัฐสภา, ท่องเที่ยว MOTS, ประชากร DOPA, นิติบุคคล DBD, สาธารณสุข HDC, การศึกษา ศธ., อุบัติเหตุทางถนน, สตง./ป.ป.ช., Traffy Fondue)',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'คำค้นภาษาไทยหรืออังกฤษ' },
        province: { type: 'string', description: 'slug จังหวัด หรือ all' },
        type: { type: 'string', enum: ['all', 'datasets', 'news', 'tabular'] },
        limit: { type: 'integer', description: 'จำนวนผลลัพธ์สูงสุด (1-15)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_dataset_detail',
    description: 'ดูชื่อคอลัมน์ ไฟล์ดาวน์โหลด และตัวอย่างข้อมูลของชุดข้อมูลตาม dataset_id',
    parameters: {
      type: 'object',
      properties: {
        dataset_id: { type: 'string', description: 'รหัสชุดข้อมูล เช่น bangkok:egp:provinces_summary' },
        sample_limit: { type: 'integer', description: 'จำนวนแถวตัวอย่าง (0-12)' },
      },
      required: ['dataset_id'],
    },
  },
  {
    name: 'query_tabular_data',
    description: 'สืบค้นแถวข้อมูลตารางจริงจาก dataset_id ที่ระบุ (เหมาะสำหรับดูรายการตัวอย่างหรือค้นหาเฉพาะแถว)',
    parameters: {
      type: 'object',
      properties: {
        dataset_id: { type: 'string', description: 'รหัสชุดข้อมูล เช่น bangkok:egp:top_contractors, bangkok:wevis:budget_2570_ministries, bangkok:dopa:population_provinces_77' },
        province: { type: 'string', description: 'slug จังหวัด หรือ all' },
        query: { type: 'string', description: 'คำค้นกรองแถว' },
        limit: { type: 'integer', description: 'จำนวนแถวสูงสุด (1-40)' },
      },
    },
  },
  {
    name: 'aggregate_tabular_data',
    description:
      'คำนวณยอดรวม ค่าเฉลี่ย ต่ำสุด สูงสุด นับจำนวน หรือจัดอันดับกลุ่ม (group_by) จากตารางใหญ่ทั้งชุดแบบแม่นยำฝั่งเซิร์ฟเวอร์ (ไม่ถูกจำกัด 100 แถว)',
    parameters: {
      type: 'object',
      properties: {
        dataset_id: { type: 'string', description: 'รหัสชุดข้อมูล เช่น bangkok:egp:provinces_summary, bangkok:egp:national_top_contracts, bangkok:egp:single_bidder_ebidding, bangkok:wevis:budget_2570_agencies' },
        province: { type: 'string', description: 'slug จังหวัด หรือ all' },
        query: { type: 'string', description: 'คำค้นกรองก่อนคำนวณ' },
        group_by: { type: 'string', description: 'ชื่อคอลัมน์ที่ต้องการจัดกลุ่ม เช่น ภาค, จังหวัด, ประเภทหน่วยงาน, วิธีจัดซื้อจัดจ้าง' },
        metric_field: { type: 'string', description: 'ชื่อคอลัมน์ตัวเลขที่ต้องการคำนวณ เช่น มูลค่าสัญญารวม (ล้านบาท), มูลค่าสัญญา (บาท)' },
        agg: { type: 'string', enum: ['sum', 'avg', 'min', 'max', 'count', 'distinct_count'] },
        sort_order: { type: 'string', enum: ['desc', 'asc'] },
        limit: { type: 'integer', description: 'จำนวนกลุ่มสูงสุด (1-30)' },
      },
      required: ['dataset_id'],
    },
  },
  {
    name: 'compare_provinces',
    description:
      'เปรียบเทียบหลายจังหวัดหรือทั้งภาค พร้อมคำนวณค่าต่อหัวประชากร (งบประมาณต่อคน, e-GP ต่อคน, รายได้ท่องเที่ยวต่อคน, อัตราเสียชีวิตอุบัติเหตุต่อแสนคน) ข้ามชุดข้อมูล',
    parameters: {
      type: 'object',
      properties: {
        provinces: {
          type: 'array',
          items: { type: 'string' },
          description: 'รายชื่อ slug หรือชื่อจังหวัดภาษาไทย เช่น ["nan", "chiangmai", "phuket"]',
        },
        region: { type: 'string', description: 'ภูมิภาค เช่น ภาคเหนือ, ภาคกลาง, ภาคตะวันออกเฉียงเหนือ, ภาคตะวันออก, ภาคใต้' },
        metrics: {
          type: 'array',
          items: { type: 'string' },
          description: 'มิติที่ต้องการ เช่น ["egp","budget","population","tourism","traffy","health","education","road_safety","pm25"]',
        },
        sort_by: {
          type: 'string',
          description: 'ฟิลด์ที่ใช้จัดอันดับ เช่น egp_contract_m, egp_per_capita_thb, budget_2570_m, budget_per_capita_thb, population, tourism_revenue_2568_m, road_deaths_per_100k, pm25_max',
        },
        sort_order: { type: 'string', enum: ['desc', 'asc'] },
        limit: { type: 'integer', description: 'จำนวนจังหวัดสูงสุด (1-20)' },
      },
    },
  },
  {
    name: 'get_entity_profile',
    description:
      'ดึงโปรไฟล์เชื่อมโยงข้ามชุดข้อมูลของ ผู้รับเหมา/คู่สัญญา (e-GP + single-bidder + กทม. OCDS + ทุนจดทะเบียน DBD + ศาล/กฎหมาย), หน่วยงานรัฐ (e-GP + งบปี 2570 + สตง./ป.ป.ช. + ศาล/กฎหมาย) หรือ จังหวัด (ทุกมิติ + ค่าต่อหัวประชากร)',
    parameters: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['auto', 'contractor', 'agency', 'province'] },
        query: { type: 'string', description: 'ชื่อบริษัท หน่วยงาน จังหวัด หรือเลขนิติบุคคล 13 หลัก' },
        tax_id: { type: 'string', description: 'เลขประจำตัวผู้เสียภาษี/นิติบุคคล 13 หลัก (ถ้ามี)' },
        province: { type: 'string', description: 'slug จังหวัดเพื่อจำกัดขอบเขตเสริม (ถ้ามี)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_realtime_environment',
    description: 'ดึงค่าตรวจวัดสิ่งแวดล้อมล่าสุด: ฝุ่น PM2.5, จุดความร้อนไฟป่า, เขื่อน, ระดับน้ำ, ฝน, อากาศ และแผ่นดินไหว TMD',
    parameters: {
      type: 'object',
      properties: {
        province: { type: 'string', description: 'slug จังหวัด หรือ all' },
        metric_type: {
          type: 'string',
          enum: ['all', 'air_quality', 'hotspot', 'dam_storage', 'water_level', 'rainfall', 'weather', 'earthquake'],
        },
        limit: { type: 'integer', description: 'จำนวนรายการสูงสุด (1-25)' },
      },
    },
  },
  {
    name: 'get_provincial_news',
    description: 'ดึงข่าวประกาศราชการและความเคลื่อนไหวล่าสุด (รวมข่าว สตง./ป.ป.ช. และราชกิจจานุเบกษา)',
    parameters: {
      type: 'object',
      properties: {
        province: { type: 'string', description: 'slug จังหวัด หรือ all' },
        query: { type: 'string', description: 'คำค้นข่าว' },
        limit: { type: 'integer', description: 'จำนวนข่าวสูงสุด (1-15)' },
      },
    },
  },
];

function summarizeToolResult(name, res) {
  if (!res || typeof res !== 'object') return 'empty';
  if (res.error) return `error: ${String(res.error).slice(0, 80)}`;
  switch (name) {
    case 'search_gov_data':
      return `datasets=${res.datasets?.length || 0}, rows=${res.tabular_records?.length || 0}, news=${res.news?.length || 0}`;
    case 'get_dataset_detail':
      return `cols=${res.columns?.length || 0}, samples=${res.sample_records?.length || 0}`;
    case 'query_tabular_data':
      return `returned=${res.items?.length || 0}/${res.total ?? '?'}`;
    case 'aggregate_tabular_data':
      return `scanned=${res.total_rows_scanned ?? 0}, groups=${res.groups?.length || 0}`;
    case 'compare_provinces':
      return `provinces=${res.items?.length || 0}/${res.total_matched ?? '?'}`;
    case 'get_entity_profile':
      return `type=${res.entity?.type || '?'}, linked_ds=${res.dataset_ids?.length || 0}`;
    case 'get_realtime_environment':
      return `readings=${res.returned ?? res.items?.length ?? 0}`;
    case 'get_provincial_news':
      return `news=${res.items?.length || 0}`;
    default:
      return 'ok';
  }
}

function harvestCitations(name, args, result, pushCitation) {
  if (!result || typeof result !== 'object' || result.error) return;
  if (name === 'search_gov_data') {
    for (const d of (result.datasets || []).slice(0, 3)) {
      pushCitation({
        id: `ds:${d.id}`,
        kind: 'dataset',
        title: d.title || d.id,
        source: d.organization || d.province_slug || 'ฐานข้อมูลกลาง',
        province_slug: d.province_slug || 'all',
        dataset_id: d.id,
        url: d.source_url || null,
        observed_at: null,
      });
    }
    for (const n of (result.news || []).slice(0, 1)) {
      pushCitation({
        id: `news:${n.id || n.url}`,
        kind: 'news',
        title: n.title,
        source: n.agency || 'ข่าวราชการ',
        province_slug: n.province_slug || 'all',
        dataset_id: null,
        url: n.url || null,
        observed_at: n.published_at || null,
      });
    }
  } else if (name === 'get_dataset_detail' && result.dataset?.id) {
    pushCitation({
      id: `ds:${result.dataset.id}`,
      kind: 'dataset',
      title: result.dataset.title || result.dataset.id,
      source: result.dataset.organization || 'ฐานข้อมูลกลาง',
      province_slug: result.dataset.province_slug || 'all',
      dataset_id: result.dataset.id,
      url: result.dataset.source_url || null,
      observed_at: null,
    });
  } else if ((name === 'query_tabular_data' || name === 'aggregate_tabular_data') && args?.dataset_id) {
    pushCitation({
      id: `ds:${args.dataset_id}`,
      kind: 'dataset',
      title: args.dataset_id,
      source: 'ฐานข้อมูลตาราง (คำนวณฝั่งเซิร์ฟเวอร์)',
      province_slug: args.province || args.dataset_id.split(':')[0] || 'all',
      dataset_id: args.dataset_id,
      url: null,
      observed_at: null,
    });
  } else if (name === 'compare_provinces') {
    for (const dsId of (result.datasets_used || []).slice(0, 4)) {
      pushCitation({
        id: `ds:${dsId}`,
        kind: 'dataset',
        title: dsId,
        source: 'เปรียบเทียบข้อมูลข้ามจังหวัด',
        province_slug: 'all',
        dataset_id: dsId,
        url: null,
        observed_at: null,
      });
    }
  } else if (name === 'get_entity_profile') {
    for (const dsId of (result.dataset_ids || []).slice(0, 4)) {
      pushCitation({
        id: `ds:${dsId}`,
        kind: 'dataset',
        title: dsId,
        source: `โปรไฟล์เชื่อมโยงข้ามหน่วยงาน (${result.entity?.name || ''})`,
        province_slug: result.entity?.province_slug || 'all',
        dataset_id: dsId,
        url: null,
        observed_at: null,
      });
    }
  } else if (name === 'get_realtime_environment') {
    pushCitation({
      id: `env:${args?.metric_type || 'all'}`,
      kind: 'telemetry',
      title: 'ค่าตรวจวัดสิ่งแวดล้อมและดาวเทียมล่าสุด',
      source: 'Air4Thai / ThaiWater / NASA FIRMS / TMD',
      province_slug: args?.province || 'all',
      dataset_id: null,
      url: null,
      observed_at: result.items?.[0]?.observed_at || null,
    });
  } else if (name === 'get_provincial_news') {
    for (const n of (result.items || []).slice(0, 2)) {
      pushCitation({
        id: `news:${n.id || n.url}`,
        kind: 'news',
        title: n.title,
        source: n.agency || 'ข่าวราชการ',
        province_slug: n.province_slug || 'all',
        dataset_id: null,
        url: n.url || null,
        observed_at: n.published_at || null,
      });
    }
  }
}

export async function executeAgentTool(name, rawArgs = {}, deps = {}) {
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
  const {
    hybridSearch = defaultHybridSearch,
    getDatasetDetail = defaultGetDatasetDetail,
    queryTabularRecords = defaultQueryTabularRecords,
    aggregateTabularData = defaultAggregateTabularData,
    compareProvinces = defaultCompareProvinces,
    getEntityProfile = defaultGetEntityProfile,
    listEnvironmentReadings = defaultListEnvironmentReadings,
    listNews = defaultListNews,
  } = deps;

  try {
    switch (name) {
      case 'search_gov_data': {
        const res = await hybridSearch({
          q: String(args.query || ''),
          province: args.province || 'all',
          type: args.type || 'all',
          limit: Math.max(1, Math.min(Number(args.limit) || 8, 15)),
        });
        return {
          query: res.query,
          province: res.province,
          datasets: (res.datasets || []).map((d) => ({
            id: d.id,
            title: d.title,
            organization: d.organization,
            province_slug: d.province_slug,
            formats: d.formats,
            source_url: d.source_url,
          })),
          tabular_records: (res.tabular_records || []).slice(0, 8).map((r) => ({
            dataset_id: r.dataset_id,
            data: r.record_data,
          })),
          news: (res.news || []).slice(0, 5),
        };
      }
      case 'get_dataset_detail': {
        const d = await getDatasetDetail(String(args.dataset_id || ''));
        if (!d) return { error: `Dataset not found: ${args.dataset_id}` };
        const sampleLim = Math.max(0, Math.min(Number(args.sample_limit) || 6, 12));
        return {
          dataset: {
            id: d.dataset?.id,
            title: d.dataset?.title,
            organization: d.dataset?.organization,
            province_slug: d.dataset?.province_slug,
            source_url: d.dataset?.source_url,
          },
          columns: d.resources?.[0]?.columns || [],
          sample_records: (d.sample_records || []).slice(0, sampleLim).map((r) => r.record_data),
        };
      }
      case 'query_tabular_data': {
        const res = await queryTabularRecords({
          datasetId: String(args.dataset_id || ''),
          province: args.province || 'all',
          q: String(args.query || ''),
          limit: Math.max(1, Math.min(Number(args.limit) || 20, 40)),
        });
        return {
          total: res.total ?? (res.items || []).length,
          items: (res.items || []).map((r) => r.record_data),
        };
      }
      case 'aggregate_tabular_data': {
        return await aggregateTabularData({
          datasetId: String(args.dataset_id || ''),
          province: args.province || 'all',
          q: String(args.query || ''),
          groupBy: String(args.group_by || ''),
          metricField: String(args.metric_field || ''),
          agg: String(args.agg || 'sum'),
          sortOrder: String(args.sort_order || 'desc'),
          limit: Math.max(1, Math.min(Number(args.limit) || 15, 30)),
        });
      }
      case 'compare_provinces': {
        return await compareProvinces({
          provinces: Array.isArray(args.provinces) ? args.provinces : [],
          region: String(args.region || ''),
          metrics: Array.isArray(args.metrics) ? args.metrics : undefined,
          sortBy: String(args.sort_by || 'egp_contract_m'),
          sortOrder: String(args.sort_order || 'desc'),
          limit: Math.max(1, Math.min(Number(args.limit) || 10, 20)),
        });
      }
      case 'get_entity_profile': {
        const profile = await getEntityProfile(
          {
            type: args.type || 'auto',
            query: String(args.query || ''),
            taxId: String(args.tax_id || ''),
            province: args.province || 'all',
          },
          deps
        );
        if (!profile) return { error: `Entity not found: ${args.query}` };
        return {
          entity: profile.entity,
          summary: profile.summary,
          disclaimers: profile.disclaimers,
          dataset_ids: profile.dataset_ids,
          sections: {
            dbd_profile: profile.sections?.dbd_profile || null,
            egp_summary: profile.sections?.egp_summary || null,
            egp_contracts: (profile.sections?.egp_contracts || []).slice(0, 6),
            single_bidder: (profile.sections?.single_bidder || []).slice(0, 5),
            budget_summary: profile.sections?.budget_summary || profile.sections?.budget_2570 || null,
            bma_summary: profile.sections?.bma_supplier_summary || profile.sections?.bma_agency_summary || null,
            population: profile.sections?.population || null,
            tourism: profile.sections?.tourism || null,
            health: profile.sections?.health || null,
            education: profile.sections?.education || null,
            road_safety: profile.sections?.road_safety || null,
            sao_reports: (profile.sections?.sao_reports || []).slice(0, 4),
            nacc_items: (profile.sections?.nacc_items || []).slice(0, 4),
            court_cases: (profile.sections?.court_cases || []).slice(0, 4),
            laws: (profile.sections?.laws || []).slice(0, 4),
          },
        };
      }
      case 'get_realtime_environment': {
        const rows = await listEnvironmentReadings({
          province: args.province || 'all',
          metricType: args.metric_type || 'all',
        });
        const lim = Math.max(1, Math.min(Number(args.limit) || 15, 25));
        return {
          total_available: rows.length,
          returned: Math.min(rows.length, lim),
          items: rows.slice(0, lim).map((r) => ({
            province: r.province_slug,
            type: r.metric_type,
            station: r.station_name,
            value: r.primary_value,
            unit: r.primary_unit,
            status: r.status_label,
            observed_at: r.observed_at,
          })),
        };
      }
      case 'get_provincial_news': {
        const items = await listNews({
          province: args.province || 'all',
          q: String(args.query || ''),
          limit: Math.max(1, Math.min(Number(args.limit) || 10, 15)),
        });
        return { count: items.length, items };
      }
      default:
        return { error: `Unknown tool: ${name}` };
    }
  } catch (err) {
    return { error: err?.message || 'Tool execution failed' };
  }
}

export function buildAgentSystemPrompt(scope) {
  return (
    `คุณคือผู้ช่วย AI เชิงวิเคราะห์ (Agentic Multi-Hop) ของศูนย์ข้อมูลเปิดภาครัฐไทย ครบทั้ง 77 จังหวัด\n` +
    `ขอบเขตจังหวัดปัจจุบันที่ผู้ใช้เลือก: ${scope?.provinceLabel || 'ไทย (77 จังหวัด)'} (slug: ${scope?.effectiveProvince || 'all'})\n\n` +
    `หลักการทำงาน:\n` +
    `1. ใช้ tool เรียกข้อมูลจริงก่อนตอบเสมอ สามารถเรียกหลาย tool หรือเรียกหลายรอบต่อเนื่อง (multi-hop) เพื่อเชื่อมโยงข้อมูลข้ามหน่วยงาน เช่น ค้นผู้รับเหมา -> ดูโปรไฟล์ DBD/single-bidder -> เปรียบเทียบจังหวัดต่อหัวประชากร\n` +
    `2. สำหรับยอดรวม ค่าเฉลี่ย หรือการจัดอันดับจากตารางใหญ่ ให้ใช้ aggregate_tabular_data หรือ compare_provinces เสมอ (ห้ามนับเองจากแค่บางแถว)\n` +
    `3. ตอบเป็นภาษาไทยกระชับ อ่านง่าย ใช้หัวข้อ ### และรายการ - กับตัวหนา **ตัวเลขสำคัญ** (ห้ามใช้ตาราง Markdown)\n` +
    `4. อ้างอิงเฉพาะข้อมูลจาก tool output เท่านั้น ห้ามแต่งตัวเลขเด็ดขาด\n` +
    `5. สำหรับ e-bidding ผู้เสนอราคารายเดียว และอัตราส่วนมูลค่าสัญญาต่อทุนจดทะเบียน DBD ต้องระบุว่าเป็นเพียงตัวชี้วัดเชิงสถิติเพื่อการตรวจสอบข้อมูลเปิด ไม่ใช่ข้อกล่าวหาการทุจริต และสำหรับข้อมูล ป.ป.ช. ต้องระบุว่าการชี้มูลยังไม่ถือเป็นที่สุดจนกว่าศาลจะมีคำพิพากษาถึงที่สุด`
  );
}

function toGeminiFunctionDeclarations() {
  return AGENT_TOOL_DECLARATIONS.map((t) => ({
    name: t.name,
    description: t.description,
    parameters: t.parameters,
  }));
}

function toOpenAiTools() {
  return AGENT_TOOL_DECLARATIONS.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));
}

async function runGeminiAgentWithKey({ apiKey, message, history, scope, deps, fetchImpl, maxSteps, deadline }) {
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const systemPrompt = buildAgentSystemPrompt(scope);

  const contents = [];
  for (const turn of (Array.isArray(history) ? history.slice(-6) : [])) {
    const text = String(turn?.content || '').trim().slice(0, 600);
    if (!text) continue;
    contents.push({
      role: turn?.role === 'assistant' || turn?.role === 'model' ? 'model' : 'user',
      parts: [{ text }],
    });
  }
  contents.push({ role: 'user', parts: [{ text: message }] });

  const toolTrace = [];
  const citations = [];
  const seenCitations = new Set();
  const pushCitation = (c) => {
    if (!c || citations.length >= 8) return;
    const key = c.dataset_id || c.url || c.id;
    if (!key || seenCitations.has(key)) return;
    seenCitations.add(key);
    citations.push(c);
  };

  for (let step = 1; step <= maxSteps; step++) {
    const remaining = deadline - Date.now();
    if (remaining < 1500) break;
    const isFinalStep = step === maxSteps;
    const generationConfig = { temperature: 0.2, maxOutputTokens: 1400 };
    if (model.startsWith('gemini-2.5')) {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }

    const body = {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig,
    };
    if (!isFinalStep) {
      body.tools = [{ functionDeclarations: toGeminiFunctionDeclarations() }];
    }

    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(Math.min(12_000, remaining)),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const status = res.status === 400 && /API_KEY_INVALID|API key not valid/i.test(errText) ? 401 : res.status;
      const err = new Error(`Gemini Agent HTTP ${status}`);
      err.status = status;
      throw err;
    }

    const data = await res.json();
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const fnCalls = parts.filter((p) => p?.functionCall);

    if (fnCalls.length === 0) {
      const text = parts
        .filter((p) => !p?.thought && typeof p?.text === 'string')
        .map((p) => p.text)
        .join('')
        .trim();
      if (!text) {
        const err = new Error('Gemini Agent returned empty text');
        err.status = 502;
        throw err;
      }
      return { answer: text, mode: 'gemini_agent', citations, tool_trace: toolTrace };
    }

    contents.push({ role: 'model', parts });
    const toolResults = await Promise.all(
      fnCalls.map(async (part) => {
        const call = part.functionCall;
        const name = call.name;
        const args = call.args || {};
        const output = await executeAgentTool(name, args, deps);
        harvestCitations(name, args, output, pushCitation);
        toolTrace.push({
          step,
          tool: name,
          args,
          ok: !output?.error,
          summary: summarizeToolResult(name, output),
        });
        return {
          functionResponse: {
            name,
            response: output && typeof output === 'object' ? output : { result: output },
          },
        };
      })
    );
    contents.push({ role: 'user', parts: toolResults });
  }

  return null;
}

async function runGroqAgentWithKey({ apiKey, message, history, scope, deps, fetchImpl, maxSteps, deadline }) {
  const model = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
  const url = 'https://api.groq.com/openai/v1/chat/completions';
  const systemPrompt = buildAgentSystemPrompt(scope);

  const messages = [{ role: 'system', content: systemPrompt }];
  for (const turn of (Array.isArray(history) ? history.slice(-6) : [])) {
    const text = String(turn?.content || '').trim().slice(0, 600);
    if (!text) continue;
    messages.push({
      role: turn?.role === 'assistant' || turn?.role === 'model' ? 'assistant' : 'user',
      content: text,
    });
  }
  messages.push({ role: 'user', content: message });

  const toolTrace = [];
  const citations = [];
  const seenCitations = new Set();
  const pushCitation = (c) => {
    if (!c || citations.length >= 8) return;
    const key = c.dataset_id || c.url || c.id;
    if (!key || seenCitations.has(key)) return;
    seenCitations.add(key);
    citations.push(c);
  };

  for (let step = 1; step <= maxSteps; step++) {
    const remaining = deadline - Date.now();
    if (remaining < 1500) break;
    const isFinalStep = step === maxSteps;
    const body = {
      model,
      messages,
      temperature: 0.2,
      max_tokens: 1400,
    };
    if (!isFinalStep) {
      body.tools = toOpenAiTools();
      body.tool_choice = 'auto';
    }

    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(Math.min(12_000, remaining)),
    });

    if (!res.ok) {
      const err = new Error(`Groq Agent HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }

    const data = await res.json();
    const msg = data?.choices?.[0]?.message;
    const toolCalls = Array.isArray(msg?.tool_calls) ? msg.tool_calls : [];

    if (toolCalls.length === 0) {
      const text = String(msg?.content || '').trim();
      if (!text) {
        const err = new Error('Groq Agent returned empty text');
        err.status = 502;
        throw err;
      }
      return { answer: text, mode: 'groq_agent', citations, tool_trace: toolTrace };
    }

    messages.push(msg);
    const toolMessages = await Promise.all(
      toolCalls.map(async (tc) => {
        const name = tc.function?.name || '';
        let args = {};
        try {
          args = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          args = {};
        }
        const output = await executeAgentTool(name, args, deps);
        harvestCitations(name, args, output, pushCitation);
        toolTrace.push({
          step,
          tool: name,
          args,
          ok: !output?.error,
          summary: summarizeToolResult(name, output),
        });
        return {
          role: 'tool',
          tool_call_id: tc.id,
          name,
          content: JSON.stringify(output).slice(0, 12_000),
        };
      })
    );
    messages.push(...toolMessages);
  }

  return null;
}

/**
 * Multi-hop agentic tool-calling loop with Gemini primary -> Groq fallback.
 * Returns null when no API keys are configured or all providers fail, allowing fallback to RAG.
 */
export async function runAgenticLoop({
  message,
  history = [],
  scope = { effectiveProvince: 'all', provinceLabel: 'ไทย (77 จังหวัด)' },
  deps = {},
  fetchImpl = fetch,
  maxSteps = 4,
  deadlineMs = 22_000,
  geminiKeys = getGeminiKeys(),
  groqKeys = getGroqKeys(),
} = {}) {
  if (geminiKeys.length === 0 && groqKeys.length === 0) return null;

  const deadline = Date.now() + deadlineMs;

  if (geminiKeys.length > 0) {
    for (const { key, slot, total } of pickPoolKeys(agentGeminiPool, geminiKeys)) {
      if (deadline - Date.now() < 2000) break;
      try {
        const out = await runGeminiAgentWithKey({
          apiKey: key,
          message,
          history,
          scope,
          deps,
          fetchImpl,
          maxSteps,
          deadline,
        });
        if (out?.answer) return out;
      } catch (err) {
        markKeyCooldown(agentGeminiPool, key, err?.status || 0);
        console.warn(`[agent-ai] gemini key #${slot}/${total} failed (${err?.status || err?.message})`);
        if (err?.status === 400) break;
      }
    }
  }

  if (groqKeys.length > 0) {
    for (const { key, slot, total } of pickPoolKeys(agentGroqPool, groqKeys)) {
      if (deadline - Date.now() < 2000) break;
      try {
        const out = await runGroqAgentWithKey({
          apiKey: key,
          message,
          history,
          scope,
          deps,
          fetchImpl,
          maxSteps,
          deadline,
        });
        if (out?.answer) return out;
      } catch (err) {
        markKeyCooldown(agentGroqPool, key, err?.status || 0);
        console.warn(`[agent-ai] groq key #${slot}/${total} failed (${err?.status || err?.message})`);
        if (err?.status === 400) break;
      }
    }
  }

  return null;
}
