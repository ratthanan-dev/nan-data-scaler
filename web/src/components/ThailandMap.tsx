import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  Building2,
  Droplets,
  Flame,
  GitCompareArrows,
  Landmark,
  MapPin,
  Minus,
  Plus,
  RotateCcw,
  Wind,
} from 'lucide-react';
import mapDataRaw from '../data/thailandMapPaths.json';
import type { AnalyticsMapResponse, ConstructionPin, EarthquakePin, EnvReading } from '../api';

export type MapLayerKey =
  | 'pm25'
  | 'egp_value'
  | 'egp_construction'
  | 'hotspot'
  | 'earthquake'
  | 'dam';

interface MapProvincePath {
  slug: string;
  code: string;
  name_th: string;
  name_en: string;
  region: string;
  cx: number;
  cy: number;
  d: string;
}

interface MapDataset {
  viewBox: { width: number; height: number };
  projection: {
    minLon: number;
    maxLon: number;
    minLat: number;
    maxLat: number;
    cosLat: number;
    scale: number;
    offsetX: number;
    offsetY: number;
  };
  provinces: MapProvincePath[];
}

const MAP_DATA = mapDataRaw as MapDataset;

export function projectLatLon(lat: number, lon: number): [number, number] {
  const { minLon, maxLat, cosLat, scale, offsetX, offsetY } = MAP_DATA.projection;
  return [
    offsetX + (lon - minLon) * cosLat * scale,
    offsetY + (maxLat - lat) * scale,
  ];
}

const REGION_PRESETS: Array<{ id: string; label: string; vb: [number, number, number, number] }> = [
  { id: 'all', label: 'ทั่วไทย', vb: [0, 0, 580, 1000] },
  { id: 'north', label: 'เหนือ', vb: [10, 0, 310, 360] },
  { id: 'central', label: 'กลาง', vb: [85, 290, 270, 320] },
  { id: 'isan', label: 'อีสาน', vb: [220, 130, 355, 340] },
  { id: 'east', label: 'ตะวันออก', vb: [220, 420, 250, 210] },
  { id: 'south', label: 'ใต้', vb: [30, 540, 310, 460] },
];

const LAYER_META: Record<
  MapLayerKey,
  {
    label: string;
    short: string;
    unit: string;
    icon: React.ComponentType<{ size?: number }>;
    legend: Array<{ color: string; label: string }>;
  }
> = {
  pm25: {
    label: 'ฝุ่น PM2.5',
    short: 'PM2.5',
    unit: 'µg/m³',
    icon: Wind,
    legend: [
      { color: '#1b9e77', label: '≤15 ดีมาก' },
      { color: '#66c2a5', label: '15–25 ดี' },
      { color: '#f5b041', label: '25–37.5 ปานกลาง' },
      { color: '#e67e22', label: '37.5–75 เริ่มกระทบ' },
      { color: '#c0392b', label: '>75 มีผลกระทบ' },
    ],
  },
  egp_value: {
    label: 'มูลค่า e-GP',
    short: 'e-GP',
    unit: 'ล้านบาท',
    icon: Landmark,
    legend: [
      { color: '#d4ece2', label: '<200' },
      { color: '#8ccbb4', label: '200–500' },
      { color: '#45a385', label: '500–1,000' },
      { color: '#1d755a', label: '1,000–3,000' },
      { color: '#0d4735', label: '>3,000 ลบ.' },
    ],
  },
  egp_construction: {
    label: 'โครงการก่อสร้าง GPS',
    short: 'ก่อสร้าง',
    unit: 'โครงการ',
    icon: Building2,
    legend: [
      { color: '#e8edf5', label: '<20' },
      { color: '#b4cbe5', label: '20–50' },
      { color: '#6d98c9', label: '50–100' },
      { color: '#33669f', label: '100–200' },
      { color: '#183d6b', label: '>200 จุด' },
    ],
  },
  hotspot: {
    label: 'จุดความร้อนไฟป่า',
    short: 'ไฟป่า',
    unit: 'จุด/24ชม.',
    icon: Flame,
    legend: [
      { color: '#e6ede9', label: '0 ปกติ' },
      { color: '#fde3a7', label: '1–10' },
      { color: '#f59f45', label: '11–30' },
      { color: '#d9532f', label: '31–60' },
      { color: '#8c1d18', label: '>60 จุด' },
    ],
  },
  earthquake: {
    label: 'แผ่นดินไหว TMD',
    short: 'แผ่นดินไหว',
    unit: 'M',
    icon: Activity,
    legend: [
      { color: '#f5b041', label: 'M < 2.5 เบา' },
      { color: '#e67e22', label: 'M 2.5–3.4 เล็กน้อย' },
      { color: '#c0392b', label: 'M 3.5–4.9 ปานกลาง' },
      { color: '#7b1113', label: 'M ≥ 5.0 รุนแรง' },
    ],
  },
  dam: {
    label: 'เขื่อนหลัก สสน.',
    short: 'เขื่อน',
    unit: '% ความจุ',
    icon: Droplets,
    legend: [
      { color: '#d97706', label: '<30% น้ำน้อย' },
      { color: '#eab308', label: '30–50% ปานกลาง' },
      { color: '#0d9488', label: '50–80% ปกติ' },
      { color: '#1d4ed8', label: '≥80% น้ำมาก' },
    ],
  },
};

