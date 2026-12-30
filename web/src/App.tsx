import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Database,
  Search,
  Plug,
  Activity,
  CloudRain,
  Wind,
  Waves,
  Thermometer,
  Newspaper,
  Bookmark,
  ExternalLink,
  Copy,
  Check,
  X,
  RefreshCw,
  LogIn,
  LogOut,
  FileSpreadsheet,
  MapPin,
  Send,
  Layers,
  Terminal,
  Menu,
  BookOpen,
  FileCode,
  FileText,
  Sun,
  Moon,
  Monitor,
  ChevronRight,
  Flame,
  Droplets,
  Bot,
} from 'lucide-react';
import {
  api,
  CATEGORY_LABELS,
  formatThaiDateTime,
  type HubStats,
  type DatasetItem,
  type DatasetResource,
  type TabularRecord,
  type EnvReading,
  type NewsItem,
  type DataSourceItem,
  type ProvinceItem,
  type SyncRunItem,
} from './api';
import {
  auth,
  signInWithGoogle,
  signOutUser,
  fetchUserBookmarks,
  addUserBookmark,
  removeUserBookmark,
  fetchUserSubmissions,
  createSourceSubmission,
  isEmbeddedPreview,
  getStandaloneLocalhostUrl,
  type SubmissionRow,
} from './firebase';
import { ProvincePicker } from './ProvincePicker';
import { AskAiPanel, type ChatMessage } from './AskAiPanel';

type TabKey = 'overview' | 'ask' | 'datasets' | 'connect' | 'playground' | 'sources';

function statusBadgeClass(label: string): string {
  if (/ดีมาก|ดี$|ปกติ|ไม่มีฝน|เบามาก|เบา$|ok|completed/.test(label)) return 'badge badge-ok';
  if (/ปานกลาง|เล็กน้อย|น้ำน้อย|อากาศเย็น|น้ำปานกลาง|skipped/.test(label)) return 'badge badge-warn';
  if (/กระทบ|หนัก|ล้นตลิ่ง|วิกฤติ|หนาแน่นสูง|น้ำมาก|รุนแรง|error|failed/.test(label)) return 'badge badge-alert';
  return 'badge badge-neutral';
}

function parseInitialRoute(): {
  tab: TabKey;
  province: string | null;
  datasetId: string | null;
  query: string;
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
    const section = pathname.slice(1) as TabKey;
    if (['ask', 'datasets', 'connect', 'playground', 'sources'].includes(section)) {
      return { tab: section, province: qProv, datasetId: null, query: qSearch };
    }
    return { tab: 'overview', province: qProv, datasetId: null, query: qSearch };
  } catch {
    return { tab: 'overview', province: null, datasetId: null, query: '' };
  }
}

function encodeDatasetPath(id: string): string {
  return encodeURIComponent(id).replace(/%3A/gi, ':');
}

