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
  latitude?: number | null;
  longitude?: number | null;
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
  match_sources?: string[];
}

export interface SearchMeta {
  engine: 'hybrid_rrf_pgvector' | 'hybrid_rrf_fallback' | 'default_list' | string;
  rrf_k: number;
  expanded_terms: string[];
  pgvector_hits: number;
  keyword_hits: number;
  synonym_hits: number;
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
  latitude?: number | null;
  longitude?: number | null;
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

export interface AiToolTraceItem {
  step: number;
  tool: string;
  args?: Record<string, unknown>;
  ok: boolean;
  summary: string;
}

export interface AskAiResponse {
  answer: string;
  province_used: string;
  province_label: string;
  intents: string[];
  mode: 'gemini_agent' | 'groq_agent' | 'gemini' | 'groq' | 'grounded_rag';
  citations: AiCitation[];
  tool_trace?: AiToolTraceItem[];
  follow_ups: string[];
  generated_at: string;
}

export interface AskStreamMeta {
  province_used: string;
  province_label: string;
  intents: string[];
  citations: AiCitation[];
  tool_trace?: AiToolTraceItem[];
  follow_ups: string[];
}

export interface EntitySearchItem {
  type: 'province' | 'agency' | 'contractor';
  id: string;
  name: string;
  tax_id?: string;
  province_slug?: string;
  subtitle: string;
  value_million_thb?: number | null;
  sources: string[];
}

export interface EntityProfileResponse {
  entity: {
    type: 'province' | 'agency' | 'contractor';
    name: string;
    normalized_name?: string;
    name_th?: string;
    name_en?: string;
    region?: string;
    district_count?: number;
    tax_id?: string | null;
    province_slug?: string | null;
    primary_province_th?: string | null;
    ministry?: string | null;
  };
  summary: Record<string, unknown>;
  sections: Record<string, unknown>;
  disclaimers: string[];
  dataset_ids: string[];
  generated_at: string;
}

export interface ObservabilityHealthResponse {
  overall_status: 'healthy' | 'degraded' | 'critical';
  failure_threshold: number;
  stale_hours_threshold: number;
  total_sources: number;
  healthy_count: number;
  skipped_count: number;
  pending_count: number;
  failing_count: number;
  stale_count: number;
  critical_alert_count: number;
  failing_sources: Array<{
    id: string;
    province_slug: string;
    name: string;
    agency: string;
    source_type: string;
    consecutive_failures: number;
    last_error: string | null;
    last_synced_at: string | null;
    severity: 'warning' | 'critical';
  }>;
  stale_sources: Array<{
    id: string;
    province_slug: string;
    name: string;
    last_synced_at: string | null;
    hours_since_sync: number;
  }>;
  consecutive_alerts: Array<{
    id: string;
    province_slug: string;
    name: string;
    consecutive_failures: number;
    last_error: string | null;
    severity: string;
  }>;
  evaluated_at: string;
}

export interface AdminSubmissionItem {
  id: number;
  user_id: string;
  province_slug: string;
  title: string;
  agency: string;
  url: string;
  source_type: string;
  notes: string;
  status: 'pending' | 'approved' | 'rejected' | string;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  review_notes?: string;
  created_at: string;
}

export interface AskStreamCallbacks {
  onStatus?: (status: { stage: string; province_used?: string; province_label?: string }) => void;
  onMeta?: (meta: AskStreamMeta) => void;
  onDelta?: (text: string) => void;
  onDone?: (result: AskAiResponse) => void;
  onError?: (message: string) => void;
}

export interface ProvinceEgpSummary {
  rank: number | null;
  projects: number | null;
  contracts: number;
  budget_mthb: number | null;
  contract_mthb: number;
  savings_pct: number | null;
  direct_contracts: number | null;
  direct_mthb: number | null;
  ebidding_contracts: number | null;
  ebidding_mthb: number | null;
  single_bidder_projects: number | null;
  gps_projects: number;
  completed_contracts: number | null;
  period: string;
}

export interface ProvinceTourismSummary {
  rank: number | null;
  visitors_2568: number | null;
  thai_2568: number | null;
  foreign_2568: number | null;
  revenue_2568_mthb: number;
  occupancy_2568_pct: number | null;
  visitors_2569_ytd: number | null;
  revenue_2569_ytd_mthb: number | null;
  yoy_9m_pct: number | null;
}

export interface ProvinceBudgetSummary {
  rank: number | null;
  budget_2570_mthb: number | null;
  budget_2569_mthb: number | null;
  items_2570: number | null;
  top_agencies: string;
}

export interface ProvinceTraffySummary {
  rank: number | null;
  total_reports: number | null;
  active_agencies: number | null;
  resolve_rate_pct: number | null;
  median_hours: number | null;
}

export interface ConstructionPin {
  id: string;
  province_slug: string;
  province_name: string;
  agency: string;
  title: string;
  contractor: string;
  method: string;
  value_thb: number | null;
  budget_thb: number | null;
  bidder_count: number | null;
  sign_date: string;
  single_bidder: boolean;
  lat: number;
  lon: number;
}

export interface EarthquakePin {
  id: string;
  magnitude: number | null;
  depth_km: number | null;
  level: string;
  origin: string;
  area: string;
  in_thailand: boolean;
  datetime_th: string;
  url: string;
  lat: number;
  lon: number;
}

export interface AnalyticsMapResponse {
  province: string;
  provinces_summary: Record<
    string,
    {
      egp: ProvinceEgpSummary | null;
      tourism: ProvinceTourismSummary | null;
      budget: ProvinceBudgetSummary | null;
      traffy: ProvinceTraffySummary | null;
    }
  >;
  construction_pins: ConstructionPin[];
  earthquake_pins: EarthquakePin[];
  totals: {
    egp_contract_mthb: number;
    egp_contracts: number;
    egp_gps_projects: number;
    tourism_rev_2568_mthb: number;
  };
}

export interface TourismSeriesPoint {
  period: string;
  level: string;
  visitors_total: number;
  visitors_thai: number;
  visitors_foreign: number;
  guests: number;
  revenue_total_mthb: number;
  revenue_thai_mthb: number;
  revenue_foreign_mthb: number;
  occupancy_pct: number;
  status: string;
}

export interface BudgetMinistryRow {
  rank: number | null;
  ministry: string;
  budget_2570_mthb: number;
  budget_2569_mthb: number;
  budget_2568_mthb: number;
  change_pct: number | null;
  share_pct: number;
  items_2570: number;
  agencies_count: number;
}

export interface AnalyticsChartsResponse {
  budget_ministries: BudgetMinistryRow[];
  tourism_province: {
    slug: string;
    name_th: string;
    annual: TourismSeriesPoint[];
    monthly: TourismSeriesPoint[];
  };
  tourism_top_provinces: Array<{
    rank: number | null;
    province_slug: string;
    province_name: string;
    region: string;
    visitors_2568: number;
    revenue_2568_mthb: number;
    occupancy_2568_pct: number;
    yoy_9m_pct: number | null;
  }>;
}

export interface CompareProvinceItem {
  slug: string;
  code: string;
  name_th: string;
  name_en: string;
  region: string;
  district_count: number;
  pm25: number | null;
  pm25_status: string | null;
  hotspots_24h: number;
  dam_avg_pct: number | null;
  dam_count: number;
  temp_c: number | null;
  egp: ProvinceEgpSummary | null;
  tourism: ProvinceTourismSummary | null;
  budget: ProvinceBudgetSummary | null;
  traffy: ProvinceTraffySummary | null;
  tourism_monthly: TourismSeriesPoint[];
}

export interface AnalyticsCompareResponse {
  provinces: CompareProvinceItem[];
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
  datasets: (params: {
    province?: string;
    q?: string;
    category?: string;
    format?: string;
    limit?: number;
    offset?: number;
    hybrid?: boolean;
  }) => {
    const sp = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v === undefined || v === '') return;
      if (k === 'hybrid') {
        if (v) sp.set('hybrid', 'true');
      } else if (k === 'province') {
        sp.set(k, String(v));
      } else if (v !== 'all') {
        sp.set(k, String(v));
      }
    });
    return getJson<{ items: DatasetItem[]; total: number; limit: number; offset: number; search_meta?: SearchMeta }>(
      `/api/v1/datasets?${sp}`
    );
  },
  datasetDetail: (id: string) =>
    getJson<{ dataset: DatasetItem; resources: DatasetResource[]; sample_records: TabularRecord[] }>(
      `/api/v1/datasets/${encodeURIComponent(id)}`
    ),
  datasetRecords: (id: string, q = '', limit = 50, offset = 0) =>
    getJson<{ items: TabularRecord[]; total: number; limit?: number; offset?: number }>(
      `/api/v1/datasets/${encodeURIComponent(id)}/records?q=${encodeURIComponent(q)}&limit=${limit}&offset=${offset}`
    ),
  search: (q: string, province = 'all', type = 'all', limit = 12) =>
    getJson<{ query: string; datasets: DatasetItem[]; news: NewsItem[]; tabular_records: TabularRecord[]; search_meta?: SearchMeta | null }>(
      `/api/v1/search?q=${encodeURIComponent(q)}&province=${encodeURIComponent(province)}&type=${encodeURIComponent(type)}&limit=${limit}`
    ),
  analyticsMap: (province = 'all') =>
    getJson<AnalyticsMapResponse>(`/api/v1/analytics/map?province=${encodeURIComponent(province)}`),
  analyticsCharts: (province = 'chiangmai') =>
    getJson<AnalyticsChartsResponse>(`/api/v1/analytics/charts?province=${encodeURIComponent(province)}`),
  analyticsCompare: (provinces: string[]) =>
    getJson<AnalyticsCompareResponse>(`/api/v1/analytics/compare?provinces=${encodeURIComponent(provinces.join(','))}`),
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
  askStream: async (
    payload: { message: string; province?: string; history?: AiChatTurn[] },
    callbacks: AskStreamCallbacks,
    signal?: AbortSignal
  ): Promise<void> => {
    const res = await fetch('/api/v1/ask/stream', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(payload),
      signal,
    });

    const contentType = res.headers.get('content-type') || '';
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      const msg = typeof errData?.error === 'string' ? errData.error : `HTTP ${res.status}`;
      throw new Error(msg);
    }

    // Graceful JSON fallback if proxy/server responds without SSE
    if (contentType.includes('application/json') || !res.body) {
      const data = (await res.json()) as AskAiResponse;
      callbacks.onMeta?.({
        province_used: data.province_used,
        province_label: data.province_label,
        intents: data.intents,
        citations: data.citations,
        follow_ups: data.follow_ups,
      });
      callbacks.onDelta?.(data.answer);
      callbacks.onDone?.(data);
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let currentEvent = 'message';
    let currentDataLines: string[] = [];

    const dispatch = () => {
      if (currentDataLines.length === 0) return;
      const raw = currentDataLines.join('\n');
      currentDataLines = [];
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return;
      }
      if (currentEvent === 'status') {
        callbacks.onStatus?.(parsed as { stage: string; province_used?: string; province_label?: string });
      } else if (currentEvent === 'meta') {
        callbacks.onMeta?.(parsed as AskStreamMeta);
      } else if (currentEvent === 'delta') {
        const text = (parsed as { text?: string })?.text;
        if (typeof text === 'string' && text) callbacks.onDelta?.(text);
      } else if (currentEvent === 'done') {
        callbacks.onDone?.(parsed as AskAiResponse);
      } else if (currentEvent === 'error') {
        const errMsg = (parsed as { error?: string })?.error || 'เกิดข้อผิดพลาดระหว่างสร้างคำตอบ';
        callbacks.onError?.(errMsg);
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (line === '') {
            dispatch();
            currentEvent = 'message';
          } else if (line.startsWith('event:')) {
            currentEvent = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            currentDataLines.push(line.slice(5).trimStart());
          }
        }
      }
      if (buffer.startsWith('data:')) {
        currentDataLines.push(buffer.slice(5).trimStart());
      }
      dispatch();
    } finally {
      try {
        await reader.cancel();
      } catch {
        /* ignore */
      }
    }
  },
  searchEntities: (q = '', type = 'all', province = 'all', limit = 20) => {
    const sp = new URLSearchParams({ q, type, province, limit: String(limit) });
    return getJson<{ count: number; items: EntitySearchItem[] }>(`/api/v1/entities/search?${sp}`);
  },
  entityProfile: (params: { type?: string; q: string; taxId?: string; province?: string }) => {
    const sp = new URLSearchParams({
      type: params.type || 'auto',
      q: params.q,
      province: params.province || 'all',
    });
    if (params.taxId) sp.set('tax_id', params.taxId);
    return getJson<EntityProfileResponse>(`/api/v1/entities/profile?${sp}`);
  },
  aggregateTabular: (payload: Record<string, unknown>) =>
    postJson<Record<string, unknown>>('/api/v1/analytics/aggregate', payload),
  compareProvincesPerCapita: (params: { provinces?: string[]; region?: string; sortBy?: string; limit?: number }) => {
    const sp = new URLSearchParams();
    if (params.provinces?.length) sp.set('provinces', params.provinces.join(','));
    if (params.region) sp.set('region', params.region);
    if (params.sortBy) sp.set('sort_by', params.sortBy);
    if (params.limit) sp.set('limit', String(params.limit));
    return getJson<Record<string, unknown>>(`/api/v1/analytics/compare-provinces?${sp}`);
  },
  observabilityHealth: (province = 'all') =>
    getJson<ObservabilityHealthResponse>(`/api/v1/observability/health?province=${encodeURIComponent(province)}`),
  adminMe: async (authHeaders: Record<string, string>) => {
    const res = await fetch('/api/v1/admin/me', { headers: authHeaders });
    if (!res.ok) return { is_admin: false };
    return res.json() as Promise<{ is_admin: boolean; by?: string; uid?: string | null; email?: string | null }>;
  },
  adminSubmissions: async (authHeaders: Record<string, string>, status = 'all') => {
    const res = await fetch(`/api/v1/admin/submissions?status=${encodeURIComponent(status)}`, { headers: authHeaders });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    return data as { status: string; count: number; items: AdminSubmissionItem[] };
  },
  adminReviewSubmission: async (
    authHeaders: Record<string, string>,
    id: number,
    payload: { status: 'pending' | 'approved' | 'rejected'; review_notes?: string; register_source?: boolean }
  ) => {
    const res = await fetch(`/api/v1/admin/submissions/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    return data as { ok: boolean; submission: AdminSubmissionItem; registered_source: unknown };
  },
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
