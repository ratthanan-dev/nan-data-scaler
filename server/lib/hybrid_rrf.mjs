/**
 * Pure Thai semantic concept expansion & Reciprocal Rank Fusion (RRF) helpers.
 * Zero DB side effects so it is directly unit-testable and reusable across
 * embeddings, hybrid search, and ranking pipelines.
 */

export const THAI_SEMANTIC_CONCEPTS = {
  flood: [
    'น้ำท่วม',
    'อุทกภัย',
    'น้ำป่า',
    'น้ำหลาก',
    'น้ำล้นตลิ่ง',
    'ระดับน้ำ',
    'พนังกั้นน้ำ',
    'flood',
  ],
  health: [
    'โรงพยาบาล',
    'สาธารณสุข',
    'อนามัย',
    'รพ.สต.',
    'แพทย์',
    'ผู้ป่วย',
    'คลินิก',
    'รักษาพยาบาล',
    'โรคระบาด',
    'สธ.',
    'hospital',
    'health',
  ],
  air: [
    'ฝุ่น',
    'pm2.5',
    'pm25',
    'pm10',
    'aqi',
    'คุณภาพอากาศ',
    'มลพิษอากาศ',
    'หมอกควัน',
    'air quality',
  ],
  fire: [
    'ไฟป่า',
    'จุดความร้อน',
    'hotspot',
    'การเผา',
    'เผาป่า',
    'fire',
    'viirs',
    'firms',
  ],
  dam: [
    'เขื่อน',
    'อ่างเก็บน้ำ',
    'กักเก็บน้ำ',
    'ปริมาณน้ำ',
    'ชลประทาน',
    'reservoir',
    'dam',
  ],
  earthquake: [
    'แผ่นดินไหว',
    'แรงสั่นสะเทือน',
    'ธรณีพิบัติภัย',
    'รอยเลื่อน',
    'อาฟเตอร์ช็อก',
    'earthquake',
    'seismic',
  ],
  procurement: [
    'จัดซื้อจัดจ้าง',
    'จัดซื้อ',
    'จัดจ้าง',
    'ประกวดราคา',
    'ประมูล',
    'สัญญา',
    'คู่สัญญา',
    'e-gp',
    'egp',
    'e-bidding',
    'ocds',
    'procurement',
  ],
  budget: [
    'งบประมาณ',
    'งบแผ่นดิน',
    'รายจ่าย',
    'วงเงิน',
    'การคลัง',
    'ภาษี',
    'รายได้',
    'budget',
  ],
  oversight: [
    'ทุจริต',
    'คอร์รัปชัน',
    'ตรวจสอบ',
    'ป.ป.ช.',
    'สตง.',
    'ชี้มูล',
    'โปร่งใส',
    'nacc',
    'sao',
    'audit',
  ],
  law: [
    'กฎหมาย',
    'พระราชบัญญัติ',
    'พ.ร.บ.',
    'พระราชกฤษฎีกา',
    'ราชกิจจานุเบกษา',
    'กฤษฎีกา',
    'ข้อบังคับ',
    'ประกาศราชการ',
    'law',
  ],
  court: [
    'ศาล',
    'คำพิพากษา',
    'คำวินิจฉัย',
    'คดี',
    'ฎีกา',
    'ศาลรัฐธรรมนูญ',
    'ศาลยุติธรรม',
    'ศาลปกครอง',
    'ตุลาการ',
    'court',
  ],
  parliament: [
    'รัฐสภา',
    'สภาผู้แทน',
    'วุฒิสภา',
    'ลงมติ',
    'โหวต',
    'ร่างกฎหมาย',
    'ญัตติ',
    'พรรคการเมือง',
    'parliament',
  ],
  tourism: [
    'ท่องเที่ยว',
    'นักท่องเที่ยว',
    'ผู้เยี่ยมเยือน',
    'โรงแรม',
    'ที่พัก',
    'อัตราเข้าพัก',
    'mots',
    'tourism',
  ],
  education: [
    'โรงเรียน',
    'การศึกษา',
    'นักเรียน',
    'นักศึกษา',
    'มหาวิทยาลัย',
    'ครู',
    'ศธ.',
    'education',
    'school',
  ],
  transport: [
    'ถนน',
    'ทางหลวง',
    'สะพาน',
    'คมนาคม',
    'จราจร',
    'ขนส่ง',
    'รถไฟ',
    'สนามบิน',
    'road',
    'transport',
  ],
  agriculture: [
    'เกษตร',
    'เกษตรกร',
    'ข้าว',
    'ข้าวโพด',
    'พืชผล',
    'ปศุสัตว์',
    'ประมง',
    'ที่ดิน',
    'ชลประทาน',
    'agriculture',
  ],
  demographics: [
    'ประชากร',
    'ทะเบียนราษฎร',
    'อำเภอ',
    'ตำบล',
    'เขต',
    'หมู่บ้าน',
    'ครัวเรือน',
    'dopa',
    'population',
  ],
  waste: [
    'ขยะ',
    'มูลฝอย',
    'สิ่งปฏิกูล',
    'รีไซเคิล',
    'บำบัดน้ำเสีย',
    'มลพิษ',
    'waste',
  ],
  civic: [
    'ร้องเรียน',
    'แจ้งปัญหา',
    'traffy',
    'fondue',
    'ทางเท้า',
    'ไฟฟ้าส่องสว่าง',
    'ท่อระบายน้ำ',
  ],
  weather: [
    'สภาพอากาศ',
    'อุณหภูมิ',
    'อากาศ',
    'พยากรณ์อากาศ',
    'ปริมาณฝน',
    'ฝนตก',
    'พายุ',
    'weather',
    'rainfall',
  ],
};