export default function App() {
  const initialRoute = useMemo(() => parseInitialRoute(), []);
  const [tab, setTab] = useState<TabKey>(initialRoute.tab);
  const [user, setUser] = useState<User | null>(null);
  const [authNotice, setAuthNotice] = useState<string>('');
  const [showOpenBrowserLink, setShowOpenBrowserLink] = useState(false);

  const [selectedProvince, setSelectedProvince] = useState<string>(() => {
    try {
      if (initialRoute.province) return initialRoute.province;
      if (initialRoute.datasetId) return 'all';
      return localStorage.getItem('govdata-province') || 'all';
    } catch {
      return 'all';
    }
  });

  // Public data state
  const [stats, setStats] = useState<HubStats | null>(null);
  const [provinces, setProvinces] = useState<ProvinceItem[]>([]);
  const [sources, setSources] = useState<DataSourceItem[]>([]);
  const [envReadings, setEnvReadings] = useState<EnvReading[]>([]);
  const [news, setNews] = useState<NewsItem[]>([]);
  const [syncRuns, setSyncRuns] = useState<SyncRunItem[]>([]);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [refreshingEnv, setRefreshingEnv] = useState(false);

  // Datasets tab state
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [datasetTotal, setDatasetTotal] = useState(0);
  const [dsQuery, setDsQuery] = useState(initialRoute.query);
  const [dsCategory, setDsCategory] = useState('all');
  const [dsFormat, setDsFormat] = useState('all');
  const [loadingDatasets, setLoadingDatasets] = useState(false);
  const [loadingMoreDatasets, setLoadingMoreDatasets] = useState(false);
  const [heroSearch, setHeroSearch] = useState(initialRoute.query);

  // Detail drawer state
  const [selectedDataset, setSelectedDataset] = useState<DatasetItem | null>(null);
  const [detailResources, setDetailResources] = useState<DatasetResource[]>([]);
  const [detailRecords, setDetailRecords] = useState<TabularRecord[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Bookmarks & submissions (authenticated)
  const [bookmarkIds, setBookmarkIds] = useState<Set<string>>(new Set());
  const [submissions, setSubmissions] = useState<SubmissionRow[]>([]);
  const [subForm, setSubForm] = useState({
    province_slug: 'nan',
    title: '',
    agency: '',
    url: '',
    source_type: 'web_portal',
    notes: '',
  });
  const [subMessage, setSubMessage] = useState('');

  // Connect hub copy state
  const [copiedKey, setCopiedKey] = useState<string>('');

  // Playground state
  const [pgQuery, setPgQuery] = useState('PM2.5');
  const [pgType, setPgType] = useState('all');
  const [pgResult, setPgResult] = useState<unknown>(null);
  const [pgLoading, setPgLoading] = useState(false);

  // Ask AI state (persisted across tab switches)
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [pendingAiPrompt, setPendingAiPrompt] = useState<string | null>(null);

  const origin = useMemo(() => window.location.origin, []);
  const activeProvinces = useMemo(() => provinces.filter((p) => p.is_active), [provinces]);
  const activeProvincesByRegion = useMemo(() => {
    const groups = new Map<string, ProvinceItem[]>();
    for (const p of activeProvinces) {
      const key = p.region || 'อื่นๆ';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(p);
    }
    return Array.from(groups.entries());
  }, [activeProvinces]);
  const provinceNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of provinces) map[p.slug] = p.name_th;
    return map;
  }, [provinces]);
  const formatProvShort = useCallback(
    (slug: string) => {
      if (slug === 'bangkok') return 'กทม.';
      return `จ.${provinceNameMap[slug] || slug}`;
    },
    [provinceNameMap]
  );
  const currentProvinceObj = useMemo(
    () => (selectedProvince === 'all' ? null : provinces.find((p) => p.slug === selectedProvince) || null),
    [provinces, selectedProvince]
  );
  const activeCount = stats?.provinces_active ?? (activeProvinces.length || 77);
  const provinceDisplayName = currentProvinceObj
    ? currentProvinceObj.slug === 'bangkok'
      ? currentProvinceObj.name_th
      : `จังหวัด${currentProvinceObj.name_th}`
    : `ไทย (${activeCount} จังหวัด)`;

  useEffect(() => {
    try {
      localStorage.setItem('govdata-province', selectedProvince);
    } catch {
      /* ignore */
    }
    if (selectedProvince !== 'all') {
      setSubForm((s) => ({ ...s, province_slug: selectedProvince }));
    }
  }, [selectedProvince]);

  const initialDatasetBootRef = useRef(Boolean(initialRoute.datasetId));

  // Keep clean SEO URL, document.title, description, and canonical tag synchronized with app view
  useEffect(() => {
    if (initialDatasetBootRef.current && !selectedDataset && tab === 'datasets') {
      return;
    }
    if (selectedDataset) {
      initialDatasetBootRef.current = false;
    }
    try {
      let nextPath = '/';
      let nextTitle =
        'ศูนย์ข้อมูลเปิดภาครัฐไทย (77 จังหวัด) · e-GP งบประมาณ 2570 กฎหมาย ฝุ่น PM2.5 | Thai Open Gov Data Hub';
      let nextDesc =
        'ศูนย์รวมข้อมูลเปิดภาครัฐไทยครบ 77 จังหวัด รวมจัดซื้อจัดจ้าง e-GP กรมบัญชีกลาง งบประมาณแผ่นดิน 2570 ราชกิจจานุเบกษา รัฐสภา ท่องเที่ยว ฝุ่น PM2.5 เขื่อน แผ่นดินไหว พร้อม Ask AI และ MCP';

      if (selectedDataset) {
        nextPath = `/dataset/${encodeDatasetPath(selectedDataset.id)}`;
        nextTitle = `${selectedDataset.title} · ศูนย์ข้อมูลเปิดภาครัฐไทย`;
        if (selectedDataset.description) {
          nextDesc = selectedDataset.description.replace(/\s+/g, ' ').trim().slice(0, 165);
        }
      } else if (tab === 'overview') {
        if (selectedProvince !== 'all') {
          nextPath = `/province/${encodeURIComponent(selectedProvince)}`;
          nextTitle = `ข้อมูลเปิดภาครัฐ${provinceDisplayName} · e-GP งบประมาณ PM2.5 น้ำ เขื่อน | ศูนย์ข้อมูลเปิดภาครัฐไทย`;
          nextDesc = `รวมข้อมูลเปิดภาครัฐ${provinceDisplayName} จัดซื้อจัดจ้าง e-GP กรมบัญชีกลาง งบประมาณ ท่องเที่ยว MOTS สตง./ป.ป.ช. ฝุ่น PM2.5 ระดับน้ำ และข่าวราชการ`;
        }
      } else {
        const params = new URLSearchParams();
        if (selectedProvince !== 'all') params.set('province', selectedProvince);
        if (tab === 'datasets' && dsQuery.trim()) params.set('q', dsQuery.trim());
        const qs = params.toString();
        nextPath = qs ? `/${tab}?${qs}` : `/${tab}`;
        const tabTitles: Record<Exclude<TabKey, 'overview'>, string> = {
          ask: `ถาม AI ข้อมูลเปิดภาครัฐ${provinceDisplayName} · ศูนย์ข้อมูลเปิดภาครัฐไทย`,
          datasets: `คลังชุดข้อมูลเปิดภาครัฐ${provinceDisplayName} · ศูนย์ข้อมูลเปิดภาครัฐไทย`,
          connect: 'เชื่อมต่อข้อมูลเปิดภาครัฐไทยกับ AI (MCP / REST API / Python SDK)',
          playground: 'ทดลองเรียกค้น API ข้อมูลเปิดภาครัฐไทยแบบสด',
          sources: `สถานะแหล่งข้อมูลเปิดภาครัฐ${provinceDisplayName} · ศูนย์ข้อมูลเปิดภาครัฐไทย`,
        };
        nextTitle = tabTitles[tab];
      }

      const targetUrl = `${origin}${nextPath}`;
      if (window.location.href !== targetUrl) {
        window.history.replaceState({}, '', nextPath);
      }
      document.title = nextTitle;
      const descEl = document.querySelector('meta[name="description"]');
      if (descEl) descEl.setAttribute('content', nextDesc);
      const canonicalHref = selectedDataset
        ? `${origin}/dataset/${encodeDatasetPath(selectedDataset.id)}`
        : tab === 'overview' && selectedProvince !== 'all'
          ? `${origin}/province/${encodeURIComponent(selectedProvince)}`
          : tab === 'overview'
            ? `${origin}/`
            : `${origin}/${tab}`;
      const canonEl = document.querySelector('link[rel="canonical"]');
      if (canonEl) canonEl.setAttribute('href', canonicalHref);
    } catch {
      /* ignore */
    }
  }, [tab, selectedProvince, selectedDataset, dsQuery, provinceDisplayName, origin]);

  // Auth listener (attach private DB queries strictly inside onAuthStateChanged)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      if (u) {
        const [bms, subs] = await Promise.all([
          fetchUserBookmarks(u.uid),
          fetchUserSubmissions(u.uid),
        ]);
        setBookmarkIds(new Set(bms.map((b) => b.dataset_id)));
        setSubmissions(subs);
      } else {
        setBookmarkIds(new Set());
        setSubmissions([]);
      }
    });
    return () => unsub();
  }, []);

  const overviewReqIdRef = useRef(0);
  const datasetsReqIdRef = useRef(0);

  const loadOverview = useCallback(async (prov = selectedProvince) => {
    const reqId = ++overviewReqIdRef.current;
    setLoadingOverview(true);
    try {
      const [stRes, provinceRes, srcRes, envRes, nwRes, srRes] = await Promise.allSettled([
        api.stats(prov),
        api.provinces(),
        api.sources(prov),
        api.environment(prov, 'all', false),
        api.news(prov, '', 14),
        api.syncRuns(prov),
      ]);
      if (reqId !== overviewReqIdRef.current) return;
      if (stRes.status === 'fulfilled') setStats(stRes.value);
      else console.error('Stats load error:', stRes.reason);
      if (provinceRes.status === 'fulfilled') setProvinces(provinceRes.value.items);
      else console.error('Provinces load error:', provinceRes.reason);
      if (srcRes.status === 'fulfilled') setSources(srcRes.value.items);
      else console.error('Sources load error:', srcRes.reason);
      if (envRes.status === 'fulfilled') setEnvReadings(envRes.value.items);
      else console.error('Environment load error:', envRes.reason);
      if (nwRes.status === 'fulfilled') setNews(nwRes.value.items);
      else console.error('News load error:', nwRes.reason);
      if (srRes.status === 'fulfilled') setSyncRuns(srRes.value.items);
      else console.error('Sync runs load error:', srRes.reason);
    } catch (err) {
      if (reqId !== overviewReqIdRef.current) return;
      console.error('Overview load error:', err);
    } finally {
      if (reqId === overviewReqIdRef.current) setLoadingOverview(false);
    }
  }, [selectedProvince]);

  const loadDatasets = useCallback(
    async (q = dsQuery, cat = dsCategory, fmt = dsFormat, prov = selectedProvince, appendOffset = 0) => {
      const reqId = ++datasetsReqIdRef.current;
      if (appendOffset > 0) setLoadingMoreDatasets(true);
      else setLoadingDatasets(true);
      try {
        const res = await api.datasets({
          province: prov,
          q,
          category: cat,
          format: fmt,
          limit: 40,
          offset: appendOffset,
        });
        if (reqId !== datasetsReqIdRef.current) return;
        setDatasets((prev) => (appendOffset > 0 ? [...prev, ...res.items] : res.items));
        setDatasetTotal(res.total);
      } catch (err) {
        if (reqId !== datasetsReqIdRef.current) return;
        console.error('Datasets load error:', err);
      } finally {
        if (reqId === datasetsReqIdRef.current) {
          if (appendOffset > 0) setLoadingMoreDatasets(false);
          else setLoadingDatasets(false);
        }
      }
    },
    [dsQuery, dsCategory, dsFormat, selectedProvince]
  );

  useEffect(() => {
    loadOverview(selectedProvince);
    loadDatasets(dsQuery, dsCategory, dsFormat, selectedProvince, 0);
  }, [selectedProvince]);

  useEffect(() => {
    if (!selectedDataset) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [selectedDataset]);

  const handleSignIn = async () => {
    setAuthNotice('');
    setShowOpenBrowserLink(false);
    if (isEmbeddedPreview()) {
      setAuthNotice('กำลังเปิดในกรอบตัวอย่าง หากเข้าสู่ระบบไม่สำเร็จ ให้กดเปิดในแท็บเบราว์เซอร์ใหม่');
      setShowOpenBrowserLink(true);
    }
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.includes('popup-blocked') ||
        msg.includes('popup-closed-by-user') ||
        msg.includes('cancelled-popup-request') ||
        msg.includes('unauthorized-domain')
      ) {
        setAuthNotice('ไม่สามารถเปิดหน้าต่างเข้าสู่ระบบในหน้าต่างนี้ได้ กรุณาเปิดลิงก์ในเบราว์เซอร์โดยตรง');
        setShowOpenBrowserLink(true);
      } else {
        setAuthNotice(`เข้าสู่ระบบไม่สำเร็จ: ${msg}`);
      }
    }
  };

  const handleToggleBookmark = async (datasetId: string) => {
    let activeUser = auth.currentUser;
    if (!activeUser) {
      try {
        activeUser = await signInWithGoogle();
      } catch {
        setAuthNotice('กรุณาเข้าสู่ระบบด้วย Google เพื่อบันทึกชุดข้อมูลโปรด');
        setShowOpenBrowserLink(true);
        return;
      }
    }
    if (!activeUser) return;
    try {
      if (bookmarkIds.has(datasetId)) {
        await removeUserBookmark(datasetId);
        setBookmarkIds((prev) => {
          const next = new Set(prev);
          next.delete(datasetId);
          return next;
        });
      } else {
        await addUserBookmark(datasetId, '');
        setBookmarkIds((prev) => new Set(prev).add(datasetId));
      }
    } catch (err) {
      setAuthNotice(err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ');
    }
  };

  const handleSubmitSource = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubMessage('');
    let activeUser = auth.currentUser;
    if (!activeUser) {
      try {
        activeUser = await signInWithGoogle();
      } catch {
        setAuthNotice('กรุณาเข้าสู่ระบบด้วย Google ก่อนส่งข้อเสนอแหล่งข้อมูล');
        setShowOpenBrowserLink(true);
        return;
      }
    }
    if (!activeUser) return;
    try {
      await createSourceSubmission(subForm);
      setSubMessage('ส่งข้อเสนอแหล่งข้อมูลเรียบร้อยแล้ว');
      setSubForm({ province_slug: 'nan', title: '', agency: '', url: '', source_type: 'web_portal', notes: '' });
      setSubmissions(await fetchUserSubmissions(activeUser.uid));
    } catch (err) {
      setSubMessage(err instanceof Error ? err.message : 'ไม่สามารถส่งข้อเสนอได้');
    }
  };

  const [pressedCardId, setPressedCardId] = useState<string | null>(null);
  const [cardRipple, setCardRipple] = useState<{ id: string; x: number; y: number; key: number } | null>(null);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const tapOpenTimerRef = useRef<number | null>(null);
  const tapClearTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (tapOpenTimerRef.current) window.clearTimeout(tapOpenTimerRef.current);
      if (tapClearTimerRef.current) window.clearTimeout(tapClearTimerRef.current);
    };
  }, []);

  const openDetail = async (ds: DatasetItem) => {
    setSelectedDataset(ds);
    setLoadingDetail(true);
    setDetailResources([]);
    setDetailRecords([]);
    try {
      const detail = await api.datasetDetail(ds.id);
      setDetailResources(detail.resources);
      setDetailRecords(detail.sample_records);
    } catch (err) {
      console.error('Detail error:', err);
    } finally {
      setLoadingDetail(false);
    }
  };

  const openDetailById = async (datasetId: string, fallbackTitle?: string) => {
    const existing = datasets.find((d) => d.id === datasetId);
    if (existing) {
      await openDetail(existing);
      return;
    }
    const nowIso = new Date().toISOString();
    setSelectedDataset({
      id: datasetId,
      external_id: datasetId,
      province_slug: selectedProvince === 'all' ? datasetId.split(':')[0] || 'all' : selectedProvince,
      source_id: '',
      title: fallbackTitle || datasetId,
      description: '',
      organization: 'กำลังโหลดข้อมูล...',
      category: 'general',
      tags: [],
      formats: [],
      license: '',
      update_frequency: '',
      source_url: '',
      source_modified_at: null,
      fetched_at: nowIso,
      updated_at: nowIso,
    });
    setLoadingDetail(true);
    setDetailResources([]);
    setDetailRecords([]);
    try {
      const detail = await api.datasetDetail(datasetId);
      setSelectedDataset(detail.dataset);
      setDetailResources(detail.resources);
      setDetailRecords(detail.sample_records);
    } catch (err) {
      console.error('Detail by ID error:', err);
    } finally {
      setLoadingDetail(false);
    }
  };

  useEffect(() => {
    if (initialRoute.datasetId) {
      openDetailById(initialRoute.datasetId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const triggerCardTap = (ds: DatasetItem, el: HTMLElement, clientX?: number, clientY?: number) => {
    const rect = el.getBoundingClientRect();
    const hasCoords = typeof clientX === 'number' && typeof clientY === 'number' && (clientX !== 0 || clientY !== 0);
    const x = hasCoords ? clientX - rect.left : rect.width / 2;
    const y = hasCoords ? clientY - rect.top : rect.height / 2;
    const key = Date.now();
    setPressedCardId(ds.id);
    setCardRipple({ id: ds.id, x, y, key });

    if (tapOpenTimerRef.current) window.clearTimeout(tapOpenTimerRef.current);
    if (tapClearTimerRef.current) window.clearTimeout(tapClearTimerRef.current);

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      setPressedCardId(null);
      setCardRipple(null);
      openDetail(ds);
      return;
    }

    tapOpenTimerRef.current = window.setTimeout(() => {
      setPressedCardId((prev) => (prev === ds.id ? null : prev));
      openDetail(ds);
    }, 110);

    tapClearTimerRef.current = window.setTimeout(() => {
      setCardRipple((prev) => (prev?.key === key ? null : prev));
    }, 480);
  };

  const refreshLiveEnv = async () => {
    const reqId = overviewReqIdRef.current;
    setRefreshingEnv(true);
    try {
      const res = await api.environment(selectedProvince, 'all', true);
      if (reqId === overviewReqIdRef.current && res.items.length > 0) {
        setEnvReadings(res.items);
      }
    } finally {
      setRefreshingEnv(false);
    }
  };

  const runPlayground = async () => {
    setPgLoading(true);
    try {
      if (pgType === 'environment') {
        setPgResult(await api.environment(selectedProvince, 'all', false));
      } else if (pgType === 'earthquake') {
        setPgResult(await api.environment(selectedProvince, 'earthquake', false));
      } else if (pgType === 'earthquake_table') {
        setPgResult(await api.datasetRecords('bangkok:tmd:earthquakes_latest', pgQuery, 30));
      } else if (pgType === 'hotspot') {
        setPgResult(await api.environment(selectedProvince, 'hotspot', false));
      } else if (pgType === 'dam_storage') {
        setPgResult(await api.environment(selectedProvince, 'dam_storage', false));
      } else if (pgType === 'traffy') {
        setPgResult(await api.datasetRecords('bangkok:traffy:live_reports', pgQuery, 20));
      } else if (pgType === 'traffy_stats_77') {
        setPgResult(await api.datasetRecords('bangkok:traffy:national_province_stats', pgQuery, 30));
      } else if (pgType === 'traffy_phuket') {
        setPgResult(await api.datasetRecords('phuket:traffy:live_reports', pgQuery, 20));
      } else if (pgType === 'traffy_songkhla') {
        setPgResult(await api.datasetRecords('songkhla:traffy:live_reports', pgQuery, 20));
      } else if (pgType === 'bkk_districts') {
        setPgResult(await api.datasetRecords('bangkok:ref:dopa_districts_50', pgQuery, 50));
      } else if (pgType === 'districts') {
        const dsId =
          selectedProvince === 'bangkok'
            ? 'bangkok:ref:dopa_districts_50'
            : currentProvinceObj
              ? `${currentProvinceObj.slug}:ref:dopa_districts_${currentProvinceObj.code}`
              : 'nan:ref:dopa_districts_55';
        setPgResult(await api.datasetRecords(dsId, pgQuery, 60));
      } else {
        setPgResult(await api.search(pgQuery, selectedProvince, pgType === 'all' ? 'all' : pgType, 10));
      }
    } catch (err) {
      setPgResult({ error: err instanceof Error ? err.message : 'Query failed' });
    } finally {
      setPgLoading(false);
    }
  };

  const handleCopy = (key: string, text: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 1800);
  };

  const [menuOpen, setMenuOpen] = useState(false);
  const [provMenuOpen, setProvMenuOpen] = useState(false);
  const [themeMode, setThemeMode] = useState<'system' | 'light' | 'dark'>(() => {
    try {
      const v = localStorage.getItem('nan-theme');
      return v === 'light' || v === 'dark' ? v : 'system';
    } catch {
      return 'system';
    }
  });
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = themeMode === 'dark' || (themeMode === 'system' && mq.matches);
      document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
      document
        .querySelector('meta[name=theme-color]')
        ?.setAttribute('content', dark ? '#0f1714' : '#14533c');
    };
    apply();
    try {
      localStorage.setItem('nan-theme', themeMode);
    } catch {
      /* ignore */
    }
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [themeMode]);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [topHidden, setTopHidden] = useState(false);
  useEffect(() => {
    let lastY = window.scrollY;
    let acc = 0;
    const onScroll = () => {
      const y = window.scrollY;
      const dy = y - lastY;
      lastY = y;
      if (y < 80) {
        acc = 0;
        setTopHidden(false);
        return;
      }
      // สะสมระยะเลื่อนทิศเดียวกันก่อนสลับ เพื่อไม่ให้กระพริบ
      acc = Math.sign(dy) === Math.sign(acc) ? acc + dy : dy;
      if (acc > 40) setTopHidden(true);
      else if (acc < -20) setTopHidden(false);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const switchTab = (next: TabKey) => {
    setTab(next);
    setMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Group environmental cards for clean overview highlights
  const hotspotStations = useMemo(
    () =>
      envReadings
        .filter((r) => r.metric_type === 'hotspot')
        .sort((a, b) => (b.primary_value ?? 0) - (a.primary_value ?? 0)),
    [envReadings]
  );
  const totalHotspots = useMemo(
    () => hotspotStations.reduce((sum, r) => sum + (r.primary_value ?? 0), 0),
    [hotspotStations]
  );
  const damStations = useMemo(
    () =>
      envReadings
        .filter((r) => r.metric_type === 'dam_storage')
        .sort((a, b) => (b.primary_value ?? 0) - (a.primary_value ?? 0)),
    [envReadings]
  );
  const damHighlights = useMemo(() => {
    if (selectedProvince !== 'all') return damStations;
    const seen = new Set<string>();
    const out: EnvReading[] = [];
    for (const r of damStations) {
      if (!seen.has(r.province_slug)) {
        seen.add(r.province_slug);
        out.push(r);
      }
    }
    return out.length > 0 ? out : damStations;
  }, [damStations, selectedProvince]);
  const airStations = useMemo(
    () =>
      envReadings
        .filter((r) => r.metric_type === 'air_quality' || r.metric_type === 'air_quality_model')
        .sort((a, b) => (b.primary_value ?? 0) - (a.primary_value ?? 0)),
    [envReadings]
  );
  const airHighlights = useMemo(() => {
    if (selectedProvince !== 'all') return airStations;
    const seen = new Set<string>();
    const out: EnvReading[] = [];
    for (const r of airStations) {
      if (!seen.has(r.province_slug)) {
        seen.add(r.province_slug);
        out.push(r);
      }
    }
    return out.length > 0 ? out : airStations;
  }, [airStations, selectedProvince]);
  const weatherStations = useMemo(
    () => envReadings.filter((r) => r.metric_type === 'weather'),
    [envReadings]
  );
  const waterStations = useMemo(
    () => envReadings.filter((r) => r.metric_type === 'water_level').slice(0, 6),
    [envReadings]
  );
  const rainStations = useMemo(
    () =>
      envReadings
        .filter((r) => r.metric_type === 'rainfall')
        .sort((a, b) => (b.primary_value ?? 0) - (a.primary_value ?? 0))
        .slice(0, 4),
    [envReadings]
  );
  const earthquakeReadings = useMemo(
    () =>
      envReadings
        .filter((r) => r.metric_type === 'earthquake')
        .filter((r) => (selectedProvince === 'all' ? true : r.metrics?.in_thailand === true))
        .sort((a, b) => (new Date(b.observed_at || 0).getTime() || 0) - (new Date(a.observed_at || 0).getTime() || 0)),
    [envReadings, selectedProvince]
  );

  const npxMcpConfigJson = JSON.stringify(
    {
      mcpServers: {
        'thai-gov-data': {
          command: 'npx',
          args: ['-y', 'thai-gov-mcp'],
        },
      },
    },
    null,
    2
  );

  const mcpConfigJson = JSON.stringify(
    {
      mcpServers: {
        'thai-gov-data': {
          url: `${origin}/mcp`,
        },
      },
    },
    null,
    2
  );

  const curlExample = `curl "${origin}/api/v1/search?q=${encodeURIComponent('PM2.5')}&province=${encodeURIComponent(selectedProvince)}&limit=5"`;

  const pythonExample = `from thai_gov_data import GovDataClient, as_openai_tools

client = GovDataClient("${origin}")
print(client.search("ขยะ", province="${selectedProvince}"))
print(client.environment("${selectedProvince}", metric_type="hotspot"))

# ใช้ Tool Definitions กับ OpenAI / Gemini / Agent ได้ทันที
tools = as_openai_tools()`;

  return (
    <div className="app-shell">
      <header className={`topbar ${topHidden && !menuOpen && !provMenuOpen ? 'topbar-hidden' : ''}`}>
        <div className="topbar-inner">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              <Database size={19} />
            </div>
            <div className="brand-text">
              <div className="brand-title">
                <span className="brand-title-full">ศูนย์ข้อมูลเปิดภาครัฐไทย</span>
                <span className="brand-title-short">ข้อมูลรัฐไทย</span>
              </div>
              <p className="brand-subtitle">
                Thai Open Gov Data Hub · ครบทั้ง {activeCount} จังหวัดทั่วประเทศไทย
              </p>
            </div>
          </div>

          <div className="topbar-actions">
            <ProvincePicker
              variant="desktop"
              selectedProvince={selectedProvince}
              activeCount={activeCount}
              groups={activeProvincesByRegion}
              onSelect={setSelectedProvince}
              formatShort={formatProvShort}
              onOpenChange={setProvMenuOpen}
            />

            {user ? (
              <button className="btn btn-sm" onClick={signOutUser} title={user.email || ''}>
                <LogOut size={14} />
                <span className="auth-btn-name">{user.displayName?.split(' ')[0] || 'ออก'}</span>
              </button>
            ) : (
              <button className="btn btn-primary btn-sm" onClick={handleSignIn}>
                <LogIn size={14} />
                <span className="auth-btn-full">Sign in with Google</span>
                <span className="auth-btn-short">เข้าสู่ระบบ</span>
              </button>
            )}

            <div className="menu-wrap" ref={menuRef}>
              <button
                type="button"
                className={`btn btn-icon menu-trigger ${menuOpen ? 'active' : ''}`}
                onClick={() => setMenuOpen((o) => !o)}
                aria-label="เมนูเครื่องมือ AI และ API"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                title="คู่มือ API / MCP / llms.txt"
              >
                {menuOpen ? <X size={18} /> : <Menu size={18} />}
              </button>

              {menuOpen && (
                <div className="menu-popover" role="menu">
                  <div className="menu-section-label">เชื่อมต่อ AI และนักพัฒนา</div>
                  <button
                    type="button"
                    className="menu-item"
                    role="menuitem"
                    onClick={() => switchTab('connect')}
                  >
                    <Plug size={16} className="menu-item-icon" />
                    <span className="menu-item-body">
                      <span className="menu-item-title">เชื่อมต่อ MCP</span>
                      <span className="menu-item-sub">/mcp · Claude, Cursor, Agent</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="menu-item"
                    role="menuitem"
                    onClick={() => switchTab('playground')}
                  >
                    <Terminal size={16} className="menu-item-icon" />
                    <span className="menu-item-body">
                      <span className="menu-item-title">ทดลองค้นหา JSON</span>
                      <span className="menu-item-sub">ทดสอบผลลัพธ์ API จริงสำหรับนักพัฒนา</span>
                    </span>
                  </button>
                  <a
                    className="menu-item"
                    role="menuitem"
                    href="/docs"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setMenuOpen(false)}
                  >
                    <BookOpen size={16} className="menu-item-icon" />
                    <span className="menu-item-body">
                      <span className="menu-item-title">คู่มือ API (Swagger)</span>
                      <span className="menu-item-sub">/docs · ทดลองเรียกทุก Endpoint</span>
                    </span>
                    <ExternalLink size={13} className="menu-item-ext" />
                  </a>
                  <a
                    className="menu-item"
                    role="menuitem"
                    href="/openapi.json"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setMenuOpen(false)}
                  >
                    <FileCode size={16} className="menu-item-icon" />
                    <span className="menu-item-body">
                      <span className="menu-item-title">OpenAPI 3.1 Schema</span>
                      <span className="menu-item-sub">/openapi.json · ChatGPT / n8n</span>
                    </span>
                    <ExternalLink size={13} className="menu-item-ext" />
                  </a>
                  <a
                    className="menu-item"
                    role="menuitem"
                    href="/llms.txt"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setMenuOpen(false)}
                  >
                    <FileText size={16} className="menu-item-icon" />
                    <span className="menu-item-body">
                      <span className="menu-item-title">ไฟล์แนะนำ AI (llms.txt)</span>
                      <span className="menu-item-sub">/llms.txt · สรุปคำสั่งให้โมเดล</span>
                    </span>
                    <ExternalLink size={13} className="menu-item-ext" />
                  </a>
                  <div className="theme-section">
                    <span className="theme-label">ธีม</span>
                    <div className="theme-seg" role="radiogroup" aria-label="ธีม">
                      {([
                        ['system', 'ระบบ', Monitor],
                        ['light', 'สว่าง', Sun],
                        ['dark', 'มืด', Moon],
                      ] as const).map(([val, label, Icon]) => (
                        <button
                          key={val}
                          type="button"
                          role="radio"
                          aria-checked={themeMode === val}
                          className={`theme-opt ${themeMode === val ? 'active' : ''}`}
                          onClick={() => setThemeMode(val)}
                        >
                          <Icon size={14} />
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        <nav className="nav-tabs" aria-label="เมนูหลัก">
          <button className={`nav-tab ${tab === 'overview' ? 'active' : ''}`} onClick={() => switchTab('overview')}>
            <Activity size={15} /> ภาพรวม{selectedProvince === 'all' ? 'ทั้งหมด' : currentProvinceObj?.slug === 'bangkok' ? ' กทม.' : currentProvinceObj?.name_th || ''}
          </button>
          <button className={`nav-tab ${tab === 'ask' ? 'active' : ''}`} onClick={() => switchTab('ask')}>
            <Bot size={15} /> ถาม AI
          </button>
          <button className={`nav-tab ${tab === 'datasets' ? 'active' : ''}`} onClick={() => switchTab('datasets')}>
            <Layers size={15} /> คลังชุดข้อมูลเปิด
          </button>
          <button className={`nav-tab ${tab === 'connect' ? 'active' : ''}`} onClick={() => switchTab('connect')}>
            <Plug size={15} /> เชื่อมต่อ AI
          </button>
          <button className={`nav-tab ${tab === 'playground' ? 'active' : ''}`} onClick={() => switchTab('playground')}>
            <Terminal size={15} /> ทดลองค้นหา
          </button>
          <button className={`nav-tab ${tab === 'sources' ? 'active' : ''}`} onClick={() => switchTab('sources')}>
            <RefreshCw size={15} /> แหล่งข้อมูลและอัปเดต
          </button>
        </nav>
      </header>

      <main className="main-content">
        <ProvincePicker
          variant="mobile"
          selectedProvince={selectedProvince}
          activeCount={activeCount}
          groups={activeProvincesByRegion}
          onSelect={setSelectedProvince}
          formatShort={formatProvShort}
        />

        {authNotice && (
          <div className="alert-banner" role="alert" style={{ marginBottom: 16 }}>
            <span>{authNotice}</span>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              {showOpenBrowserLink && (
                <a className="btn btn-sm" href={getStandaloneLocalhostUrl()} target="_blank" rel="noopener noreferrer">
                  Open in Browser to Sign In
                </a>
              )}
              <button className="btn btn-sm btn-icon" onClick={() => setAuthNotice('')} aria-label="ปิดการแจ้งเตือน">
                <X size={14} />
              </button>
            </div>
          </div>
        )}

        {/* ==================== TAB: OVERVIEW ==================== */}
        {tab === 'overview' && (
          <>
            <section className="hero">
              <div>
                <span className="province-chip hero-province-mobile">
                  <MapPin size={12} />
                  {selectedProvince === 'all'
                    ? `ครบทั้ง ${activeCount}/77 จังหวัดทั่วไทย · เหนือ 17 · กลาง 19 · อีสาน 20 · ตะวันออก 7 · ใต้ 14`
                    : `${provinceDisplayName} (${activeCount}/77 จังหวัด)`}
                </span>
                <h1>ข้อมูลรัฐ{provinceDisplayName} รวมไว้ที่เดียว พร้อมให้ AI เรียกใช้ได้ทันที</h1>
                <p>
                  รวบรวมบัญชีข้อมูลเปิดภาครัฐ ตาราง CSV/XLSX/JSON 928 อำเภอทั่วไทย (DOPA) แผ่นดินไหว TMD แบบเรียลไทม์
                  Traffy Fondue 77 จังหวัดและหัวเมืองหลัก (กทม./ภูเก็ต/หาดใหญ่–สงขลา) ค่าฝุ่น PM2.5 จุดความร้อนไฟป่า 24 ชม.
                  ระดับน้ำท่า เขื่อนหลัก และข่าวราชการ
                </p>
                <form
                  className="hero-search"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setDsQuery(heroSearch);
                    switchTab('datasets');
                    loadDatasets(heroSearch, dsCategory, dsFormat, selectedProvince, 0);
                  }}
                >
                  <input
                    className="input"
                    placeholder="ค้นหา เช่น ขยะ, ข้าว, ชลบุรี, ภูเก็ต, ขอนแก่น, เชียงใหม่..."
                    value={heroSearch}
                    onChange={(e) => setHeroSearch(e.target.value)}
                  />
                  <div className="hero-search-actions">
                    <button type="submit" className="btn btn-primary">
                      <Search size={16} /> ค้นหา
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        const q = heroSearch.trim();
                        if (q) setPendingAiPrompt(q);
                        switchTab('ask');
                      }}
                    >
                      <Bot size={16} /> ถาม AI
                    </button>
                  </div>
                </form>
              </div>

              <div className="kpi-grid">
                <div className="kpi-card">
                  <div className="kpi-value">{stats ? stats.datasets_count.toLocaleString() : '—'}</div>
                  <div className="kpi-label">ชุดข้อมูลเปิด</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-value">{stats ? stats.env_readings_count.toLocaleString() : '—'}</div>
                  <div className="kpi-label">จุดตรวจวัด/ดาวเทียม</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-value">{stats ? stats.tabular_records_count.toLocaleString() : '—'}</div>
                  <div className="kpi-label">แถวตารางพร้อมค้น</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-value">{stats ? stats.news_count.toLocaleString() : '—'}</div>
                  <div className="kpi-label">ข่าวประกาศราชการ</div>
                </div>
              </div>
            </section>

            <div className="section-header">
              <h2>สถานการณ์สิ่งแวดล้อม ไฟป่า และน้ำ · {provinceDisplayName}</h2>
              <div className="section-actions">
                <span className="section-meta">
                  อัปเดตฐานข้อมูล: {formatThaiDateTime(stats?.last_synced_at)}
                </span>
                <button className="btn btn-sm" onClick={refreshLiveEnv} disabled={refreshingEnv}>
                  <RefreshCw size={13} className={refreshingEnv ? 'spin' : ''} />
                  {refreshingEnv ? 'กำลังดึงสด...' : 'ดึงค่าสด'}
                </button>
              </div>
            </div>

            {loadingOverview ? (
              <div className="empty-state">กำลังโหลดข้อมูลตรวจวัด{provinceDisplayName}...</div>
            ) : (
              <div className="env-grid">
                {hotspotStations.length > 0 && selectedProvince === 'all' && (
                  <div className="env-card" key="hotspot-agg">
                    <div className="env-card-head">
                      <span>
                        <Flame size={13} style={{ verticalAlign: '-2px', marginRight: 4, color: 'var(--terracotta)' }} />
                        จุดความร้อน 24 ชม. (รวม {hotspotStations.length} จังหวัด)
                      </span>
                      <span className={statusBadgeClass(totalHotspots > 30 ? 'หนาแน่นสูง' : totalHotspots > 10 ? 'ปานกลาง' : totalHotspots > 0 ? 'เฝ้าระวังเล็กน้อย' : 'ปกติ')}>
                        {totalHotspots > 30 ? 'หนาแน่นสูง' : totalHotspots > 10 ? 'ปานกลาง' : totalHotspots > 0 ? 'เฝ้าระวังเล็กน้อย' : 'ปกติ'}
                      </span>
                    </div>
                    <div className="env-metric-val">
                      {totalHotspots.toLocaleString()}
                      <span className="env-metric-unit">จุด/24ชม.</span>
                    </div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--ink-soft)' }}>
                      สูงสุด: {formatProvShort(hotspotStations[0].province_slug)} ({hotspotStations[0].primary_value ?? 0} จุด) · NASA FIRMS VIIRS
                    </div>
                    <div className="news-meta">
                      <span>{formatThaiDateTime(hotspotStations[0].observed_at)}</span>
                    </div>
                  </div>
                )}

                {selectedProvince !== 'all' && hotspotStations.slice(0, 1).map((r) => (
                  <div className="env-card" key={r.id}>
                    <div className="env-card-head">
                      <span>
                        <Flame size={13} style={{ verticalAlign: '-2px', marginRight: 4, color: 'var(--terracotta)' }} />
                        จุดความร้อนไฟป่า 24 ชม.
                      </span>
                      <span className={statusBadgeClass(r.status_label)}>{r.status_label}</span>
                    </div>
                    <div className="env-metric-val">
                      {r.primary_value ?? 0}
                      <span className="env-metric-unit">จุด/24ชม.</span>
                    </div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--ink-soft)' }}>
                      พื้นที่จังหวัดและแนวชายแดน · ความแรงสูงสุด {String(r.metrics?.max_frp_mw ?? 0)} MW
                    </div>
                    <div className="news-meta">
                      <span>{formatThaiDateTime(r.observed_at)}</span>
                    </div>
                  </div>
                ))}

                {airHighlights.slice(0, 2).map((r) => (
                  <div className="env-card" key={r.id}>
                    <div className="env-card-head">
                      <span>
                        <Wind size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                        ฝุ่น PM2.5 · {selectedProvince === 'all' ? formatProvShort(r.province_slug) : r.district || formatProvShort(r.province_slug)}
                      </span>
                      <span className={statusBadgeClass(r.status_label)}>{r.status_label}</span>
                    </div>
                    <div className="env-metric-val">
                      {r.primary_value ?? '—'}
                      <span className="env-metric-unit">µg/m³</span>
                    </div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--ink-soft)' }}>{r.station_name}</div>
                    <div className="news-meta">
                      <span>{formatThaiDateTime(r.observed_at)}</span>
                    </div>
                  </div>
                ))}

                {damHighlights.slice(0, 2).map((r) => (
                  <div className="env-card" key={r.id}>
                    <div className="env-card-head">
                      <span>
                        <Droplets size={13} style={{ verticalAlign: '-2px', marginRight: 4, color: 'var(--teal)' }} />
                        เขื่อนหลัก · {formatProvShort(r.province_slug)}
                      </span>
                      <span className={statusBadgeClass(r.status_label)}>{r.status_label}</span>
                    </div>
                    <div className="env-metric-val">
                      {r.primary_value ?? '—'}
                      <span className="env-metric-unit">% ความจุ</span>
                    </div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--ink-soft)' }}>
                      {r.station_name}
                      {r.metrics?.dam_storage_mcm !== undefined && r.metrics?.dam_storage_mcm !== null
                        ? ` · ${String(r.metrics.dam_storage_mcm)} ล้าน ลบ.ม.`
                        : ''}
                    </div>
                    <div className="news-meta">
                      <span>{formatThaiDateTime(r.observed_at)}</span>
                    </div>
                  </div>
                ))}

                {weatherStations.slice(0, 1).map((r) => (
                  <div className="env-card" key={r.id}>
                    <div className="env-card-head">
                      <span>
                        <Thermometer size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                        สภาพอากาศ · {formatProvShort(r.province_slug)}
                      </span>
                      <span className={statusBadgeClass(r.status_label)}>{r.status_label}</span>
                    </div>
                    <div className="env-metric-val">
                      {r.primary_value ?? '—'}
                      <span className="env-metric-unit">°C</span>
                    </div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--ink-soft)' }}>
                      {r.station_name}
                      {r.metrics?.relative_humidity_pct !== undefined && r.metrics?.relative_humidity_pct !== null
                        ? ` · ความชื้น ${String(r.metrics.relative_humidity_pct)}%`
                        : ''}
                    </div>
                    <div className="news-meta">
                      <span>{formatThaiDateTime(r.observed_at)}</span>
                    </div>
                  </div>
                ))}

                {rainStations.slice(0, 1).map((r) => (
                  <div className="env-card" key={r.id}>
                    <div className="env-card-head">
                      <span>
                        <CloudRain size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                        ฝนสะสมสูงสุด 24 ชม.
                      </span>
                      <span className={statusBadgeClass(r.status_label)}>{r.status_label}</span>
                    </div>
                    <div className="env-metric-val">
                      {r.primary_value ?? 0}
                      <span className="env-metric-unit">มม.</span>
                    </div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--ink-soft)' }}>
                      {r.station_name} · {r.district} {selectedProvince === 'all' ? `(${formatProvShort(r.province_slug)})` : ''}
                    </div>
                    <div className="news-meta">
                      <span>{formatThaiDateTime(r.observed_at)}</span>
                    </div>
                  </div>
                ))}

                {earthquakeReadings.slice(0, 1).map((r) => (
                  <div className="env-card" key={r.id}>
                    <div className="env-card-head">
                      <span>
                        <Activity size={13} style={{ verticalAlign: '-2px', marginRight: 4, color: 'var(--terracotta)' }} />
                        แผ่นดินไหวล่าสุด (TMD)
                      </span>
                      <span className={statusBadgeClass(r.status_label)}>{r.status_label}</span>
                    </div>
                    <div className="env-metric-val">
                      M {r.primary_value ?? '—'}
                      <span className="env-metric-unit">ลึก {String(r.metrics?.depth_km ?? '—')} กม.</span>
                    </div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--ink-soft)' }}>
                      {r.station_name}
                      {selectedProvince === 'all' && r.metrics?.in_thailand === false ? ' (ภูมิภาคใกล้เคียง)' : ''}
                      {earthquakeReadings.length > 1 ? ` · รวม ${earthquakeReadings.length} เหตุการณ์ล่าสุด` : ''}
                    </div>
                    <div className="news-meta">
                      <span>{formatThaiDateTime(r.observed_at)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="two-col" style={{ marginTop: 22 }}>
              <div className="card">
                <div className="section-header" style={{ marginTop: 0 }}>
                  <h2>
                    <Waves size={17} style={{ verticalAlign: '-3px', marginRight: 6, color: 'var(--teal)' }} />
                    สถานีวัดระดับน้ำท่า · {provinceDisplayName}
                  </h2>
                  <span className="section-meta">สสน. / ThaiWater</span>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>สถานี</th>
                        <th>{selectedProvince === 'all' ? 'จังหวัด' : 'อำเภอ/เขต'}</th>
                        <th>ระดับน้ำ</th>
                        <th>สถานะ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {waterStations.length === 0 ? (
                        <tr>
                          <td colSpan={4} style={{ color: 'var(--ink-muted)' }}>ยังไม่มีข้อมูลระดับน้ำ</td>
                        </tr>
                      ) : (
                        waterStations.map((w) => (
                          <tr key={w.id}>
                            <td>{w.station_name}</td>
                            <td>
                              {selectedProvince === 'all'
                                ? formatProvShort(w.province_slug)
                                : w.district || '—'}
                            </td>
                            <td style={{ fontFamily: 'var(--font-mono)' }}>
                              {w.primary_value ?? '—'} {w.primary_unit}
                            </td>
                            <td>
                              <span className={statusBadgeClass(w.status_label)}>{w.status_label}</span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="card">
                <div className="section-header" style={{ marginTop: 0 }}>
                  <h2>
                    <Newspaper size={17} style={{ verticalAlign: '-3px', marginRight: 6, color: 'var(--emerald)' }} />
                    ข่าวประกาศและภารกิจราชการล่าสุด
                  </h2>
                  <span className="section-meta">{news.length} รายการ</span>
                </div>
                <div className="news-list">
                  {news.slice(0, 6).map((item) => (
                    <div className="news-item" key={item.id}>
                      <a className="news-title" href={item.url} target="_blank" rel="noopener noreferrer">
                        {item.title}
                      </a>
                      <div className="news-meta">
                        <span>
                          {selectedProvince === 'all' && item.province_slug
                            ? `${formatProvShort(item.province_slug)} · `
                            : ''}
                          {item.agency}
                        </span>
                        <span>{formatThaiDateTime(item.published_at)}</span>
                      </div>
                    </div>
                  ))}
                  {news.length === 0 && (
                    <p style={{ color: 'var(--ink-muted)', margin: 0 }}>ยังไม่มีข่าวล่าสุด</p>
                  )}
                </div>
              </div>
            </div>
          </>
        )}

        {/* ==================== TAB: ASK AI ==================== */}
        {tab === 'ask' && (
          <AskAiPanel
            messages={chatMessages}
            onMessagesChange={setChatMessages}
            selectedProvince={selectedProvince}
            provinceDisplayName={provinceDisplayName}
            formatProvShort={formatProvShort}
            onOpenDatasetById={openDetailById}
            pendingPrompt={pendingAiPrompt}
            onConsumePendingPrompt={() => setPendingAiPrompt(null)}
          />
        )}

        {/* ==================== TAB: DATASETS ==================== */}
        {tab === 'datasets' && (
          <>
            <div className="section-header" style={{ marginTop: 0 }}>
              <h2>คลังชุดข้อมูลเปิด · {provinceDisplayName} ({datasetTotal.toLocaleString()} รายการ)</h2>
              <span className="section-meta">
                {user ? `บันทึกไว้แล้ว ${bookmarkIds.size} รายการ` : 'เข้าสู่ระบบเพื่อบันทึกชุดข้อมูลโปรด'}
              </span>
            </div>

            <form
              className="filter-bar"
              onSubmit={(e) => {
                e.preventDefault();
                loadDatasets(dsQuery, dsCategory, dsFormat, selectedProvince, 0);
              }}
            >
              <input
                className="input"
                placeholder="ค้นหาชื่อชุดข้อมูล หน่วยงาน หรือคำสำคัญ..."
                value={dsQuery}
                onChange={(e) => setDsQuery(e.target.value)}
              />
              <select
                className="input"
                value={dsCategory}
                onChange={(e) => {
                  setDsCategory(e.target.value);
                  loadDatasets(dsQuery, e.target.value, dsFormat, selectedProvince, 0);
                }}
              >
                {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
              <select
                className="input"
                value={dsFormat}
                onChange={(e) => {
                  setDsFormat(e.target.value);
                  loadDatasets(dsQuery, dsCategory, e.target.value, selectedProvince, 0);
                }}
              >
                <option value="all">ทุกไฟล์</option>
                <option value="CSV">CSV</option>
                <option value="XLSX">XLSX</option>
                <option value="XLS">XLS</option>
                <option value="PDF">PDF</option>
                <option value="JSON">JSON</option>
                <option value="TABLE">TABLE</option>
              </select>
              <button type="submit" className="btn btn-primary">
                <Search size={15} /> กรองข้อมูล
              </button>
            </form>

            {loadingDatasets ? (
              <div className="empty-state">กำลังค้นหาชุดข้อมูล...</div>
            ) : datasets.length === 0 ? (
              <div className="empty-state">ไม่พบชุดข้อมูลที่ตรงกับเงื่อนไข</div>
            ) : (
              <>
                <div className="dataset-grid">
                  {datasets.map((ds) => {
                    const saved = bookmarkIds.has(ds.id);
                    const isPressed = pressedCardId === ds.id;
                    const activeRipple = cardRipple?.id === ds.id ? cardRipple : null;
                    return (
                      <article
                        className={`dataset-card dataset-card-clickable ${isPressed ? 'is-pressed' : ''}`}
                        key={ds.id}
                        role="button"
                        tabIndex={0}
                        aria-label={`ดูรายละเอียด ${ds.title}`}
                        onPointerDown={(e) => {
                          if ((e.target as HTMLElement).closest('button')) return;
                          pointerStartRef.current = { x: e.clientX, y: e.clientY };
                          setPressedCardId(ds.id);
                        }}
                        onPointerMove={(e) => {
                          if (!pointerStartRef.current || pressedCardId !== ds.id) return;
                          const dx = e.clientX - pointerStartRef.current.x;
                          const dy = e.clientY - pointerStartRef.current.y;
                          if (Math.hypot(dx, dy) > 8) {
                            pointerStartRef.current = null;
                            setPressedCardId(null);
                          }
                        }}
                        onPointerUp={() => {
                          pointerStartRef.current = null;
                          window.setTimeout(() => {
                            setPressedCardId((prev) => (prev === ds.id ? null : prev));
                          }, 130);
                        }}
                        onPointerCancel={() => {
                          pointerStartRef.current = null;
                          setPressedCardId((prev) => (prev === ds.id ? null : prev));
                        }}
                        onClick={(e) => {
                          if (window.getSelection()?.toString()) return;
                          triggerCardTap(ds, e.currentTarget, e.clientX, e.clientY);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            triggerCardTap(ds, e.currentTarget);
                          }
                        }}
                      >
                        {activeRipple && (
                          <span
                            key={activeRipple.key}
                            className="tap-ripple"
                            style={{ left: activeRipple.x, top: activeRipple.y }}
                            aria-hidden="true"
                          />
                        )}
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                          <div className="tag-row">
                            <span className="badge badge-teal">{CATEGORY_LABELS[ds.category] || ds.category}</span>
                            {selectedProvince === 'all' && (
                              <span className="badge badge-neutral">
                                {formatProvShort(ds.province_slug)}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            className="btn btn-sm btn-icon"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleBookmark(ds.id);
                            }}
                            onKeyDown={(e) => e.stopPropagation()}
                            title={saved ? 'นำออกจากรายการโปรด' : 'บันทึกไว้ดูภายหลัง'}
                            aria-label={saved ? 'นำออกจากรายการโปรด' : 'บันทึกไว้ดูภายหลัง'}
                            style={saved ? { color: 'var(--emerald)', borderColor: 'var(--emerald)', background: 'var(--emerald-soft)' } : undefined}
                          >
                            <Bookmark size={14} fill={saved ? 'currentColor' : 'none'} />
                          </button>
                        </div>
                        <h3 className="dataset-title">{ds.title}</h3>
                        <p className="dataset-desc">{ds.description || 'ชุดข้อมูลเปิดเผยโดยหน่วยงานภาครัฐ'}</p>
                        <div className="tag-row">
                          {(ds.formats || []).slice(0, 4).map((f) => (
                            <span className="badge badge-neutral" key={f}>{f}</span>
                          ))}
                        </div>
                        <div className="news-meta">
                          <span>{ds.organization}</span>
                        </div>
                        <div className="card-footer">
                          <span style={{ fontSize: '0.76rem', color: 'var(--ink-muted)' }}>
                            อัปเดต {formatThaiDateTime(ds.source_modified_at || ds.updated_at)}
                          </span>
                          <span className="dataset-card-cta">
                            ดูรายละเอียด <ChevronRight size={15} className="dataset-card-arrow" />
                          </span>
                        </div>
                      </article>
                    );
                  })}
                </div>

                {datasets.length < datasetTotal && (
                  <div className="load-more-wrap">
                    <span className="load-more-meta">
                      แสดง {datasets.length.toLocaleString()} จาก {datasetTotal.toLocaleString()} ชุดข้อมูล
                    </span>
                    <button
                      type="button"
                      className="btn"
                      disabled={loadingMoreDatasets}
                      onClick={() => loadDatasets(dsQuery, dsCategory, dsFormat, selectedProvince, datasets.length)}
                    >
                      {loadingMoreDatasets ? 'กำลังโหลด...' : 'โหลดเพิ่มเติม'}
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        )}

        {/* ==================== TAB: AI CONNECT ==================== */}
        {tab === 'connect' && (
          <>
            <div className="section-header" style={{ marginTop: 0 }}>
              <h2>เชื่อมต่อข้อมูลนี้กับ AI โมเดลไหนก็ได้</h2>
              <div className="section-actions">
                <span className="section-meta">รองรับ npx thai-gov-mcp, Remote MCP, OpenAPI, REST API และ Python SDK</span>
                <button type="button" className="btn btn-sm" onClick={() => switchTab('playground')}>
                  <Terminal size={13} /> ทดลองค้นหา JSON
                </button>
              </div>
            </div>

            <div className="connect-grid">
              <div className="card">
                <div className="copy-row">
                  <strong>1. แพ็กเกจ Open-Source: npx thai-gov-mcp</strong>
                  <button className="btn btn-sm" onClick={() => handleCopy('npx-mcp', npxMcpConfigJson)}>
                    {copiedKey === 'npx-mcp' ? <Check size={13} /> : <Copy size={13} />} คัดลอก JSON
                  </button>
                </div>
                <p style={{ fontSize: '0.86rem', color: 'var(--ink-soft)', marginTop: 0 }}>
                  ใช้งานผ่าน Claude Desktop, Cursor, VS Code หรือ Windsurf ด้วยคำสั่งเดียว (พร้อมแพ็กเกจใน <span style={{ fontFamily: 'var(--font-mono)' }}>packages/thai-gov-mcp</span>)
                </p>
                <div className="code-block">{npxMcpConfigJson}</div>
                <div className="code-block" style={{ marginTop: 10 }}>{`npx -y thai-gov-mcp --self-test`}</div>
              </div>

              <div className="card">
                <div className="copy-row">
                  <strong>2. Remote MCP Endpoint (แนะนำสำหรับ Agent)</strong>
                  <button className="btn btn-sm" onClick={() => handleCopy('mcp-url', `${origin}/mcp`)}>
                    {copiedKey === 'mcp-url' ? <Check size={13} /> : <Copy size={13} />} คัดลอก
                  </button>
                </div>
                <p style={{ fontSize: '0.86rem', color: 'var(--ink-soft)', marginTop: 0 }}>
                  นำ URL นี้ไปเชื่อมต่อกับ Claude, Cursor, Antigravity หรือ AI Client ที่รองรับ Streamable HTTP MCP ได้ทันที
                </p>
                <div className="code-block">{`${origin}/mcp`}</div>
                <div className="copy-row" style={{ marginTop: 12 }}>
                  <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>ตัวอย่างไฟล์ตั้งค่า MCP JSON</span>
                  <button className="btn btn-sm" onClick={() => handleCopy('mcp-json', mcpConfigJson)}>
                    {copiedKey === 'mcp-json' ? <Check size={13} /> : <Copy size={13} />} คัดลอก JSON
                  </button>
                </div>
                <div className="code-block">{mcpConfigJson}</div>
              </div>

              <div className="card">
                <div className="copy-row">
                  <strong>3. OpenAPI 3.1 / Swagger (ChatGPT / Gemini / n8n)</strong>
                  <button className="btn btn-sm" onClick={() => handleCopy('openapi', `${origin}/openapi.json`)}>
                    {copiedKey === 'openapi' ? <Check size={13} /> : <Copy size={13} />} คัดลอก
                  </button>
                </div>
                <p style={{ fontSize: '0.86rem', color: 'var(--ink-soft)', marginTop: 0 }}>
                  Import Schema URL ด้านล่างเข้า ChatGPT GPT Actions, n8n, Dify หรือ Gemini Function Calling
                </p>
                <div className="code-block">{`${origin}/openapi.json`}</div>
                <div className="tag-row" style={{ marginTop: 12 }}>
                  <a className="btn btn-sm btn-primary" href="/docs" target="_blank" rel="noopener noreferrer">
                    เปิด Swagger Docs <ExternalLink size={12} />
                  </a>
                  <a className="btn btn-sm" href="/llms.txt" target="_blank" rel="noopener noreferrer">
                    เปิด llms.txt <ExternalLink size={12} />
                  </a>
                </div>
              </div>

              <div className="card">
                <div className="copy-row">
                  <strong>4. เรียกผ่าน REST API (cURL)</strong>
                  <button className="btn btn-sm" onClick={() => handleCopy('curl', curlExample)}>
                    {copiedKey === 'curl' ? <Check size={13} /> : <Copy size={13} />} คัดลอก
                  </button>
                </div>
                <div className="code-block">{curlExample}</div>
              </div>

              <div className="card">
                <div className="copy-row">
                  <strong>5. Python SDK & Tool Schemas</strong>
                  <button className="btn btn-sm" onClick={() => handleCopy('py', pythonExample)}>
                    {copiedKey === 'py' ? <Check size={13} /> : <Copy size={13} />} คัดลอก
                  </button>
                </div>
                <div className="code-block">{pythonExample}</div>
              </div>
            </div>
          </>
        )}

        {/* ==================== TAB: PLAYGROUND ==================== */}
        {tab === 'playground' && (
          <div className="card">
            <div className="section-header" style={{ marginTop: 0 }}>
              <h2>ทดลองเรียกค้นข้อมูลจริง</h2>
              <span className="section-meta">ทดสอบคำสั่งแบบเดียวกับที่ AI เรียกใช้ · {provinceDisplayName}</span>
            </div>
            <div className="filter-bar-3">
              <input
                className="input"
                value={pgQuery}
                onChange={(e) => setPgQuery(e.target.value)}
                placeholder="พิมพ์คำค้น เช่น PM2.5, ขยะ, ข้าว, พิษณุโลก, ทางเท้า..."
              />
              <select className="input" value={pgType} onChange={(e) => setPgType(e.target.value)}>
                <option value="all">ค้นหาทั้งหมด (Hybrid)</option>
                <option value="datasets">เฉพาะชุดข้อมูล</option>
                <option value="tabular">เฉพาะตารางข้อมูล</option>
                <option value="news">เฉพาะข่าวประกาศ</option>
                <option value="earthquake">แผ่นดินไหวล่าสุด (TMD)</option>
                <option value="earthquake_table">ตารางเหตุการณ์แผ่นดินไหว (80 ล่าสุด)</option>
                <option value="traffy_stats_77">สถิติ Traffy Fondue 77 จังหวัด</option>
                <option value="traffy">Traffy Fondue กทม. (ล่าสุด)</option>
                <option value="traffy_phuket">Traffy Fondue ภูเก็ต (ล่าสุด)</option>
                <option value="traffy_songkhla">Traffy Fondue หาดใหญ่–สงขลา</option>
                <option value="districts">ตารางอำเภอ/เขต (DOPA จังหวัดที่เลือก)</option>
                <option value="bkk_districts">ตาราง 50 เขต กทม.</option>
                <option value="hotspot">จุดความร้อนไฟป่า 24 ชม.</option>
                <option value="dam_storage">ปริมาณน้ำเขื่อนหลัก</option>
                <option value="environment">ค่าตรวจวัดสิ่งแวดล้อมทั้งหมด</option>
              </select>
              <button className="btn btn-primary" onClick={runPlayground} disabled={pgLoading}>
                <Search size={15} /> {pgLoading ? 'กำลังค้นหา...' : 'รันคำสั่ง'}
              </button>
            </div>
            {pgResult !== null ? (
              <div className="code-block" style={{ maxHeight: 460 }}>
                {JSON.stringify(pgResult, null, 2)}
              </div>
            ) : (
              <div className="empty-state">กดปุ่ม “รันคำสั่ง” เพื่อดูผลลัพธ์ JSON จริงที่ AI จะได้รับ</div>
            )}
          </div>
        )}

        {/* ==================== TAB: SOURCES & SYNC ==================== */}
        {tab === 'sources' && (
          <>
            <div className="card" style={{ marginBottom: 18 }}>
              <div className="section-header" style={{ marginTop: 0 }}>
                <h2>สถานะแหล่งข้อมูล · {provinceDisplayName}</h2>
                <span className="section-meta">{sources.length} แหล่งข้อมูล</span>
              </div>
              <div className="table-wrap desktop-only-table">
                <table>
                  <thead>
                    <tr>
                      <th>แหล่งข้อมูล</th>
                      <th>หน่วยงาน</th>
                      <th>ประเภท</th>
                      <th>จำนวนรายการ</th>
                      <th>สถานะ</th>
                      <th>ซิงก์ล่าสุด</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sources.map((s) => (
                      <tr key={s.id}>
                        <td>
                          <strong>{s.name}</strong>
                          <div className="url-break" style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>{s.base_url}</div>
                        </td>
                        <td>{s.agency}</td>
                        <td><span className="badge badge-neutral">{s.source_type}</span></td>
                        <td style={{ fontFamily: 'var(--font-mono)' }}>{s.record_count}</td>
                        <td><span className={statusBadgeClass(s.last_status)}>{s.last_status}</span></td>
                        <td>{formatThaiDateTime(s.last_synced_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mobile-only-cards">
                {sources.slice(0, 24).map((s) => (
                  <div className="source-mobile-card" key={`m-${s.id}`}>
                    <div className="source-mobile-head">
                      <strong style={{ fontSize: '0.9rem', lineHeight: 1.3 }}>{s.name}</strong>
                      <span className={statusBadgeClass(s.last_status)}>{s.last_status}</span>
                    </div>
                    <div style={{ fontSize: '0.8rem', color: 'var(--ink-soft)' }}>{s.agency}</div>
                    <div className="source-mobile-url">{s.base_url}</div>
                    <div className="news-meta" style={{ alignItems: 'center' }}>
                      <span className="badge badge-neutral">{s.source_type}</span>
                      <span style={{ fontFamily: 'var(--font-mono)' }}>{s.record_count} รายการ</span>
                      <span>อัปเดต {formatThaiDateTime(s.last_synced_at)}</span>
                    </div>
                  </div>
                ))}
                {sources.length > 24 && (
                  <div style={{ fontSize: '0.8rem', color: 'var(--ink-muted)', textAlign: 'center', paddingTop: 4 }}>
                    แสดง 24 จาก {sources.length} แหล่งข้อมูล — เลือกจังหวัดด้านบนเพื่อดูรายจังหวัด
                  </div>
                )}
              </div>
            </div>

            <div className="two-col">
              <div className="card">
                <div className="section-header" style={{ marginTop: 0 }}>
                  <h2>จังหวัดที่รองรับ ({activeCount}/{provinces.length || 77})</h2>
                  <span className="section-meta">แตะจังหวัดที่เปิดแล้วเพื่อสลับมุมมอง</span>
                </div>
                <div className="table-wrap desktop-only-table">
                  <table>
                    <thead>
                      <tr>
                        <th>รหัส</th>
                        <th>จังหวัด</th>
                        <th>ภูมิภาค</th>
                        <th>อำเภอ</th>
                        <th>สถานะ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {provinces.map((p) => (
                        <tr
                          key={p.slug}
                          className={p.is_active ? 'province-row-clickable' : undefined}
                          onClick={
                            p.is_active
                              ? () => {
                                  setSelectedProvince(p.slug);
                                  switchTab('overview');
                                }
                              : undefined
                          }
                        >
                          <td style={{ fontFamily: 'var(--font-mono)' }}>{p.code}</td>
                          <td>
                            <strong>{p.name_th}</strong> <span style={{ color: 'var(--ink-muted)', fontSize: '0.8rem' }}>({p.name_en})</span>
                          </td>
                          <td>{p.region}</td>
                          <td>{p.district_count}</td>
                          <td>
                            <span className={`badge ${p.is_active ? 'badge-ok' : 'badge-neutral'}`}>
                              {p.is_active ? 'เปิดใช้งานแล้ว' : 'เฟสถัดไป'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="mobile-only-cards">
                  {provinces.map((p) =>
                    p.is_active ? (
                      <button
                        type="button"
                        key={`pm-${p.slug}`}
                        className={`province-mobile-card is-active ${selectedProvince === p.slug ? 'is-selected' : ''}`}
                        onClick={() => {
                          setSelectedProvince(p.slug);
                          switchTab('overview');
                        }}
                      >
                        <div className="province-mobile-info">
                          <span className="province-mobile-name">{p.name_th}</span>
                          <span className="province-mobile-meta">
                            รหัส {p.code} · {p.region} · {p.district_count} อำเภอ
                          </span>
                        </div>
                        <span className="badge badge-ok">เปิดใช้งานแล้ว</span>
                      </button>
                    ) : (
                      <div key={`pm-${p.slug}`} className="province-mobile-card">
                        <div className="province-mobile-info">
                          <span className="province-mobile-name">{p.name_th}</span>
                          <span className="province-mobile-meta">
                            รหัส {p.code} · {p.region} · {p.district_count} อำเภอ
                          </span>
                        </div>
                        <span className="badge badge-neutral">เฟสถัดไป</span>
                      </div>
                    )
                  )}
                </div>

                <div className="section-header">
                  <h2>ประวัติการอัปเดตล่าสุด</h2>
                </div>
                <div className="table-wrap desktop-only-table">
                  <table>
                    <thead>
                      <tr>
                        <th>จังหวัด</th>
                        <th>เวลา</th>
                        <th>ตรวจ</th>
                        <th>เพิ่ม/อัปเดต</th>
                        <th>ข้าม</th>
                        <th>สถานะ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {syncRuns.map((sr) => (
                        <tr key={sr.id}>
                          <td>{provinceNameMap[sr.province_slug] || sr.province_slug}</td>
                          <td>{formatThaiDateTime(sr.started_at)}</td>
                          <td>{sr.items_checked}</td>
                          <td>{sr.items_inserted + sr.items_updated}</td>
                          <td>{sr.items_skipped}</td>
                          <td><span className={statusBadgeClass(sr.status)}>{sr.status}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="mobile-only-cards">
                  {syncRuns.map((sr) => (
                    <div className="source-mobile-card" key={`srm-${sr.id}`}>
                      <div className="source-mobile-head">
                        <strong style={{ fontSize: '0.9rem' }}>
                          {provinceNameMap[sr.province_slug] || sr.province_slug}
                        </strong>
                        <span className={statusBadgeClass(sr.status)}>{sr.status}</span>
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--ink-soft)' }}>
                        {formatThaiDateTime(sr.started_at)}
                      </div>
                      <div className="news-meta">
                        <span>
                          ตรวจ {sr.items_checked} · เพิ่ม/อัปเดต {sr.items_inserted + sr.items_updated} · ข้าม {sr.items_skipped}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="card">
                <div className="section-header" style={{ marginTop: 0 }}>
                  <h2>เสนอแหล่งข้อมูลรัฐเพิ่มเติม</h2>
                  <span className="section-meta">ช่วยเพิ่มความครอบคลุม{provinceDisplayName}</span>
                </div>
                <form className="form-grid" onSubmit={handleSubmitSource}>
                  <div className="form-field full">
                    <label htmlFor="sub-title">ชื่อชุดข้อมูลหรือเว็บไซต์หน่วยงาน</label>
                    <input
                      id="sub-title"
                      className="input"
                      required
                      value={subForm.title}
                      onChange={(e) => setSubForm((s) => ({ ...s, title: e.target.value }))}
                      placeholder="เช่น ข้อมูลประกาศจัดซื้อจัดจ้าง อบจ.น่าน"
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="sub-agency">หน่วยงานเจ้าของข้อมูล</label>
                    <input
                      id="sub-agency"
                      className="input"
                      value={subForm.agency}
                      onChange={(e) => setSubForm((s) => ({ ...s, agency: e.target.value }))}
                      placeholder="เช่น องค์การบริหารส่วนจังหวัดน่าน"
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="sub-type">ประเภทแหล่งข้อมูล</label>
                    <select
                      id="sub-type"
                      className="input"
                      value={subForm.source_type}
                      onChange={(e) => setSubForm((s) => ({ ...s, source_type: e.target.value }))}
                    >
                      <option value="web_portal">เว็บไซต์หน่วยงาน</option>
                      <option value="ckan_api">CKAN / Open Data API</option>
                      <option value="rss_feed">RSS ข่าวประกาศ</option>
                      <option value="csv_pdf">ไฟล์ PDF / CSV</option>
                    </select>
                  </div>
                  <div className="form-field full">
                    <label htmlFor="sub-url">URL ต้นทาง</label>
                    <input
                      id="sub-url"
                      className="input"
                      type="url"
                      required
                      value={subForm.url}
                      onChange={(e) => setSubForm((s) => ({ ...s, url: e.target.value }))}
                      placeholder="https://..."
                    />
                  </div>
                  <div className="form-field full">
                    <label htmlFor="sub-notes">รายละเอียดเพิ่มเติม</label>
                    <textarea
                      id="sub-notes"
                      className="input"
                      rows={3}
                      value={subForm.notes}
                      onChange={(e) => setSubForm((s) => ({ ...s, notes: e.target.value }))}
                    />
                  </div>
                  <div className="form-field full">
                    <button type="submit" className="btn btn-primary">
                      <Send size={14} /> ส่งข้อเสนอแหล่งข้อมูล
                    </button>
                    {subMessage && <span style={{ fontSize: '0.84rem', color: 'var(--emerald)' }}>{subMessage}</span>}
                  </div>
                </form>

                {submissions.length > 0 && (
                  <div style={{ marginTop: 18 }}>
                    <h3 style={{ fontSize: '0.94rem', marginBottom: 8 }}>ข้อเสนอที่คุณส่งไว้</h3>
                    {submissions.map((s) => (
                      <div key={s.id} className="news-item">
                        <div className="news-title">{s.title}</div>
                        <div className="news-meta">
                          <span className="url-break">{s.url}</span>
                          <span className="badge badge-warn">{s.status}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </main>

      {/* ==================== DETAIL DRAWER ==================== */}
      {selectedDataset && (
        <div className="modal-backdrop" onClick={() => setSelectedDataset(null)}>
          <div className="drawer" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="drawer-header">
              <div style={{ minWidth: 0 }}>
                <span className="badge badge-teal">{CATEGORY_LABELS[selectedDataset.category] || selectedDataset.category}</span>
                <h2 style={{ margin: '8px 0 4px', fontSize: '1.15rem', lineHeight: 1.35, overflowWrap: 'anywhere' }}>
                  {selectedDataset.title}
                </h2>
                <div className="news-meta">
                  <span>{selectedDataset.organization}</span>
                  <span>อัปเดต {formatThaiDateTime(selectedDataset.source_modified_at || selectedDataset.updated_at)}</span>
                </div>
              </div>
              <button className="btn btn-icon" onClick={() => setSelectedDataset(null)} aria-label="ปิดหน้าต่าง">
                <X size={18} />
              </button>
            </div>

            <p style={{ margin: 0, color: 'var(--ink-soft)', fontSize: '0.9rem' }}>
              {selectedDataset.description || 'ไม่มีคำอธิบายเพิ่มเติมจากแหล่งข้อมูลต้นทาง'}
            </p>

            <div className="drawer-id-pill">ID: {selectedDataset.id}</div>

            <div className="tag-row">
              <a className="btn btn-sm btn-primary" href={selectedDataset.source_url} target="_blank" rel="noopener noreferrer">
                เปิดหน้าต้นทาง <ExternalLink size={12} />
              </a>
              <button className="btn btn-sm" onClick={() => handleCopy('ds-id', selectedDataset.id)}>
                {copiedKey === 'ds-id' ? <Check size={12} /> : <Copy size={12} />}
                {copiedKey === 'ds-id' ? 'คัดลอกแล้ว' : 'คัดลอก Dataset ID'}
              </button>
            </div>

            {loadingDetail ? (
              <div className="empty-state">กำลังโหลดรายการไฟล์และตัวอย่างข้อมูลตาราง...</div>
            ) : (
              <>
                <div>
                  <h3 style={{ fontSize: '1rem', marginBottom: 8 }}>ไฟล์ทรัพยากร ({detailResources.length})</h3>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>ชื่อไฟล์</th>
                          <th>รูปแบบ</th>
                          <th>แถวที่อ่านได้</th>
                          <th>ลิงก์</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detailResources.map((r) => (
                          <tr key={r.id}>
                            <td>{r.name}</td>
                            <td><span className="badge badge-neutral">{r.format || 'FILE'}</span></td>
                            <td>{r.row_count ?? '—'}</td>
                            <td>
                              {r.url ? (
                                <a href={r.url} target="_blank" rel="noopener noreferrer">ดาวน์โหลด</a>
                              ) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {detailRecords.length > 0 && (() => {
                  const firstRowKeys = Object.keys(detailRecords[0].record_data);
                  const declaredCols = Array.isArray(detailResources[0]?.columns)
                    ? detailResources[0].columns.filter((c) => firstRowKeys.includes(c))
                    : [];
                  const cols =
                    declaredCols.length > 0
                      ? [...declaredCols, ...firstRowKeys.filter((k) => !declaredCols.includes(k))]
                      : firstRowKeys;
                  return (
                    <div>
                      <h3 style={{ fontSize: '1rem', marginBottom: 8 }}>
                        <FileSpreadsheet size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />
                        ตัวอย่างข้อมูลตาราง ({detailRecords.length} แถว)
                      </h3>
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              {cols.map((col) => (
                                <th key={col}>{col}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {detailRecords.slice(0, 15).map((row) => (
                              <tr key={row.id}>
                                {cols.map((col) => {
                                  const val = String(row.record_data[col] ?? '');
                                  const isUrl = /^https?:\/\/\S+$/i.test(val.trim());
                                  return (
                                    <td key={col}>
                                      {isUrl ? (
                                        <a
                                          href={val.trim()}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="ai-inline-link"
                                          style={{ whiteSpace: 'nowrap' }}
                                        >
                                          เปิดลิงก์ ↗
                                        </a>
                                      ) : (
                                        val
                                      )}
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })()}
              </>
            )}
          </div>
        </div>
      )}

      <footer className="footer">
        <div className="footer-inner">
          <span>ศูนย์กลางข้อมูลเปิดภาครัฐไทย · ครบทั้ง {activeCount} จังหวัดทั่วประเทศ (เหนือ 17 + กลาง 19 + อีสาน 20 + ตะวันออก 7 + ใต้ 14)</span>
          <span>
            <a href="/docs" target="_blank" rel="noopener noreferrer">เอกสาร API</a> ·{' '}
            <a href="/openapi.json" target="_blank" rel="noopener noreferrer">OpenAPI</a> ·{' '}
            <a href="/llms.txt" target="_blank" rel="noopener noreferrer">llms.txt</a> ·{' '}
            <a href="/sitemap.xml" target="_blank" rel="noopener noreferrer">Sitemap</a>
          </span>
        </div>
      </footer>

      <nav className="mobile-bottom-nav" aria-label="เมนูมือถือ">
        <button className={`mobile-nav-btn ${tab === 'overview' ? 'active' : ''}`} onClick={() => switchTab('overview')}>
          <Activity size={18} />
          <span>ภาพรวม</span>
        </button>
        <button className={`mobile-nav-btn ${tab === 'ask' ? 'active' : ''}`} onClick={() => switchTab('ask')}>
          <Bot size={18} />
          <span>ถาม AI</span>
        </button>
        <button className={`mobile-nav-btn ${tab === 'datasets' ? 'active' : ''}`} onClick={() => switchTab('datasets')}>
          <Layers size={18} />
          <span>ชุดข้อมูล</span>
        </button>
        <button className={`mobile-nav-btn ${tab === 'connect' || tab === 'playground' ? 'active' : ''}`} onClick={() => switchTab('connect')}>
          <Plug size={18} />
          <span>เชื่อม AI</span>
        </button>
        <button className={`mobile-nav-btn ${tab === 'sources' ? 'active' : ''}`} onClick={() => switchTab('sources')}>
          <RefreshCw size={18} />
          <span>แหล่งข้อมูล</span>
        </button>
      </nav>
    </div>
  );
}
