import React from 'react';
import { Send, AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import {
  formatThaiDateTime,
  type DataSourceItem,
  type ObservabilityHealthResponse,
  type ProvinceItem,
  type SyncRunItem,
} from '../api';
import type { SubmissionRow } from '../firebase';
import { statusBadgeClass } from '../utils';
import { AdminModerationPanel } from './AdminModerationPanel';

export interface SubFormState {
  province_slug: string;
  title: string;
  agency: string;
  url: string;
  source_type: string;
  notes: string;
}

interface SourcesTabProps {
  selectedProvince: string;
  provinceDisplayName: string;
  activeCount: number;
  sources: DataSourceItem[];
  provinces: ProvinceItem[];
  provinceNameMap: Record<string, string>;
  syncRuns: SyncRunItem[];
  subForm: SubFormState;
  onSubFormChange: React.Dispatch<React.SetStateAction<SubFormState>>;
  subMessage: string;
  onSubmitSource: (e: React.FormEvent) => void;
  submissions: SubmissionRow[];
  onSelectProvince: (slug: string) => void;
  health?: ObservabilityHealthResponse | null;
  adminAuthHeaders?: Record<string, string> | null;
  onModerationChanged?: () => void;
}

export function SourcesTab({
  selectedProvince,
  provinceDisplayName,
  activeCount,
  sources,
  provinces,
  provinceNameMap,
  syncRuns,
  subForm,
  onSubFormChange,
  subMessage,
  onSubmitSource,
  submissions,
  onSelectProvince,
  health = null,
  adminAuthHeaders = null,
  onModerationChanged,
}: SourcesTabProps) {
  return (
    <>
      {health && (
        <div className="card obs-health-card" style={{ marginBottom: 18 }}>
          <div className="section-header" style={{ marginTop: 0 }}>
            <h2>
              {health.overall_status === 'healthy' ? (
                <CheckCircle2 size={17} style={{ verticalAlign: '-3px', marginRight: 6, color: 'var(--emerald)' }} />
              ) : (
                <AlertTriangle size={17} style={{ verticalAlign: '-3px', marginRight: 6, color: health.overall_status === 'critical' ? 'var(--terracotta)' : 'var(--amber)' }} />
              )}
              Observability: สุขภาพ Connector ({provinceDisplayName})
            </h2>
            <span className={`badge ${health.overall_status === 'healthy' ? 'badge-ok' : health.overall_status === 'critical' ? 'badge-alert' : 'badge-warn'}`}>
              {health.overall_status.toUpperCase()}
            </span>
          </div>
          <div className="kpi-grid obs-kpi-grid">
            <div className="kpi-card">
              <div className="kpi-value">{health.healthy_count.toLocaleString()}</div>
              <div className="kpi-label">ปกติ (ok)</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-value">{health.failing_count.toLocaleString()}</div>
              <div className="kpi-label">ล้มเหลว (error)</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-value">{health.critical_alert_count.toLocaleString()}</div>
              <div className="kpi-label">แจ้งเตือน (≥{health.failure_threshold} ครั้งติด)</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-value">{health.stale_count.toLocaleString()}</div>
              <div className="kpi-label"><Clock size={12} style={{ verticalAlign: '-1px', marginRight: 3 }} />ค้างเกิน {health.stale_hours_threshold} ชม.</div>
            </div>
          </div>
          {health.consecutive_alerts.length > 0 && (
            <div className="alert-banner" style={{ marginTop: 12 }}>
              <div>
                <strong>แจ้งเตือน Connector ล้มเหลวติดต่อกัน ({health.consecutive_alerts.length} รายการ):</strong>
                <div style={{ fontSize: '0.82rem', marginTop: 4 }}>
                  {health.consecutive_alerts.slice(0, 5).map((a) => `${a.id} (${a.consecutive_failures}x)`).join(' · ')}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <AdminModerationPanel
        authHeaders={adminAuthHeaders}
        provinceNameMap={provinceNameMap}
        onModerationChanged={onModerationChanged}
      />

      <div className="card" style={{ marginBottom: 18 }}>
        <div className="section-header" style={{ marginTop: 0 }}>
          <h2>สถานะแหล่งข้อมูล · {provinceDisplayName}</h2>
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
          {sources.slice(0, 24).map((s) => (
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
          {sources.length > 24 && (
            <div style={{ fontSize: '0.8rem', color: 'var(--ink-muted)', textAlign: 'center', paddingTop: 4 }}>
              แสดง 24 จาก {sources.length} แหล่งข้อมูล — เลือกจังหวัดด้านบนเพื่อดูรายจังหวัด
            </div>
          )}
        </div>
      </div>

      <div className="two-col">
        <div className="card">
          <div className="section-header" style={{ marginTop: 0 }}>
            <h2>จังหวัดที่รองรับ ({activeCount}/{provinces.length || 77})</h2>
            <span className="section-meta">แตะจังหวัดที่เปิดแล้วเพื่อสลับมุมมอง</span>
          </div>
          <div className="table-wrap desktop-only-table">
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
                  <tr
                    key={p.slug}
                    className={p.is_active ? 'province-row-clickable' : undefined}
                    onClick={p.is_active ? () => onSelectProvince(p.slug) : undefined}
                  >
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{p.code}</td>
                    <td>
                      <strong>{p.name_th}</strong> <span style={{ color: 'var(--ink-muted)', fontSize: '0.8rem' }}>({p.name_en})</span>
                    </td>
                    <td>{p.region}</td>
                    <td>{p.district_count}</td>
                    <td>
                      <span className={`badge ${p.is_active ? 'badge-ok' : 'badge-neutral'}`}>
                        {p.is_active ? 'เปิดใช้งานแล้ว' : 'เฟสถัดไป'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mobile-only-cards">
            {provinces.map((p) =>
              p.is_active ? (
                <button
                  type="button"
                  key={`pm-${p.slug}`}
                  className={`province-mobile-card is-active ${selectedProvince === p.slug ? 'is-selected' : ''}`}
                  onClick={() => onSelectProvince(p.slug)}
                >
                  <div className="province-mobile-info">
                    <span className="province-mobile-name">{p.name_th}</span>
                    <span className="province-mobile-meta">
                      รหัส {p.code} · {p.region} · {p.district_count} อำเภอ
                    </span>
                  </div>
                  <span className="badge badge-ok">เปิดใช้งานแล้ว</span>
                </button>
              ) : (
                <div key={`pm-${p.slug}`} className="province-mobile-card">
                  <div className="province-mobile-info">
                    <span className="province-mobile-name">{p.name_th}</span>
                    <span className="province-mobile-meta">
                      รหัส {p.code} · {p.region} · {p.district_count} อำเภอ
                    </span>
                  </div>
                  <span className="badge badge-neutral">เฟสถัดไป</span>
                </div>
              )
            )}
          </div>

          <div className="section-header">
            <h2>ประวัติการอัปเดตล่าสุด</h2>
          </div>
          <div className="table-wrap desktop-only-table">
            <table>
              <thead>
                <tr>
                  <th>จังหวัด</th>
                  <th>เวลา</th>
                  <th>ตรวจ</th>
                  <th>เพิ่ม/อัปเดต</th>
                  <th>ข้าม</th>
                  <th>สถานะ</th>
                </tr>
              </thead>
              <tbody>
                {syncRuns.map((sr) => (
                  <tr key={sr.id}>
                    <td>{provinceNameMap[sr.province_slug] || sr.province_slug}</td>
                    <td>{formatThaiDateTime(sr.started_at)}</td>
                    <td>{sr.items_checked}</td>
                    <td>{sr.items_inserted + sr.items_updated}</td>
                    <td>{sr.items_skipped}</td>
                    <td><span className={statusBadgeClass(sr.status)}>{sr.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mobile-only-cards">
            {syncRuns.map((sr) => (
              <div className="source-mobile-card" key={`srm-${sr.id}`}>
                <div className="source-mobile-head">
                  <strong style={{ fontSize: '0.9rem' }}>
                    {provinceNameMap[sr.province_slug] || sr.province_slug}
                  </strong>
                  <span className={statusBadgeClass(sr.status)}>{sr.status}</span>
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--ink-soft)' }}>
                  {formatThaiDateTime(sr.started_at)}
                </div>
                <div className="news-meta">
                  <span>
                    ตรวจ {sr.items_checked} · เพิ่ม/อัปเดต {sr.items_inserted + sr.items_updated} · ข้าม {sr.items_skipped}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="section-header" style={{ marginTop: 0 }}>
            <h2>เสนอแหล่งข้อมูลรัฐเพิ่มเติม</h2>
            <span className="section-meta">ช่วยเพิ่มความครอบคลุม{provinceDisplayName}</span>
          </div>
          <form className="form-grid" onSubmit={onSubmitSource}>
            <div className="form-field full">
              <label htmlFor="sub-title">ชื่อชุดข้อมูลหรือเว็บไซต์หน่วยงาน</label>
              <input
                id="sub-title"
                className="input"
                required
                value={subForm.title}
                onChange={(e) => onSubFormChange((s) => ({ ...s, title: e.target.value }))}
                placeholder="เช่น ข้อมูลประกาศจัดซื้อจัดจ้าง อบจ.น่าน"
              />
            </div>
            <div className="form-field">
              <label htmlFor="sub-agency">หน่วยงานเจ้าของข้อมูล</label>
              <input
                id="sub-agency"
                className="input"
                value={subForm.agency}
                onChange={(e) => onSubFormChange((s) => ({ ...s, agency: e.target.value }))}
                placeholder="เช่น องค์การบริหารส่วนจังหวัดน่าน"
              />
            </div>
            <div className="form-field">
              <label htmlFor="sub-type">ประเภทแหล่งข้อมูล</label>
              <select
                id="sub-type"
                className="input"
                value={subForm.source_type}
                onChange={(e) => onSubFormChange((s) => ({ ...s, source_type: e.target.value }))}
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
                onChange={(e) => onSubFormChange((s) => ({ ...s, url: e.target.value }))}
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
                onChange={(e) => onSubFormChange((s) => ({ ...s, notes: e.target.value }))}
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
  );
}
