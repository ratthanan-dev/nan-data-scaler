import crypto from 'node:crypto';
import { getProvince } from './provinces.mjs';
import { httpGetJson, httpGetText } from '../lib/http.mjs';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

function inferCategory(pkg) {
  const text = `${pkg.title || ''} ${pkg.notes || ''} ${(pkg.groups || []).map((g) => g.title || g.name).join(' ')} ${(pkg.tags || []).map((t) => t.display_name || t.name).join(' ')}`.toLowerCase();
  if (/เกษตร|ข้าว|พืช|ดิน|ปศุสัตว์|ประมง|ป่าไม้/.test(text)) return 'agriculture';
  if (/สุขภาพ|โรงพยาบาล|สาธารณสุข|แพทย์|ผู้สูงอายุ|โรค/.test(text)) return 'health';
  if (/สิ่งแวดล้อม|ขยะ|มลพิษ|ฝุ่น|อากาศ|น้ำ|พลังงาน/.test(text)) return 'environment';
  if (/ท่องเที่ยว|วัฒนธรรม|โรงแรม|วัด|โบราณ/.test(text)) return 'tourism';
  if (/งบประมาณ|จัดซื้อ|เศรษฐกิจ|การค้า|อุตสาหกรรม|แรงงาน|รายได้|otop/.test(text)) return 'economy';
  if (/การศึกษา|โรงเรียน|นักเรียน|มหาวิทยาลัย/.test(text)) return 'education';
  if (/คมนาคม|ถนน|ขนส่ง|จราจร|อุบัติเหตุ|ไฟฟ้า|ประปา/.test(text)) return 'infrastructure';
  if (/ประชากร|สถิติ|ทะเบียน|อำเภอ|ตำบล|หมู่บ้าน/.test(text)) return 'demographics';
  return 'general';
}

function parseIsoOrNull(val) {
  if (!val) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function parseCsvSample(csvText, maxRows = 40) {
  const clean = String(csvText || '').replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return { columns: [], rows: [], totalLines: lines.length };

  const splitLine = (line) => {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const columns = splitLine(lines[0]).map((c, i) => c || `col_${i + 1}`);
  const rows = [];
  for (let r = 1; r < Math.min(lines.length, maxRows + 1); r++) {
    const vals = splitLine(lines[r]);
    const obj = {};
    for (let c = 0; c < columns.length; c++) {
      obj[columns[c]] = vals[c] ?? '';
    }
    rows.push(obj);
  }
  return { columns, rows, totalLines: lines.length - 1 };
}

async function runWithConcurrency(items, limit, worker) {
  const results = [];
  let idx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const cur = idx++;
      results[cur] = await worker(items[cur], cur);
    }
  });
  await Promise.all(runners);
  return results;
}

/**
 * Fetches paginated CKAN datasets from <province>.gdcatalog.go.th (and optionally data.go.th).
 * Hydrates a bounded sample of CSV/JSON resources with strict timeout so slow agencies don't stall sync.
 */
