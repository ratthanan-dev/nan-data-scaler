import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  Briefcase,
  Building2,
  CornerDownLeft,
  Database,
  Layers,
  Map as MapIcon,
  MapPin,
  Network,
  Plug,
  RefreshCw,
  Search,
  Terminal,
  X,
} from 'lucide-react';
import {
  api,
  CATEGORY_LABELS,
  type DatasetItem,
  type EntitySearchItem,
  type ProvinceItem,
} from '../api';
import type { TabKey } from '../utils';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  provinces: ProvinceItem[];
  selectedProvince: string;
  formatProvShort: (slug: string) => string;
  onSelectProvince: (slug: string) => void;
  onOpenTab: (tab: TabKey) => void;
  onOpenDataset: (ds: DatasetItem) => void;
  onOpenEntity: (type: 'auto' | 'province' | 'agency' | 'contractor', query: string, taxId?: string) => void;
  onAskAi: (prompt: string) => void;
  onSearchDatasets: (query: string) => void;
}

interface PaletteItem {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  badge?: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  onSelect: () => void;
}

const SAMPLE_QUERIES = [
  'e-GP ก่อสร้าง',
  'งบประมาณ 2570',
  'PM2.5',
  'Traffy Fondue',
  'ราชกิจจานุเบกษา',
];

