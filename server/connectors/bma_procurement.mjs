import crypto from 'node:crypto';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { Readable } from 'node:stream';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

const OCP_PUB_URL = 'https://data.open-contracting.org/en/publication/158';
const OCP_JSONL_GZ_URL = `${OCP_PUB_URL}/download?name=full.jsonl.gz`;
const OCP_CSV_TAR_URL = `${OCP_PUB_URL}/download?name=full.csv.tar.gz`;
const OCP_XLSX_URL = `${OCP_PUB_URL}/download?name=full.xlsx`;

function roundThb(v) {
  return Number(Number(v || 0).toFixed(2));
}

function roundM(v) {
  return Number((Number(v || 0) / 1_000_000).toFixed(2));
}

/**
 * Streams BMA Open Contracting (OCDS) publication 158 (~208k records) line-by-line
 * directly from gzipped JSONL without buffering the full uncompressed payload.
 */
export async function fetchBmaProcurementBundle() {
  const nowIso = new Date().toISOString();
  const datasets = [];
  const resources = [];
  const tabularRecords = [];

  try {
    const res = await fetch(OCP_JSONL_GZ_URL, {
      headers: { 'User-Agent': 'ThaiGovDataHub/3.2 (open-data-sync)' },
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok || !res.body) {
      throw new Error(`OCP publication 158 download failed: HTTP ${res.status}`);
    }

    const gunzip = zlib.createGunzip();
    const nodeStream = Readable.fromWeb(res.body).pipe(gunzip);
    const rl = readline.createInterface({ input: nodeStream, crlfDelay: Infinity });

    let totalPlans = 0;
    let totalContractsCount = 0;
    let totalAwardsCount = 0;
    let totalBudgetThb = 0;
    let duplicateBudgetReleases = 0;
    let totalContractValueThb = 0;
    let totalAwardValueThb = 0;
    let totalOpenTenders = 0;
    let totalSelectiveTenders = 0;
    let totalDirectTenders = 0;

    const seenBudgetIds = new Set();
    const byFiscalYear = new Map();
    const byAgency = new Map();
    const bySupplier = new Map();
    let topContracts = [];
    let minTopVal = 0;

    for await (const line of rl) {
      if (!line || line[0] !== '{') continue;
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }

      totalPlans += 1;
      const budgetObj = obj.planning?.budget || {};
      const budgetId = String(budgetObj.id || '').trim();
      const budgetDesc = String(budgetObj.description || 'ไม่ระบุปีงบ').trim();
      const budgetAmt = Number(budgetObj.amount?.amount) || 0;
      const isNewBudget = !budgetId || !seenBudgetIds.has(budgetId);
      if (budgetId) {
        if (isNewBudget) seenBudgetIds.add(budgetId);
        else duplicateBudgetReleases += 1;
      }
      if (isNewBudget) {
        totalBudgetThb += budgetAmt;
      }

      let fy = byFiscalYear.get(budgetDesc);
      if (!fy) {
        fy = { plans: 0, budgetThb: 0, contracts: 0, contractValueThb: 0 };
        byFiscalYear.set(budgetDesc, fy);
      }
      fy.plans += 1;
      if (isNewBudget) {
        fy.budgetThb += budgetAmt;
      }

      const buyerName = String(obj.buyer?.name || 'ไม่ระบุหน่วยงาน').trim();
      let ag = byAgency.get(buyerName);
      if (!ag) {
        ag = {
          name: buyerName,
          buyerId: String(obj.buyer?.id || ''),
          plans: 0,
          budgetThb: 0,
          contracts: 0,
          contractValueThb: 0,
          openCount: 0,
          selectiveCount: 0,
          directCount: 0,
        };
        byAgency.set(buyerName, ag);
      }
      ag.plans += 1;
      if (isNewBudget) {
        ag.budgetThb += budgetAmt;
      }

      const tender = obj.tender || null;
      const tenderVal = Number(tender?.value?.amount) || 0;
      const procMethod = String(tender?.procurementMethod || '').trim().toLowerCase();
      const methodDetails = String(tender?.procurementMethodDetails || tender?.procurementMethod || '').trim();
      if (
        procMethod === 'open' ||
        methodDetails.includes('ประกาศเชิญชวน') ||
        methodDetails.includes('e-bidding') ||
        methodDetails.includes('ประกวดราคาอิเล็กทรอนิกส์')
      ) {
        ag.openCount += 1;
        totalOpenTenders += 1;
      } else if (procMethod === 'selective' || methodDetails.includes('คัดเลือก')) {
        ag.selectiveCount += 1;
        totalSelectiveTenders += 1;
      } else if (procMethod === 'direct' || methodDetails.includes('เฉพาะเจาะจง')) {
        ag.directCount += 1;
        totalDirectTenders += 1;
      }

      const contracts = Array.isArray(obj.contracts) ? obj.contracts : [];
      let recContractVal = 0;
      if (contracts.length > 0) {
        totalContractsCount += contracts.length;
        for (const c of contracts) {
          recContractVal += Number(c?.value?.amount) || 0;
        }
        const effectiveVal = recContractVal > 0 ? recContractVal : tenderVal;
        ag.contracts += contracts.length;
        ag.contractValueThb += effectiveVal;
        fy.contracts += contracts.length;
        fy.contractValueThb += effectiveVal;
        totalContractValueThb += effectiveVal;
      }

      const awards = Array.isArray(obj.awards) ? obj.awards : [];
      let recAwardVal = 0;
      let primarySupplier = '';
      if (awards.length > 0) {
        totalAwardsCount += awards.length;
        for (const aw of awards) {
          const awVal = Number(aw?.value?.amount) || 0;
          recAwardVal += awVal;
          totalAwardValueThb += awVal;
          const suppliers = Array.isArray(aw?.suppliers) ? aw.suppliers : [];
          for (const sup of suppliers) {
            const supId = String(sup?.id || '').trim();
            const supName = String(sup?.name || '').trim();
            if (!supName) continue;
            if (!primarySupplier) primarySupplier = supName;
            const sKey = supId || supName;
            let sr = bySupplier.get(sKey);
            if (!sr) {
              sr = { id: supId, name: supName, awards: 0, totalValueThb: 0, buyers: new Set() };
              bySupplier.set(sKey, sr);
            }
            sr.awards += 1;
            sr.totalValueThb += suppliers.length > 0 ? awVal / suppliers.length : awVal;
            sr.buyers.add(buyerName);
          }
        }
      }

      const rankVal = Math.max(recContractVal, recAwardVal, tenderVal);
      if (rankVal > 0 && (topContracts.length < 200 || rankVal > minTopVal)) {
        const firstContract = contracts[0] || {};
        topContracts.push({
          ocid: String(obj.ocid || ''),
          fiscal_year: budgetDesc,
          buyer: buyerName,
          title: String(firstContract.title || obj.planning?.budget?.project || 'ไม่ระบุชื่อโครงการ').replace(/\s+/g, ' ').slice(0, 260),
          supplier: primarySupplier || '—',
          method: methodDetails || '—',
          budget_thb: budgetAmt,
          value_thb: recContractVal > 0 ? recContractVal : recAwardVal > 0 ? recAwardVal : tenderVal,
          status: String(firstContract.status || tender?.status || 'planned'),
          rankVal,
        });
        if (topContracts.length >= 600) {
          topContracts.sort((a, b) => b.rankVal - a.rankVal);
          topContracts = topContracts.slice(0, 200);
          minTopVal = topContracts[topContracts.length - 1]?.rankVal || 0;
        }
      }
    }

    topContracts.sort((a, b) => b.rankVal - a.rankVal);
    topContracts = topContracts.slice(0, 200);

    const fiscalSummary = Object.fromEntries(
      [...byFiscalYear.entries()]
        .sort((a, b) => a[0].localeCompare(b[0], 'th'))
        .map(([k, v]) => [k, { plans: v.plans, budget_million_thb: roundM(v.budgetThb), contracts: v.contracts, contract_million_thb: roundM(v.contractValueThb) }])
    );

    const seedBase = `${totalPlans}:${seenBudgetIds.size}:${totalContractsCount}:${totalOpenTenders}:${totalSelectiveTenders}:${totalDirectTenders}:${roundM(totalBudgetThb)}:${roundM(totalContractValueThb)}`;

    // 1. All BMA departments & 50 district offices
    const agSorted = [...byAgency.values()].sort(
      (a, b) => (b.budgetThb - a.budgetThb) || (b.contractValueThb - a.contractValueThb)
    );
    const agCols = [
      'อันดับ',
      'หน่วยงาน กทม.',
      'จำนวนแผนงาน',
      'งบประมาณรวม (ล้านบาท)',
      'จำนวนสัญญา',
      'มูลค่าสัญญารวม (ล้านบาท)',
      'วิธีประกาศเชิญชวน/e-bidding (ครั้ง)',
      'วิธีคัดเลือก (ครั้ง)',
      'วิธีเฉพาะเจาะจง (ครั้ง)',
    ];
    const agRows = agSorted.map((a, idx) => ({
      อันดับ: idx + 1,
      'หน่วยงาน กทม.': a.name,
      จำนวนแผนงาน: a.plans,
      'งบประมาณรวม (ล้านบาท)': roundM(a.budgetThb),
      จำนวนสัญญา: a.contracts,
      'มูลค่าสัญญารวม (ล้านบาท)': roundM(a.contractValueThb),
      'วิธีประกาศเชิญชวน/e-bidding (ครั้ง)': a.openCount,
      'วิธีคัดเลือก (ครั้ง)': a.selectiveCount,
      'วิธีเฉพาะเจาะจง (ครั้ง)': a.directCount,
    }));

    const agDsId = 'bangkok:ocp:bma_procurement_agencies';
    const agHash = crypto.createHash('sha256').update(`${agDsId}:${seedBase}`).digest('hex');
    const agSearch = [
      'จัดซื้อจัดจ้าง กทม. กรุงเทพมหานคร หน่วยงาน สำนัก สำนักงานเขต OCDS Open Contracting งบประมาณ สัญญา ประกาศเชิญชวน e-bidding คัดเลือก เฉพาะเจาะจง',
      ...agRows.slice(0, 30).map((r) => `${r['หน่วยงาน กทม.']} ${r['มูลค่าสัญญารวม (ล้านบาท)']} ล้านบาท`),
    ].join(' ').slice(0, 4000);
    const agEmb = await generateEmbedding(agSearch);

    datasets.push({
      id: agDsId,
      external_id: 'ocp_bma_procurement_agencies',
      province_slug: 'bangkok',
      source_id: 'bangkok_ocp_procurement',
      title: `สรุปงบประมาณและการจัดซื้อจัดจ้าง กทม. รายสำนักและ 50 เขต (${totalContractsCount.toLocaleString()} สัญญา · ปีงบ 2566–2569)`,
      description:
        `ข้อมูลเปิดมาตรฐาน OCDS ของกรุงเทพมหานครจาก Open Contracting Partnership (Publication 158) รวม ${totalPlans.toLocaleString()} รายการ (${seenBudgetIds.size.toLocaleString()} รหัสงบประมาณไม่ซ้ำ, ตัดซ้ำ ${duplicateBudgetReleases.toLocaleString()} releases) และ ${totalContractsCount.toLocaleString()} สัญญา แยกตามหน่วยงาน ${agRows.length} แห่ง พร้อมสัดส่วนวิธีประกาศเชิญชวน/e-bidding (${totalOpenTenders.toLocaleString()} ครั้ง) วิธีคัดเลือก (${totalSelectiveTenders.toLocaleString()} ครั้ง) และวิธีเฉพาะเจาะจง (${totalDirectTenders.toLocaleString()} ครั้ง)`,
      organization: 'กรุงเทพมหานคร / Open Contracting Partnership',
      category: 'economy',
      tags: ['จัดซื้อจัดจ้าง', 'กทม', 'OCDS', 'e-bidding', 'ประกาศเชิญชวน', 'คัดเลือก', 'เฉพาะเจาะจง', 'สัญญาภาครัฐ', 'Open Contracting'],
      formats: ['JSON', 'JSONL', 'CSV', 'XLSX', 'TABLE'],
      license: 'CC BY 4.0 (BMA / Open Contracting Partnership)',
      update_frequency: 'weekly',
      source_url: OCP_PUB_URL,
      source_created_at: nowIso,
      source_modified_at: nowIso,
      content_hash: agHash,
      search_text: agSearch,
      embedding: formatEmbeddingForDb(agEmb),
      raw_metadata: {
        total_plans: totalPlans,
        unique_budget_lines: seenBudgetIds.size,
        duplicate_budget_releases: duplicateBudgetReleases,
        total_contracts: totalContractsCount,
        total_awards: totalAwardsCount,
        total_open_tenders: totalOpenTenders,
        total_selective_tenders: totalSelectiveTenders,
        total_direct_tenders: totalDirectTenders,
        total_budget_million_thb: roundM(totalBudgetThb),
        total_contract_value_million_thb: roundM(totalContractValueThb),
        total_award_value_million_thb: roundM(totalAwardValueThb),
        agency_count: agRows.length,
        unique_suppliers: bySupplier.size,
        by_fiscal_year: fiscalSummary,
      },
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    const agResId = `${agDsId}:res:table`;
    resources.push({
      id: agResId,
      dataset_id: agDsId,
      name: `ตารางสรุปจัดซื้อจัดจ้าง กทม. รายหน่วยงาน (${agRows.length} แห่ง)`,
      format: 'TABLE',
      url: OCP_JSONL_GZ_URL,
      size_bytes: null,
      mimetype: 'application/json',
      last_modified: nowIso,
      row_count: agRows.length,
      columns: agCols,
      extracted_text: agRows
        .slice(0, 8)
        .map((r) => `${r.อันดับ}. ${r['หน่วยงาน กทม.']} — สัญญา ${r.จำนวนสัญญา} รายการ (${r['มูลค่าสัญญารวม (ล้านบาท)']} ล้านบาท) · ประกาศเชิญชวน ${r['วิธีประกาศเชิญชวน/e-bidding (ครั้ง)']} · คัดเลือก ${r['วิธีคัดเลือก (ครั้ง)']} · เฉพาะเจาะจง ${r['วิธีเฉพาะเจาะจง (ครั้ง)']}`)
        .join('\n')
        .slice(0, 2000),
      content_hash: agHash,
      hydrated_at: nowIso,
    });
    for (let i = 0; i < agRows.length; i++) {
      const rec = agRows[i];
      tabularRecords.push({
        dataset_id: agDsId,
        resource_id: agResId,
        province_slug: 'bangkok',
        row_index: i + 1,
        record_data: rec,
        row_text: `${rec['หน่วยงาน กทม.']} แผน ${rec.จำนวนแผนงาน} งบ ${rec['งบประมาณรวม (ล้านบาท)']} ล้าน สัญญา ${rec.จำนวนสัญญา} มูลค่า ${rec['มูลค่าสัญญารวม (ล้านบาท)']} ล้าน ประกาศเชิญชวน e-bidding ${rec['วิธีประกาศเชิญชวน/e-bidding (ครั้ง)']} คัดเลือก ${rec['วิธีคัดเลือก (ครั้ง)']} เฉพาะเจาะจง ${rec['วิธีเฉพาะเจาะจง (ครั้ง)']}`.slice(0, 1500),
      });
    }

    // 2. Top 150 Awarded Suppliers
    const supSorted = [...bySupplier.values()].sort((a, b) => b.totalValueThb - a.totalValueThb).slice(0, 150);
    const supCols = [
      'อันดับ',
      'ชื่อผู้รับจ้าง/ผู้ขาย',
      'เลขทะเบียนนิติบุคคล/รหัส',
      'จำนวนงานที่ชนะประมูล',
      'มูลค่าที่ได้รับรวม (ล้านบาท)',
      'จำนวนหน่วยงาน กทม. ที่ทำสัญญา',
    ];
    const supRows = supSorted.map((s, idx) => ({
      อันดับ: idx + 1,
      'ชื่อผู้รับจ้าง/ผู้ขาย': s.name,
      'เลขทะเบียนนิติบุคคล/รหัส': s.id || '—',
      จำนวนงานที่ชนะประมูล: s.awards,
      'มูลค่าที่ได้รับรวม (ล้านบาท)': roundM(s.totalValueThb),
      'จำนวนหน่วยงาน กทม. ที่ทำสัญญา': s.buyers.size,
    }));

    const supDsId = 'bangkok:ocp:bma_procurement_top_suppliers';
    const supHash = crypto.createHash('sha256').update(`${supDsId}:${seedBase}:${bySupplier.size}`).digest('hex');
    const supSearch = [
      'ผู้รับจ้าง ผู้ขาย ชนะประมูล กทม. กรุงเทพมหานคร OCDS จัดซื้อจัดจ้าง มูลค่าสูงสุด บริษัท',
      ...supRows.slice(0, 25).map((r) => `${r['ชื่อผู้รับจ้าง/ผู้ขาย']} ${r['มูลค่าที่ได้รับรวม (ล้านบาท)']} ล้าน`),
    ].join(' ').slice(0, 4000);
    const supEmb = await generateEmbedding(supSearch);

    datasets.push({
      id: supDsId,
      external_id: 'ocp_bma_procurement_top_suppliers',
      province_slug: 'bangkok',
      source_id: 'bangkok_ocp_procurement',
      title: `150 ผู้รับจ้าง/ผู้ขายที่ได้รับงานจัดซื้อจัดจ้าง กทม. มูลค่าสูงสุด (จาก ${bySupplier.size.toLocaleString()} ราย)`,
      description:
        `จัดอันดับบริษัทและผู้ประกอบการที่ชนะงานจัดซื้อจัดจ้างของกรุงเทพมหานครรวมมูลค่าสูงสุดจากข้อมูล Awards มาตรฐาน OCDS (ปีงบ 2566–2569) จำนวนทั้งหมด ${totalAwardsCount.toLocaleString()} รายการ`,
      organization: 'กรุงเทพมหานคร / Open Contracting Partnership',
      category: 'economy',
      tags: ['ผู้รับจ้าง', 'คู่สัญญา', 'กทม', 'จัดซื้อจัดจ้าง', 'OCDS', 'ผู้ชนะประมูล'],
      formats: ['JSON', 'TABLE'],
      license: 'CC BY 4.0 (BMA / Open Contracting Partnership)',
      update_frequency: 'weekly',
      source_url: OCP_PUB_URL,
      source_created_at: nowIso,
      source_modified_at: nowIso,
      content_hash: supHash,
      search_text: supSearch,
      embedding: formatEmbeddingForDb(supEmb),
      raw_metadata: {
        unique_suppliers: bySupplier.size,
        total_awards: totalAwardsCount,
        total_award_value_million_thb: roundM(totalAwardValueThb),
      },
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    const supResId = `${supDsId}:res:table`;
    resources.push({
      id: supResId,
      dataset_id: supDsId,
      name: 'ตาราง 150 ผู้รับจ้าง กทม. มูลค่าสูงสุด (OCDS Awards)',
      format: 'TABLE',
      url: OCP_JSONL_GZ_URL,
      size_bytes: null,
      mimetype: 'application/json',
      last_modified: nowIso,
      row_count: bySupplier.size,
      columns: supCols,
      extracted_text: supRows
        .slice(0, 8)
        .map((r) => `${r.อันดับ}. ${r['ชื่อผู้รับจ้าง/ผู้ขาย']} (${r['มูลค่าที่ได้รับรวม (ล้านบาท)']} ล้านบาท · ${r.จำนวนงานที่ชนะประมูล} งาน)`)
        .join('\n')
        .slice(0, 2000),
      content_hash: supHash,
      hydrated_at: nowIso,
    });
    for (let i = 0; i < supRows.length; i++) {
      const rec = supRows[i];
      tabularRecords.push({
        dataset_id: supDsId,
        resource_id: supResId,
        province_slug: 'bangkok',
        row_index: i + 1,
        record_data: rec,
        row_text: `${rec['ชื่อผู้รับจ้าง/ผู้ขาย']} ${rec['เลขทะเบียนนิติบุคคล/รหัส']} ชนะ ${rec.จำนวนงานที่ชนะประมูล} งาน ${rec['มูลค่าที่ได้รับรวม (ล้านบาท)']} ล้านบาท`.slice(0, 1500),
      });
    }

    // 3. Top 200 Highest-Value Contracts + Bulk Download Resources
    const ctCols = [
      'ocid',
      'ปีงบ',
      'หน่วยงาน กทม.',
      'โครงการ/สัญญา',
      'ผู้รับจ้าง',
      'วิธีจัดหา',
      'งบประมาณ (บาท)',
      'มูลค่าสัญญา/จัดซื้อ (บาท)',
      'สถานะ',
    ];
    const ctRows = topContracts.map((c) => ({
      ocid: c.ocid,
      ปีงบ: c.fiscal_year,
      'หน่วยงาน กทม.': c.buyer,
      'โครงการ/สัญญา': c.title,
      ผู้รับจ้าง: c.supplier,
      วิธีจัดหา: c.method,
      'งบประมาณ (บาท)': roundThb(c.budget_thb),
      'มูลค่าสัญญา/จัดซื้อ (บาท)': roundThb(c.value_thb),
      สถานะ: c.status,
    }));

    const ctDsId = 'bangkok:ocp:bma_procurement_contracts';
    const ctHash = crypto.createHash('sha256').update(`${ctDsId}:${seedBase}:${ctRows[0]?.ocid || ''}`).digest('hex');
    const ctSearch = [
      'สัญญาจัดซื้อจัดจ้าง กทม. โครงการมูลค่าสูงสุด ดาวน์โหลด Bulk CSV JSONL XLSX OCDS',
      ...ctRows.slice(0, 20).map((r) => `${r['หน่วยงาน กทม.']} ${r['โครงการ/สัญญา'].slice(0, 80)} ${r.ผู้รับจ้าง}`),
    ].join(' ').slice(0, 4000);
    const ctEmb = await generateEmbedding(ctSearch);

    datasets.push({
      id: ctDsId,
      external_id: 'ocp_bma_procurement_contracts',
      province_slug: 'bangkok',
      source_id: 'bangkok_ocp_procurement',
      title: `200 สัญญาจัดซื้อจัดจ้าง กทม. มูลค่าสูงสุด + ลิงก์ดาวน์โหลดข้อมูลเต็ม (${totalContractsCount.toLocaleString()} สัญญา)`,
      description:
        `รวม 200 โครงการ/สัญญาที่มีมูลค่าสูงที่สุดของกรุงเทพมหานคร พร้อมลิงก์ดาวน์โหลดไฟล์ Bulk ฉบับเต็มมาตรฐาน OCDS (CSV, JSONL, XLSX) ครอบคลุม ${totalPlans.toLocaleString()} แผนงานและ ${totalContractsCount.toLocaleString()} สัญญา`,
      organization: 'กรุงเทพมหานคร / Open Contracting Partnership',
      category: 'economy',
      tags: ['สัญญาจัดซื้อจัดจ้าง', 'กทม', 'OCDS', 'CSV', 'XLSX', 'JSONL', 'ดาวน์โหลดข้อมูลเต็ม'],
      formats: ['CSV', 'JSONL', 'XLSX', 'TABLE'],
      license: 'CC BY 4.0 (BMA / Open Contracting Partnership)',
      update_frequency: 'weekly',
      source_url: OCP_PUB_URL,
      source_created_at: nowIso,
      source_modified_at: nowIso,
      content_hash: ctHash,
      search_text: ctSearch,
      embedding: formatEmbeddingForDb(ctEmb),
      raw_metadata: {
        total_plans: totalPlans,
        total_contracts: totalContractsCount,
        by_fiscal_year: fiscalSummary,
      },
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    const ctResId = `${ctDsId}:res:table`;
    resources.push(
      {
        id: ctResId,
        dataset_id: ctDsId,
        name: 'ตาราง 200 โครงการ/สัญญา กทม. มูลค่าสูงสุด',
        format: 'TABLE',
        url: OCP_PUB_URL,
        size_bytes: null,
        mimetype: 'application/json',
        last_modified: nowIso,
        row_count: totalContractsCount,
        columns: ctCols,
        extracted_text: ctRows
          .slice(0, 6)
          .map((r) => `[${r.ปีงบ}] ${r['หน่วยงาน กทม.']}: ${r['โครงการ/สัญญา'].slice(0, 80)} (${Number(r['มูลค่าสัญญา/จัดซื้อ (บาท)']).toLocaleString()} บาท)`)
          .join('\n')
          .slice(0, 2000),
        content_hash: ctHash,
        hydrated_at: nowIso,
      },
      {
        id: `${ctDsId}:res:full_csv`,
        dataset_id: ctDsId,
        name: 'ไฟล์เต็มทุกสัญญาและแผนงาน กทม. (full.csv.tar.gz)',
        format: 'CSV',
        url: OCP_CSV_TAR_URL,
        size_bytes: 8951210,
        mimetype: 'application/gzip',
        last_modified: nowIso,
        row_count: totalPlans,
        columns: ctCols,
        extracted_text: 'Bulk OCDS CSV archive for all BMA planning, tender, award, and contract records.',
        content_hash: ctHash,
        hydrated_at: nowIso,
      },
      {
        id: `${ctDsId}:res:full_jsonl`,
        dataset_id: ctDsId,
        name: 'ไฟล์เต็มมาตรฐาน OCDS (full.jsonl.gz)',
        format: 'JSONL',
        url: OCP_JSONL_GZ_URL,
        size_bytes: 6978682,
        mimetype: 'application/gzip',
        last_modified: nowIso,
        row_count: totalPlans,
        columns: [],
        extracted_text: 'Bulk OCDS JSON Lines archive (~208,218 compiled releases).',
        content_hash: ctHash,
        hydrated_at: nowIso,
      },
      {
        id: `${ctDsId}:res:full_xlsx`,
        dataset_id: ctDsId,
        name: 'ไฟล์เต็ม Excel รวมทุกตาราง (full.xlsx)',
        format: 'XLSX',
        url: OCP_XLSX_URL,
        size_bytes: 20741029,
        mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        last_modified: nowIso,
        row_count: totalPlans,
        columns: [],
        extracted_text: 'Bulk OCDS Excel workbook (~20.7 MB).',
        content_hash: ctHash,
        hydrated_at: nowIso,
      }
    );

    for (let i = 0; i < ctRows.length; i++) {
      const rec = ctRows[i];
      tabularRecords.push({
        dataset_id: ctDsId,
        resource_id: ctResId,
        province_slug: 'bangkok',
        row_index: i + 1,
        record_data: rec,
        row_text: `${rec.ปีงบ} ${rec['หน่วยงาน กทม.']} ${rec['โครงการ/สัญญา']} ${rec.ผู้รับจ้าง} ${rec.วิธีจัดหา} ${rec['มูลค่าสัญญา/จัดซื้อ (บาท)']}`.slice(0, 1500),
      });
    }

    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults: {
        bangkok_ocp_procurement: { ok: true, count: datasets.length },
      },
      summary: {
        plans: totalPlans,
        uniqueBudgetLines: seenBudgetIds.size,
        duplicateBudgetReleases,
        totalBudgetMillionThb: roundM(totalBudgetThb),
        contracts: totalContractsCount,
        awards: totalAwardsCount,
        totalOpenTenders,
        totalSelectiveTenders,
        totalDirectTenders,
        agencies: agRows.length,
        suppliers_total: bySupplier.size,
      },
    };
  } catch (err) {
    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults: {
        bangkok_ocp_procurement: { ok: false, count: 0, error: err.message },
      },
    };
  }
}
