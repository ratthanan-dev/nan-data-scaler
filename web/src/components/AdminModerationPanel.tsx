import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ShieldCheck, XCircle, RefreshCw, PlusCircle } from 'lucide-react';
import { api, formatThaiDateTime, type AdminSubmissionItem } from '../api';
import { statusBadgeClass } from '../utils';

interface AdminModerationPanelProps {
  authHeaders: Record<string, string> | null;
  provinceNameMap: Record<string, string>;
  onModerationChanged?: () => void;
}

export function AdminModerationPanel({
  authHeaders,
  provinceNameMap,
  onModerationChanged,
}: AdminModerationPanelProps) {
  const [statusFilter, setStatusFilter] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const [items, setItems] = useState<AdminSubmissionItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notesById, setNotesById] = useState<Record<number, string>>({});
  const [busyId, setBusyId] = useState<number | null>(null);
  const [toast, setToast] = useState('');

  const load = useCallback(async () => {
    if (!authHeaders) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.adminSubmissions(authHeaders, statusFilter);
      setItems(res.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถโหลดรายการตรวจอนุมัติได้');
    } finally {
      setLoading(false);
    }
  }, [authHeaders, statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  if (!authHeaders) return null;

  const handleReview = async (
    id: number,
    status: 'approved' | 'rejected' | 'pending',
    registerSource = false
  ) => {
    setBusyId(id);
    setToast('');
    setError('');
    try {
      const res = await api.adminReviewSubmission(authHeaders, id, {
        status,
        review_notes: notesById[id] || '',
        register_source: registerSource,
      });
      setToast(
        registerSource && res.registered_source
          ? `อนุมัติ #${id} และเพิ่มเข้าบัญชี data_sources แล้ว`
          : `อัปเดตสถานะ #${id} เป็น ${status} แล้ว`
      );
      await load();
      onModerationChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'อัปเดตสถานะไม่สำเร็จ');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="card admin-panel" style={{ marginTop: 18 }}>
      <div className="section-header" style={{ marginTop: 0 }}>
        <h2>
          <ShieldCheck size={17} style={{ verticalAlign: '-3px', marginRight: 6, color: 'var(--emerald)' }} />
          Admin Moderation: ตรวจอนุมัติ source_submissions
        </h2>
        <div className="section-actions">
          <select
            className="input"
            style={{ minWidth: 130 }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'pending' | 'approved' | 'rejected' | 'all')}
          >
            <option value="pending">รอตรวจ (pending)</option>
            <option value="approved">อนุมัติแล้ว (approved)</option>
            <option value="rejected">ปฏิเสธ (rejected)</option>
            <option value="all">ทั้งหมด</option>
          </select>
          <button type="button" className="btn btn-sm" onClick={load} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'spin' : ''} /> รีเฟรช
          </button>
        </div>
      </div>

      {toast && <div className="badge badge-ok" style={{ marginBottom: 10 }}>{toast}</div>}
      {error && <div className="alert-banner" style={{ marginBottom: 10 }}><span>{error}</span></div>}

      {loading ? (
        <div className="empty-state">กำลังโหลดรายการคำขอ...</div>
      ) : items.length === 0 ? (
        <div className="empty-state">ไม่มีรายการคำขอในสถานะ “{statusFilter}”</div>
      ) : (
        <div className="admin-sub-list">
          {items.map((item) => (
            <div className="admin-sub-card" key={item.id}>
              <div className="source-mobile-head">
                <strong>#{item.id} · {item.title}</strong>
                <span className={statusBadgeClass(item.status)}>{item.status}</span>
              </div>
              <div className="news-meta">
                <span>{provinceNameMap[item.province_slug] || item.province_slug}</span>
                <span>{item.agency || 'ไม่ระบุหน่วยงาน'}</span>
                <span className="badge badge-neutral">{item.source_type}</span>
                <span>ส่งเมื่อ {formatThaiDateTime(item.created_at)}</span>
              </div>
              <div className="url-break" style={{ fontSize: '0.8rem', color: 'var(--ink-soft)' }}>
                <a href={item.url} target="_blank" rel="noopener noreferrer">{item.url}</a>
              </div>
              {item.notes && (
                <div style={{ fontSize: '0.82rem', color: 'var(--ink-soft)' }}>หมายเหตุผู้ส่ง: {item.notes}</div>
              )}
              <input
                className="input"
                placeholder="บันทึกผลการตรวจ (review_notes)..."
                value={notesById[item.id] ?? item.review_notes ?? ''}
                onChange={(e) => setNotesById((prev) => ({ ...prev, [item.id]: e.target.value }))}
              />
              <div className="tag-row">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busyId === item.id}
                  onClick={() => handleReview(item.id, 'approved', true)}
                >
                  <PlusCircle size={13} /> อนุมัติ + เพิ่มแหล่งข้อมูล
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busyId === item.id}
                  onClick={() => handleReview(item.id, 'approved', false)}
                >
                  <CheckCircle2 size={13} /> อนุมัติ
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busyId === item.id}
                  onClick={() => handleReview(item.id, 'rejected', false)}
                >
                  <XCircle size={13} /> ปฏิเสธ
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
