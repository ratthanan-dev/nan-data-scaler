import React, { useEffect, useState } from 'react';
import { BarChart3, Check, GitCompareArrows, Link2, Map as MapIcon } from 'lucide-react';
import {
  api,
  type AnalyticsChartsResponse,
  type AnalyticsMapResponse,
  type EnvReading,
  type ProvinceItem,
} from '../api';
import { ThailandMap, type MapLayerKey } from './ThailandMap';
import { AnalyticsCharts } from './AnalyticsCharts';
import { ProvinceComparePanel } from './ProvinceComparePanel';

export type AnalyticsSubView = 'map' | 'charts' | 'compare';

interface AnalyticsTabProps {
  selectedProvince: string;
  provinces: ProvinceItem[];
  envReadings: EnvReading[];
  subView?: AnalyticsSubView;
  onSubViewChange?: (view: AnalyticsSubView) => void;
  layer?: MapLayerKey;
  onLayerChange?: (layer: MapLayerKey) => void;
  chartProvince?: string;
  onChartProvinceChange?: (slug: string) => void;
  compareSlugs?: string[];
  onCompareSlugsChange?: (slugs: string[]) => void;
  initialView?: AnalyticsSubView;
  initialLayer?: MapLayerKey;
  onSelectProvince: (slug: string) => void;
  onAskAi: (prompt: string) => void;
}