function colorForValue(layer: MapLayerKey, val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) {
    return 'var(--map-empty)';
  }
  switch (layer) {
    case 'pm25':
      if (val > 75) return '#c0392b';
      if (val > 37.5) return '#e67e22';
      if (val > 25) return '#f5b041';
      if (val > 15) return '#66c2a5';
      return '#1b9e77';
    case 'egp_value':
      if (val >= 3000) return '#0d4735';
      if (val >= 1000) return '#1d755a';
      if (val >= 500) return '#45a385';
      if (val >= 200) return '#8ccbb4';
      return '#d4ece2';
    case 'egp_construction':
      if (val >= 200) return '#183d6b';
      if (val >= 100) return '#33669f';
      if (val >= 50) return '#6d98c9';
      if (val >= 20) return '#b4cbe5';
      return '#e8edf5';
    case 'hotspot':
      if (val > 60) return '#8c1d18';
      if (val > 30) return '#d9532f';
      if (val > 10) return '#f59f45';
      if (val > 0) return '#fde3a7';
      return '#e6ede9';
    case 'dam':
      if (val >= 80) return '#1d4ed8';
      if (val >= 50) return '#0d9488';
      if (val >= 30) return '#eab308';
      return '#d97706';
    default:
      return 'var(--map-base)';
  }
}

function colorForQuake(mag: number | null): string {
  const m = mag ?? 0;
  if (m >= 5.0) return '#7b1113';
  if (m >= 3.5) return '#c0392b';
  if (m >= 2.5) return '#e67e22';
  return '#f5b041';
}

