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

type TabKey = 'overview' | 'datasets' | 'connect' | 'playground' | 'sources';

function statusBadgeClass(label: string): string {
  if (/ดีมาก|ดี$|ปกติ|ไม่มีฝน|ok|completed/.test(label)) return 'badge badge-ok';
  if (/ปานกลาง|เล็กน้อย|น้ำน้อย|อากาศเย็น|skipped/.test(label)) return 'badge badge-warn';
  if (/กระทบ|หนัก|ล้นตลิ่ง|วิกฤติ|error|failed/.test(label)) return 'badge badge-alert';
  return 'badge badge-neutral';
}

export default function App() {
  const [tab, setTab] = useState<TabKey>('overview');
  const [user, setUser] = useState<User | null>(null);
  const [authNotice, setAuthNotice] = useState<string>('');
  const [showOpenBrowserLink, setShowOpenBrowserLink] = useState(false);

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
  const [dsQuery, setDsQuery] = useState('');
  const [dsCategory, setDsCategory] = useState('all');
  const [dsFormat, setDsFormat] = useState('all');
  const [loadingDatasets, setLoadingDatasets] = useState(false);
  const [heroSearch, setHeroSearch] = useState('');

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
  const [pgQuery, setPgQuery] = useState('อำเภอปัว');
  const [pgType, setPgType] = useState('all');
  const [pgResult, setPgResult] = useState<unknown>(null);
  const [pgLoading, setPgLoading] = useState(false);

  const origin = useMemo(() => window.location.origin, []);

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

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const [st, prov, src, env, nw, sr] = await Promise.all([
        api.stats('nan'),
        api.provinces(),
        api.sources('nan'),
        api.environment('nan', 'all', false),
        api.news('nan', '', 12),
        api.syncRuns('nan'),
      ]);
      setStats(st);
      setProvinces(prov.items);
      setSources(src.items);
      setEnvReadings(env.items);
      setNews(nw.items);
      setSyncRuns(sr.items);
    } catch (err) {
      console.error('Overview load error:', err);
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  const loadDatasets = useCallback(async (q = dsQuery, cat = dsCategory, fmt = dsFormat) => {
    setLoadingDatasets(true);
    try {
      const res = await api.datasets({
        province: 'nan',
        q,
        category: cat,
        format: fmt,
        limit: 40,
      });
      setDatasets(res.items);
      setDatasetTotal(res.total);
    } catch (err) {
      console.error('Datasets load error:', err);
    } finally {
      setLoadingDatasets(false);
    }
  }, [dsQuery, dsCategory, dsFormat]);

  useEffect(() => {
    loadOverview();
    loadDatasets('', 'all', 'all');
  }, []);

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

  const refreshLiveEnv = async () => {
    setRefreshingEnv(true);
    try {
      const res = await api.environment('nan', 'all', true);
      if (res.items.length > 0) setEnvReadings(res.items);
    } finally {
      setRefreshingEnv(false);
    }
  };

  const runPlayground = async () => {
    setPgLoading(true);
    try {
      if (pgType === 'environment') {
        setPgResult(await api.environment('nan', 'all', false));
      } else if (pgType === 'districts') {
        setPgResult(await api.datasetRecords('nan:ref:dopa_districts_55', pgQuery, 20));
      } else {
        setPgResult(await api.search(pgQuery, 'nan', pgType === 'all' ? 'all' : pgType, 10));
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
  const airStations = envReadings.filter((r) => r.metric_type === 'air_quality' || r.metric_type === 'air_quality_model');
  const weatherStations = envReadings.filter((r) => r.metric_type === 'weather');
  const waterStations = envReadings.filter((r) => r.metric_type === 'water_level').slice(0, 6);
  const rainStations = envReadings.filter((r) => r.metric_type === 'rainfall').slice(0, 4);

  const mcpConfigJson = JSON.stringify(
    {
      mcpServers: {
        'nan-gov-data': {
          url: `${origin}/mcp`,
        },
      },
    },
    null,
    2
  );

  const curlExample = `curl "${origin}/api/v1/search?q=${encodeURIComponent('ขยะ')}&province=nan&limit=5"`;

  const pythonExample = `from thai_gov_data import GovDataClient, as_openai_tools

client = GovDataClient("${origin}")
print(client.search("ขยะ", province="nan"))
print(client.environment("nan", metric_type="air_quality"))

# ใช้ Tool Definitions กับ OpenAI / Gemini / Agent ได้ทันที
tools = as_openai_tools()`;

  return (
    <div className="app-shell">
      <header className={`topbar ${topHidden && !menuOpen ? 'topbar-hidden' : ''}`}>
        <div className="topbar-inner">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              <Database size={19} />
            </div>
            <div className="brand-text">
              <h1 className="brand-title">
                <span className="brand-title-full">ศูนย์ข้อมูลเปิดภาครัฐจังหวัดน่าน</span>
                <span className="brand-title-short">ข้อมูลรัฐจังหวัดน่าน</span>
              </h1>
              <p className="brand-subtitle">Nan Open Government Data Hub · พร้อมเชื่อมต่อ AI ทุกโมเดล</p>
            </div>
          </div>

          <div className="topbar-actions">
            <span className="province-chip">
              <MapPin size={12} />
              นำร่อง: จังหวัดน่าน ({stats?.provinces_active ?? 1}/{stats?.provinces_total ?? 5})
            </span>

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
            <Activity size={15} /> ภาพรวมจังหวัดน่าน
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
                  นำร่อง: จังหวัดน่าน ({stats?.provinces_active ?? 1}/{stats?.provinces_total ?? 5} จังหวัด)
                </span>
                <h1>ข้อมูลรัฐจังหวัดน่าน รวมไว้ที่เดียว พร้อมให้ AI เรียกใช้ได้ทันที</h1>
                <p>
                  รวบรวมบัญชีข้อมูลเปิดภาครัฐจังหวัดน่าน ตารางอ้างอิง 15 อำเภอ ค่าตรวจวัดฝุ่น PM2.5 ระดับน้ำ ฝนสะสม
                  สภาพอากาศ และข่าวประกาศราชการ พร้อมตรวจจับการอัปเดตใหม่อย่างต่อเนื่อง
                </p>
                <form
                  className="hero-search"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setDsQuery(heroSearch);
                    switchTab('datasets');
                    loadDatasets(heroSearch, dsCategory, dsFormat);
                  }}
                >
                  <input
                    className="input"
                    placeholder="ค้นหา เช่น ขยะ, ข้าว, อำเภอปัว..."
                    value={heroSearch}
                    onChange={(e) => setHeroSearch(e.target.value)}
                  />
                  <button type="submit" className="btn btn-primary">
                    <Search size={16} /> ค้นหา
                  </button>
                </form>
              </div>

              <div className="kpi-grid">
                <div className="kpi-card">
                  <div className="kpi-value">{stats ? stats.datasets_count.toLocaleString() : '—'}</div>
                  <div className="kpi-label">ชุดข้อมูลเปิด</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-value">{stats ? stats.env_readings_count.toLocaleString() : '—'}</div>
                  <div className="kpi-label">จุดตรวจวัดอากาศ/น้ำ/ฝน</div>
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
              <h2>สถานการณ์สิ่งแวดล้อมและอากาศจังหวัดน่านล่าสุด</h2>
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
              <div className="empty-state">กำลังโหลดข้อมูลตรวจวัดจังหวัดน่าน...</div>
            ) : (
              <div className="env-grid">
                {airStations.slice(0, 3).map((r) => (
                  <div className="env-card" key={r.id}>
                    <div className="env-card-head">
                      <span>
                        <Wind size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                        ฝุ่น PM2.5 · {r.district || 'น่าน'}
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

                {weatherStations.slice(0, 2).map((r) => (
                  <div className="env-card" key={r.id}>
                    <div className="env-card-head">
                      <span>
                        <Thermometer size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                        สภาพอากาศ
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
                      {r.station_name} · {r.district}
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
                    สถานีวัดระดับน้ำท่าจังหวัดน่าน
                  </h2>
                  <span className="section-meta">สสน. / ThaiWater</span>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>สถานี</th>
                        <th>อำเภอ</th>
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
                            <td>{w.district || '—'}</td>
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
                        <span>{item.agency}</span>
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

        {/* ==================== TAB: DATASETS ==================== */}
        {tab === 'datasets' && (
          <>
            <div className="section-header" style={{ marginTop: 0 }}>
              <h2>คลังชุดข้อมูลเปิดจังหวัดน่าน ({datasetTotal.toLocaleString()} รายการ)</h2>
              <span className="section-meta">
                {user ? `บันทึกไว้แล้ว ${bookmarkIds.size} รายการ` : 'เข้าสู่ระบบเพื่อบันทึกชุดข้อมูลโปรด'}
              </span>
            </div>

            <form
              className="filter-bar"
              onSubmit={(e) => {
                e.preventDefault();
                loadDatasets(dsQuery, dsCategory, dsFormat);
              }}
            >
              <input
                className="input"
                placeholder="ค้นหาชื่อชุดข้อมูล หน่วยงาน หรือคำสำคัญ..."
                value={dsQuery}
                onChange={(e) => setDsQuery(e.target.value)}
              />
              <select className="input" value={dsCategory} onChange={(e) => { setDsCategory(e.target.value); loadDatasets(dsQuery, e.target.value, dsFormat); }}>
                {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
              <select className="input" value={dsFormat} onChange={(e) => { setDsFormat(e.target.value); loadDatasets(dsQuery, dsCategory, e.target.value); }}>
                <option value="all">ทุกไฟล์</option>
                <option value="CSV">CSV</option>
                <option value="XLSX">XLSX</option>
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
              <div className="dataset-grid">
                {datasets.map((ds) => {
                  const saved = bookmarkIds.has(ds.id);
                  return (
                    <article className="dataset-card" key={ds.id}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                        <span className="badge badge-teal">{CATEGORY_LABELS[ds.category] || ds.category}</span>
                        <button
                          className="btn btn-sm btn-icon"
                          onClick={() => handleToggleBookmark(ds.id)}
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
                        <button className="btn btn-sm" onClick={() => openDetail(ds)}>
                          ดูรายละเอียด
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* ==================== TAB: AI CONNECT ==================== */}
        {tab === 'connect' && (
          <>
            <div className="section-header" style={{ marginTop: 0 }}>
              <h2>เชื่อมต่อข้อมูลนี้กับ AI โมเดลไหนก็ได้</h2>
              <span className="section-meta">รองรับ MCP, OpenAPI, REST API, Python SDK และ CLI</span>
            </div>

            <div className="connect-grid">
              <div className="card">
                <div className="copy-row">
                  <strong>1. Remote MCP Endpoint (แนะนำสำหรับ Agent)</strong>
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
                  <strong>2. OpenAPI 3.1 / Swagger (ChatGPT / Gemini / n8n)</strong>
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
                  <strong>3. เรียกผ่าน REST API (cURL)</strong>
                  <button className="btn btn-sm" onClick={() => handleCopy('curl', curlExample)}>
                    {copiedKey === 'curl' ? <Check size={13} /> : <Copy size={13} />} คัดลอก
                  </button>
                </div>
                <div className="code-block">{curlExample}</div>
              </div>

              <div className="card">
                <div className="copy-row">
                  <strong>4. Python SDK & Tool Schemas</strong>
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
              <span className="section-meta">ทดสอบคำสั่งแบบเดียวกับที่ AI เรียกใช้</span>
            </div>
            <div className="filter-bar-3">
              <input
                className="input"
                value={pgQuery}
                onChange={(e) => setPgQuery(e.target.value)}
                placeholder="พิมพ์คำค้น เช่น ขยะ, ข้าว, ปัว, บ่อเกลือ..."
              />
              <select className="input" value={pgType} onChange={(e) => setPgType(e.target.value)}>
                <option value="all">ค้นหาทั้งหมด (Hybrid)</option>
                <option value="datasets">เฉพาะชุดข้อมูล</option>
                <option value="tabular">เฉพาะตารางข้อมูล</option>
                <option value="news">เฉพาะข่าวประกาศ</option>
                <option value="districts">ตาราง 15 อำเภอน่าน</option>
                <option value="environment">ค่าตรวจวัดสิ่งแวดล้อม</option>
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
                <h2>สถานะแหล่งข้อมูลจังหวัดน่าน</h2>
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
                {sources.map((s) => (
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
              </div>
            </div>

            <div className="two-col">
              <div className="card">
                <div className="section-header" style={{ marginTop: 0 }}>
                  <h2>จังหวัดที่รองรับการขยายระดับประเทศ</h2>
                </div>
                <div className="table-wrap">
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
                        <tr key={p.slug}>
                          <td style={{ fontFamily: 'var(--font-mono)' }}>{p.code}</td>
                          <td>{p.name_th} ({p.name_en})</td>
                          <td>{p.region}</td>
                          <td>{p.district_count}</td>
                          <td>
                            <span className={`badge ${p.is_active ? 'badge-ok' : 'badge-neutral'}`}>
                              {p.is_active ? 'เปิดใช้งานแล้ว' : 'เตรียมขยาย'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="section-header">
                  <h2>ประวัติการอัปเดตล่าสุด</h2>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>เวลา</th>
                        <th>แหล่งสั่งรัน</th>
                        <th>ตรวจ</th>
                        <th>เพิ่ม/อัปเดต</th>
                        <th>ข้าม (ไม่เปลี่ยน)</th>
                        <th>สถานะ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {syncRuns.map((sr) => (
                        <tr key={sr.id}>
                          <td>{formatThaiDateTime(sr.started_at)}</td>
                          <td>{sr.trigger_type}</td>
                          <td>{sr.items_checked}</td>
                          <td>{sr.items_inserted + sr.items_updated}</td>
                          <td>{sr.items_skipped}</td>
                          <td><span className={statusBadgeClass(sr.status)}>{sr.status}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="card">
                <div className="section-header" style={{ marginTop: 0 }}>
                  <h2>เสนอแหล่งข้อมูลรัฐเพิ่มเติม</h2>
                  <span className="section-meta">ช่วยเพิ่มความครอบคลุมจังหวัดน่าน</span>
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

                {detailRecords.length > 0 && (
                  <div>
                    <h3 style={{ fontSize: '1rem', marginBottom: 8 }}>
                      <FileSpreadsheet size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />
                      ตัวอย่างข้อมูลตาราง ({detailRecords.length} แถว)
                    </h3>
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            {Object.keys(detailRecords[0].record_data).map((col) => (
                              <th key={col}>{col}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {detailRecords.slice(0, 15).map((row) => (
                            <tr key={row.id}>
                              {Object.keys(detailRecords[0].record_data).map((col) => (
                                <td key={col}>{String(row.record_data[col] ?? '')}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <footer className="footer">
        <div className="footer-inner">
          <span>ศูนย์กลางข้อมูลเปิดภาครัฐจังหวัดน่าน · โครงการนำร่องเพื่อขยายผลสู่ทุกจังหวัดทั่วประเทศ</span>
          <span>
            <a href="/docs" target="_blank" rel="noopener noreferrer">เอกสาร API</a> ·{' '}
            <a href="/openapi.json" target="_blank" rel="noopener noreferrer">OpenAPI</a> ·{' '}
            <a href="/llms.txt" target="_blank" rel="noopener noreferrer">llms.txt</a>
          </span>
        </div>
      </footer>

      <nav className="mobile-bottom-nav" aria-label="เมนูมือถือ">
        <button className={`mobile-nav-btn ${tab === 'overview' ? 'active' : ''}`} onClick={() => switchTab('overview')}>
          <Activity size={18} />
          <span>ภาพรวม</span>
        </button>
        <button className={`mobile-nav-btn ${tab === 'datasets' ? 'active' : ''}`} onClick={() => switchTab('datasets')}>
          <Layers size={18} />
          <span>ชุดข้อมูล</span>
        </button>
        <button className={`mobile-nav-btn ${tab === 'connect' ? 'active' : ''}`} onClick={() => switchTab('connect')}>
          <Plug size={18} />
          <span>เชื่อม AI</span>
        </button>
        <button className={`mobile-nav-btn ${tab === 'playground' ? 'active' : ''}`} onClick={() => switchTab('playground')}>
          <Terminal size={18} />
          <span>ทดลอง</span>
        </button>
        <button className={`mobile-nav-btn ${tab === 'sources' ? 'active' : ''}`} onClick={() => switchTab('sources')}>
          <RefreshCw size={18} />
          <span>แหล่งข้อมูล</span>
        </button>
      </nav>
    </div>
  );
}
