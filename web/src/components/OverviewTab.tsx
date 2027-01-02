import React, { useMemo } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  Bot,
  Building2,
  CloudRain,
  Droplets,
  Flame,
  GitCompareArrows,
  Landmark,
  Map as MapIcon,
  MapPin,
  Newspaper,
  RefreshCw,
  Search,
  Thermometer,
  Waves,
  Wind,
} from 'lucide-react';
import type { AnalyticsSubView } from './AnalyticsTab';
import type { MapLayerKey } from './ThailandMap';
import {
  formatThaiDateTime,
  type EnvReading,
  type HubStats,
  type NewsItem,
} from '../api';
import { statusBadgeClass } from '../utils';

interface OverviewTabProps {
  selectedProvince: string;
  activeCount: number;
  provinceDisplayName: string;
  heroSearch: string;
  onHeroSearchChange: (value: string) => void;
  onSearchSubmit: (query: string) => void;
  onAskAi: (prompt: string) => void;
  onOpenAnalytics?: (view?: AnalyticsSubView, layer?: MapLayerKey) => void;
  onOpenDatasets?: () => void;
  stats: HubStats | null;
  loadingOverview: boolean;
  refreshingEnv: boolean;
  onRefreshLiveEnv: () => void;
  envReadings: EnvReading[];
  news: NewsItem[];
  formatProvShort: (slug: string) => string;
}

const HERO_QUICK_CHIPS = [
  'e-GP ก่อสร้าง',
  'งบประมาณ 2570',
  'PM2.5',
  'Traffy Fondue',
  'ราชกิจจานุเบกษา',
  'ท่องเที่ยว',
];