interface PinItem {
  id: string;
  x: number;
  y: number;
  r: number;
  color: string;
  pulse?: boolean;
  label: string;
  sub: string;
  provinceSlug?: string;
  rawType: 'pm25' | 'egp' | 'hotspot' | 'earthquake' | 'dam';
  construction?: ConstructionPin;
  earthquake?: EarthquakePin;
  env?: EnvReading;
}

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
  const [hoveredProv, setHoveredProv] = useState<string | null>(null);
  const [hoveredPin, setHoveredPin] = useState<PinItem | null>(null);
  const [inspectedProv, setInspectedProv] = useState<string | null>(
    selectedProvince !== 'all' ? selectedProvince : null
  );
  const [inspectedPin, setInspectedPin] = useState<PinItem | null>(null);
  const [pointerPos, setPointerPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{ x: number; y: number; vb: [number, number, number, number] } | null>(null);
  const svgWrapRef = useRef<HTMLDivElement | null>(null);

  // Aggregate environmental readings per province
  const envByProvince = useMemo(() => {
    const out: Record<
      string,
      { pm25: number | null; pm25Status: string; hotspots: number; damPct: number | null; damCount: number }
    > = {};
    const damSums: Record<string, { sum: number; count: number }> = {};

    for (const r of envReadings) {
      const slug = r.province_slug;
      if (!out[slug]) out[slug] = { pm25: null, pm25Status: '', hotspots: 0, damPct: null, damCount: 0 };
      if (
        (r.metric_type === 'air_quality' || r.metric_type === 'air_quality_model') &&
        typeof r.primary_value === 'number'
      ) {
        if (out[slug].pm25 === null || r.primary_value > out[slug].pm25!) {
          out[slug].pm25 = r.primary_value;
          out[slug].pm25Status = r.status_label;
        }
      } else if (r.metric_type === 'hotspot') {
        out[slug].hotspots += Number(r.primary_value) || 0;
      } else if (r.metric_type === 'dam_storage' && typeof r.primary_value === 'number') {
        if (!damSums[slug]) damSums[slug] = { sum: 0, count: 0 };
        damSums[slug].sum += r.primary_value;
        damSums[slug].count += 1;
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
        items.push({
          id: r.id,
          x,
          y,
          r: r.metric_type === 'air_quality' ? 4.4 : 3.2,
          color: colorForValue('pm25', r.primary_value),
          label: `${r.station_name}`,
          sub: `${r.primary_value ?? '—'} µg/m³ · ${r.status_label}`,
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
          sub: eq.datetime_th,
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
      }))
      .filter((x): x is { slug: string; name: string; val: number } => typeof x.val === 'number' && Number.isFinite(x.val))
      .sort((a, b) => b.val - a.val)
      .slice(0, 5);

    return list.map((x) => ({
      key: x.slug,
      label: x.name,
      value: `${x.val.toLocaleString('th-TH', { maximumFractionDigits: layer === 'pm25' || layer === 'dam' ? 1 : 0 })} ${LAYER_META[layer].unit}`,
      sub: '',
      onClick: () => {
        setInspectedProv(x.slug);
        setInspectedPin(null);
      },
    }));
  }, [layer, provinceMetric, mapData]);

  const zoomBy = (factor: number) => {
    setViewBox(([x, y, w, h]) => {
      const nw = Math.max(120, Math.min(900, w * factor));
      const nh = Math.max(200, Math.min(1300, h * factor));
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
    dragRef.current = { x: e.clientX, y: e.clientY, vb: viewBox };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (svgWrapRef.current) {
      const rect = svgWrapRef.current.getBoundingClientRect();
      setPointerPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    }
    if (!dragRef.current || !svgWrapRef.current) return;
    const rect = svgWrapRef.current.getBoundingClientRect();
    const dx = ((e.clientX - dragRef.current.x) / rect.width) * dragRef.current.vb[2];
    const dy = ((e.clientY - dragRef.current.y) / rect.height) * dragRef.current.vb[3];
    if (Math.abs(e.clientX - dragRef.current.x) + Math.abs(e.clientY - dragRef.current.y) < 3) return;
    setViewBox([dragRef.current.vb[0] - dx, dragRef.current.vb[1] - dy, dragRef.current.vb[2], dragRef.current.vb[3]]);
  };

  const handlePointerUp = () => {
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

  const pinRadiusScale = Math.max(0.45, Math.min(1.1, viewBox[2] / 580));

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

      {/* Main Grid: Map Canvas + Side Panel */}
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
              aria-label={`แผนที่ประเทศไทย 77 จังหวัด แสดงเลเยอร์${meta.label}`}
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
                      strokeWidth={(isSel ? 2.2 : isHover ? 1.5 : 0.7) * pinRadiusScale}
                      className="viz-prov-path"
                      onMouseEnter={() => setHoveredProv(p.slug)}
                      onMouseLeave={() => setHoveredProv((prev) => (prev === p.slug ? null : prev))}
                      onClick={() => {
                        setInspectedProv(p.slug);
                        setInspectedPin(null);
                      }}
                    />
                  );
                })}
              </g>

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
                        <circle
                          cx={pin.x}
                          cy={pin.y}
                          r={isPicked ? rr * 1.35 : rr}
                          fill={pin.color}
                          fillOpacity={0.88}
                          stroke="#ffffff"
                          strokeWidth={Math.max(0.7, 1.2 * pinRadiusScale)}
                        />
                      </g>
                    );
                  })}
                </g>
              )}
            </svg>

            {/* Hover Tooltip */}
            {(hoveredPin || hoveredProvInfo) && (
              <div
                className="viz-map-tooltip"
                style={{
                  left: Math.min(pointerPos.x + 14, (svgWrapRef.current?.clientWidth || 320) - 210),
                  top: Math.max(10, pointerPos.y - 12),
                }}
              >
                {hoveredPin ? (
                  <>
                    <div className="viz-tt-title">{hoveredPin.label}</div>
                    <div className="viz-tt-val">{hoveredPin.sub}</div>
                  </>
                ) : hoveredProvInfo ? (
                  <>
                    <div className="viz-tt-title">
                      {hoveredProvInfo.name_th} <span className="viz-tt-sub">({hoveredProvInfo.region})</span>
                    </div>
                    <div className="viz-tt-val">
                      {provinceMetric[hoveredProvInfo.slug] !== null && provinceMetric[hoveredProvInfo.slug] !== undefined
                        ? `${meta.short}: ${Number(provinceMetric[hoveredProvInfo.slug]).toLocaleString('th-TH', { maximumFractionDigits: 2 })} ${meta.unit}`
                        : `คลิกเพื่อดูข้อมูลจังหวัด`}
                    </div>
                  </>
                ) : null}
              </div>
            )}

            {/* Legend */}
            <div className="viz-map-legend">
              <div className="viz-legend-title">
                {meta.label}
                {showPins && pins.length > 0 && (
                  <span className="viz-legend-count"> · {pins.length.toLocaleString()} หมุด</span>
                )}
              </div>
              <div className="viz-legend-items">
                {meta.legend.map((it) => (
                  <span key={it.label} className="viz-legend-item">
                    <span className="viz-legend-swatch" style={{ background: it.color }} />
                    {it.label}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Right Side Panel: KPI + Inspector + Top 5 */}
        <aside className="viz-map-side">
          {/* Headline Summary */}
          <div className="card viz-side-card">
            <div className="viz-side-title">สรุปทั้งประเทศ · {meta.label}</div>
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

          {/* Clicked Pin Inspector */}
          {inspectedPin && (inspectedPin.construction || inspectedPin.earthquake) && (
            <div className="card viz-side-card viz-inspector-pin">
              <div className="viz-side-title">
                <MapPin size={13} /> รายละเอียดหมุดพิกัด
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
                  </div>
                </div>
                <span className="badge badge-teal">รหัส {inspectedProvInfo.code}</span>
              </div>

              <div className="viz-insp-stats">
                <div className="viz-insp-stat">
                  <span>PM2.5</span>
                  <strong>{inspectedEnv?.pm25 !== null && inspectedEnv?.pm25 !== undefined ? `${inspectedEnv.pm25} µg/m³` : '—'}</strong>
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
                    {inspectedSummary?.budget?.budget_2570_mthb !== null && inspectedSummary?.budget?.budget_2570_mthb !== undefined
                      ? `${Math.round(inspectedSummary.budget.budget_2570_mthb).toLocaleString()} ลบ.`
                      : '—'}
                  </strong>
                </div>
              </div>

              <div className="viz-insp-actions">
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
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
                    onAskAi(`สรุปสถานการณ์ฝุ่น PM2.5 ไฟป่า จัดซื้อจัดจ้าง e-GP และท่องเที่ยวของจังหวัด${inspectedProvInfo.name_th}`)
                  }
                >
                  <Bot size={13} /> ถาม AI
                </button>
              </div>
            </div>
          )}

          {/* Top 5 Leaderboard */}
          <div className="card viz-side-card">
            <div className="viz-side-title">5 อันดับสูงสุด · {meta.short}</div>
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
                    <strong className="viz-rank-val">{item.value}</strong>
                  </button>
                ))
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
