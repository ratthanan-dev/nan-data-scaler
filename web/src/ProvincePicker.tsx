import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, MapPin, Search, X } from 'lucide-react';
import type { ProvinceItem } from './api';

interface ProvincePickerProps {
  variant: 'desktop' | 'mobile';
  selectedProvince: string;
  activeCount: number;
  groups: Array<[string, ProvinceItem[]]>;
  onSelect: (slug: string) => void;
  formatShort: (slug: string) => string;
  onOpenChange?: (open: boolean) => void;
}

/**
 * Custom province selector with collapsible region headers (dropdown accordions).
 * Replaces native <select><optgroup>, whose headers cannot collapse on Android/iOS.
 */
export function ProvincePicker({
  variant,
  selectedProvince,
  activeCount,
  groups,
  onSelect,
  formatShort,
  onOpenChange,
}: ProvincePickerProps) {
  const [open, setOpen] = useState(false);
  const [expandedRegions, setExpandedRegions] = useState<Set<string>>(() => new Set());
  const [search, setSearch] = useState('');
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const setOpenState = (next: boolean) => {
    setSearch('');
    setOpen(next);
    onOpenChange?.(next);
  };

  // Auto-expand only the region that contains the currently selected province when opening
  const handleToggleOpen = () => {
    if (!open) {
      const initial = new Set<string>();
      if (selectedProvince !== 'all') {
        for (const [region, list] of groups) {
          if (list.some((p) => p.slug === selectedProvince)) {
            initial.add(region);
          }
        }
      }
      setExpandedRegions(initial);
    }
    setOpenState(!open);
  };

  const toggleRegion = (region: string) => {
    setExpandedRegions((prev) => {
      const next = new Set(prev);
      if (next.has(region)) next.delete(region);
      else next.add(region);
      return next;
    });
  };

  const handlePick = (slug: string) => {
    onSelect(slug);
    setOpenState(false);
  };

  // Close on Escape and outside click (desktop popover)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenState(false);
    };
    const onMouseDown = (e: MouseEvent) => {
      if (variant === 'desktop' && wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpenState(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    if (variant === 'desktop') document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (variant === 'desktop') document.removeEventListener('mousedown', onMouseDown);
    };
  }, [open, variant]);

  // Lock body scroll while mobile bottom sheet is open
  useEffect(() => {
    if (!open || variant !== 'mobile') return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open, variant]);

  // Auto-focus search input on desktop popover only (avoid obscuring mobile sheet with keyboard)
  useEffect(() => {
    if (!open || variant !== 'desktop') return;
    const raf = window.requestAnimationFrame(() => searchInputRef.current?.focus());
    return () => window.cancelAnimationFrame(raf);
  }, [open, variant]);

  const normalizedQuery = useMemo(
    () => search.trim().toLowerCase().replace(/^จังหวัด\s*|^จ\.\s*/, ''),
    [search]
  );

  const searchResults = useMemo(() => {
    if (!normalizedQuery) return { matchesAll: false, items: [] as Array<{ province: ProvinceItem; region: string }> };
    const allTerms = ['ภาพรวมทั้งหมด', 'ทั้งหมด', 'ทั่วไทย', 'all'];
    const matchesAll = allTerms.some((t) => t.includes(normalizedQuery));
    const items: Array<{ province: ProvinceItem; region: string }> = [];
    for (const [region, list] of groups) {
      const regionLower = region.toLowerCase();
      for (const p of list) {
        const nameTh = p.name_th.toLowerCase();
        const nameEn = (p.name_en || '').toLowerCase();
        const slug = p.slug.toLowerCase();
        const code = (p.code || '').toLowerCase();
        if (
          nameTh.includes(normalizedQuery) ||
          nameEn.includes(normalizedQuery) ||
          slug.includes(normalizedQuery) ||
          regionLower.includes(normalizedQuery) ||
          code.includes(normalizedQuery)
        ) {
          items.push({ province: p, region });
        }
      }
    }
    items.sort((a, b) => {
      const aPrefix =
        a.province.name_th.toLowerCase().startsWith(normalizedQuery) ||
        (a.province.name_en || '').toLowerCase().startsWith(normalizedQuery) ||
        a.province.slug.toLowerCase().startsWith(normalizedQuery);
      const bPrefix =
        b.province.name_th.toLowerCase().startsWith(normalizedQuery) ||
        (b.province.name_en || '').toLowerCase().startsWith(normalizedQuery) ||
        b.province.slug.toLowerCase().startsWith(normalizedQuery);
      if (aPrefix !== bPrefix) return aPrefix ? -1 : 1;
      return a.province.name_th.localeCompare(b.province.name_th, 'th');
    });
    return { matchesAll, items };
  }, [groups, normalizedQuery]);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && normalizedQuery) {
      e.preventDefault();
      if (searchResults.items.length > 0) {
        handlePick(searchResults.items[0].province.slug);
      } else if (searchResults.matchesAll) {
        handlePick('all');
      }
    }
  };

  const renderSearchBox = () => (
    <div className="prov-search-box">
      <div className="prov-search-wrap">
        <Search size={14} className="prov-search-icon" aria-hidden="true" />
        <input
          ref={searchInputRef}
          type="text"
          className="input prov-search-input"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={handleSearchKeyDown}
          placeholder="พิมพ์ชื่อจังหวัด ไทย/อังกฤษ หรือภาค..."
          aria-label="ค้นหาจังหวัด"
        />
        {search && (
          <button
            type="button"
            className="prov-search-clear"
            onClick={() => {
              setSearch('');
              searchInputRef.current?.focus();
            }}
            aria-label="ล้างคำค้นจังหวัด"
          >
            <X size={14} />
          </button>
        )}
      </div>
    </div>
  );

  const currentLabel = useMemo(() => {
    if (selectedProvince === 'all') {
      return variant === 'mobile'
        ? `ภาพรวมทั้งหมด (${activeCount} จังหวัด)`
        : `ทั้งหมด (${activeCount} จังหวัด)`;
    }
    if (variant === 'mobile') {
      for (const [, list] of groups) {
        const hit = list.find((p) => p.slug === selectedProvince);
        if (hit) return hit.slug === 'bangkok' ? hit.name_th : `จังหวัด${hit.name_th}`;
      }
    }
    return formatShort(selectedProvince);
  }, [selectedProvince, activeCount, groups, variant, formatShort]);

  const renderPanelContent = () => {
    if (normalizedQuery) {
      return (
        <div className="prov-picker-list" role="listbox" aria-label="ผลการค้นหาจังหวัด">
          {searchResults.matchesAll && (
            <button
              type="button"
              role="option"
              aria-selected={selectedProvince === 'all'}
              className={`prov-picker-item prov-picker-all ${selectedProvince === 'all' ? 'active' : ''}`}
              onClick={() => handlePick('all')}
            >
              <span>ภาพรวมทั้งหมด ({activeCount} จังหวัด)</span>
              {selectedProvince === 'all' && <Check size={16} className="prov-picker-check" />}
            </button>
          )}

          {searchResults.items.map(({ province: p, region }) => {
            const isActive = selectedProvince === p.slug;
            const label = p.slug === 'bangkok' ? p.name_th : `จังหวัด${p.name_th}`;
            return (
              <button
                type="button"
                key={p.slug}
                role="option"
                aria-selected={isActive}
                className={`prov-picker-item ${isActive ? 'active' : ''}`}
                onClick={() => handlePick(p.slug)}
              >
                <span className="prov-search-item-main">
                  <span>{label}</span>
                  <span className="prov-search-region-tag">{region}</span>
                </span>
                {isActive && <Check size={16} className="prov-picker-check" />}
              </button>
            );
          })}

          {!searchResults.matchesAll && searchResults.items.length === 0 && (
            <div className="prov-search-empty">ไม่พบจังหวัดที่ตรงกับ “{search.trim()}”</div>
          )}
        </div>
      );
    }

    return (
      <div className="prov-picker-list" role="listbox" aria-label="เลือกพื้นที่หรือจังหวัด">
        <button
          type="button"
          role="option"
          aria-selected={selectedProvince === 'all'}
          className={`prov-picker-item prov-picker-all ${selectedProvince === 'all' ? 'active' : ''}`}
          onClick={() => handlePick('all')}
        >
          <span>ภาพรวมทั้งหมด ({activeCount} จังหวัด)</span>
          {selectedProvince === 'all' && <Check size={16} className="prov-picker-check" />}
        </button>

        {groups.map(([region, list]) => {
          const isExpanded = expandedRegions.has(region);
          const hasSelectedChild = list.some((p) => p.slug === selectedProvince);
          return (
            <div className="prov-region-group" key={region}>
              <button
                type="button"
                className={`prov-region-header ${isExpanded ? 'expanded' : ''} ${hasSelectedChild ? 'has-active' : ''}`}
                aria-expanded={isExpanded}
                onClick={() => toggleRegion(region)}
              >
                <span className="prov-region-title">
                  <span>{region}</span>
                  <span className="prov-region-count">{list.length}</span>
                </span>
                <ChevronDown size={16} className={`prov-region-chevron ${isExpanded ? 'rotated' : ''}`} />
              </button>

              {isExpanded && (
                <div className="prov-region-items">
                  {list.map((p) => {
                    const isActive = selectedProvince === p.slug;
                    const label = p.slug === 'bangkok' ? p.name_th : `จังหวัด${p.name_th}`;
                    return (
                      <button
                        type="button"
                        key={p.slug}
                        role="option"
                        aria-selected={isActive}
                        className={`prov-picker-item prov-picker-subitem ${isActive ? 'active' : ''}`}
                        onClick={() => handlePick(p.slug)}
                      >
                        <span>{label}</span>
                        {isActive && <Check size={16} className="prov-picker-check" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  if (variant === 'desktop') {
    return (
      <div className="prov-picker-desktop" ref={wrapRef}>
        <button
          type="button"
          className={`prov-picker-trigger-pill ${open ? 'open' : ''}`}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label="เลือกจังหวัด"
          onClick={handleToggleOpen}
        >
          <MapPin size={13} />
          <span className="prov-picker-trigger-text">{currentLabel}</span>
          <ChevronDown size={14} className={`prov-trigger-chevron ${open ? 'rotated' : ''}`} />
        </button>

        {open && (
          <div className="prov-picker-popover">
            {renderSearchBox()}
            {renderPanelContent()}
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        className={`mobile-province-bar prov-picker-trigger-mobile ${open ? 'open' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="เลือกจังหวัด"
        onClick={handleToggleOpen}
      >
        <MapPin size={16} />
        <span className="prov-picker-mobile-text">{currentLabel}</span>
        <ChevronDown size={18} className={`prov-trigger-chevron ${open ? 'rotated' : ''}`} />
      </button>

      {open && (
        <div className="prov-sheet-backdrop" onClick={() => setOpenState(false)}>
          <div
            className="prov-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="เลือกจังหวัด"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="prov-sheet-handle" aria-hidden="true" />
            <div className="prov-sheet-header">
              <strong>เลือกพื้นที่ / จังหวัด</strong>
              <button
                type="button"
                className="btn btn-sm btn-icon"
                onClick={() => setOpenState(false)}
                aria-label="ปิดหน้าต่างเลือกจังหวัด"
              >
                <X size={16} />
              </button>
            </div>
            {renderSearchBox()}
            {renderPanelContent()}
          </div>
        </div>
      )}
    </>
  );
}