export function CommandPalette({
  open,
  onClose,
  provinces,
  selectedProvince,
  formatProvShort,
  onSelectProvince,
  onOpenTab,
  onOpenDataset,
  onOpenEntity,
  onAskAi,
  onSearchDatasets,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [datasetHits, setDatasetHits] = useState<DatasetItem[]>([]);
  const [entityHits, setEntityHits] = useState<EntitySearchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const seqRef = useRef(0);

  // Capture opener & manage focus + body scroll lock
  useEffect(() => {
    if (!open) return;
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    setQuery('');
    setDatasetHits([]);
    setEntityHits([]);
    setActiveIndex(0);

    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);

    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = prevOverflow;
      openerRef.current?.focus?.();
    };
  }, [open]);

  // Debounced live search across Datasets & Entities
  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (q.length < 2) {
      setDatasetHits([]);
      setEntityHits([]);
      setLoading(false);
      return;
    }

    const seq = ++seqRef.current;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      const [dsRes, entRes] = await Promise.allSettled([
        api.datasets({ province: selectedProvince, q, limit: 5, hybrid: true }),
        api.searchEntities(q, 'all', selectedProvince, 5),
      ]);
      if (seq !== seqRef.current) return;
      setDatasetHits(dsRes.status === 'fulfilled' ? dsRes.value.items || [] : []);
      setEntityHits(entRes.status === 'fulfilled' ? entRes.value.items || [] : []);
      setLoading(false);
    }, 220);

    return () => {
      window.clearTimeout(timer);
    };
  }, [open, query, selectedProvince]);

  const matchingProvinces = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const out: ProvinceItem[] = [];
    for (const p of provinces) {
      if (!p.is_active) continue;
      if (
        p.name_th.toLowerCase().includes(q) ||
        p.name_en.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        p.region.toLowerCase().includes(q) ||
        p.code.includes(q)
      ) {
        out.push(p);
        if (out.length >= 6) break;
      }
    }
    return out;
  }, [provinces, query]);

  const flatItems = useMemo<PaletteItem[]>(() => {
    const q = query.trim();
    const closeAnd = (fn: () => void) => () => {
      onClose();
      fn();
    };

    if (!q) {
      return [
        {
          id: 'nav-overview',
          group: 'เมนูหลัก',
          title: 'ภาพรวม',
          subtitle: 'สถานการณ์สิ่งแวดล้อม ตัวเลขสำคัญ และข่าวล่าสุด',
          icon: Activity,
          onSelect: closeAnd(() => onOpenTab('overview')),
        },
        {
          id: 'nav-analytics',
          group: 'เมนูหลัก',
          title: 'แผนที่และกราฟ',
          subtitle: 'แผนที่ 77 จังหวัด กราฟท่องเที่ยว งบ 2570 และเปรียบเทียบจังหวัด',
          icon: MapIcon,
          onSelect: closeAnd(() => onOpenTab('analytics')),
        },
        {
          id: 'nav-entity',
          group: 'เมนูหลัก',
          title: 'โปรไฟล์เชื่อมโยง',
          subtitle: 'เชื่อมโยงหน่วยงาน ผู้รับเหมา และจังหวัดข้ามชุดข้อมูล',
          icon: Network,
          onSelect: closeAnd(() => onOpenTab('entity')),
        },
        {
          id: 'nav-ask',
          group: 'เมนูหลัก',
          title: 'ถาม AI ข้อมูลภาครัฐ',
          subtitle: 'ถามคำถามภาษาไทย พร้อมอ้างอิงชุดข้อมูลจริง',
          icon: Bot,
          onSelect: closeAnd(() => onOpenTab('ask')),
        },
        {
          id: 'nav-datasets',
          group: 'เมนูหลัก',
          title: 'คลังชุดข้อมูลเปิด',
          subtitle: 'ค้นหา กรอง และดาวน์โหลด CSV / XLSX / JSON',
          icon: Layers,
          onSelect: closeAnd(() => onOpenTab('datasets')),
        },
        {
          id: 'dev-sources',
          group: 'ระบบและนักพัฒนา',
          title: 'สถานะแหล่งข้อมูลและอัปเดต',
          subtitle: 'ตรวจสุขภาพการเชื่อมต่อ รายชื่อ 77 จังหวัด และเสนอแหล่งข้อมูล',
          icon: RefreshCw,
          onSelect: closeAnd(() => onOpenTab('sources')),
        },
        {
          id: 'dev-connect',
          group: 'ระบบและนักพัฒนา',
          title: 'เชื่อมต่อ AI (MCP / API / Python SDK)',
          subtitle: 'คู่มือตั้งค่าสำหรับ Claude, Cursor และ Agent',
          icon: Plug,
          onSelect: closeAnd(() => onOpenTab('connect')),
        },
        {
          id: 'dev-playground',
          group: 'ระบบและนักพัฒนา',
          title: 'ทดลองค้นหา JSON',
          subtitle: 'ทดสอบผลลัพธ์ REST API แบบสด',
          icon: Terminal,
          onSelect: closeAnd(() => onOpenTab('playground')),
        },
        ...SAMPLE_QUERIES.map((sq) => ({
          id: `sample-${sq}`,
          group: 'คำค้นแนะนำ',
          title: sq,
          subtitle: 'ค้นหาในคลังชุดข้อมูลเปิด',
          icon: Search,
          onSelect: closeAnd(() => onSearchDatasets(sq)),
        })),
      ];
    }

    const items: PaletteItem[] = [
      {
        id: 'ask-ai-direct',
        group: 'คำสั่งด่วน',
        title: `ถาม AI เกี่ยวกับ “${q}”`,
        subtitle: 'วิเคราะห์และสรุปจากข้อมูลจริงพร้อมอ้างอิง',
        badge: 'AI',
        icon: Bot,
        onSelect: closeAnd(() => onAskAi(q)),
      },
      {
        id: 'search-ds-direct',
        group: 'คำสั่งด่วน',
        title: `ค้นหา “${q}” ในคลังชุดข้อมูล`,
        subtitle: 'เปิดผลลัพธ์ทั้งหมดในหน้าคลังชุดข้อมูล',
        icon: Search,
        onSelect: closeAnd(() => onSearchDatasets(q)),
      },
    ];

    if (/(ทั้งหมด|ทั่วไทย|ทั้งประเทศ|\ball\b)/i.test(q)) {
      items.push({
        id: 'prov-all',
        group: 'จังหวัด',
        title: 'ภาพรวมทั้งหมด (ทั่วประเทศไทย)',
        subtitle: 'รีเซ็ตตัวกรองพื้นที่เป็นทุกจังหวัด',
        icon: MapPin,
        onSelect: closeAnd(() => onSelectProvince('all')),
      });
    }

    for (const p of matchingProvinces) {
      const label = p.slug === 'bangkok' ? p.name_th : `จังหวัด${p.name_th}`;
      items.push({
        id: `prov-${p.slug}`,
        group: 'จังหวัด',
        title: label,
        subtitle: `${p.region} · ${p.name_en} · ${p.district_count} อำเภอ/เขต`,
        badge: 'เปลี่ยนพื้นที่',
        icon: MapPin,
        onSelect: closeAnd(() => onSelectProvince(p.slug)),
      });
    }

    for (const ent of entityHits) {
      const EntIcon = ent.type === 'contractor' ? Briefcase : ent.type === 'province' ? MapPin : Building2;
      const typeText = ent.type === 'contractor' ? 'ผู้รับเหมา' : ent.type === 'province' ? 'จังหวัด' : 'หน่วยงาน';
      items.push({
        id: `ent-${ent.type}-${ent.id}`,
        group: 'หน่วยงานและผู้รับเหมา',
        title: ent.name,
        subtitle: ent.subtitle || typeText,
        badge: typeText,
        icon: EntIcon,
        onSelect: closeAnd(() => onOpenEntity(ent.type, ent.name, ent.tax_id)),
      });
    }

    for (const ds of datasetHits) {
      items.push({
        id: `ds-${ds.id}`,
        group: 'ชุดข้อมูลเปิด',
        title: ds.title,
        subtitle: `${formatProvShort(ds.province_slug)} · ${ds.organization}`,
        badge: CATEGORY_LABELS[ds.category] || ds.category,
        icon: Database,
        onSelect: closeAnd(() => onOpenDataset(ds)),
      });
    }

    return items;
  }, [
    query,
    matchingProvinces,
    entityHits,
    datasetHits,
    formatProvShort,
    onClose,
    onOpenTab,
    onSelectProvince,
    onOpenEntity,
    onOpenDataset,
    onAskAi,
    onSearchDatasets,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, flatItems.length]);

  useEffect(() => {
    if (!open) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(`[data-idx="${activeIndex}"]`);
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  if (!open) return null;

  const grouped: Array<{ group: string; entries: Array<{ item: PaletteItem; index: number }> }> = [];
  flatItems.forEach((item, index) => {
    const last = grouped[grouped.length - 1];
    if (last && last.group === item.group) last.entries.push({ item, index });
    else grouped.push({ group: item.group, entries: [{ item, index }] });
  });

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (flatItems.length === 0 ? 0 : (prev + 1) % flatItems.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (flatItems.length === 0 ? 0 : (prev - 1 + flatItems.length) % flatItems.length));
    } else if (e.key === 'Enter' && flatItems[activeIndex]) {
      e.preventDefault();
      flatItems[activeIndex].onSelect();
    }
  };

  return (
    <div className="cmdk-backdrop" onClick={onClose}>
      <div
        className="cmdk-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="ค้นหาด่วนทั่วทั้งระบบ"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="cmdk-input-row">
          <Search size={18} className="cmdk-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            className="cmdk-input"
            placeholder="ค้นหาจังหวัด ชุดข้อมูล หน่วยงาน ผู้รับเหมา หรือถาม AI..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="พิมพ์คำค้น"
            autoComplete="off"
          />
          {query && (
            <button
              type="button"
              className="cmdk-clear-btn"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label="ล้างคำค้น"
            >
              <X size={15} />
            </button>
          )}
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label="ปิดหน้าต่างค้นหาด่วน">
            <X size={16} />
          </button>
        </div>

        <div className="cmdk-list" ref={listRef} role="listbox" aria-label="ผลการค้นหาด่วน">
          {loading && query.trim().length >= 2 && (
            <div className="cmdk-loading">กำลังค้นหาชุดข้อมูลและหน่วยงาน...</div>
          )}

          {grouped.map(({ group, entries }) => (
            <div key={group} className="cmdk-group">
              <div className="cmdk-group-label">{group}</div>
              {entries.map(({ item, index }) => {
                const Icon = item.icon;
                const isSelected = index === activeIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-idx={index}
                    className={`cmdk-item ${isSelected ? 'selected' : ''}`}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={item.onSelect}
                  >
                    <span className="cmdk-item-icon" aria-hidden="true">
                      <Icon size={16} />
                    </span>
                    <span className="cmdk-item-body">
                      <span className="cmdk-item-title">{item.title}</span>
                      {item.subtitle && <span className="cmdk-item-sub">{item.subtitle}</span>}
                    </span>
                    {item.badge && <span className="badge badge-neutral cmdk-item-badge">{item.badge}</span>}
                    {isSelected && <CornerDownLeft size={14} className="cmdk-enter-hint" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          ))}

          {!loading && flatItems.length === 0 && (
            <div className="cmdk-empty">ไม่พบผลลัพธ์ที่ตรงกับ “{query}”</div>
          )}
        </div>

        <div className="cmdk-footer">
          <span>↑↓ เลือก</span>
          <span>↵ เปิด</span>
          <span>Esc ปิด</span>
        </div>
      </div>
    </div>
  );
}
