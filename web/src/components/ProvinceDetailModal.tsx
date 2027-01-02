import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Check,
  GitCompareArrows,
  Info,
  Layers,
  MapPin,
  Minus,
  Plus,
  RotateCcw,
  Search,
  Tag,
  X,
} from 'lucide-react';
import type { AnalyticsMapResponse, EnvReading } from '../api';
import {
  LAYER_META,
  colorForArea,
  colorForDistrictCount,
  colorForQuake,
  colorForValue,
  findDistrictCodeForPoint,
  loadProvinceDistrictMap,
  loadProvinceSubdistrictMap,
  projectWith,
  type DistrictFeature,
  type MapLayerKey,
  type MapProvincePath,
  type ModalLayerKey,
  type PinItem,
  type ProvinceDistrictMapData,
  type ProvinceEnvAgg,
  type ProvinceSubdistrictMapData,
  type Ring2D,
} from './mapTypes';

const AREA_LEGEND = [
  { color: '#b9dfd1', label: 'ขนาดเล็ก' },
  { color: '#78bfa6', label: 'ค่อนข้างเล็ก' },
  { color: '#3d997b', label: 'ปานกลาง' },
  { color: '#1d755a', label: 'ขนาดใหญ่' },
  { color: '#14533c', label: 'ใหญ่ที่สุด' },
];

interface ProvinceDetailModalProps {
  province: MapProvincePath;
  initialLayer: MapLayerKey;
  selectedProvince: string;
  mapData: AnalyticsMapResponse | null;
  envReadings: EnvReading[];
  provinceEnv: ProvinceEnvAgg | null;
  onClose: () => void;
  onSelectProvince: (slug: string) => void;
  onAddCompare: (slug: string) => void;
  onAskAi: (prompt: string) => void;
}