export function OverviewTab({
  selectedProvince,
  activeCount,
  provinceDisplayName,
  heroSearch,
  onHeroSearchChange,
  onSearchSubmit,
  onAskAi,
  onOpenAnalytics,
  onOpenDatasets,
  stats,
  loadingOverview,
  refreshingEnv,
  onRefreshLiveEnv,
  envReadings,
  news,
  formatProvShort,
}: OverviewTabProps) {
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

  return (
    <>
      <section className="hero">
        <div>
          <span className="province-chip hero-province-mobile">
            <MapPin size={12} />
            {selectedProvince === 'all'
              ? `ครบทั้ง ${activeCount}/77 จังหวัดทั่วไทย · เหนือ 17 · กลาง 19 · อีสาน 20 · ตะวันออก 7 · ใต้ 14`
              : `${provinceDisplayName} (${activeCount}/77 จังหวัด)`}
          </span>
          <h1>ข้อมูลเปิดภาครัฐ{provinceDisplayName} รวมไว้ที่เดียว</h1>
          <p>
            ค้นหางบประมาณ จัดซื้อจัดจ้าง e-GP กฎหมาย ข่าวราชการ และสถานการณ์ฝุ่น–น้ำ–ไฟป่าครบ {activeCount} จังหวัด
            พร้อมให้ AI สรุปคำตอบพร้อมแหล่งอ้างอิงได้ทันที
          </p>
          <form
            className="hero-search"
            onSubmit={(e) => {
              e.preventDefault();
              onSearchSubmit(heroSearch);
            }}
          >
            <input
              className="input"
              placeholder="ค้นหา เช่น ขยะ, ข้าว, เชียงใหม่, ภูเก็ต, งบ 2570..."
              value={heroSearch}
              onChange={(e) => onHeroSearchChange(e.target.value)}
            />
            <div className="hero-search-actions">
              <button type="submit" className="btn btn-primary">
                <Search size={16} /> ค้นหา
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => onAskAi(heroSearch.trim())}
              >
                <Bot size={16} /> ถาม AI
              </button>
            </div>
          </form>
          <div className="hero-quick-chips" aria-label="คำค้นยอดนิยม">
            <span className="hero-quick-label">ลองค้น:</span>
            {HERO_QUICK_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                className="hero-quick-chip"
                onClick={() => {
                  onHeroSearchChange(chip);
                  onSearchSubmit(chip);
                }}
              >
                {chip}
              </button>
            ))}
          </div>
        </div>

        <div className="kpi-grid">
          <button
            type="button"
            className="kpi-card kpi-card-interactive"
            onClick={() => onOpenDatasets?.()}
            aria-label="เปิดคลังชุดข้อมูลเปิด"
          >
            <div className="kpi-value">
              {stats ? stats.datasets_count.toLocaleString() : loadingOverview ? <span className="skeleton-block skeleton-kpi" /> : '—'}
            </div>
            <div className="kpi-label">ชุดข้อมูลเปิด</div>
          </button>
          <button
            type="button"
            className="kpi-card kpi-card-interactive"
            onClick={() => onOpenAnalytics?.('map', 'pm25')}
            aria-label="เปิดแผนที่จุดตรวจวัดสิ่งแวดล้อม"
          >
            <div className="kpi-value">
              {stats ? stats.env_readings_count.toLocaleString() : loadingOverview ? <span className="skeleton-block skeleton-kpi" /> : '—'}
            </div>
            <div className="kpi-label">จุดตรวจวัด/ดาวเทียม</div>
          </button>
          <button
            type="button"
            className="kpi-card kpi-card-interactive"
            onClick={() => onOpenDatasets?.()}
            aria-label="เปิดตารางชุดข้อมูลพร้อมค้น"
          >
            <div className="kpi-value">
              {stats ? stats.tabular_records_count.toLocaleString() : loadingOverview ? <span className="skeleton-block skeleton-kpi" /> : '—'}
            </div>
            <div className="kpi-label">แถวตารางพร้อมค้น</div>
          </button>
          <button
            type="button"
            className="kpi-card kpi-card-interactive"
            onClick={() => {
              document.getElementById('overview-news-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
            aria-label="เลื่อนไปยังข่าวประกาศราชการ"
          >
            <div className="kpi-value">
              {stats ? stats.news_count.toLocaleString() : loadingOverview ? <span className="skeleton-block skeleton-kpi" /> : '—'}
            </div>
            <div className="kpi-label">ข่าวประกาศราชการ</div>
          </button>
        </div>
      </section>

      {onOpenAnalytics && (
        <section className="quick-viz-strip" aria-label="สำรวจแผนที่ 77 จังหวัดและกราฟวิเคราะห์">
          <div className="quick-viz-head">
            <span className="quick-viz-title">
              <MapIcon size={15} /> สำรวจแผนที่ 77 จังหวัดและกราฟวิเคราะห์
            </span>
          </div>
          <div className="quick-viz-grid">
            <button type="button" className="quick-viz-card" onClick={() => onOpenAnalytics('map', 'pm25')}>
              <Wind size={17} />
              <span><strong>แผนที่ PM2.5</strong><small>สี 77 จังหวัด + สถานีสด</small></span>
            </button>
            <button type="button" className="quick-viz-card" onClick={() => onOpenAnalytics('map', 'egp_value')}>
              <Landmark size={17} />
              <span><strong>มูลค่า e-GP</strong><small>สัญญาจัดซื้อ 77 จังหวัด</small></span>
            </button>
            <button type="button" className="quick-viz-card" onClick={() => onOpenAnalytics('map', 'egp_construction')}>
              <Building2 size={17} />
              <span><strong>ก่อสร้าง GPS</strong><small>6,365+ จุดพิกัดโครงการ</small></span>
            </button>
            <button type="button" className="quick-viz-card" onClick={() => onOpenAnalytics('charts')}>
              <BarChart3 size={17} />
              <span><strong>กราฟท่องเที่ยว & งบ 2570</strong><small>MOTS รายเดือน + WeVis</small></span>
            </button>
            <button type="button" className="quick-viz-card" onClick={() => onOpenAnalytics('compare')}>
              <GitCompareArrows size={17} />
              <span><strong>เปรียบเทียบ 2–5 จังหวัด</strong><small>วิเคราะห์เคียงข้างกัน</small></span>
            </button>
          </div>
        </section>
      )}

      <div className="section-header">
        <h2>สถานการณ์สิ่งแวดล้อม ไฟป่า และน้ำ · {provinceDisplayName}</h2>
        <div className="section-actions">
          <span className="section-meta">
            อัปเดตฐานข้อมูล: {formatThaiDateTime(stats?.last_synced_at)}
          </span>
          <button className="btn btn-sm" onClick={onRefreshLiveEnv} disabled={refreshingEnv}>
            <RefreshCw size={13} className={refreshingEnv ? 'spin' : ''} />
            {refreshingEnv ? 'กำลังดึงสด...' : 'ดึงค่าสด'}
          </button>
        </div>
      </div>

      {loadingOverview ? (
        <div className="env-grid" aria-busy="true" aria-label="กำลังโหลดข้อมูลตรวจวัด">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div className="env-card env-skeleton-card" key={`skel-${idx}`}>
              <div className="skeleton-block" style={{ width: '68%', height: 14 }} />
              <div className="skeleton-block" style={{ width: '48%', height: 30 }} />
              <div className="skeleton-block" style={{ width: '88%', height: 13 }} />
              <div className="skeleton-block" style={{ width: '42%', height: 11 }} />
            </div>
          ))}
        </div>
      ) : (
        <div className="env-grid">
          {hotspotStations.length > 0 && selectedProvince === 'all' && (
            <button
              type="button"
              className="env-card env-card-interactive"
              key="hotspot-agg"
              onClick={() => onOpenAnalytics?.('map', 'hotspot')}
            >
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
              <div className="news-meta env-card-foot">
                <span>{formatThaiDateTime(hotspotStations[0].observed_at)}</span>
                <span className="env-card-cta">ดูบนแผนที่ <ArrowRight size={12} /></span>
              </div>
            </button>
          )}

          {selectedProvince !== 'all' && hotspotStations.slice(0, 1).map((r) => (
            <button
              type="button"
              className="env-card env-card-interactive"
              key={r.id}
              onClick={() => onOpenAnalytics?.('map', 'hotspot')}
            >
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
              <div className="news-meta env-card-foot">
                <span>{formatThaiDateTime(r.observed_at)}</span>
                <span className="env-card-cta">ดูบนแผนที่ <ArrowRight size={12} /></span>
              </div>
            </button>
          ))}

          {airHighlights.slice(0, 2).map((r) => (
            <button
              type="button"
              className="env-card env-card-interactive"
              key={r.id}
              onClick={() => onOpenAnalytics?.('map', 'pm25')}
            >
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
              <div className="news-meta env-card-foot">
                <span>{formatThaiDateTime(r.observed_at)}</span>
                <span className="env-card-cta">ดูบนแผนที่ <ArrowRight size={12} /></span>
              </div>
            </button>
          ))}

          {damHighlights.slice(0, 2).map((r) => (
            <button
              type="button"
              className="env-card env-card-interactive"
              key={r.id}
              onClick={() => onOpenAnalytics?.('map', 'dam')}
            >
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
              <div className="news-meta env-card-foot">
                <span>{formatThaiDateTime(r.observed_at)}</span>
                <span className="env-card-cta">ดูบนแผนที่ <ArrowRight size={12} /></span>
              </div>
            </button>
          ))}

          {weatherStations.slice(0, 1).map((r) => (
            <button
              type="button"
              className="env-card env-card-interactive"
              key={r.id}
              onClick={() => onOpenAnalytics?.('map', 'pm25')}
            >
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
              <div className="news-meta env-card-foot">
                <span>{formatThaiDateTime(r.observed_at)}</span>
                <span className="env-card-cta">ดูบนแผนที่ <ArrowRight size={12} /></span>
              </div>
            </button>
          ))}

          {rainStations.slice(0, 1).map((r) => (
            <button
              type="button"
              className="env-card env-card-interactive"
              key={r.id}
              onClick={() => onOpenAnalytics?.('map', 'dam')}
            >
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
              <div className="news-meta env-card-foot">
                <span>{formatThaiDateTime(r.observed_at)}</span>
                <span className="env-card-cta">ดูแผนที่น้ำ <ArrowRight size={12} /></span>
              </div>
            </button>
          ))}

          {earthquakeReadings.slice(0, 1).map((r) => (
            <button
              type="button"
              className="env-card env-card-interactive"
              key={r.id}
              onClick={() => onOpenAnalytics?.('map', 'earthquake')}
            >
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
              <div className="news-meta env-card-foot">
                <span>{formatThaiDateTime(r.observed_at)}</span>
                <span className="env-card-cta">ดูบนแผนที่ <ArrowRight size={12} /></span>
              </div>
            </button>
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

        <div className="card" id="overview-news-section">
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
  );
}
