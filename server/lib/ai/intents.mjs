import { ACTIVE_PROVINCE_MATCHERS } from './province_scope.mjs';

// ============================================================
// Intent Classification & Search Term Extraction
// ============================================================

const INTENT_RULES = [
  ['air_quality', /pm\s*2\.?5|ฝุ่น|หมอกควัน|aqi|คุณภาพอากาศ|มลพิษ/i],
  ['hotspot', /ไฟป่า|จุดความร้อน|hotspot|เผาป่า|การเผา|จุดเผา|firms|ดาวเทียม/i],
  ['dam_storage', /เขื่อน|อ่างเก็บน้ำ|กักเก็บ|ความจุน้ำ|ภูมิพล|สิริกิติ์|แม่งัด|แม่กวง|กิ่วลม|กิ่วคอหมา|แควน้อย|ทับเสลา|ศรีนครินทร์|วชิราลงกรณ|ป่าสักชลสิทธิ์|ป่าสัก|ขุนด่าน|แก่งกระจาน|ปราณบุรี|กระเสียว|ลำปาว|อุบลรัตน์|สิรินธร|ลำตะคอง|ลำพระเพลิง|มูลบน|ลำแชะ|ลำนางรอง|จุฬาภรณ์|ห้วยหลวง|น้ำอูน|น้ำพุง|บางพระ|หนองปลาไหล|ประแสร์|คลองสียัด|นฤบดินทรจินดา|รัชชประภา|เชี่ยวหลาน|บางลาง|\bdam\b/i],
  ['water_level', /ระดับน้ำ|น้ำท่วม|แม่น้ำ|ล้นตลิ่ง|น้ำท่า|ตลิ่ง|เจ้าพระยา|ท่าจีน|แม่กลอง|บางปะกง|ป่าสัก|เพชรบุรี|แม่น้ำโขง|แม่น้ำชี|แม่น้ำมูล|ลำน้ำชี|ลำน้ำมูล|ตาปี|ปัตตานี|โก-?ลก|พุมดวง|ตรัง|ปากพนัง|ลุ่มน้ำ|water.?level/i],
  ['rainfall', /น้ำฝน|ปริมาณฝน|ฝนตก|ฝนสะสม|พายุ|\brain/i],
  ['weather', /อุณหภูมิ|สภาพอากาศ|อากาศวันนี้|(?<!ความ)ร้อน|หนาว|อากาศเย็น|ความชื้น|พยากรณ์|weather|temp/i],
  ['earthquake', /แผ่นดินไหว|อาฟเตอร์ช็อก|รอยเลื่อน|แมกนิจูด|ริกเตอร์|earthquake|seismic|สึนามิ/i],
  ['traffy', /traffy|fondue|ทราฟฟี่|ฟองดูว์|ร้องเรียน|แจ้งปัญหา|ทางเท้า|ไฟเสีย|เสาไฟฟ้า|ป้ายโฆษณา|หลุมบ่อ|ท่อระบาย|ปัญหาเมือง/i],
  ['districts', /กี่อำเภอ|รายชื่ออำเภอ|อำเภอ.*อะไร|อำเภอ.*บ้าง|กี่เขต|50\s*เขต|รายชื่อเขต|เขต.*กทม|เขต.*กรุงเทพ|district/i],
  ['national_budget', /งบประมาณแผ่นดิน|พ\.?ร\.?บ\.?\s*งบ|งบแผ่นดิน|งบกระทรวง|กระทรวงไหน.*งบ|งบ.*กระทรวง|งบ.*2570|งบ.*2569|งบ.*2568|งบ.*2570|หน่วยรับงบ|wevis.*budget|open.?budget|งบประมาณปี\s*25(?:68|69|70)|งบประมาณที่ระบุ/i],
  ['bma_procurement', /จัดซื้อจัดจ้าง.*(?:กทม|กรุงเทพ)|(?:กทม|กรุงเทพ).*จัดซื้อ|ผู้รับจ้าง.*(?:กทม|กรุงเทพ)|คู่สัญญา.*(?:กทม|กรุงเทพ)|ocds|open.?contracting|e-?bidding.*(?:กทม|กรุงเทพ)|วิธีเฉพาะเจาะจง.*(?:กทม|กรุงเทพ)/i],
  ['law', /ราชกิจจานุเบกษา|ราชกิจจา|กฤษฎีกา|krisdika|ratchakitcha|กฎกระทรวง|พระราชกฤษฎีกา|พ\.?ร\.?ฎ\.?|ข้อบัญญัติ|เทศบัญญัติ|ประเภท\s*ก|ประกาศกฎหมาย|กฎหมาย.*(?:2568|2569|ล่าสุด)/i],
  ['court', /ศาลรัฐธรรมนูญ|ตุลาการ|คำวินิจฉัย|คำสั่งศาล|คำพิพากษา|ฎีกา|คดีทุจริต|คดีฟอกเงิน|ยึดทรัพย์|คดีความมั่นคง|คดีก่อการร้าย|คดีปกครอง|อุทาหรณ์.*ปกครอง|ศาล(?:ไทย|ต่าง|ยุติธรรม|ฎีกา|ปกครอง)|มาตรา\s*\d+.*รัฐธรรมนูญ|รัฐธรรมนูญ.*มาตรา|ระยะเวลาพิจารณาคดี|จำนวนคดี.*ศาล|ccourt|coj|admincourt|supreme\s*court|constitutional\s*court/i],
  ['parliament', /รัฐสภา|สภาผู้แทน|วุฒิสภา|ลงมติ|ผลโหวต|โหวตสภา|ร่างกฎหมาย|ร่างพ\.?ร\.?บ\.?|พรรคการเมือง|politigraph|ญัตติ|ส\.?ส\.?|ส\.?ว\./i],
  ['tourism', /ท่องเที่ยว|นักท่องเที่ยว|ผู้เยี่ยมเยือน|รายได้ท่องเที่ยว|อัตราเข้าพัก|โรงแรม|occupancy|tourism|mots/i],
  ['population', /ประชากร|ทะเบียนราษฎร|ต่อหัว|ต่อคน|ครัวเรือน|หลังคาเรือน|population|dopa/i],
  ['dbd_juristic', /นิติบุคคล|ทุนจดทะเบียน|ทุนชำระแล้ว|\bdbd\b|กรมพัฒนาธุรกิจการค้า/i],
  ['health_hdc', /สาธารณสุข|\bhdc\b|เบาหวาน|ความดัน|โรคระบาด|โรคติดต่อ|สธ\./i],
  ['education_moe', /การศึกษา|จำนวนโรงเรียน|สถานศึกษา|นักเรียน|ศธ\.|สพฐ\.|g-?code/i],
  ['road_accident', /อุบัติเหตุทางถนน|เสียชีวิต.*ถนน|thairsc|3\s*ฐาน|จักรยานยนต์.*อุบัติเหตุ|จราจร.*เสียชีวิต/i],
  ['news', /ข่าว|ประกาศ|ประชาสัมพันธ์|ภารกิจ|ผู้ว่า|news/i],
  ['stats_overview', /สรุป|ภาพรวม|สถานการณ์|มีข้อมูลอะไร|มีกี่จังหวัด|กี่ชุดข้อมูล|ครอบคลุม|ช่วยอะไรได้|ทำอะไรได้|สวัสดี|หวัดดี|^hi$|^hello$/i],
  [
    'oversight',
    /ป\.?ป\.?ช\.?|\bnacc\b|สตง\.?|ตรวจเงินแผ่นดิน|หน่วยรับตรวจ|ชี้มูล|ทุจริต|คอร์รัปชั[น่]|โกง|น่าสงสัย|ร่ำรวยผิดปกติ|บัญชีทรัพย์สิน|\bITA\b|คุณธรรมและความโปร่งใส|วินัยการเงิน|ข้อตรวจพบ/i,
  ],
  [
    'egp_procurement',
    /จัดซื้อจัดจ้าง|จัดซื้อ|จัดจ้าง|e-?gp|e-?bidding|ประกวดราคา|เฉพาะเจาะจง|คู่สัญญา|ผู้รับจ้าง|ผู้เสนอราคา|ราคากลาง|มูลค่าสัญญา|กรมบัญชีกลาง|ก่อสร้าง.*สัญญา|ผู้เสนอราคารายเดียว/i,
  ],
  [
    'finance',
    /งบประมาณ|งบการเงิน|งบดุล|งบลงทุน|งบโครงการ|งบจังหวัด|งบท้องถิ่น|งบรายจ่าย|งบกลาง|งบอุดหนุน|(?:เช็ค|ตรวจ|ตรวจสอบ|ดู|ขอ|หา|สรุป)งบ|งบ(?:ของ|ใน|ที่|น่า|ผิด)|การเงิน|การคลัง|จัดซื้อ|จัดจ้าง|e-?gp|รายรับ|รายจ่าย|ค่าใช้จ่าย|หนี้สิน|หนี้สาธารณะ|ภาษี|เงินอุดหนุน|เงินสะสม|ทุจริต|คอร์รัปชั[น่]|โกง|น่าสงสัย|ความโปร่งใส|ตรวจสอบบัญชี|สตง\.?|ป\.?ป\.?ช\.?|(?:งบ|การเงิน|การคลัง|จัดซื้อ|จัดจ้าง|โครงการ|สัญญา|รายจ่าย).{0,12}ผิดปกติ|ผิดปกติ.{0,12}(?:งบ|การเงิน|การคลัง|จัดซื้อ|จัดจ้าง|โครงการ|สัญญา|รายจ่าย)/i,
  ],
  [
    'datasets',
    /ชุดข้อมูล|dataset|ตาราง|csv|xlsx|excel|สถิติ|ข้อมูลเปิด|ค้นหา|หาข้อมูล|เกษตร|ข้าว|ข้าวโพด|ยาง|ลำไย|ลิ้นจี่|กาแฟ|ขยะ|สาธารณสุข|โรงพยาบาล|รพ\.|โรงเรียน|การศึกษา|ท่องเที่ยว|ประชากร|งบประมาณ|งบการเงิน|การเงิน|การคลัง|จัดซื้อ|จัดจ้าง|รายรับ|รายจ่าย|ภาษี|จราจร|อุบัติเหตุ|เศรษฐกิจ|รายได้|ปศุสัตว์|ประมง|ป่าไม้|พลังงาน|น้ำประปา|ไฟฟ้า/i,
  ],
];

