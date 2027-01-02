export type TabKey = 'overview' | 'analytics' | 'entity' | 'ask' | 'datasets' | 'connect' | 'playground' | 'sources';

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
} {
  try {
    const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
    const params = new URLSearchParams(window.location.search);
    const qProv = params.get('province')?.trim().toLowerCase() || null;
    const qSearch = params.get('q')?.trim() || '';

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
    if (pathname === '/map') {
      return { tab: 'analytics', province: qProv, datasetId: null, query: qSearch };
    }
    const section = pathname.slice(1) as TabKey;
    if (['analytics', 'entity', 'ask', 'datasets', 'connect', 'playground', 'sources'].includes(section)) {
      return { tab: section, province: qProv, datasetId: null, query: qSearch };
    }
    return { tab: 'overview', province: qProv, datasetId: null, query: qSearch };
  } catch {
    return { tab: 'overview', province: null, datasetId: null, query: '' };
  }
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
