import crypto from 'node:crypto';
import readXlsxFile from 'read-excel-file/node';
import { getProvince } from './provinces.mjs';
import { httpGetJson, httpGetText } from '../lib/http.mjs';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

const BLOCKED_HYDRATE_HOSTS = ['catalogapi.nso.go.th'];
const MAX_XLSX_BYTES = 4 * 1024 * 1024;

function inferCategory(pkg) {
  const text = `${pkg.title || ''} ${pkg.notes || ''} ${(pkg.groups || []).map((g) => g.title || g.name).join(' ')} ${(pkg.tags || []).map((t) => t.display_name || t.name).join(' ')}`.toLowerCase();
  if (/เกษตร|ข้าว|พืช|ดิน|ปศุสัตว์|ประมง|ป่าไม้/.test(text)) return 'agriculture';
  if (/สุขภาพ|โรงพยาบาล|สาธารณสุข|แพทย์|ผู้สูงอายุ|โรค/.test(text)) return 'health';
  if (/สิ่งแวดล้อม|ขยะ|มลพิษ|ฝุ่น|อากาศ|น้ำ|พลังงาน|ไฟป่า|จุดความร้อน/.test(text)) return 'environment';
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

function normalizeCell(val) {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? '' : val.toISOString().slice(0, 10);
  if (typeof val === 'object') {
    try {
      return JSON.stringify(val);
    } catch {
      return String(val);
    }
  }
  return String(val).trim();
}

function dedupeColumns(rawCols) {
  const seen = new Map();
  return rawCols.slice(0, 30).map((col, i) => {
    const base = normalizeCell(col).replace(/\s+/g, ' ').slice(0, 80) || `col_${i + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
}

function parseCsvSample(csvText, maxRows = 80) {
  const clean = String(csvText || '').replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return { columns: [], rows: [], totalLines: 0 };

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

  const columns = dedupeColumns(splitLine(lines[0]));
  const rows = [];
  for (let r = 1; r < Math.min(lines.length, maxRows + 1); r++) {
    const vals = splitLine(lines[r]);
    if (vals.every((v) => !v)) continue;
    const obj = {};
    for (let c = 0; c < columns.length; c++) {
      obj[columns[c]] = vals[c] ?? '';
    }
    rows.push(obj);
  }
  return { columns, rows, totalLines: Math.max(0, lines.length - 1) };
}

async function parseXlsxSample(buffer, maxRows = 80) {
  if (!buffer || buffer.length < 4 || buffer.length > MAX_XLSX_BYTES) {
    return { columns: [], rows: [], totalLines: 0 };
  }
  // Verify ZIP/OOXML magic header (PK\x03\x04); skips legacy binary .xls or HTML error pages
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    return { columns: [], rows: [], totalLines: 0 };
  }

  const parsedSheets = await readXlsxFile(buffer);
  if (!Array.isArray(parsedSheets) || parsedSheets.length === 0) {
    return { columns: [], rows: [], totalLines: 0 };
  }

  // read-excel-file v9 returns [{ sheet, data: rows[][] }]; pick the sheet with the most rows
  let rawRows = parsedSheets;
  if (parsedSheets[0] && typeof parsedSheets[0] === 'object' && !Array.isArray(parsedSheets[0]) && Array.isArray(parsedSheets[0].data)) {
    const bestSheet = parsedSheets.reduce((best, cur) =>
      Array.isArray(cur?.data) && cur.data.length > (best?.data?.length || 0) ? cur : best
    , parsedSheets[0]);
    rawRows = bestSheet?.data || [];
  }

  if (!Array.isArray(rawRows) || rawRows.length < 2) {
    return { columns: [], rows: [], totalLines: 0 };
  }

  // Pick the first row (within first 8 rows) containing at least 2 non-empty cells as header
  let headerIdx = -1;
  const searchLimit = Math.min(rawRows.length, 8);
  for (let i = 0; i < searchLimit; i++) {
    const row = Array.isArray(rawRows[i]) ? rawRows[i] : [];
    const nonEmpty = row.filter((cell) => normalizeCell(cell) !== '').length;
    if (nonEmpty >= 2) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx < 0 || headerIdx >= rawRows.length - 1) {
    return { columns: [], rows: [], totalLines: 0 };
  }

  const columns = dedupeColumns(rawRows[headerIdx]);
  const rows = [];
  let totalDataRows = 0;
  for (let r = headerIdx + 1; r < rawRows.length; r++) {
    const vals = Array.isArray(rawRows[r]) ? rawRows[r] : [];
    const hasData = vals.some((cell) => normalizeCell(cell) !== '');
    if (!hasData) continue;
    totalDataRows++;
    if (rows.length < maxRows) {
      const obj = {};
      for (let c = 0; c < columns.length; c++) {
        obj[columns[c]] = normalizeCell(vals[c]);
      }
      rows.push(obj);
    }
  }
  return { columns, rows, totalLines: totalDataRows };
}

function parseJsonSample(text, maxRows = 80) {
  const trimmed = String(text || '').trimStart();
  if (!trimmed || trimmed.startsWith('<')) return { columns: [], rows: [], totalLines: 0 };
  const parsed = JSON.parse(trimmed);
  let arr = null;
  if (Array.isArray(parsed)) arr = parsed;
  else if (parsed && typeof parsed === 'object') {
    for (const key of ['data', 'records', 'results', 'items']) {
      if (Array.isArray(parsed[key])) {
        arr = parsed[key];
        break;
      }
    }
  }
  if (!arr || arr.length === 0) return { columns: [], rows: [], totalLines: 0 };
  const objItems = arr.filter((x) => x && typeof x === 'object' && !Array.isArray(x));
  if (objItems.length === 0) return { columns: [], rows: [], totalLines: 0 };

  const keySet = new Set();
  for (const item of objItems.slice(0, 20)) {
    for (const k of Object.keys(item)) {
      if (keySet.size < 30) keySet.add(k);
    }
  }
  const columns = dedupeColumns([...keySet]);
  const rows = objItems.slice(0, maxRows).map((item) => {
    const obj = {};
    for (const col of columns) {
      obj[col] = normalizeCell(item[col]);
    }
    return obj;
  });
  return { columns, rows, totalLines: objItems.length };
}

function isBlockedHydrateUrl(urlStr) {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    return BLOCKED_HYDRATE_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`));
  } catch {
    return true;
  }
}

