import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileJson,
  FileSpreadsheet,
  Search,
  X,
} from 'lucide-react';
import {
  api,
  CATEGORY_LABELS,
  formatThaiDateTime,
  type DatasetItem,
  type DatasetResource,
  type TabularRecord,
} from '../api';
import {
  buildCsvContent,
  compareRecordValues,
  isNumericColumn,
  triggerFileDownload,
} from '../utils';

interface DatasetDrawerProps {
  dataset: DatasetItem;
  resources: DatasetResource[];
  records: TabularRecord[];
  loading: boolean;
  copiedKey: string;
  onCopy: (key: string, text: string) => void;
  onClose: () => void;
  onAskAiAboutDataset?: (dataset: DatasetItem, activeQuery: string) => void;
  onOpenEntity?: (type: 'auto' | 'province' | 'agency' | 'contractor', query: string) => void;
}

const ENTITY_COLUMN_TYPES: Record<string, 'province' | 'agency' | 'contractor'> = {
  ชื่อคู่สัญญา: 'contractor',
  คู่สัญญา: 'contractor',
  ผู้รับจ้าง: 'contractor',
  'ชื่อผู้รับจ้าง/ผู้ขาย': 'contractor',
  ชื่อนิติบุคคล: 'contractor',
  หน่วยงาน: 'agency',
  ชื่อหน่วยงาน: 'agency',
  'หน่วยงาน กทม.': 'agency',
  หน่วยรับงบประมาณ: 'agency',
  จังหวัด: 'province',
};

function highlightMatch(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q || !text) return text;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return text;
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let lower = text.toLowerCase();
  const qLower = q.toLowerCase();
  let keyIdx = 0;
  while (cursor < text.length) {
    const found = lower.indexOf(qLower, cursor);
    if (found < 0) {
      parts.push(text.slice(cursor));
      break;
    }
    if (found > cursor) parts.push(text.slice(cursor, found));
    parts.push(
      <mark key={keyIdx++} className="explorer-mark">
        {text.slice(found, found + q.length)}
      </mark>
    );
    cursor = found + q.length;
  }
  return parts;
}