export function detectIntents(message) {
  const intents = detectIntentsRaw(message);
  if (intents.includes('finance') && !intents.includes('datasets')) intents.push('datasets');
  if (intents.includes('finance') && /2570|2569|2568|กระทรวง|แผ่นดิน|สำนักงบ/.test(String(message || '')) && !intents.includes('national_budget')) {
    intents.push('national_budget');
  }
  return intents;
}

function detectIntentsRaw(message) {
  const text = String(message || '').trim();
  const matched = [];
  for (const [intent, re] of INTENT_RULES) {
    if (re.test(text)) matched.push(intent);
  }

  if (matched.length === 0) {
    return ['datasets'];
  }

  const hasSpecific = matched.some((m) => m !== 'stats_overview');
  const explicitHubOverview = /ภาพรวม|มีข้อมูลอะไร|มีกี่จังหวัด|กี่ชุดข้อมูล|ครอบคลุม|ช่วยอะไรได้|ทำอะไรได้/.test(text);
  const filtered = hasSpecific && !explicitHubOverview ? matched.filter((m) => m !== 'stats_overview') : matched;

  if (
    filtered.length === 1 &&
    filtered[0] === 'stats_overview' &&
    /วันนี้|สถานการณ์|สรุป|ภาพรวม/.test(text)
  ) {
    return ['stats_overview', 'air_quality', 'hotspot', 'dam_storage', 'news'];
  }

  return filtered;
}

