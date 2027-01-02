export type TabKey = 'overview' | 'analytics' | 'entity' | 'ask' | 'datasets' | 'connect' | 'playground' | 'sources';

export type AnalyticsViewParam = 'map' | 'charts' | 'compare';
export type MapLayerParam = 'pm25' | 'egp_value' | 'egp_construction' | 'hotspot' | 'earthquake' | 'dam';

const VALID_ANALYTICS_VIEWS: readonly AnalyticsViewParam[] = ['map', 'charts', 'compare'];
const VALID_MAP_LAYERS: readonly MapLayerParam[] = [
  'pm25',
  'egp_value',
  'egp_construction',
  'hotspot',
  'earthquake',
  'dam',
];

export function statusBadgeClass(label: string): string {
  if (/ดีมาก|ดี$|ปกติ|ไม่มีฝน|เบามาก|เบา$|ok|completed/.test(label)) return 'badge badge-ok';
  if (/ปานกลาง|เล็กน้อย|น้ำน้อย|อากาศเย็น|น้ำปานกลาง|skipped/.test(label)) return 'badge badge-warn';
  if (/กระทบ|หนัก|ล้นตลิ่ง|วิกฤติ|หนาแน่นสูง|น้ำมาก|รุนแรง|error|failed/.test(label)) return 'badge badge-alert';
  return 'badge badge-neutral';
}

