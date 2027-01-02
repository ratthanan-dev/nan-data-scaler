import React, { useEffect, useState } from 'react';
import { BarChart3, GitCompareArrows, Map as MapIcon } from 'lucide-react';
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
  initialView?: AnalyticsSubView;
  initialLayer?: MapLayerKey;
  onSelectProvince: (slug: string) => void;
  onAskAi: (prompt: string) => void;
}

export function AnalyticsTab({
  selectedProvince,
  provinces,
  envReadings,
  initialView = 'map',
  initialLayer = 'pm25',
  onSelectProvince,
  onAskAi,
}: AnalyticsTabProps) {
  const [subView, setSubView] = useState<AnalyticsSubView>(initialView);
  const [layer, setLayer] = useState<MapLayerKey>(initialLayer);
  const [mapData, setMapData] = useState<AnalyticsMapResponse | null>(null);
  const [loadingMap, setLoadingMap] = useState(false);
  const [allEnv, setAllEnv] = useState<EnvReading[]>(envReadings);
  const [chartsData, setChartsData] = useState<AnalyticsChartsResponse | null>(null);
  const [loadingCharts, setLoadingCharts] = useState(false);
  const [chartProvince, setChartProvince] = useState<string>(
    selectedProvince !== 'all' ? selectedProvince : 'chiangmai'
  );
  const [compareSlugs, setCompareSlugs] = useState<string[]>(() => {
    const base = ['bangkok', 'chiangmai', 'phuket'];
    if (selectedProvince !== 'all' && !base.includes(selectedProvince)) {
      return [selectedProvince, ...base.slice(0, 2)];
    }
    return base;
  });

  useEffect(() => {
    if (initialView) setSubView(initialView);
  }, [initialView]);

  useEffect(() => {
    if (initialLayer) setLayer(initialLayer);
  }, [initialLayer]);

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
    setCompareSlugs((prev) => {
      if (prev.includes(slug)) return prev;
      if (prev.length >= 5) return [...prev.slice(0, 4), slug];
      return [...prev, slug];
    });
    setSubView('compare');
  };

  return (
    <section className="viz-tab" aria-label="แผนที่และกราฟวิเคราะห์ข้อมูลภาครัฐ">
      <div className="section-header" style={{ marginTop: 0 }}>
        <h2>แผนที่ 77 จังหวัดและกราฟวิเคราะห์ (Visual Analytics)</h2>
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