const FALLBACK_TOPIC_KEYWORDS = [
  'งบการเงิน',
  'จัดซื้อจัดจ้าง',
  'การคลัง',
  'การเงิน',
  'รายจ่าย',
  'รายได้',
  'ภาษี',
  'ข้าวโพด',
  'ข้าว',
  'ขยะ',
  'โรงพยาบาล',
  'โรงเรียน',
  'ท่องเที่ยว',
  'ประชากร',
  'งบประมาณ',
  'เกษตร',
  'สาธารณสุข',
  'น้ำท่วม',
  'ไฟป่า',
  'ถนน',
  'ทางเท้า',
  'ป้าย',
  'เสาไฟฟ้า',
  'จราจร',
  'อุบัติเหตุ',
  'ประมง',
  'ปศุสัตว์',
  'การศึกษา',
  'เศรษฐกิจ',
  'พลังงาน',
  'อำเภอ',
  'เขต',
];

const FILLER_PHRASES = [
  'น่าสงสัย',
  'ผิดปกติ',
  'ตรวจสอบ',
  'เช็คดู',
  'เช็ค',
  'ปริมาณการผลิต',
  'หาชุดข้อมูล',
  'สรุปให้หน่อย',
  'ช่วยสรุป',
  'บอกหน่อย',
  'ดูข้อมูล',
  'หาข้อมูล',
  'หน่อยครับ',
  'หน่อยค่ะ',
  'มีอะไรบ้าง',
  'เป็นอย่างไร',
  'เป็นยังไง',
  'ได้ไหม',
  'ชุดข้อมูล',
  'เกี่ยวกับ',
  'เท่าไหร่',
  'เท่าไร',
  'ข้อมูล',
  'ค้นหา',
  'จังหวัด',
  'วันนี้',
  'ตอนนี้',
  'ล่าสุด',
  'เรื่อง',
  'หน่อย',
  'ช่วย',
  'ครับ',
  'ค่ะ',
  'คะ',
  'มั้ย',
  'ไหม',
  'นะ',
  'ขอ',
  'ของ',
  'จ.',
  'ใน',
  'ที่',
];

