import React, { useEffect, useMemo, useState } from 'react';
import { Bot, Plus, X } from 'lucide-react';
import { api, type AnalyticsCompareResponse, type ProvinceItem } from '../api';

const SERIES_COLORS = ['#14533c', '#2563eb', '#d97706', '#b85324', '#7c3aed'];

const PRESETS: Array<{ label: string; slugs: string[] }> = [
  { label: '4 เมืองหลัก 4 ภาค', slugs: ['bangkok', 'chiangmai', 'khonkaen', 'phuket'] },
  { label: 'ภาคเหนือตอนบน', slugs: ['chiangmai', 'chiangrai', 'nan', 'lampang', 'phrae'] },
  { label: 'เมืองท่องเที่ยวหลัก', slugs: ['bangkok', 'phuket', 'chonburi', 'chiangmai', 'suratthani'] },
];

interface ProvinceComparePanelProps {
  provinces: ProvinceItem[];
  selectedSlugs: string[];
  onSelectedSlugsChange: (slugs: string[]) => void;
  onAskAi: (prompt: string) => void;
}

export function ProvinceComparePanel({
  provinces,
  selectedSlugs,
  onSelectedSlugsChange,
  onAskAi,
}: ProvinceComparePanelProps) {
  const [data, setData] = useState<AnalyticsCompareResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [addSlug, setAddSlug] = useState('');

  useEffect(() => {
    if (selectedSlugs.length < 2) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    api
      .analyticsCompare(selectedSlugs)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'โหลดข้อมูลเปรียบเทียบไม่สำเร็จ');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedSlugs.join(',')]);

  const activeProvs = useMemo(() => provinces.filter((p) => p.is_active), [provinces]);
  const availableToAdd = useMemo(
    () => activeProvs.filter((p) => !selectedSlugs.includes(p.slug)),
    [activeProvs, selectedSlugs]
  );

  const handleAdd = (slug: string) => {
    if (!slug || selectedSlugs.includes(slug) || selectedSlugs.length >= 5) return;
    onSelectedSlugsChange([...selectedSlugs, slug]);
    setAddSlug('');
  };

  const handleRemove = (slug: string) => {
    if (selectedSlugs.length <= 2) return;
    onSelectedSlugsChange(selectedSlugs.filter((s) => s !== slug));
  };

  const items = data?.provinces || [];

  const metricGroups = useMemo(() => {
    return [
      {
        key: 'pm25',
        label: 'ฝุ่น PM2.5 (µg/m³)',
        values: items.map((p) => p.pm25 ?? 0),
        format: (v: number) => `${v.toFixed(1)}`,
      },
      {
        key: 'egp',
        label: 'มูลค่าสัญญา e-GP (ลบ.)',
        values: items.map((p) => p.egp?.contract_mthb ?? 0),
        format: (v: number) => Math.round(v).toLocaleString(),
      },
      {
        key: 'budget',
        label: 'งบระบุจังหวัด 2570 (ลบ.)',
        values: items.map((p) => p.budget?.budget_2570_mthb ?? 0),
        format: (v: number) => Math.round(v).toLocaleString(),
      },
      {
        key: 'tourism',
        label: 'รายได้ท่องเที่ยว 2568 (ลบ.)',
        values: items.map((p) => p.tourism?.revenue_2568_mthb ?? 0),
        format: (v: number) => Math.round(v).toLocaleString(),
      },
      {
        key: 'traffy',
        label: 'เรื่องแจ้ง Traffy สะสม',
        values: items.map((p) => p.traffy?.total_reports ?? 0),
        format: (v: number) => Math.round(v).toLocaleString(),
      },
    ];
  }, [items]);

  // Overlaid 12-month MOTS tourism revenue line chart
  const monthLabels = useMemo(() => {
    const first = items.find((p) => p.tourism_monthly.length > 0);
    return first ? first.tourism_monthly.map((m) => m.period) : [];
  }, [items]);

  const maxMonthlyRev = useMemo(() => {
    let m = 1;
    for (const p of items) {
      for (const pt of p.tourism_monthly) {
        if (pt.revenue_total_mthb > m) m = pt.revenue_total_mthb;
      }
    }
    return m * 1.1;
  }, [items]);

  const lineW = 680;
  const lineH = 220;
  const padL = 54;
  const padR = 16;
  const padT = 16;
  const padB = 32;
  const plotW = lineW - padL - padR;
  const plotH = lineH - padT - padB;

  const provNamesLabel = items.map((p) => p.name_th).join(', ');

  return (
    <div className="viz-compare-wrap">
      <div className="card">
        <div className="viz-compare-head">
          <div>
            <h3 className="viz-chart-title" style={{ margin: 0 }}>เปรียบเทียบข้อมูล 2–5 จังหวัดเคียงข้างกัน</h3>
            <p className="viz-chart-sub">เทียบค่าสิ่งแวดล้อม PM2.5 ไฟป่า เขื่อน จัดซื้อจัดจ้าง e-GP งบประมาณ 2570 ท่องเที่ยว และ Traffy Fondue</p>
          </div>
          {items.length >= 2 && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() =>
                onAskAi(`เปรียบเทียบจุดเด่นด้านจัดซื้อจัดจ้าง e-GP งบประมาณ 2570 รายได้ท่องเที่ยว และฝุ่น PM2.5 ระหว่างจังหวัด ${provNamesLabel}`)
              }
            >
              <Bot size={14} /> ถาม AI เปรียบเทียบจังหวัดเหล่านี้
            </button>
          )}
        </div>

        {/* Presets & Add Selector */}
        <div className="viz-compare-controls">
          <div className="viz-region-pills">
            {PRESETS.map((pr) => (
              <button
                key={pr.label}
                type="button"
                className="viz-chip"
                onClick={() => onSelectedSlugsChange(pr.slugs)}
              >
                {pr.label}
              </button>
            ))}
          </div>

          {selectedSlugs.length < 5 && (
            <div className="viz-add-prov">
              <select
                className="input viz-select-sm"
                value={addSlug}
                onChange={(e) => setAddSlug(e.target.value)}
                aria-label="เพิ่มจังหวัดเพื่อเปรียบเทียบ"
              >
                <option value="">+ เพิ่มจังหวัด (สูงสุด 5)...</option>
                {availableToAdd.map((p) => (
                  <option key={p.slug} value={p.slug}>
                    {p.name_th} ({p.region})
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!addSlug}
                onClick={() => handleAdd(addSlug)}
              >
                <Plus size={13} /> เพิ่ม
              </button>
            </div>
          )}
        </div>

        {/* Selected Chips */}
        <div className="viz-selected-chips">
          {selectedSlugs.map((slug, idx) => {
            const pObj = provinces.find((p) => p.slug === slug);
            const color = SERIES_COLORS[idx % SERIES_COLORS.length];
            return (
              <span
                key={slug}
                className="viz-prov-chip"
                style={{ borderColor: color }}
              >
                <span className="viz-legend-swatch" style={{ background: color }} />
                {pObj?.name_th || slug}
                {selectedSlugs.length > 2 && (
                  <button
                    type="button"
                    className="viz-chip-remove"
                    onClick={() => handleRemove(slug)}
                    aria-label={`นำ ${pObj?.name_th || slug} ออก`}
                  >
                    <X size={12} />
                  </button>
                )}
              </span>
            );
          })}
        </div>
      </div>

      {error && <div className="alert-banner">{error}</div>}
      {loading && <div className="empty-state">กำลังรวบรวมข้อมูลเปรียบเทียบ {selectedSlugs.length} จังหวัด...</div>}

      {!loading && items.length >= 2 && (
        <>
          {/* Normalized Grouped Comparison Bars */}
          <div className="viz-compare-charts">
            <section className="card">
              <h4 className="viz-subcard-title">เปรียบเทียบสัดส่วนแต่ละตัวชี้วัด (เทียบค่าสูงสุด = 100%)</h4>
              <div className="viz-norm-grid">
                {metricGroups.map((mg) => {
                  const maxVal = Math.max(...mg.values, 1);
                  return (
                    <div key={mg.key} className="viz-norm-group">
                      <div className="viz-norm-label">{mg.label}</div>
                      {items.map((p, idx) => {
                        const v = mg.values[idx];
                        const pct = (v / maxVal) * 100;
                        const color = SERIES_COLORS[idx % SERIES_COLORS.length];
                        return (
                          <div key={p.slug} className="viz-norm-bar-row">
                            <span className="viz-norm-prov">{p.name_th}</span>
                            <div className="viz-norm-track">
                              <div
                                className="viz-norm-fill"
                                style={{ width: `${Math.max(v > 0 ? pct : 0, 1)}%`, background: color }}
                              />
                            </div>
                            <span className="viz-norm-val">{mg.format(v)}</span>
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Overlaid Monthly Tourism Trend */}
            {monthLabels.length > 0 && (
              <section className="card">
                <h4 className="viz-subcard-title">แนวโน้มรายได้ท่องเที่ยวรายเดือน (ล้านบาท · 12 เดือนล่าสุด)</h4>
                <svg viewBox={`0 0 ${lineW} ${lineH}`} className="viz-chart-svg" role="img" aria-label="กราฟเส้นเปรียบเทียบรายได้ท่องเที่ยว">
                  {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                    const y = padT + plotH * (1 - frac);
                    return (
                      <g key={frac}>
                        <line x1={padL} x2={lineW - padR} y1={y} y2={y} stroke="var(--border)" strokeDasharray={frac === 0 ? undefined : '3 3'} />
                        <text x={padL - 6} y={y + 4} textAnchor="end" className="viz-axis-text">
                          {Math.round(maxMonthlyRev * frac).toLocaleString()}
                        </text>
                      </g>
                    );
                  })}
                  {items.map((p, idx) => {
                    const color = SERIES_COLORS[idx % SERIES_COLORS.length];
                    const d = p.tourism_monthly
                      .map((pt, i) => {
                        const x = padL + (i / Math.max(monthLabels.length - 1, 1)) * plotW;
                        const y = padT + plotH - (pt.revenue_total_mthb / maxMonthlyRev) * plotH;
                        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
                      })
                      .join(' ');
                    return <path key={p.slug} d={d} fill="none" stroke={color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />;
                  })}
                  {monthLabels.map((lbl, i) => {
                    if (i % 2 !== 0 && i !== monthLabels.length - 1) return null;
                    const x = padL + (i / Math.max(monthLabels.length - 1, 1)) * plotW;
                    return (
                      <text key={lbl} x={x} y={lineH - 8} textAnchor="middle" className="viz-axis-text">
                        {lbl}
                      </text>
                    );
                  })}
                </svg>
                <div className="viz-legend-items" style={{ marginTop: 8 }}>
                  {items.map((p, idx) => (
                    <span key={p.slug} className="viz-legend-item">
                      <span className="viz-legend-swatch" style={{ background: SERIES_COLORS[idx % SERIES_COLORS.length] }} />
                      {p.name_th}
                    </span>
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* Side-by-Side Comparison Table */}
          <section className="card">
            <h4 className="viz-subcard-title" style={{ marginBottom: 10 }}>ตารางเปรียบเทียบตัวชี้วัดทั้งหมด</h4>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>ตัวชี้วัด</th>
                    {items.map((p, idx) => (
                      <th key={p.slug}>
                        <span className="viz-legend-swatch" style={{ background: SERIES_COLORS[idx % SERIES_COLORS.length], marginRight: 6 }} />
                        {p.name_th}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>ภูมิภาค / จำนวนอำเภอ</td>
                    {items.map((p) => <td key={p.slug}>{p.region} · {p.district_count}</td>)}
                  </tr>
                  <tr>
                    <td>ฝุ่น PM2.5 สูงสุด (µg/m³)</td>
                    {items.map((p) => <td key={p.slug}>{p.pm25 !== null ? `${p.pm25} (${p.pm25_status || ''})` : '—'}</td>)}
                  </tr>
                  <tr>
                    <td>จุดความร้อนไฟป่า 24 ชม.</td>
                    {items.map((p) => <td key={p.slug}>{p.hotspots_24h.toLocaleString()} จุด</td>)}
                  </tr>
                  <tr>
                    <td>ปริมาณน้ำเขื่อนเฉลี่ย (%)</td>
                    {items.map((p) => <td key={p.slug}>{p.dam_avg_pct !== null ? `${p.dam_avg_pct}% (${p.dam_count} เขื่อน)` : '—'}</td>)}
                  </tr>
                  <tr>
                    <td>มูลค่าสัญญา e-GP (ล้านบาท)</td>
                    {items.map((p) => <td key={p.slug}>{p.egp ? `${p.egp.contract_mthb.toLocaleString('th-TH', { maximumFractionDigits: 2 })} (#${p.egp.rank})` : '—'}</td>)}
                  </tr>
                  <tr>
                    <td>จำนวนสัญญา / ก่อสร้าง GPS</td>
                    {items.map((p) => <td key={p.slug}>{p.egp ? `${p.egp.contracts.toLocaleString()} / ${p.egp.gps_projects.toLocaleString()} จุด` : '—'}</td>)}
                  </tr>
                  <tr>
                    <td>e-bidding ผู้เสนอราคารายเดียว</td>
                    {items.map((p) => <td key={p.slug}>{p.egp?.single_bidder_projects !== null && p.egp?.single_bidder_projects !== undefined ? `${p.egp.single_bidder_projects} โครงการ` : '—'}</td>)}
                  </tr>
                  <tr>
                    <td>งบระบุจังหวัด 2570 (ล้านบาท)</td>
                    {items.map((p) => <td key={p.slug}>{p.budget?.budget_2570_mthb !== null && p.budget?.budget_2570_mthb !== undefined ? Math.round(p.budget.budget_2570_mthb).toLocaleString() : '—'}</td>)}
                  </tr>
                  <tr>
                    <td>รายได้ท่องเที่ยว 2568 (ล้านบาท)</td>
                    {items.map((p) => <td key={p.slug}>{p.tourism ? `${Math.round(p.tourism.revenue_2568_mthb).toLocaleString()} (#${p.tourism.rank})` : '—'}</td>)}
                  </tr>
                  <tr>
                    <td>อัตราเข้าพักเฉลี่ย 2568 (%)</td>
                    {items.map((p) => <td key={p.slug}>{p.tourism?.occupancy_2568_pct !== null && p.tourism?.occupancy_2568_pct !== undefined ? `${p.tourism.occupancy_2568_pct.toFixed(1)}%` : '—'}</td>)}
                  </tr>
                  <tr>
                    <td>รายได้ 9 ด. ปี 2569 YoY (%)</td>
                    {items.map((p) => (
                      <td key={p.slug}>
                        {p.tourism?.yoy_9m_pct !== null && p.tourism?.yoy_9m_pct !== undefined
                          ? `${p.tourism.yoy_9m_pct >= 0 ? '+' : ''}${p.tourism.yoy_9m_pct.toFixed(1)}%`
                          : '—'}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>Traffy Fondue (เรื่อง / แก้เสร็จ)</td>
                    {items.map((p) => (
                      <td key={p.slug}>
                        {p.traffy?.total_reports !== null && p.traffy?.total_reports !== undefined
                          ? `${p.traffy.total_reports.toLocaleString()} (${p.traffy.resolve_rate_pct ?? '—'}%)`
                          : '—'}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
