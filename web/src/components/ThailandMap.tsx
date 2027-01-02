import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  GitCompareArrows,
  Info,
  Layers,
  MapPin,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import type { AnalyticsMapResponse, EnvReading } from '../api';
import {
  LAYER_META,
  MAP_DATA,
  REGION_PRESETS,
  colorForQuake,
  colorForValue,
  loadNationalDistrictOverlay,
  projectLatLon,
  type MapLayerKey,
  type NationalDistrictOverlay,
  type PinItem,
  type ProvinceEnvAgg,
} from './mapTypes';
import { ProvinceDetailModal } from './ProvinceDetailModal';
import '../styles-map.css';

export type { MapLayerKey } from './mapTypes';
export { projectLatLon } from './mapTypes';

interface ThailandMapProps {
  mapData: AnalyticsMapResponse | null;
  envReadings: EnvReading[];
  loading: boolean;
  selectedProvince: string;
  layer: MapLayerKey;
  onLayerChange: (layer: MapLayerKey) => void;
  onSelectProvince: (slug: string) => void;
  onAddCompare: (slug: string) => void;
  onAskAi: (prompt: string) => void;
}

export function ThailandMap({
  mapData,
  envReadings,
  loading,
  selectedProvince,
  layer,
  onLayerChange,
  onSelectProvince,
  onAddCompare,
  onAskAi,
}: ThailandMapProps) {
  const [displayMode, setDisplayMode] = useState<'both' | 'choropleth' | 'pins'>('both');
  const [viewBox, setViewBox] = useState<[number, number, number, number]>([0, 0, 580, 1000]);
  const [activeRegion, setActiveRegion] = useState<string>('all');
  const [showDistrictLines, setShowDistrictLines] = useState(false);
  const [natDistrictOverlay, setNatDistrictOverlay] = useState<NationalDistrictOverlay | null>(null);
  const [loadingDistLines, setLoadingDistLines] = useState(false);

  const [hoveredProv, setHoveredProv] = useState<string | null>(null);
  const [hoveredPin, setHoveredPin] = useState<PinItem | null>(null);
  const [inspectedProv, setInspectedProv] = useState<string | null>(
    selectedProvince !== 'all' ? selectedProvince : null
  );
  const [inspectedPin, setInspectedPin] = useState<PinItem | null>(null);

  // Centered expanded modal for province -> ultra-detailed district/subdistrict view
  const [modalProvSlug, setModalProvSlug] = useState<string | null>(null);

  // Dismissible UI panels (all have × close buttons & restore pills)
  const [showLegend, setShowLegend] = useState(true);
  const [showSummaryCard, setShowSummaryCard] = useState(true);
  const [showTop5Card, setShowTop5Card] = useState(true);

  const [pointerPos, setPointerPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{
    x: number;
    y: number;
    vb: [number, number, number, number];
    pointerId: number;
    captured: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const svgWrapRef = useRef<HTMLDivElement | null>(null);

  // Sync inspected province when global province filter changes
  useEffect(() => {
    if (selectedProvince !== 'all') {
      setInspectedProv(selectedProvince);
    }
  }, [selectedProvince]);

  // Lazy-load 928-district SVG overlay for national map when toggled ON
  useEffect(() => {
    if (!showDistrictLines || natDistrictOverlay) return;
    let cancelled = false;
    setLoadingDistLines(true);
    loadNationalDistrictOverlay()
      .then((data) => {
        if (!cancelled) setNatDistrictOverlay(data);
      })
      .catch(() => {
        if (!cancelled) setShowDistrictLines(false);
      })
      .finally(() => {
        if (!cancelled) setLoadingDistLines(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showDistrictLines, natDistrictOverlay]);

  // Aggregate environmental readings per province (tracking real station vs Open-Meteo model)
  const envByProvince = useMemo(() => {
    const out: Record<string, ProvinceEnvAgg> = {};
    const damSums: Record<string, { sum: number; count: number }> = {};

    for (const r of envReadings) {
      const slug = r.province_slug;
      if (!out[slug]) {
        out[slug] = {
          pm25: null,
          pm25Status: '',
          pm25IsModel: false,
          pm25RealCount: 0,
          pm25ModelCount: 0,
          hotspots: 0,
          damPct: null,
          damCount: 0,
          tempC: null,
        };
      }
      if (
        (r.metric_type === 'air_quality' || r.metric_type === 'air_quality_model') &&
        typeof r.primary_value === 'number'
      ) {
        const isModel = r.metric_type === 'air_quality_model';
        if (isModel) out[slug].pm25ModelCount += 1;
        else out[slug].pm25RealCount += 1;

        if (out[slug].pm25 === null || r.primary_value > out[slug].pm25!) {
          out[slug].pm25 = r.primary_value;
          out[slug].pm25Status = r.status_label;
          out[slug].pm25IsModel = isModel;
        }
      } else if (r.metric_type === 'hotspot') {
        out[slug].hotspots += Number(r.primary_value) || 0;
      } else if (r.metric_type === 'dam_storage' && typeof r.primary_value === 'number') {
        if (!damSums[slug]) damSums[slug] = { sum: 0, count: 0 };
        damSums[slug].sum += r.primary_value;
        damSums[slug].count += 1;
      } else if (r.metric_type === 'weather' && typeof r.primary_value === 'number') {
        out[slug].tempC = r.primary_value;
      }
    }

    for (const [slug, d] of Object.entries(damSums)) {
      out[slug].damPct = Number((d.sum / d.count).toFixed(1));
      out[slug].damCount = d.count;
    }
    return out;
  }, [envReadings]);

  const provinceMetric = useMemo(() => {
    const map: Record<string, number | null> = {};
    const summaries = mapData?.provinces_summary || {};
    for (const p of MAP_DATA.provinces) {
      const s = summaries[p.slug];
      const e = envByProvince[p.slug];
      switch (layer) {
        case 'pm25':
          map[p.slug] = e?.pm25 ?? null;
          break;
        case 'egp_value':
          map[p.slug] = s?.egp?.contract_mthb ?? null;
          break;
        case 'egp_construction':
          map[p.slug] = s?.egp?.gps_projects ?? null;
          break;
        case 'hotspot':
          map[p.slug] = e ? e.hotspots : null;
          break;
        case 'dam':
          map[p.slug] = e?.damPct ?? null;
          break;
        default:
          map[p.slug] = null;
      }
    }
    return map;
  }, [layer, mapData, envByProvince]);

  const pins = useMemo<PinItem[]>(() => {
    const items: PinItem[] = [];
    if (layer === 'pm25') {
      for (const r of envReadings) {
        if (r.metric_type !== 'air_quality' && r.metric_type !== 'air_quality_model') continue;
        if (typeof r.latitude !== 'number' || typeof r.longitude !== 'number') continue;
        const [x, y] = projectLatLon(r.latitude, r.longitude);
        const isModel = r.metric_type === 'air_quality_model';
        items.push({
          id: r.id,
          x,
          y,
          r: isModel ? 3.3 : 4.6,
          color: colorForValue('pm25', r.primary_value),
          isModel,
          label: `${isModel ? '~ ' : ''}${r.station_name}`,
          sub: `${isModel ? 'โมเดล Open-Meteo: ~' : ''}${r.primary_value ?? '—'} µg/m³ · ${r.status_label}`,
          provinceSlug: r.province_slug,
          rawType: 'pm25',
          env: r,
        });
      }
    } else if (layer === 'egp_construction') {
      for (const pin of mapData?.construction_pins || []) {
        const [x, y] = projectLatLon(pin.lat, pin.lon);
        const valM = pin.value_thb ? pin.value_thb / 1_000_000 : 0;
        items.push({
          id: pin.id,
          x,
          y,
          r: Math.max(3.6, Math.min(9.5, 3.2 + Math.sqrt(Math.max(valM, 1)) * 0.4)),
          color: pin.single_bidder ? '#d97706' : '#2563eb',
          label: pin.title || pin.agency,
          sub: `${pin.province_name} · ${valM.toLocaleString('th-TH', { maximumFractionDigits: 2 })} ล้านบาท`,
          provinceSlug: pin.province_slug,
          rawType: 'egp',
          construction: pin,
        });
      }
    } else if (layer === 'hotspot') {
      for (const r of envReadings) {
        if (r.metric_type !== 'hotspot') continue;
        const pts = r.metrics?.sample_hotspots;
        if (!Array.isArray(pts)) continue;
        for (let i = 0; i < pts.length; i++) {
          const pt = pts[i] as { lat?: number; lon?: number; frp?: number; confidence?: string };
          if (typeof pt.lat !== 'number' || typeof pt.lon !== 'number') continue;
          const [x, y] = projectLatLon(pt.lat, pt.lon);
          const frp = Number(pt.frp) || 0;
          items.push({
            id: `${r.id}-pt-${i}`,
            x,
            y,
            r: Math.max(2.6, Math.min(7.0, 2.2 + Math.sqrt(frp) * 0.55)),
            color: frp >= 20 ? '#991b1b' : '#ea580c',
            label: `จุดความร้อนไฟป่า (${r.province_slug})`,
            sub: `FRP ${frp.toFixed(1)} MW · ความเชื่อมั่น ${pt.confidence || 'nominal'}`,
            provinceSlug: r.province_slug,
            rawType: 'hotspot',
            env: r,
          });
        }
      }
    } else if (layer === 'earthquake') {
      for (const eq of mapData?.earthquake_pins || []) {
        const [x, y] = projectLatLon(eq.lat, eq.lon);
        const mag = eq.magnitude ?? 1;
        items.push({
          id: eq.id,
          x,
          y,
          r: Math.max(4.0, Math.min(13, mag * 2.2)),
          color: colorForQuake(mag),
          pulse: mag >= 3.5,
          label: `M${mag.toFixed(1)} · ${eq.origin}`,
          sub: `${eq.level} · ลึก ${eq.depth_km ?? '—'} กม. · ${eq.datetime_th}`,
          rawType: 'earthquake',
          earthquake: eq,
        });
      }
    } else if (layer === 'dam') {
      for (const r of envReadings) {
        if (r.metric_type !== 'dam_storage') continue;
        if (typeof r.latitude !== 'number' || typeof r.longitude !== 'number') continue;
        const [x, y] = projectLatLon(r.latitude, r.longitude);
        items.push({
          id: r.id,
          x,
          y,
          r: 6.0,
          color: colorForValue('dam', r.primary_value),
          label: r.station_name,
          sub: `${r.primary_value ?? '—'}% ความจุ · ${r.status_label}`,
          provinceSlug: r.province_slug,
          rawType: 'dam',
          env: r,
        });
      }
    }
    return items;
  }, [layer, envReadings, mapData]);

  const openProvinceModal = (slug: string) => {
    setInspectedProv(slug);
    setModalProvSlug(slug);
  };

  const top5 = useMemo(() => {
    if (layer === 'earthquake') {
      return (mapData?.earthquake_pins || [])
        .slice()
        .sort((a, b) => (b.magnitude ?? 0) - (a.magnitude ?? 0))
        .slice(0, 5)
        .map((eq) => ({
          key: eq.id,
          label: eq.area || eq.origin,
          value: eq.magnitude !== null ? `M${eq.magnitude.toFixed(1)}` : '—',
          isModel: false,
          onClick: () => {
            const [x, y] = projectLatLon(eq.lat, eq.lon);
            setInspectedPin({
              id: eq.id,
              x,
              y,
              r: 6,
              color: colorForQuake(eq.magnitude),
              label: `M${eq.magnitude?.toFixed(1) ?? '—'} · ${eq.origin}`,
              sub: `${eq.level} · ลึก ${eq.depth_km ?? '—'} กม.`,
              rawType: 'earthquake',
              earthquake: eq,
            });
          },
        }));
    }

    const list = MAP_DATA.provinces
      .map((p) => ({
        slug: p.slug,
        name: p.name_th,
        val: provinceMetric[p.slug],
        isModel: layer === 'pm25' && Boolean(envByProvince[p.slug]?.pm25IsModel),
      }))
      .filter((x): x is { slug: string; name: string; val: number; isModel: boolean } =>
        typeof x.val === 'number' && Number.isFinite(x.val)
      )
      .sort((a, b) => b.val - a.val)
      .slice(0, 5);

    return list.map((x) => ({
      key: x.slug,
      label: x.name,
      value: `${x.isModel ? '~' : ''}${x.val.toLocaleString('th-TH', { maximumFractionDigits: layer === 'pm25' || layer === 'dam' ? 1 : 0 })} ${LAYER_META[layer].unit}`,
      isModel: x.isModel,
      onClick: () => {
        setInspectedPin(null);
        openProvinceModal(x.slug);
      },
    }));
  }, [layer, provinceMetric, mapData, envByProvince]);

  const zoomBy = (factor: number) => {
    setViewBox(([x, y, w, h]) => {
      const nw = Math.max(90, Math.min(900, w * factor));
      const nh = Math.max(150, Math.min(1300, h * factor));
      const cx = x + w / 2;
      const cy = y + h / 2;
      return [cx - nw / 2, cy - nh / 2, nw, nh];
    });
  };

  const applyRegion = (id: string) => {
    const preset = REGION_PRESETS.find((r) => r.id === id);
    if (!preset) return;
    setActiveRegion(id);
    setViewBox([...preset.vb] as [number, number, number, number]);
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    zoomBy(e.deltaY > 0 ? 1.15 : 0.87);
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if ((e.target as Element).closest('[data-pin="true"]')) return;
    suppressClickRef.current = false;
    dragRef.current = {
      x: e.clientX,
      y: e.clientY,
      vb: viewBox,
      pointerId: e.pointerId,
      captured: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (svgWrapRef.current) {
      const rect = svgWrapRef.current.getBoundingClientRect();
      setPointerPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    }
    if (!dragRef.current || !svgWrapRef.current) return;
    const dist = Math.abs(e.clientX - dragRef.current.x) + Math.abs(e.clientY - dragRef.current.y);
    if (dist < 5) return;
    if (!dragRef.current.captured) {
      dragRef.current.captured = true;
      try {
        (e.currentTarget as Element).setPointerCapture?.(dragRef.current.pointerId);
      } catch {
        /* ignore */
      }
    }
    suppressClickRef.current = true;
    const rect = svgWrapRef.current.getBoundingClientRect();
    const dx = ((e.clientX - dragRef.current.x) / rect.width) * dragRef.current.vb[2];
    const dy = ((e.clientY - dragRef.current.y) / rect.height) * dragRef.current.vb[3];
    setViewBox([
      dragRef.current.vb[0] - dx,
      dragRef.current.vb[1] - dy,
      dragRef.current.vb[2],
      dragRef.current.vb[3],
    ]);
  };

  const handlePointerUp = (e?: React.PointerEvent<SVGSVGElement>) => {
    if (dragRef.current?.captured && e) {
      try {
        (e.currentTarget as Element).releasePointerCapture?.(dragRef.current.pointerId);
      } catch {
        /* ignore */
      }
    }
    dragRef.current = null;
  };

  const showChoropleth = displayMode !== 'pins' && layer !== 'earthquake';
  const showPins = displayMode !== 'choropleth' && layer !== 'egp_value';
  const meta = LAYER_META[layer];

  const inspectedProvInfo = inspectedProv
    ? MAP_DATA.provinces.find((p) => p.slug === inspectedProv) || null
    : null;
  const inspectedSummary = inspectedProv ? mapData?.provinces_summary?.[inspectedProv] : null;
  const inspectedEnv = inspectedProv ? envByProvince[inspectedProv] : null;
  const hoveredProvInfo = hoveredProv ? MAP_DATA.provinces.find((p) => p.slug === hoveredProv) || null : null;
  const hoveredProvEnv = hoveredProv ? envByProvince[hoveredProv] : null;
  const modalProvInfo = modalProvSlug ? MAP_DATA.provinces.find((p) => p.slug === modalProvSlug) || null : null;

  const pinRadiusScale = Math.max(0.42, Math.min(1.1, viewBox[2] / 580));
  const hasHiddenSideCards = !showSummaryCard || !showTop5Card;

  return (
    <div className="viz-map-section">
      {/* Layer Switcher Bar */}
      <div className="viz-layer-bar" role="tablist" aria-label="เลือกเลเยอร์แผนที่">
        {(Object.keys(LAYER_META) as MapLayerKey[]).map((key) => {
          const LIcon = LAYER_META[key].icon;
          const isActive = layer === key;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`viz-layer-pill ${isActive ? 'active' : ''}`}
              onClick={() => {
                onLayerChange(key);
                setInspectedPin(null);
                setHoveredPin(null);
              }}
            >
              <LIcon size={14} />
              <span>{LAYER_META[key].label}</span>
            </button>
          );
        })}
      </div>

      {/* Main Grid: Watermark-Free SVG Map Canvas + Side Panel */}
      <div className="viz-map-grid">
        <div className="viz-map-card">
          <div className="viz-map-toolbar">
            <div className="viz-region-pills">
              {REGION_PRESETS.map((rp) => (
                <button
                  key={rp.id}
                  type="button"
                  className={`viz-chip ${activeRegion === rp.id ? 'active' : ''}`}
                  onClick={() => applyRegion(rp.id)}
                >
                  {rp.label}
                </button>
              ))}
              <button
                type="button"
                className={`viz-chip viz-chip-toggle ${showDistrictLines ? 'active' : ''}`}
                onClick={() => setShowDistrictLines((v) => !v)}
                title="แสดงเส้นขอบเขต 928 อำเภอ/เขตบนแผนที่ SVG"
              >
                <Layers size={12} />
                {loadingDistLines ? 'กำลังโหลด...' : 'เส้นอำเภอ'}
              </button>
            </div>
            <div className="viz-mode-controls">
              <div className="viz-seg" role="group" aria-label="โหมดการแสดงแผนที่">
                {([
                  ['both', 'สี+หมุด'],
                  ['choropleth', 'สีจังหวัด'],
                  ['pins', 'หมุดพิกัด'],
                ] as const).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    className={`viz-seg-btn ${displayMode === val ? 'active' : ''}`}
                    onClick={() => setDisplayMode(val)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="viz-zoom-group">
                <button type="button" className="btn btn-sm btn-icon" onClick={() => zoomBy(0.75)} aria-label="ซูมเข้า">
                  <Plus size={14} />
                </button>
                <button type="button" className="btn btn-sm btn-icon" onClick={() => zoomBy(1.33)} aria-label="ซูมออก">
                  <Minus size={14} />
                </button>
                <button type="button" className="btn btn-sm btn-icon" onClick={() => applyRegion('all')} aria-label="รีเซ็ตมุมมอง">
                  <RotateCcw size={13} />
                </button>
              </div>
            </div>
          </div>

          <div className="viz-map-canvas" ref={svgWrapRef}>
            {loading && <div className="viz-map-loading">กำลังโหลดข้อมูลพิกัด 77 จังหวัด...</div>}
            <svg
              className="viz-thailand-svg"
              viewBox={viewBox.join(' ')}
              preserveAspectRatio="xMidYMid meet"
              onWheel={handleWheel}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerLeave={() => {
                handlePointerUp();
                setHoveredProv(null);
                setHoveredPin(null);
              }}
              role="img"
              aria-label={`แผนที่ประเทศไทย SVG 77 จังหวัด ไร้ลายน้ำ แสดงเลเยอร์${meta.label}`}
            >
              {/* 77 Province Polygons */}
              <g>
                {MAP_DATA.provinces.map((p) => {
                  const val = provinceMetric[p.slug];
                  const isSel = selectedProvince === p.slug || inspectedProv === p.slug;
                  const isHover = hoveredProv === p.slug;
                  const fill = showChoropleth ? colorForValue(layer, val) : 'var(--map-base)';
                  return (
                    <path
                      key={p.slug}
                      d={p.d}
                      fill={fill}
                      stroke={isSel ? 'var(--emerald)' : isHover ? 'var(--ink)' : 'var(--map-stroke)'}
                      strokeWidth={(isSel ? 2.2 : isHover ? 1.5 : 0.75) * pinRadiusScale}
                      className="viz-prov-path"
                      onMouseEnter={() => setHoveredProv(p.slug)}
                      onMouseLeave={() => setHoveredProv((prev) => (prev === p.slug ? null : prev))}
                      onClick={() => {
                        if (suppressClickRef.current) return;
                        setInspectedPin(null);
                        openProvinceModal(p.slug);
                      }}
                    />
                  );
                })}
              </g>

              {/* Optional 928-district boundary lines */}
              {showDistrictLines && natDistrictOverlay && (
                <path
                  d={natDistrictOverlay.d}
                  className="viz-nat-district-overlay"
                  strokeWidth={Math.max(0.22, 0.35 * pinRadiusScale)}
                />
              )}

              {/* Coordinate Pins */}
              {showPins && (
                <g>
                  {pins.map((pin) => {
                    const isPicked = inspectedPin?.id === pin.id;
                    const rr = pin.r * pinRadiusScale;
                    return (
                      <g
                        key={pin.id}
                        data-pin="true"
                        className="viz-pin-group"
                        onMouseEnter={() => setHoveredPin(pin)}
                        onMouseLeave={() => setHoveredPin((prev) => (prev?.id === pin.id ? null : prev))}
                        onClick={(e) => {
                          e.stopPropagation();
                          setInspectedPin(pin);
                          if (pin.provinceSlug) setInspectedProv(pin.provinceSlug);
                        }}
                      >
                        {pin.pulse && (
                          <circle
                            cx={pin.x}
                            cy={pin.y}
                            r={rr * 1.9}
                            fill={pin.color}
                            opacity={0.28}
                            className="viz-pin-pulse"
                          />
                        )}
                        {pin.isModel && (
                          <circle
                            cx={pin.x}
                            cy={pin.y}
                            r={rr * 1.48}
                            fill="none"
                            stroke={pin.color}
                            strokeWidth={Math.max(0.6, 0.9 * pinRadiusScale)}
                            strokeDasharray={`${1.8 * pinRadiusScale} ${1.3 * pinRadiusScale}`}
                          />
                        )}
                        <circle
                          cx={pin.x}
                          cy={pin.y}
                          r={isPicked ? rr * 1.35 : rr}
                          fill={pin.color}
                          fillOpacity={pin.isModel ? 0.78 : 0.9}
                          stroke="#ffffff"
                          strokeWidth={Math.max(0.65, 1.15 * pinRadiusScale)}
                        />
                      </g>
                    );
                  })}
                </g>
              )}
            </svg>

            {/* Hover Tooltip (pointer-events: none, edge clamped) */}
            {(hoveredPin || hoveredProvInfo) && (
              <div
                className="viz-map-tooltip"
                style={{
                  left: Math.max(
                    8,
                    Math.min(pointerPos.x + 14, (svgWrapRef.current?.clientWidth || 320) - 246)
                  ),
                  top: Math.max(
                    8,
                    Math.min(pointerPos.y - 12, (svgWrapRef.current?.clientHeight || 360) - 88)
                  ),
                }}
              >
                {hoveredPin ? (
                  <>
                    <div className="viz-tt-title">{hoveredPin.label}</div>
                    <div className="viz-tt-val">{hoveredPin.sub}</div>
                    <div className="viz-tt-hint">คลิกเพื่อดูรายละเอียดหมุด</div>
                  </>
                ) : hoveredProvInfo ? (
                  <>
                    <div className="viz-tt-title">
                      {hoveredProvInfo.name_th}{' '}
                      <span className="viz-tt-sub">
                        ({hoveredProvInfo.region}
                        {hoveredProvInfo.district_count ? ` · ${hoveredProvInfo.district_count} อำเภอ` : ''})
                      </span>
                    </div>
                    <div className="viz-tt-val">
                      {provinceMetric[hoveredProvInfo.slug] !== null &&
                      provinceMetric[hoveredProvInfo.slug] !== undefined ? (
                        <>
                          {meta.short}:{' '}
                          {layer === 'pm25' && hoveredProvEnv?.pm25IsModel ? (
                            <span className="viz-model-badge viz-model-badge-inline">
                              ~{Number(provinceMetric[hoveredProvInfo.slug]).toLocaleString('th-TH', { maximumFractionDigits: 1 })}
                            </span>
                          ) : (
                            Number(provinceMetric[hoveredProvInfo.slug]).toLocaleString('th-TH', { maximumFractionDigits: 2 })
                          )}{' '}
                          {meta.unit}
                        </>
                      ) : (
                        'ไม่มีข้อมูลเลเยอร์นี้'
                      )}
                    </div>
                    <div className="viz-tt-hint">คลิกเพื่อขยายดูแผนที่ระดับอำเภอกลางจอ</div>
                  </>
                ) : null}
              </div>
            )}
          </div>

          {/* Non-overlapping Legend BELOW canvas with × close button */}
          {showLegend ? (
            <div className="viz-map-legend-bar">
              <div className="viz-legend-head-row">
                <div className="viz-legend-title">
                  {meta.label}
                  {showPins && pins.length > 0 && (
                    <span className="viz-legend-count"> · {pins.length.toLocaleString()} หมุด</span>
                  )}
                </div>
                <button
                  type="button"
                  className="viz-close-btn"
                  onClick={() => setShowLegend(false)}
                  aria-label="ปิดคำอธิบายสีแผนที่"
                  title="ซ่อนคำอธิบายสี"
                >
                  <X size={14} />
                </button>
              </div>
              <div className="viz-legend-items">
                {meta.legend.map((it) => (
                  <span key={it.label} className="viz-legend-item">
                    <span className="viz-legend-swatch" style={{ background: it.color }} />
                    {it.label}
                  </span>
                ))}
              </div>
              {layer === 'pm25' && (
                <div className="viz-legend-note">
                  <span className="viz-model-badge viz-model-badge-inline">~41.4</span>
                  <span>
                    ตัวเลขมีเครื่องหมาย ~ (กรอบประ) คือค่าประมาณโมเดล Open-Meteo สำหรับจังหวัดที่ไม่มีสถานีวัดจริง
                  </span>
                </div>
              )}
            </div>
          ) : null}

          <div className="viz-map-footer-bar">
            <span className="viz-svg-badge">SVG เวกเตอร์ 77 จังหวัด · ไร้ลายน้ำ</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="viz-map-hint">คลิกที่จังหวัดใดก็ได้เพื่อขยายดูระดับอำเภอ/ตำบลกลางจอ</span>
              {!showLegend && (
                <button
                  type="button"
                  className="viz-restore-pill"
                  onClick={() => setShowLegend(true)}
                >
                  <Info size={12} /> คำอธิบายสี
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Right Side Panel: Every card has a × close button + restore pills */}
        <aside className="viz-map-side">
          {hasHiddenSideCards && (
            <div className="viz-restore-bar">
              <span>การ์ดที่ปิดอยู่:</span>
              {!showSummaryCard && (
                <button type="button" className="viz-restore-pill" onClick={() => setShowSummaryCard(true)}>
                  + สรุปทั้งประเทศ
                </button>
              )}
              {!showTop5Card && (
                <button type="button" className="viz-restore-pill" onClick={() => setShowTop5Card(true)}>
                  + 5 อันดับสูงสุด
                </button>
              )}
            </div>
          )}

          {/* Headline Summary */}
          {showSummaryCard && (
            <div className="card viz-side-card">
              <div className="viz-side-head-row">
                <div className="viz-side-title">สรุปทั้งประเทศ · {meta.label}</div>
                <button
                  type="button"
                  className="viz-close-btn"
                  onClick={() => setShowSummaryCard(false)}
                  aria-label="ปิดการ์ดสรุปทั้งประเทศ"
                >
                  <X size={14} />
                </button>
              </div>
              <div className="viz-side-kpis">
                <div>
                  <div className="viz-mini-kpi">
                    {mapData?.totals?.egp_gps_projects ? mapData.totals.egp_gps_projects.toLocaleString() : '—'}
                  </div>
                  <div className="viz-mini-label">โครงการก่อสร้างมี GPS</div>
                </div>
                <div>
                  <div className="viz-mini-kpi">
                    {mapData?.totals?.egp_contract_mthb
                      ? `${Math.round(mapData.totals.egp_contract_mthb).toLocaleString()} ลบ.`
                      : '—'}
                  </div>
                  <div className="viz-mini-label">มูลค่าสัญญา e-GP</div>
                </div>
              </div>
              {layer === 'egp_construction' && (
                <p className="viz-note">
                  สีจังหวัดแสดงจำนวนโครงการก่อสร้างมีพิกัด GPS ทั้งหมด · หมุดสีฟ้า = สัญญามูลค่าสูงสุด / สีส้ม = e-bidding ผู้เสนอราคารายเดียว (เชิงสถิติ)
                </p>
              )}
            </div>
          )}

          {/* Clicked Pin Inspector */}
          {inspectedPin && (inspectedPin.construction || inspectedPin.earthquake || inspectedPin.env) && (
            <div className="card viz-side-card viz-inspector-pin">
              <div className="viz-side-head-row">
                <div className="viz-side-title">
                  <MapPin size={13} /> รายละเอียดหมุดพิกัด
                </div>
                <button
                  type="button"
                  className="viz-close-btn"
                  onClick={() => setInspectedPin(null)}
                  aria-label="ปิดรายละเอียดหมุดพิกัด"
                >
                  <X size={14} />
                </button>
              </div>
              {inspectedPin.construction && (
                <>
                  <div className="viz-insp-heading">{inspectedPin.construction.title}</div>
                  <div className="viz-insp-meta">
                    <span><strong>จังหวัด:</strong> {inspectedPin.construction.province_name}</span>
                    <span><strong>หน่วยงาน:</strong> {inspectedPin.construction.agency}</span>
                    <span><strong>คู่สัญญา:</strong> {inspectedPin.construction.contractor || '—'}</span>
                    <span>
                      <strong>มูลค่าสัญญา:</strong>{' '}
                      {inspectedPin.construction.value_thb
                        ? `${inspectedPin.construction.value_thb.toLocaleString('th-TH', { maximumFractionDigits: 0 })} บาท`
                        : '—'}
                    </span>
                    <span><strong>วิธี:</strong> {inspectedPin.construction.method || '—'}</span>
                    <span className="viz-coord-mono">
                      GPS: {inspectedPin.construction.lat}, {inspectedPin.construction.lon}
                    </span>
                  </div>
                </>
              )}
              {inspectedPin.earthquake && (
                <>
                  <div className="viz-insp-heading">
                    แผ่นดินไหว M{inspectedPin.earthquake.magnitude?.toFixed(1) ?? '—'} · {inspectedPin.earthquake.origin}
                  </div>
                  <div className="viz-insp-meta">
                    <span><strong>ระดับ:</strong> {inspectedPin.earthquake.level}</span>
                    <span><strong>ความลึก:</strong> {inspectedPin.earthquake.depth_km ?? '—'} กม.</span>
                    <span><strong>พื้นที่:</strong> {inspectedPin.earthquake.area}</span>
                    <span><strong>เวลาไทย:</strong> {inspectedPin.earthquake.datetime_th}</span>
                    {inspectedPin.earthquake.url && (
                      <a href={inspectedPin.earthquake.url} target="_blank" rel="noopener noreferrer" className="ai-inline-link">
                        ดูประกาศกรมอุตุนิยมวิทยา ↗
                      </a>
                    )}
                  </div>
                </>
              )}
              {inspectedPin.env && !inspectedPin.construction && !inspectedPin.earthquake && (
                <>
                  <div className="viz-insp-heading">{inspectedPin.label}</div>
                  <div className="viz-insp-meta">
                    <span>{inspectedPin.sub}</span>
                    {inspectedPin.env.district && (
                      <span><strong>อำเภอ/เขต:</strong> {inspectedPin.env.district}</span>
                    )}
                    {typeof inspectedPin.env.latitude === 'number' && (
                      <span className="viz-coord-mono">
                        GPS: {inspectedPin.env.latitude}, {inspectedPin.env.longitude}
                      </span>
                    )}
                  </div>
                </>
              )}
              {inspectedPin.provinceSlug && (
                <div className="viz-insp-actions" style={{ marginTop: 10 }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => openProvinceModal(inspectedPin.provinceSlug!)}
                  >
                    <Maximize2 size={12} /> ขยายดูระดับอำเภอ
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Clicked Province Inspector */}
          {inspectedProvInfo && (
            <div className="card viz-side-card viz-inspector-card">
              <div className="viz-insp-head">
                <div>
                  <div className="viz-insp-prov">{inspectedProvInfo.name_th}</div>
                  <div className="viz-tt-sub">
                    {inspectedProvInfo.name_en} · {inspectedProvInfo.region}
                    {inspectedProvInfo.district_count ? ` · ${inspectedProvInfo.district_count} อำเภอ` : ''}
                  </div>
                </div>
                <div className="viz-insp-head-right">
                  <span className="badge badge-teal">รหัส {inspectedProvInfo.code}</span>
                  <button
                    type="button"
                    className="viz-close-btn"
                    onClick={() => setInspectedProv(null)}
                    aria-label="ปิดการ์ดข้อมูลจังหวัด"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>

              <div className="viz-insp-stats">
                <div className="viz-insp-stat">
                  <span>PM2.5 {inspectedEnv?.pm25IsModel ? '(~ โมเดล)' : ''}</span>
                  <strong>
                    {inspectedEnv?.pm25 !== null && inspectedEnv?.pm25 !== undefined ? (
                      inspectedEnv.pm25IsModel ? (
                        <span className="viz-model-badge viz-model-badge-inline">~{inspectedEnv.pm25} µg/m³</span>
                      ) : (
                        `${inspectedEnv.pm25} µg/m³`
                      )
                    ) : (
                      '—'
                    )}
                  </strong>
                </div>
                <div className="viz-insp-stat">
                  <span>ไฟป่า 24ชม.</span>
                  <strong>{inspectedEnv ? `${inspectedEnv.hotspots} จุด` : '—'}</strong>
                </div>
                <div className="viz-insp-stat">
                  <span>มูลค่า e-GP</span>
                  <strong>
                    {inspectedSummary?.egp?.contract_mthb !== undefined
                      ? `${inspectedSummary.egp.contract_mthb.toLocaleString('th-TH', { maximumFractionDigits: 1 })} ลบ.`
                      : '—'}
                  </strong>
                </div>
                <div className="viz-insp-stat">
                  <span>ก่อสร้าง GPS</span>
                  <strong>
                    {inspectedSummary?.egp?.gps_projects !== undefined
                      ? `${inspectedSummary.egp.gps_projects.toLocaleString()} จุด`
                      : '—'}
                  </strong>
                </div>
                <div className="viz-insp-stat">
                  <span>ท่องเที่ยว 2568</span>
                  <strong>
                    {inspectedSummary?.tourism?.revenue_2568_mthb !== undefined
                      ? `${Math.round(inspectedSummary.tourism.revenue_2568_mthb).toLocaleString()} ลบ.`
                      : '—'}
                  </strong>
                </div>
                <div className="viz-insp-stat">
                  <span>งบระบุจังหวัด 2570</span>
                  <strong>
                    {inspectedSummary?.budget?.budget_2570_mthb !== null &&
                    inspectedSummary?.budget?.budget_2570_mthb !== undefined
                      ? `${Math.round(inspectedSummary.budget.budget_2570_mthb).toLocaleString()} ลบ.`
                      : '—'}
                  </strong>
                </div>
              </div>

              <div className="viz-insp-actions">
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => openProvinceModal(inspectedProvInfo.slug)}
                >
                  <Maximize2 size={13} /> ขยายดูระดับอำเภอ
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onSelectProvince(inspectedProvInfo.slug)}
                >
                  เลือกจังหวัดนี้
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onAddCompare(inspectedProvInfo.slug)}
                >
                  <GitCompareArrows size={13} /> เปรียบเทียบ
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    onAskAi(
                      `สรุปสถานการณ์ฝุ่น PM2.5 ไฟป่า จัดซื้อจัดจ้าง e-GP และท่องเที่ยวของจังหวัด${inspectedProvInfo.name_th}`
                    )
                  }
                >
                  <Bot size={13} /> ถาม AI
                </button>
              </div>
            </div>
          )}

          {/* Top 5 Leaderboard */}
          {showTop5Card && (
            <div className="card viz-side-card">
              <div className="viz-side-head-row">
                <div className="viz-side-title">5 อันดับสูงสุด · {meta.short}</div>
                <button
                  type="button"
                  className="viz-close-btn"
                  onClick={() => setShowTop5Card(false)}
                  aria-label="ปิดการ์ด 5 อันดับสูงสุด"
                >
                  <X size={14} />
                </button>
              </div>
              <div className="viz-rank-list">
                {top5.length === 0 ? (
                  <div className="viz-note">ยังไม่มีข้อมูลสำหรับเลเยอร์นี้</div>
                ) : (
                  top5.map((item, idx) => (
                    <button
                      key={item.key}
                      type="button"
                      className="viz-rank-item"
                      onClick={item.onClick}
                    >
                      <span className="viz-rank-num">{idx + 1}</span>
                      <span className="viz-rank-label">{item.label}</span>
                      <strong className={`viz-rank-val ${item.isModel ? 'viz-model-badge viz-model-badge-inline' : ''}`}>
                        {item.value}
                      </strong>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* Centered Expanded Province Detail Modal (District + Subdistrict SVG) */}
      {modalProvInfo && (
        <ProvinceDetailModal
          province={modalProvInfo}
          initialLayer={layer}
          selectedProvince={selectedProvince}
          mapData={mapData}
          envReadings={envReadings}
          provinceEnv={envByProvince[modalProvInfo.slug] || null}
          onClose={() => setModalProvSlug(null)}
          onSelectProvince={onSelectProvince}
          onAddCompare={onAddCompare}
          onAskAi={onAskAi}
        />
      )}
    </div>
  );
}