const FINANCE_AUDIT_RE =
  /น่าสงสัย|ผิดปกติ|ทุจริต|คอร์รัปชั[น่]|โกง|ส่อทุจริต|โปร่งใส|ตรวจสอบบัญชี|เช็คงบ|ตรวจสอบงบ|ตรวจงบ|จัดซื้อ|จัดจ้าง|e-?gp|สตง\.?|ป\.?ป\.?ช\.?/i;

const FINANCE_CORE_RE =
  /งบประมาณ|งบรายจ่าย|งบการเงิน|งบดุล|งบลงทุน|งบอุดหนุน|รายรับ|รายจ่าย|รายได้|การเงิน|การคลัง|จัดซื้อ|จัดจ้าง|ภาษี|เงินฝาก|สินเชื่อ|เงินอุดหนุน|ค่าใช้จ่าย|หนี้สิน/;

const BUDGET_STRONG_RE =
  /งบประมาณ|งบรายจ่าย|งบการเงิน|งบดุล|งบลงทุน|งบอุดหนุน|การคลัง|จัดซื้อ|จัดจ้าง|รายรับรายจ่าย/;

const FINANCE_SUBTOPICS = [
  'ท่องเที่ยว',
  'OTOP',
  'ไฟป่า',
  'หมอกควัน',
  'อุทกภัย',
  'น้ำท่วม',
  'พลังงาน',
  'อบจ',
  'การศึกษา',
  'สาธารณสุข',
  'เกษตร',
];

function stripFiscalYear(text) {
  return String(text || '').replace(/ประจำปีงบประมาณ|ปีงบประมาณ/g, ' ');
}