async function runWithConcurrency(items, limit, worker) {
  const results = [];
  let idx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const current = idx++;
      results[current] = await worker(items[current], current);
    }
  });
  await Promise.all(runners);
  return results;
}

/**
 * Fetches datasets from provincial GD Catalog CKAN API (`{slug}.gdcatalog.go.th`),
 * tracks incremental changes via content_hash, and hydrates CSV, XLSX, and JSON resources
 * into searchable `tabular_records`.
 */
export async function fetchCkanDatasets(
  provinceSlug = 'nan',
  { maxDatasets = 1000, hydrateLimit = 30, existingHashes = new Map() } = {}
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
      stats: { checked: 0, inserted: 0, updated: 0, skipped: 0, hydratedResources: 0, hydratedByFormat: {} },
      sourceResults: {
        [sourceId]: { ok: false, count: 0, error: err.message },
      },
    };
  }

  // 2. Transform and detect incremental changes via SHA-256 content_hash
  const csvXlsxPool = [];
  const jsonPool = [];
  const seenDatasetIds = new Set();
  const seenResourceIds = new Set();

  for (const pkg of rawPackages) {
    checked++;
    const externalId = String(pkg.id || pkg.name || '');
    if (!externalId) continue;

    const id = `${province.slug}:ckan:${externalId}`;
    if (seenDatasetIds.has(id)) {
      skipped++;
      continue;
    }
    seenDatasetIds.add(id);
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
      description,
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
        ckan_name: pkg.name,
        data_type: pkg.data_type || '',
        data_category: pkg.data_category || '',
        groups: (pkg.groups || []).map((g) => g.title || g.name),
      },
      fetched_at: nowIso,
      updated_at: nowIso,
    });

    let perDatasetCandidates = 0;
    for (const r of pkgResources) {
      const resExtId = String(r.id || crypto.createHash('sha256').update(String(r.url || title)).digest('hex').slice(0, 16));
      const resId = `${id}:res:${resExtId}`;
      if (seenResourceIds.has(resId)) continue;
      seenResourceIds.add(resId);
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

      // Prioritize diverse datasets (max 2 resources per dataset) and skip known CF-blocked hosts
      if (perDatasetCandidates < 2 && resObj.url.startsWith('http') && !isBlockedHydrateUrl(resObj.url)) {
        if (fmt === 'CSV' || fmt === 'XLSX') {
          csvXlsxPool.push({ resObj, datasetId: id, title, fmt });
          perDatasetCandidates++;
        } else if (fmt === 'JSON') {
          jsonPool.push({ resObj, datasetId: id, title, fmt });
          perDatasetCandidates++;
        }
      }
    }
  }

  // Pick XLSX and CSV first (balanced interleave when both exist), then JSON
  const xlsxItems = csvXlsxPool.filter((c) => c.fmt === 'XLSX');
  const csvItems = csvXlsxPool.filter((c) => c.fmt === 'CSV');
  const hydrateCandidates = [];
  let xi = 0;
  let ci = 0;
  // Ensure XLSX gets fair coverage alongside CSV (1 XLSX per 2 CSVs when available)
  while (hydrateCandidates.length < hydrateLimit && (xi < xlsxItems.length || ci < csvItems.length)) {
    if (xi < xlsxItems.length && hydrateCandidates.length < hydrateLimit) hydrateCandidates.push(xlsxItems[xi++]);
    if (ci < csvItems.length && hydrateCandidates.length < hydrateLimit) hydrateCandidates.push(csvItems[ci++]);
    if (ci < csvItems.length && hydrateCandidates.length < hydrateLimit) hydrateCandidates.push(csvItems[ci++]);
  }
  let ji = 0;
  while (hydrateCandidates.length < hydrateLimit && ji < jsonPool.length) {
    hydrateCandidates.push(jsonPool[ji++]);
  }

  // 3. Hydrate CSV / XLSX / JSON resources concurrently (6.5s timeout, concurrency 6)
  let hydratedResources = 0;
  const hydratedByFormat = {};

  await runWithConcurrency(hydrateCandidates, 6, async ({ resObj, datasetId, fmt }) => {
    try {
      const resp = await httpGetText(resObj.url, { timeoutMs: 6500, allowInsecureTls: true });
      if (resp.status < 200 || resp.status >= 300) return;

      let parsed = null;
      const lowerUrl = resObj.url.toLowerCase();
      if (fmt === 'XLSX' || lowerUrl.endsWith('.xlsx')) {
        parsed = await parseXlsxSample(resp.buffer, 80);
      } else if (fmt === 'JSON' || lowerUrl.endsWith('.json')) {
        parsed = parseJsonSample(resp.text, 80);
      } else {
        if (!resp.text || resp.text.trimStart().startsWith('<!DOCTYPE') || resp.text.trimStart().startsWith('<html')) return;
        parsed = parseCsvSample(resp.text, 80);
      }

      if (parsed && parsed.columns.length > 0 && parsed.rows.length > 0) {
        resObj.columns = parsed.columns.slice(0, 30);
        resObj.row_count = parsed.totalLines;
        resObj.extracted_text = parsed.rows
          .slice(0, 5)
          .map((row) => Object.entries(row).map(([k, v]) => `${k}: ${v}`).join(' | '))
          .join('\n')
          .slice(0, 2000);
        resObj.hydrated_at = new Date().toISOString();
        hydratedResources++;
        hydratedByFormat[fmt] = (hydratedByFormat[fmt] || 0) + 1;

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
    } catch {
      // Unresponsive or malformed external agency files are skipped without failing sync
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
    stats: { checked, inserted, updated, skipped, hydratedResources, hydratedByFormat },
    sourceResults,
  };
}