export function parseInitialRoute(): {
  tab: TabKey;
  province: string | null;
  datasetId: string | null;
  query: string;
  entityType?: 'auto' | 'province' | 'agency' | 'contractor';
  entityQuery?: string;
  analyticsView?: AnalyticsViewParam;
  analyticsLayer?: MapLayerParam;
  chartProvince?: string | null;
  compareProvinces?: string[];
} {
  try {
    const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
    const params = new URLSearchParams(window.location.search);
    const qProv = params.get('province')?.trim().toLowerCase() || null;
    const qSearch = params.get('q')?.trim() || '';

    const rawView = (params.get('view') || '').trim().toLowerCase() as AnalyticsViewParam;
    const analyticsView = VALID_ANALYTICS_VIEWS.includes(rawView) ? rawView : undefined;
    const rawLayer = (params.get('layer') || '').trim().toLowerCase() as MapLayerParam;
    const analyticsLayer = VALID_MAP_LAYERS.includes(rawLayer) ? rawLayer : undefined;
    const chartProvince = params.get('chartProvince')?.trim().toLowerCase() || null;
    const rawCompare = (params.get('provinces') || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const compareProvinces = Array.from(new Set(rawCompare)).slice(0, 5);

    if (pathname.startsWith('/province/')) {
      const slug = decodeURIComponent(pathname.slice('/province/'.length)).trim().toLowerCase();
      return { tab: 'overview', province: slug || 'all', datasetId: null, query: qSearch };
    }
    if (pathname.startsWith('/dataset/')) {
      const dsId = decodeURIComponent(pathname.slice('/dataset/'.length)).trim();
      return { tab: 'datasets', province: qProv, datasetId: dsId || null, query: qSearch };
    }
    if (pathname === '/entity' || pathname.startsWith('/entity/')) {
      const rest = pathname.slice('/entity'.length).replace(/^\/+/, '');
      const parts = rest ? rest.split('/') : [];
      const rawType = parts.length >= 2 ? decodeURIComponent(parts[0]).toLowerCase() : (params.get('type') || 'auto').toLowerCase();
      const entityType = (['province', 'agency', 'contractor'].includes(rawType) ? rawType : 'auto') as
        | 'auto'
        | 'province'
        | 'agency'
        | 'contractor';
      const entityQuery = parts.length >= 2 ? decodeURIComponent(parts.slice(1).join('/')) : (parts[0] ? decodeURIComponent(parts[0]) : qSearch);
      return { tab: 'entity', province: qProv, datasetId: null, query: qSearch, entityType, entityQuery };
    }
    if (pathname === '/map' || pathname === '/analytics') {
      return {
        tab: 'analytics',
        province: qProv,
        datasetId: null,
        query: qSearch,
        analyticsView: pathname === '/map' ? (analyticsView || 'map') : analyticsView,
        analyticsLayer,
        chartProvince,
        compareProvinces: compareProvinces.length >= 2 ? compareProvinces : undefined,
      };
    }
    const section = pathname.slice(1) as TabKey;
    if (['entity', 'ask', 'datasets', 'connect', 'playground', 'sources'].includes(section)) {
      return { tab: section, province: qProv, datasetId: null, query: qSearch };
    }
    return { tab: 'overview', province: qProv, datasetId: null, query: qSearch };
  } catch {
    return { tab: 'overview', province: null, datasetId: null, query: '' };
  }
}

const NON_NUMERIC_COL_PATTERN = /(^id$|_id$|รหัส|เลขประจำตัว|เลขนิติบุคคล|เลขที่|ทะเบียน|โทรศัพท์|โทร\.|ไปรษณีย์|zip|phone|tax|code|year|ปีงบ|ปี\s*พ\.ศ\.|วันที่|date|lat|lon|ละติจูด|ลองจิจูด)/i;

/**
 * Checks whether a column name and sample values represent quantitative numeric data
 * suitable for right-aligned tabular-nums rendering.
 */
export function isNumericColumn(colName: string, values: unknown[]): boolean {
  if (NON_NUMERIC_COL_PATTERN.test(colName.trim())) return false;
  let checked = 0;
  let numeric = 0;
  for (const v of values) {
    if (v === null || v === undefined) continue;
    const s = String(v).trim();
    if (!s || s === '—' || s === '-') continue;
    checked++;
    const cleaned = s.replace(/,/g, '').replace(/%$/, '').replace(/\s*(บาท|ลบ\.|คน|จุด|กม\.|มม\.|°C|µg\/m³)$/i, '').trim();
    if (/^[+-]?\d+(\.\d+)?$/.test(cleaned)) {
      numeric++;
    }
  }
  return checked > 0 && numeric / checked >= 0.8;
}

export function encodeDatasetPath(id: string): string {
  return encodeURIComponent(id).replace(/%3A/gi, ':');
}

/**
 * Smart comparator for tabular record values: empty/'—' sort last,
 * handles formatted numbers (commas, %), ISO dates, and Thai locale strings.
 */
export function compareRecordValues(a: unknown, b: unknown): number {
  const sA = a === null || a === undefined ? '' : String(a).trim();
  const sB = b === null || b === undefined ? '' : String(b).trim();
  const emptyA = sA === '' || sA === '—' || sA === '-';
  const emptyB = sB === '' || sB === '—' || sB === '-';
  if (emptyA && emptyB) return 0;
  if (emptyA) return 1;
  if (emptyB) return -1;

  const cleanNum = (s: string) => s.replace(/,/g, '').replace(/%$/, '').trim();
  const nA = Number(cleanNum(sA));
  const nB = Number(cleanNum(sB));
  if (Number.isFinite(nA) && Number.isFinite(nB) && /^[+-]?\d/.test(cleanNum(sA)) && /^[+-]?\d/.test(cleanNum(sB))) {
    return nA - nB;
  }

  if (/^\d{4}-\d{2}-\d{2}/.test(sA) && /^\d{4}-\d{2}-\d{2}/.test(sB)) {
    const tA = Date.parse(sA);
    const tB = Date.parse(sB);
    if (!Number.isNaN(tA) && !Number.isNaN(tB)) return tA - tB;
  }

  return sA.localeCompare(sB, 'th', { numeric: true, sensitivity: 'base' });
}

export function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Builds RFC 4180 CSV with UTF-8 BOM so Microsoft Excel opens Thai text correctly.
 */
export function buildCsvContent(columns: string[], rows: Record<string, unknown>[]): string {
  const header = columns.map(escapeCsvCell).join(',');
  const body = rows.map((row) => columns.map((col) => escapeCsvCell(row[col])).join(',')).join('\r\n');
  return `\uFEFF${header}\r\n${body}`;
}

export function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
