import { getProvince } from '../../connectors/provinces.mjs';
import { ACTIVE_SLUGS, formatProvinceShort } from './province_scope.mjs';
import { latestObserved } from './formatters.mjs';

// ============================================================
// Citations Builder (up to 6 deduplicated citations)
// ============================================================

export function buildCitations(scope, intents, ctx) {
  const out = [];
  const seen = new Set();
  const push = (item) => {
    if (!item || out.length >= 6) return;
    const key = item.dataset_id || item.url || item.id;
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(item);
  };

  if ((ctx.nationalBudget?.ministries?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:wevis:budget_2570_ministries',
      kind: 'dataset',
      title: 'งบประมาณแผ่นดินไทยรายกระทรวง พ.ศ. 2568–2570 (WeVis Open Budget)',
      source: 'WeVis Thailand Open Budget / สำนักงบประมาณ',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:wevis:budget_2570_ministries',
      url: 'https://openbudget.wevis.info/',
      observed_at: null,
    });
    if (scope.effectiveProvince !== 'all' && ctx.nationalBudget?.selectedProvinceRow) {
      push({
        id: 'ds:bangkok:wevis:budget_2570_provinces',
        kind: 'dataset',
        title: 'งบประมาณแผ่นดินที่ระบุชื่อจังหวัดครบ 77 จังหวัด พ.ศ. 2569–2570',
        source: 'WeVis Thailand Open Budget / สำนักงบประมาณ',
        province_slug: 'bangkok',
        dataset_id: 'bangkok:wevis:budget_2570_provinces',
        url: 'https://openbudget.wevis.info/',
        observed_at: null,
      });
    }
  }

  if ((ctx.bmaProcurement?.agencies?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:ocp:bma_procurement_agencies',
      kind: 'dataset',
      title: 'สรุปงบประมาณและการจัดซื้อจัดจ้าง กทม. (OCDS Publication 158)',
      source: 'กรุงเทพมหานคร / Open Contracting Partnership',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:ocp:bma_procurement_agencies',
      url: 'https://data.open-contracting.org/en/publication/158',
      observed_at: null,
    });
    if ((ctx.bmaProcurement?.suppliers?.length || 0) > 0) {
      push({
        id: 'ds:bangkok:ocp:bma_procurement_top_suppliers',
        kind: 'dataset',
        title: '150 ผู้รับจ้าง/ผู้ขายที่ได้รับงานจัดซื้อจัดจ้าง กทม. มูลค่าสูงสุด',
        source: 'กรุงเทพมหานคร / Open Contracting Partnership',
        province_slug: 'bangkok',
        dataset_id: 'bangkok:ocp:bma_procurement_top_suppliers',
        url: 'https://data.open-contracting.org/en/publication/158',
        observed_at: null,
      });
    }
  }

  const egp = ctx.egpProcurement || {};
  if ((egp.provinceContracts?.length || 0) > 0 && scope.effectiveProvince !== 'all') {
    push({
      id: `ds:${scope.effectiveProvince}:egp:top_contracts`,
      kind: 'dataset',
      title: `30 สัญญาจัดซื้อจัดจ้าง e-GP มูลค่าสูงสุด ${scope.provinceLabel}`,
      source: 'กรมบัญชีกลาง (e-GP Data Gateway)',
      province_slug: scope.effectiveProvince,
      dataset_id: `${scope.effectiveProvince}:egp:top_contracts`,
      url: 'https://process5.gprocurement.go.th/egp-ogpc01-web/service-catalog/batch-file-list',
      observed_at: null,
    });
  }
  if ((egp.provinceAgenciesAndContractors?.length || 0) > 0 && scope.effectiveProvince !== 'all') {
    push({
      id: `ds:${scope.effectiveProvince}:egp:agencies_and_contractors`,
      kind: 'dataset',
      title: `15 หน่วยงานรัฐและ 15 คู่สัญญา e-GP มูลค่าสูงสุด ${scope.provinceLabel}`,
      source: 'กรมบัญชีกลาง (e-GP Data Gateway)',
      province_slug: scope.effectiveProvince,
      dataset_id: `${scope.effectiveProvince}:egp:agencies_and_contractors`,
      url: 'https://process5.gprocurement.go.th/egp-ogpc01-web/service-catalog/batch-file-list',
      observed_at: null,
    });
  }
  if ((egp.provinces77?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:egp:provinces_summary',
      kind: 'dataset',
      title: 'สรุปจัดซื้อจัดจ้างภาครัฐ e-GP 77 จังหวัด (กรมบัญชีกลาง)',
      source: 'กรมบัญชีกลาง (e-GP Data Gateway)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:egp:provinces_summary',
      url: 'https://process5.gprocurement.go.th/egp-ogpc01-web/service-catalog/batch-file-list',
      observed_at: null,
    });
  }
  if ((egp.topContracts?.length || 0) > 0 && scope.effectiveProvince === 'all') {
    const natTopContractsId = egp.topContractsDatasetId || 'bangkok:egp:national_top_contracts';
    push({
      id: `ds:${natTopContractsId}`,
      kind: 'dataset',
      title: '200 สัญญาจัดซื้อจัดจ้างภาครัฐ e-GP มูลค่าสูงสุดทั่วประเทศ',
      source: 'กรมบัญชีกลาง (e-GP Data Gateway)',
      province_slug: 'bangkok',
      dataset_id: natTopContractsId,
      url: 'https://process5.gprocurement.go.th/egp-ogpc01-web/service-catalog/batch-file-list',
      observed_at: null,
    });
  }
  if ((egp.singleBidder?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:egp:single_bidder_ebidding',
      kind: 'dataset',
      title: '150 โครงการ e-bidding ที่มีผู้เสนอราคารายเดียว มูลค่าสูงสุด (เชิงสถิติ)',
      source: 'กรมบัญชีกลาง (e-GP Data Gateway)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:egp:single_bidder_ebidding',
      url: 'https://process5.gprocurement.go.th/egp-ogpc01-web/service-catalog/batch-file-list',
      observed_at: null,
    });
  }

  if ((ctx.egpTimeseries?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:egp:monthly_timeseries',
      kind: 'dataset',
      title: 'แนวโน้มจัดซื้อจัดจ้างภาครัฐ e-GP รายเดือน/ปีงบประมาณ (Time-Series)',
      source: 'กรมบัญชีกลาง (e-GP Data Gateway)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:egp:monthly_timeseries',
      url: 'https://process5.gprocurement.go.th/egp-ogpc01-web/service-catalog/batch-file-list',
      observed_at: null,
    });
  }
  if (ctx.dopaPopulation?.provinceRow || (ctx.dopaPopulation?.summary77?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:dopa:population_provinces_77',
      kind: 'dataset',
      title: 'สถิติประชากรและจำนวนบ้าน 77 จังหวัด (DOPA)',
      source: 'สำนักบริหารการทะเบียน กรมการปกครอง',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:dopa:population_provinces_77',
      url: 'https://catalog.dopa.go.th/dataset/dopa-star',
      observed_at: null,
    });
  }
  if ((ctx.dbdRegistry?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:dbd:egp_contractors_registry',
      kind: 'dataset',
      title: 'ทะเบียนนิติบุคคลคู่สัญญา e-GP (DBD Open API)',
      source: 'กรมพัฒนาธุรกิจการค้า (DBD)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:dbd:egp_contractors_registry',
      url: 'https://datawarehouse.dbd.go.th/',
      observed_at: null,
    });
  }
  if (ctx.mophHdc?.provinceRow || (ctx.mophHdc?.summary77?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:moph:hdc_provinces_summary',
      kind: 'dataset',
      title: 'สรุปตัวชี้วัดสาธารณสุข 77 จังหวัด (MOPH HDC)',
      source: 'กระทรวงสาธารณสุข (HDC Open Data)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:moph:hdc_provinces_summary',
      url: 'https://opendata.moph.go.th/',
      observed_at: null,
    });
  }
  if (ctx.moeEducation?.provinceRow || (ctx.moeEducation?.summary77?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:moe:education_provinces_77',
      kind: 'dataset',
      title: 'สรุปสถานศึกษาและนักเรียน 77 จังหวัด (กระทรวงศึกษาธิการ)',
      source: 'กระทรวงศึกษาธิการ (MOE Open API)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:moe:education_provinces_77',
      url: 'https://data.go.th/dataset/gdpublish-dataset-15-57',
      observed_at: null,
    });
  }
  if (ctx.roadAccidents?.provinceRow || (ctx.roadAccidents?.summary77?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:ddc:road_accidents_provinces_77',
      kind: 'dataset',
      title: 'สถิติผู้เสียชีวิตจากอุบัติเหตุทางถนน 77 จังหวัด (3 ฐาน กรมควบคุมโรค)',
      source: 'กรมควบคุมโรค / ศูนย์ข้อมูลอุบัติเหตุ (3 ฐาน)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:ddc:road_accidents_provinces_77',
      url: 'https://opendata.ddc.moph.go.th/',
      observed_at: null,
    });
  }

  if ((ctx.law?.catA2026?.length || 0) > 0 || (ctx.law?.latestNotices?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:openlaw:ratchakitcha_2026_laws',
      kind: 'dataset',
      title: 'ราชกิจจานุเบกษา ประเภท ก ปี 2569 (Open Law Data Thailand)',
      source: 'สลค. / Open Law Data Thailand (CC BY 4.0)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:openlaw:ratchakitcha_2026_laws',
      url: 'https://huggingface.co/datasets/open-law-data-thailand/soc-ratchakitcha',
      observed_at: null,
    });
  }
  if ((ctx.law?.krisdika2025?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:openlaw:krisdika_2025_laws',
      kind: 'dataset',
      title: 'คลังกฎหมายสำนักงานคณะกรรมการกฤษฎีกา ปี 2568',
      source: 'สำนักงานคณะกรรมการกฤษฎีกา / Open Law Data Thailand',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:openlaw:krisdika_2025_laws',
      url: 'https://huggingface.co/datasets/open-law-data-thailand/ocs-krisdika',
      observed_at: null,
    });
  }

  if ((ctx.court?.yearlyStats?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:ccourt:yearly_case_stats',
      kind: 'dataset',
      title: 'สถิติคดี คำวินิจฉัย และคำสั่งศาลรัฐธรรมนูญรายปี (พ.ศ. 2541–2569)',
      source: 'สำนักงานศาลรัฐธรรมนูญ (Open Data)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:ccourt:yearly_case_stats',
      url: 'https://opendata.constitutionalcourt.or.th/dataset/rulings_orders_stat',
      observed_at: null,
    });
  }
  if ((ctx.court?.topSections?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:ccourt:constitution_sections',
      kind: 'dataset',
      title: 'รัฐธรรมนูญและมาตราที่ถูกอ้างอิงในคำวินิจฉัยและคำสั่งศาลรัฐธรรมนูญ',
      source: 'สำนักงานศาลรัฐธรรมนูญ (Open Data)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:ccourt:constitution_sections',
      url: 'https://opendata.constitutionalcourt.or.th/dataset/constitution_relate',
      observed_at: null,
    });
  }
  if ((ctx.court?.justices?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:ccourt:justices',
      kind: 'dataset',
      title: 'รายชื่อตุลาการศาลรัฐธรรมนูญชุดปัจจุบัน',
      source: 'สำนักงานศาลรัฐธรรมนูญ (Open Data)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:ccourt:justices',
      url: 'https://opendata.constitutionalcourt.or.th/dataset/judge_all',
      observed_at: null,
    });
  }
  if ((ctx.court?.durations?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:ccourt:case_duration',
      kind: 'dataset',
      title: 'สรุประยะเวลาการพิจารณาคดีศาลรัฐธรรมนูญ (พ.ศ. 2566–2568)',
      source: 'สำนักงานศาลรัฐธรรมนูญ (Open Data)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:ccourt:case_duration',
      url: 'https://opendata.constitutionalcourt.or.th/dataset/time_used',
      observed_at: null,
    });
  }
  if ((ctx.court?.cojCorruption?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:coj:corruption_cases',
      kind: 'dataset',
      title: 'สถิติการดำเนินคดีทุจริตตามประมวลกฎหมายอาญา (ศาลยุติธรรม)',
      source: 'สำนักงานศาลยุติธรรม (COJ Open Data)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:coj:corruption_cases',
      url: 'https://opendata.coj.go.th/dataset/corruption-2026',
      observed_at: null,
    });
  }
  if ((ctx.court?.cojMoneyLaundering?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:coj:money_laundering_and_assets',
      kind: 'dataset',
      title: 'สถิติคดีฟอกเงิน การลงโทษ และการยึดทรัพย์สิน ปปง. (ศาลยุติธรรม)',
      source: 'สำนักงานศาลยุติธรรม (COJ Open Data)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:coj:money_laundering_and_assets',
      url: 'https://opendata.coj.go.th/dataset/civil-asset-2026',
      observed_at: null,
    });
  }
  if ((ctx.court?.cojSecurity?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:coj:security_and_terrorism',
      kind: 'dataset',
      title: 'สถิติคดีความมั่นคงและคดีก่อการร้าย (ศาลยุติธรรม)',
      source: 'สำนักงานศาลยุติธรรม (COJ Open Data)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:coj:security_and_terrorism',
      url: 'https://opendata.coj.go.th/dataset/security-cases-2026',
      observed_at: null,
    });
  }
  if ((ctx.court?.supremeLandmark?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:supreme_court:landmark_decisions',
      kind: 'dataset',
      title: 'คลังคำพิพากษาศาลฎีกาสำคัญของไทย พ.ศ. 2489–2569 (502 ฎีกา)',
      source: 'ศาลฎีกา / ThaiLawOnline (CC BY 4.0)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:supreme_court:landmark_decisions',
      url: 'https://www.thailawonline.com/th/datasets/thai-supreme-court-decisions/',
      observed_at: null,
    });
  }
  if ((ctx.court?.supremeCriminal?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:supreme_court:criminal_corpus_tscc',
      kind: 'dataset',
      title: 'คลังคำพิพากษาศาลฎีกาคดีอาญา (TSCC)',
      source: 'ศาลฎีกา / TSCC Academic Corpus (GitHub)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:supreme_court:criminal_corpus_tscc',
      url: 'https://github.com/KevinMercury/tscc-dataset',
      observed_at: null,
    });
  }
  if ((ctx.court?.adminLessons?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:admincourt:case_lessons',
      kind: 'dataset',
      title: 'อุทาหรณ์และแนวคำพิพากษาคดีปกครอง (ศาลปกครอง)',
      source: 'สำนักงานศาลปกครอง (ACL Library)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:admincourt:case_lessons',
      url: 'https://aclib.admincourt.go.th/article/all',
      observed_at: null,
    });
  }
  if ((ctx.court?.adminPublications?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:admincourt:publications',
      kind: 'dataset',
      title: 'คลังสิ่งพิมพ์และแนวคำวินิจฉัยศาลปกครอง',
      source: 'สำนักงานศาลปกครอง (ACL Library)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:admincourt:publications',
      url: 'https://aclib.admincourt.go.th/home/elibrary',
      observed_at: null,
    });
  }

  if ((ctx.parliament?.voteEvents?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:politigraph:vote_events',
      kind: 'dataset',
      title: 'บันทึกผลการลงมติในรัฐสภาไทย (Politigraph)',
      source: 'WeVis Politigraph Open API',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:politigraph:vote_events',
      url: 'https://politigraph.wevis.info/',
      observed_at: null,
    });
  }
  if ((ctx.parliament?.bills?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:politigraph:bills',
      kind: 'dataset',
      title: 'ร่างกฎหมายที่เสนอเข้าสู่รัฐสภาไทย (Politigraph)',
      source: 'WeVis Politigraph Open API',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:politigraph:bills',
      url: 'https://politigraph.wevis.info/',
      observed_at: null,
    });
  }

  if ((ctx.tourism?.provinceMonthly?.length || 0) > 0 && scope.effectiveProvince !== 'all') {
    push({
      id: `ds:${scope.effectiveProvince}:mots:tourism_monthly`,
      kind: 'dataset',
      title: `สถิตินักท่องเที่ยวและรายได้ท่องเที่ยว${scope.provinceLabel} พ.ศ. 2562–2569 (MOTS)`,
      source: 'กระทรวงการท่องเที่ยวและกีฬา (MOTS)',
      province_slug: scope.effectiveProvince,
      dataset_id: `${scope.effectiveProvince}:mots:tourism_monthly`,
      url: 'https://www.mots.go.th/news/category/820',
      observed_at: null,
    });
  }
  if ((ctx.tourism?.summary77?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:mots:tourism_77_provinces_summary',
      kind: 'dataset',
      title: 'สถิตินักท่องเที่ยวและรายได้ท่องเที่ยวครบ 77 จังหวัดทั่วไทย ปี 2568–2569 (MOTS)',
      source: 'กระทรวงการท่องเที่ยวและกีฬา (MOTS)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:mots:tourism_77_provinces_summary',
      url: 'https://www.mots.go.th/news/category/820',
      observed_at: null,
    });
  }

  if (intents.includes('earthquake')) {
    if (ctx.earthquakes?.datasetId) {
      push({
        id: `ds:${ctx.earthquakes.datasetId}`,
        kind: 'dataset',
        title: 'รายงานแผ่นดินไหวประเทศไทยและภูมิภาคใกล้เคียงล่าสุด (TMD)',
        source: 'กองเฝ้าระวังแผ่นดินไหว กรมอุตุนิยมวิทยา',
        province_slug: 'bangkok',
        dataset_id: ctx.earthquakes.datasetId,
        url: 'https://earthquake.tmd.go.th/',
        observed_at: ctx.env.earthquakes?.[0]?.observed_at || null,
      });
    } else if (ctx.env.earthquakes?.length > 0) {
      push({
        id: 'env:tmd_earthquake',
        kind: 'telemetry',
        title: 'รายงานแผ่นดินไหวล่าสุด (TMD)',
        source: 'กองเฝ้าระวังแผ่นดินไหว กรมอุตุนิยมวิทยา',
        province_slug: scope.effectiveProvince,
        dataset_id: null,
        url: 'https://earthquake.tmd.go.th/',
        observed_at: latestObserved(ctx.env.earthquakes),
      });
    }
  }

  if (intents.includes('traffy')) {
    if (ctx.traffy.liveDatasetId && ctx.traffy.rows.length > 0) {
      const liveProv = ctx.traffy.liveDatasetId.split(':')[0] || 'bangkok';
      push({
        id: `ds:${ctx.traffy.liveDatasetId}`,
        kind: 'dataset',
        title: ctx.traffy.liveLabel || 'รายงานแจ้งปัญหาเมือง (Traffy Fondue ล่าสุด)',
        source: 'Traffy Fondue / สวทช. (NECTEC)',
        province_slug: liveProv,
        dataset_id: ctx.traffy.liveDatasetId,
        url: ctx.traffy.liveUrl || 'https://fondue.traffy.in.th/',
        observed_at: ctx.traffy.rows[0]?.created_at || null,
      });
    }
    if (ctx.traffy.nationalStatsDatasetId && (ctx.traffy.provinceStat || ctx.traffy.topProvinces?.length > 0)) {
      push({
        id: `ds:${ctx.traffy.nationalStatsDatasetId}`,
        kind: 'dataset',
        title: 'สถิติ Traffy Fondue ครบ 77 จังหวัดทั่วไทย',
        source: 'สวทช. (NECTEC) / Traffy Fondue Stat Snapshots',
        province_slug: 'bangkok',
        dataset_id: ctx.traffy.nationalStatsDatasetId,
        url: 'https://fondue.traffy.in.th/',
        observed_at: null,
      });
    }
  }

  if (intents.includes('districts') && ctx.districts.datasetId) {
    const pSlug = ctx.districts.datasetId.split(':')[0];
    const pObj = getProvince(pSlug);
    const unit = pSlug === 'bangkok' ? 'เขต' : 'อำเภอ';
    const provText = pSlug === 'bangkok' ? 'กรุงเทพมหานคร' : pObj ? `จังหวัด${pObj.name_th}` : scope.provinceLabel;
    push({
      id: `ds:${ctx.districts.datasetId}`,
      kind: 'dataset',
      title: `รายชื่อ ${ctx.districts.total || pObj?.district_count || ''} ${unit} ${provText} (DOPA)`.replace(/\s+/g, ' '),
      source: 'กรมการปกครอง (DOPA)',
      province_slug: pSlug || scope.effectiveProvince,
      dataset_id: ctx.districts.datasetId,
      url: 'https://stat.bora.dopa.go.th/',
      observed_at: null,
    });
  }

  if (ctx.oversight?.naccDatasetId) {
    push({
      id: `ds:${ctx.oversight.naccDatasetId}`,
      kind: 'dataset',
      title: `ติดตามมติชี้มูล คดีทุจริต และความโปร่งใส ป.ป.ช. · ${scope.provinceLabel}`,
      source: `สำนักงาน ป.ป.ช. (${ctx.oversight.naccTotal} รายการ)`,
      province_slug: scope.effectiveProvince,
      dataset_id: ctx.oversight.naccDatasetId,
      url: 'https://www.nacc.go.th',
      observed_at: null,
    });
  }

  if (ctx.oversight?.saoReportsDatasetId) {
    push({
      id: `ds:${ctx.oversight.saoReportsDatasetId}`,
      kind: 'dataset',
      title: `รายงานและผลการตรวจสอบของ สตง. · ${scope.provinceLabel}`,
      source: `สำนักงานการตรวจเงินแผ่นดิน (${ctx.oversight.saoReportsTotal} รายการ)`,
      province_slug: scope.effectiveProvince,
      dataset_id: ctx.oversight.saoReportsDatasetId,
      url: 'https://www.audit.go.th/th/inspection-results',
      observed_at: null,
    });
  }

  if (ctx.oversight?.saoEntitiesDatasetId) {
    push({
      id: `ds:${ctx.oversight.saoEntitiesDatasetId}`,
      kind: 'dataset',
      title: `บัญชีรายชื่อหน่วยรับตรวจของ สตง. ${scope.provinceLabel} (${ctx.oversight.saoEntitiesTotal} หน่วยงาน)`,
      source: 'สำนักตรวจเงินแผ่นดินจังหวัด (สตง.)',
      province_slug: scope.effectiveProvince,
      dataset_id: ctx.oversight.saoEntitiesDatasetId,
      url: null,
      observed_at: null,
    });
  }

  for (const ds of (ctx.oversight?.crossDatasets || []).slice(0, 3)) {
    push({
      id: `ds:${ds.id}`,
      kind: 'dataset',
      title: ds.title,
      source: ds.organization || formatProvinceShort(ds.province_slug),
      province_slug: ds.province_slug,
      dataset_id: ds.id,
      url: ds.source_url || null,
      observed_at: ds.source_modified_at || ds.updated_at || null,
    });
  }

  for (const ds of (ctx.search.datasets || []).slice(0, 4)) {
    push({
      id: `ds:${ds.id}`,
      kind: 'dataset',
      title: ds.title,
      source: ds.organization || formatProvinceShort(ds.province_slug),
      province_slug: ds.province_slug,
      dataset_id: ds.id,
      url: ds.source_url || null,
      observed_at: ds.source_modified_at || ds.updated_at || null,
    });
  }

  if (intents.includes('finance') && ctx.search.isAudit) {
    push({
      id: 'ref:egp',
      kind: 'dataset',
      title: 'ระบบจัดซื้อจัดจ้างภาครัฐ (e-GP)',
      source: 'กรมบัญชีกลาง (gprocurement.go.th)',
      province_slug: 'all',
      dataset_id: null,
      url: 'https://www.gprocurement.go.th',
      observed_at: null,
    });
  }

  if (intents.includes('air_quality') && ctx.env.air.length > 0) {
    push({
      id: 'env:air4thai',
      kind: 'telemetry',
      title: 'ค่าฝุ่น PM2.5 สถานีตรวจวัด (Air4Thai / Open-Meteo)',
      source: 'กรมควบคุมมลพิษ (Air4Thai)',
      province_slug: scope.effectiveProvince,
      dataset_id: null,
      url: 'http://air4thai.pcd.go.th',
      observed_at: latestObserved(ctx.env.air),
    });
  }

  if (intents.includes('hotspot') && ctx.env.hotspots.length > 0) {
    push({
      id: 'env:firms',
      kind: 'telemetry',
      title: 'จุดความร้อนไฟป่า 24 ชม. (NASA FIRMS VIIRS)',
      source: 'NASA FIRMS (NOAA-20 VIIRS)',
      province_slug: scope.effectiveProvince,
      dataset_id: null,
      url: 'https://firms.modaps.eosdis.nasa.gov',
      observed_at: latestObserved(ctx.env.hotspots),
    });
  }

  if (
    (intents.includes('dam_storage') && ctx.env.dams.length > 0) ||
    (intents.includes('water_level') && ctx.env.water.length > 0) ||
    (intents.includes('rainfall') && ctx.env.rain.length > 0)
  ) {
    const refRows = ctx.env.dams.length ? ctx.env.dams : ctx.env.water.length ? ctx.env.water : ctx.env.rain;
    push({
      id: 'env:thaiwater',
      kind: 'telemetry',
      title: 'ข้อมูลเขื่อน ระดับน้ำ และปริมาณฝน (ThaiWater)',
      source: 'สถาบันสารสนเทศทรัพยากรน้ำ (สสน.)',
      province_slug: scope.effectiveProvince,
      dataset_id: null,
      url: 'https://www.thaiwater.net',
      observed_at: latestObserved(refRows),
    });
  }

  if (intents.includes('weather') && ctx.env.weather.length > 0) {
    push({
      id: 'env:tmd',
      kind: 'telemetry',
      title: 'สภาพอากาศสถานีตรวจวัด (กรมอุตุนิยมวิทยา)',
      source: 'กรมอุตุนิยมวิทยา (TMD)',
      province_slug: scope.effectiveProvince,
      dataset_id: null,
      url: 'https://www.tmd.go.th',
      observed_at: latestObserved(ctx.env.weather),
    });
  }

  for (const n of (ctx.news || []).slice(0, 2)) {
    push({
      id: `news:${n.id}`,
      kind: 'news',
      title: n.title,
      source: n.agency || formatProvinceShort(n.province_slug),
      province_slug: n.province_slug || scope.effectiveProvince,
      dataset_id: null,
      url: n.url || null,
      observed_at: n.published_at || null,
    });
  }

  return out;
}

