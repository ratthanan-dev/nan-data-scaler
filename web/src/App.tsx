import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Database,
  Plug,
  Activity,
  ExternalLink,
  X,
  RefreshCw,
  LogIn,
  LogOut,
  Layers,
  Terminal,
  Menu,
  BookOpen,
  FileCode,
  FileText,
  Sun,
  Moon,
  Monitor,
  Bot,
  Map as MapIcon,
  Network,
} from 'lucide-react';
import {
  api,
  type HubStats,
  type DatasetItem,
  type DatasetResource,
  type TabularRecord,
  type EnvReading,
  type NewsItem,
  type DataSourceItem,
  type ProvinceItem,
  type SyncRunItem,
  type SearchMeta,
  type ObservabilityHealthResponse,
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
import { OverviewTab } from './components/OverviewTab';
import { AnalyticsTab, type AnalyticsSubView } from './components/AnalyticsTab';
import { EntityProfileTab } from './components/EntityProfileTab';
import type { MapLayerKey } from './components/ThailandMap';
import { DatasetsTab } from './components/DatasetsTab';
import { DatasetDrawer } from './components/DatasetDrawer';
import { ConnectTab } from './components/ConnectTab';
import { PlaygroundTab } from './components/PlaygroundTab';
import { SourcesTab, type SubFormState } from './components/SourcesTab';
import { encodeDatasetPath, parseInitialRoute, type TabKey } from './utils';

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
  const [obsHealth, setObsHealth] = useState<ObservabilityHealthResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [refreshingEnv, setRefreshingEnv] = useState(false);

  // Entity Profile navigation state
  const [entityType, setEntityType] = useState<'auto' | 'province' | 'agency' | 'contractor'>(initialRoute.entityType || 'auto');
  const [entityQuery, setEntityQuery] = useState<string>(initialRoute.entityQuery || '');
  const [entityTaxId, setEntityTaxId] = useState<string>('');

  // Admin moderation auth state
  const [adminAuthHeaders, setAdminAuthHeaders] = useState<Record<string, string> | null>(null);

  // Datasets tab state
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [datasetTotal, setDatasetTotal] = useState(0);
  const [dsQuery, setDsQuery] = useState(initialRoute.query);
  const [dsCategory, setDsCategory] = useState('all');
  const [dsFormat, setDsFormat] = useState('all');
  const [dsHybrid, setDsHybrid] = useState(true);
  const [dsSearchMeta, setDsSearchMeta] = useState<SearchMeta | null>(null);
  const [loadingDatasets, setLoadingDatasets] = useState(false);
  const [loadingMoreDatasets, setLoadingMoreDatasets] = useState(false);
  const [heroSearch, setHeroSearch] = useState(initialRoute.tab === 'ask' ? '' : initialRoute.query);

  // Analytics tab state
  const [analyticsInitialView, setAnalyticsInitialView] = useState<AnalyticsSubView>('map');
  const [analyticsInitialLayer, setAnalyticsInitialLayer] = useState<MapLayerKey>('pm25');

  // Detail drawer state
  const [selectedDataset, setSelectedDataset] = useState<DatasetItem | null>(null);
  const [detailResources, setDetailResources] = useState<DatasetResource[]>([]);
  const [detailRecords, setDetailRecords] = useState<TabularRecord[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Bookmarks & submissions (authenticated)
  const [bookmarkIds, setBookmarkIds] = useState<Set<string>>(new Set());
  const [submissions, setSubmissions] = useState<SubmissionRow[]>([]);
  const [subForm, setSubForm] = useState<SubFormState>({
    province_slug: 'nan',
    title: '',
    agency: '',
    url: '',
    source_type: 'web_portal',
    notes: '',
  });
  const [subMessage, setSubMessage] = useState('');

  // Copy feedback state
  const [copiedKey, setCopiedKey] = useState<string>('');

  // Ask AI state (persisted across tab switches)
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [pendingAiPrompt, setPendingAiPrompt] = useState<string | null>(
    initialRoute.tab === 'ask' && initialRoute.query ? initialRoute.query : null
  );

  // Menu & theme state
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
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [topHidden, setTopHidden] = useState(false);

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
          analytics: `แผนที่ 77 จังหวัดและกราฟวิเคราะห์ · ${provinceDisplayName} | ศูนย์ข้อมูลเปิดภาครัฐไทย`,
          entity: `โปรไฟล์เชื่อมโยงข้ามหน่วยงาน${entityQuery ? ` · ${entityQuery}` : ''} | ศูนย์ข้อมูลเปิดภาครัฐไทย`,
          ask: `ถาม AI ข้อมูลเปิดภาครัฐ${provinceDisplayName} · ศูนย์ข้อมูลเปิดภาครัฐไทย`,
          datasets: `คลังชุดข้อมูลเปิดภาครัฐ${provinceDisplayName} · ศูนย์ข้อมูลเปิดภาครัฐไทย`,
          connect: 'เชื่อมต่อข้อมูลเปิดภาครัฐไทยกับ AI (MCP / REST API / Python SDK)',
          playground: 'ทดลองเรียกค้น API ข้อมูลเปิดภาครัฐไทยแบบสด',
          sources: `สถานะแหล่งข้อมูลเปิดภาครัฐ${provinceDisplayName} · ศูนย์ข้อมูลเปิดภาครัฐไทย`,
        };
        if (tab === 'entity' && entityQuery.trim()) {
          nextPath = `/entity/${encodeURIComponent(entityType)}/${encodeURIComponent(entityQuery.trim())}`;
        }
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

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      if (u) {
        const [bms, subs, idToken] = await Promise.all([
          fetchUserBookmarks(u.uid),
          fetchUserSubmissions(u.uid),
          u.getIdToken().catch(() => ''),
        ]);
        setBookmarkIds(new Set(bms.map((b) => b.dataset_id)));
        setSubmissions(subs);
        if (idToken) {
          const headers = { Authorization: `Bearer ${idToken}` };
          const me = await api.adminMe(headers).catch(() => ({ is_admin: false }));
          setAdminAuthHeaders(me.is_admin ? headers : null);
        } else {
          setAdminAuthHeaders(null);
        }
      } else {
        setBookmarkIds(new Set());
        setSubmissions([]);
        setAdminAuthHeaders(null);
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
      const [stRes, provinceRes, srcRes, envRes, nwRes, srRes, obsRes] = await Promise.allSettled([
        api.stats(prov),
        api.provinces(),
        api.sources(prov),
        api.environment(prov, 'all', false),
        api.news(prov, '', 14),
        api.syncRuns(prov),
        api.observabilityHealth(prov),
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
      if (obsRes.status === 'fulfilled') setObsHealth(obsRes.value);
    } catch (err) {
      if (reqId !== overviewReqIdRef.current) return;
      console.error('Overview load error:', err);
    } finally {
      if (reqId === overviewReqIdRef.current) setLoadingOverview(false);
    }
  }, [selectedProvince]);

  const loadDatasets = useCallback(
    async (
      q = dsQuery,
      cat = dsCategory,
      fmt = dsFormat,
      prov = selectedProvince,
      appendOffset = 0,
      hybrid = dsHybrid
    ) => {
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
          hybrid: Boolean(hybrid && q.trim()),
        });
        if (reqId !== datasetsReqIdRef.current) return;
        setDatasets((prev) => (appendOffset > 0 ? [...prev, ...res.items] : res.items));
        setDatasetTotal(res.total);
        if (appendOffset === 0) {
          setDsSearchMeta(res.search_meta || null);
        }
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
    [dsQuery, dsCategory, dsFormat, dsHybrid, selectedProvince]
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

  const handleCopy = (key: string, text: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 1800);
  };

  const switchTab = (next: TabKey) => {
    setTab(next);
    setMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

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
          <button className={`nav-tab ${tab === 'analytics' ? 'active' : ''}`} onClick={() => switchTab('analytics')}>
            <MapIcon size={15} /> แผนที่และกราฟ
          </button>
          <button className={`nav-tab ${tab === 'entity' ? 'active' : ''}`} onClick={() => switchTab('entity')}>
            <Network size={15} /> โปรไฟล์เชื่อมโยง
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

        {tab === 'overview' && (
          <OverviewTab
            selectedProvince={selectedProvince}
            activeCount={activeCount}
            provinceDisplayName={provinceDisplayName}
            heroSearch={heroSearch}
            onHeroSearchChange={setHeroSearch}
            onSearchSubmit={(q) => {
              setDsQuery(q);
              switchTab('datasets');
              loadDatasets(q, dsCategory, dsFormat, selectedProvince, 0);
            }}
            onAskAi={(prompt) => {
              if (prompt) setPendingAiPrompt(prompt);
              switchTab('ask');
            }}
            onOpenAnalytics={(view = 'map', layer = 'pm25') => {
              setAnalyticsInitialView(view);
              setAnalyticsInitialLayer(layer);
              switchTab('analytics');
            }}
            stats={stats}
            loadingOverview={loadingOverview}
            refreshingEnv={refreshingEnv}
            onRefreshLiveEnv={refreshLiveEnv}
            envReadings={envReadings}
            news={news}
            formatProvShort={formatProvShort}
          />
        )}

        {tab === 'analytics' && (
          <AnalyticsTab
            selectedProvince={selectedProvince}
            provinces={provinces}
            envReadings={envReadings}
            initialView={analyticsInitialView}
            initialLayer={analyticsInitialLayer}
            onSelectProvince={(slug) => {
              setSelectedProvince(slug);
            }}
            onAskAi={(prompt) => {
              if (prompt) setPendingAiPrompt(prompt);
              switchTab('ask');
            }}
          />
        )}

        {tab === 'entity' && (
          <EntityProfileTab
            selectedProvince={selectedProvince}
            initialType={entityType}
            initialQuery={entityQuery}
            initialTaxId={entityTaxId}
            onOpenEntity={(t, q, tid) => {
              setEntityType(t);
              setEntityQuery(q);
              setEntityTaxId(tid || '');
              switchTab('entity');
            }}
            onOpenDatasetById={openDetailById}
            onAskAi={(prompt) => {
              if (prompt) setPendingAiPrompt(prompt);
              switchTab('ask');
            }}
          />
        )}

        {tab === 'ask' && (
          <AskAiPanel
            user={user}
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

        {tab === 'datasets' && (
          <DatasetsTab
            user={user}
            selectedProvince={selectedProvince}
            provinceDisplayName={provinceDisplayName}
            datasets={datasets}
            datasetTotal={datasetTotal}
            dsQuery={dsQuery}
            dsCategory={dsCategory}
            dsFormat={dsFormat}
            dsHybrid={dsHybrid}
            searchMeta={dsSearchMeta}
            onDsQueryChange={setDsQuery}
            onDsCategoryChange={setDsCategory}
            onDsFormatChange={setDsFormat}
            onDsHybridChange={(next) => {
              setDsHybrid(next);
              if (dsQuery.trim()) {
                loadDatasets(dsQuery, dsCategory, dsFormat, selectedProvince, 0, next);
              }
            }}
            onLoadDatasets={loadDatasets}
            loadingDatasets={loadingDatasets}
            loadingMoreDatasets={loadingMoreDatasets}
            bookmarkIds={bookmarkIds}
            onToggleBookmark={handleToggleBookmark}
            onOpenDetail={openDetail}
            formatProvShort={formatProvShort}
          />
        )}

        {tab === 'connect' && (
          <ConnectTab
            origin={origin}
            selectedProvince={selectedProvince}
            copiedKey={copiedKey}
            onCopy={handleCopy}
            onOpenPlayground={() => switchTab('playground')}
          />
        )}

        {tab === 'playground' && (
          <PlaygroundTab
            selectedProvince={selectedProvince}
            provinceDisplayName={provinceDisplayName}
            currentProvinceObj={currentProvinceObj}
          />
        )}

        {tab === 'sources' && (
          <SourcesTab
            selectedProvince={selectedProvince}
            provinceDisplayName={provinceDisplayName}
            activeCount={activeCount}
            sources={sources}
            provinces={provinces}
            provinceNameMap={provinceNameMap}
            syncRuns={syncRuns}
            subForm={subForm}
            onSubFormChange={setSubForm}
            subMessage={subMessage}
            onSubmitSource={handleSubmitSource}
            submissions={submissions}
            onSelectProvince={(slug) => {
              setSelectedProvince(slug);
              switchTab('overview');
            }}
            health={obsHealth}
            adminAuthHeaders={adminAuthHeaders}
            onModerationChanged={() => loadOverview(selectedProvince)}
          />
        )}
      </main>

      {selectedDataset && (
        <DatasetDrawer
          dataset={selectedDataset}
          resources={detailResources}
          records={detailRecords}
          loading={loadingDetail}
          copiedKey={copiedKey}
          onCopy={handleCopy}
          onClose={() => setSelectedDataset(null)}
          onAskAiAboutDataset={(ds, activeQ) => {
            const prompt = activeQ
              ? `ช่วยวิเคราะห์และสรุปข้อมูลสำคัญจากชุดข้อมูล “${ds.title}” (ID: ${ds.id}) โดยเน้นคำค้น “${activeQ}”`
              : `ช่วยสรุปข้อมูลสำคัญและประเด็นน่าสนใจจากชุดข้อมูล “${ds.title}” (ID: ${ds.id})`;
            setSelectedDataset(null);
            setPendingAiPrompt(prompt);
            switchTab('ask');
          }}
          onOpenEntity={(t, q) => {
            setSelectedDataset(null);
            setEntityType(t);
            setEntityQuery(q);
            setEntityTaxId('');
            switchTab('entity');
          }}
        />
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
        <button className={`mobile-nav-btn ${tab === 'analytics' ? 'active' : ''}`} onClick={() => switchTab('analytics')}>
          <MapIcon size={18} />
          <span>แผนที่</span>
        </button>
        <button className={`mobile-nav-btn ${tab === 'ask' ? 'active' : ''}`} onClick={() => switchTab('ask')}>
          <Bot size={18} />
          <span>ถาม AI</span>
        </button>
        <button className={`mobile-nav-btn ${tab === 'datasets' ? 'active' : ''}`} onClick={() => switchTab('datasets')}>
          <Layers size={18} />
          <span>ชุดข้อมูล</span>
        </button>
        <button className={`mobile-nav-btn ${tab === 'sources' ? 'active' : ''}`} onClick={() => switchTab('sources')}>
          <RefreshCw size={18} />
          <span>แหล่งข้อมูล</span>
        </button>
      </nav>
    </div>
  );
}
