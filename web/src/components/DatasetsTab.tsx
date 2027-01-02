import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { Bookmark, ChevronRight, LogIn, Search, Sparkles, X } from 'lucide-react';
import {
  CATEGORY_LABELS,
  formatThaiDateTime,
  type DatasetItem,
  type SearchMeta,
} from '../api';

export interface BookmarkAuthPromptState {
  open: boolean;
  pendingDatasetId: string | null;
  reason: 'save' | 'filter';
}

type DatasetSortKey = 'relevance' | 'newest' | 'title_asc';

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
  showBookmarksOnly: boolean;
  onToggleBookmarksOnly: () => void;
  bookmarkedDatasets: DatasetItem[];
  loadingBookmarkedDatasets: boolean;
  bookmarkAuthPrompt: BookmarkAuthPromptState;
  onConfirmBookmarkSignIn: () => void;
  onDismissBookmarkPrompt: () => void;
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
  showBookmarksOnly,
  onToggleBookmarksOnly,
  bookmarkedDatasets,
  loadingBookmarkedDatasets,
  bookmarkAuthPrompt,
  onConfirmBookmarkSignIn,
  onDismissBookmarkPrompt,
  onToggleBookmark,
  onOpenDetail,
  formatProvShort,
}: DatasetsTabProps) {
  const [pressedCardId, setPressedCardId] = useState<string | null>(null);
  const [cardRipple, setCardRipple] = useState<{ id: string; x: number; y: number; key: number } | null>(null);
  const [sortBy, setSortBy] = useState<DatasetSortKey>(() => (dsQuery.trim() ? 'relevance' : 'newest'));
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const tapOpenTimerRef = useRef<number | null>(null);
  const tapClearTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (tapOpenTimerRef.current) window.clearTimeout(tapOpenTimerRef.current);
      if (tapClearTimerRef.current) window.clearTimeout(tapClearTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!bookmarkAuthPrompt.open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismissBookmarkPrompt();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [bookmarkAuthPrompt.open, onDismissBookmarkPrompt]);

  useEffect(() => {
    if (!dsQuery.trim() && sortBy === 'relevance') {
      setSortBy('newest');
    }
  }, [dsQuery, sortBy]);

  const displayedDatasets = useMemo(() => {
    let list: DatasetItem[];
    if (showBookmarksOnly) {
      const q = dsQuery.trim().toLowerCase();
      list = bookmarkedDatasets.filter((ds) => {
        if (dsCategory !== 'all' && ds.category !== dsCategory) return false;
        if (dsFormat !== 'all' && !(ds.formats || []).some((f) => f.toUpperCase() === dsFormat.toUpperCase())) {
          return false;
        }
        if (q) {
          const hay = `${ds.title} ${ds.description || ''} ${ds.organization || ''} ${(ds.tags || []).join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    } else {
      list = [...datasets];
    }

    if (sortBy === 'newest') {
      list.sort((a, b) => {
        const tA = Date.parse(a.source_modified_at || a.updated_at || '') || 0;
        const tB = Date.parse(b.source_modified_at || b.updated_at || '') || 0;
        return tB - tA;
      });
    } else if (sortBy === 'title_asc') {
      list.sort((a, b) => (a.title || '').localeCompare(b.title || '', 'th'));
    } else if (sortBy === 'relevance' && dsQuery.trim()) {
      list.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    }

    return list;
  }, [showBookmarksOnly, bookmarkedDatasets, datasets, dsQuery, dsCategory, dsFormat, sortBy]);

  const hasActiveFilters = Boolean(
    dsQuery.trim() || dsCategory !== 'all' || dsFormat !== 'all' || showBookmarksOnly
  );

  const clearAllFilters = () => {
    onDsQueryChange('');
    onDsCategoryChange('all');
    onDsFormatChange('all');
    if (showBookmarksOnly) onToggleBookmarksOnly();
    setSortBy('newest');
    onLoadDatasets('', 'all', 'all', selectedProvince, 0, dsHybrid);
  };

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

  const isLoadingList = showBookmarksOnly ? loadingBookmarkedDatasets : loadingDatasets;
  const visibleCount = showBookmarksOnly ? displayedDatasets.length : datasetTotal;
  const showingClientSortedSubset = !showBookmarksOnly && datasets.length < datasetTotal && sortBy === 'title_asc';

  return (
    <>
      <div className="section-header" style={{ marginTop: 0 }}>
        <h2>
          {showBookmarksOnly
            ? `ชุดข้อมูลที่บันทึกไว้ (${visibleCount.toLocaleString()} รายการ)`
            : `คลังชุดข้อมูลเปิด · ${provinceDisplayName} (${visibleCount.toLocaleString()} รายการ)`}
        </h2>
        <span className="section-meta">
          {user ? (
            <button
              type="button"
              className="bookmark-count-btn"
              onClick={onToggleBookmarksOnly}
            >
              {showBookmarksOnly
                ? 'กลับไปดูชุดข้อมูลทั้งหมด'
                : `บันทึกไว้แล้ว ${bookmarkIds.size} รายการ`}
            </button>
          ) : (
            'เข้าสู่ระบบเพื่อบันทึกชุดข้อมูลโปรด'
          )}
        </span>
      </div>

      {showBookmarksOnly && (
        <div className="bookmarks-mode-banner" role="status">
          <span className="bookmarks-mode-banner-text">
            <Bookmark size={15} fill="currentColor" />
            กำลังแสดงเฉพาะชุดข้อมูลที่คุณบันทึกไว้ข้ามทุกจังหวัด
          </span>
          <button type="button" className="btn btn-sm" onClick={onToggleBookmarksOnly}>
            แสดงทั้งหมด
          </button>
        </div>
      )}

      <form
        className="filter-bar"
        onSubmit={(e) => {
          e.preventDefault();
          if (dsQuery.trim()) setSortBy('relevance');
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
          aria-label="กรองตามหมวดหมู่"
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
          aria-label="กรองตามรูปแบบไฟล์"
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

      <div className="datasets-toolbar-row">
        <div className="datasets-toolbar-pills">
          <button
            type="button"
            className={`hybrid-toggle-pill ${dsHybrid ? 'active' : ''}`}
            aria-pressed={dsHybrid}
            title="ค้นหาความหมายด้วย AI (Hybrid RRF)"
            onClick={() => onDsHybridChange(!dsHybrid)}
          >
            <Sparkles size={13} />
            <span>ค้นหาอัจฉริยะ</span>
          </button>

          <button
            type="button"
            className={`hybrid-toggle-pill ${showBookmarksOnly ? 'active' : ''}`}
            aria-pressed={showBookmarksOnly}
            onClick={onToggleBookmarksOnly}
          >
            <Bookmark size={13} fill={showBookmarksOnly ? 'currentColor' : 'none'} />
            <span>ที่บันทึกไว้{user ? ` (${bookmarkIds.size})` : ''}</span>
          </button>

          {searchMeta && dsQuery.trim() && !showBookmarksOnly && (
            <div className="hybrid-meta-row">
              <span
                className="badge badge-teal"
                title={
                  searchMeta.engine === 'hybrid_rrf_pgvector'
                    ? 'ใช้ pgvector ร่วมกับ RRF'
                    : 'ใช้ Hybrid RRF'
                }
              >
                AI + คำค้น
              </span>
              {searchMeta.expanded_terms.length > 0 && (
                <span className="hybrid-meta-text">
                  คำพ้องที่ขยาย: <strong>{searchMeta.expanded_terms.join(', ')}</strong>
                </span>
              )}
            </div>
          )}
        </div>

        <div className="datasets-toolbar-right">
          <label className="dataset-sort-label" htmlFor="dataset-sort-select">เรียงตาม</label>
          <select
            id="dataset-sort-select"
            className="input dataset-sort-select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as DatasetSortKey)}
          >
            {dsQuery.trim() && <option value="relevance">เกี่ยวข้องสุด</option>}
            <option value="newest">อัปเดตล่าสุด</option>
            <option value="title_asc">ชื่อ ก–ฮ</option>
          </select>
        </div>
      </div>

      {showingClientSortedSubset && (
        <div className="dataset-sort-hint">
          เรียงตามชื่อ ก–ฮ เฉพาะ {datasets.length.toLocaleString()} รายการที่โหลดอยู่ตอนนี้
        </div>
      )}

      {hasActiveFilters && (
        <div className="active-filters-bar" aria-label="ตัวกรองที่ใช้งานอยู่">
          <span className="active-filters-label">กำลังกรอง:</span>
          {showBookmarksOnly && (
            <button type="button" className="active-filter-chip" onClick={onToggleBookmarksOnly}>
              ที่บันทึกไว้ <X size={12} />
            </button>
          )}
          {dsQuery.trim() && (
            <button
              type="button"
              className="active-filter-chip"
              onClick={() => {
                onDsQueryChange('');
                onLoadDatasets('', dsCategory, dsFormat, selectedProvince, 0, dsHybrid);
              }}
            >
              คำค้น: “{dsQuery.trim()}” <X size={12} />
            </button>
          )}
          {dsCategory !== 'all' && (
            <button
              type="button"
              className="active-filter-chip"
              onClick={() => {
                onDsCategoryChange('all');
                onLoadDatasets(dsQuery, 'all', dsFormat, selectedProvince, 0, dsHybrid);
              }}
            >
              หมวด: {CATEGORY_LABELS[dsCategory] || dsCategory} <X size={12} />
            </button>
          )}
          {dsFormat !== 'all' && (
            <button
              type="button"
              className="active-filter-chip"
              onClick={() => {
                onDsFormatChange('all');
                onLoadDatasets(dsQuery, dsCategory, 'all', selectedProvince, 0, dsHybrid);
              }}
            >
              ไฟล์: {dsFormat} <X size={12} />
            </button>
          )}
          <button type="button" className="active-filter-clear" onClick={clearAllFilters}>
            ล้างทั้งหมด
          </button>
        </div>
      )}

      {isLoadingList ? (
        <div className="dataset-grid" aria-busy="true" aria-label="กำลังค้นหาชุดข้อมูล">
          {Array.from({ length: 6 }).map((_, i) => (
            <div className="dataset-card env-skeleton-card" key={`ds-skel-${i}`}>
              <div className="skeleton-block" style={{ width: '40%', height: 18 }} />
              <div className="skeleton-block" style={{ width: '90%', height: 18 }} />
              <div className="skeleton-block" style={{ width: '75%', height: 14 }} />
              <div className="skeleton-block" style={{ width: '55%', height: 14 }} />
            </div>
          ))}
        </div>
      ) : displayedDatasets.length === 0 ? (
        <div className="empty-state">
          {showBookmarksOnly
            ? 'ยังไม่มีชุดข้อมูลที่บันทึกไว้ที่ตรงกับเงื่อนไข'
            : 'ไม่พบชุดข้อมูลที่ตรงกับเงื่อนไข'}
          {hasActiveFilters && (
            <div style={{ marginTop: 12 }}>
              <button type="button" className="btn btn-sm" onClick={clearAllFilters}>
                ล้างตัวกรองทั้งหมด
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="dataset-grid">
            {displayedDatasets.map((ds) => {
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
                      {(selectedProvince === 'all' || showBookmarksOnly) && (
                        <span className="badge badge-neutral">
                          {formatProvShort(ds.province_slug)}
                        </span>
                      )}
                      {typeof ds.score === 'number' && dsQuery.trim() && !showBookmarksOnly && (
                        <span className="badge badge-ok" title={`คะแนนความเกี่ยวข้อง (${(ds.match_sources || []).join(' + ')})`}>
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

          {!showBookmarksOnly && datasets.length < datasetTotal && (
            <div className="load-more-wrap">
              <span className="load-more-meta">
                แสดง {datasets.length.toLocaleString()} จาก {datasetTotal.toLocaleString()} ชุดข้อมูล
              </span>
              <button
                type="button"
                className="btn"
                disabled={loadingMoreDatasets}
                onClick={() => onLoadDatasets(dsQuery, dsCategory, dsFormat, selectedProvince, datasets.length, dsHybrid)}
              >
                {loadingMoreDatasets ? 'กำลังโหลด...' : 'โหลดเพิ่มเติม'}
              </button>
            </div>
          )}
        </>
      )}

      {bookmarkAuthPrompt.open && (
        <div className="bookmark-auth-backdrop" onClick={onDismissBookmarkPrompt}>
          <div
            className="bookmark-auth-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="bookmark-auth-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bookmark-auth-head">
              <div className="bookmark-auth-title-row">
                <div className="bookmark-auth-icon" aria-hidden="true">
                  <Bookmark size={18} />
                </div>
                <h3 id="bookmark-auth-title" className="bookmark-auth-title">
                  {bookmarkAuthPrompt.reason === 'filter'
                    ? 'เข้าสู่ระบบเพื่อดูชุดข้อมูลที่บันทึกไว้'
                    : 'เข้าสู่ระบบเพื่อบันทึกชุดข้อมูลโปรด'}
                </h3>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-icon"
                onClick={onDismissBookmarkPrompt}
                aria-label="ปิดหน้าต่าง"
              >
                <X size={15} />
              </button>
            </div>
            <p className="bookmark-auth-desc">
              {bookmarkAuthPrompt.reason === 'filter'
                ? 'รายการที่บันทึกไว้จะถูกซิงก์กับบัญชี Google ของคุณ เพื่อให้เปิดดูย้อนหลังได้จากทุกอุปกรณ์'
                : 'ระบบจะเก็บชุดข้อมูลนี้ไว้ในบัญชี Google ของคุณ เพื่อให้กลับมาเปิดดูหรือค้นหาภายหลังได้ทันที'}
            </p>
            <div className="bookmark-auth-actions">
              <button type="button" className="btn btn-sm" onClick={onDismissBookmarkPrompt}>
                ไว้ทีหลัง
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={onConfirmBookmarkSignIn}>
                <LogIn size={14} /> เข้าสู่ระบบด้วย Google
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