function normalizeForMatch(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Returns matched canonical concept keys for embedding feature injection.
 */
export function extractConceptFeatures(text) {
  const clean = normalizeForMatch(text);
  if (!clean) return [];
  const matched = [];
  for (const [concept, terms] of Object.entries(THAI_SEMANTIC_CONCEPTS)) {
    for (const term of terms) {
      if (clean.includes(term.toLowerCase())) {
        matched.push(concept);
        break;
      }
    }
  }
  return matched;
}

/**
 * Expands a Thai/English query with semantic synonyms from matched concept clusters,
 * excluding terms already present in the input query.
 */
export function expandThaiQueryTerms(query, { maxSynonyms = 6 } = {}) {
  const clean = normalizeForMatch(query);
  if (!clean) return { concepts: [], synonyms: [] };

  const concepts = [];
  const synonyms = [];
  const seen = new Set();

  for (const [concept, terms] of Object.entries(THAI_SEMANTIC_CONCEPTS)) {
    const hits = terms.some((t) => clean.includes(t.toLowerCase()));
    if (!hits) continue;
    concepts.push(concept);
    for (const term of terms) {
      const lower = term.toLowerCase();
      if (clean.includes(lower) || seen.has(lower)) continue;
      seen.add(lower);
      synonyms.push(term);
      if (synonyms.length >= maxSynonyms) {
        return { concepts, synonyms };
      }
    }
  }

  return { concepts, synonyms };
}

/**
 * Merges multiple ranked result lists using Reciprocal Rank Fusion (RRF).
 *
 * Each entry in `rankedLists` has shape:
 *   { source: string, weight?: number, items: Array<{ id: string, ... }> }
 *
 * Returns top `limit` merged items with normalized `score` and `match_sources`.
 */
export function fuseReciprocalRank(rankedLists, { k = 60, limit = 10, multiSourceBonus = 0.004 } = {}) {
  const safeK = Math.max(1, Number(k) || 60);
  const safeLimit = Math.max(1, Number(limit) || 10);
  const byId = new Map();

  for (const list of rankedLists || []) {
    if (!list || !Array.isArray(list.items) || list.items.length === 0) continue;
    const source = String(list.source || 'unknown');
    const weight = Number.isFinite(list.weight) ? Number(list.weight) : 1;
    const seenInSource = new Set();

    for (let i = 0; i < list.items.length; i++) {
      const item = list.items[i];
      if (!item || !item.id || seenInSource.has(item.id)) continue;
      seenInSource.add(item.id);

      const rank = i + 1;
      const contrib = weight / (safeK + rank);

      let entry = byId.get(item.id);
      if (!entry) {
        entry = {
          item: { ...item },
          rawScore: 0,
          sources: new Set(),
        };
        byId.set(item.id, entry);
      } else {
        // Keep richest item fields if an earlier list had sparser metadata
        for (const [key, val] of Object.entries(item)) {
          if (key === 'score' || key === 'match_sources') continue;
          if (entry.item[key] === undefined || entry.item[key] === null || entry.item[key] === '') {
            entry.item[key] = val;
          }
        }
      }
      entry.rawScore += contrib;
      entry.sources.add(source);
    }
  }

  const merged = [];
  for (const entry of byId.values()) {
    const matchSources = [...entry.sources];
    const bonus = matchSources.length >= 2 ? multiSourceBonus * (matchSources.length - 1) : 0;
    const normalizedScore = Number(((entry.rawScore + bonus) * (safeK + 1)).toFixed(4));
    merged.push({
      ...entry.item,
      score: normalizedScore,
      match_sources: matchSources,
    });
  }

  merged.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const modCmp = String(b.source_modified_at || '').localeCompare(String(a.source_modified_at || ''));
    if (modCmp !== 0) return modCmp;
    return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
  });

  return merged.slice(0, safeLimit);
}