export async function fetchCkanDatasets(
  provinceSlug = 'nan',
  { maxDatasets = 400, hydrateLimit = 12, existingHashes = new Map() } = {}
) {
  const province = getProvince(provinceSlug);
  const nowIso = new Date().toISOString();
  const baseUrl = province.gdcatalog_url;
  const sourceId = `${province.slug}_gdcatalog`;

  const datasets = [];
  const resources = [];
  const tabularRecords = [];
  let skipped = 0;
  let updated = 0;
  let inserted = 0;
  let checked = 0;

  // 1. Paginate provincial GD Catalog CKAN API
  const rawPackages = [];
  const pageSize = 100;
  let start = 0;

  try {
    while (start < maxDatasets) {
      const url = `${baseUrl}/api/3/action/package_search?rows=${pageSize}&start=${start}&sort=metadata_modified+desc`;
      const data = await httpGetJson(url, { timeoutMs: 15000, allowInsecureTls: true });
      const batch = data?.result?.results || [];
      const totalCount = data?.result?.count || 0;
      rawPackages.push(...batch);
      start += pageSize;
      if (batch.length === 0 || start >= totalCount) break;
    }
  } catch (err) {
    return {
      datasets: [],
      resources: [],
      tabularRecords: [],
      stats: { checked: 0, inserted: 0, updated: 0, skipped: 0 },
      sourceResults: {
        [sourceId]: { ok: false, count: 0, error: err.message },
      },
    };
  }

  // 2. Transform and detect incremental changes via SHA-256 content_hash
  const csvCandidates = [];
  for (const pkg of rawPackages) {
    checked++;
    const externalId = String(pkg.id || pkg.name || '');
    if (!externalId) continue;

    const id = `${province.slug}:ckan:${externalId}`;
    const title = String(pkg.title || pkg.name || 'Untitled Dataset').trim();
    const description = String(pkg.notes || '').replace(/\s+/g, ' ').trim();
    const organization = String(pkg.organization?.title || pkg.organization?.name || `จังหวัด${province.name_th}`).trim();
    const tags = Array.from(new Set((pkg.tags || []).map((t) => String(t.display_name || t.name || '').trim()).filter(Boolean)));
    const pkgResources = Array.isArray(pkg.resources) ? pkg.resources : [];
    const formats = Array.from(
      new Set(pkgResources.map((r) => String(r.format || '').trim().toUpperCase()).filter(Boolean))
    );
    const category = inferCategory(pkg);
    const license = String(pkg.license_title || pkg.license_id || '').trim();
    const updateFreq = String(pkg.data_frequency || pkg.update_frequency || '').trim();
    const sourceUrl = `${baseUrl}/dataset/${encodeURIComponent(pkg.name || pkg.id)}`;
    const sourceModifiedAt = parseIsoOrNull(pkg.metadata_modified);
    const sourceCreatedAt = parseIsoOrNull(pkg.metadata_created);

    const hashPayload = JSON.stringify({
      title,
      description,
      organization,
      sourceModifiedAt,
      res: pkgResources.map((r) => ({ id: r.id, url: r.url, fmt: r.format, mod: r.last_modified })),
    });
    const contentHash = crypto.createHash('sha256').update(hashPayload).digest('hex');

    const prevHash = existingHashes.get(id);
    if (prevHash && prevHash === contentHash) {
      skipped++;
      continue;
    }
    if (prevHash) updated++;
    else inserted++;

    const searchText = [title, description, organization, category, tags.join(' '), formats.join(' '), province.name_th]
      .join(' ')
      .slice(0, 4000);
    const embedding = await generateEmbedding(searchText);

    datasets.push({
      id,
      external_id: externalId,
      province_slug: province.slug,
      source_id: sourceId,
      title,
      description: description.slice(0, 4000),
      organization,
      category,
      tags,
      formats,
      license,
      update_frequency: updateFreq,
      source_url: sourceUrl,
      source_created_at: sourceCreatedAt,
      source_modified_at: sourceModifiedAt,
      content_hash: contentHash,
      search_text: searchText,
      embedding: formatEmbeddingForDb(embedding),
      raw_metadata: {
        maintainer: pkg.maintainer || '',
        author: pkg.author || '',
        data_type: pkg.data_type || '',
        data_category: pkg.data_category || '',
        groups: (pkg.groups || []).map((g) => g.title || g.name),
      },
      fetched_at: nowIso,
      updated_at: nowIso,
    });

    for (const r of pkgResources) {
      const resExtId = String(r.id || crypto.createHash('sha256').update(String(r.url || title)).digest('hex').slice(0, 16));
      const resId = `${id}:res:${resExtId}`;
      const fmt = String(r.format || '').trim().toUpperCase();
      const resObj = {
        id: resId,
        dataset_id: id,
        name: String(r.name || r.description || title).trim().slice(0, 300),
        format: fmt,
        url: String(r.url || '').trim(),
        size_bytes: Number.isFinite(Number(r.size)) && Number(r.size) > 0 ? Number(r.size) : null,
        mimetype: String(r.mimetype || '').trim(),
        last_modified: parseIsoOrNull(r.last_modified || r.metadata_modified),
        row_count: null,
        columns: [],
        extracted_text: '',
        content_hash: crypto.createHash('sha256').update(`${r.url || ''}:${r.last_modified || ''}`).digest('hex'),
        hydrated_at: null,
      };
      resources.push(resObj);

      if (fmt === 'CSV' && resObj.url.startsWith('http') && csvCandidates.length < hydrateLimit) {
        csvCandidates.push({ resObj, datasetId: id, title });
      }
    }
  }

  // 3. Hydrate a bounded sample of CSV resources (fast 6s timeout, concurrency 4)
  await runWithConcurrency(csvCandidates, 6, async ({ resObj, datasetId }) => {
    try {
      const resp = await httpGetText(resObj.url, { timeoutMs: 6000, allowInsecureTls: true });
      if (resp.status >= 200 && resp.status < 300 && resp.text && !resp.text.trimStart().startsWith('<!DOCTYPE')) {
        const parsed = parseCsvSample(resp.text, 100);
        if (parsed.columns.length > 0 && parsed.rows.length > 0) {
          resObj.columns = parsed.columns.slice(0, 30);
          resObj.row_count = parsed.totalLines;
          resObj.extracted_text = parsed.rows
            .slice(0, 5)
            .map((row) => Object.entries(row).map(([k, v]) => `${k}: ${v}`).join(' | '))
            .join('\n')
            .slice(0, 2000);
          resObj.hydrated_at = new Date().toISOString();

          for (let i = 0; i < parsed.rows.length; i++) {
            const rowData = parsed.rows[i];
            tabularRecords.push({
              dataset_id: datasetId,
              resource_id: resObj.id,
              province_slug: province.slug,
              row_index: i + 1,
              record_data: rowData,
              row_text: Object.values(rowData).join(' ').slice(0, 1500),
            });
          }
        }
      }
    } catch {
      // Unresponsive external agency hosts are skipped without failing sync
    }
  });

  // 4. Optional central data.go.th query (only if API key or accessible)
  const sourceResults = {
    [sourceId]: { ok: true, count: rawPackages.length },
  };
  const dgaKey = process.env.DATA_GO_TH_API_KEY;
  if (dgaKey) {
    try {
      const q = encodeURIComponent(province.name_th);
      const d = await httpGetJson(`https://data.go.th/api/3/action/package_search?q=${q}&rows=50`, {
        timeoutMs: 10000,
        headers: { 'api-key': dgaKey },
      });
      sourceResults[`${province.slug}_data_go_th`] = {
        ok: true,
        count: (d?.result?.results || []).length,
      };
    } catch (err) {
      sourceResults[`${province.slug}_data_go_th`] = { ok: false, count: 0, error: err.message };
    }
  } else {
    sourceResults[`${province.slug}_data_go_th`] = {
      ok: true,
      count: 0,
      note: 'skipped_requires_DATA_GO_TH_API_KEY_for_direct_api',
    };
  }

  return {
    datasets,
    resources,
    tabularRecords,
    stats: { checked, inserted, updated, skipped },
    sourceResults,
  };
}
