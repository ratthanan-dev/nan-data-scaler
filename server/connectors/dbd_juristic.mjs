import crypto from 'node:crypto';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';
import { normalizeDbdApiPayload } from '../lib/entity_linker.mjs';

const DBD_API_BASE = 'https://openapi.dbd.go.th/api/v1/juristic_person';
const DBD_WAREHOUSE_URL = 'https://datawarehouse.dbd.go.th/';

async function runWithConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  const worker = async () => {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

export async function fetchDbdJuristicPerson(taxId, { fetchImpl = fetch } = {}) {
  const cleanId = String(taxId || '').replace(/\D/g, '').trim();
  if (!/^\d{13}$/.test(cleanId)) return null;
  const res = await fetchImpl(`${DBD_API_BASE}/${cleanId}`, {
    headers: { 'User-Agent': 'ThaiGovDataHub/3.5 (dbd-sync)', Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;
  const json = await res.json();
  return normalizeDbdApiPayload(json);
}

/**
 * Enriches top e-GP / BMA contractors with official DBD Open Data juristic person profiles
 * (registered capital, paid-up capital, status, business objective, address).
 * Note: Shareholder lists require DBD DataWarehouse+ web lookup (linked transparently).
 */
export async function fetchDbdContractorsBundle({
  contractorRows = [],
  taxIds = [],
  limit = 60,
  concurrency = 4,
  fetchImpl = fetch,
} = {}) {
  const nowIso = new Date().toISOString();
  const datasets = [];
  const resources = [];
  const tabularRecords = [];

  try {
    const targets = [];
    const seen = new Set();

    for (const r of contractorRows) {
      const d = r?.record_data || r || {};
      const tid = String(d['เลขประจำตัวผู้เสียภาษี'] || d['เลขทะเบียนนิติบุคคล/รหัส'] || '').replace(/\D/g, '');
      if (tid.length !== 13 || seen.has(tid)) continue;
      seen.add(tid);
      targets.push({
        taxId: tid,
        egpName: String(d['ชื่อคู่สัญญา'] || d['ชื่อผู้รับจ้าง/ผู้ขาย'] || '').trim(),
        egpContracts: Number(d['จำนวนสัญญา'] ?? d['จำนวนงานที่ชนะประมูล']) || 0,
        egpTotalM: Number(d['มูลค่าสัญญารวม (ล้านบาท)'] ?? d['มูลค่าที่ได้รับรวม (ล้านบาท)']) || 0,
      });
    }
    for (const rawId of taxIds) {
      const tid = String(rawId || '').replace(/\D/g, '');
      if (tid.length !== 13 || seen.has(tid)) continue;
      seen.add(tid);
      targets.push({ taxId: tid, egpName: '', egpContracts: 0, egpTotalM: 0 });
    }

    const picked = targets.slice(0, Math.max(1, Math.min(Number(limit) || 60, 120)));
    if (picked.length === 0) {
      return {
        datasets,
        resources,
        tabularRecords,
        newsItems: [],
        sourceResults: {
          bangkok_dbd_juristic: { ok: true, count: 0, note: 'No 13-digit juristic IDs supplied' },
        },
      };
    }

    const enriched = await runWithConcurrency(picked, concurrency, async (t) => {
      try {
        const dbd = await fetchDbdJuristicPerson(t.taxId, { fetchImpl });
        if (!dbd) return null;
        const cap = dbd.register_capital_thb;
        const ratio = cap && cap > 0 && t.egpTotalM > 0 ? Number(((t.egpTotalM * 1_000_000) / cap).toFixed(2)) : null;
        return {
          เลขทะเบียนนิติบุคคล: dbd.juristic_id,
          ชื่อนิติบุคคล: dbd.name_th || t.egpName,
          ชื่อภาษาอังกฤษ: dbd.name_en,
          ประเภทนิติบุคคล: dbd.juristic_type,
          สถานะกิจการ: dbd.status,
          วันที่จดทะเบียน: dbd.register_date,
          'ทุนจดทะเบียน (บาท)': cap ?? '—',
          'ทุนชำระแล้ว (บาท)': dbd.paid_up_capital_thb ?? '—',
          รหัสวัตถุประสงค์: dbd.objective_code || '—',
          วัตถุประสงค์ธุรกิจ: dbd.objective_th || '—',
          จังหวัดที่ตั้ง: dbd.province_th || '—',
          ที่อยู่สำนักงานใหญ่: dbd.address || '—',
          'จำนวนสัญญา e-GP': t.egpContracts,
          'มูลค่าสัญญา e-GP (ล้านบาท)': t.egpTotalM,
          อัตราส่วนมูลค่าสัญญาต่อทุนจดทะเบียน: ratio ?? '—',
          ลิงก์ตรวจสอบผู้ถือหุ้น: DBD_WAREHOUSE_URL,
        };
      } catch {
        return null;
      }
    });

    const rows = enriched.filter(Boolean);
    if (rows.length === 0) {
      return {
        datasets,
        resources,
        tabularRecords,
        newsItems: [],
        sourceResults: {
          bangkok_dbd_juristic: { ok: false, count: 0, error: 'DBD Open API returned no valid profiles' },
        },
      };
    }

    const dsId = 'bangkok:dbd:egp_contractors_registry';
    const resId = `${dsId}:res:table`;
    const cols = Object.keys(rows[0]);
    const hash = crypto.createHash('sha256').update(`${dsId}:${rows.length}:${rows[0]['เลขทะเบียนนิติบุคคล']}`).digest('hex');
    const searchText = [
      'ทะเบียนนิติบุคคล คู่สัญญา e-GP กรมพัฒนาธุรกิจการค้า DBD ทุนจดทะเบียน สถานะกิจการ',
      ...rows.slice(0, 25).map((r) => `${r.เลขทะเบียนนิติบุคคล} ${r.ชื่อนิติบุคคล}`),
    ].join(' ').slice(0, 4000);
    const emb = await generateEmbedding(searchText);

    datasets.push({
      id: dsId,
      external_id: 'dbd_egp_contractors_registry',
      province_slug: 'bangkok',
      source_id: 'bangkok_dbd_juristic',
      title: `ทะเบียนนิติบุคคลคู่สัญญา e-GP สูงสุด (${rows.length} ราย · DBD Open API)`,
      description:
        `เชื่อมโยงข้อมูลทะเบียนนิติบุคคลจากกรมพัฒนาธุรกิจการค้า (DBD Open API) กับคู่สัญญาภาครัฐ e-GP/กทม. แสดงทุนจดทะเบียน ทุนชำระแล้ว สถานะกิจการ ประเภทธุรกิจ และอัตราส่วนมูลค่าสัญญาต่อทุนจดทะเบียน (ตัวชี้วัดเชิงสถิติเท่านั้น; ดูรายชื่อผู้ถือหุ้นได้ที่ DBD DataWarehouse+)`,
      organization: 'กรมพัฒนาธุรกิจการค้า (DBD) — Open API',
      category: 'economy',
      tags: ['นิติบุคคล', 'DBD', 'ทุนจดทะเบียน', 'คู่สัญญา', 'e-GP', 'กรมพัฒนาธุรกิจการค้า'],
      formats: ['JSON', 'TABLE'],
      license: 'Open Government Data (DBD Open API)',
      update_frequency: 'monthly',
      source_url: DBD_WAREHOUSE_URL,
      source_created_at: nowIso,
      source_modified_at: nowIso,
      content_hash: hash,
      search_text: searchText,
      embedding: formatEmbeddingForDb(emb),
      raw_metadata: {
        enriched_count: rows.length,
        requested_count: picked.length,
        note: 'Shareholder lists require DBD DataWarehouse+ portal lookup.',
      },
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    resources.push({
      id: resId,
      dataset_id: dsId,
      name: `ตารางข้อมูลนิติบุคคลคู่สัญญา e-GP (${rows.length} ราย)`,
      format: 'TABLE',
      url: DBD_API_BASE,
      size_bytes: null,
      mimetype: 'application/json',
      last_modified: nowIso,
      row_count: rows.length,
      columns: cols,
      extracted_text: rows.slice(0, 6).map((r) => `${r.เลขทะเบียนนิติบุคคล} ${r.ชื่อนิติบุคคล} (ทุน ${r['ทุนจดทะเบียน (บาท)']} บาท)`).join('\n'),
      content_hash: hash,
      hydrated_at: nowIso,
    });
    rows.forEach((rec, i) => {
      tabularRecords.push({
        dataset_id: dsId,
        resource_id: resId,
        province_slug: 'bangkok',
        row_index: i + 1,
        record_data: rec,
        row_text: `${rec.เลขทะเบียนนิติบุคคล} ${rec.ชื่อนิติบุคคล} ${rec.ชื่อภาษาอังกฤษ} ${rec.สถานะกิจการ} ${rec.วัตถุประสงค์ธุรกิจ} ${rec.จังหวัดที่ตั้ง}`.slice(0, 1500),
      });
    });

    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults: {
        bangkok_dbd_juristic: { ok: true, count: rows.length },
      },
      summary: { enriched: rows.length, requested: picked.length },
    };
  } catch (err) {
    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults: {
        bangkok_dbd_juristic: { ok: false, count: 0, error: err.message },
      },
    };
  }
}
