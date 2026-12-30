import crypto from 'node:crypto';
import { PROVINCES } from './provinces.mjs';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

const WEVIS_BUDGET_BASE = 'https://raw.githubusercontent.com/wevisdemo/thailand-open-budget/main';

function roundM(thb) {
  return Number((Number(thb || 0) / 1_000_000).toFixed(2));
}

function pctChange(curr, prev) {
  if (!prev || prev <= 0) return null;
  return Number((((curr - prev) / prev) * 100).toFixed(2));
}

async function fetchJsonSequential(relPath, timeoutMs = 45000) {
  const url = `${WEVIS_BUDGET_BASE}/${relPath}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'ThaiGovDataHub/3.2 (open-data-sync)' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`WeVis budget fetch failed (${relPath}): HTTP ${res.status}`);
  }
  return res.json();
}

function buildProvinceMatchers() {
  return PROVINCES.map((p) => {
    const name = p.name_th;
    if (p.slug === 'bangkok') {
      return {
        province: p,
        re: /กรุงเทพมหานคร|กรุงเทพฯ|กทม\.?(?!\w)/,
      };
    }
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return {
      province: p,
      re: new RegExp(
        `(?:จังหวัด|จ\\.|อบจ\\.|องค์การบริหารส่วนจังหวัด|เทศบาล(?:นคร|เมือง|ตำบล)?[^\\s]{0,20})\\s*${escaped}`
      ),
    };
  });
}

const PROVINCE_MATCHERS = buildProvinceMatchers();

function matchProvincesInItem(item) {
  const hay = `${item.budgetary || ''} ${item.project || ''} ${item.output || ''} ${item.description || ''}`;
  const hits = [];
  for (const m of PROVINCE_MATCHERS) {
    if (m.re.test(hay)) hits.push(m.province.slug);
  }
  return hits;
}

function aggregateYear(items, yearKey, { collectTopItems = false, provinceStats = null } = {}) {
  let totalThb = 0;
  const byMinistry = new Map();
  const byAgency = new Map();
  let topItems = [];

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const amt = Number(it.amount) || 0;
    totalThb += amt;

    const minName = String(it.ministry || 'ไม่ระบุกระทรวง').trim();
    const agName = String(it.budgetary || 'ไม่ระบุหน่วยงาน').trim();
    const cat = String(it.category || '').trim();

    let mRec = byMinistry.get(minName);
    if (!mRec) {
      mRec = { name: minName, amount: 0, items: 0, agencies: new Set() };
      byMinistry.set(minName, mRec);
    }
    mRec.amount += amt;
    mRec.items += 1;
    mRec.agencies.add(agName);

    const agKey = `${minName}||${agName}`;
    let aRec = byAgency.get(agKey);
    if (!aRec) {
      aRec = {
        ministry: minName,
        agency: agName,
        amount: 0,
        investAmount: 0,
        personnelAmount: 0,
        items: 0,
      };
      byAgency.set(agKey, aRec);
    }
    aRec.amount += amt;
    aRec.items += 1;
    if (cat.includes('งบลงทุน')) aRec.investAmount += amt;
    if (cat.includes('งบบุคลากร')) aRec.personnelAmount += amt;

    if (provinceStats) {
      const matched = matchProvincesInItem(it);
      if (matched.length > 0 && matched.length <= 3) {
        const share = matched.length === 1 ? amt : amt / matched.length;
        for (const slug of matched) {
          const ps = provinceStats.get(slug);
          if (!ps) continue;
          ps[yearKey] += share;
          if (yearKey === 'y2570') {
            ps.items2570 += 1;
            ps.agencies.set(agName, (ps.agencies.get(agName) || 0) + share);
          }
        }
      }
    }

    if (collectTopItems && amt > 0) {
      topItems.push({
        ministry: minName,
        agency: agName,
        plan: String(it.plan || '').trim(),
        category: cat,
        description: String(it.project || it.output || it.description || 'ไม่ระบุรายการ').trim(),
        detail: String(it.description || '').trim(),
        amount: amt,
        pdf_name: String(it.pdf_name || '').trim(),
        page_url: String(it.page_url || '').trim(),
      });
      if (topItems.length >= 600) {
        topItems.sort((a, b) => b.amount - a.amount);
        topItems = topItems.slice(0, 200);
      }
    }
  }

  if (collectTopItems) {
    topItems.sort((a, b) => b.amount - a.amount);
    topItems = topItems.slice(0, 200);
  }

  return { totalThb, itemCount: items.length, byMinistry, byAgency, topItems };
}

async function makeDatasetBundle({
  datasetId,
  externalId,
  title,
  description,
  tags,
  sourceUrl,
  resourceUrl,
  resourceName,
  columns,
  rows,
  rowCountOverride = null,
  rawMetadata = {},
  searchExtras = '',
  nowIso,
  contentSeed,
  license = 'WeVis Thailand Open Budget / Bureau of the Budget (Public Data)',
}) {
  const searchText = [title, description, tags.join(' '), searchExtras]
    .join(' ')
    .replace(/\s+/g, ' ')
    .slice(0, 4000);
  const embedding = await generateEmbedding(searchText);
  const contentHash = crypto
    .createHash('sha256')
    .update(`${datasetId}:${contentSeed}:${rows.length}`)
    .digest('hex');

  const dataset = {
    id: datasetId,
    external_id: externalId,
    province_slug: 'bangkok',
    source_id: 'bangkok_wevis_budget',
    title,
    description,
    organization: 'WeVis Thailand Open Budget / สำนักงบประมาณ',
    category: 'economy',
    tags,
    formats: ['JSON', 'TABLE'],
    license,
    update_frequency: 'annual',
    source_url: sourceUrl,
    source_created_at: nowIso,
    source_modified_at: nowIso,
    content_hash: contentHash,
    search_text: searchText,
    embedding: formatEmbeddingForDb(embedding),
    raw_metadata: rawMetadata,
    fetched_at: nowIso,
    updated_at: nowIso,
  };

  const resourceId = `${datasetId}:res:table`;
  const resource = {
    id: resourceId,
    dataset_id: datasetId,
    name: resourceName,
    format: 'TABLE',
    url: resourceUrl,
    size_bytes: null,
    mimetype: 'application/json',
    last_modified: nowIso,
    row_count: rowCountOverride ?? rows.length,
    columns,
    extracted_text: rows
      .slice(0, 6)
      .map((r) => columns.slice(0, 4).map((c) => `${c}: ${r[c] ?? ''}`).join(' | '))
      .join('\n')
      .slice(0, 2000),
    content_hash: contentHash,
    hydrated_at: nowIso,
  };

  const tabularRecords = rows.map((rec, idx) => ({
    dataset_id: datasetId,
    resource_id: resourceId,
    province_slug: 'bangkok',
    row_index: idx + 1,
    record_data: rec,
    row_text: Object.values(rec)
      .filter((v) => v !== null && v !== undefined && String(v).trim() !== '')
      .join(' ')
      .slice(0, 1500),
  }));

  return { dataset, resource, tabularRecords };
}

/**
 * Fetches & aggregates Thailand National Budget FY 2568–2570 from WeVis thailand-open-budget.
 * Loads one JSON file at a time sequentially to keep peak memory low.
 */
export async function fetchNationalBudgetBundle() {
  const nowIso = new Date().toISOString();
  const datasets = [];
  const resources = [];
  const tabularRecords = [];

  try {
    const budgetIndex = await fetchJsonSequential('src/app/data/budget_index.json', 20000);

    const provinceStats = new Map(
      PROVINCES.map((p) => [
        p.slug,
        {
          province: p,
          y2570: 0,
          y2569: 0,
          items2570: 0,
          agencies: new Map(),
        },
      ])
    );

    // Process each fiscal year sequentially so previous ~70MB JSON can be GC'd
    let items70 = await fetchJsonSequential('data/budget_2570_bill.json', 60000);
    const agg70 = aggregateYear(items70, 'y2570', { collectTopItems: true, provinceStats });
    items70 = null;

    let items69 = await fetchJsonSequential('data/budget_2569_bill.json', 60000);
    const agg69 = aggregateYear(items69, 'y2569', { collectTopItems: false, provinceStats });
    items69 = null;

    let items68 = await fetchJsonSequential('data/budget_2568_drafted.json', 60000);
    const agg68 = aggregateYear(items68, 'y2568', { collectTopItems: false, provinceStats: null });
    items68 = null;

    const total70M = roundM(agg70.totalThb);
    const total69M = roundM(agg69.totalThb);
    const total68M = roundM(agg68.totalThb);
    const idxMeta = Array.isArray(budgetIndex)
      ? budgetIndex.map((x) => ({
          year: x.year,
          nick_name: x.nick_name,
          status: x.status,
          updated_date: x.updated_date,
          source_url: x.source_url,
        }))
      : [];

    // 1. Ministries comparison (FY 2568–2570)
    const minNames = [...new Set([...agg70.byMinistry.keys(), ...agg69.byMinistry.keys()])];
    const minSorted = minNames
      .map((name) => {
        const m70 = agg70.byMinistry.get(name);
        const m69 = agg69.byMinistry.get(name);
        const m68 = agg68.byMinistry.get(name);
        const a70 = m70?.amount || 0;
        const a69 = m69?.amount || 0;
        const a68 = m68?.amount || 0;
        return {
          name,
          a70,
          a69,
          a68,
          items70: m70?.items || 0,
          agencyCount70: m70?.agencies.size || 0,
        };
      })
      .sort((a, b) => b.a70 - a.a70);

    const minCols = [
      'อันดับ',
      'กระทรวง/กลุ่มหน่วยงาน',
      'งบปี 2570 (ล้านบาท)',
      'งบปี 2569 (ล้านบาท)',
      'งบปี 2568 (ล้านบาท)',
      'เปลี่ยนแปลง 69→70 (%)',
      'สัดส่วนปี 2570 (%)',
      'จำนวนรายการปี 2570',
      'จำนวนหน่วยรับงบ',
    ];
    const minRows = minSorted.map((m, idx) => ({
      อันดับ: idx + 1,
      'กระทรวง/กลุ่มหน่วยงาน': m.name,
      'งบปี 2570 (ล้านบาท)': roundM(m.a70),
      'งบปี 2569 (ล้านบาท)': roundM(m.a69),
      'งบปี 2568 (ล้านบาท)': roundM(m.a68),
      'เปลี่ยนแปลง 69→70 (%)': pctChange(m.a70, m.a69),
      'สัดส่วนปี 2570 (%)': agg70.totalThb > 0 ? Number(((m.a70 / agg70.totalThb) * 100).toFixed(2)) : 0,
      'จำนวนรายการปี 2570': m.items70,
      จำนวนหน่วยรับงบ: m.agencyCount70,
    }));

    const minBundle = await makeDatasetBundle({
      datasetId: 'bangkok:wevis:budget_2570_ministries',
      externalId: 'wevis_budget_2570_ministries',
      title: `งบประมาณแผ่นดินไทยรายกระทรวง พ.ศ. 2568–2570 (รวมปี 2570: ${(agg70.totalThb / 1e12).toFixed(3)} ล้านล้านบาท)`,
      description:
        `สรุปเปรียบเทียบวงเงินงบประมาณรายจ่ายประจำปี พ.ศ. 2568 (ฉบับร่าง), พ.ศ. 2569 (พ.ร.บ. อนุมัติแล้ว) และ พ.ศ. 2570 (พ.ร.บ. วาระ 3) แยกตามกระทรวงและกลุ่มหน่วยงานรวม ${minRows.length} กลุ่ม จากข้อมูลเปิด WeVis Thailand Open Budget / สำนักงบประมาณ`,
      tags: ['งบประมาณแผ่นดิน', 'พ.ร.บ.งบประมาณ', '2570', '2569', '2568', 'กระทรวง', 'WeVis', 'สำนักงบประมาณ'],
      sourceUrl: 'https://openbudget.wevis.info/',
      resourceUrl: `${WEVIS_BUDGET_BASE}/data/budget_2570_bill.json`,
      resourceName: 'ตารางเปรียบเทียบงบประมาณรายกระทรวง ปีงบ 2568–2570',
      columns: minCols,
      rows: minRows,
      rawMetadata: {
        national_totals_thb: {
          fy2570: agg70.totalThb,
          fy2569: agg69.totalThb,
          fy2568_drafted: agg68.totalThb,
        },
        national_totals_million_thb: {
          fy2570: total70M,
          fy2569: total69M,
          fy2568_drafted: total68M,
        },
        line_item_counts: {
          fy2570: agg70.itemCount,
          fy2569: agg69.itemCount,
          fy2568_drafted: agg68.itemCount,
        },
        budget_index: idxMeta,
      },
      searchExtras: minRows.slice(0, 20).map((r) => `${r['กระทรวง/กลุ่มหน่วยงาน']} ${r['งบปี 2570 (ล้านบาท)']} ล้านบาท`).join(' '),
      nowIso,
      contentSeed: `${total70M}:${total69M}:${total68M}`,
    });
    datasets.push(minBundle.dataset);
    resources.push(minBundle.resource);
    tabularRecords.push(...minBundle.tabularRecords);

    // 2. Top 150 Budgetary Agencies (FY 2570)
    const agSorted = [...agg70.byAgency.entries()]
      .sort((a, b) => b[1].amount - a[1].amount)
      .slice(0, 150);
    const agCols = [
      'อันดับ',
      'หน่วยรับงบประมาณ',
      'กระทรวง',
      'งบปี 2570 (ล้านบาท)',
      'งบปี 2569 (ล้านบาท)',
      'เปลี่ยนแปลง 69→70 (%)',
      'งบลงทุน 2570 (ล้านบาท)',
      'งบบุคลากร 2570 (ล้านบาท)',
      'จำนวนรายการ',
    ];
    const agRows = agSorted.map(([key, rec], idx) => {
      const prev = agg69.byAgency.get(key)?.amount || 0;
      return {
        อันดับ: idx + 1,
        หน่วยรับงบประมาณ: rec.agency,
        กระทรวง: rec.ministry,
        'งบปี 2570 (ล้านบาท)': roundM(rec.amount),
        'งบปี 2569 (ล้านบาท)': roundM(prev),
        'เปลี่ยนแปลง 69→70 (%)': pctChange(rec.amount, prev),
        'งบลงทุน 2570 (ล้านบาท)': roundM(rec.investAmount),
        'งบบุคลากร 2570 (ล้านบาท)': roundM(rec.personnelAmount),
        จำนวนรายการ: rec.items,
      };
    });

    const agBundle = await makeDatasetBundle({
      datasetId: 'bangkok:wevis:budget_2570_agencies',
      externalId: 'wevis_budget_2570_agencies',
      title: '150 หน่วยรับงบประมาณแผ่นดินสูงสุด ประจำปี พ.ศ. 2570 (กรม/หน่วยงาน/มหาวิทยาลัย)',
      description:
        'จัดอันดับ 150 หน่วยรับงบประมาณ (budgetary units) ที่ได้รับจัดสรรงบประมาณรายจ่ายประจำปี พ.ศ. 2570 สูงที่สุด พร้อมเทียบปี 2569 และแยกสัดส่วนงบลงทุนกับงบบุคลากร',
      tags: ['งบประมาณ 2570', 'หน่วยรับงบ', 'กรม', 'งบลงทุน', 'งบบุคลากร', 'WeVis'],
      sourceUrl: 'https://openbudget.wevis.info/',
      resourceUrl: `${WEVIS_BUDGET_BASE}/data/budget_2570_bill.json`,
      resourceName: 'ตาราง 150 หน่วยรับงบประมาณสูงสุด ปีงบ 2570',
      columns: agCols,
      rows: agRows,
      rowCountOverride: agg70.byAgency.size,
      rawMetadata: { total_agencies_2570: agg70.byAgency.size, top_shown: agRows.length },
      searchExtras: agRows.slice(0, 25).map((r) => `${r.หน่วยรับงบประมาณ} ${r.กระทรวง}`).join(' '),
      nowIso,
      contentSeed: `${total70M}:${agg70.byAgency.size}`,
    });
    datasets.push(agBundle.dataset);
    resources.push(agBundle.resource);
    tabularRecords.push(...agBundle.tabularRecords);

    // 3. Top 200 Single FY 2570 Line Items
    const topCols = [
      'อันดับ',
      'กระทรวง',
      'หน่วยรับงบประมาณ',
      'แผนงาน',
      'หมวดงบ',
      'รายการ/โครงการ',
      'งบปี 2570 (ล้านบาท)',
      'เอกสารสำนักงบฯ',
      'ลิงก์ PDF',
    ];
    const topRows = agg70.topItems.map((it, idx) => ({
      อันดับ: idx + 1,
      กระทรวง: it.ministry,
      หน่วยรับงบประมาณ: it.agency,
      แผนงาน: it.plan,
      หมวดงบ: it.category,
      'รายการ/โครงการ': it.description !== it.detail && it.detail ? `${it.description} (${it.detail.slice(0, 120)})` : it.description.slice(0, 240),
      'งบปี 2570 (ล้านบาท)': roundM(it.amount),
      'เอกสารสำนักงบฯ': it.pdf_name,
      'ลิงก์ PDF': it.page_url,
    }));

    const topBundle = await makeDatasetBundle({
      datasetId: 'bangkok:wevis:budget_2570_top_items',
      externalId: 'wevis_budget_2570_top_items',
      title: '200 รายการ/โครงการงบประมาณแผ่นดินมูลค่าสูงสุด ประจำปี พ.ศ. 2570',
      description:
        'รวม 200 รายการเดี่ยวที่มีวงเงินสูงสุดใน พ.ร.บ. งบประมาณรายจ่ายประจำปี พ.ศ. 2570 พร้อมชื่อแผนงาน หมวดงบประมาณ เอกสารอ้างอิง และลิงก์ PDF ต้นฉบับของสำนักงบประมาณ',
      tags: ['งบประมาณ 2570', 'โครงการขนาดใหญ่', 'งบกลาง', 'เอกสารสำนักงบ', 'WeVis'],
      sourceUrl: 'https://openbudget.wevis.info/',
      resourceUrl: `${WEVIS_BUDGET_BASE}/data/budget_2570_bill.json`,
      resourceName: 'ตาราง 200 รายการงบประมาณสูงสุด ปีงบ 2570',
      columns: topCols,
      rows: topRows,
      rowCountOverride: agg70.itemCount,
      rawMetadata: { total_items_2570: agg70.itemCount, top_shown: topRows.length },
      searchExtras: topRows.slice(0, 20).map((r) => `${r.หน่วยรับงบประมาณ} ${r['รายการ/โครงการ']}`).join(' '),
      nowIso,
      contentSeed: `${total70M}:${topRows[0]?.['งบปี 2570 (ล้านบาท)'] || 0}`,
    });
    datasets.push(topBundle.dataset);
    resources.push(topBundle.resource);
    tabularRecords.push(...topBundle.tabularRecords);

    // 4. 77-Province Explicit Budget Mentions (FY 2569 vs 2570)
    const provSorted = [...provinceStats.values()].sort((a, b) => b.y2570 - a.y2570);
    const provCols = [
      'อันดับ',
      'จังหวัด',
      'province_slug',
      'ภูมิภาค',
      'งบที่ระบุจังหวัด ปี 2570 (ล้านบาท)',
      'งบที่ระบุจังหวัด ปี 2569 (ล้านบาท)',
      'จำนวนรายการปี 2570',
      'หน่วยรับงบหลักในจังหวัด',
    ];
    const provRows = provSorted.map((ps, idx) => {
      const topAgencies = [...ps.agencies.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([name]) => name)
        .join(', ');
      return {
        อันดับ: idx + 1,
        จังหวัด: ps.province.name_th,
        province_slug: ps.province.slug,
        ภูมิภาค: ps.province.region,
        'งบที่ระบุจังหวัด ปี 2570 (ล้านบาท)': roundM(ps.y2570),
        'งบที่ระบุจังหวัด ปี 2569 (ล้านบาท)': roundM(ps.y2569),
        'จำนวนรายการปี 2570': ps.items2570,
        หน่วยรับงบหลักในจังหวัด: topAgencies || '—',
      };
    });

    const provBundle = await makeDatasetBundle({
      datasetId: 'bangkok:wevis:budget_2570_provinces',
      externalId: 'wevis_budget_2570_provinces_77',
      title: 'งบประมาณแผ่นดินที่ระบุชื่อจังหวัดครบ 77 จังหวัด พ.ศ. 2569–2570',
      description:
        'รวมรายการใน พ.ร.บ. งบประมาณฯ ปี 2569 และ 2570 ที่ระบุชื่อจังหวัดชัดเจนในหน่วยรับงบประมาณ (เช่น จังหวัด/อบจ./เทศบาล/มหาวิทยาลัย) ผลผลิต หรือโครงการ — หมายเหตุ: ไม่รวมงบส่วนกลางหรือเงินอุดหนุนรวมที่ไม่ได้ระบุจังหวัดในชื่อรายการ',
      tags: ['งบประมาณจังหวัด', '77 จังหวัด', 'งบประมาณ 2570', 'งบประมาณ 2569', 'WeVis'],
      sourceUrl: 'https://openbudget.wevis.info/',
      resourceUrl: `${WEVIS_BUDGET_BASE}/data/budget_2570_bill.json`,
      resourceName: 'ตารางงบประมาณที่ระบุชื่อจังหวัด 77 จังหวัด (ปีงบ 2569–2570)',
      columns: provCols,
      rows: provRows,
      rawMetadata: {
        caveat: 'นับเฉพาะรายการที่ระบุชื่อจังหวัดชัดเจน ไม่รวมงบส่วนกลางที่ยังไม่ได้จัดสรรลงพื้นที่',
        province_count: provRows.length,
        matched_total_2570_million_thb: roundM(provSorted.reduce((s, x) => s + x.y2570, 0)),
      },
      searchExtras: provRows.slice(0, 25).map((r) => `${r.จังหวัด} ${r['งบที่ระบุจังหวัด ปี 2570 (ล้านบาท)']}`).join(' '),
      nowIso,
      contentSeed: `${total70M}:${provRows.length}:${provRows[0]?.['งบที่ระบุจังหวัด ปี 2570 (ล้านบาท)'] || 0}`,
    });
    datasets.push(provBundle.dataset);
    resources.push(provBundle.resource);
    tabularRecords.push(...provBundle.tabularRecords);

    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults: {
        bangkok_wevis_budget: { ok: true, count: datasets.length },
      },
      summary: {
        fy2570_total_thb: agg70.totalThb,
        fy2569_total_thb: agg69.totalThb,
        fy2568_total_thb: agg68.totalThb,
        fy2570_items: agg70.itemCount,
        ministries: minRows.length,
        agencies_stored: agRows.length,
        top_items_stored: topRows.length,
        provinces_stored: provRows.length,
      },
    };
  } catch (err) {
    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults: {
        bangkok_wevis_budget: { ok: false, count: 0, error: err.message },
      },
    };
  }
}