export function ProvinceDetailModal({
  province,
  initialLayer,
  selectedProvince,
  mapData,
  envReadings,
  provinceEnv,
  onClose,
  onSelectProvince,
  onAddCompare,
  onAskAi,
}: ProvinceDetailModalProps) {
  const [modalLayer, setModalLayer] = useState<ModalLayerKey>(initialLayer);
  const [districtMap, setDistrictMap] = useState<ProvinceDistrictMapData | null>(null);
  const [loadingMap, setLoadingMap] = useState(true);
  const [mapError, setMapError] = useState('');

  const [showSubdistricts, setShowSubdistricts] = useState(false);
  const [subdistrictMap, setSubdistrictMap] = useState<ProvinceSubdistrictMapData | null>(null);
  const [loadingSubs, setLoadingSubs] = useState(false);

  const [showLabels, setShowLabels] = useState(true);
  const [showLegend, setShowLegend] = useState(true);
  const [showKpis, setShowKpis] = useState(true);

  const [viewBox, setViewBox] = useState<[number, number, number, number]>([0, 0, 820, 680]);
  const [hoveredDistCode, setHoveredDistCode] = useState<string | null>(null);
  const [hoveredSubCode, setHoveredSubCode] = useState<string | null>(null);
  const [hoveredPin, setHoveredPin] = useState<PinItem | null>(null);

  const [selectedDistCode, setSelectedDistCode] = useState<string | null>(null);
  const [selectedSubCode, setSelectedSubCode] = useState<string | null>(null);
  const [selectedPin, setSelectedPin] = useState<PinItem | null>(null);
  const [distQuery, setDistQuery] = useState('');

  const [pointerPos, setPointerPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const svgWrapRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    x: number;
    y: number;
    vb: [number, number, number, number];
    pointerId: number;
    captured: boolean;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const ringsCacheRef = useRef<Map<string, Ring2D[]>>(new Map());

  const isBkk = province.slug === 'bangkok';
  const distPrefix = isBkk ? 'เขต' : 'อ.';
  const distWord = isBkk ? 'เขต' : 'อำเภอ';
  const subPrefix = isBkk ? 'แขวง' : 'ต.';
  const subWord = isBkk ? 'แขวง' : 'ตำบล';

  // Lock body scroll & handle Escape key
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  // Load high-resolution district polygons for the clicked province
  useEffect(() => {
    let cancelled = false;
    setLoadingMap(true);
    setMapError('');
    setDistrictMap(null);
    setSubdistrictMap(null);
    setShowSubdistricts(false);
    setSelectedDistCode(null);
    setSelectedSubCode(null);
    setSelectedPin(null);
    setDistQuery('');
    ringsCacheRef.current.clear();

    loadProvinceDistrictMap(province.slug)
      .then((data) => {
        if (cancelled) return;
        setDistrictMap(data);
        setViewBox([0, 0, data.viewBox.width, data.viewBox.height]);
      })
      .catch((err) => {
        if (cancelled) return;
        setMapError(err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลแผนที่อำเภอได้');
      })
      .finally(() => {
        if (!cancelled) setLoadingMap(false);
      });

    return () => {
      cancelled = true;
    };
  }, [province.slug]);

  // Lazy-load subdistrict boundary overlay when toggled ON
  useEffect(() => {
    if (!showSubdistricts || subdistrictMap) return;
    let cancelled = false;
    setLoadingSubs(true);
    loadProvinceSubdistrictMap(province.slug)
      .then((data) => {
        if (!cancelled) setSubdistrictMap(data);
      })
      .catch(() => {
        if (!cancelled) setShowSubdistricts(false);
      })
      .finally(() => {
        if (!cancelled) setLoadingSubs(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showSubdistricts, subdistrictMap, province.slug]);

  const baseW = districtMap?.viewBox.width || 820;
  const baseH = districtMap?.viewBox.height || 680;
  const zoomRatio = viewBox[2] / baseW;

  const provSummary = mapData?.provinces_summary?.[province.slug] || null;
  const provEnvRows = useMemo(
    () => envReadings.filter((r) => r.province_slug === province.slug),
    [envReadings, province.slug]
  );

  // Project ALL province pins & assign each pin to an exact district via hint + ray casting
  const { allPins, pinsByDistrict, districtAgg } = useMemo(() => {
    const items: PinItem[] = [];
    const byDist: Record<string, PinItem[]> = {};
    const agg: Record<
      string,
      {
        pm25: number | null;
        pm25IsModel: boolean;
        hotspotCount: number;
        egpCount: number;
        damSum: number;
        damCount: number;
        waterCount: number;
        rainCount: number;
      }
    > = {};

    if (!districtMap) {
      return { allPins: items, pinsByDistrict: byDist, districtAgg: agg };
    }

    const proj = districtMap.projection;
    const ensureAgg = (code: string) => {
      if (!agg[code]) {
        agg[code] = {
          pm25: null,
          pm25IsModel: false,
          hotspotCount: 0,
          egpCount: 0,
          damSum: 0,
          damCount: 0,
          waterCount: 0,
          rainCount: 0,
        };
      }
      return agg[code];
    };

    const assignPin = (pin: PinItem, strictInside = false) => {
      const code = findDistrictCodeForPoint(
        pin.x,
        pin.y,
        districtMap.districts,
        ringsCacheRef.current,
        pin.districtHint
      );
      if (strictInside && !code) return;
      const taggedPin = { ...pin, districtHint: code || pin.districtHint };
      items.push(taggedPin);
      if (code) {
        if (!byDist[code]) byDist[code] = [];
        byDist[code].push(taggedPin);
        const a = ensureAgg(code);
        if (pin.rawType === 'pm25' && typeof pin.env?.primary_value === 'number') {
          if (a.pm25 === null || pin.env.primary_value > a.pm25) {
            a.pm25 = pin.env.primary_value;
            a.pm25IsModel = Boolean(pin.isModel);
          }
        } else if (pin.rawType === 'hotspot') {
          a.hotspotCount += 1;
        } else if (pin.rawType === 'egp') {
          a.egpCount += 1;
        } else if (pin.rawType === 'dam' && typeof pin.env?.primary_value === 'number') {
          a.damSum += pin.env.primary_value;
          a.damCount += 1;
        } else if (pin.rawType === 'water') {
          a.waterCount += 1;
        } else if (pin.rawType === 'rain') {
          a.rainCount += 1;
        }
      }
    };

    // Environmental readings
    for (const r of provEnvRows) {
      if (r.metric_type === 'hotspot') {
        const pts = r.metrics?.sample_hotspots;
        if (Array.isArray(pts)) {
          for (let i = 0; i < pts.length; i++) {
            const pt = pts[i] as { lat?: number; lon?: number; frp?: number; confidence?: string };
            if (typeof pt.lat !== 'number' || typeof pt.lon !== 'number') continue;
            const [x, y] = projectWith(proj, pt.lat, pt.lon);
            const frp = Number(pt.frp) || 0;
            assignPin({
              id: `${r.id}-pt-${i}`,
              x,
              y,
              r: Math.max(3.8, Math.min(8.5, 3.2 + Math.sqrt(frp) * 0.65)),
              color: frp >= 20 ? '#991b1b' : '#ea580c',
              label: `จุดความร้อนไฟป่า`,
              sub: `FRP ${frp.toFixed(1)} MW · ความเชื่อมั่น ${pt.confidence || 'nominal'}`,
              provinceSlug: province.slug,
              rawType: 'hotspot',
              env: r,
            });
          }
        }
        continue;
      }

      if (typeof r.latitude !== 'number' || typeof r.longitude !== 'number') continue;
      const [x, y] = projectWith(proj, r.latitude, r.longitude);

      if (r.metric_type === 'air_quality' || r.metric_type === 'air_quality_model') {
        const isModel = r.metric_type === 'air_quality_model';
        assignPin({
          id: r.id,
          x,
          y,
          r: isModel ? 6.5 : 7.5,
          color: colorForValue('pm25', r.primary_value),
          isModel,
          label: `${isModel ? '~ ' : ''}${r.station_name}`,
          sub: `${isModel ? 'ค่าประมาณโมเดล Open-Meteo: ~' : 'PM2.5: '}${r.primary_value ?? '—'} µg/m³ · ${r.status_label}`,
          provinceSlug: province.slug,
          districtHint: r.district,
          rawType: 'pm25',
          env: r,
        });
      } else if (r.metric_type === 'dam_storage') {
        assignPin({
          id: r.id,
          x,
          y,
          r: 8.5,
          color: colorForValue('dam', r.primary_value),
          label: r.station_name,
          sub: `${r.primary_value ?? '—'}% ความจุ · ${r.status_label}`,
          provinceSlug: province.slug,
          districtHint: r.district,
          rawType: 'dam',
          env: r,
        });
      } else if (r.metric_type === 'water_level') {
        assignPin({
          id: r.id,
          x,
          y,
          r: 4.5,
          color: '#0d9488',
          label: r.station_name,
          sub: `ระดับน้ำ ${r.primary_value ?? '—'} ${r.primary_unit} · ${r.status_label}`,
          provinceSlug: province.slug,
          districtHint: r.district,
          rawType: 'water',
          env: r,
        });
      } else if (r.metric_type === 'rainfall') {
        assignPin({
          id: r.id,
          x,
          y,
          r: 4.2,
          color: '#0284c7',
          label: r.station_name,
          sub: `ฝน 24 ชม. ${r.primary_value ?? 0} ${r.primary_unit} · ${r.status_label}`,
          provinceSlug: province.slug,
          districtHint: r.district,
          rawType: 'rain',
          env: r,
        });
      }
    }

    // e-GP Construction GPS pins for this province
    for (const pin of mapData?.construction_pins || []) {
      if (pin.province_slug !== province.slug) continue;
      const [x, y] = projectWith(proj, pin.lat, pin.lon);
      const valM = pin.value_thb ? pin.value_thb / 1_000_000 : 0;
      assignPin({
        id: pin.id,
        x,
        y,
        r: Math.max(5.0, Math.min(11, 4.2 + Math.sqrt(Math.max(valM, 1)) * 0.45)),
        color: pin.single_bidder ? '#d97706' : '#2563eb',
        label: pin.title || pin.agency,
        sub: `${valM.toLocaleString('th-TH', { maximumFractionDigits: 2 })} ล้านบาท · ${pin.method || 'e-GP'}`,
        provinceSlug: pin.province_slug,
        rawType: 'egp',
        construction: pin,
      });
    }

    // TMD Earthquakes inside this province boundary (with slight margin)
    for (const eq of mapData?.earthquake_pins || []) {
      if (
        eq.lat < proj.minLat - 0.1 ||
        eq.lat > proj.maxLat + 0.1 ||
        eq.lon < proj.minLon - 0.1 ||
        eq.lon > proj.maxLon + 0.1
      ) {
        continue;
      }
      const [x, y] = projectWith(proj, eq.lat, eq.lon);
      const mag = eq.magnitude ?? 1;
      assignPin(
        {
          id: eq.id,
          x,
          y,
          r: Math.max(5.5, Math.min(14, mag * 2.6)),
          color: colorForQuake(mag),
          pulse: mag >= 3.0,
          label: `M${mag.toFixed(1)} · ${eq.origin}`,
          sub: `${eq.level} · ลึก ${eq.depth_km ?? '—'} กม. · ${eq.datetime_th}`,
          provinceSlug: province.slug,
          rawType: 'earthquake',
          earthquake: eq,
        },
        true
      );
    }

    return { allPins: items, pinsByDistrict: byDist, districtAgg: agg };
  }, [districtMap, provEnvRows, mapData, province.slug]);

  // Pins filtered for active modal layer
  const visiblePins = useMemo(() => {
    switch (modalLayer) {
      case 'pm25':
        return allPins.filter((p) => p.rawType === 'pm25');
      case 'egp_construction':
        return allPins.filter((p) => p.rawType === 'egp');
      case 'hotspot':
        return allPins.filter((p) => p.rawType === 'hotspot');
      case 'earthquake':
        return allPins.filter((p) => p.rawType === 'earthquake');
      case 'dam':
        return allPins.filter((p) => p.rawType === 'dam' || p.rawType === 'water' || p.rawType === 'rain');
      case 'egp_value':
        return allPins.filter((p) => p.rawType === 'egp');
      default:
        return allPins.filter((p) => p.rawType === 'pm25' || p.rawType === 'dam' || p.rawType === 'egp');
    }
  }, [allPins, modalLayer]);

  const maxDistrictArea = useMemo(() => {
    if (!districtMap) return 1;
    return Math.max(1, ...districtMap.districts.map((d) => d.area_sqkm || 0));
  }, [districtMap]);

  const districtFill = (d: DistrictFeature): string => {
    const a = districtAgg[d.code];
    switch (modalLayer) {
      case 'pm25':
        if (a && a.pm25 !== null) return colorForValue('pm25', a.pm25);
        return 'var(--map-base)';
      case 'hotspot':
        return colorForDistrictCount('hotspot', a?.hotspotCount || 0);
      case 'egp_construction':
      case 'egp_value':
        return colorForDistrictCount('egp_construction', a?.egpCount || 0);
      case 'dam':
        if (a && a.damCount > 0) return colorForValue('dam', a.damSum / a.damCount);
        return 'var(--map-base)';
      case 'area':
      case 'earthquake':
      default:
        return colorForArea(d.area_sqkm, maxDistrictArea);
    }
  };

  const filteredDistricts = useMemo(() => {
    if (!districtMap) return [];
    const q = distQuery.trim().toLowerCase();
    if (!q) return districtMap.districts;
    return districtMap.districts.filter(
      (d) =>
        d.name_th.toLowerCase().includes(q) ||
        d.name_en.toLowerCase().includes(q) ||
        d.code.includes(q) ||
        d.postcodes.some((pc) => pc.includes(q)) ||
        d.subdistricts.some((s) => s.name_th.toLowerCase().includes(q) || s.postcode.includes(q))
    );
  }, [districtMap, distQuery]);

  const selectedDistrict = useMemo(
    () => districtMap?.districts.find((d) => d.code === selectedDistCode) || null,
    [districtMap, selectedDistCode]
  );

  const hoveredDistrict = useMemo(
    () => districtMap?.districts.find((d) => d.code === hoveredDistCode) || null,
    [districtMap, hoveredDistCode]
  );

  const hoveredSub = useMemo(
    () => subdistrictMap?.subdistricts.find((s) => s.code === hoveredSubCode) || null,
    [subdistrictMap, hoveredSubCode]
  );

  const zoomToDistrict = (d: DistrictFeature) => {
    setSelectedDistCode(d.code);
    setSelectedSubCode(null);
    if (!d.bbox) return;
    const [x1, y1, x2, y2] = d.bbox;
    const w = x2 - x1;
    const h = y2 - y1;
    const padX = Math.max(48, w * 0.65);
    const padY = Math.max(40, h * 0.65);
    let tw = w + padX * 2;
    let th = h + padY * 2;
    const targetAspect = baseW / baseH;
    if (tw / th < targetAspect) tw = th * targetAspect;
    else th = tw / targetAspect;
    tw = Math.min(baseW, Math.max(120, tw));
    th = Math.min(baseH, Math.max(100, th));
    const cx = (x1 + x2) / 2;
    const cy = (y1 + y2) / 2;
    setViewBox([cx - tw / 2, cy - th / 2, tw, th]);
  };

  const resetZoom = () => {
    setViewBox([0, 0, baseW, baseH]);
  };

  const zoomBy = (factor: number) => {
    setViewBox(([x, y, w, h]) => {
      const nw = Math.max(90, Math.min(baseW * 1.15, w * factor));
      const nh = Math.max(75, Math.min(baseH * 1.15, h * factor));
      const cx = x + w / 2;
      const cy = y + h / 2;
      return [cx - nw / 2, cy - nh / 2, nw, nh];
    });
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    zoomBy(e.deltaY > 0 ? 1.18 : 0.84);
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
      moved: false,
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
    dragRef.current.moved = true;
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

  const selectedDistPins = selectedDistCode ? pinsByDistrict[selectedDistCode] || [] : [];
  const selectedDistEnvRows = useMemo(() => {
    if (!selectedDistrict) return [];
    const pinEnvIds = new Set(selectedDistPins.map((p) => p.env?.id).filter(Boolean));
    return provEnvRows.filter(
      (r) =>
        pinEnvIds.has(r.id) ||
        (r.district &&
          r.district.replace(/^(?:อำเภอ|อ\.|เขต)\s*/, '').trim() === selectedDistrict.name_th)
    );
  }, [selectedDistrict, selectedDistPins, provEnvRows]);

  const pinScale = Math.max(0.32, Math.min(1.05, zoomRatio));
  const strokeScale = Math.max(0.28, Math.min(1.0, zoomRatio));

  const legendItems =
    modalLayer === 'area'
      ? AREA_LEGEND
      : modalLayer === 'hotspot'
        ? [
            { color: 'var(--map-base)', label: '0 จุด' },
            { color: '#fde3a7', label: '1 จุด' },
            { color: '#f59f45', label: '2–4' },
            { color: '#d9532f', label: '5–9' },
            { color: '#8c1d18', label: '≥10 จุด' },
          ]
        : modalLayer === 'egp_construction' || modalLayer === 'egp_value'
          ? [
              { color: 'var(--map-base)', label: '0 โครงการ' },
              { color: '#b4cbe5', label: '1' },
              { color: '#6d98c9', label: '2–4' },
              { color: '#33669f', label: '5–9' },
              { color: '#183d6b', label: '≥10 โครงการ' },
            ]
          : LAYER_META[modalLayer].legend;

  const isSelectedGlobal = selectedProvince === province.slug;

  return (
    <div
      className="prov-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="prov-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="prov-modal-dialog">
        {/* Header */}
        <header className="prov-modal-header">
          <div className="prov-modal-title-group">
            <div className="prov-modal-title-row">
              <h3 id="prov-modal-title" className="prov-modal-title">
                {isBkk ? province.name_th : `จังหวัด${province.name_th}`}
              </h3>
              <span className="badge badge-teal">รหัส {province.code}</span>
              <span className="badge badge-neutral">{province.region}</span>
              {provinceEnv?.pm25 !== null && provinceEnv?.pm25 !== undefined && (
                <span
                  className={`viz-model-badge ${provinceEnv.pm25IsModel ? '' : 'viz-solid-badge'}`}
                  title={
                    provinceEnv.pm25IsModel
                      ? 'ค่าประมาณโมเดล Open-Meteo (ไม่มีสถานีวัดจริงในจังหวัด)'
                      : 'ค่าจากสถานีตรวจวัด Air4Thai (คพ.)'
                  }
                >
                  PM2.5: {provinceEnv.pm25IsModel ? '~' : ''}
                  {provinceEnv.pm25} µg/m³
                </span>
              )}
            </div>
            <div className="prov-modal-sub">
              <span>{province.name_en}</span>
              {districtMap && (
                <>
                  <span>·</span>
                  <span>
                    {districtMap.district_count} {distWord}
                  </span>
                  <span>·</span>
                  <span>
                    {districtMap.subdistrict_count} {subWord}
                  </span>
                  {districtMap.area_sqkm && (
                    <>
                      <span>·</span>
                      <span>{districtMap.area_sqkm.toLocaleString('th-TH', { maximumFractionDigits: 1 })} ตร.กม.</span>
                    </>
                  )}
                </>
              )}
              <span>·</span>
              <span>แผนที่ SVG ไร้ลายน้ำ</span>
            </div>
          </div>

          <div className="prov-modal-header-right">
            <button
              type="button"
              className="viz-close-btn viz-close-btn-lg"
              onClick={onClose}
              aria-label="ปิดหน้าต่างรายละเอียดจังหวัด"
              title="ปิด (Esc)"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        {/* Modal Layer Switcher */}
        <div className="prov-modal-layers" role="tablist" aria-label="เลือกเลเยอร์ระดับอำเภอ">
          {(Object.keys(LAYER_META) as MapLayerKey[]).map((key) => {
            const Icon = LAYER_META[key].icon;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={modalLayer === key}
                className={`viz-layer-pill ${modalLayer === key ? 'active' : ''}`}
                onClick={() => {
                  setModalLayer(key);
                  setSelectedPin(null);
                }}
              >
                <Icon size={13} />
                <span>{LAYER_META[key].label}</span>
              </button>
            );
          })}
          <button
            type="button"
            role="tab"
            aria-selected={modalLayer === 'area'}
            className={`viz-layer-pill ${modalLayer === 'area' ? 'active' : ''}`}
            onClick={() => {
              setModalLayer('area');
              setSelectedPin(null);
            }}
          >
            <Layers size={13} />
            <span>ขอบเขต{distWord} (ตามพื้นที่)</span>
          </button>
        </div>

        {/* Body */}
        <div className="prov-modal-body">
          {/* Left: High-Resolution District/Subdistrict SVG Map */}
          <div className="prov-modal-map-col">
            <div className="prov-modal-toolbar">
              <div className="prov-modal-toggles">
                <button
                  type="button"
                  className={`viz-chip viz-chip-toggle ${showLabels ? 'active' : ''}`}
                  onClick={() => setShowLabels((v) => !v)}
                >
                  <Tag size={12} /> ชื่อ{distWord}
                </button>
                <button
                  type="button"
                  className={`viz-chip viz-chip-toggle ${showSubdistricts ? 'active' : ''}`}
                  onClick={() => setShowSubdistricts((v) => !v)}
                  disabled={!districtMap}
                >
                  <Layers size={12} />
                  {loadingSubs ? `กำลังโหลด${subWord}...` : `เส้น${subWord}`}
                </button>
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

              <div className="viz-zoom-group">
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  onClick={() => zoomBy(0.74)}
                  aria-label="ซูมเข้าแผนที่จังหวัด"
                >
                  <Plus size={14} />
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  onClick={() => zoomBy(1.35)}
                  aria-label="ซูมออกแผนที่จังหวัด"
                >
                  <Minus size={14} />
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  onClick={resetZoom}
                  aria-label="รีเซ็ตมุมมองจังหวัด"
                  title="แสดงทั้งจังหวัด"
                >
                  <RotateCcw size={13} />
                </button>
              </div>
            </div>

            <div className="prov-modal-canvas" ref={svgWrapRef}>
              {loadingMap && (
                <div className="prov-modal-empty">
                  กำลังโหลดแผนที่ความละเอียดสูงระดับ{distWord}ของ{province.name_th}...
                </div>
              )}
              {!loadingMap && mapError && (
                <div className="prov-modal-empty">
                  <span>{mapError}</span>
                </div>
              )}
              {districtMap && (
                <svg
                  className="prov-detail-svg"
                  viewBox={viewBox.join(' ')}
                  preserveAspectRatio="xMidYMid meet"
                  onWheel={handleWheel}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerLeave={() => {
                    handlePointerUp();
                    setHoveredDistCode(null);
                    setHoveredSubCode(null);
                    setHoveredPin(null);
                  }}
                  role="img"
                  aria-label={`แผนที่ระดับ${distWord} ${province.name_th}`}
                >
                  {/* District polygons */}
                  <g>
                    {districtMap.districts.map((d) => {
                      const isSel = selectedDistCode === d.code;
                      const isHover = hoveredDistCode === d.code;
                      return (
                        <path
                          key={d.code}
                          d={d.d}
                          fill={districtFill(d)}
                          fillRule="evenodd"
                          stroke={isSel ? 'var(--emerald)' : isHover ? 'var(--ink)' : 'var(--map-stroke)'}
                          strokeWidth={(isSel ? 3.2 : isHover ? 2.2 : 1.35) * strokeScale}
                          className="prov-district-path"
                          onMouseEnter={() => setHoveredDistCode(d.code)}
                          onMouseLeave={() => setHoveredDistCode((prev) => (prev === d.code ? null : prev))}
                          onClick={() => {
                            if (suppressClickRef.current) return;
                            zoomToDistrict(d);
                          }}
                        />
                      );
                    })}
                  </g>

                  {/* Optional Subdistrict (Tambon / Khwaeng) overlay */}
                  {showSubdistricts && subdistrictMap && (
                    <g>
                      {subdistrictMap.subdistricts.map((s) => {
                        const isActive = selectedSubCode === s.code || hoveredSubCode === s.code;
                        return (
                          <path
                            key={s.code}
                            d={s.d}
                            strokeWidth={(isActive ? 1.8 : 0.75) * strokeScale}
                            className={`prov-subdistrict-path ${isActive ? 'active' : ''}`}
                            onMouseEnter={() => {
                              setHoveredSubCode(s.code);
                              setHoveredDistCode(s.amp_code);
                            }}
                            onMouseLeave={() => {
                              setHoveredSubCode((prev) => (prev === s.code ? null : prev));
                            }}
                            onClick={() => {
                              if (suppressClickRef.current) return;
                              const parent = districtMap.districts.find((d) => d.code === s.amp_code);
                              if (parent) setSelectedDistCode(parent.code);
                              setSelectedSubCode(s.code);
                            }}
                          />
                        );
                      })}
                    </g>
                  )}

                  {/* Crisp outer province silhouette border */}
                  <path
                    d={districtMap.provincePath}
                    fill="none"
                    fillRule="evenodd"
                    stroke="var(--ink-soft)"
                    strokeOpacity={0.55}
                    strokeWidth={1.6 * strokeScale}
                    pointerEvents="none"
                  />

                  {/* Coordinate Pins */}
                  <g>
                    {visiblePins.map((pin) => {
                      const isPicked = selectedPin?.id === pin.id;
                      const rr = pin.r * pinScale;
                      return (
                        <g
                          key={pin.id}
                          data-pin="true"
                          className="viz-pin-group"
                          onMouseEnter={() => setHoveredPin(pin)}
                          onMouseLeave={() => setHoveredPin((prev) => (prev?.id === pin.id ? null : prev))}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedPin(pin);
                            if (pin.districtHint && districtMap.districts.some((d) => d.code === pin.districtHint)) {
                              setSelectedDistCode(pin.districtHint);
                            }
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
                              r={rr * 1.45}
                              fill="none"
                              stroke={pin.color}
                              strokeWidth={1.4 * strokeScale}
                              strokeDasharray={`${2.6 * strokeScale} ${1.8 * strokeScale}`}
                            />
                          )}
                          <circle
                            cx={pin.x}
                            cy={pin.y}
                            r={isPicked ? rr * 1.35 : rr}
                            fill={pin.color}
                            fillOpacity={pin.isModel ? 0.78 : 0.92}
                            stroke="#ffffff"
                            strokeWidth={Math.max(0.8, 1.4 * strokeScale)}
                          />
                        </g>
                      );
                    })}
                  </g>

                  {/* District Labels */}
                  {showLabels && (
                    <g>
                      {districtMap.districts.map((d) => {
                        const isSel = selectedDistCode === d.code;
                        const isHover = hoveredDistCode === d.code;
                        const bw = d.bbox ? (d.bbox[2] - d.bbox[0]) / zoomRatio : 80;
                        const bh = d.bbox ? (d.bbox[3] - d.bbox[1]) / zoomRatio : 40;
                        const tooCrowded =
                          districtMap.district_count > 18 && bw < 46 && bh < 26 && !isSel && !isHover;
                        if (tooCrowded) return null;
                        const fontSize = Math.max(
                          3.2,
                          Math.min(13.5, (isSel ? 12.5 : districtMap.district_count > 22 ? 9.5 : 11.2) * zoomRatio)
                        );
                        return (
                          <text
                            key={`lbl-${d.code}`}
                            x={d.cx}
                            y={d.cy}
                            fontSize={fontSize}
                            className={`prov-district-label ${isSel ? 'is-selected' : ''}`}
                          >
                            {d.name_th}
                          </text>
                        );
                      })}
                    </g>
                  )}
                </svg>
              )}

              {/* Hover Tooltip */}
              {(hoveredPin || hoveredSub || hoveredDistrict) && (
                <div
                  className="viz-map-tooltip"
                  style={{
                    left: Math.max(
                      8,
                      Math.min(pointerPos.x + 14, (svgWrapRef.current?.clientWidth || 400) - 246)
                    ),
                    top: Math.max(
                      8,
                      Math.min(pointerPos.y - 10, (svgWrapRef.current?.clientHeight || 360) - 86)
                    ),
                  }}
                >
                  {hoveredPin ? (
                    <>
                      <div className="viz-tt-title">{hoveredPin.label}</div>
                      <div className="viz-tt-val">{hoveredPin.sub}</div>
                      <div className="viz-tt-hint">คลิกเพื่อดูรายละเอียดหมุด</div>
                    </>
                  ) : hoveredSub ? (
                    <>
                      <div className="viz-tt-title">
                        {subPrefix}
                        {hoveredSub.name_th}
                      </div>
                      <div className="viz-tt-val">
                        {distPrefix}
                        {hoveredDistrict?.name_th || ''}
                        {hoveredSub.postcodes[0] ? ` · ${hoveredSub.postcodes[0]}` : ''}
                      </div>
                      {hoveredSub.area_sqkm !== null && (
                        <div className="viz-tt-hint">
                          พื้นที่ {hoveredSub.area_sqkm.toLocaleString('th-TH')} ตร.กม.
                        </div>
                      )}
                    </>
                  ) : hoveredDistrict ? (
                    <>
                      <div className="viz-tt-title">
                        {distPrefix}
                        {hoveredDistrict.name_th}{' '}
                        <span className="viz-tt-sub">({hoveredDistrict.code})</span>
                      </div>
                      <div className="viz-tt-val">
                        {hoveredDistrict.subdistrict_count} {subWord}
                        {hoveredDistrict.area_sqkm
                          ? ` · ${hoveredDistrict.area_sqkm.toLocaleString('th-TH', { maximumFractionDigits: 1 })} ตร.กม.`
                          : ''}
                      </div>
                      {(() => {
                        const a = districtAgg[hoveredDistrict.code];
                        if (!a) return null;
                        if (modalLayer === 'pm25' && a.pm25 !== null) {
                          return (
                            <div className="viz-tt-hint">
                              PM2.5: {a.pm25IsModel ? '~' : ''}
                              {a.pm25} µg/m³ {a.pm25IsModel ? '(โมเดล Open-Meteo)' : '(Air4Thai)'}
                            </div>
                          );
                        }
                        if (modalLayer === 'hotspot' && a.hotspotCount > 0) {
                          return <div className="viz-tt-hint">จุดความร้อน {a.hotspotCount} จุด</div>;
                        }
                        if ((modalLayer === 'egp_construction' || modalLayer === 'egp_value') && a.egpCount > 0) {
                          return <div className="viz-tt-hint">โครงการก่อสร้าง GPS {a.egpCount} จุด</div>;
                        }
                        return null;
                      })()}
                      <div className="viz-tt-hint">คลิกเพื่อซูมและดูรายละเอียด{distWord}</div>
                    </>
                  ) : null}
                </div>
              )}
            </div>

            {/* Non-overlapping Legend BELOW the modal SVG canvas */}
            {showLegend && (
              <div className="viz-map-legend-bar">
                <div className="viz-legend-head-row">
                  <div className="viz-legend-title">
                    {modalLayer === 'area' ? `ขนาดพื้นที่${distWord}` : LAYER_META[modalLayer].label}
                    {visiblePins.length > 0 && (
                      <span className="viz-legend-count"> · {visiblePins.length.toLocaleString()} หมุด</span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="viz-close-btn"
                    onClick={() => setShowLegend(false)}
                    aria-label="ซ่อนคำอธิบายสีแผนที่จังหวัด"
                    title="ซ่อนคำอธิบายสี"
                  >
                    <X size={14} />
                  </button>
                </div>
                <div className="viz-legend-items">
                  {legendItems.map((it) => (
                    <span key={it.label} className="viz-legend-item">
                      <span className="viz-legend-swatch" style={{ background: it.color }} />
                      {it.label}
                    </span>
                  ))}
                </div>
                {modalLayer === 'pm25' && (
                  <div className="viz-legend-note">
                    <span className="viz-model-badge viz-model-badge-inline">~41.4</span>
                    <span>
                      ตัวเลขมีเครื่องหมาย ~ (กรอบประ) คือค่าประมาณโมเดล Open-Meteo สำหรับพื้นที่ที่ไม่มีสถานีวัดจริง
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Province KPIs, Selected Pin, Selected District, Searchable District Directory */}
          <div className="prov-modal-side">
            {!showKpis && (
              <div className="viz-restore-bar">
                <span>ซ่อนอยู่:</span>
                <button type="button" className="viz-restore-pill" onClick={() => setShowKpis(true)}>
                  + แสดงสรุปตัวชี้วัดจังหวัด
                </button>
              </div>
            )}

            {/* Province KPIs */}
            {showKpis && (
              <section className="prov-side-section">
                <div className="viz-side-head-row">
                  <div className="viz-side-title">สรุปข้อมูลทั้งจังหวัด</div>
                  <button
                    type="button"
                    className="viz-close-btn"
                    onClick={() => setShowKpis(false)}
                    aria-label="ซ่อนสรุปข้อมูลทั้งจังหวัด"
                  >
                    <X size={14} />
                  </button>
                </div>
                <div className="prov-side-kpi-grid">
                  <div className={`prov-kpi-tile ${provinceEnv?.pm25IsModel ? 'is-model' : ''}`}>
                    <span>PM2.5 {provinceEnv?.pm25IsModel ? '(~ โมเดล)' : '(สถานีวัด)'}</span>
                    <strong>
                      {provinceEnv?.pm25 !== null && provinceEnv?.pm25 !== undefined
                        ? `${provinceEnv.pm25IsModel ? '~' : ''}${provinceEnv.pm25} µg/m³`
                        : '—'}
                    </strong>
                  </div>
                  <div className="prov-kpi-tile">
                    <span>จุดความร้อน 24 ชม.</span>
                    <strong>{provinceEnv ? `${provinceEnv.hotspots.toLocaleString()} จุด` : '—'}</strong>
                  </div>
                  <div className="prov-kpi-tile">
                    <span>มูลค่าสัญญา e-GP</span>
                    <strong>
                      {provSummary?.egp?.contract_mthb !== undefined
                        ? `${provSummary.egp.contract_mthb.toLocaleString('th-TH', { maximumFractionDigits: 1 })} ลบ.`
                        : '—'}
                    </strong>
                  </div>
                  <div className="prov-kpi-tile">
                    <span>ก่อสร้างมี GPS</span>
                    <strong>
                      {provSummary?.egp?.gps_projects !== undefined
                        ? `${provSummary.egp.gps_projects.toLocaleString()} จุด`
                        : '—'}
                    </strong>
                  </div>
                  <div className="prov-kpi-tile">
                    <span>ท่องเที่ยว 2568</span>
                    <strong>
                      {provSummary?.tourism?.revenue_2568_mthb !== undefined
                        ? `${Math.round(provSummary.tourism.revenue_2568_mthb).toLocaleString()} ลบ.`
                        : '—'}
                    </strong>
                  </div>
                  <div className="prov-kpi-tile">
                    <span>งบระบุจังหวัด 2570</span>
                    <strong>
                      {provSummary?.budget?.budget_2570_mthb !== null &&
                      provSummary?.budget?.budget_2570_mthb !== undefined
                        ? `${Math.round(provSummary.budget.budget_2570_mthb).toLocaleString()} ลบ.`
                        : '—'}
                    </strong>
                  </div>
                  <div className="prov-kpi-tile">
                    <span>เขื่อนหลักเฉลี่ย</span>
                    <strong>
                      {provinceEnv?.damPct !== null && provinceEnv?.damPct !== undefined
                        ? `${provinceEnv.damPct}% (${provinceEnv.damCount})`
                        : '—'}
                    </strong>
                  </div>
                  <div className="prov-kpi-tile">
                    <span>Traffy Fondue</span>
                    <strong>
                      {provSummary?.traffy?.total_reports !== null &&
                      provSummary?.traffy?.total_reports !== undefined
                        ? `${provSummary.traffy.total_reports.toLocaleString()} เรื่อง`
                        : '—'}
                    </strong>
                  </div>
                </div>
              </section>
            )}

            {/* Selected Pin Inspector */}
            {selectedPin && (
              <section className="prov-side-section">
                <div className="viz-side-head-row">
                  <div className="viz-side-title">
                    <MapPin size={13} /> รายละเอียดหมุดที่เลือก
                  </div>
                  <button
                    type="button"
                    className="viz-close-btn"
                    onClick={() => setSelectedPin(null)}
                    aria-label="ปิดรายละเอียดหมุด"
                  >
                    <X size={14} />
                  </button>
                </div>
                <div className="viz-insp-heading">{selectedPin.label}</div>
                <div className="viz-insp-meta">
                  <span>{selectedPin.sub}</span>
                  {selectedPin.construction && (
                    <>
                      <span>
                        <strong>หน่วยงาน:</strong> {selectedPin.construction.agency}
                      </span>
                      <span>
                        <strong>คู่สัญญา:</strong> {selectedPin.construction.contractor || '—'}
                      </span>
                      <span>
                        <strong>มูลค่า:</strong>{' '}
                        {selectedPin.construction.value_thb
                          ? `${selectedPin.construction.value_thb.toLocaleString('th-TH', { maximumFractionDigits: 0 })} บาท`
                          : '—'}
                      </span>
                      <span className="viz-coord-mono">
                        GPS: {selectedPin.construction.lat}, {selectedPin.construction.lon}
                      </span>
                    </>
                  )}
                  {selectedPin.earthquake && (
                    <>
                      <span>
                        <strong>พื้นที่:</strong> {selectedPin.earthquake.area}
                      </span>
                      <span>
                        <strong>เวลาไทย:</strong> {selectedPin.earthquake.datetime_th}
                      </span>
                      {selectedPin.earthquake.url && (
                        <a
                          href={selectedPin.earthquake.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="ai-inline-link"
                        >
                          ดูประกาศกรมอุตุนิยมวิทยา ↗
                        </a>
                      )}
                    </>
                  )}
                  {selectedPin.env && (
                    <span className="viz-coord-mono">
                      GPS: {selectedPin.env.latitude}, {selectedPin.env.longitude}
                    </span>
                  )}
                </div>
              </section>
            )}

            {/* Selected District Inspector */}
            {selectedDistrict && (
              <section className="prov-side-section prov-dist-inspector">
                <div className="viz-side-head-row">
                  <div>
                    <div className="prov-dist-title">
                      {distPrefix}
                      {selectedDistrict.name_th}
                    </div>
                    <div className="prov-dist-sub">
                      {selectedDistrict.name_en} · รหัส DOPA {selectedDistrict.code}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="viz-close-btn"
                    onClick={() => {
                      setSelectedDistCode(null);
                      setSelectedSubCode(null);
                    }}
                    aria-label={`ปิดรายละเอียด${distWord}`}
                  >
                    <X size={15} />
                  </button>
                </div>

                <div className="prov-side-kpi-grid">
                  <div className="prov-kpi-tile">
                    <span>ขนาดพื้นที่</span>
                    <strong>
                      {selectedDistrict.area_sqkm !== null
                        ? `${selectedDistrict.area_sqkm.toLocaleString('th-TH', { maximumFractionDigits: 1 })} ตร.กม.`
                        : '—'}
                    </strong>
                  </div>
                  <div className="prov-kpi-tile">
                    <span>จำนวน{subWord}</span>
                    <strong>
                      {selectedDistrict.subdistrict_count} {subWord}
                    </strong>
                  </div>
                  <div className="prov-kpi-tile">
                    <span>รหัสไปรษณีย์</span>
                    <strong>{selectedDistrict.postcodes.join(', ') || '—'}</strong>
                  </div>
                  <div className="prov-kpi-tile">
                    <span>เส้นรอบวง</span>
                    <strong>
                      {selectedDistrict.perimeter_km !== null
                        ? `${selectedDistrict.perimeter_km.toLocaleString('th-TH', { maximumFractionDigits: 1 })} กม.`
                        : '—'}
                    </strong>
                  </div>
                </div>

                {/* Environmental / Project Readings inside this District */}
                {selectedDistEnvRows.length > 0 && (
                  <div>
                    <div className="viz-side-title" style={{ marginBottom: 6 }}>
                      จุดตรวจวัดใน{distWord} ({selectedDistEnvRows.length})
                    </div>
                    <div className="prov-dist-readings">
                      {selectedDistEnvRows.slice(0, 6).map((r) => {
                        const isModel = r.metric_type === 'air_quality_model';
                        return (
                          <div key={r.id} className={`prov-reading-row ${isModel ? 'is-model' : ''}`}>
                            <div className="prov-reading-name">
                              {r.station_name}
                              <div className="prov-reading-meta">
                                {isModel ? 'ค่าประมาณ Open-Meteo' : r.status_label}
                              </div>
                            </div>
                            <span className="prov-reading-val">
                              {isModel ? '~' : ''}
                              {r.primary_value ?? '—'} {r.primary_unit}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Full Subdistrict List */}
                {selectedDistrict.subdistricts.length > 0 && (
                  <div>
                    <div className="viz-side-title" style={{ marginBottom: 6 }}>
                      รายชื่อ{subWord} ({selectedDistrict.subdistricts.length})
                    </div>
                    <div className="prov-sub-chips">
                      {selectedDistrict.subdistricts.map((s) => (
                        <button
                          key={s.code}
                          type="button"
                          className={`prov-sub-chip ${selectedSubCode === s.code ? 'active' : ''}`}
                          onClick={() => {
                            setSelectedSubCode(s.code);
                            if (!showSubdistricts) setShowSubdistricts(true);
                          }}
                          title={`${subPrefix}${s.name_th}${s.postcode ? ` (${s.postcode})` : ''}`}
                        >
                          {s.name_th}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="viz-insp-actions">
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      onClose();
                      onAskAi(
                        `สรุปข้อมูลสถานการณ์ฝุ่น PM2.5 น้ำ ไฟป่า โครงการจัดซื้อจัดจ้าง e-GP และ${subWord}สำคัญใน${distPrefix}${selectedDistrict.name_th} จังหวัด${province.name_th}`
                      );
                    }}
                  >
                    <Bot size={13} /> ถาม AI เจาะลึก{distWord}นี้
                  </button>
                  <button type="button" className="btn btn-sm" onClick={resetZoom}>
                    <RotateCcw size={12} /> ดูทั้งจังหวัด
                  </button>
                </div>
              </section>
            )}

            {/* Searchable District Directory */}
            <section className="prov-side-section">
              <div className="viz-side-head-row" style={{ marginBottom: 2 }}>
                <div className="viz-side-title">
                  รายชื่อ{distWord}ทั้งหมด ({filteredDistricts.length}/{districtMap?.district_count || 0})
                </div>
              </div>

              <div className="prov-dist-search">
                <Search size={13} />
                <input
                  type="text"
                  placeholder={`ค้นหา${distWord}, ${subWord}, รหัสไปรษณีย์...`}
                  value={distQuery}
                  onChange={(e) => setDistQuery(e.target.value)}
                  aria-label={`ค้นหา${distWord}`}
                />
                {distQuery && (
                  <button
                    type="button"
                    className="prov-dist-search-clear"
                    onClick={() => setDistQuery('')}
                    aria-label="ล้างคำค้น"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              <div className="prov-dist-list">
                {loadingMap ? (
                  <div className="viz-note">กำลังโหลดรายชื่อ{distWord}...</div>
                ) : filteredDistricts.length === 0 ? (
                  <div className="viz-note">ไม่พบ{distWord}ที่ตรงกับคำค้น</div>
                ) : (
                  filteredDistricts.map((d) => {
                    const a = districtAgg[d.code];
                    const pinCount = pinsByDistrict[d.code]?.length || 0;
                    const isActive = selectedDistCode === d.code;
                    return (
                      <button
                        key={d.code}
                        type="button"
                        className={`prov-dist-row ${isActive ? 'active' : ''}`}
                        onClick={() => zoomToDistrict(d)}
                      >
                        <div className="prov-dist-row-left">
                          <span className="prov-dist-row-name">
                            {distPrefix}
                            {d.name_th}
                          </span>
                          <span className="prov-dist-row-sub">
                            {d.subdistrict_count} {subWord}
                            {d.postcodes[0] ? ` · ${d.postcodes[0]}` : ''}
                            {d.area_sqkm ? ` · ${d.area_sqkm.toLocaleString('th-TH', { maximumFractionDigits: 0 })} ตร.กม.` : ''}
                          </span>
                        </div>
                        <div className="prov-dist-row-badges">
                          {modalLayer === 'pm25' && a && a.pm25 !== null && (
                            <span className={`prov-mini-pill is-accent ${a.pm25IsModel ? 'is-model' : ''}`}>
                              {a.pm25IsModel ? '~' : ''}
                              {a.pm25}
                            </span>
                          )}
                          {modalLayer === 'hotspot' && a && a.hotspotCount > 0 && (
                            <span className="prov-mini-pill is-accent">{a.hotspotCount} จุด</span>
                          )}
                          {pinCount > 0 && modalLayer !== 'pm25' && modalLayer !== 'hotspot' && (
                            <span className="prov-mini-pill">{pinCount} หมุด</span>
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </section>
          </div>
        </div>

        {/* Footer Actions */}
        <footer className="prov-modal-actions">
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => {
              onSelectProvince(province.slug);
              onClose();
            }}
          >
            {isSelectedGlobal ? <Check size={13} /> : null}
            {isSelectedGlobal ? 'กำลังกรองจังหวัดนี้อยู่' : 'เลือกจังหวัดนี้เป็นตัวกรองหลัก'}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              onClose();
              onAddCompare(province.slug);
            }}
          >
            <GitCompareArrows size={13} /> เปรียบเทียบ
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              onClose();
              onAskAi(
                `สรุปสถานการณ์ฝุ่น PM2.5 ไฟป่า จัดซื้อจัดจ้าง e-GP และท่องเที่ยวของจังหวัด${province.name_th}`
              );
            }}
          >
            <Bot size={13} /> ถาม AI สรุปจังหวัด
          </button>
          <button
            type="button"
            className="btn btn-sm"
            style={{ marginLeft: 'auto' }}
            onClick={onClose}
          >
            <X size={13} /> ปิด
          </button>
        </footer>
      </div>
    </div>
  );
}
