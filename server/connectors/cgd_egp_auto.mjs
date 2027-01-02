import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildCgdEgpBundle } from './cgd_egp.mjs';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

const DGA_EGP_SEARCH_URL =
  'https://data.go.th/api/3/action/package_search?q=' +
  encodeURIComponent('โครงการจัดซื้อจัดจ้างจากระบบการจัดซื้อจัดจ้างภาครัฐ') +
  '&rows=20&sort=metadata_modified+desc';

/**
 * Discovers official CGD / DGA e-GP fiscal-year contract datasets published on data.go.th.
 */
export async function discoverDgaEgpDatasets({ fetchImpl = fetch } = {}) {
  const res = await fetchImpl(DGA_EGP_SEARCH_URL, {
    headers: { 'User-Agent': 'ThaiGovDataHub/3.5 (egp-auto)' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`data.go.th e-GP search HTTP ${res.status}`);
  const json = await res.json();
  const packages = json?.result?.results || [];
  return packages.map((pkg) => ({
    id: pkg.name || pkg.id,
    title: pkg.title || '',
    organization: pkg.organization?.title || 'กรมบัญชีกลาง / DGA',
    modified: pkg.metadata_modified || '',
    url: `https://data.go.th/dataset/${pkg.name || pkg.id}`,
    csv_resources: (pkg.resources || [])
      .filter((r) => String(r?.format || '').toUpperCase() === 'CSV' && r?.url)
      .map((r) => ({ name: r.name || '', url: r.url })),
  }));
}

async function downloadRemoteEgpBatches(urls = [], tempDirs = [], { fetchImpl = fetch } = {}) {
  const downloaded = [];
  for (let i = 0; i < urls.length; i++) {
    const rawUrl = String(urls[i] || '').trim();
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) continue;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'egp-auto-'));
    tempDirs.push(dir);
    const res = await fetchImpl(rawUrl, {
      headers: { 'User-Agent': 'ThaiGovDataHub/3.5 (egp-auto)' },
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`Download failed (${rawUrl}): HTTP ${res.status}`);
    const urlPath = new URL(rawUrl).pathname;
    const ext = path.extname(urlPath) || '.zip';
    const filePath = path.join(dir, `batch_${i}${ext}`);
    fs.writeFileSync(filePath, Buffer.from(await res.arrayBuffer()));
    downloaded.push(filePath);
  }
  return downloaded;
}

/**
 * Automated e-GP multi-month pipeline:
 * - If batchUrls or manifestPath are provided, downloads and parses them via buildCgdEgpBundle,
 *   accumulating into bangkok:egp:monthly_timeseries & bangkok:egp:provinces_monthly_timeseries.
 * - Otherwise discovers official DGA/CGD fiscal-year datasets on data.go.th and emits an index
 *   dataset (bangkok:egp:dga_fiscal_catalog) without failing automated CI.
 */
