import crypto from 'node:crypto';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

const RATCHA_REPO = 'open-law-data-thailand/soc-ratchakitcha';
const KRISDIKA_REPO = 'open-law-data-thailand/ocs-krisdika';
const RATCHA_HF_URL = `https://huggingface.co/datasets/${RATCHA_REPO}`;
const KRISDIKA_HF_URL = `https://huggingface.co/datasets/${KRISDIKA_REPO}`;

const NOTABLE_LAW_RE =
  /พระราชบัญญัติ|พระราชกฤษฎีกา|กฎกระทรวง|ประกาศกระทรวง|ประกาศสำนักนายก|ระเบียบ|ข้อบัญญัติ|เทศบัญญัติ|จังหวัด|ป\.ป\.ช\.|สตง\./;

async function hfFetchJson(url, timeoutMs = 20000) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'ThaiGovDataHub/3.2 (open-data-sync)' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HF fetch failed (${url}): HTTP ${res.status}`);
  return res.json();
}

async function hfFetchText(url, timeoutMs = 25000) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'ThaiGovDataHub/3.2 (open-data-sync)' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HF text fetch failed (${url}): HTTP ${res.status}`);
  return res.text();
}

function ratchaDocUrl(rec) {
  if (rec?.source_url) return String(rec.source_url);
  if (rec?.pdf_file) return `https://huggingface.co/datasets/${RATCHA_REPO}/resolve/main/pdf/${rec.pdf_file}`;
  return RATCHA_HF_URL;
}

/**
 * Fetches 2026 Royal Gazette (ราชกิจจานุเบกษา) metadata and 2025 Krisdika codified laws
 * from Open Law Data Thailand on Hugging Face (CC BY 4.0).
 */