// ============================================================
// Follow-up Suggestions
// ============================================================

export function buildFollowUps(scope, intents) {
  const isBkk = scope.effectiveProvince === 'bangkok';
  const shortProv = scope.effectiveProvince === 'all' ? '' : `ใน${scope.provinceLabel}`;
  const candidates = [];

  if (intents.includes('national_budget')) {
    return [
      '10 หน่วยรับงบประมาณที่ได้งบปี 2570 สูงสุดมีหน่วยงานไหนบ้าง',
      'งบประมาณแผ่นดินปี 2570 ที่ระบุจังหวัดเชียงใหม่และน่าน',
      'สรุปจัดซื้อจัดจ้าง กทม. หน่วยงานไหนและผู้รับจ้างรายใดมูลค่าสูงสุด',
    ];
  }
  if (intents.includes('egp_procurement')) {
    return scope.effectiveProvince === 'all'
      ? [
          'โครงการ e-bidding ที่มีผู้เสนอราคารายเดียว มูลค่าสูงสุดมีอะไรบ้าง',
          'สรุปจัดซื้อจัดจ้าง e-GP และโครงการมูลค่าสูงสุดในจังหวัดน่าน',
          '150 หน่วยงานรัฐและคู่สัญญา e-GP มูลค่าสูงสุดทั่วประเทศเดือนตุลาคม 2569',
        ]
      : [
          'สรุปจัดซื้อจัดจ้างภาครัฐ e-GP 77 จังหวัด จังหวัดไหนมูลค่าสัญญาสูงสุด',
          'โครงการ e-bidding ที่มีผู้เสนอราคารายเดียว มูลค่าสูงสุดมีอะไรบ้าง',
          `งบประมาณแผ่นดินปี 2570 ที่ระบุ${scope.provinceLabel}มีอะไรบ้าง`,
        ];
  }
  if (intents.includes('bma_procurement')) {
    return [
      '200 สัญญาจัดซื้อจัดจ้าง กทม. มูลค่าสูงสุดมีโครงการอะไรบ้าง',
      'งบประมาณแผ่นดินปี 2570 กระทรวงไหนได้มากที่สุด 5 อันดับแรก',
      'ปัญหาเมือง กทม. ล่าสุดใน Traffy Fondue มีอะไรบ้าง',
    ];
  }
  if (intents.includes('law')) {
    return [
      'ผลการลงมติและร่างกฎหมายล่าสุดในรัฐสภามีอะไรบ้าง',
      'กฎหมายสำนักงานคณะกรรมการกฤษฎีกาปี 2568 ล่าสุดมีเรื่องอะไร',
      'สรุปสถิติคำวินิจฉัยศาลรัฐธรรมนูญและมาตราที่ถูกอ้างอิงมากที่สุด',
    ];
  }
  if (intents.includes('court')) {
    return [
      'สถิติคดีทุจริตและคดียึดทรัพย์ฟอกเงินของศาลยุติธรรม ปี 2568 มีกี่คดี',
      'ตัวอย่างคำพิพากษาศาลฎีกาปี 2569 หรือคดีอาญาน่าสนใจมีอะไรบ้าง',
      'อุทาหรณ์คดีปกครองล่าสุดของศาลปกครองเกี่ยวกับท้องถิ่นหรือ อบจ. มีเรื่องอะไรบ้าง',
    ];
  }
  if (intents.includes('parliament')) {
    return [
      'ราชกิจจานุเบกษา ประเภท ก ปี 2569 ล่าสุดมีกฎหมายอะไรบ้าง',
      'รายชื่อพรรคการเมืองและองค์กรในรัฐสภาไทย',
      'งบประมาณแผ่นดินปี 2570 กระทรวงไหนได้มากที่สุด 5 อันดับแรก',
    ];
  }
  if (intents.includes('tourism')) {
    return scope.effectiveProvince === 'all'
      ? [
          'สถิตินักท่องเที่ยวและรายได้ท่องเที่ยวจังหวัดเชียงใหม่ ปี 2568–2569',
          'สถิตินักท่องเที่ยวและรายได้ท่องเที่ยวจังหวัดภูเก็ต ปี 2568–2569',
          'งบประมาณแผ่นดินปี 2570 กระทรวงไหนได้มากที่สุด 5 อันดับแรก',
        ]
      : [
          'จังหวัดไหนมีรายได้ท่องเที่ยวสูงสุดปี 2568–2569',
          `งบประมาณแผ่นดินปี 2570 ที่ระบุ${scope.provinceLabel}มีอะไรบ้าง`,
          `ฝุ่น PM2.5 และสภาพอากาศ${scope.provinceLabel}วันนี้`,
        ];
  }

  if (intents.includes('oversight')) {
    if (scope.effectiveProvince === 'all') {
      return [
        'ติดตามมติชี้มูล ป.ป.ช. และผลตรวจ สตง. ในจังหวัดน่าน',
        'รายงานตรวจสอบ สตง. และ ป.ป.ช. ในจังหวัดเชียงใหม่',
        'รายงานตรวจสอบผลสัมฤทธิ์ สตง. ในกรุงเทพมหานคร',
      ];
    }
    const list = [
      `รายงานและผลการตรวจสอบของ สตง. ${shortProv}`,
      `ติดตามมติชี้มูลและคดี ป.ป.ช. ${shortProv}`,
    ];
    if (scope.effectiveProvince !== 'bangkok') {
      list.push(`บัญชีรายชื่อหน่วยรับตรวจของ สตง. ${shortProv}`);
    } else {
      list.push(`เปรียบเทียบชุดข้อมูลงบประมาณ ${ACTIVE_SLUGS.size} จังหวัด`);
    }
    return list;
  }

  if (intents.includes('finance')) {
    if (scope.effectiveProvince === 'nan') {
      return [
        'งบประมาณโครงการท่องเที่ยวในจังหวัดน่าน',
        'รายได้จากการท่องเที่ยวและ OTOP จังหวัดน่าน',
        `เปรียบเทียบชุดข้อมูลงบประมาณ ${ACTIVE_SLUGS.size} จังหวัด`,
      ];
    }
    if (scope.effectiveProvince === 'bangkok') {
      return [
        `เปรียบเทียบชุดข้อมูลงบประมาณ ${ACTIVE_SLUGS.size} จังหวัด`,
        'ปัญหาเมือง กทม. ล่าสุดใน Traffy Fondue',
        'ข่าวประกาศราชการล่าสุดในกรุงเทพมหานคร',
      ];
    }
    if (scope.effectiveProvince === 'all') {
      return [
        'ข้อมูลงบประมาณจังหวัดพะเยา',
        'งบประมาณโครงการในจังหวัดเชียงใหม่',
        'งบประมาณโครงการท่องเที่ยวในจังหวัดน่าน',
      ];
    }
    return [
      `งบประมาณโครงการ${shortProv}`,
      `ชุดข้อมูลเศรษฐกิจและรายได้${shortProv}`,
      `เปรียบเทียบชุดข้อมูลงบประมาณ ${ACTIVE_SLUGS.size} จังหวัด`,
    ];
  }

  if (!intents.includes('earthquake')) {
    candidates.push('วันนี้มีแผ่นดินไหวในไทยและภูมิภาคใกล้เคียงไหม');
  }
  if (!intents.includes('air_quality') && !intents.includes('hotspot')) {
    candidates.push(
      scope.effectiveProvince === 'all'
        ? 'สรุปฝุ่น PM2.5 และจุดความร้อนไฟป่าวันนี้'
        : `ฝุ่น PM2.5 และไฟป่า${shortProv}วันนี้เป็นอย่างไร`
    );
  }
  if (!intents.includes('dam_storage')) {
    candidates.push('เขื่อนไหนมีปริมาณน้ำมากที่สุดตอนนี้');
  }
  if (!intents.includes('traffy')) {
    if (isBkk) candidates.push('ปัญหาเมือง กทม. ล่าสุดใน Traffy Fondue');
    else if (scope.effectiveProvince === 'phuket') candidates.push('ปัญหาเมืองภูเก็ตใน Traffy Fondue ล่าสุดมีอะไรบ้าง');
    else if (scope.effectiveProvince === 'songkhla') candidates.push('รายงานแจ้งปัญหาหาดใหญ่–สงขลาใน Traffy Fondue ล่าสุด');
    else if (scope.effectiveProvince === 'all') candidates.push('สถิติ Traffy Fondue จังหวัดไหนแจ้งเยอะสุด 5 อันดับแรก');
    else candidates.push(`สถิติ Traffy Fondue ${shortProv}เป็นอย่างไร`);
  }
  if (!intents.includes('districts') && scope.effectiveProvince !== 'all') {
    candidates.push(`${scope.provinceLabel}มีกี่อำเภอ มีอำเภออะไรบ้าง`);
  }
  if (!intents.includes('water_level')) {
    candidates.push(
      scope.effectiveProvince === 'all'
        ? 'ระดับน้ำท่าแม่น้ำสายหลักตอนนี้ปกติไหม'
        : `ระดับน้ำท่าและฝน${shortProv}ล่าสุด`
    );
  }
  if (!intents.includes('datasets')) {
    candidates.push(
      isBkk
        ? 'รายชื่อ 50 เขตกรุงเทพมหานคร'
        : `หาชุดข้อมูลการเกษตรและข้าว${shortProv || 'ในน่าน'}`
    );
  }
  if (!intents.includes('news')) {
    candidates.push(`ข่าวประกาศราชการล่าสุด${shortProv}`);
  }

  return candidates.slice(0, 3);
}