export function AnalyticsTab({
  selectedProvince,
  provinces,
  envReadings,
  subView: controlledView,
  onSubViewChange,
  layer: controlledLayer,
  onLayerChange,
  chartProvince: controlledChartProvince,
  onChartProvinceChange,
  compareSlugs: controlledCompareSlugs,
  onCompareSlugsChange,
  initialView = 'map',
  initialLayer = 'pm25',
  onSelectProvince,
  onAskAi,
}: AnalyticsTabProps) {
  const [localView, setLocalView] = useState<AnalyticsSubView>(initialView);
  const [localLayer, setLocalLayer] = useState<MapLayerKey>(initialLayer);
  const [localChartProvince, setLocalChartProvince] = useState<string>(
    selectedProvince !== 'all' ? selectedProvince : 'chiangmai'
  );
  const [localCompareSlugs, setLocalCompareSlugs] = useState<string[]>(() => {
    const base = ['bangkok', 'chiangmai', 'phuket'];
    if (selectedProvince !== 'all' && !base.includes(selectedProvince)) {
      return [selectedProvince, ...base.slice(0, 2)];
    }
    return base;
  });
  const [copiedLink, setCopiedLink] = useState(false);

  const subView = controlledView ?? localView;
  const layer = controlledLayer ?? localLayer;
  const chartProvince = controlledChartProvince ?? localChartProvince;
  const compareSlugs = controlledCompareSlugs ?? localCompareSlugs;

  const setSubView = (next: AnalyticsSubView) => {
    setLocalView(next);
    onSubViewChange?.(next);
  };
  const setLayer = (next: MapLayerKey) => {
    setLocalLayer(next);
    onLayerChange?.(next);
  };
  const setChartProvince = (next: string) => {
    setLocalChartProvince(next);
    onChartProvinceChange?.(next);
  };
  const setCompareSlugs = (next: string[]) => {
    setLocalCompareSlugs(next);
    onCompareSlugsChange?.(next);
  };

  const [mapData, setMapData] = useState<AnalyticsMapResponse | null>(null);
  const [loadingMap, setLoadingMap] = useState(false);
  const [allEnv, setAllEnv] = useState<EnvReading[]>(envReadings);
  const [chartsData, setChartsData] = useState<AnalyticsChartsResponse | null>(null);
  const [loadingCharts, setLoadingCharts] = useState(false);

  useEffect(() => {
    if (controlledView === undefined && initialView) setLocalView(initialView);
  }, [initialView, controlledView]);

  useEffect(() => {
    if (controlledLayer === undefined && initialLayer) setLocalLayer(initialLayer);
  }, [initialLayer, controlledLayer]);

  useEffect(() => {
    if (selectedProvince !== 'all') {
      setChartProvince(selectedProvince);
    }
  }, [selectedProvince]);

  // Load 77-province map analytics
  useEffect(() => {
    let cancelled = false;
    setLoadingMap(true);
    Promise.allSettled([
      api.analyticsMap('all'),
      selectedProvince === 'all' && envReadings.length > 100
        ? Promise.resolve({ items: envReadings })
        : api.environment('all', 'all', false),
    ])
      .then(([mRes, eRes]) => {
        if (cancelled) return;
        if (mRes.status === 'fulfilled') setMapData(mRes.value);
        if (eRes.status === 'fulfilled') setAllEnv(eRes.value.items);
      })
      .finally(() => {
        if (!cancelled) setLoadingMap(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedProvince === 'all' ? envReadings.length : 'fetch-all']);

  // Load charts data when switching to charts view or changing province
  useEffect(() => {
    if (subView !== 'charts' && chartsData !== null) return;
    let cancelled = false;
    setLoadingCharts(true);
    api
      .analyticsCharts(chartProvince)
      .then((res) => {
        if (!cancelled) setChartsData(res);
      })
      .catch((err) => console.error('Charts load error:', err))
      .finally(() => {
        if (!cancelled) setLoadingCharts(false);
      });
    return () => {
      cancelled = true;
    };
  }, [subView, chartProvince]);

  const handleAddCompare = (slug: string) => {
    if (compareSlugs.includes(slug)) {
      setSubView('compare');
      return;
    }
    const next = compareSlugs.length >= 5 ? [...compareSlugs.slice(0, 4), slug] : [...compareSlugs, slug];
    setCompareSlugs(next);
    setSubView('compare');
  };

  const handleCopyShareLink = () => {
    navigator.clipboard.writeText(window.location.href).catch(() => {});
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 1800);
  };

  return (
    <section className="viz-tab" aria-label="แผนที่และกราฟวิเคราะห์ข้อมูลภาครัฐ">
      <div className="section-header" style={{ marginTop: 0 }}>
        <h2>แผนที่ 77 จังหวัดและกราฟวิเคราะห์</h2>
        <div className="viz-header-actions">
          <div className="viz-subtabs" role="tablist" aria-label="มุมมองวิเคราะห์">
            <button
              type="button"
              role="tab"
              aria-selected={subView === 'map'}
              className={`viz-subtab ${subView === 'map' ? 'active' : ''}`}
              onClick={() => setSubView('map')}
            >
              <MapIcon size={15} /> แผนที่ 77 จังหวัด
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subView === 'charts'}
              className={`viz-subtab ${subView === 'charts' ? 'active' : ''}`}
              onClick={() => setSubView('charts')}
            >
              <BarChart3 size={15} /> กราฟท่องเที่ยว & งบ 2570
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subView === 'compare'}
              className={`viz-subtab ${subView === 'compare' ? 'active' : ''}`}
              onClick={() => setSubView('compare')}
            >
              <GitCompareArrows size={15} /> เปรียบเทียบ 2–5 จังหวัด
            </button>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={handleCopyShareLink}
            title="คัดลอกลิงก์หน้ามุมมองนี้สำหรับแชร์"
          >
            {copiedLink ? <Check size={14} /> : <Link2 size={14} />}
            {copiedLink ? 'คัดลอกลิงก์แล้ว' : 'คัดลอกลิงก์'}
          </button>
        </div>
      </div>

      {subView === 'map' && (
        <ThailandMap
          mapData={mapData}
          envReadings={allEnv}
          loading={loadingMap}
          selectedProvince={selectedProvince}
          layer={layer}
          onLayerChange={setLayer}
          onSelectProvince={onSelectProvince}
          onAddCompare={handleAddCompare}
          onAskAi={onAskAi}
        />
      )}

      {subView === 'charts' && (
        <AnalyticsCharts
          chartsData={chartsData}
          loading={loadingCharts}
          provinces={provinces}
          chartProvince={chartProvince}
          onChartProvinceChange={setChartProvince}
          onAskAi={onAskAi}
        />
      )}

      {subView === 'compare' && (
        <ProvinceComparePanel
          provinces={provinces}
          selectedSlugs={compareSlugs}
          onSelectedSlugsChange={setCompareSlugs}
          onAskAi={onAskAi}
        />
      )}
    </section>
  );
}
