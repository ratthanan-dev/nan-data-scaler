import React, { useMemo, useState } from 'react';
import { Bot, Landmark, TrendingUp } from 'lucide-react';
import type { AnalyticsChartsResponse, ProvinceItem } from '../api';

const PALETTE = [
  '#14533c',
  '#0f766e',
  '#2563eb',
  '#d97706',
  '#b85324',
  '#7c3aed',
  '#0891b2',
  '#65a30d',
  '#db2777',
  '#475569',
  '#94a3b8',
];

function shortMinistry(name: string): string {
  return name.replace(/^กระทรวง/, 'ก.').replace(/^สำนักงาน/, 'สนง.').slice(0, 26);
}

interface AnalyticsChartsProps {
  chartsData: AnalyticsChartsResponse | null;
  loading: boolean;
  provinces: ProvinceItem[];
  chartProvince: string;
  onChartProvinceChange: (slug: string) => void;
  onAskAi: (prompt: string) => void;
}

export function AnalyticsCharts({
  chartsData,
  loading,
  provinces,
  chartProvince,
  onChartProvinceChange,
  onAskAi,
}: AnalyticsChartsProps) {
  const [tourMetric, setTourMetric] = useState<'revenue' | 'visitors' | 'occupancy'>('revenue');
  const [tourPeriod, setTourPeriod] = useState<'monthly' | 'annual'>('monthly');
  const [hoverTourIdx, setHoverTourIdx] = useState<number | null>(null);
  const [activeMinIdx, setActiveMinIdx] = useState<number | null>(null);

  const series = useMemo(() => {
    const tp = chartsData?.tourism_province;
    if (!tp) return [];
    return tourPeriod === 'monthly' ? tp.monthly : tp.annual;
  }, [chartsData, tourPeriod]);

  const seriesValues = useMemo(() => {
    return series.map((pt) =>
      tourMetric === 'revenue'
        ? pt.revenue_total_mthb
        : tourMetric === 'visitors'
          ? pt.visitors_total
          : pt.occupancy_pct
    );
  }, [series, tourMetric]);

  const maxTourVal = useMemo(() => {
    const m = Math.max(...seriesValues, 1);
    return tourMetric === 'occupancy' ? 100 : m * 1.12;
  }, [seriesValues, tourMetric]);

  const budgetTop10 = useMemo(() => {
    const list = chartsData?.budget_ministries || [];
    if (list.length === 0) return [];
    const top = list.slice(0, 10);
    const rest = list.slice(10);
    if (rest.length === 0) return top;
    const sum70 = rest.reduce((s, r) => s + r.budget_2570_mthb, 0);
    const sum69 = rest.reduce((s, r) => s + r.budget_2569_mthb, 0);
    const sum68 = rest.reduce((s, r) => s + r.budget_2568_mthb, 0);
    const shareSum = rest.reduce((s, r) => s + r.share_pct, 0);
    return [
      ...top,
      {
        rank: 11,
        ministry: `อื่นๆ (${rest.length} กลุ่ม)`,
        budget_2570_mthb: sum70,
        budget_2569_mthb: sum69,
        budget_2568_mthb: sum68,
        change_pct: sum69 > 0 ? Number((((sum70 - sum69) / sum69) * 100).toFixed(2)) : null,
        share_pct: Number(shareSum.toFixed(2)),
        items_2570: 0,
        agencies_count: 0,
      },
    ];
  }, [chartsData]);

  const totalBudget70 = useMemo(
    () => (chartsData?.budget_ministries || []).reduce((s, r) => s + r.budget_2570_mthb, 0),
    [chartsData]
  );

  // Donut arc computation
  const donutSlices = useMemo(() => {
    const r = 74;
    const cx = 110;
    const cy = 110;
    const circumference = 2 * Math.PI * r;
    let acc = 0;
    return budgetTop10.map((row, idx) => {
      const pct = totalBudget70 > 0 ? row.budget_2570_mthb / totalBudget70 : 0;
      const len = pct * circumference;
      const offset = -acc * circumference;
      acc += pct;
      return {
        row,
        idx,
        color: PALETTE[idx % PALETTE.length],
        dasharray: `${len} ${circumference}`,
        dashoffset: offset,
        cx,
        cy,
        r,
      };
    });
  }, [budgetTop10, totalBudget70]);

  const chartW = 680;
  const chartH = 250;
  const padL = 56;
  const padR = 18;
  const padT = 18;
  const padB = 38;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;

  const getX = (i: number) =>
    series.length <= 1 ? padL + plotW / 2 : padL + (i / (series.length - 1)) * plotW;
  const getY = (v: number) => padT + plotH - (v / maxTourVal) * plotH;

  const linePath = seriesValues
    .map((v, i) => `${i === 0 ? 'M' : 'L'}${getX(i).toFixed(1)},${getY(v).toFixed(1)}`)
    .join(' ');
  const areaPath =
    seriesValues.length > 0
      ? `${linePath} L${getX(seriesValues.length - 1).toFixed(1)},${(padT + plotH).toFixed(1)} L${getX(0).toFixed(1)},${(padT + plotH).toFixed(1)} Z`
      : '';

  const hoveredTourPt = hoverTourIdx !== null ? series[hoverTourIdx] : null;
  const activeMin = activeMinIdx !== null ? budgetTop10[activeMinIdx] : null;
  const maxMinVal = Math.max(...budgetTop10.map((r) => Math.max(r.budget_2570_mthb, r.budget_2569_mthb)), 1);

  return (
    <div className="viz-charts-grid">
      {/* 1. Tourism Trend Chart */}
      <section className="card viz-chart-card">
        <div className="viz-chart-head">
          <div>
            <h3 className="viz-chart-title">
              <TrendingUp size={17} style={{ color: 'var(--emerald)' }} />
              แนวโน้มการท่องเที่ยว{chartsData?.tourism_province?.name_th ? ` · ${chartsData.tourism_province.name_th}` : ''} (MOTS)
            </h3>
            <p className="viz-chart-sub">ข้อมูลจริงจากกระทรวงการท่องเที่ยวและกีฬา (2562 – ก.ย. 2569)</p>
          </div>

          <div className="viz-chart-controls">
            <select
              className="input viz-select-sm"
              value={chartProvince}
              onChange={(e) => onChartProvinceChange(e.target.value)}
              aria-label="เลือกจังหวัดสำหรับกราฟท่องเที่ยว"
            >
              {provinces
                .filter((p) => p.is_active)
                .map((p) => (
                  <option key={p.slug} value={p.slug}>
                    {p.name_th}
                  </option>
                ))}
            </select>
            <div className="viz-seg">
              <button
                type="button"
                className={`viz-seg-btn ${tourPeriod === 'monthly' ? 'active' : ''}`}
                onClick={() => setTourPeriod('monthly')}
              >
                รายเดือน (12 ด.)
              </button>
              <button
                type="button"
                className={`viz-seg-btn ${tourPeriod === 'annual' ? 'active' : ''}`}
                onClick={() => setTourPeriod('annual')}
              >
                รายปี (2562–69)
              </button>
            </div>
          </div>
        </div>

        <div className="viz-metric-pills">
          {([
            ['revenue', 'รายได้รวม (ล้านบาท)'],
            ['visitors', 'ผู้เยี่ยมเยือน (คน)'],
            ['occupancy', 'อัตราเข้าพัก (%)'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`viz-chip ${tourMetric === key ? 'active' : ''}`}
              onClick={() => setTourMetric(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="empty-state">กำลังโหลดกราฟแนวโน้มท่องเที่ยว...</div>
        ) : series.length === 0 ? (
          <div className="empty-state">ยังไม่มีข้อมูลอนุกรมเวลาท่องเที่ยวสำหรับจังหวัดนี้</div>
        ) : (
          <div className="viz-svg-wrap">
            <svg
              viewBox={`0 0 ${chartW} ${chartH}`}
              className="viz-chart-svg"
              role="img"
              aria-label={`กราฟแนวโน้มท่องเที่ยว ${chartsData?.tourism_province?.name_th || ''}`}
              onMouseLeave={() => setHoverTourIdx(null)}
            >
              <defs>
                <linearGradient id="tourAreaGrad" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="var(--emerald)" stopOpacity="0.32" />
                  <stop offset="100%" stopColor="var(--emerald)" stopOpacity="0.02" />
                </linearGradient>
              </defs>

              {/* Y Grid Lines */}
              {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                const y = padT + plotH * (1 - frac);
                const val = maxTourVal * frac;
                const label =
                  tourMetric === 'visitors'
                    ? val >= 1_000_000
                      ? `${(val / 1_000_000).toFixed(1)}M`
                      : `${Math.round(val / 1000)}k`
                    : tourMetric === 'occupancy'
                      ? `${Math.round(val)}%`
                      : Math.round(val).toLocaleString();
                return (
                  <g key={frac}>
                    <line
                      x1={padL}
                      x2={chartW - padR}
                      y1={y}
                      y2={y}
                      stroke="var(--border)"
                      strokeDasharray={frac === 0 ? undefined : '3 3'}
                    />
                    <text
                      x={padL - 8}
                      y={y + 4}
                      textAnchor="end"
                      className="viz-axis-text"
                    >
                      {label}
                    </text>
                  </g>
                );
              })}

              {/* Area & Line */}
              <path d={areaPath} fill="url(#tourAreaGrad)" />
              <path
                d={linePath}
                fill="none"
                stroke="var(--emerald)"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {/* X Labels & Interactive Points */}
              {series.map((pt, i) => {
                const x = getX(i);
                const y = getY(seriesValues[i]);
                const isHover = hoverTourIdx === i;
                const showLabel = series.length <= 9 || i % 2 === 0 || i === series.length - 1;
                return (
                  <g
                    key={pt.period}
                    onMouseEnter={() => setHoverTourIdx(i)}
                    style={{ cursor: 'pointer' }}
                  >
                    <rect
                      x={x - plotW / Math.max(series.length * 2, 2)}
                      y={padT}
                      width={plotW / Math.max(series.length, 1)}
                      height={plotH}
                      fill="transparent"
                    />
                    {isHover && (
                      <line
                        x1={x}
                        x2={x}
                        y1={padT}
                        y2={padT + plotH}
                        stroke="var(--emerald)"
                        strokeDasharray="3 3"
                        opacity={0.5}
                      />
                    )}
                    <circle
                      cx={x}
                      cy={y}
                      r={isHover ? 6 : 3.8}
                      fill="var(--emerald)"
                      stroke="var(--surface)"
                      strokeWidth="2"
                    />
                    {showLabel && (
                      <text x={x} y={chartH - 12} textAnchor="middle" className="viz-axis-text">
                        {pt.period.replace('ปี ', '').slice(0, 10)}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>

            {hoveredTourPt && (
              <div className="viz-chart-detail-bar">
                <strong>{hoveredTourPt.period}</strong>
                <span>รายได้รวม: <b>{hoveredTourPt.revenue_total_mthb.toLocaleString('th-TH', { maximumFractionDigits: 1 })} ลบ.</b> (ไทย {hoveredTourPt.revenue_thai_mthb.toLocaleString('th-TH', { maximumFractionDigits: 0 })} / ต่างชาติ {hoveredTourPt.revenue_foreign_mthb.toLocaleString('th-TH', { maximumFractionDigits: 0 })})</span>
                <span>ผู้เยี่ยมเยือน: <b>{hoveredTourPt.visitors_total.toLocaleString()} คน</b> · เข้าพัก <b>{hoveredTourPt.occupancy_pct.toFixed(1)}%</b></span>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 2. National Budget FY 2570 Ministry Breakdown */}
      <section className="card viz-chart-card">
        <div className="viz-chart-head">
          <div>
            <h3 className="viz-chart-title">
              <Landmark size={17} style={{ color: 'var(--teal)' }} />
              สัดส่วนงบประมาณแผ่นดิน พ.ศ. 2570 รายกระทรวง (WeVis)
            </h3>
            <p className="viz-chart-sub">เปรียบเทียบวงเงิน พ.ศ. 2568 – 2570 แยกตามกระทรวงและกลุ่มหน่วยงาน</p>
          </div>
          {activeMin && !activeMin.ministry.startsWith('อื่นๆ') && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onAskAi(`สรุปรายละเอียดงบประมาณปี 2570 ของ${activeMin.ministry} และเปรียบเทียบกับปี 2569`)}
            >
              <Bot size={13} /> ถาม AI เจาะลึกกระทรวงนี้
            </button>
          )}
        </div>

        {loading ? (
          <div className="empty-state">กำลังโหลดข้อมูลงบประมาณ 2570...</div>
        ) : budgetTop10.length === 0 ? (
          <div className="empty-state">ไม่พบข้อมูลสัดส่วนงบประมาณ 2570</div>
        ) : (
          <div className="viz-budget-layout">
            {/* Donut SVG */}
            <div className="viz-donut-wrap">
              <svg viewBox="0 0 220 220" className="viz-donut-svg" role="img" aria-label="แผนภูมิโดนัทสัดส่วนงบประมาณ 2570">
                {donutSlices.map((s) => {
                  const isActive = activeMinIdx === s.idx;
                  return (
                    <circle
                      key={s.row.ministry}
                      cx={s.cx}
                      cy={s.cy}
                      r={s.r}
                      fill="none"
                      stroke={s.color}
                      strokeWidth={isActive ? 34 : 28}
                      strokeDasharray={s.dasharray}
                      strokeDashoffset={s.dashoffset}
                      transform={`rotate(-90 ${s.cx} ${s.cy})`}
                      style={{ cursor: 'pointer', transition: 'stroke-width 0.16s ease' }}
                      onMouseEnter={() => setActiveMinIdx(s.idx)}
                      onClick={() => setActiveMinIdx(isActive ? null : s.idx)}
                    />
                  );
                })}
                <text x="110" y="102" textAnchor="middle" className="viz-donut-kpi">
                  {activeMin
                    ? `${activeMin.share_pct.toFixed(1)}%`
                    : `${(totalBudget70 / 1_000_000).toFixed(3)}`}
                </text>
                <text x="110" y="122" textAnchor="middle" className="viz-donut-sub">
                  {activeMin ? shortMinistry(activeMin.ministry).slice(0, 18) : 'ล้านล้านบาท (2570)'}
                </text>
              </svg>
            </div>

            {/* Synchronized Horizontal Bar Comparison */}
            <div className="viz-min-bars">
              {budgetTop10.map((row, idx) => {
                const w70 = (row.budget_2570_mthb / maxMinVal) * 100;
                const w69 = (row.budget_2569_mthb / maxMinVal) * 100;
                const isActive = activeMinIdx === idx;
                const yoy = row.change_pct;
                return (
                  <button
                    key={row.ministry}
                    type="button"
                    className={`viz-min-row ${isActive ? 'active' : ''}`}
                    onMouseEnter={() => setActiveMinIdx(idx)}
                    onClick={() => setActiveMinIdx(isActive ? null : idx)}
                  >
                    <div className="viz-min-row-top">
                      <span className="viz-min-name">
                        <span className="viz-legend-swatch" style={{ background: PALETTE[idx % PALETTE.length] }} />
                        {row.ministry}
                      </span>
                      <span className="viz-min-vals">
                        <strong>{Math.round(row.budget_2570_mthb).toLocaleString()} ลบ.</strong>
                        {yoy !== null && (
                          <span className={`viz-yoy-pill ${yoy >= 0 ? 'up' : 'down'}`}>
                            {yoy >= 0 ? '+' : ''}
                            {yoy.toFixed(1)}%
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="viz-bar-track">
                      <div
                        className="viz-bar-fill-primary"
                        style={{ width: `${Math.max(w70, 1)}%`, background: PALETTE[idx % PALETTE.length] }}
                      />
                      <div
                        className="viz-bar-fill-prev"
                        style={{ width: `${Math.max(w69, 0.5)}%` }}
                        title={`ปี 2569: ${Math.round(row.budget_2569_mthb).toLocaleString()} ลบ.`}
                      />
                    </div>
                  </button>
                );
              })}
              <div className="viz-note" style={{ marginTop: 6 }}>
                แท่งบน (สี) = ปีงบ 2570 · เส้นล่าง (เทา) = ปีงบ 2569 · กดเลือกกระทรวงเพื่อถาม AI เจาะลึก
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