export function DatasetDrawer({
  dataset,
  resources,
  records,
  loading,
  copiedKey,
  onCopy,
  onClose,
  onAskAiAboutDataset,
  onOpenEntity,
}: DatasetDrawerProps) {
  const [tableQuery, setTableQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(25);
  const [rows, setRows] = useState<TabularRecord[]>([]);
  const [totalRows, setTotalRows] = useState<number>(0);
  const [loadingRows, setLoadingRows] = useState<boolean>(false);
  const [rowsError, setRowsError] = useState<string>('');
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc' | null>(null);
  const [allBuffer, setAllBuffer] = useState<TabularRecord[] | null>(null);
  const [exporting, setExporting] = useState<'csv' | 'json' | null>(null);
  const [exportNote, setExportNote] = useState<string>('');
  const fetchSeqRef = useRef(0);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  // Focus trap, initial focus & restore focus on close
  useEffect(() => {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusTimer = window.setTimeout(() => {
      closeBtnRef.current?.focus();
    }, 10);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !drawerRef.current) return;
      const focusable = Array.from(
        drawerRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (!active || active === first || !drawerRef.current.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else {
        if (!active || active === last || !drawerRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
      openerRef.current?.focus?.();
    };
  }, [onClose]);

  // Reset state whenever dataset changes
  useEffect(() => {
    setTableQuery('');
    setAppliedQuery('');
    setPage(1);
    setSortCol(null);
    setSortDir(null);
    setAllBuffer(null);
    setRowsError('');
    setExportNote('');
    setRows(records);
    setTotalRows(records.length);
  }, [dataset.id]);

  // Seed initial sample rows when parent detail fetch completes
  useEffect(() => {
    if (!appliedQuery && page === 1 && rows.length === 0 && records.length > 0) {
      setRows(records);
      setTotalRows((prev) => Math.max(prev, records.length));
    }
  }, [records, appliedQuery, page, rows.length]);

  // Debounce table search input
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (tableQuery.trim() !== appliedQuery) {
        setAppliedQuery(tableQuery.trim());
        setPage(1);
        setAllBuffer(null);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [tableQuery, appliedQuery]);

  // Fetch paginated/filtered records from API
  useEffect(() => {
    if (loading) return;
    const seq = ++fetchSeqRef.current;
    const offset = (page - 1) * pageSize;
    let cancelled = false;

    const load = async () => {
      setLoadingRows(true);
      setRowsError('');
      try {
        const res = await api.datasetRecords(dataset.id, appliedQuery, pageSize, offset);
        if (cancelled || seq !== fetchSeqRef.current) return;
        setRows(res.items || []);
        setTotalRows(res.total ?? (res.items || []).length);
      } catch (err) {
        if (cancelled || seq !== fetchSeqRef.current) return;
        setRowsError(err instanceof Error ? err.message : 'โหลดข้อมูลตารางไม่สำเร็จ');
      } finally {
        if (!cancelled && seq === fetchSeqRef.current) {
          setLoadingRows(false);
        }
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [dataset.id, appliedQuery, page, pageSize, loading]);

  // When sorting on a multi-page dataset with <= 200 total rows, load full matching set for exact cross-page sorting
  useEffect(() => {
    if (!sortCol || !sortDir || totalRows <= pageSize || totalRows > 200 || allBuffer !== null) {
      return;
    }
    let cancelled = false;
    api
      .datasetRecords(dataset.id, appliedQuery, 200, 0)
      .then((res) => {
        if (!cancelled && Array.isArray(res.items)) {
          setAllBuffer(res.items);
        }
      })
      .catch(() => {
        /* fall back to current page sort */
      });
    return () => {
      cancelled = true;
    };
  }, [sortCol, sortDir, totalRows, pageSize, dataset.id, appliedQuery, allBuffer]);

  const cols = useMemo(() => {
    const sampleSource = rows.length > 0 ? rows : records;
    if (sampleSource.length === 0) return [];
    const keySet = new Set<string>();
    for (const r of sampleSource.slice(0, 10)) {
      Object.keys(r.record_data || {}).forEach((k) => keySet.add(k));
    }
    const allKeys = [...keySet];
    const declaredCols = Array.isArray(resources[0]?.columns)
      ? resources[0].columns.filter((c) => keySet.has(c))
      : [];
    return declaredCols.length > 0
      ? [...declaredCols, ...allKeys.filter((k) => !declaredCols.includes(k))]
      : allKeys;
  }, [rows, records, resources]);

  const displayedRows = useMemo(() => {
    const hasFullSort = Boolean(sortCol && sortDir && allBuffer && allBuffer.length > 0);
    const source = hasFullSort ? [...allBuffer!] : [...rows];
    if (sortCol && sortDir) {
      source.sort((a, b) => {
        const cmp = compareRecordValues(a.record_data?.[sortCol], b.record_data?.[sortCol]);
        return sortDir === 'asc' ? cmp : -cmp;
      });
    }
    if (hasFullSort) {
      const start = (page - 1) * pageSize;
      return source.slice(start, start + pageSize);
    }
    return source;
  }, [rows, allBuffer, sortCol, sortDir, page, pageSize]);

  const numericCols = useMemo(() => {
    const set = new Set<string>();
    const sample = displayedRows.length > 0 ? displayedRows : records;
    for (const col of cols) {
      if (isNumericColumn(col, sample.map((r) => r.record_data?.[col]))) {
        set.add(col);
      }
    }
    return set;
  }, [cols, displayedRows, records]);

  const handleSortClick = (col: string) => {
    if (sortCol !== col) {
      setSortCol(col);
      setSortDir('asc');
    } else if (sortDir === 'asc') {
      setSortDir('desc');
    } else {
      setSortCol(null);
      setSortDir(null);
    }
  };

  const handleImmediateSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = tableQuery.trim();
    if (trimmed !== appliedQuery) {
      setAppliedQuery(trimmed);
      setPage(1);
      setAllBuffer(null);
    }
  };

  const fetchAllMatchingForExport = async (): Promise<TabularRecord[]> => {
    const cap = 1000;
    const expected = Math.min(totalRows || rows.length, cap);
    if (expected <= rows.length && page === 1 && !allBuffer) {
      return [...rows];
    }
    if (allBuffer && allBuffer.length >= expected) {
      return [...allBuffer];
    }
    const collected: TabularRecord[] = [];
    const chunkSize = 200;
    for (let offset = 0; offset < expected; offset += chunkSize) {
      const res = await api.datasetRecords(dataset.id, appliedQuery, chunkSize, offset);
      const batch = res.items || [];
      if (batch.length === 0) break;
      collected.push(...batch);
      if (batch.length < chunkSize || collected.length >= cap) break;
    }
    return collected.slice(0, cap);
  };

  const handleExport = async (fmt: 'csv' | 'json') => {
    if (exporting || cols.length === 0) return;
    setExporting(fmt);
    setExportNote('');
    try {
      const exportRecords = await fetchAllMatchingForExport();
      if (sortCol && sortDir) {
        exportRecords.sort((a, b) => {
          const cmp = compareRecordValues(a.record_data?.[sortCol], b.record_data?.[sortCol]);
          return sortDir === 'asc' ? cmp : -cmp;
        });
      }
      const dataObjects = exportRecords.map((r) => r.record_data || {});
      const safeName = dataset.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
      const qSuffix = appliedQuery ? `_filtered` : '';
      const dateStr = new Date().toISOString().slice(0, 10);

      if (fmt === 'csv') {
        const csv = buildCsvContent(cols, dataObjects);
        triggerFileDownload(`${safeName}${qSuffix}_${dateStr}.csv`, csv, 'text/csv;charset=utf-8');
      } else {
        const json = JSON.stringify(
          {
            dataset_id: dataset.id,
            title: dataset.title,
            query: appliedQuery || null,
            exported_at: new Date().toISOString(),
            row_count: dataObjects.length,
            total_matching: totalRows,
            records: dataObjects,
          },
          null,
          2
        );
        triggerFileDownload(
          `${safeName}${qSuffix}_${dateStr}.json`,
          json,
          'application/json;charset=utf-8'
        );
      }

      setExportNote(
        totalRows > 1000
          ? `ส่งออก ${dataObjects.length.toLocaleString()} แถวแรก (จำกัดสูงสุด 1,000 แถว)`
          : `ส่งออกแล้ว ${dataObjects.length.toLocaleString()} แถว (${fmt.toUpperCase()})`
      );
      window.setTimeout(() => setExportNote(''), 3500);
    } catch (err) {
      setExportNote(err instanceof Error ? err.message : 'ส่งออกไฟล์ไม่สำเร็จ');
    } finally {
      setExporting(null);
    }
  };

  const totalPages = Math.max(1, Math.ceil((totalRows || 0) / pageSize));
  const startRow = totalRows === 0 ? 0 : (page - 1) * pageSize + 1;
  const endRow = Math.min(page * pageSize, totalRows || 0);
  const showExplorer = !loading && (totalRows > 0 || records.length > 0 || appliedQuery.length > 0);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={drawerRef}
        className="drawer drawer-explorer"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={`รายละเอียดชุดข้อมูล ${dataset.title}`}
      >
        <div className="drawer-header">
          <div style={{ minWidth: 0 }}>
            <span className="badge badge-teal">{CATEGORY_LABELS[dataset.category] || dataset.category}</span>
            <h2 style={{ margin: '8px 0 4px', fontSize: '1.15rem', lineHeight: 1.35, overflowWrap: 'anywhere' }}>
              {dataset.title}
            </h2>
            <div className="news-meta">
              <span>{dataset.organization}</span>
              <span>อัปเดต {formatThaiDateTime(dataset.source_modified_at || dataset.updated_at)}</span>
            </div>
          </div>
          <button ref={closeBtnRef} className="btn btn-icon" onClick={onClose} aria-label="ปิดหน้าต่าง">
            <X size={18} />
          </button>
        </div>

        <p style={{ margin: 0, color: 'var(--ink-soft)', fontSize: '0.9rem' }}>
          {dataset.description || 'ไม่มีคำอธิบายเพิ่มเติมจากแหล่งข้อมูลต้นทาง'}
        </p>

        <div className="drawer-id-pill">ID: {dataset.id}</div>

        <div className="tag-row">
          {onAskAiAboutDataset && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => onAskAiAboutDataset(dataset, appliedQuery)}
            >
              <Bot size={14} /> ถาม AI เกี่ยวกับชุดข้อมูลนี้
            </button>
          )}
          <a
            className="btn btn-sm"
            href={dataset.source_url}
            target="_blank"
            rel="noopener noreferrer"
          >
            เปิดหน้าต้นทาง <ExternalLink size={12} />
          </a>
          <button className="btn btn-sm" onClick={() => onCopy('ds-id', dataset.id)}>
            {copiedKey === 'ds-id' ? <Check size={12} /> : <Copy size={12} />}
            {copiedKey === 'ds-id' ? 'คัดลอกแล้ว' : 'คัดลอก Dataset ID'}
          </button>
        </div>

        {loading ? (
          <div className="empty-state">กำลังโหลดรายการไฟล์และตัวอย่างข้อมูลตาราง...</div>
        ) : (
          <>
            <div>
              <h3 style={{ fontSize: '1rem', marginBottom: 8 }}>ไฟล์ทรัพยากร ({resources.length})</h3>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>ชื่อไฟล์</th>
                      <th>รูปแบบ</th>
                      <th>แถวที่อ่านได้</th>
                      <th>ลิงก์</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resources.map((r) => (
                      <tr key={r.id}>
                        <td>{r.name}</td>
                        <td>
                          <span className="badge badge-neutral">{r.format || 'FILE'}</span>
                        </td>
                        <td>{r.row_count?.toLocaleString() ?? '—'}</td>
                        <td>
                          {r.url ? (
                            <a href={r.url} target="_blank" rel="noopener noreferrer">
                              ดาวน์โหลด
                            </a>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {showExplorer && (
              <div className="explorer-section">
                <div className="explorer-head">
                  <h3 style={{ fontSize: '1rem', margin: 0 }}>
                    <FileSpreadsheet size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />
                    สำรวจข้อมูลตาราง
                  </h3>
                  <span className="section-meta">
                    {loadingRows
                      ? 'กำลังโหลด...'
                      : totalRows > 0
                        ? `แสดง ${startRow.toLocaleString()}–${endRow.toLocaleString()} จาก ${totalRows.toLocaleString()} แถว`
                        : 'ไม่พบแถวที่ตรงเงื่อนไข'}
                  </span>
                </div>

                <div className="explorer-toolbar">
                  <form className="explorer-search-form" onSubmit={handleImmediateSearch}>
                    <div className="explorer-search-wrap">
                      <Search size={14} className="explorer-search-icon" aria-hidden="true" />
                      <input
                        className="input explorer-search-input"
                        placeholder="ค้นหาในตารางนี้ เช่น ชื่อจังหวัด, หน่วยงาน, โครงการ..."
                        value={tableQuery}
                        onChange={(e) => setTableQuery(e.target.value)}
                        aria-label="ค้นหาในตาราง"
                      />
                      {tableQuery && (
                        <button
                          type="button"
                          className="explorer-clear-btn"
                          aria-label="ล้างคำค้น"
                          onClick={() => {
                            setTableQuery('');
                            setAppliedQuery('');
                            setPage(1);
                            setAllBuffer(null);
                          }}
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>
                  </form>

                  <div className="explorer-actions">
                    <select
                      className="input explorer-pagesize"
                      value={pageSize}
                      onChange={(e) => {
                        setPageSize(Number(e.target.value));
                        setPage(1);
                      }}
                      aria-label="จำนวนแถวต่อหน้า"
                    >
                      <option value={25}>25 แถว/หน้า</option>
                      <option value={50}>50 แถว/หน้า</option>
                      <option value={100}>100 แถว/หน้า</option>
                    </select>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={exporting !== null || totalRows === 0 || cols.length === 0}
                      onClick={() => handleExport('csv')}
                      title="ส่งออกข้อมูลที่กรองแล้วเป็นไฟล์ CSV (รองรับภาษาไทยใน Excel)"
                    >
                      <Download size={13} />
                      {exporting === 'csv' ? 'กำลังส่งออก...' : 'Export CSV'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={exporting !== null || totalRows === 0 || cols.length === 0}
                      onClick={() => handleExport('json')}
                      title="ส่งออกข้อมูลที่กรองแล้วเป็นไฟล์ JSON"
                    >
                      <FileJson size={13} />
                      {exporting === 'json' ? 'กำลังส่งออก...' : 'Export JSON'}
                    </button>
                  </div>
                </div>

                {exportNote && <div className="explorer-note">{exportNote}</div>}
                {rowsError && <div className="explorer-error">{rowsError}</div>}

                {displayedRows.length > 0 && cols.length > 0 ? (
                  <>
                    <div className="table-wrap explorer-table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th className="explorer-row-num">#</th>
                            {cols.map((col, colIdx) => {
                              const isSorted = sortCol === col && sortDir !== null;
                              const isNum = numericCols.has(col);
                              const isStickyFirst = colIdx === 0;
                              const SortIcon = !isSorted
                                ? ArrowUpDown
                                : sortDir === 'asc'
                                  ? ArrowUp
                                  : ArrowDown;
                              return (
                                <th
                                  key={col}
                                  className={[isStickyFirst ? 'explorer-sticky-col' : '', isNum ? 'explorer-num-th' : ''].filter(Boolean).join(' ') || undefined}
                                  aria-sort={
                                    !isSorted ? 'none' : sortDir === 'asc' ? 'ascending' : 'descending'
                                  }
                                >
                                  <button
                                    type="button"
                                    className={`explorer-sort-btn ${isSorted ? 'active' : ''}`}
                                    onClick={() => handleSortClick(col)}
                                  >
                                    <span>{col}</span>
                                    <SortIcon size={12} className="explorer-sort-icon" />
                                  </button>
                                </th>
                              );
                            })}
                          </tr>
                        </thead>
                        <tbody>
                          {displayedRows.map((row) => (
                            <tr key={`${row.id}-${row.row_index}`}>
                              <td className="explorer-row-num">{row.row_index}</td>
                              {cols.map((col, colIdx) => {
                                const rawVal = row.record_data?.[col];
                                const val = rawVal === null || rawVal === undefined ? '' : String(rawVal);
                                const isUrl = /^https?:\/\/\S+$/i.test(val.trim());
                                const isNum = numericCols.has(col);
                                const isStickyFirst = colIdx === 0;
                                const entityKind = onOpenEntity ? ENTITY_COLUMN_TYPES[col] : undefined;
                                return (
                                  <td
                                    key={col}
                                    className={[isStickyFirst ? 'explorer-sticky-col' : '', isNum ? 'explorer-num' : ''].filter(Boolean).join(' ') || undefined}
                                  >
                                    {isUrl ? (
                                      <a
                                        href={val.trim()}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="ai-inline-link"
                                        style={{ whiteSpace: 'nowrap' }}
                                      >
                                        เปิดลิงก์ ↗
                                      </a>
                                    ) : entityKind && val.trim() && val.trim() !== '—' ? (
                                      <button
                                        type="button"
                                        className="entity-link-btn"
                                        onClick={() => onOpenEntity?.(entityKind, val.trim())}
                                      >
                                        {highlightMatch(val, appliedQuery)}
                                      </button>
                                    ) : (
                                      highlightMatch(val, appliedQuery)
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="explorer-pagination">
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={page <= 1 || loadingRows}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                      >
                        <ChevronLeft size={14} /> ก่อนหน้า
                      </button>
                      <span className="explorer-page-info">
                        หน้า <strong>{page}</strong> / {totalPages.toLocaleString()}
                        {sortCol && sortDir && totalRows > 200 && (
                          <span className="explorer-sort-hint"> (เรียงลำดับภายในหน้านี้)</span>
                        )}
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={page >= totalPages || loadingRows}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      >
                        ถัดไป <ChevronRight size={14} />
                      </button>
                    </div>
                  </>
                ) : !loadingRows ? (
                  <div className="empty-state">
                    {appliedQuery
                      ? `ไม่พบข้อมูลที่ตรงกับคำว่า “${appliedQuery}”`
                      : 'ชุดข้อมูลนี้ยังไม่มีแถวตารางที่แตกไว้'}
                  </div>
                ) : null}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
