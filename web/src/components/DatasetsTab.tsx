import React, { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { Bookmark, ChevronRight, Search, Sparkles } from 'lucide-react';
import {
  CATEGORY_LABELS,
  formatThaiDateTime,
  type DatasetItem,
  type SearchMeta,
} from '../api';

interface DatasetsTabProps {
  user: User | null;
  selectedProvince: string;
  provinceDisplayName: string;
  datasets: DatasetItem[];
  datasetTotal: number;
  dsQuery: string;
  dsCategory: string;
  dsFormat: string;
  dsHybrid: boolean;
  searchMeta: SearchMeta | null;
  onDsQueryChange: (value: string) => void;
  onDsCategoryChange: (value: string) => void;
  onDsFormatChange: (value: string) => void;
  onDsHybridChange: (value: boolean) => void;
  onLoadDatasets: (q: string, cat: string, fmt: string, prov: string, appendOffset: number, hybrid?: boolean) => void;
  loadingDatasets: boolean;
  loadingMoreDatasets: boolean;
  bookmarkIds: Set<string>;
  onToggleBookmark: (datasetId: string) => void;
  onOpenDetail: (ds: DatasetItem) => void;
  formatProvShort: (slug: string) => string;
}

export function DatasetsTab({
  user,
  selectedProvince,
  provinceDisplayName,
  datasets,
  datasetTotal,
  dsQuery,
  dsCategory,
  dsFormat,
  dsHybrid,
  searchMeta,
  onDsQueryChange,
  onDsCategoryChange,
  onDsFormatChange,
  onDsHybridChange,
  onLoadDatasets,
  loadingDatasets,
  loadingMoreDatasets,
  bookmarkIds,
  onToggleBookmark,
  onOpenDetail,
  formatProvShort,
}: DatasetsTabProps) {
  const [pressedCardId, setPressedCardId] = useState<string | null>(null);
  const [cardRipple, setCardRipple] = useState<{ id: string; x: number; y: number; key: number } | null>(null);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const tapOpenTimerRef = useRef<number | null>(null);
  const tapClearTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (tapOpenTimerRef.current) window.clearTimeout(tapOpenTimerRef.current);
      if (tapClearTimerRef.current) window.clearTimeout(tapClearTimerRef.current);
    };
  }, []);

  const triggerCardTap = (ds: DatasetItem, el: HTMLElement, clientX?: number, clientY?: number) => {
    const rect = el.getBoundingClientRect();
    const hasCoords = typeof clientX === 'number' && typeof clientY === 'number' && (clientX !== 0 || clientY !== 0);
    const x = hasCoords ? clientX - rect.left : rect.width / 2;
    const y = hasCoords ? clientY - rect.top : rect.height / 2;
    const key = Date.now();
    setPressedCardId(ds.id);
    setCardRipple({ id: ds.id, x, y, key });

    if (tapOpenTimerRef.current) window.clearTimeout(tapOpenTimerRef.current);
    if (tapClearTimerRef.current) window.clearTimeout(tapClearTimerRef.current);

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      setPressedCardId(null);
      setCardRipple(null);
      onOpenDetail(ds);
      return;
    }

    tapOpenTimerRef.current = window.setTimeout(() => {
      setPressedCardId((prev) => (prev === ds.id ? null : prev));
      onOpenDetail(ds);
    }, 110);

    tapClearTimerRef.current = window.setTimeout(() => {
      setCardRipple((prev) => (prev?.key === key ? null : prev));
    }, 480);
  };

  return (
    <>
      <div className="section-header" style={{ marginTop: 0 }}>
        <h2>คลังชุดข้อมูลเปิด · {provinceDisplayName} ({datasetTotal.toLocaleString()} รายการ)</h2>
        <span className="section-meta">
          {user ? `บันทึกไว้แล้ว ${bookmarkIds.size} รายการ` : 'เข้าสู่ระบบเพื่อบันทึกชุดข้อมูลโปรด'}
        </span>
      </div>

      <form
        className="filter-bar"
        onSubmit={(e) => {
          e.preventDefault();
          onLoadDatasets(dsQuery, dsCategory, dsFormat, selectedProvince, 0, dsHybrid);
        }}
      >
        <input
          className="input"
          placeholder="ค้นหาชื่อชุดข้อมูล หน่วยงาน หรือคำพ้อง เช่น น้ำท่วม, โรงพยาบาล..."
          value={dsQuery}
          onChange={(e) => onDsQueryChange(e.target.value)}
        />
        <select
          className="input"
          value={dsCategory}
          onChange={(e) => {
            onDsCategoryChange(e.target.value);
            onLoadDatasets(dsQuery, e.target.value, dsFormat, selectedProvince, 0, dsHybrid);
          }}
        >
          {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
        <select
          className="input"
          value={dsFormat}
          onChange={(e) => {
            onDsFormatChange(e.target.value);
            onLoadDatasets(dsQuery, dsCategory, e.target.value, selectedProvince, 0, dsHybrid);
          }}
        >
          <option value="all">ทุกไฟล์</option>
          <option value="CSV">CSV</option>
          <option value="XLSX">XLSX</option>
          <option value="XLS">XLS</option>
          <option value="PDF">PDF</option>
          <option value="JSON">JSON</option>
          <option value="TABLE">TABLE</option>
        </select>
        <button type="submit" className="btn btn-primary">
          <Search size={15} /> กรองข้อมูล
        </button>
      </form>

      <div className="hybrid-search-bar">
        <button
          type="button"
          className={`hybrid-toggle-pill ${dsHybrid ? 'active' : ''}`}
          aria-pressed={dsHybrid}
          onClick={() => onDsHybridChange(!dsHybrid)}
        >
          <Sparkles size={13} />
          <span>ค้นหาความหมาย AI (Hybrid RRF)</span>
        </button>
        {searchMeta && dsQuery.trim() && (
          <div className="hybrid-meta-row">
            <span className="badge badge-teal">
              {searchMeta.engine === 'hybrid_rrf_pgvector' ? 'pgvector + RRF' : 'Hybrid RRF'}
            </span>
            {searchMeta.expanded_terms.length > 0 && (
              <span className="hybrid-meta-text">
                ขยายคำพ้อง: <strong>{searchMeta.expanded_terms.join(', ')}</strong>
              </span>
            )}
          </div>
        )}
      </div>

      {loadingDatasets ? (
        <div className="empty-state">กำลังค้นหาชุดข้อมูล...</div>
      ) : datasets.length === 0 ? (
        <div className="empty-state">ไม่พบชุดข้อมูลที่ตรงกับเงื่อนไข</div>
      ) : (
        <>
          <div className="dataset-grid">
            {datasets.map((ds) => {
              const saved = bookmarkIds.has(ds.id);
              const isPressed = pressedCardId === ds.id;
              const activeRipple = cardRipple?.id === ds.id ? cardRipple : null;
              return (
                <article
                  className={`dataset-card dataset-card-clickable ${isPressed ? 'is-pressed' : ''}`}
                  key={ds.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`ดูรายละเอียด ${ds.title}`}
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).closest('button')) return;
                    pointerStartRef.current = { x: e.clientX, y: e.clientY };
                    setPressedCardId(ds.id);
                  }}
                  onPointerMove={(e) => {
                    if (!pointerStartRef.current || pressedCardId !== ds.id) return;
                    const dx = e.clientX - pointerStartRef.current.x;
                    const dy = e.clientY - pointerStartRef.current.y;
                    if (Math.hypot(dx, dy) > 8) {
                      pointerStartRef.current = null;
                      setPressedCardId(null);
                    }
                  }}
                  onPointerUp={() => {
                    pointerStartRef.current = null;
                    window.setTimeout(() => {
                      setPressedCardId((prev) => (prev === ds.id ? null : prev));
                    }, 130);
                  }}
                  onPointerCancel={() => {
                    pointerStartRef.current = null;
                    setPressedCardId((prev) => (prev === ds.id ? null : prev));
                  }}
                  onClick={(e) => {
                    if (window.getSelection()?.toString()) return;
                    triggerCardTap(ds, e.currentTarget, e.clientX, e.clientY);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      triggerCardTap(ds, e.currentTarget);
                    }
                  }}
                >
                  {activeRipple && (
                    <span
                      key={activeRipple.key}
                      className="tap-ripple"
                      style={{ left: activeRipple.x, top: activeRipple.y }}
                      aria-hidden="true"
                    />
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                    <div className="tag-row">
                      <span className="badge badge-teal">{CATEGORY_LABELS[ds.category] || ds.category}</span>
                      {selectedProvince === 'all' && (
                        <span className="badge badge-neutral">
                          {formatProvShort(ds.province_slug)}
                        </span>
                      )}
                      {typeof ds.score === 'number' && dsQuery.trim() && (
                        <span className="badge badge-ok" title={`RRF score (${(ds.match_sources || []).join(' + ')})`}>
                          {ds.score.toFixed(2)}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-icon"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleBookmark(ds.id);
                      }}
                      onKeyDown={(e) => e.stopPropagation()}
                      title={saved ? 'นำออกจากรายการโปรด' : 'บันทึกไว้ดูภายหลัง'}
                      aria-label={saved ? 'นำออกจากรายการโปรด' : 'บันทึกไว้ดูภายหลัง'}
                      style={saved ? { color: 'var(--emerald)', borderColor: 'var(--emerald)', background: 'var(--emerald-soft)' } : undefined}
                    >
                      <Bookmark size={14} fill={saved ? 'currentColor' : 'none'} />
                    </button>
                  </div>
                  <h3 className="dataset-title">{ds.title}</h3>
                  <p className="dataset-desc">{ds.description || 'ชุดข้อมูลเปิดเผยโดยหน่วยงานภาครัฐ'}</p>
                  <div className="tag-row">
                    {(ds.formats || []).slice(0, 4).map((f) => (
                      <span className="badge badge-neutral" key={f}>{f}</span>
                    ))}
                  </div>
                  <div className="news-meta">
                    <span>{ds.organization}</span>
                  </div>
                  <div className="card-footer">
                    <span style={{ fontSize: '0.76rem', color: 'var(--ink-muted)' }}>
                      อัปเดต {formatThaiDateTime(ds.source_modified_at || ds.updated_at)}
                    </span>
                    <span className="dataset-card-cta">
                      ดูรายละเอียด <ChevronRight size={15} className="dataset-card-arrow" />
                    </span>
                  </div>
                </article>
              );
            })}
          </div>

          {datasets.length < datasetTotal && (
            <div className="load-more-wrap">
              <span className="load-more-meta">
                แสดง {datasets.length.toLocaleString()} จาก {datasetTotal.toLocaleString()} ชุดข้อมูล
              </span>
              <button
                type="button"
                className="btn"
                disabled={loadingMoreDatasets}
                onClick={() => onLoadDatasets(dsQuery, dsCategory, dsFormat, selectedProvince, datasets.length)}
              >
                {loadingMoreDatasets ? 'กำลังโหลด...' : 'โหลดเพิ่มเติม'}
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}