export async function buildAutoEgpTimeseriesBundle({
  batchUrls = [],
  manifestPath = '',
  targetSlugs = null,
  existingMonthlyRows = [],
  existingProvinceMonthlyRows = [],
  fetchImpl = fetch,
} = {}) {
  const tempDirs = [];
  const nowIso = new Date().toISOString();

  try {
    let urls = [...(Array.isArray(batchUrls) ? batchUrls : [])].filter(Boolean);
    if (manifestPath && fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const list = Array.isArray(manifest) ? manifest : manifest?.batch_urls || manifest?.urls || [];
      urls.push(...list.filter(Boolean));
    }
    urls = [...new Set(urls)];

    if (urls.length > 0) {
      const localFiles = await downloadRemoteEgpBatches(urls, tempDirs, { fetchImpl });
      if (localFiles.length > 0) {
        return await buildCgdEgpBundle({
          inputPaths: localFiles,
          targetSlugs,
          existingMonthlyRows,
          existingProvinceMonthlyRows,
        });
      }
    }

    // Discovery-only mode: keep CI green while keeping catalog of official fiscal-year e-GP archives fresh
    const catalog = await discoverDgaEgpDatasets({ fetchImpl });
    const rows = catalog.map((c, i) => ({
      อันดับ: i + 1,
      รหัสชุดข้อมูล: c.id,
      ชื่อชุดข้อมูล: c.title,
      หน่วยงาน: c.organization,
      จำนวนไฟล์CSV: c.csv_resources.length,
      อัปเดตล่าสุด: c.modified ? String(c.modified).slice(0, 10) : '—',
      ลิงก์ชุดข้อมูล: c.url,
    }));

    if (rows.length === 0) {
      return {
        datasets: [],
        resources: [],
        tabularRecords: [],
        newsItems: [],
        sourceResults: { bangkok_govspending: { ok: true, count: 0, note: 'No new DGA e-GP packages found' } },
      };
    }

    const dsId = 'bangkok:egp:dga_fiscal_catalog';
    const resId = `${dsId}:res:table`;
    const hash = crypto.createHash('sha256').update(`${dsId}:${rows.length}:${rows[0].อัปเดตล่าสุด}`).digest('hex');
    const searchText = `คลังไฟล์จัดซื้อจัดจ้างภาครัฐ e-GP ย้อนหลังรายปีงบประมาณ data.go.th กรมบัญชีกลาง ${rows.map((r) => r.ชื่อชุดข้อมูล).join(' ')}`.slice(0, 4000);
    const emb = await generateEmbedding(searchText);

    return {
      datasets: [
        {
          id: dsId,
          external_id: 'dga_egp_fiscal_catalog',
          province_slug: 'bangkok',
          source_id: 'bangkok_govspending',
          title: `คลังชุดข้อมูลจัดซื้อจัดจ้างภาครัฐ e-GP รายปีงบประมาณ (data.go.th · ${rows.length} ชุด)`,
          description:
            'ดัชนีชุดข้อมูลจัดซื้อจัดจ้าง e-GP รายปีงบประมาณที่เปิดเผยอัตโนมัติบน data.go.th พร้อมจำนวนไฟล์ CSV และวันอัปเดตล่าสุด สำหรับเชื่อมต่อ Pipeline สะสมข้อมูลหลายเดือน/หลายปีงบประมาณ',
          organization: 'กรมบัญชีกลาง / สำนักงานพัฒนารัฐบาลดิจิทัล (DGA)',
          category: 'economy',
          tags: ['e-GP', 'จัดซื้อจัดจ้าง', 'data.go.th', 'Time-Series', 'กรมบัญชีกลาง'],
          formats: ['CSV', 'TABLE'],
          license: 'Open Government Data (DGA / กรมบัญชีกลาง)',
          update_frequency: 'monthly',
          source_url: 'https://data.go.th/dataset/?q=e-gp',
          source_created_at: nowIso,
          source_modified_at: nowIso,
          content_hash: hash,
          search_text: searchText,
          embedding: formatEmbeddingForDb(emb),
          raw_metadata: { discovered_packages: rows.length },
          fetched_at: nowIso,
          updated_at: nowIso,
        },
      ],
      resources: [
        {
          id: resId,
          dataset_id: dsId,
          name: `ดัชนีชุดข้อมูล e-GP บน data.go.th (${rows.length} ชุด)`,
          format: 'TABLE',
          url: DGA_EGP_SEARCH_URL,
          size_bytes: null,
          mimetype: 'application/json',
          last_modified: nowIso,
          row_count: rows.length,
          columns: Object.keys(rows[0]),
          extracted_text: rows.slice(0, 6).map((r) => `${r.รหัสชุดข้อมูล}: ${r.ชื่อชุดข้อมูล}`).join('\n'),
          content_hash: hash,
          hydrated_at: nowIso,
        },
      ],
      tabularRecords: rows.map((rec, i) => ({
        dataset_id: dsId,
        resource_id: resId,
        province_slug: 'bangkok',
        row_index: i + 1,
        record_data: rec,
        row_text: `${rec.รหัสชุดข้อมูล} ${rec.ชื่อชุดข้อมูล} ${rec.หน่วยงาน} ${rec.อัปเดตล่าสุด}`.slice(0, 1500),
      })),
      newsItems: [],
      sourceResults: { bangkok_govspending: { ok: true, count: rows.length } },
      summary: { discoveredPackages: rows.length },
    };
  } finally {
    for (const dir of tempDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }
}