export function isFinanceAuditQuery(message) {
  return FINANCE_AUDIT_RE.test(String(message || ''));
}

export function pickFinanceTerms(message) {
  const text = String(message || '');
  const terms = ['งบประมาณ'];
  const push = (t) => {
    if (!terms.includes(t)) terms.push(t);
  };
  const map = [
    [/การเงิน|งบการเงิน|งบดุล|สินเชื่อ|เงินฝาก|หนี้/, 'การเงิน'],
    [/การคลัง|ภาษี|เงินสะสม/, 'การคลัง'],
    [/จัดซื้อ|จัดจ้าง|e-?gp/i, 'จัดซื้อ'],
    [/รายจ่าย|ค่าใช้จ่าย|งบรายจ่าย/, 'รายจ่าย'],
    [/รายได้|รายรับ|otop/i, 'รายได้'],
  ];
  for (const [re, term] of map) {
    if (re.test(text)) push(term);
  }
  if (terms.length < 3) {
    push('รายจ่าย');
    push('รายได้');
  }
  return terms.slice(0, 4);
}

export function scoreFinanceDataset(dataset, message = '') {
  const cleanTitle = stripFiscalYear(dataset?.title);
  const cleanDesc = stripFiscalYear(dataset?.description);
  const tagsText = Array.isArray(dataset?.tags) ? dataset.tags.join(' ') : '';

  let score = 0;
  if (BUDGET_STRONG_RE.test(cleanTitle)) score += 18;
  else if (FINANCE_CORE_RE.test(cleanTitle)) score += 10;

  if (FINANCE_CORE_RE.test(tagsText)) score += 6;
  if (FINANCE_CORE_RE.test(cleanDesc)) score += 4;

  if (score === 0) return 0;

  const msgLower = String(message || '').toLowerCase();
  const titleLower = String(dataset?.title || '').toLowerCase();
  for (const kw of FINANCE_SUBTOPICS) {
    const kwLower = kw.toLowerCase();
    if (msgLower.includes(kwLower) && titleLower.includes(kwLower)) {
      score += 8;
    }
  }

  const asksRevenueOnly = /รายได้|รายรับ|otop/i.test(message) && !/งบ|การคลัง|จัดซื้อ|จัดจ้าง/.test(message);
  if (!asksRevenueOnly && /งบ|การเงิน|การคลัง|จัดซื้อ|จัดจ้าง/.test(message) && BUDGET_STRONG_RE.test(cleanTitle)) {
    score += 4;
  }
  if (/รายได้|รายรับ|otop/i.test(message) && cleanTitle.includes('รายได้')) {
    score += 6;
  }
  if (/จัดซื้อ|จัดจ้าง/.test(message) && /จัดซื้อ|จัดจ้าง/.test(cleanTitle)) {
    score += 6;
  }

  return score;
}

export function extractSearchQuery(message, matchedSlugs = []) {
  let cleaned = String(message || '').trim();

  // Identify strongest topic keyword before stripping
  const fallbackKeyword = FALLBACK_TOPIC_KEYWORDS.find((kw) => cleaned.includes(kw)) || '';

  // Remove matched province aliases
  for (const slug of matchedSlugs) {
    const m = ACTIVE_PROVINCE_MATCHERS.find((x) => x.slug === slug);
    if (!m) continue;
    for (const term of m.removeTerms) {
      cleaned = cleaned.replace(new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' ');
    }
  }

  for (const phrase of FILLER_PHRASES) {
    cleaned = cleaned.replaceAll(phrase, ' ');
  }

  cleaned = cleaned
    .replace(/[?？!.,;:"'()\[\]{}]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // If the cleaned string is very short or empty, prefer the matched topic keyword
  if (cleaned.length < 2 && fallbackKeyword) {
    cleaned = fallbackKeyword;
  }

  return {
    query: cleaned || fallbackKeyword || String(message || '').trim().slice(0, 60),
    fallbackKeyword,
  };
}

