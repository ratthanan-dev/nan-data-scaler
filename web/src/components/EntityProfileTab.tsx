import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Building2,
  Briefcase,
  Database,
  ExternalLink,
  MapPin,
  Scale,
  Search,
  ShieldAlert,
  ArrowLeft,
} from 'lucide-react';
import { api, type EntityProfileResponse, type EntitySearchItem } from '../api';

interface EntityProfileTabProps {
  selectedProvince: string;
  initialType?: 'auto' | 'province' | 'agency' | 'contractor';
  initialQuery?: string;
  initialTaxId?: string;
  onOpenEntity: (type: 'auto' | 'province' | 'agency' | 'contractor', query: string, taxId?: string) => void;
  onOpenDatasetById: (datasetId: string, fallbackTitle?: string) => void;
  onAskAi: (prompt: string) => void;
}

function fmt(val: unknown, digits = 0): string {
  if (val === null || val === undefined || val === '' || val === '—') return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return String(val);
  return n.toLocaleString('th-TH', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function typeLabel(type: string) {
  if (type === 'contractor') return 'ผู้รับเหมา / คู่สัญญา';
  if (type === 'province') return 'จังหวัด';
  return 'หน่วยงานรัฐ';
}

function typeIcon(type: string) {
  if (type === 'contractor') return <Briefcase size={15} />;
  if (type === 'province') return <MapPin size={15} />;
  return <Building2 size={15} />;
}

export function EntityProfileTab({
  selectedProvince,
  initialType = 'auto',
  initialQuery = '',
  initialTaxId = '',
  onOpenEntity,
  onOpenDatasetById,
  onAskAi,
}: EntityProfileTabProps) {
  const [searchInput, setSearchInput] = useState(initialQuery);
  const [filterType, setFilterType] = useState<'all' | 'province' | 'agency' | 'contractor'>('all');
  const [searchResults, setSearchResults] = useState<EntitySearchItem[]>([]);
  const [loadingSearch, setLoadingSearch] = useState(false);

  const [profile, setProfile] = useState<EntityProfileResponse | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [profileError, setProfileError] = useState('');

  useEffect(() => {
    setSearchInput(initialQuery || '');
    if (!initialQuery && !initialTaxId) {
      setProfile(null);
      setProfileError('');
      return;
    }
    let cancelled = false;
    setLoadingProfile(true);
    setProfileError('');
    api
      .entityProfile({
        type: initialType || 'auto',
        q: initialQuery || initialTaxId,
        taxId: initialTaxId || undefined,
        province: selectedProvince,
      })
      .then((res) => {
        if (!cancelled) setProfile(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setProfile(null);
          setProfileError(err instanceof Error ? err.message : 'ไม่พบข้อมูล Entity นี้');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingProfile(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialType, initialQuery, initialTaxId, selectedProvince]);

  const runSearch = async (q = searchInput, t = filterType) => {
    setLoadingSearch(true);
    try {
      const res = await api.searchEntities(q, t, selectedProvince, 24);
      setSearchResults(res.items || []);
    } catch {
      setSearchResults([]);
    } finally {
      setLoadingSearch(false);
    }
  };

  useEffect(() => {
    if (!profile && !loadingProfile) {
      runSearch(initialQuery, filterType);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterType, selectedProvince, profile === null]);

  const s = (profile?.summary || {}) as Record<string, unknown>;
  const sec = (profile?.sections || {}) as Record<string, unknown>;
  const dbd = (sec.dbd_profile || null) as Record<string, unknown> | null;
  const egpContracts = (Array.isArray(sec.egp_contracts) ? sec.egp_contracts : []) as Array<Record<string, unknown>>;
  const singleBidder = (Array.isArray(sec.single_bidder) ? sec.single_bidder : []) as Array<Record<string, unknown>>;
  const bmaContracts = (Array.isArray(sec.bma_contracts) ? sec.bma_contracts : []) as Array<Record<string, unknown>>;
  const saoReports = (Array.isArray(sec.sao_reports) ? sec.sao_reports : []) as Array<Record<string, unknown>>;
  const naccItems = (Array.isArray(sec.nacc_items) ? sec.nacc_items : []) as Array<Record<string, unknown>>;
  const courtCases = (Array.isArray(sec.court_cases) ? sec.court_cases : []) as Array<Record<string, unknown>>;
  const laws = (Array.isArray(sec.laws) ? sec.laws : []) as Array<Record<string, unknown>>;
  const news = (Array.isArray(sec.news) ? sec.news : []) as Array<Record<string, unknown>>;

  return (
    <div className="entity-shell">
      <div className="card" style={{ marginBottom: 18 }}>
        <div className="section-header" style={{ marginTop: 0 }}>
          <div>
            <h2>โปรไฟล์เชื่อมโยงข้ามหน่วยงาน (Entity Profile)</h2>
            <p style={{ margin: '4px 0 0', fontSize: '0.86rem', color: 'var(--ink-soft)' }}>
              รวมข้อมูลข้ามชุดข้อมูล: e-GP + งบประมาณ 2570 + กทม. OCDS + ทะเบียนนิติบุคคล DBD + ประชากร DOPA + สตง./ป.ป.ช. + 3 ระบบศาลไทย + ราชกิจจานุเบกษา
            </p>
          </div>
          {profile && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onOpenEntity('auto', '')}
            >
              <ArrowLeft size={14} /> กลับหน้าค้นหา Entity
            </button>
          )}
        </div>

        <form
          className="filter-bar"
          onSubmit={(e) => {
            e.preventDefault();
            if (searchInput.trim()) {
              onOpenEntity(filterType === 'all' ? 'auto' : filterType, searchInput.trim());
            } else {
              runSearch('', filterType);
            }
          }}
        >
          <input
            className="input"
            placeholder="ค้นหาชื่อบริษัท/ผู้รับเหมา, กรม/หน่วยงาน, จังหวัด หรือเลขนิติบุคคล 13 หลัก..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
          <button type="submit" className="btn btn-primary">
            <Search size={15} /> ดูโปรไฟล์ข้ามหน่วยงาน
          </button>
        </form>

        <div className="tag-row" style={{ marginTop: 10 }}>
          {(
            [
              ['all', 'ทั้งหมด'],
              ['province', 'จังหวัด'],
              ['agency', 'หน่วยงานรัฐ'],
              ['contractor', 'ผู้รับเหมา / คู่สัญญา'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              className={`btn btn-sm ${filterType === val ? 'btn-primary' : ''}`}
              onClick={() => {
                setFilterType(val);
                runSearch(searchInput, val);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {loadingProfile && (
        <div className="empty-state">กำลังเชื่อมโยงข้อมูลข้ามชุดข้อมูลจากทุกหน่วยงาน...</div>
      )}

      {profileError && !loadingProfile && (
        <div className="alert-banner" role="alert">
          <span>{profileError}</span>
        </div>
      )}

      {!profile && !loadingProfile && (
        <div>
          <div className="section-header" style={{ marginTop: 0 }}>
            <h3>Entity แนะนำสำหรับสำรวจข้ามหน่วยงาน ({searchResults.length})</h3>
          </div>
          {loadingSearch ? (
            <div className="empty-state">กำลังค้นหา Entity...</div>
          ) : searchResults.length === 0 ? (
            <div className="empty-state">ไม่พบ Entity ที่ตรงกับคำค้น ลองใช้คำสั้นลงเช่น “กรมทางหลวง”, “เชียงใหม่”, “น่าน” หรือชื่อบริษัท</div>
          ) : (
            <div className="dataset-grid">
              {searchResults.map((it) => (
                <button
                  type="button"
                  key={`${it.type}:${it.id}`}
                  className="dataset-card dataset-card-clickable entity-result-card"
                  onClick={() => onOpenEntity(it.type, it.name, it.tax_id)}
                >
                  <div className="tag-row" style={{ justifyContent: 'space-between', width: '100%' }}>
                    <span className="badge badge-teal" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      {typeIcon(it.type)} {typeLabel(it.type)}
                    </span>
                    {it.tax_id && <span className="badge badge-neutral">{it.tax_id}</span>}
                  </div>
                  <h3 className="dataset-title" style={{ textAlign: 'left' }}>{it.name}</h3>
                  <div className="news-meta" style={{ textAlign: 'left' }}>{it.subtitle}</div>
                  <div className="tag-row">
                    {it.sources.map((src) => (
                      <span key={src} className="badge badge-neutral">{src}</span>
                    ))}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {profile && !loadingProfile && (
        <div className="entity-profile-body">
          <div className="card entity-header-card">
            <div className="entity-header-top">
              <div>
                <div className="tag-row">
                  <span className="badge badge-teal" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    {typeIcon(profile.entity.type)} {typeLabel(profile.entity.type)}
                  </span>
                  {profile.entity.tax_id && <span className="badge badge-neutral">เลขนิติบุคคล: {profile.entity.tax_id}</span>}
                  {profile.entity.region && <span className="badge badge-neutral">{profile.entity.region}</span>}
                  {profile.entity.ministry && <span className="badge badge-neutral">{profile.entity.ministry}</span>}
                </div>
                <h2 style={{ margin: '10px 0 4px', fontSize: '1.35rem' }}>{profile.entity.name}</h2>
                <div className="news-meta">
                  เชื่อมโยงข้อมูลได้จาก {profile.dataset_ids.length} ชุดข้อมูลเปิด
                  {profile.entity.district_count ? ` · ${profile.entity.district_count} อำเภอ/เขต` : ''}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() =>
                  onAskAi(
                    `ช่วยวิเคราะห์โปรไฟล์ข้ามหน่วยงานของ “${profile.entity.name}” (${typeLabel(profile.entity.type)}) โดยเชื่อมโยงข้อมูล e-GP, งบประมาณ, single-bidder, DBD และข้อสังเกต สตง./ป.ป.ช. หรือคำพิพากษา`
                  )
                }
              >
                <Bot size={14} /> ถาม AI วิเคราะห์ Entity นี้
              </button>
            </div>

            {profile.disclaimers.length > 0 && (
              <div className="entity-disclaimer">
                <ShieldAlert size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  {profile.disclaimers.map((d, i) => (
                    <div key={i}>{d}</div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="kpi-grid entity-kpi-grid">
            {profile.entity.type === 'province' ? (
              <>
                <div className="kpi-card">
                  <div className="kpi-value">{fmt(s.population)}</div>
                  <div className="kpi-label">ประชากร (คน · DOPA)</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-value">{fmt(s.egp_total_million_thb, 2)}</div>
                  <div className="kpi-label">มูลค่าสัญญา e-GP (ล้านบาท)</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-value">{fmt(s.egp_per_capita_thb, 0)}</div>
                  <div className="kpi-label">e-GP ต่อหัว (บาท/คน)</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-value">{fmt(s.budget_per_capita_thb, 0)}</div>
                  <div className="kpi-label">งบปี 2570 ต่อหัว (บาท/คน)</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-value">{fmt(s.tourism_revenue_2568_million_thb, 1)}</div>
                  <div className="kpi-label">รายได้ท่องเที่ยว 2568 (ล้าน)</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-value">{fmt(s.road_deaths_per_100k, 1)}</div>
                  <div className="kpi-label">เสียชีวิตบนถนน/แสนคน</div>
                </div>
              </>
            ) : (
              <>
                <div className="kpi-card">
                  <div className="kpi-value">{fmt(s.egp_total_million_thb, 2)}</div>
                  <div className="kpi-label">มูลค่า e-GP (ล้านบาท)</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-value">{fmt(s.egp_contracts_count)}</div>
                  <div className="kpi-label">จำนวนสัญญา e-GP</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-value">{fmt(s.single_bidder_count)}</div>
                  <div className="kpi-label">e-bidding ผู้เสนอราคารายเดียว</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-value">
                    {s.budget_2570_million_thb !== undefined && s.budget_2570_million_thb !== null
                      ? fmt(s.budget_2570_million_thb, 1)
                      : fmt(s.bma_total_million_thb, 2)}
                  </div>
                  <div className="kpi-label">
                    {s.budget_2570_million_thb !== undefined && s.budget_2570_million_thb !== null
                      ? 'งบปี 2570 (ล้านบาท)'
                      : 'สัญญา กทม. OCDS (ล้านบาท)'}
                  </div>
                </div>
                {profile.entity.type === 'contractor' && (
                  <>
                    <div className="kpi-card">
                      <div className="kpi-value">
                        {s.dbd_register_capital_thb ? `${fmt(Number(s.dbd_register_capital_thb) / 1e6, 2)}` : '—'}
                      </div>
                      <div className="kpi-label">ทุนจดทะเบียน DBD (ล้านบาท)</div>
                    </div>
                    <div className="kpi-card">
                      <div className="kpi-value">
                        {s.contract_to_capital_ratio ? `${fmt(s.contract_to_capital_ratio, 2)}x` : '—'}
                      </div>
                      <div className="kpi-label">สัดส่วนสัญญา / ทุน (สถิติ)</div>
                    </div>
                  </>
                )}
              </>
            )}
          </div>

          {dbd && (
            <div className="card entity-dbd-card">
              <div className="section-header" style={{ marginTop: 0 }}>
                <h3>ข้อมูลทะเบียนนิติบุคคล (DBD Open Data)</h3>
                <a
                  href={String(dbd.source_url || 'https://datawarehouse.dbd.go.th/')}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-sm"
                >
                  ตรวจผู้ถือหุ้นบน DBD DataWarehouse+ <ExternalLink size={12} />
                </a>
              </div>
              <div className="entity-kv-grid">
                <div><strong>เลขทะเบียน:</strong> {String(dbd.juristic_id || '—')}</div>
                <div><strong>สถานะ:</strong> <span className="badge badge-ok">{String(dbd.status || '—')}</span></div>
                <div><strong>ประเภท:</strong> {String(dbd.juristic_type || '—')}</div>
                <div><strong>จดทะเบียนเมื่อ:</strong> {String(dbd.register_date || '—')}</div>
                <div><strong>ทุนจดทะเบียน:</strong> {fmt(dbd.register_capital_thb, 2)} บาท</div>
                <div><strong>ทุนชำระแล้ว:</strong> {fmt(dbd.paid_up_capital_thb, 2)} บาท</div>
                <div className="full"><strong>ประเภทธุรกิจ:</strong> {String(dbd.objective_th || '—')}</div>
                <div className="full"><strong>ที่อยู่สำนักงานใหญ่:</strong> {String(dbd.address || '—')}</div>
              </div>
            </div>
          )}

          {egpContracts.length > 0 && (
            <div className="card">
              <div className="section-header" style={{ marginTop: 0 }}>
                <h3>สัญญาจัดซื้อจัดจ้าง e-GP ที่เชื่อมโยง ({egpContracts.length})</h3>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>โครงการ</th>
                      <th>หน่วยงาน</th>
                      <th>คู่สัญญา</th>
                      <th>มูลค่า (บาท)</th>
                      <th>ผู้เสนอราคา</th>
                    </tr>
                  </thead>
                  <tbody>
                    {egpContracts.slice(0, 12).map((c, i) => (
                      <tr key={i}>
                        <td>{String(c['ชื่อโครงการ'] || '').slice(0, 80)}</td>
                        <td>
                          {c['หน่วยงาน'] ? (
                            <button
                              type="button"
                              className="entity-link-btn"
                              onClick={() => onOpenEntity('agency', String(c['หน่วยงาน']))}
                            >
                              {String(c['หน่วยงาน'])}
                            </button>
                          ) : '—'}
                        </td>
                        <td>
                          {c['คู่สัญญา'] ? (
                            <button
                              type="button"
                              className="entity-link-btn"
                              onClick={() => onOpenEntity('contractor', String(c['คู่สัญญา']))}
                            >
                              {String(c['คู่สัญญา'])}
                            </button>
                          ) : '—'}
                        </td>
                        <td style={{ fontFamily: 'var(--font-mono)' }}>{fmt(c['มูลค่าสัญญา (บาท)'], 2)}</td>
                        <td>{String(c['จำนวนผู้เสนอราคา'] ?? '—')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {singleBidder.length > 0 && (
            <div className="card">
              <div className="section-header" style={{ marginTop: 0 }}>
                <h3>
                  <AlertTriangle size={15} style={{ verticalAlign: '-2px', marginRight: 5, color: 'var(--amber)' }} />
                  โครงการ e-bidding ผู้เสนอราคารายเดียว ({singleBidder.length} · เชิงสถิติ)
                </h3>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>โครงการ</th>
                      <th>จังหวัด</th>
                      <th>หน่วยงาน</th>
                      <th>มูลค่าสัญญา (บาท)</th>
                      <th>ส่วนต่างราคากลาง (%)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {singleBidder.slice(0, 10).map((sb, i) => (
                      <tr key={i}>
                        <td>{String(sb['ชื่อโครงการ'] || '').slice(0, 80)}</td>
                        <td>{String(sb['จังหวัด'] || '—')}</td>
                        <td>{String(sb['หน่วยงาน'] || '—')}</td>
                        <td style={{ fontFamily: 'var(--font-mono)' }}>{fmt(sb['มูลค่าสัญญา (บาท)'], 2)}</td>
                        <td>{fmt(sb['ส่วนต่างจากราคากลาง (%)'], 2)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {bmaContracts.length > 0 && (
            <div className="card">
              <div className="section-header" style={{ marginTop: 0 }}>
                <h3>สัญญาจัดซื้อจัดจ้าง กทม. (OCDS · {bmaContracts.length})</h3>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>ปีงบ</th>
                      <th>หน่วยงาน กทม.</th>
                      <th>โครงการ/สัญญา</th>
                      <th>มูลค่า (บาท)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bmaContracts.slice(0, 10).map((bc, i) => (
                      <tr key={i}>
                        <td>{String(bc['ปีงบ'] || '—')}</td>
                        <td>{String(bc['หน่วยงาน กทม.'] || '—')}</td>
                        <td>{String(bc['โครงการ/สัญญา'] || '').slice(0, 80)}</td>
                        <td style={{ fontFamily: 'var(--font-mono)' }}>{fmt(bc['มูลค่าสัญญา/จัดซื้อ (บาท)'], 2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {(saoReports.length > 0 || naccItems.length > 0 || courtCases.length > 0 || laws.length > 0) && (
            <div className="two-col">
              {(saoReports.length > 0 || naccItems.length > 0) && (
                <div className="card">
                  <div className="section-header" style={{ marginTop: 0 }}>
                    <h3>ข้อมูลตรวจสอบ สตง. / ป.ป.ช.</h3>
                  </div>
                  {saoReports.slice(0, 4).map((r, i) => (
                    <div className="news-item" key={`sao-${i}`}>
                      <div className="news-title">{String(r['หัวข้อรายงานตรวจสอบ'] || '')}</div>
                      <div className="news-meta">
                        <span className="badge badge-neutral">สตง.</span>
                        <span>{String(r['วันที่'] || '')}</span>
                      </div>
                    </div>
                  ))}
                  {naccItems.slice(0, 4).map((r, i) => (
                    <div className="news-item" key={`nacc-${i}`}>
                      <div className="news-title">{String(r['หัวข้อเรื่อง'] || '')}</div>
                      <div className="news-meta">
                        <span className="badge badge-warn">ป.ป.ช.</span>
                        <span>{String(r['วันที่'] || '')}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {(courtCases.length > 0 || laws.length > 0) && (
                <div className="card">
                  <div className="section-header" style={{ marginTop: 0 }}>
                    <h3>
                      <Scale size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                      คำพิพากษาและกฎหมายที่เกี่ยวข้อง
                    </h3>
                  </div>
                  {courtCases.slice(0, 4).map((c, i) => (
                    <div className="news-item" key={`ct-${i}`}>
                      <div className="news-title">
                        {String(c['เลขคำพิพากษาฎีกา'] ? `ฎีกาที่ ${c['เลขคำพิพากษาฎีกา']}` : c['ชื่อเรื่อง/ประเด็นคดีปกครอง'] || '')}
                      </div>
                      <div className="news-meta">
                        <span className="badge badge-teal">{String(c.court || 'ศาล')}</span>
                        <span>{String(c['ปี พ.ศ.'] || c['วันที่เผยแพร่'] || '')}</span>
                      </div>
                    </div>
                  ))}
                  {laws.slice(0, 4).map((l, i) => (
                    <div className="news-item" key={`lw-${i}`}>
                      <div className="news-title">{String(l['ชื่อเรื่อง/กฎหมาย'] || l['ชื่อกฎหมาย'] || '')}</div>
                      <div className="news-meta">
                        <span className="badge badge-neutral">ราชกิจจาฯ</span>
                        <span>{String(l['วันที่ประกาศ'] || '')}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {profile.dataset_ids.length > 0 && (
            <div className="card">
              <div className="section-header" style={{ marginTop: 0 }}>
                <h3>
                  <Database size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                  ชุดข้อมูลที่เชื่อมโยง ({profile.dataset_ids.length})
                </h3>
              </div>
              <div className="tag-row">
                {profile.dataset_ids.map((dsId) => (
                  <button
                    type="button"
                    key={dsId}
                    className="btn btn-sm"
                    onClick={() => onOpenDatasetById(dsId)}
                  >
                    {dsId}
                  </button>
                ))}
              </div>
            </div>
          )}

          {news.length > 0 && (
            <div className="card">
              <div className="section-header" style={{ marginTop: 0 }}>
                <h3>ข่าวประกาศที่กล่าวถึง ({news.length})</h3>
              </div>
              {news.slice(0, 5).map((n, i) => (
                <div className="news-item" key={i}>
                  <a className="news-title" href={String(n.url || '#')} target="_blank" rel="noopener noreferrer">
                    {String(n.title || '')}
                  </a>
                  <div className="news-meta">{String(n.agency || '')}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