export async function fetchOpenLawBundle() {
  const nowIso = new Date().toISOString();
  const datasets = [];
  const resources = [];
  const tabularRecords = [];
  const newsItems = [];

  try {
    const [latestUpdate, ratchaFiles, krisdikaFiles] = await Promise.all([
      hfFetchJson(`https://huggingface.co/datasets/${RATCHA_REPO}/resolve/main/latest_update.json`),
      hfFetchJson(`https://huggingface.co/api/datasets/${RATCHA_REPO}/tree/main/meta/2026`),
      hfFetchJson(`https://huggingface.co/api/datasets/${KRISDIKA_REPO}/tree/main/data/2025`),
    ]);

    const ratchaJsonls = (Array.isArray(ratchaFiles) ? ratchaFiles : [])
      .map((f) => f.path)
      .filter((p) => p && p.endsWith('.jsonl'))
      .sort();

    let total2026Docs = 0;
    const monthlyCounts = {};
    const categoryCounts = {};
    const catALaws = [];
    const latestPool = [];
    const latestTwoMonths = new Set(ratchaJsonls.slice(-2));

    // Fetch 2026 monthly JSONLs sequentially to stay lightweight
    for (const filePath of ratchaJsonls) {
      const text = await hfFetchText(`https://huggingface.co/datasets/${RATCHA_REPO}/resolve/main/${filePath}`, 30000);
      const monthKey = filePath.split('/').pop()?.replace('.jsonl', '') || filePath;
      let mCount = 0;
      const lines = text.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const ln = lines[i].trim();
        if (!ln) continue;
        let rec;
        try {
          rec = JSON.parse(ln);
        } catch {
          continue;
        }
        mCount += 1;
        total2026Docs += 1;
        const cat = String(rec.category || 'อื่นๆ').trim();
        categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;

        if (cat === 'ก') {
          catALaws.push(rec);
        }
        if (latestTwoMonths.has(filePath)) {
          latestPool.push(rec);
        }
      }
      monthlyCounts[monthKey] = mCount;
    }

    // Sort Category ก newest first
    catALaws.sort((a, b) => {
      const dCmp = String(b.publishDate || '').localeCompare(String(a.publishDate || ''));
      if (dCmp !== 0) return dCmp;
      return String(b.id || '').localeCompare(String(a.id || ''));
    });
    const catARowsRaw = catALaws.slice(0, 350);

    // Pick 200 latest notable notices from latest 2 months
    latestPool.sort((a, b) => {
      const dCmp = String(b.publishDate || '').localeCompare(String(a.publishDate || ''));
      if (dCmp !== 0) return dCmp;
      return String(b.id || '').localeCompare(String(a.id || ''));
    });
    const prioritized = [];
    const remainder = [];
    for (const rec of latestPool) {
      const cat = String(rec.category || '');
      const title = String(rec.doctitle || '');
      if (cat === 'ก' || cat === 'ข' || NOTABLE_LAW_RE.test(title)) {
        prioritized.push(rec);
      } else {
        remainder.push(rec);
      }
    }
    const latestNoticesRaw = [...prioritized, ...remainder].slice(0, 200);
    latestNoticesRaw.sort((a, b) => String(b.publishDate || '').localeCompare(String(a.publishDate || '')));

    const lastUpdatedPipeline = latestUpdate?.last_updated_pipeline || nowIso;

    // 1. Dataset: Royal Gazette 2026 Category ก laws
    const lawCols = ['วันที่ประกาศ', 'ชื่อเรื่อง/กฎหมาย', 'เล่ม', 'ตอน', 'ประเภท', 'หน้า', 'รหัสเอกสาร', 'ลิงก์ PDF'];
    const catARows = catARowsRaw.map((rec) => ({
      วันที่ประกาศ: String(rec.publishDate || ''),
      'ชื่อเรื่อง/กฎหมาย': String(rec.doctitle || '').replace(/\s+/g, ' ').slice(0, 320),
      เล่ม: String(rec.bookNo || ''),
      ตอน: String(rec.section || ''),
      ประเภท: String(rec.category || 'ก'),
      หน้า: String(rec.pageNo || ''),
      รหัสเอกสาร: String(rec.id || ''),
      'ลิงก์ PDF': ratchaDocUrl(rec),
    }));

    const ds1Id = 'bangkok:openlaw:ratchakitcha_2026_laws';
    const ds1Hash = crypto
      .createHash('sha256')
      .update(`${ds1Id}:${lastUpdatedPipeline}:${catALaws.length}:${catARows[0]?.รหัสเอกสาร || ''}`)
      .digest('hex');
    const ds1Search = [
      'ราชกิจจานุเบกษา กฎหมายไทย ปี 2569 2026 ประเภท ก พระราชบัญญัติ พระราชกฤษฎีกา กฎกระทรวง ประกาศ',
      ...catARows.slice(0, 25).map((r) => r['ชื่อเรื่อง/กฎหมาย']),
    ].join(' ').slice(0, 4000);
    const ds1Emb = await generateEmbedding(ds1Search);

    datasets.push({
      id: ds1Id,
      external_id: 'openlaw_ratchakitcha_2026_laws',
      province_slug: 'bangkok',
      source_id: 'bangkok_open_law_ratchakitcha',
      title: `ราชกิจจานุเบกษา ประเภท ก (กฎหมาย/พ.ร.บ./พ.ร.ฎ./กฎกระทรวง) ปี 2569 (${catALaws.length.toLocaleString()} ฉบับ)`,
      description:
        `รวบรวมประกาศราชกิจจานุเบกษา ประเภท ก (กฎหมายสำคัญ) ประจำปี ค.ศ. 2026 / พ.ศ. 2569 ทั้งหมด ${catALaws.length.toLocaleString()} ฉบับ จากฐานข้อมูลเปิด Open Law Data Thailand (สลค. / วุฒิสภา) พร้อมลิงก์ PDF ต้นฉบับ`,
      organization: 'สลค. / Open Law Data Thailand',
      category: 'law',
      tags: ['ราชกิจจานุเบกษา', 'กฎหมาย', 'ประเภท ก', '2569', 'พ.ร.บ.', 'พ.ร.ฎ.', 'กฎกระทรวง'],
      formats: ['JSONL', 'PDF', 'TABLE'],
      license: 'CC BY 4.0 (Open Law Data Thailand)',
      update_frequency: 'daily',
      source_url: RATCHA_HF_URL,
      source_created_at: nowIso,
      source_modified_at: lastUpdatedPipeline,
      content_hash: ds1Hash,
      search_text: ds1Search,
      embedding: formatEmbeddingForDb(ds1Emb),
      raw_metadata: {
        year: 2026,
        total_category_a: catALaws.length,
        total_all_categories_2026: total2026Docs,
        latest_update_pipeline: lastUpdatedPipeline,
      },
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    const ds1ResId = `${ds1Id}:res:table`;
    resources.push({
      id: ds1ResId,
      dataset_id: ds1Id,
      name: `ตารางราชกิจจานุเบกษา ประเภท ก ปี 2569 (${catARows.length} รายการล่าสุด)`,
      format: 'TABLE',
      url: RATCHA_HF_URL,
      size_bytes: null,
      mimetype: 'application/json',
      last_modified: lastUpdatedPipeline,
      row_count: catALaws.length,
      columns: lawCols,
      extracted_text: catARows
        .slice(0, 6)
        .map((r) => `[${r.วันที่ประกาศ}] ${r['ชื่อเรื่อง/กฎหมาย'].slice(0, 120)}`)
        .join('\n')
        .slice(0, 2000),
      content_hash: ds1Hash,
      hydrated_at: nowIso,
    });
    for (let i = 0; i < catARows.length; i++) {
      const rec = catARows[i];
      tabularRecords.push({
        dataset_id: ds1Id,
        resource_id: ds1ResId,
        province_slug: 'bangkok',
        row_index: i + 1,
        record_data: rec,
        row_text: `${rec.วันที่ประกาศ} ${rec['ชื่อเรื่อง/กฎหมาย']} เล่ม ${rec.เล่ม} ตอน ${rec.ตอน} ${rec.ประเภท}`.slice(0, 1500),
      });
    }

    // Emit top 20 newest Category ก laws into gov_news
    for (const rec of catALaws.slice(0, 20)) {
      const id = `ratchakitcha:${rec.id}`;
      const title = String(rec.doctitle || '').replace(/\s+/g, ' ').slice(0, 300);
      if (!title) continue;
      const pubIso = rec.publishDate ? `${rec.publishDate}T00:00:00Z` : nowIso;
      const summary = `ราชกิจจานุเบกษา เล่ม ${rec.bookNo || '—'} ตอนที่ ${rec.section || '—'} ประเภท ${rec.category || 'ก'} หน้า ${rec.pageNo || '—'}`;
      const nEmb = await generateEmbedding(`${title} ${summary}`);
      newsItems.push({
        id,
        province_slug: 'bangkok',
        source_id: 'bangkok_open_law_ratchakitcha',
        title,
        summary,
        url: ratchaDocUrl(rec),
        agency: 'ราชกิจจานุเบกษา (สลค.)',
        published_at: pubIso,
        tags: ['ราชกิจจานุเบกษา', 'กฎหมาย', `ประเภท ${rec.category || 'ก'}`],
        embedding: formatEmbeddingForDb(nEmb),
        fetched_at: nowIso,
      });
    }

    // 2. Dataset: Latest 200 notable Royal Gazette notices
    const noticeRows = latestNoticesRaw.map((rec) => ({
      วันที่ประกาศ: String(rec.publishDate || ''),
      'ชื่อเรื่อง/กฎหมาย': String(rec.doctitle || '').replace(/\s+/g, ' ').slice(0, 320),
      เล่ม: String(rec.bookNo || ''),
      ตอน: String(rec.section || ''),
      ประเภท: String(rec.category || ''),
      หน้า: String(rec.pageNo || ''),
      รหัสเอกสาร: String(rec.id || ''),
      'ลิงก์ PDF': ratchaDocUrl(rec),
    }));

    const ds2Id = 'bangkok:openlaw:ratchakitcha_latest';
    const ds2Hash = crypto
      .createHash('sha256')
      .update(`${ds2Id}:${lastUpdatedPipeline}:${total2026Docs}:${noticeRows[0]?.รหัสเอกสาร || ''}`)
      .digest('hex');
    const ds2Search = [
      'ประกาศราชกิจจานุเบกษาล่าสุด 2569 ประกาศกระทรวง ระเบียบ ข้อบัญญัติ เทศบัญญัติ จังหวัด ป.ป.ช. สตง.',
      ...noticeRows.slice(0, 25).map((r) => r['ชื่อเรื่อง/กฎหมาย']),
    ].join(' ').slice(0, 4000);
    const ds2Emb = await generateEmbedding(ds2Search);

    datasets.push({
      id: ds2Id,
      external_id: 'openlaw_ratchakitcha_latest',
      province_slug: 'bangkok',
      source_id: 'bangkok_open_law_ratchakitcha',
      title: `ประกาศราชกิจจานุเบกษาสำคัญล่าสุด (รวมปี 2569: ${total2026Docs.toLocaleString()} เอกสาร)`,
      description:
        `คัดเลือก 200 ประกาศราชกิจจานุเบกษาสำคัญล่าสุด (เน้นประเภท ก, ข และประกาศกระทรวง/ระเบียบ/ข้อบัญญัติ/จังหวัด) พร้อมสถิติเอกสารทั้งปี 2569 รวม ${total2026Docs.toLocaleString()} ฉบับ อัปเดตจาก Open Law Data Thailand`,
      organization: 'สลค. / Open Law Data Thailand',
      category: 'law',
      tags: ['ราชกิจจานุเบกษา', 'ประกาศล่าสุด', 'กฎระเบียบ', 'ข้อบัญญัติ', '2569'],
      formats: ['JSONL', 'PDF', 'TABLE'],
      license: 'CC BY 4.0 (Open Law Data Thailand)',
      update_frequency: 'daily',
      source_url: RATCHA_HF_URL,
      source_created_at: nowIso,
      source_modified_at: lastUpdatedPipeline,
      content_hash: ds2Hash,
      search_text: ds2Search,
      embedding: formatEmbeddingForDb(ds2Emb),
      raw_metadata: {
        year: 2026,
        total_2026_docs: total2026Docs,
        monthly_counts: monthlyCounts,
        category_counts: categoryCounts,
        latest_record: latestUpdate?.latest_record || null,
        latest_update_pipeline: lastUpdatedPipeline,
      },
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    const ds2ResId = `${ds2Id}:res:table`;
    resources.push({
      id: ds2ResId,
      dataset_id: ds2Id,
      name: 'ตาราง 200 ประกาศราชกิจจานุเบกษาสำคัญล่าสุด',
      format: 'TABLE',
      url: RATCHA_HF_URL,
      size_bytes: null,
      mimetype: 'application/json',
      last_modified: lastUpdatedPipeline,
      row_count: total2026Docs,
      columns: lawCols,
      extracted_text: noticeRows
        .slice(0, 6)
        .map((r) => `[${r.วันที่ประกาศ} · ${r.ประเภท}] ${r['ชื่อเรื่อง/กฎหมาย'].slice(0, 120)}`)
        .join('\n')
        .slice(0, 2000),
      content_hash: ds2Hash,
      hydrated_at: nowIso,
    });
    for (let i = 0; i < noticeRows.length; i++) {
      const rec = noticeRows[i];
      tabularRecords.push({
        dataset_id: ds2Id,
        resource_id: ds2ResId,
        province_slug: 'bangkok',
        row_index: i + 1,
        record_data: rec,
        row_text: `${rec.วันที่ประกาศ} ${rec.ประเภท} ${rec['ชื่อเรื่อง/กฎหมาย']} เล่ม ${rec.เล่ม}`.slice(0, 1500),
      });
    }

    // 3. Dataset: Krisdika codified laws (2025)
    const krisJsonls = (Array.isArray(krisdikaFiles) ? krisdikaFiles : [])
      .map((f) => f.path)
      .filter((p) => p && p.endsWith('.jsonl'))
      .sort();
    const krisList = [];
    for (const filePath of krisJsonls) {
      const text = await hfFetchText(`https://huggingface.co/datasets/${KRISDIKA_REPO}/resolve/main/${filePath}`, 25000);
      for (const ln of text.split('\n')) {
        const clean = ln.trim();
        if (!clean) continue;
        try {
          const obj = JSON.parse(clean);
          krisList.push(obj);
        } catch {
          continue;
        }
      }
    }
    krisList.sort((a, b) => String(b.publish_date || '').localeCompare(String(a.publish_date || '')));
    const krisRows = krisList.slice(0, 250).map((k) => ({
      วันที่ประกาศ: String(k.publish_date || ''),
      ชื่อกฎหมาย: String(k.title || '').replace(/\s+/g, ' ').slice(0, 320),
      รหัสกฎหมาย: String(k.law_code || ''),
      จำนวนมาตรา: Array.isArray(k.sections) ? k.sections.length : null,
      สถานะฉบับล่าสุด: k.is_latest === true ? 'ฉบับล่าสุด' : k.is_latest === false ? 'มีฉบับแก้ไข' : '—',
      ลิงก์กฤษฎีกา: String(k.reference_url || KRISDIKA_HF_URL),
    }));

    const krisCols = ['วันที่ประกาศ', 'ชื่อกฎหมาย', 'รหัสกฎหมาย', 'จำนวนมาตรา', 'สถานะฉบับล่าสุด', 'ลิงก์กฤษฎีกา'];
    const ds3Id = 'bangkok:openlaw:krisdika_2025_laws';
    const ds3Hash = crypto
      .createHash('sha256')
      .update(`${ds3Id}:${krisList.length}:${krisRows[0]?.รหัสกฎหมาย || ''}`)
      .digest('hex');
    const ds3Search = [
      'กฎหมายสำนักงานคณะกรรมการกฤษฎีกา ประมวลกฎหมาย พ.ร.บ. พ.ร.ฎ. 2568 2025 Open Law Data',
      ...krisRows.slice(0, 20).map((r) => r.ชื่อกฎหมาย),
    ].join(' ').slice(0, 4000);
    const ds3Emb = await generateEmbedding(ds3Search);

    datasets.push({
      id: ds3Id,
      external_id: 'openlaw_krisdika_2025_laws',
      province_slug: 'bangkok',
      source_id: 'bangkok_open_law_ratchakitcha',
      title: `คลังกฎหมายสำนักงานคณะกรรมการกฤษฎีกา ปี 2568 (${krisList.length.toLocaleString()} ฉบับ)`,
      description:
        `กฎหมายที่รวบรวมและปรับปรุงโดยสำนักงานคณะกรรมการกฤษฎีกา ปี 2568 (ค.ศ. 2025) จากชุดข้อมูลเปิด Open Law Data Thailand พร้อมรหัสกฎหมาย จำนวนมาตรา และลิงก์ searchlaw.ocs.go.th`,
      organization: 'สำนักงานคณะกรรมการกฤษฎีกา / Open Law Data Thailand',
      category: 'law',
      tags: ['กฤษฎีกา', 'กฎหมายไทย', '2568', 'ocs-krisdika', 'มาตรา'],
      formats: ['JSONL', 'TABLE'],
      license: 'CC BY 4.0 (Open Law Data Thailand)',
      update_frequency: 'monthly',
      source_url: KRISDIKA_HF_URL,
      source_created_at: nowIso,
      source_modified_at: krisRows[0]?.วันที่ประกาศ ? `${krisRows[0].วันที่ประกาศ}T00:00:00Z` : nowIso,
      content_hash: ds3Hash,
      search_text: ds3Search,
      embedding: formatEmbeddingForDb(ds3Emb),
      raw_metadata: { year: 2025, total_records: krisList.length },
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    const ds3ResId = `${ds3Id}:res:table`;
    resources.push({
      id: ds3ResId,
      dataset_id: ds3Id,
      name: `ตารางกฎหมายกฤษฎีกา ปี 2568 (${krisRows.length} รายการล่าสุด)`,
      format: 'TABLE',
      url: KRISDIKA_HF_URL,
      size_bytes: null,
      mimetype: 'application/json',
      last_modified: nowIso,
      row_count: krisList.length,
      columns: krisCols,
      extracted_text: krisRows
        .slice(0, 6)
        .map((r) => `[${r.วันที่ประกาศ}] ${r.ชื่อกฎหมาย.slice(0, 120)}`)
        .join('\n')
        .slice(0, 2000),
      content_hash: ds3Hash,
      hydrated_at: nowIso,
    });
    for (let i = 0; i < krisRows.length; i++) {
      const rec = krisRows[i];
      tabularRecords.push({
        dataset_id: ds3Id,
        resource_id: ds3ResId,
        province_slug: 'bangkok',
        row_index: i + 1,
        record_data: rec,
        row_text: `${rec.วันที่ประกาศ} ${rec.ชื่อกฎหมาย} ${rec.รหัสกฎหมาย} ${rec.สถานะฉบับล่าสุด}`.slice(0, 1500),
      });
    }

    return {
      datasets,
      resources,
      tabularRecords,
      newsItems,
      sourceResults: {
        bangkok_open_law_ratchakitcha: { ok: true, count: datasets.length },
      },
      summary: {
        total2026Docs,
        catA2026: catALaws.length,
        latestNotices: noticeRows.length,
        krisdika2025: krisList.length,
        newsEmitted: newsItems.length,
      },
    };
  } catch (err) {
    return {
      datasets,
      resources,
      tabularRecords,
      newsItems,
      sourceResults: {
        bangkok_open_law_ratchakitcha: { ok: false, count: 0, error: err.message },
      },
    };
  }
}
