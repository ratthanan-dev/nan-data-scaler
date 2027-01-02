import React, { useState } from 'react';
import { Search } from 'lucide-react';
import { api, type ProvinceItem } from '../api';

interface PlaygroundTabProps {
  selectedProvince: string;
  provinceDisplayName: string;
  currentProvinceObj: ProvinceItem | null;
}

export function PlaygroundTab({
  selectedProvince,
  provinceDisplayName,
  currentProvinceObj,
}: PlaygroundTabProps) {
  const [pgQuery, setPgQuery] = useState('PM2.5');
  const [pgType, setPgType] = useState('all');
  const [pgResult, setPgResult] = useState<unknown>(null);
  const [pgLoading, setPgLoading] = useState(false);

  const runPlayground = async () => {
    setPgLoading(true);
    try {
      if (pgType === 'environment') {
        setPgResult(await api.environment(selectedProvince, 'all', false));
      } else if (pgType === 'earthquake') {
        setPgResult(await api.environment(selectedProvince, 'earthquake', false));
      } else if (pgType === 'earthquake_table') {
        setPgResult(await api.datasetRecords('bangkok:tmd:earthquakes_latest', pgQuery, 30));
      } else if (pgType === 'hotspot') {
        setPgResult(await api.environment(selectedProvince, 'hotspot', false));
      } else if (pgType === 'dam_storage') {
        setPgResult(await api.environment(selectedProvince, 'dam_storage', false));
      } else if (pgType === 'traffy') {
        setPgResult(await api.datasetRecords('bangkok:traffy:live_reports', pgQuery, 20));
      } else if (pgType === 'traffy_stats_77') {
        setPgResult(await api.datasetRecords('bangkok:traffy:national_province_stats', pgQuery, 30));
      } else if (pgType === 'traffy_phuket') {
        setPgResult(await api.datasetRecords('phuket:traffy:live_reports', pgQuery, 20));
      } else if (pgType === 'traffy_songkhla') {
        setPgResult(await api.datasetRecords('songkhla:traffy:live_reports', pgQuery, 20));
      } else if (pgType === 'bkk_districts') {
        setPgResult(await api.datasetRecords('bangkok:ref:dopa_districts_50', pgQuery, 50));
      } else if (pgType === 'districts') {
        const dsId =
          selectedProvince === 'bangkok'
            ? 'bangkok:ref:dopa_districts_50'
            : currentProvinceObj
              ? `${currentProvinceObj.slug}:ref:dopa_districts_${currentProvinceObj.code}`
              : 'nan:ref:dopa_districts_55';
        setPgResult(await api.datasetRecords(dsId, pgQuery, 60));
      } else {
        setPgResult(await api.search(pgQuery, selectedProvince, pgType === 'all' ? 'all' : pgType, 10));
      }
    } catch (err) {
      setPgResult({ error: err instanceof Error ? err.message : 'Query failed' });
    } finally {
      setPgLoading(false);
    }
  };

  return (
    <div className="card">
      <div className="section-header" style={{ marginTop: 0 }}>
        <h2>ทดลองเรียกค้นข้อมูลจริง</h2>
        <span className="section-meta">ทดสอบคำสั่งแบบเดียวกับที่ AI เรียกใช้ · {provinceDisplayName}</span>
      </div>
      <div className="filter-bar-3">
        <input
          className="input"
          value={pgQuery}
          onChange={(e) => setPgQuery(e.target.value)}
          placeholder="พิมพ์คำค้น เช่น PM2.5, ขยะ, ข้าว, พิษณุโลก, ทางเท้า..."
        />
        <select className="input" value={pgType} onChange={(e) => setPgType(e.target.value)}>
          <option value="all">ค้นหาทั้งหมด (Hybrid)</option>
          <option value="datasets">เฉพาะชุดข้อมูล</option>
          <option value="tabular">เฉพาะตารางข้อมูล</option>
          <option value="news">เฉพาะข่าวประกาศ</option>
          <option value="earthquake">แผ่นดินไหวล่าสุด (TMD)</option>
          <option value="earthquake_table">ตารางเหตุการณ์แผ่นดินไหว (80 ล่าสุด)</option>
          <option value="traffy_stats_77">สถิติ Traffy Fondue 77 จังหวัด</option>
          <option value="traffy">Traffy Fondue กทม. (ล่าสุด)</option>
          <option value="traffy_phuket">Traffy Fondue ภูเก็ต (ล่าสุด)</option>
          <option value="traffy_songkhla">Traffy Fondue หาดใหญ่–สงขลา</option>
          <option value="districts">ตารางอำเภอ/เขต (DOPA จังหวัดที่เลือก)</option>
          <option value="bkk_districts">ตาราง 50 เขต กทม.</option>
          <option value="hotspot">จุดความร้อนไฟป่า 24 ชม.</option>
          <option value="dam_storage">ปริมาณน้ำเขื่อนหลัก</option>
          <option value="environment">ค่าตรวจวัดสิ่งแวดล้อมทั้งหมด</option>
        </select>
        <button className="btn btn-primary" onClick={runPlayground} disabled={pgLoading}>
          <Search size={15} /> {pgLoading ? 'กำลังค้นหา...' : 'รันคำสั่ง'}
        </button>
      </div>
      {pgResult !== null ? (
        <div className="code-block" style={{ maxHeight: 460 }}>
          {JSON.stringify(pgResult, null, 2)}
        </div>
      ) : (
        <div className="empty-state">กดปุ่ม “รันคำสั่ง” เพื่อดูผลลัพธ์ JSON จริงที่ AI จะได้รับ</div>
      )}
    </div>
  );
}
