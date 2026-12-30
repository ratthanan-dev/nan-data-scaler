export interface HubStats {
  province: string;
  provinces_total: number;
  provinces_active: number;
  sources_count: number;
  datasets_count: number;
  resources_count: number;
  tabular_records_count: number;
  env_readings_count: number;
  news_count: number;
  last_synced_at: string | null;
}

export interface ProvinceItem {
  slug: string;
  code: string;
  name_th: string;
  name_en: string;
  region: string;
  gdcatalog_url: string | null;
  district_count: number;
  is_active: boolean;
}

export interface DataSourceItem {
  id: string;
  province_slug: string;
  name: string;
  agency: string;
  source_type: string;
  base_url: string;
  sync_interval_minutes: number;
  is_enabled: boolean;
  last_synced_at: string | null;
  last_status: string;
  record_count: number;
}

export interface DatasetItem {
  id: string;
  external_id: string;
  province_slug: string;
  source_id: string;
  title: string;
  description: string;
  organization: string;
  category: string;
  tags: string[];
  formats: string[];
  license: string;
  update_frequency: string;
  source_url: string;
  source_modified_at: string | null;
  fetched_at: string;
  updated_at: string;
  score?: number;
}

export interface DatasetResource {
  id: string;
  dataset_id: string;
  name: string;
  format: string;
  url: string;
  size_bytes: number | null;
  row_count: number | null;
  columns: string[];
  extracted_text: string;
}

export interface TabularRecord {
  id: number;
  dataset_id?: string;
  row_index: number;
  record_data: Record<string, unknown>;
  row_text: string;
}

export interface EnvReading {
  id: string;
  province_slug: string;
  source_id: string;
  metric_type: 'air_quality' | 'air_quality_model' | 'water_level' | 'rainfall' | 'dam_storage' | 'hotspot' | 'weather' | 'earthquake';
  station_id: string;
  station_name: string;
  district: string;
  primary_value: number | null;
  primary_unit: string;
  status_label: string;
  metrics: Record<string, unknown>;
  observed_at: string | null;
}

export interface NewsItem {
  id: string;
  province_slug?: string;
  title: string;
  summary: string;
  url: string;
  agency: string;
  published_at: string | null;
  tags: string[];
}

export interface SyncRunItem {
  id: number;
  province_slug: string;
  trigger_type: string;
  status: string;
  items_checked: number;
  items_inserted: number;
  items_updated: number;
  items_skipped: number;
  error_message: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface AiCitation {
  id: string;
  kind: 'dataset' | 'telemetry' | 'news';
  title: string;
  source: string;
  province_slug: string;
  dataset_id: string | null;
  url: string | null;
  observed_at: string | null;
}

export interface AiChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AskAiResponse {
  answer: string;
  province_used: string;
  province_label: string;
  intents: string[];
  mode: 'gemini' | 'groq' | 'grounded_rag';
  citations: AiCitation[];
  follow_ups: string[];
  generated_at: string;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = typeof data?.error === 'string' ? data.error : `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data as T;
}

export const api = {
  stats: (province = 'all') => getJson<HubStats>(`/api/v1/stats?province=${encodeURIComponent(province)}`),
  provinces: () => getJson<{ items: ProvinceItem[] }>('/api/v1/provinces'),
  sources: (province = 'all') => getJson<{ items: DataSourceItem[] }>(`/api/v1/sources?province=${encodeURIComponent(province)}`),
  datasets: (params: { province?: string; q?: string; category?: string; format?: string; limit?: number; offset?: number }) => {
    const sp = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v === undefined || v === '') return;
      if (k === 'province') {
        sp.set(k, String(v));
      } else if (v !== 'all') {
        sp.set(k, String(v));
      }
    });
    return getJson<{ items: DatasetItem[]; total: number; limit: number; offset: number }>(`/api/v1/datasets?${sp}`);
  },
  datasetDetail: (id: string) =>
    getJson<{ dataset: DatasetItem; resources: DatasetResource[]; sample_records: TabularRecord[] }>(
      `/api/v1/datasets/${encodeURIComponent(id)}`
    ),
  datasetRecords: (id: string, q = '', limit = 50) =>
    getJson<{ items: TabularRecord[]; total: number }>(
      `/api/v1/datasets/${encodeURIComponent(id)}/records?q=${encodeURIComponent(q)}&limit=${limit}`
    ),
  search: (q: string, province = 'all', type = 'all', limit = 12) =>
    getJson<{ query: string; datasets: DatasetItem[]; news: NewsItem[]; tabular_records: TabularRecord[] }>(
      `/api/v1/search?q=${encodeURIComponent(q)}&province=${encodeURIComponent(province)}&type=${encodeURIComponent(type)}&limit=${limit}`
    ),
  environment: (province = 'all', type = 'all', live = false) =>
    getJson<{ items: EnvReading[]; source: string; count: number }>(
      `/api/v1/environment?province=${encodeURIComponent(province)}&type=${encodeURIComponent(type)}&live=${live}`
    ),
  news: (province = 'all', q = '', limit = 20) =>
    getJson<{ items: NewsItem[]; count: number }>(
      `/api/v1/news?province=${encodeURIComponent(province)}&q=${encodeURIComponent(q)}&limit=${limit}`
    ),
  syncRuns: (province = 'all') =>
    getJson<{ items: SyncRunItem[] }>(`/api/v1/sync/runs?province=${encodeURIComponent(province)}&limit=15`),
  ask: (payload: { message: string; province?: string; history?: AiChatTurn[] }) =>
    postJson<AskAiResponse>('/api/v1/ask', payload),
};

export const CATEGORY_LABELS: Record<string, string> = {
  all: 'ทุกหมวดหมู่',
  agriculture: 'เกษตรและปศุสัตว์',
  environment: 'สิ่งแวดล้อมและพลังงาน',
  health: 'สาธารณสุข',
  demographics: 'ประชากรและปกครอง',
  tourism: 'ท่องเที่ยวและวัฒนธรรม',
  economy: 'เศรษฐกิจและการคลัง',
  education: 'การศึกษา',
  infrastructure: 'คมนาคมและโครงสร้างพื้นฐาน',
  law: 'กฎหมายและรัฐสภา',
  general: 'ทั่วไป',
};

export function formatThaiDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('th-TH', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Bangkok',
  });
}
