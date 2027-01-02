// ============================================================
// Formatting Helpers
// ============================================================

export function formatThaiTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return d.toLocaleString('th-TH', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Bangkok',
    });
  } catch {
    return iso;
  }
}

export function fmtNum(val, digits = 0) {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) return '—';
  const num = Number(val);
  return num.toLocaleString('th-TH', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function sortByPrimaryDesc(rows) {
  return [...rows].sort((a, b) => (Number(b.primary_value) || -Infinity) - (Number(a.primary_value) || -Infinity));
}

export function topDistinctByProvince(rows, limit = 5) {
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    if (!seen.has(r.province_slug)) {
      seen.add(r.province_slug);
      out.push(r);
      if (out.length >= limit) break;
    }
  }
  return out;
}

export function latestObserved(rows) {
  let latest = null;
  let latestTs = 0;
  for (const r of rows) {
    if (!r.observed_at) continue;
    const ts = new Date(r.observed_at).getTime();
    if (!Number.isNaN(ts) && ts > latestTs) {
      latestTs = ts;
      latest = r.observed_at;
    }
  }
  return latest;
}

export function pickTraffyFilter(message) {
  const topicWords = ['ทางเท้า', 'ถนน', 'เสาไฟฟ้า', 'ไฟเสีย', 'ป้ายโฆษณา', 'ป้าย', 'ขยะ', 'ท่อระบาย', 'น้ำท่วม', 'ต้นไม้', 'หลุมบ่อ', 'เสียงดัง', 'จราจร', 'แสงสว่าง', 'สะพาน', 'คลอง'];
  return topicWords.find((w) => message.includes(w)) || '';
}

export function pickNewsFilter(message) {
  const cleaned = String(message || '')
    .replace(/ข่าวสาร|ข่าวประกาศ|ข่าว|ประกาศ|ประชาสัมพันธ์|ภารกิจ|ผู้ว่า|ล่าสุด|วันนี้|ของ|ใน|ที่|จังหวัด|จ\.|กทม\.?|กรุงเทพมหานคร|กรุงเทพฯ|กรุงเทพ|ครับ|ค่ะ|หน่อย|มีอะไรบ้าง/g, ' ')
    .replace(/[?？!]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 2 && cleaned.length <= 40 ? cleaned : '';
}

export function pickOversightEntityFilter(message) {
  const m = String(message || '').match(/(?:อบต\.|อบจ\.|เทศบาล(?:นคร|เมือง|ตำบล)?|อำเภอ|อ\.)\s*([ก-๙a-zA-Z0-9]+)/);
  if (m && m[1] && m[1].length >= 2) return m[1];
  return '';
}

export function summarizeRecord(recordData) {
  if (!recordData || typeof recordData !== 'object') return '';
  const entries = Object.entries(recordData)
    .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
    .slice(0, 6)
    .map(([k, v]) => `${k}: ${String(v).slice(0, 60)}`);
  return entries.join(' · ');
}

