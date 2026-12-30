import { PROVINCES, getProvince, getActiveProvinces } from '../connectors/provinces.mjs';
import {
  getHubStats,
  listProvinces,
  listDatasets,
  queryTabularRecords,
  listEnvironmentReadings,
  listNews,
  hybridSearch,
} from './db.mjs';

// ============================================================
// Rate Limiting & Short-TTL In-Memory Read Cache
// ============================================================

const rateBuckets = new Map();

/**
 * Simple sliding-window per-client rate limiter to protect the single Cloud Run instance.
 */
export function checkAskRateLimit(clientKey, { max = 20, windowMs = 60_000 } = {}) {
  const key = String(clientKey || 'unknown').slice(0, 128);
  const now = Date.now();
  const cutoff = now - windowMs;

  if (rateBuckets.size > 500) {
    for (const [k, arr] of rateBuckets.entries()) {
      const fresh = arr.filter((t) => t > cutoff);
      if (fresh.length === 0) rateBuckets.delete(k);
      else rateBuckets.set(k, fresh);
    }
  }

  const prev = (rateBuckets.get(key) || []).filter((t) => t > cutoff);
  if (prev.length >= max) {
    const oldest = prev[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBuckets.set(key, prev);
    return { allowed: false, retryAfterSec };
  }

  prev.push(now);
  rateBuckets.set(key, prev);
  return { allowed: true, retryAfterSec: 0 };
}

const CACHE_TTL_MS = 60_000;
const statsCache = new Map();
const envCache = new Map();
let provincesCache = { expiresAt: 0, value: null };

async function getCachedStats(province) {
  const now = Date.now();
  const hit = statsCache.get(province);
  if (hit && hit.expiresAt > now) return hit.value;
  const value = await getHubStats(province);
  statsCache.set(province, { expiresAt: now + CACHE_TTL_MS, value });
  return value;
}

async function getCachedEnv(province) {
  const now = Date.now();
  const hit = envCache.get(province);
  if (hit && hit.expiresAt > now) return hit.value;
  const value = await listEnvironmentReadings({ province, metricType: 'all' });
  envCache.set(province, { expiresAt: now + CACHE_TTL_MS, value });
  return value;
}

async function getCachedProvinces() {
  const now = Date.now();
  if (provincesCache.value && provincesCache.expiresAt > now) return provincesCache.value;
  const value = await listProvinces();
  provincesCache = { expiresAt: now + CACHE_TTL_MS, value };
  return value;
}

// ============================================================
// Province Scope Resolution
// ============================================================

const ACTIVE_PROVINCE_MATCHERS = [
  {
    slug: 'bangkok',
    patterns: [/กรุงเทพมหานคร/, /กรุงเทพฯ/, /กรุงเทพ/, /กทม\.?/, /\bbangkok\b/i, /\bbkk\b/i],
    removeTerms: ['กรุงเทพมหานคร', 'กรุงเทพฯ', 'กรุงเทพ', 'กทม.', 'กทม', 'bangkok', 'bkk'],
  },
  {
    slug: 'chiangmai',
    patterns: [/เชียงใหม่/, /\bchiang\s*mai\b/i],
    removeTerms: ['เชียงใหม่', 'chiangmai', 'chiang mai'],
  },
  {
    slug: 'chiangrai',
    patterns: [/เชียงราย/, /\bchiang\s*rai\b/i],
    removeTerms: ['เชียงราย', 'chiangrai', 'chiang rai'],
  },
  {
    slug: 'maehongson',
    patterns: [/แม่ฮ่องสอน/, /\bmae\s*hong\s*son\b/i],
    removeTerms: ['แม่ฮ่องสอน', 'maehongson', 'mae hong son'],
  },
  {
    slug: 'kamphaengphet',
    patterns: [/กำแพงเพชร/, /\bkamphaeng\s*phet\b/i],
    removeTerms: ['กำแพงเพชร', 'kamphaengphet', 'kamphaeng phet'],
  },
  {
    slug: 'nakhonsawan',
    patterns: [/นครสวรรค์/, /ปากน้ำโพ/, /\bnakhon\s*sawan\b/i],
    removeTerms: ['นครสวรรค์', 'ปากน้ำโพ', 'nakhonsawan', 'nakhon sawan'],
  },
  {
    slug: 'phitsanulok',
    patterns: [/พิษณุโลก/, /เขื่อนแควน้อย/, /\bphitsanulok\b/i],
    removeTerms: ['พิษณุโลก', 'phitsanulok'],
  },
  {
    slug: 'phetchabun',
    patterns: [/เพชรบูรณ์/, /\bphetchabun\b/i],
    removeTerms: ['เพชรบูรณ์', 'phetchabun'],
  },
  {
    slug: 'uthaithani',
    patterns: [/อุทัยธานี/, /\buthai\s*thani\b/i],
    removeTerms: ['อุทัยธานี', 'uthaithani', 'uthai thani'],
  },
  {
    slug: 'uttaradit',
    patterns: [/อุตรดิตถ์/, /เขื่อนสิริกิติ์/, /\buttaradit\b/i],
    removeTerms: ['อุตรดิตถ์', 'uttaradit'],
  },
  {
    slug: 'sukhothai',
    patterns: [/สุโขทัย/, /\bsukhothai\b/i],
    removeTerms: ['สุโขทัย', 'sukhothai'],
  },
  {
    slug: 'lampang',
    patterns: [/ลำปาง/, /\blampang\b/i],
    removeTerms: ['ลำปาง', 'lampang'],
  },
  {
    slug: 'lamphun',
    patterns: [/ลำพูน/, /\blamphun\b/i],
    removeTerms: ['ลำพูน', 'lamphun'],
  },
  {
    slug: 'phichit',
    patterns: [/พิจิตร/, /\bphichit\b/i],
    removeTerms: ['พิจิตร', 'phichit'],
  },
  {
    slug: 'phayao',
    patterns: [/พะเยา/, /\bphayao\b/i],
    removeTerms: ['พะเยา', 'phayao'],
  },
  {
    slug: 'nan',
    patterns: [/จังหวัดน่าน/, /จ\.น่าน/, /เมืองน่าน/, /น่าน(?!น้ำ|ฟ้า)/, /\bnan\b/i],
    removeTerms: ['จังหวัดน่าน', 'จ.น่าน', 'เมืองน่าน', 'น่าน', 'nan'],
  },
  {
    slug: 'phrae',
    patterns: [
      /จังหวัดแพร่/,
      /จ\.แพร่/,
      /เมืองแพร่/,
      /(?<!เผย|การ|ที่|มี|จะ|ให้|ถูก|ออก)แพร่(?!ระบาด|กระจาย|หลาย|ภาพ|เชื้อ|พันธุ์|สะพัด|ข่าว|ออก)/,
      /\bphrae\b/i,
    ],
    removeTerms: ['จังหวัดแพร่', 'จ.แพร่', 'เมืองแพร่', 'แพร่', 'phrae'],
  },
  {
    slug: 'tak',
    patterns: [
      /จังหวัดตาก/,
      /จ\.ตาก/,
      /เมืองตาก/,
      /แม่สอด/,
      /เขื่อนภูมิพล/,
      /(?<!กระ|ไป|โดน|ถูก)ตาก(?!ผ้า|แดด|แห้ง|ลม|อากาศ|น้ำค้าง)/,
      /\btak\b/i,
    ],
    removeTerms: ['จังหวัดตาก', 'จ.ตาก', 'เมืองตาก', 'ตาก', 'tak'],
  },
  // Central Thailand (18 new provinces)
  {
    slug: 'samutprakan',
    patterns: [/สมุทรปราการ/, /ปากน้ำ(?!โพ)/, /\bsamut\s*prakan\b/i],
    removeTerms: ['สมุทรปราการ', 'ปากน้ำ', 'samutprakan', 'samut prakan'],
  },
  {
    slug: 'nonthaburi',
    patterns: [/นนทบุรี/, /\bnonthaburi\b/i],
    removeTerms: ['นนทบุรี', 'nonthaburi'],
  },
  {
    slug: 'pathumthani',
    patterns: [/ปทุมธานี/, /\bpathum\s*thani\b/i],
    removeTerms: ['ปทุมธานี', 'pathumthani', 'pathum thani'],
  },
  {
    slug: 'ayutthaya',
    patterns: [/พระนครศรีอยุธยา/, /อยุธยา/, /\bayutthaya\b/i],
    removeTerms: ['พระนครศรีอยุธยา', 'อยุธยา', 'ayutthaya'],
  },
  {
    slug: 'angthong',
    patterns: [/อ่างทอง/, /\bang\s*thong\b/i],
    removeTerms: ['อ่างทอง', 'angthong', 'ang thong'],
  },
  {
    slug: 'lopburi',
    patterns: [/ลพบุรี/, /\blopburi\b/i],
    removeTerms: ['ลพบุรี', 'lopburi'],
  },
  {
    slug: 'singburi',
    patterns: [/สิงห์บุรี/, /\bsing\s*buri\b/i],
    removeTerms: ['สิงห์บุรี', 'singburi', 'sing buri'],
  },
  {
    slug: 'chainat',
    patterns: [/ชัยนาท/, /\bchai\s*nat\b/i],
    removeTerms: ['ชัยนาท', 'chainat', 'chai nat'],
  },
  {
    slug: 'saraburi',
    patterns: [/สระบุรี/, /เขื่อนป่าสัก/, /\bsaraburi\b/i],
    removeTerms: ['สระบุรี', 'saraburi'],
  },
  {
    slug: 'nakhonnayok',
    patterns: [/นครนายก/, /เขื่อนขุนด่าน/, /\bnakhon\s*nayok\b/i],
    removeTerms: ['นครนายก', 'nakhonnayok', 'nakhon nayok'],
  },
  {
    slug: 'ratchaburi',
    patterns: [/ราชบุรี/, /\bratchaburi\b/i],
    removeTerms: ['ราชบุรี', 'ratchaburi'],
  },
  {
    slug: 'kanchanaburi',
    patterns: [/กาญจนบุรี/, /เขื่อนศรีนครินทร์/, /เขื่อนวชิราลงกรณ/, /\bkanchanaburi\b/i],
    removeTerms: ['กาญจนบุรี', 'kanchanaburi'],
  },
  {
    slug: 'suphanburi',
    patterns: [/สุพรรณบุรี/, /เขื่อนกระเสียว/, /\bsuphan\s*buri\b/i],
    removeTerms: ['สุพรรณบุรี', 'suphanburi', 'suphan buri'],
  },
  {
    slug: 'nakhonpathom',
    patterns: [/นครปฐม/, /\bnakhon\s*pathom\b/i],
    removeTerms: ['นครปฐม', 'nakhonpathom', 'nakhon pathom'],
  },
  {
    slug: 'samutsakhon',
    patterns: [/สมุทรสาคร/, /มหาชัย/, /\bsamut\s*sakhon\b/i],
    removeTerms: ['สมุทรสาคร', 'มหาชัย', 'samutsakhon', 'samut sakhon'],
  },
  {
    slug: 'samutsongkhram',
    patterns: [/สมุทรสงคราม/, /แม่กลอง/, /\bsamut\s*songkhram\b/i],
    removeTerms: ['สมุทรสงคราม', 'แม่กลอง', 'samutsongkhram', 'samut songkhram'],
  },
  {
    slug: 'phetchaburi',
    patterns: [/เพชรบุรี/, /เขื่อนแก่งกระจาน/, /\bphetchaburi\b/i],
    removeTerms: ['เพชรบุรี', 'phetchaburi'],
  },
  {
    slug: 'prachuapkhirikhan',
    patterns: [/ประจวบคีรีขันธ์/, /ประจวบคิรีขันธ์/, /หัวหิน/, /เขื่อนปราณบุรี/, /จังหวัดประจวบ|จ\.ประจวบ|เมืองประจวบ/, /\bprachuap/i],
    removeTerms: ['ประจวบคีรีขันธ์', 'ประจวบคิรีขันธ์', 'จังหวัดประจวบ', 'จ.ประจวบ', 'เมืองประจวบ', 'prachuapkhirikhan', 'prachuap khiri khan', 'prachuap'],
  },
  // Northeastern Thailand / Isan (20 provinces)
  {
    slug: 'nakhonratchasima',
    patterns: [/นครราชสีมา/, /โคราช/, /เขื่อนลำตะคอง/, /เขื่อนลำพระเพลิง/, /เขื่อนมูลบน/, /เขื่อนลำแชะ/, /\bnakhon\s*ratchasima\b/i, /\bkorat\b/i],
    removeTerms: ['นครราชสีมา', 'โคราช', 'nakhonratchasima', 'nakhon ratchasima', 'korat'],
  },
  {
    slug: 'buriram',
    patterns: [/บุรีรัมย์/, /เขื่อนลำนางรอง/, /\bburi\s*ram\b/i],
    removeTerms: ['บุรีรัมย์', 'buriram', 'buri ram'],
  },
  {
    slug: 'surin',
    patterns: [/สุรินทร์/, /\bsurin\b/i],
    removeTerms: ['สุรินทร์', 'surin'],
  },
  {
    slug: 'sisaket',
    patterns: [/ศรีสะเกษ/, /\bsisaket\b/i, /\bsri\s*saket\b/i],
    removeTerms: ['ศรีสะเกษ', 'sisaket', 'sri saket'],
  },
  {
    slug: 'ubonratchathani',
    patterns: [/อุบลราชธานี/, /จ\.อุบล/, /จังหวัดอุบล/, /เมืองอุบล/, /อุบล(?!รัตน์)/, /เขื่อนสิรินธร/, /\bubon/i],
    removeTerms: ['อุบลราชธานี', 'จังหวัดอุบล', 'จ.อุบล', 'เมืองอุบล', 'ubonratchathani', 'ubon ratchathani', 'ubon'],
  },
  {
    slug: 'yasothon',
    patterns: [/ยโสธร/, /\byasothon\b/i],
    removeTerms: ['ยโสธร', 'yasothon'],
  },
  {
    slug: 'chaiyaphum',
    patterns: [/ชัยภูมิ/, /เขื่อนจุฬาภรณ์/, /\bchaiyaphum\b/i],
    removeTerms: ['ชัยภูมิ', 'chaiyaphum'],
  },
  {
    slug: 'amnatcharoen',
    patterns: [/อำนาจเจริญ/, /\bamnat\s*charoen\b/i],
    removeTerms: ['อำนาจเจริญ', 'amnatcharoen', 'amnat charoen'],
  },
  {
    slug: 'buengkan',
    patterns: [/บึงกาฬ/, /\bbueng\s*kan\b/i],
    removeTerms: ['บึงกาฬ', 'buengkan', 'bueng kan'],
  },
  {
    slug: 'nongbualamphu',
    patterns: [/หนองบัวลำภู/, /\bnong\s*bua\s*lam\s*phu\b/i],
    removeTerms: ['หนองบัวลำภู', 'nongbualamphu', 'nong bua lam phu'],
  },
  {
    slug: 'khonkaen',
    patterns: [/ขอนแก่น/, /เขื่อนอุบลรัตน์/, /\bkhon\s*kaen\b/i],
    removeTerms: ['ขอนแก่น', 'khonkaen', 'khon kaen'],
  },
  {
    slug: 'udonthani',
    patterns: [/อุดรธานี/, /จ\.อุดร/, /จังหวัดอุดร/, /เมืองอุดร/, /เขื่อนห้วยหลวง/, /\budon/i],
    removeTerms: ['อุดรธานี', 'จังหวัดอุดร', 'จ.อุดร', 'เมืองอุดร', 'udonthani', 'udon thani', 'udon'],
  },
  {
    slug: 'loei',
    patterns: [/จังหวัดเลย/, /จ\.เลย/, /เมืองเลย/, /อบจ\.เลย/, /สตจ\.เลย/, /ป\.ป\.ช\.เลย/, /เชียงคาน/, /ภูกระดึง/, /ภูเรือ/, /ด่านซ้าย/, /วังสะพุง/, /\bloei\b/i],
    removeTerms: ['จังหวัดเลย', 'จ.เลย', 'เมืองเลย', 'loei'],
  },
  {
    slug: 'nongkhai',
    patterns: [/หนองคาย/, /\bnong\s*khai\b/i],
    removeTerms: ['หนองคาย', 'nongkhai', 'nong khai'],
  },
  {
    slug: 'mahasarakham',
    patterns: [/มหาสารคาม/, /จ\.สารคาม/, /จังหวัดสารคาม/, /\bmaha\s*sarakham\b/i],
    removeTerms: ['มหาสารคาม', 'จังหวัดสารคาม', 'จ.สารคาม', 'mahasarakham', 'maha sarakham'],
  },
  {
    slug: 'roiet',
    patterns: [/ร้อยเอ็ด/, /\broi\s*et\b/i],
    removeTerms: ['ร้อยเอ็ด', 'roiet', 'roi et'],
  },
  {
    slug: 'kalasin',
    patterns: [/กาฬสินธุ์/, /กาฬสินธ์ุ/, /เขื่อนลำปาว/, /\bkalasin\b/i],
    removeTerms: ['กาฬสินธุ์', 'กาฬสินธ์ุ', 'kalasin'],
  },
  {
    slug: 'sakonnakhon',
    patterns: [/สกลนคร/, /เขื่อนน้ำอูน/, /เขื่อนน้ำพุง/, /\bsakon\s*nakhon\b/i],
    removeTerms: ['สกลนคร', 'sakonnakhon', 'sakon nakhon'],
  },
  {
    slug: 'nakhonphanom',
    patterns: [/นครพนม/, /\bnakhon\s*phanom\b/i],
    removeTerms: ['นครพนม', 'nakhonphanom', 'nakhon phanom'],
  },
  {
    slug: 'mukdahan',
    patterns: [/มุกดาหาร/, /\bmukdahan\b/i],
    removeTerms: ['มุกดาหาร', 'mukdahan'],
  },
  // Eastern Thailand (7 provinces)
  {
    slug: 'chonburi',
    patterns: [/ชลบุรี/, /พัทยา/, /บางแสน/, /ศรีราชา/, /เขื่อนบางพระ/, /\bchon\s*buri\b/i, /\bpattaya\b/i],
    removeTerms: ['ชลบุรี', 'พัทยา', 'บางแสน', 'ศรีราชา', 'chonburi', 'chon buri', 'pattaya'],
  },
  {
    slug: 'rayong',
    patterns: [/ระยอง/, /มาบตาพุด/, /เขื่อนหนองปลาไหล/, /เขื่อนประแสร์/, /\brayong\b/i],
    removeTerms: ['ระยอง', 'มาบตาพุด', 'rayong'],
  },
  {
    slug: 'chanthaburi',
    patterns: [/จันทบุรี/, /\bchanthaburi\b/i],
    removeTerms: ['จันทบุรี', 'chanthaburi'],
  },
  {
    slug: 'trat',
    patterns: [/ตราด/, /เกาะช้าง/, /\btrat\b/i],
    removeTerms: ['ตราด', 'เกาะช้าง', 'trat'],
  },
  {
    slug: 'chachoengsao',
    patterns: [/ฉะเชิงเทรา/, /แปดริ้ว/, /เขื่อนคลองสียัด/, /\bchachoengsao\b/i],
    removeTerms: ['ฉะเชิงเทรา', 'แปดริ้ว', 'chachoengsao'],
  },
  {
    slug: 'prachinburi',
    patterns: [/ปราจีนบุรี/, /เขื่อนนฤบดินทรจินดา/, /นฤบดินทรจินดา/, /\bprachin\s*buri\b/i],
    removeTerms: ['ปราจีนบุรี', 'prachinburi', 'prachin buri'],
  },
  {
    slug: 'sakaeo',
    patterns: [/สระแก้ว/, /อรัญประเทศ/, /\bsa\s*kaeo\b/i],
    removeTerms: ['สระแก้ว', 'อรัญประเทศ', 'sakaeo', 'sa kaeo'],
  },
  // Southern Thailand (14 provinces)
  {
    slug: 'nakhonsithammarat',
    patterns: [/นครศรีธรรมราช/, /เมืองคอน/, /\bnakhon\s*si\s*thammarat\b/i],
    removeTerms: ['นครศรีธรรมราช', 'เมืองคอน', 'nakhonsithammarat', 'nakhon si thammarat'],
  },
  {
    slug: 'krabi',
    patterns: [/จังหวัดกระบี่/, /จ\.กระบี่/, /เมืองกระบี่/, /กระบี่(?!กระบอง)/, /\bkrabi\b/i],
    removeTerms: ['จังหวัดกระบี่', 'จ.กระบี่', 'เมืองกระบี่', 'กระบี่', 'krabi'],
  },
  {
    slug: 'phangnga',
    patterns: [/พังงา/, /\bphang\s*nga\b/i],
    removeTerms: ['พังงา', 'phangnga', 'phang nga'],
  },
  {
    slug: 'phuket',
    patterns: [/ภูเก็ต/, /\bphuket\b/i],
    removeTerms: ['ภูเก็ต', 'phuket'],
  },
  {
    slug: 'suratthani',
    patterns: [/สุราษฎร์ธานี/, /สุราษฎร์/, /เกาะสมุย/, /เขื่อนรัชชประภา/, /รัชชประภา/, /เชี่ยวหลาน/, /\bsurat\s*thani\b/i, /\bsamui\b/i],
    removeTerms: ['สุราษฎร์ธานี', 'สุราษฎร์', 'เกาะสมุย', 'suratthani', 'surat thani', 'samui'],
  },
  {
    slug: 'ranong',
    patterns: [/ระนอง/, /\branong\b/i],
    removeTerms: ['ระนอง', 'ranong'],
  },
  {
    slug: 'chumphon',
    patterns: [/ชุมพร/, /\bchumphon\b/i],
    removeTerms: ['ชุมพร', 'chumphon'],
  },
  {
    slug: 'songkhla',
    patterns: [/สงขลา/, /หาดใหญ่/, /\bsongkhla\b/i, /\bhat\s*yai\b/i],
    removeTerms: ['สงขลา', 'หาดใหญ่', 'songkhla', 'hat yai', 'hatyai'],
  },
  {
    slug: 'satun',
    patterns: [/สตูล/, /\bsatun\b/i],
    removeTerms: ['สตูล', 'satun'],
  },
  {
    slug: 'trang',
    patterns: [/จังหวัดตรัง/, /จ\.ตรัง/, /เมืองตรัง/, /(?<!ส|ก)ตรัง/, /\btrang\b/i],
    removeTerms: ['จังหวัดตรัง', 'จ.ตรัง', 'เมืองตรัง', 'ตรัง', 'trang'],
  },
  {
    slug: 'phatthalung',
    patterns: [/พัทลุง/, /\bphatthalung\b/i],
    removeTerms: ['พัทลุง', 'phatthalung'],
  },
  {
    slug: 'pattani',
    patterns: [/ปัตตานี/, /\bpattani\b/i],
    removeTerms: ['ปัตตานี', 'pattani'],
  },
  {
    slug: 'yala',
    patterns: [/ยะลา/, /เบตง/, /เขื่อนบางลาง/, /บางลาง/, /\byala\b/i],
    removeTerms: ['ยะลา', 'เบตง', 'yala'],
  },
  {
    slug: 'narathiwat',
    patterns: [/นราธิวาส/, /สุไหงโก-?ลก/, /\bnarathiwat\b/i],
    removeTerms: ['นราธิวาส', 'สุไหงโก-ลก', 'สุไหงโกลก', 'narathiwat'],
  },
];

const UNLAUNCHED_ALIASES = [];

const ACTIVE_SLUGS = new Set(getActiveProvinces().map((p) => p.slug));

const CROSS_PROVINCE_RE =
  /ภาคเหนือ|ภาคกลาง|ปริมณฑล|ภาคอีสาน|อีสาน|ภาคตะวันออกเฉียงเหนือ|ภาคตะวันออก|EEC|ภาคใต้|อันดามัน|อ่าวไทย|ทุกจังหวัด|ครบทุกจังหวัด|ทั้งประเทศ|77\s*จังหวัด|จังหวัดไหน|เขื่อนไหน|สถานีไหน|กระทรวงไหน|พรรคไหน|ที่ไหน.*(?:สูงสุด|มากสุด|เยอะสุด|น้อยสุด)|ไหน.*(?:สูงสุด|มากสุด|เยอะสุด|น้อยสุด|มากที่สุด|เยอะที่สุด|สูงที่สุด|น้อยที่สุด)|เปรียบเทียบ|งบประมาณแผ่นดิน|พ\.?ร\.?บ\.?\s*งบ|ราชกิจจานุเบกษา|ราชกิจจา|กฤษฎีกา|รัฐสภา|ผลโหวต|ลงมติ|ร่างกฎหมาย|จัดซื้อจัดจ้าง.*ทั้งประเทศ|จังหวัดไหน.*จัดซื้อ|จังหวัดไหน.*สัญญา|e-?gp.*ทั้งประเทศ|e-?bidding.*รายเดียว|คู่สัญญา.*สูงสุด|ผู้เสนอราคารายเดียว/;
const BANGKOK_TOPIC_RE = /50\s*เขต|ชัชชาติ|teamchadchart/i;

export function formatProvinceLabel(slug) {
  if (!slug || slug === 'all') return `ไทย (${ACTIVE_SLUGS.size} จังหวัด)`;
  const p = getProvince(slug);
  if (!p) return slug;
  return p.slug === 'bangkok' ? p.name_th : `จังหวัด${p.name_th}`;
}

export function formatProvinceShort(slug) {
  if (!slug || slug === 'all') return 'ทั้งประเทศ';
  if (slug === 'bangkok') return 'กทม.';
  const p = PROVINCES.find((x) => x.slug === slug);
  return p ? `จ.${p.name_th}` : slug;
}

export function resolveProvinceScope(message, requestedProvince = 'all') {
  const text = String(message || '').trim();
  const reqSlug = String(requestedProvince || 'all').trim().toLowerCase();
  const safeReq = reqSlug !== 'all' && ACTIVE_SLUGS.has(reqSlug) ? reqSlug : 'all';

  const matchedActive = [];
  for (const m of ACTIVE_PROVINCE_MATCHERS) {
    if (m.patterns.some((re) => re.test(text))) {
      matchedActive.push(m.slug);
    }
  }

  let unlaunchedProvince = null;
  if (matchedActive.length === 0) {
    for (const u of UNLAUNCHED_ALIASES) {
      if (u.patterns.some((re) => re.test(text))) {
        unlaunchedProvince = { slug: u.slug, name_th: u.label };
        break;
      }
    }
    if (!unlaunchedProvince) {
      for (const p of PROVINCES.filter((x) => !x.is_active)) {
        if (text.includes(p.name_th) || new RegExp(`\\b${p.name_en}\\b`, 'i').test(text)) {
          unlaunchedProvince = { slug: p.slug, name_th: p.name_th };
          break;
        }
      }
    }
  }

  let effectiveProvince = safeReq;
  let explicitProvince = null;

  if (matchedActive.length === 1) {
    explicitProvince = matchedActive[0];
    effectiveProvince = matchedActive[0];
  } else if (matchedActive.length > 1) {
    effectiveProvince = 'all';
  } else if (CROSS_PROVINCE_RE.test(text)) {
    effectiveProvince = 'all';
  } else if (BANGKOK_TOPIC_RE.test(text)) {
    explicitProvince = 'bangkok';
    effectiveProvince = 'bangkok';
  }

  // If the user explicitly asks to compare provinces while mentioning a single province ("เทียบกับจังหวัดอื่น")
  if (matchedActive.length === 1 && /เปรียบเทียบ|เทียบกับ|จังหวัดอื่น|ทุกจังหวัด|ทั้งประเทศ/.test(text)) {
    effectiveProvince = 'all';
  }

  return {
    effectiveProvince,
    explicitProvince,
    matchedActive,
    unlaunchedProvince,
    provinceLabel: formatProvinceLabel(effectiveProvince),
  };
}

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

// ============================================================
// Formatting Helpers
// ============================================================

function formatThaiTime(iso) {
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

function fmtNum(val, digits = 0) {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) return '—';
  const num = Number(val);
  return num.toLocaleString('th-TH', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function sortByPrimaryDesc(rows) {
  return [...rows].sort((a, b) => (Number(b.primary_value) || -Infinity) - (Number(a.primary_value) || -Infinity));
}

function topDistinctByProvince(rows, limit = 5) {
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

function latestObserved(rows) {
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

function pickTraffyFilter(message) {
  const topicWords = ['ทางเท้า', 'ถนน', 'เสาไฟฟ้า', 'ไฟเสีย', 'ป้ายโฆษณา', 'ป้าย', 'ขยะ', 'ท่อระบาย', 'น้ำท่วม', 'ต้นไม้', 'หลุมบ่อ', 'เสียงดัง', 'จราจร', 'แสงสว่าง', 'สะพาน', 'คลอง'];
  return topicWords.find((w) => message.includes(w)) || '';
}

function pickNewsFilter(message) {
  const cleaned = String(message || '')
    .replace(/ข่าวสาร|ข่าวประกาศ|ข่าว|ประกาศ|ประชาสัมพันธ์|ภารกิจ|ผู้ว่า|ล่าสุด|วันนี้|ของ|ใน|ที่|จังหวัด|จ\.|กทม\.?|กรุงเทพมหานคร|กรุงเทพฯ|กรุงเทพ|ครับ|ค่ะ|หน่อย|มีอะไรบ้าง/g, ' ')
    .replace(/[?？!]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 2 && cleaned.length <= 40 ? cleaned : '';
}

function pickOversightEntityFilter(message) {
  const m = String(message || '').match(/(?:อบต\.|อบจ\.|เทศบาล(?:นคร|เมือง|ตำบล)?|อำเภอ|อ\.)\s*([ก-๙a-zA-Z0-9]+)/);
  if (m && m[1] && m[1].length >= 2) return m[1];
  return '';
}

function summarizeRecord(recordData) {
  if (!recordData || typeof recordData !== 'object') return '';
  const entries = Object.entries(recordData)
    .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
    .slice(0, 6)
    .map(([k, v]) => `${k}: ${String(v).slice(0, 60)}`);
  return entries.join(' · ');
}

// ============================================================
// Grounded Context Retrieval
// ============================================================

async function retrieveContext(message, scope, intents) {
  const { effectiveProvince, matchedActive } = scope;
  const needEarthquake = intents.includes('earthquake');
  const needEnv = intents.some((i) =>
    ['air_quality', 'hotspot', 'dam_storage', 'water_level', 'rainfall', 'weather', 'earthquake', 'stats_overview'].includes(i)
  );
  const needTraffy = intents.includes('traffy');
  const needDistricts = intents.includes('districts');
  const needNews = intents.includes('news') || intents.includes('stats_overview');
  const needFinance = intents.includes('finance');
  const needNationalBudget =
    intents.includes('national_budget') || (needFinance && (effectiveProvince === 'all' || /2570|2569|2568|กระทรวง|แผ่นดิน/.test(message)));
  const needBmaProcurement =
    intents.includes('bma_procurement') || (needFinance && effectiveProvince === 'bangkok');
  const needEgpProcurement =
    intents.includes('egp_procurement') ||
    needFinance ||
    (intents.includes('oversight') && /จัดซื้อ|จัดจ้าง|สัญญา|e-?gp|ประมูล|e-?bidding|คู่สัญญา/.test(message));
  const needLaw = intents.includes('law');
  const needCourt = intents.includes('court');
  const needParliament = intents.includes('parliament');
  const needTourism = intents.includes('tourism');
  const needOversight = intents.includes('oversight') || (needFinance && isFinanceAuditQuery(message));
  const needDatasets =
    intents.includes('datasets') ||
    (!needEnv && !needTraffy && !needDistricts && !needNews && !needOversight && !needNationalBudget && !needBmaProcurement && !needEgpProcurement && !needLaw && !needCourt && !needParliament && !needTourism);

  const { query: searchQuery, fallbackKeyword } = extractSearchQuery(message, matchedActive);
  const traffyFilter = needTraffy ? pickTraffyFilter(message) : '';
  const newsFilter = needNews && !intents.includes('stats_overview') ? pickNewsFilter(message) : '';

  const ctx = {
    stats: null,
    provinces: [],
    env: {
      air: [],
      airTopDistinct: [],
      hotspots: [],
      totalHotspots: 0,
      dams: [],
      water: [],
      rain: [],
      weather: [],
      earthquakes: [],
      rawCount: 0,
    },
    earthquakes: {
      datasetId: '',
      rows: [],
      provinceRows: [],
      total: 0,
    },
    traffy: {
      liveDatasetId: '',
      liveLabel: '',
      liveUrl: '',
      rows: [],
      total: 0,
      filteredBy: '',
      byCategory: {},
      byStatus: {},
      nationalStatsDatasetId: '',
      provinceStat: null,
      topProvinces: [],
      nationalStatsTotal: 0,
    },
    districts: {
      datasetId: '',
      rows: [],
      total: 0,
    },
    nationalBudget: {
      ministries: [],
      agencies: [],
      topItems: [],
      provinces: [],
      selectedProvinceRow: null,
    },
    bmaProcurement: {
      agencies: [],
      suppliers: [],
      contracts: [],
    },
    egpProcurement: {
      provinces77: [],
      provinceSummary: null,
      topAgencies: [],
      topContractors: [],
      topContracts: [],
      singleBidder: [],
      provinceContracts: [],
      provinceAgenciesAndContractors: [],
    },
    law: {
      catA2026: [],
      latestNotices: [],
      krisdika2025: [],
    },
    court: {
      yearlyStats: [],
      topSections: [],
      justices: [],
      durations: [],
      catalog: [],
      cojCorruption: [],
      cojMoneyLaundering: [],
      cojSecurity: [],
      supremeLandmark: [],
      supremeCriminal: [],
      adminLessons: [],
      adminPublications: [],
    },
    parliament: {
      bills: [],
      voteEvents: [],
      organizations: [],
    },
    tourism: {
      summary77: [],
      provinceSummary: null,
      provinceMonthly: [],
    },
    news: [],
    oversight: {
      saoReports: [],
      saoReportsTotal: 0,
      saoReportsDatasetId: '',
      saoEntities: [],
      saoEntitiesTotal: 0,
      saoEntitiesDatasetId: '',
      naccItems: [],
      naccTotal: 0,
      naccDatasetId: '',
      crossDatasets: [],
      crossNews: [],
    },
    search: {
      query: searchQuery,
      finance: needFinance,
      isAudit: needFinance && isFinanceAuditQuery(message),
      isCategoryFallback: false,
      fallbackKeyword,
      datasets: [],
      tabular_records: [],
      news: [],
    },
  };

  const tasks = [
    getCachedStats(effectiveProvince)
      .then((s) => {
        ctx.stats = s;
      })
      .catch(() => {}),
    getCachedProvinces()
      .then((p) => {
        ctx.provinces = p;
      })
      .catch(() => {}),
  ];

  if (needEnv) {
    tasks.push(
      getCachedEnv(effectiveProvince)
        .then((rows) => {
          ctx.env.rawCount = rows.length;
          const airRows = sortByPrimaryDesc(
            rows.filter((r) => r.metric_type === 'air_quality' || r.metric_type === 'air_quality_model')
          );
          ctx.env.air = airRows;
          ctx.env.airTopDistinct =
            effectiveProvince === 'all' ? topDistinctByProvince(airRows, 30) : airRows.slice(0, 6);

          const hsRows = sortByPrimaryDesc(rows.filter((r) => r.metric_type === 'hotspot'));
          ctx.env.hotspots = hsRows;
          ctx.env.totalHotspots = hsRows.reduce((sum, r) => sum + (Number(r.primary_value) || 0), 0);

          ctx.env.dams = sortByPrimaryDesc(rows.filter((r) => r.metric_type === 'dam_storage'));
          ctx.env.water = sortByPrimaryDesc(rows.filter((r) => r.metric_type === 'water_level'));
          ctx.env.rain = sortByPrimaryDesc(rows.filter((r) => r.metric_type === 'rainfall'));
          ctx.env.weather = [...rows.filter((r) => r.metric_type === 'weather')].sort(
            (a, b) => (Number(a.primary_value) || 999) - (Number(b.primary_value) || 999)
          );
          ctx.env.earthquakes = [...rows.filter((r) => r.metric_type === 'earthquake')]
            .filter((r) => (effectiveProvince === 'all' ? true : r.metrics?.in_thailand === true))
            .sort((a, b) => (new Date(b.observed_at || 0).getTime() || 0) - (new Date(a.observed_at || 0).getTime() || 0));
        })
        .catch(() => {})
    );
  }

  if (needEarthquake) {
    tasks.push(
      queryTabularRecords({ datasetId: 'bangkok:tmd:earthquakes_latest', q: '', limit: 30 })
        .then((res) => {
          const items = res.items || [];
          const provName = effectiveProvince !== 'all' ? getProvince(effectiveProvince)?.name_th || '' : '';
          const provinceRows = provName
            ? items.filter((r) => String(r.row_text || '').includes(provName))
            : [];
          ctx.earthquakes = {
            datasetId: items.length > 0 ? 'bangkok:tmd:earthquakes_latest' : '',
            rows: items,
            provinceRows,
            total: res.total || items.length,
          };
        })
        .catch(() => {})
    );
  }

  if (needTraffy) {
    tasks.push(
      (async () => {
        const isRankingOnly =
          effectiveProvince === 'all' &&
          /อันดับ|เยอะสุด|มากสุด|น้อยสุด|สูงสุด|เปรียบเทียบ|สถิติ|77\s*จังหวัด|จังหวัดไหน/.test(message);

        const liveFeedMap = {
          bangkok: {
            datasetId: 'bangkok:traffy:live_reports',
            label: 'รายงานแจ้งปัญหาเมือง กทม. (Traffy Fondue ล่าสุด)',
            url: 'https://fondue.traffy.in.th/bangkok',
          },
          phuket: {
            datasetId: 'phuket:traffy:live_reports',
            label: 'รายงานแจ้งปัญหาเมืองจังหวัดภูเก็ต (Traffy Fondue ล่าสุด)',
            url: 'https://fondue.traffy.in.th/phuket',
          },
          songkhla: {
            datasetId: 'songkhla:traffy:live_reports',
            label: 'ศูนย์รับแจ้งปัญหาและน้ำท่วมหาดใหญ่–สงขลา (Traffy Fondue ล่าสุด)',
            url: 'https://fondue.traffy.in.th/hatyaiflood',
          },
        };

        const targetFeed =
          liveFeedMap[effectiveProvince] || (effectiveProvince === 'all' && !isRankingOnly ? liveFeedMap.bangkok : null);

        const statsPromise =
          effectiveProvince !== 'all'
            ? queryTabularRecords({
                datasetId: 'bangkok:traffy:national_province_stats',
                q: getProvince(effectiveProvince)?.name_th || '',
                limit: 5,
              }).catch(() => ({ items: [], total: 0 }))
            : queryTabularRecords({
                datasetId: 'bangkok:traffy:national_province_stats',
                q: '',
                limit: 20,
              }).catch(() => ({ items: [], total: 0 }));

        const livePromise = targetFeed
          ? (async () => {
              let res = await queryTabularRecords({
                datasetId: targetFeed.datasetId,
                q: traffyFilter,
                limit: 20,
              });
              let usedFilter = traffyFilter;
              if (res.items.length === 0 && traffyFilter) {
                res = await queryTabularRecords({
                  datasetId: targetFeed.datasetId,
                  q: '',
                  limit: 20,
                });
                usedFilter = '';
              }
              return { res, usedFilter };
            })().catch(() => ({ res: { items: [], total: 0 }, usedFilter: '' }))
          : Promise.resolve({ res: { items: [], total: 0 }, usedFilter: '' });

        const [statsRes, liveOut] = await Promise.all([statsPromise, livePromise]);
        const liveRows = liveOut.res.items || [];
        const byCategory = {};
        const byStatus = {};
        for (const row of liveRows) {
          const cat = String(row.record_data?.['ประเภท'] || 'ไม่ระบุ');
          const st = String(row.record_data?.['สถานะ'] || 'ไม่ระบุ');
          byCategory[cat] = (byCategory[cat] || 0) + 1;
          byStatus[st] = (byStatus[st] || 0) + 1;
        }

        const statsItems = statsRes.items || [];
        const provinceStat =
          effectiveProvince !== 'all'
            ? statsItems.find((r) => r.record_data?.province_slug === effectiveProvince)?.record_data ||
              statsItems[0]?.record_data ||
              null
            : null;

        ctx.traffy = {
          liveDatasetId: targetFeed && liveRows.length > 0 ? targetFeed.datasetId : '',
          liveLabel: targetFeed ? targetFeed.label : '',
          liveUrl: targetFeed ? targetFeed.url : '',
          rows: liveRows,
          total: liveOut.res.total || 0,
          filteredBy: liveOut.usedFilter,
          byCategory,
          byStatus,
          nationalStatsDatasetId: statsItems.length > 0 ? 'bangkok:traffy:national_province_stats' : '',
          provinceStat,
          topProvinces: effectiveProvince === 'all' ? statsItems.map((r) => r.record_data) : [],
          nationalStatsTotal: statsRes.total || statsItems.length,
        };
      })().catch(() => {})
    );
  }

  if (needDistricts) {
    const targetProv = effectiveProvince !== 'all' ? getProvince(effectiveProvince) : null;
    const dsId =
      effectiveProvince === 'bangkok'
        ? 'bangkok:ref:dopa_districts_50'
        : targetProv
          ? `${targetProv.slug}:ref:dopa_districts_${targetProv.code}`
          : '';
    if (dsId) {
      tasks.push(
        queryTabularRecords({ datasetId: dsId, q: '', limit: 60 })
          .then((res) => {
            ctx.districts = { datasetId: dsId, rows: res.items, total: res.total };
          })
          .catch(() => {})
      );
    }
  }

  if (needNews) {
    tasks.push(
      (async () => {
        let items = await listNews({ province: effectiveProvince, q: newsFilter, limit: 8 });
        if (items.length === 0 && newsFilter) {
          items = await listNews({ province: effectiveProvince, q: '', limit: 8 });
        }
        ctx.news = items;
      })().catch(() => {})
    );
  }

  if (needOversight) {
    tasks.push(
      (async () => {
        if (effectiveProvince !== 'all') {
          const saoRepId = `${effectiveProvince}:sao:audit_reports`;
          const saoEntId = `${effectiveProvince}:sao:audited_entities`;
          const naccId = `${effectiveProvince}:nacc:cases_and_ita`;
          const entFilter = pickOversightEntityFilter(message);

          const [saoRep, naccRes, saoEnt] = await Promise.all([
            queryTabularRecords({ datasetId: saoRepId, q: '', limit: 10 }).catch(() => ({ items: [], total: 0 })),
            queryTabularRecords({ datasetId: naccId, q: '', limit: 10 }).catch(() => ({ items: [], total: 0 })),
            queryTabularRecords({ datasetId: saoEntId, q: entFilter, limit: 12 }).catch(() => ({ items: [], total: 0 })),
          ]);

          let entRows = saoEnt.items || [];
          let entTotal = saoEnt.total || 0;
          if (entRows.length === 0 && entFilter) {
            const fallbackEnt = await queryTabularRecords({ datasetId: saoEntId, q: '', limit: 12 }).catch(() => ({
              items: [],
              total: 0,
            }));
            entRows = fallbackEnt.items || [];
            entTotal = fallbackEnt.total || 0;
          }

          ctx.oversight = {
            saoReports: saoRep.items || [],
            saoReportsTotal: saoRep.total || 0,
            saoReportsDatasetId: (saoRep.items || []).length > 0 ? saoRepId : '',
            saoEntities: entRows,
            saoEntitiesTotal: entTotal,
            saoEntitiesDatasetId: entTotal > 0 ? saoEntId : '',
            naccItems: naccRes.items || [],
            naccTotal: naccRes.total || 0,
            naccDatasetId: (naccRes.items || []).length > 0 ? naccId : '',
            crossDatasets: [],
            crossNews: [],
          };
        } else {
          const [saoDs, naccDs, naccNews, saoNews] = await Promise.all([
            listDatasets({ province: 'all', q: 'สตง.', limit: 8 }).catch(() => ({ items: [] })),
            listDatasets({ province: 'all', q: 'ป.ป.ช.', limit: 8 }).catch(() => ({ items: [] })),
            listNews({ province: 'all', q: 'ป.ป.ช.', limit: 8 }).catch(() => []),
            listNews({ province: 'all', q: 'สตง.', limit: 8 }).catch(() => []),
          ]);
          const seenDs = new Set();
          const crossDatasets = [];
          for (const d of [...(naccDs.items || []), ...(saoDs.items || [])]) {
            if (!d?.id || seenDs.has(d.id)) continue;
            seenDs.add(d.id);
            crossDatasets.push(d);
          }
          const seenN = new Set();
          const crossNews = [];
          for (const n of [...(naccNews || []), ...(saoNews || [])]) {
            if (!n?.id || seenN.has(n.id)) continue;
            seenN.add(n.id);
            crossNews.push(n);
          }
          crossNews.sort((a, b) => (new Date(b.published_at || 0).getTime() || 0) - (new Date(a.published_at || 0).getTime() || 0));
          ctx.oversight = {
            saoReports: [],
            saoReportsTotal: 0,
            saoReportsDatasetId: '',
            saoEntities: [],
            saoEntitiesTotal: 0,
            saoEntitiesDatasetId: '',
            naccItems: [],
            naccTotal: 0,
            naccDatasetId: '',
            crossDatasets: crossDatasets.slice(0, 10),
            crossNews: crossNews.slice(0, 12),
          };
        }
      })().catch(() => {})
    );
  }

  const extractPhase1Query = (raw, extraStopRe) => {
    const cleaned = String(raw || '')
      .replace(extraStopRe, ' ')
      .replace(/และ|หรือ|กับ|ของ|ใน|ที่|จาก|ให้|ได้|มี|เป็น|เรื่อง|อะไรบ้าง|อะไร|ไหน|บ้าง|ทั้งหมด|รวม|อันดับ|แรก|สูงสุด|มากสุด|มากที่สุด|น้อยสุด|ล่าสุด|ปัจจุบัน|ตอนนี้|หน่อย|สรุป|ขอ|ดู|หา|ช่วย|แสดง|รายการ|รายละเอียด|ข้อมูล|ระหว่าง|เทียบ|เปรียบเทียบ/g, ' ')
      .replace(/[^\u0E00-\u0E7Fa-zA-Z0-9\s.-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const tokens = cleaned.split(' ').filter((t) => t.length >= 2 && !/^\d{1,4}$/.test(t));
    if (tokens.length === 0) return '';
    const joined = tokens.slice(0, 2).join(' ');
    return joined.length >= 2 && joined.length <= 30 ? joined : '';
  };

  const queryWithFallback = async (datasetId, qTerm, limit) => {
    if (qTerm) {
      const hit = await queryTabularRecords({ datasetId, q: qTerm, limit }).catch(() => ({ items: [] }));
      if ((hit.items || []).length > 0) return hit.items;
    }
    const all = await queryTabularRecords({ datasetId, q: '', limit }).catch(() => ({ items: [] }));
    return all.items || [];
  };

  if (needNationalBudget) {
    tasks.push(
      (async () => {
        const itemQ =
          effectiveProvince === 'all'
            ? extractPhase1Query(searchQuery, /งบประมาณแผ่นดิน|งบประมาณ|งบกระทรวง|งบแผ่นดิน|กระทรวง|หน่วยรับงบ|ปี|พ\.?ศ\.?|2570|2569|2568/g)
            : '';
        const provObj = effectiveProvince !== 'all' ? getProvince(effectiveProvince) : null;
        const [mins, provs, agItems, topItems] = await Promise.all([
          queryTabularRecords({ datasetId: 'bangkok:wevis:budget_2570_ministries', q: '', limit: 35 }).catch(() => ({ items: [] })),
          queryTabularRecords({
            datasetId: 'bangkok:wevis:budget_2570_provinces',
            q: provObj ? provObj.name_th : '',
            limit: provObj ? 5 : 15,
          }).catch(() => ({ items: [] })),
          queryWithFallback('bangkok:wevis:budget_2570_agencies', itemQ || (provObj ? provObj.name_th : ''), 12),
          queryWithFallback('bangkok:wevis:budget_2570_top_items', itemQ || (provObj ? provObj.name_th : ''), 12),
        ]);
        ctx.nationalBudget = {
          ministries: (mins.items || []).map((r) => r.record_data),
          agencies: agItems.map((r) => r.record_data),
          topItems: topItems.map((r) => r.record_data),
          provinces: (provs.items || []).map((r) => r.record_data),
          selectedProvinceRow:
            provObj
              ? (provs.items || []).find((r) => r.record_data?.province_slug === effectiveProvince)?.record_data ||
                (provs.items || [])[0]?.record_data ||
                null
              : null,
        };
      })().catch(() => {})
    );
  }

  if (needBmaProcurement) {
    tasks.push(
      (async () => {
        const qTerm = extractPhase1Query(
          searchQuery,
          /จัดซื้อจัดจ้าง|จัดซื้อ|จัดจ้าง|ผู้รับจ้าง|ผู้ขาย|คู่สัญญา|หน่วยงาน|สำนัก|โครงการ|สัญญา|มูลค่า|วงเงิน|งบประมาณ|ocds|e-?bidding|เฉพาะเจาะจง|รายใด|กทม\.?|กรุงเทพมหานคร|กรุงเทพ/gi
        );
        const [ags, sups, cts] = await Promise.all([
          queryWithFallback('bangkok:ocp:bma_procurement_agencies', qTerm, 15),
          queryWithFallback('bangkok:ocp:bma_procurement_top_suppliers', qTerm, 12),
          queryWithFallback('bangkok:ocp:bma_procurement_contracts', qTerm, 12),
        ]);
        ctx.bmaProcurement = {
          agencies: ags.map((r) => r.record_data),
          suppliers: sups.map((r) => r.record_data),
          contracts: cts.map((r) => r.record_data),
        };
      })().catch(() => {})
    );
  }

  if (needEgpProcurement) {
    tasks.push(
      (async () => {
        const provObj = effectiveProvince !== 'all' ? getProvince(effectiveProvince) : null;
        const qTerm = extractPhase1Query(
          searchQuery,
          /จัดซื้อจัดจ้าง|จัดซื้อ|จัดจ้าง|ผู้รับจ้าง|ผู้ขาย|คู่สัญญา|ผู้เสนอราคา|ผู้เสนอราคารายเดียว|รายเดียว|หน่วยงาน|โครงการ|สัญญา|มูลค่า|วงเงิน|งบประมาณ|ราคากลาง|กรมบัญชีกลาง|e-?gp|e-?bidding|ประกวดราคา|เฉพาะเจาะจง|ตุลาคม|เดือน|ปี|2569|77\s*จังหวัด|จังหวัด/gi
        );
        const askSingleBidder = /รายเดียว|ผู้เสนอราคารายเดียว|แข่งขัน|e-?bidding/i.test(message);

        const sumRes = queryTabularRecords({
          datasetId: 'bangkok:egp:provinces_summary',
          q: provObj ? provObj.name_th : '',
          limit: provObj ? 5 : 15,
        }).catch(() => ({ items: [] }));

        if (provObj) {
          const [sumData, pCts, pAc, pSb] = await Promise.all([
            sumRes,
            queryWithFallback(`${effectiveProvince}:egp:top_contracts`, qTerm, 15),
            queryWithFallback(`${effectiveProvince}:egp:agencies_and_contractors`, qTerm, 20),
            askSingleBidder
              ? queryTabularRecords({
                  datasetId: 'bangkok:egp:single_bidder_ebidding',
                  q: provObj.name_th,
                  limit: 10,
                }).catch(() => ({ items: [] }))
              : Promise.resolve({ items: [] }),
          ]);
          const sumItems = sumData.items || [];
          ctx.egpProcurement = {
            provinces77: sumItems.map((r) => r.record_data),
            provinceSummary:
              sumItems.find((r) => r.record_data?.province_slug === effectiveProvince)?.record_data ||
              sumItems[0]?.record_data ||
              null,
            topAgencies: [],
            topContractors: [],
            topContracts: [],
            singleBidder: (pSb.items || []).map((r) => r.record_data),
            provinceContracts: pCts.map((r) => r.record_data),
            provinceAgenciesAndContractors: pAc.map((r) => r.record_data),
          };
        } else {
          const [sumData, ags, cos, cts, sbs] = await Promise.all([
            sumRes,
            queryWithFallback('bangkok:egp:top_agencies', qTerm, 12),
            queryWithFallback('bangkok:egp:top_contractors', qTerm, 12),
            queryWithFallback('bangkok:egp:top_contracts', qTerm, 12),
            queryWithFallback('bangkok:egp:single_bidder_ebidding', qTerm, 12),
          ]);
          ctx.egpProcurement = {
            provinces77: (sumData.items || []).map((r) => r.record_data),
            provinceSummary: null,
            topAgencies: ags.map((r) => r.record_data),
            topContractors: cos.map((r) => r.record_data),
            topContracts: cts.map((r) => r.record_data),
            singleBidder: sbs.map((r) => r.record_data),
            provinceContracts: [],
            provinceAgenciesAndContractors: [],
          };
        }
      })().catch(() => {})
    );
  }

  if (needLaw) {
    tasks.push(
      (async () => {
        const qTerm = extractPhase1Query(
          searchQuery,
          /ราชกิจจานุเบกษา|ราชกิจจา|กฤษฎีกา|ประเภท\s*ก|ประเภท|กฎหมาย|ประกาศ|ฉบับ|ปี|พ\.?ศ\.?|2569|2568|2026|2025/g
        );
        const [catA, latest, kris] = await Promise.all([
          queryWithFallback('bangkok:openlaw:ratchakitcha_2026_laws', qTerm, 15),
          queryWithFallback('bangkok:openlaw:ratchakitcha_latest', qTerm, 15),
          queryWithFallback('bangkok:openlaw:krisdika_2025_laws', qTerm, 12),
        ]);
        ctx.law = {
          catA2026: catA.map((r) => r.record_data),
          latestNotices: latest.map((r) => r.record_data),
          krisdika2025: kris.map((r) => r.record_data),
        };
      })().catch(() => {})
    );
  }

  if (needCourt) {
    tasks.push(
      (async () => {
        const msg = String(message || '');
        const wantCcourt = /ศาลรัฐธรรมนูญ|ตุลาการ|รัฐธรรมนูญ.*มาตรา|มาตรา\s*\d+.*รัฐธรรมนูญ|ระยะเวลาพิจารณาคดี|ccourt|constitutional/i.test(msg);
        const wantCoj = /ศาลยุติธรรม|คดีทุจริต|คดีฟอกเงิน|ฟอกเงิน|ยึดทรัพย์|ปปง\.?|คดีความมั่นคง|ก่อการร้าย|\bcoj\b/i.test(msg);
        const wantSupreme = /ศาลฎีกา|คำพิพากษา.*ฎีกา|ฎีกา|คดีอาญา|บิตคอยน์|มรดก|พินัยกรรม|ละเมิด|หมิ่นประมาท|supreme\s*court|tscc/i.test(msg);
        const wantAdmin = /ศาลปกครอง|คดีปกครอง|อุทาหรณ์.*ปกครอง|อบจ\.|เทศบาล|สัญญาทางปกครอง|admincourt/i.test(msg);
        const wantAll = !wantCcourt && !wantCoj && !wantSupreme && !wantAdmin;

        const qTerm = extractPhase1Query(
          searchQuery,
          /ศาลรัฐธรรมนูญ|ศาลยุติธรรม|ศาลฎีกา|ศาลปกครอง|คำพิพากษา|คำวินิจฉัย|คำสั่งศาล|อุทาหรณ์|คดีปกครอง|คดีทุจริต|คดีฟอกเงิน|ตุลาการ|สถิติ|จำนวนคดี|ระยะเวลาพิจารณาคดี|ชุดปัจจุบัน|รายชื่อ|ล่าสุด|มากที่สุด|ถูกอ้างอิง|อ้างอิง|ตัวอย่าง|น่าสนใจ|เกี่ยวข้อง|เกี่ยวกับ|ศาล|ฎีกา|อะไรบ้าง|มีกี่|ข้อมูล|สรุป|ปี|พ\.?ศ\.?|ของ|หรือ/g
        );

        const [
          yearlyRes,
          sectionsRows,
          justicesRes,
          durationRes,
          catalogRes,
          cojCorruptRes,
          cojMlRes,
          cojSecRes,
          supremeLandRows,
          supremeCrimRows,
          adminLessonsRows,
          adminPubRows,
        ] = await Promise.all([
          wantCcourt || wantAll
            ? queryTabularRecords({ datasetId: 'bangkok:ccourt:yearly_case_stats', q: '', limit: 15 }).catch(() => ({ items: [] }))
            : Promise.resolve({ items: [] }),
          wantCcourt || wantAll
            ? queryWithFallback('bangkok:ccourt:constitution_sections', qTerm, 15)
            : Promise.resolve([]),
          wantCcourt || wantAll
            ? queryTabularRecords({ datasetId: 'bangkok:ccourt:justices', q: '', limit: 12 }).catch(() => ({ items: [] }))
            : Promise.resolve({ items: [] }),
          wantCcourt || wantAll
            ? queryTabularRecords({ datasetId: 'bangkok:ccourt:case_duration', q: '', limit: 12 }).catch(() => ({ items: [] }))
            : Promise.resolve({ items: [] }),
          wantCcourt || wantAll
            ? queryTabularRecords({ datasetId: 'bangkok:ccourt:catalog_links', q: '', limit: 12 }).catch(() => ({ items: [] }))
            : Promise.resolve({ items: [] }),
          wantCoj || wantAll
            ? queryTabularRecords({ datasetId: 'bangkok:coj:corruption_cases', q: '', limit: 15 }).catch(() => ({ items: [] }))
            : Promise.resolve({ items: [] }),
          wantCoj || wantAll
            ? queryTabularRecords({ datasetId: 'bangkok:coj:money_laundering_and_assets', q: '', limit: 40 }).catch(() => ({ items: [] }))
            : Promise.resolve({ items: [] }),
          wantCoj || wantAll
            ? queryTabularRecords({ datasetId: 'bangkok:coj:security_and_terrorism', q: '', limit: 15 }).catch(() => ({ items: [] }))
            : Promise.resolve({ items: [] }),
          wantSupreme || wantAll
            ? queryWithFallback('bangkok:supreme_court:landmark_decisions', qTerm || (/2569/.test(msg) ? '2569' : ''), 15)
            : Promise.resolve([]),
          wantSupreme || wantAll
            ? queryWithFallback('bangkok:supreme_court:criminal_corpus_tscc', qTerm, 12)
            : Promise.resolve([]),
          wantAdmin || wantAll
            ? queryWithFallback('bangkok:admincourt:case_lessons', qTerm, 15)
            : Promise.resolve([]),
          wantAdmin || wantAll
            ? queryWithFallback('bangkok:admincourt:publications', qTerm, 10)
            : Promise.resolve([]),
        ]);

        ctx.court = {
          yearlyStats: (yearlyRes.items || []).map((r) => r.record_data),
          topSections: sectionsRows.map((r) => r.record_data),
          justices: (justicesRes.items || []).map((r) => r.record_data),
          durations: (durationRes.items || []).map((r) => r.record_data),
          catalog: (catalogRes.items || []).map((r) => r.record_data),
          cojCorruption: (cojCorruptRes.items || []).map((r) => r.record_data),
          cojMoneyLaundering: (cojMlRes.items || []).map((r) => r.record_data),
          cojSecurity: (cojSecRes.items || []).map((r) => r.record_data),
          supremeLandmark: supremeLandRows.map((r) => r.record_data),
          supremeCriminal: supremeCrimRows.map((r) => r.record_data),
          adminLessons: adminLessonsRows.map((r) => r.record_data),
          adminPublications: adminPubRows.map((r) => r.record_data),
        };
      })().catch(() => {})
    );
  }

  if (needParliament) {
    tasks.push(
      (async () => {
        const qTerm = extractPhase1Query(
          searchQuery,
          /รัฐสภา|สภาผู้แทนราษฎร|สภาผู้แทน|วุฒิสภา|ผลการลงมติ|ลงมติ|ผลโหวต|โหวต|ร่างกฎหมาย|ร่างพ\.?ร\.?บ\.?|กฎหมาย|พรรคการเมือง|พรรค|องค์กร|ญัตติ|สภา|ส\.?ส\.?|ส\.?ว\.?/g
        );
        const [bills, votes, orgs] = await Promise.all([
          queryWithFallback('bangkok:politigraph:bills', qTerm, 15),
          queryWithFallback('bangkok:politigraph:vote_events', qTerm, 15),
          queryWithFallback('bangkok:politigraph:organizations', qTerm, 20),
        ]);
        ctx.parliament = {
          bills: bills.map((r) => r.record_data),
          voteEvents: votes.map((r) => r.record_data),
          organizations: orgs.map((r) => r.record_data),
        };
      })().catch(() => {})
    );
  }

  if (needTourism) {
    tasks.push(
      (async () => {
        const provObj = effectiveProvince !== 'all' ? getProvince(effectiveProvince) : null;
        const [sumRes, provRes] = await Promise.all([
          queryTabularRecords({
            datasetId: 'bangkok:mots:tourism_77_provinces_summary',
            q: provObj ? provObj.name_th : '',
            limit: provObj ? 5 : 15,
          }).catch(() => ({ items: [] })),
          effectiveProvince !== 'all'
            ? queryTabularRecords({ datasetId: `${effectiveProvince}:mots:tourism_monthly`, q: '', limit: 25 }).catch(() => ({ items: [] }))
            : Promise.resolve({ items: [] }),
        ]);
        ctx.tourism = {
          summary77: (sumRes.items || []).map((r) => r.record_data),
          provinceSummary:
            provObj
              ? (sumRes.items || []).find((r) => r.record_data?.province_slug === effectiveProvince)?.record_data || null
              : null,
          provinceMonthly: (provRes.items || []).map((r) => r.record_data),
        };
      })().catch(() => {})
    );
  }

  if (needDatasets) {
    tasks.push(
      (async () => {
        if (needFinance) {
          const financeTerms = pickFinanceTerms(message);
          const isAudit = isFinanceAuditQuery(message);
          const [lists, tabRes] = await Promise.all([
            Promise.all(
              financeTerms.map((term) =>
                listDatasets({ province: effectiveProvince, q: term, limit: 12 }).catch(() => ({ items: [] }))
              )
            ),
            hybridSearch({ q: financeTerms[0], province: effectiveProvince, type: 'tabular', limit: 5 }).catch(() => ({})),
          ]);
          const seenIds = new Set();
          const scored = [];
          for (const list of lists) {
            for (const d of list.items || []) {
              if (!d?.id || seenIds.has(d.id)) continue;
              seenIds.add(d.id);
              const score = scoreFinanceDataset(d, message);
              if (score > 0) {
                scored.push({ d, score });
              }
            }
          }
          scored.sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            const tA = new Date(a.d.source_modified_at || a.d.updated_at || 0).getTime() || 0;
            const tB = new Date(b.d.source_modified_at || b.d.updated_at || 0).getTime() || 0;
            return tB - tA;
          });
          let datasets = scored.slice(0, 6).map((x) => x.d);
          let isCategoryFallback = false;

          if (datasets.length === 0 && effectiveProvince !== 'all') {
            const econ = await listDatasets({ province: effectiveProvince, category: 'economy', limit: 6 }).catch(() => ({ items: [] }));
            if ((econ.items || []).length > 0) {
              datasets = econ.items.slice(0, 6);
              isCategoryFallback = true;
            }
          }

          const tabular = (tabRes.tabular_records || []).filter((r) =>
            FINANCE_CORE_RE.test(stripFiscalYear(`${r.row_text || ''} ${JSON.stringify(r.record_data || {})}`))
          );

          ctx.search = {
            query: financeTerms.join(' / '),
            finance: true,
            isAudit,
            isCategoryFallback,
            fallbackKeyword,
            datasets,
            tabular_records: tabular,
            news: [],
          };
          return;
        }

        const res = await hybridSearch({
          q: searchQuery,
          province: effectiveProvince,
          type: 'all',
          limit: 8,
        });
        let datasets = res.datasets || [];
        let tabular = res.tabular_records || [];
        if (datasets.length > 0 && (searchQuery || fallbackKeyword)) {
          const kw = (fallbackKeyword || searchQuery).toLowerCase();
          const matched = datasets.filter((d) => {
            const hay = `${d.title || ''} ${d.description || ''} ${(d.tags || []).join(' ')} ${d.organization || ''}`.toLowerCase();
            return hay.includes(kw);
          });
          if (matched.length > 0) datasets = matched;
        }
        if (datasets.length === 0 && fallbackKeyword && fallbackKeyword !== searchQuery) {
          const fallback = await listDatasets({
            province: effectiveProvince,
            q: fallbackKeyword,
            limit: 6,
          });
          datasets = fallback.items || [];
        }
        ctx.search = {
          query: searchQuery,
          finance: false,
          isAudit: false,
          isCategoryFallback: false,
          fallbackKeyword,
          datasets,
          tabular_records: tabular,
          news: res.news || [],
        };
      })().catch(() => {})
    );
  }

  await Promise.all(tasks);
  return ctx;
}

// ============================================================
// Citations Builder (up to 6 deduplicated citations)
// ============================================================

function buildCitations(scope, intents, ctx) {
  const out = [];
  const seen = new Set();
  const push = (item) => {
    if (!item || out.length >= 6) return;
    const key = item.dataset_id || item.url || item.id;
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(item);
  };

  if ((ctx.nationalBudget?.ministries?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:wevis:budget_2570_ministries',
      kind: 'dataset',
      title: 'งบประมาณแผ่นดินไทยรายกระทรวง พ.ศ. 2568–2570 (WeVis Open Budget)',
      source: 'WeVis Thailand Open Budget / สำนักงบประมาณ',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:wevis:budget_2570_ministries',
      url: 'https://openbudget.wevis.info/',
      observed_at: null,
    });
    if (scope.effectiveProvince !== 'all' && ctx.nationalBudget?.selectedProvinceRow) {
      push({
        id: 'ds:bangkok:wevis:budget_2570_provinces',
        kind: 'dataset',
        title: 'งบประมาณแผ่นดินที่ระบุชื่อจังหวัดครบ 77 จังหวัด พ.ศ. 2569–2570',
        source: 'WeVis Thailand Open Budget / สำนักงบประมาณ',
        province_slug: 'bangkok',
        dataset_id: 'bangkok:wevis:budget_2570_provinces',
        url: 'https://openbudget.wevis.info/',
        observed_at: null,
      });
    }
  }

  if ((ctx.bmaProcurement?.agencies?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:ocp:bma_procurement_agencies',
      kind: 'dataset',
      title: 'สรุปงบประมาณและการจัดซื้อจัดจ้าง กทม. (OCDS Publication 158)',
      source: 'กรุงเทพมหานคร / Open Contracting Partnership',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:ocp:bma_procurement_agencies',
      url: 'https://data.open-contracting.org/en/publication/158',
      observed_at: null,
    });
    if ((ctx.bmaProcurement?.suppliers?.length || 0) > 0) {
      push({
        id: 'ds:bangkok:ocp:bma_procurement_top_suppliers',
        kind: 'dataset',
        title: '150 ผู้รับจ้าง/ผู้ขายที่ได้รับงานจัดซื้อจัดจ้าง กทม. มูลค่าสูงสุด',
        source: 'กรุงเทพมหานคร / Open Contracting Partnership',
        province_slug: 'bangkok',
        dataset_id: 'bangkok:ocp:bma_procurement_top_suppliers',
        url: 'https://data.open-contracting.org/en/publication/158',
        observed_at: null,
      });
    }
  }

  const egp = ctx.egpProcurement || {};
  if ((egp.provinceContracts?.length || 0) > 0 && scope.effectiveProvince !== 'all') {
    push({
      id: `ds:${scope.effectiveProvince}:egp:top_contracts`,
      kind: 'dataset',
      title: `30 สัญญาจัดซื้อจัดจ้าง e-GP มูลค่าสูงสุด ${scope.provinceLabel}`,
      source: 'กรมบัญชีกลาง (e-GP Data Gateway)',
      province_slug: scope.effectiveProvince,
      dataset_id: `${scope.effectiveProvince}:egp:top_contracts`,
      url: 'https://process5.gprocurement.go.th/egp-ogpc01-web/service-catalog/batch-file-list',
      observed_at: null,
    });
  }
  if ((egp.provinceAgenciesAndContractors?.length || 0) > 0 && scope.effectiveProvince !== 'all') {
    push({
      id: `ds:${scope.effectiveProvince}:egp:agencies_and_contractors`,
      kind: 'dataset',
      title: `15 หน่วยงานรัฐและ 15 คู่สัญญา e-GP มูลค่าสูงสุด ${scope.provinceLabel}`,
      source: 'กรมบัญชีกลาง (e-GP Data Gateway)',
      province_slug: scope.effectiveProvince,
      dataset_id: `${scope.effectiveProvince}:egp:agencies_and_contractors`,
      url: 'https://process5.gprocurement.go.th/egp-ogpc01-web/service-catalog/batch-file-list',
      observed_at: null,
    });
  }
  if ((egp.provinces77?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:egp:provinces_summary',
      kind: 'dataset',
      title: 'สรุปจัดซื้อจัดจ้างภาครัฐ e-GP 77 จังหวัด (กรมบัญชีกลาง)',
      source: 'กรมบัญชีกลาง (e-GP Data Gateway)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:egp:provinces_summary',
      url: 'https://process5.gprocurement.go.th/egp-ogpc01-web/service-catalog/batch-file-list',
      observed_at: null,
    });
  }
  if ((egp.topContracts?.length || 0) > 0 && scope.effectiveProvince === 'all') {
    push({
      id: 'ds:bangkok:egp:top_contracts',
      kind: 'dataset',
      title: '200 สัญญาจัดซื้อจัดจ้างภาครัฐ e-GP มูลค่าสูงสุดทั่วประเทศ',
      source: 'กรมบัญชีกลาง (e-GP Data Gateway)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:egp:top_contracts',
      url: 'https://process5.gprocurement.go.th/egp-ogpc01-web/service-catalog/batch-file-list',
      observed_at: null,
    });
  }
  if ((egp.singleBidder?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:egp:single_bidder_ebidding',
      kind: 'dataset',
      title: '150 โครงการ e-bidding ที่มีผู้เสนอราคารายเดียว มูลค่าสูงสุด (เชิงสถิติ)',
      source: 'กรมบัญชีกลาง (e-GP Data Gateway)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:egp:single_bidder_ebidding',
      url: 'https://process5.gprocurement.go.th/egp-ogpc01-web/service-catalog/batch-file-list',
      observed_at: null,
    });
  }

  if ((ctx.law?.catA2026?.length || 0) > 0 || (ctx.law?.latestNotices?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:openlaw:ratchakitcha_2026_laws',
      kind: 'dataset',
      title: 'ราชกิจจานุเบกษา ประเภท ก ปี 2569 (Open Law Data Thailand)',
      source: 'สลค. / Open Law Data Thailand (CC BY 4.0)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:openlaw:ratchakitcha_2026_laws',
      url: 'https://huggingface.co/datasets/open-law-data-thailand/soc-ratchakitcha',
      observed_at: null,
    });
  }
  if ((ctx.law?.krisdika2025?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:openlaw:krisdika_2025_laws',
      kind: 'dataset',
      title: 'คลังกฎหมายสำนักงานคณะกรรมการกฤษฎีกา ปี 2568',
      source: 'สำนักงานคณะกรรมการกฤษฎีกา / Open Law Data Thailand',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:openlaw:krisdika_2025_laws',
      url: 'https://huggingface.co/datasets/open-law-data-thailand/ocs-krisdika',
      observed_at: null,
    });
  }

  if ((ctx.court?.yearlyStats?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:ccourt:yearly_case_stats',
      kind: 'dataset',
      title: 'สถิติคดี คำวินิจฉัย และคำสั่งศาลรัฐธรรมนูญรายปี (พ.ศ. 2541–2569)',
      source: 'สำนักงานศาลรัฐธรรมนูญ (Open Data)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:ccourt:yearly_case_stats',
      url: 'https://opendata.constitutionalcourt.or.th/dataset/rulings_orders_stat',
      observed_at: null,
    });
  }
  if ((ctx.court?.topSections?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:ccourt:constitution_sections',
      kind: 'dataset',
      title: 'รัฐธรรมนูญและมาตราที่ถูกอ้างอิงในคำวินิจฉัยและคำสั่งศาลรัฐธรรมนูญ',
      source: 'สำนักงานศาลรัฐธรรมนูญ (Open Data)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:ccourt:constitution_sections',
      url: 'https://opendata.constitutionalcourt.or.th/dataset/constitution_relate',
      observed_at: null,
    });
  }
  if ((ctx.court?.justices?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:ccourt:justices',
      kind: 'dataset',
      title: 'รายชื่อตุลาการศาลรัฐธรรมนูญชุดปัจจุบัน',
      source: 'สำนักงานศาลรัฐธรรมนูญ (Open Data)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:ccourt:justices',
      url: 'https://opendata.constitutionalcourt.or.th/dataset/judge_all',
      observed_at: null,
    });
  }
  if ((ctx.court?.durations?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:ccourt:case_duration',
      kind: 'dataset',
      title: 'สรุประยะเวลาการพิจารณาคดีศาลรัฐธรรมนูญ (พ.ศ. 2566–2568)',
      source: 'สำนักงานศาลรัฐธรรมนูญ (Open Data)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:ccourt:case_duration',
      url: 'https://opendata.constitutionalcourt.or.th/dataset/time_used',
      observed_at: null,
    });
  }
  if ((ctx.court?.cojCorruption?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:coj:corruption_cases',
      kind: 'dataset',
      title: 'สถิติการดำเนินคดีทุจริตตามประมวลกฎหมายอาญา (ศาลยุติธรรม)',
      source: 'สำนักงานศาลยุติธรรม (COJ Open Data)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:coj:corruption_cases',
      url: 'https://opendata.coj.go.th/dataset/corruption-2026',
      observed_at: null,
    });
  }
  if ((ctx.court?.cojMoneyLaundering?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:coj:money_laundering_and_assets',
      kind: 'dataset',
      title: 'สถิติคดีฟอกเงิน การลงโทษ และการยึดทรัพย์สิน ปปง. (ศาลยุติธรรม)',
      source: 'สำนักงานศาลยุติธรรม (COJ Open Data)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:coj:money_laundering_and_assets',
      url: 'https://opendata.coj.go.th/dataset/civil-asset-2026',
      observed_at: null,
    });
  }
  if ((ctx.court?.cojSecurity?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:coj:security_and_terrorism',
      kind: 'dataset',
      title: 'สถิติคดีความมั่นคงและคดีก่อการร้าย (ศาลยุติธรรม)',
      source: 'สำนักงานศาลยุติธรรม (COJ Open Data)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:coj:security_and_terrorism',
      url: 'https://opendata.coj.go.th/dataset/security-cases-2026',
      observed_at: null,
    });
  }
  if ((ctx.court?.supremeLandmark?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:supreme_court:landmark_decisions',
      kind: 'dataset',
      title: 'คลังคำพิพากษาศาลฎีกาสำคัญของไทย พ.ศ. 2489–2569 (502 ฎีกา)',
      source: 'ศาลฎีกา / ThaiLawOnline (CC BY 4.0)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:supreme_court:landmark_decisions',
      url: 'https://www.thailawonline.com/th/datasets/thai-supreme-court-decisions/',
      observed_at: null,
    });
  }
  if ((ctx.court?.supremeCriminal?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:supreme_court:criminal_corpus_tscc',
      kind: 'dataset',
      title: 'คลังคำพิพากษาศาลฎีกาคดีอาญา (TSCC)',
      source: 'ศาลฎีกา / TSCC Academic Corpus (GitHub)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:supreme_court:criminal_corpus_tscc',
      url: 'https://github.com/KevinMercury/tscc-dataset',
      observed_at: null,
    });
  }
  if ((ctx.court?.adminLessons?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:admincourt:case_lessons',
      kind: 'dataset',
      title: 'อุทาหรณ์และแนวคำพิพากษาคดีปกครอง (ศาลปกครอง)',
      source: 'สำนักงานศาลปกครอง (ACL Library)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:admincourt:case_lessons',
      url: 'https://aclib.admincourt.go.th/article/all',
      observed_at: null,
    });
  }
  if ((ctx.court?.adminPublications?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:admincourt:publications',
      kind: 'dataset',
      title: 'คลังสิ่งพิมพ์และแนวคำวินิจฉัยศาลปกครอง',
      source: 'สำนักงานศาลปกครอง (ACL Library)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:admincourt:publications',
      url: 'https://aclib.admincourt.go.th/home/elibrary',
      observed_at: null,
    });
  }

  if ((ctx.parliament?.voteEvents?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:politigraph:vote_events',
      kind: 'dataset',
      title: 'บันทึกผลการลงมติในรัฐสภาไทย (Politigraph)',
      source: 'WeVis Politigraph Open API',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:politigraph:vote_events',
      url: 'https://politigraph.wevis.info/',
      observed_at: null,
    });
  }
  if ((ctx.parliament?.bills?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:politigraph:bills',
      kind: 'dataset',
      title: 'ร่างกฎหมายที่เสนอเข้าสู่รัฐสภาไทย (Politigraph)',
      source: 'WeVis Politigraph Open API',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:politigraph:bills',
      url: 'https://politigraph.wevis.info/',
      observed_at: null,
    });
  }

  if ((ctx.tourism?.provinceMonthly?.length || 0) > 0 && scope.effectiveProvince !== 'all') {
    push({
      id: `ds:${scope.effectiveProvince}:mots:tourism_monthly`,
      kind: 'dataset',
      title: `สถิตินักท่องเที่ยวและรายได้ท่องเที่ยว${scope.provinceLabel} พ.ศ. 2562–2569 (MOTS)`,
      source: 'กระทรวงการท่องเที่ยวและกีฬา (MOTS)',
      province_slug: scope.effectiveProvince,
      dataset_id: `${scope.effectiveProvince}:mots:tourism_monthly`,
      url: 'https://www.mots.go.th/news/category/820',
      observed_at: null,
    });
  }
  if ((ctx.tourism?.summary77?.length || 0) > 0) {
    push({
      id: 'ds:bangkok:mots:tourism_77_provinces_summary',
      kind: 'dataset',
      title: 'สถิตินักท่องเที่ยวและรายได้ท่องเที่ยวครบ 77 จังหวัดทั่วไทย ปี 2568–2569 (MOTS)',
      source: 'กระทรวงการท่องเที่ยวและกีฬา (MOTS)',
      province_slug: 'bangkok',
      dataset_id: 'bangkok:mots:tourism_77_provinces_summary',
      url: 'https://www.mots.go.th/news/category/820',
      observed_at: null,
    });
  }

  if (intents.includes('earthquake')) {
    if (ctx.earthquakes?.datasetId) {
      push({
        id: `ds:${ctx.earthquakes.datasetId}`,
        kind: 'dataset',
        title: 'รายงานแผ่นดินไหวประเทศไทยและภูมิภาคใกล้เคียงล่าสุด (TMD)',
        source: 'กองเฝ้าระวังแผ่นดินไหว กรมอุตุนิยมวิทยา',
        province_slug: 'bangkok',
        dataset_id: ctx.earthquakes.datasetId,
        url: 'https://earthquake.tmd.go.th/',
        observed_at: ctx.env.earthquakes?.[0]?.observed_at || null,
      });
    } else if (ctx.env.earthquakes?.length > 0) {
      push({
        id: 'env:tmd_earthquake',
        kind: 'telemetry',
        title: 'รายงานแผ่นดินไหวล่าสุด (TMD)',
        source: 'กองเฝ้าระวังแผ่นดินไหว กรมอุตุนิยมวิทยา',
        province_slug: scope.effectiveProvince,
        dataset_id: null,
        url: 'https://earthquake.tmd.go.th/',
        observed_at: latestObserved(ctx.env.earthquakes),
      });
    }
  }

  if (intents.includes('traffy')) {
    if (ctx.traffy.liveDatasetId && ctx.traffy.rows.length > 0) {
      const liveProv = ctx.traffy.liveDatasetId.split(':')[0] || 'bangkok';
      push({
        id: `ds:${ctx.traffy.liveDatasetId}`,
        kind: 'dataset',
        title: ctx.traffy.liveLabel || 'รายงานแจ้งปัญหาเมือง (Traffy Fondue ล่าสุด)',
        source: 'Traffy Fondue / สวทช. (NECTEC)',
        province_slug: liveProv,
        dataset_id: ctx.traffy.liveDatasetId,
        url: ctx.traffy.liveUrl || 'https://fondue.traffy.in.th/',
        observed_at: ctx.traffy.rows[0]?.created_at || null,
      });
    }
    if (ctx.traffy.nationalStatsDatasetId && (ctx.traffy.provinceStat || ctx.traffy.topProvinces?.length > 0)) {
      push({
        id: `ds:${ctx.traffy.nationalStatsDatasetId}`,
        kind: 'dataset',
        title: 'สถิติ Traffy Fondue ครบ 77 จังหวัดทั่วไทย',
        source: 'สวทช. (NECTEC) / Traffy Fondue Stat Snapshots',
        province_slug: 'bangkok',
        dataset_id: ctx.traffy.nationalStatsDatasetId,
        url: 'https://fondue.traffy.in.th/',
        observed_at: null,
      });
    }
  }

  if (intents.includes('districts') && ctx.districts.datasetId) {
    const pSlug = ctx.districts.datasetId.split(':')[0];
    const pObj = getProvince(pSlug);
    const unit = pSlug === 'bangkok' ? 'เขต' : 'อำเภอ';
    const provText = pSlug === 'bangkok' ? 'กรุงเทพมหานคร' : pObj ? `จังหวัด${pObj.name_th}` : scope.provinceLabel;
    push({
      id: `ds:${ctx.districts.datasetId}`,
      kind: 'dataset',
      title: `รายชื่อ ${ctx.districts.total || pObj?.district_count || ''} ${unit} ${provText} (DOPA)`.replace(/\s+/g, ' '),
      source: 'กรมการปกครอง (DOPA)',
      province_slug: pSlug || scope.effectiveProvince,
      dataset_id: ctx.districts.datasetId,
      url: 'https://stat.bora.dopa.go.th/',
      observed_at: null,
    });
  }

  if (ctx.oversight?.naccDatasetId) {
    push({
      id: `ds:${ctx.oversight.naccDatasetId}`,
      kind: 'dataset',
      title: `ติดตามมติชี้มูล คดีทุจริต และความโปร่งใส ป.ป.ช. · ${scope.provinceLabel}`,
      source: `สำนักงาน ป.ป.ช. (${ctx.oversight.naccTotal} รายการ)`,
      province_slug: scope.effectiveProvince,
      dataset_id: ctx.oversight.naccDatasetId,
      url: 'https://www.nacc.go.th',
      observed_at: null,
    });
  }

  if (ctx.oversight?.saoReportsDatasetId) {
    push({
      id: `ds:${ctx.oversight.saoReportsDatasetId}`,
      kind: 'dataset',
      title: `รายงานและผลการตรวจสอบของ สตง. · ${scope.provinceLabel}`,
      source: `สำนักงานการตรวจเงินแผ่นดิน (${ctx.oversight.saoReportsTotal} รายการ)`,
      province_slug: scope.effectiveProvince,
      dataset_id: ctx.oversight.saoReportsDatasetId,
      url: 'https://www.audit.go.th/th/inspection-results',
      observed_at: null,
    });
  }

  if (ctx.oversight?.saoEntitiesDatasetId) {
    push({
      id: `ds:${ctx.oversight.saoEntitiesDatasetId}`,
      kind: 'dataset',
      title: `บัญชีรายชื่อหน่วยรับตรวจของ สตง. ${scope.provinceLabel} (${ctx.oversight.saoEntitiesTotal} หน่วยงาน)`,
      source: 'สำนักตรวจเงินแผ่นดินจังหวัด (สตง.)',
      province_slug: scope.effectiveProvince,
      dataset_id: ctx.oversight.saoEntitiesDatasetId,
      url: null,
      observed_at: null,
    });
  }

  for (const ds of (ctx.oversight?.crossDatasets || []).slice(0, 3)) {
    push({
      id: `ds:${ds.id}`,
      kind: 'dataset',
      title: ds.title,
      source: ds.organization || formatProvinceShort(ds.province_slug),
      province_slug: ds.province_slug,
      dataset_id: ds.id,
      url: ds.source_url || null,
      observed_at: ds.source_modified_at || ds.updated_at || null,
    });
  }

  for (const ds of (ctx.search.datasets || []).slice(0, 4)) {
    push({
      id: `ds:${ds.id}`,
      kind: 'dataset',
      title: ds.title,
      source: ds.organization || formatProvinceShort(ds.province_slug),
      province_slug: ds.province_slug,
      dataset_id: ds.id,
      url: ds.source_url || null,
      observed_at: ds.source_modified_at || ds.updated_at || null,
    });
  }

  if (intents.includes('finance') && ctx.search.isAudit) {
    push({
      id: 'ref:egp',
      kind: 'dataset',
      title: 'ระบบจัดซื้อจัดจ้างภาครัฐ (e-GP)',
      source: 'กรมบัญชีกลาง (gprocurement.go.th)',
      province_slug: 'all',
      dataset_id: null,
      url: 'https://www.gprocurement.go.th',
      observed_at: null,
    });
  }

  if (intents.includes('air_quality') && ctx.env.air.length > 0) {
    push({
      id: 'env:air4thai',
      kind: 'telemetry',
      title: 'ค่าฝุ่น PM2.5 สถานีตรวจวัด (Air4Thai / Open-Meteo)',
      source: 'กรมควบคุมมลพิษ (Air4Thai)',
      province_slug: scope.effectiveProvince,
      dataset_id: null,
      url: 'http://air4thai.pcd.go.th',
      observed_at: latestObserved(ctx.env.air),
    });
  }

  if (intents.includes('hotspot') && ctx.env.hotspots.length > 0) {
    push({
      id: 'env:firms',
      kind: 'telemetry',
      title: 'จุดความร้อนไฟป่า 24 ชม. (NASA FIRMS VIIRS)',
      source: 'NASA FIRMS (NOAA-20 VIIRS)',
      province_slug: scope.effectiveProvince,
      dataset_id: null,
      url: 'https://firms.modaps.eosdis.nasa.gov',
      observed_at: latestObserved(ctx.env.hotspots),
    });
  }

  if (
    (intents.includes('dam_storage') && ctx.env.dams.length > 0) ||
    (intents.includes('water_level') && ctx.env.water.length > 0) ||
    (intents.includes('rainfall') && ctx.env.rain.length > 0)
  ) {
    const refRows = ctx.env.dams.length ? ctx.env.dams : ctx.env.water.length ? ctx.env.water : ctx.env.rain;
    push({
      id: 'env:thaiwater',
      kind: 'telemetry',
      title: 'ข้อมูลเขื่อน ระดับน้ำ และปริมาณฝน (ThaiWater)',
      source: 'สถาบันสารสนเทศทรัพยากรน้ำ (สสน.)',
      province_slug: scope.effectiveProvince,
      dataset_id: null,
      url: 'https://www.thaiwater.net',
      observed_at: latestObserved(refRows),
    });
  }

  if (intents.includes('weather') && ctx.env.weather.length > 0) {
    push({
      id: 'env:tmd',
      kind: 'telemetry',
      title: 'สภาพอากาศสถานีตรวจวัด (กรมอุตุนิยมวิทยา)',
      source: 'กรมอุตุนิยมวิทยา (TMD)',
      province_slug: scope.effectiveProvince,
      dataset_id: null,
      url: 'https://www.tmd.go.th',
      observed_at: latestObserved(ctx.env.weather),
    });
  }

  for (const n of (ctx.news || []).slice(0, 2)) {
    push({
      id: `news:${n.id}`,
      kind: 'news',
      title: n.title,
      source: n.agency || formatProvinceShort(n.province_slug),
      province_slug: n.province_slug || scope.effectiveProvince,
      dataset_id: null,
      url: n.url || null,
      observed_at: n.published_at || null,
    });
  }

  return out;
}

// ============================================================
// Follow-up Suggestions
// ============================================================

function buildFollowUps(scope, intents) {
  const isBkk = scope.effectiveProvince === 'bangkok';
  const shortProv = scope.effectiveProvince === 'all' ? '' : `ใน${scope.provinceLabel}`;
  const candidates = [];

  if (intents.includes('national_budget')) {
    return [
      '10 หน่วยรับงบประมาณที่ได้งบปี 2570 สูงสุดมีหน่วยงานไหนบ้าง',
      'งบประมาณแผ่นดินปี 2570 ที่ระบุจังหวัดเชียงใหม่และน่าน',
      'สรุปจัดซื้อจัดจ้าง กทม. หน่วยงานไหนและผู้รับจ้างรายใดมูลค่าสูงสุด',
    ];
  }
  if (intents.includes('egp_procurement')) {
    return scope.effectiveProvince === 'all'
      ? [
          'โครงการ e-bidding ที่มีผู้เสนอราคารายเดียว มูลค่าสูงสุดมีอะไรบ้าง',
          'สรุปจัดซื้อจัดจ้าง e-GP และโครงการมูลค่าสูงสุดในจังหวัดน่าน',
          '150 หน่วยงานรัฐและคู่สัญญา e-GP มูลค่าสูงสุดทั่วประเทศเดือนตุลาคม 2569',
        ]
      : [
          'สรุปจัดซื้อจัดจ้างภาครัฐ e-GP 77 จังหวัด จังหวัดไหนมูลค่าสัญญาสูงสุด',
          'โครงการ e-bidding ที่มีผู้เสนอราคารายเดียว มูลค่าสูงสุดมีอะไรบ้าง',
          `งบประมาณแผ่นดินปี 2570 ที่ระบุ${scope.provinceLabel}มีอะไรบ้าง`,
        ];
  }
  if (intents.includes('bma_procurement')) {
    return [
      '200 สัญญาจัดซื้อจัดจ้าง กทม. มูลค่าสูงสุดมีโครงการอะไรบ้าง',
      'งบประมาณแผ่นดินปี 2570 กระทรวงไหนได้มากที่สุด 5 อันดับแรก',
      'ปัญหาเมือง กทม. ล่าสุดใน Traffy Fondue มีอะไรบ้าง',
    ];
  }
  if (intents.includes('law')) {
    return [
      'ผลการลงมติและร่างกฎหมายล่าสุดในรัฐสภามีอะไรบ้าง',
      'กฎหมายสำนักงานคณะกรรมการกฤษฎีกาปี 2568 ล่าสุดมีเรื่องอะไร',
      'สรุปสถิติคำวินิจฉัยศาลรัฐธรรมนูญและมาตราที่ถูกอ้างอิงมากที่สุด',
    ];
  }
  if (intents.includes('court')) {
    return [
      'สถิติคดีทุจริตและคดียึดทรัพย์ฟอกเงินของศาลยุติธรรม ปี 2568 มีกี่คดี',
      'ตัวอย่างคำพิพากษาศาลฎีกาปี 2569 หรือคดีอาญาน่าสนใจมีอะไรบ้าง',
      'อุทาหรณ์คดีปกครองล่าสุดของศาลปกครองเกี่ยวกับท้องถิ่นหรือ อบจ. มีเรื่องอะไรบ้าง',
    ];
  }
  if (intents.includes('parliament')) {
    return [
      'ราชกิจจานุเบกษา ประเภท ก ปี 2569 ล่าสุดมีกฎหมายอะไรบ้าง',
      'รายชื่อพรรคการเมืองและองค์กรในรัฐสภาไทย',
      'งบประมาณแผ่นดินปี 2570 กระทรวงไหนได้มากที่สุด 5 อันดับแรก',
    ];
  }
  if (intents.includes('tourism')) {
    return scope.effectiveProvince === 'all'
      ? [
          'สถิตินักท่องเที่ยวและรายได้ท่องเที่ยวจังหวัดเชียงใหม่ ปี 2568–2569',
          'สถิตินักท่องเที่ยวและรายได้ท่องเที่ยวจังหวัดภูเก็ต ปี 2568–2569',
          'งบประมาณแผ่นดินปี 2570 กระทรวงไหนได้มากที่สุด 5 อันดับแรก',
        ]
      : [
          'จังหวัดไหนมีรายได้ท่องเที่ยวสูงสุดปี 2568–2569',
          `งบประมาณแผ่นดินปี 2570 ที่ระบุ${scope.provinceLabel}มีอะไรบ้าง`,
          `ฝุ่น PM2.5 และสภาพอากาศ${scope.provinceLabel}วันนี้`,
        ];
  }

  if (intents.includes('oversight')) {
    if (scope.effectiveProvince === 'all') {
      return [
        'ติดตามมติชี้มูล ป.ป.ช. และผลตรวจ สตง. ในจังหวัดน่าน',
        'รายงานตรวจสอบ สตง. และ ป.ป.ช. ในจังหวัดเชียงใหม่',
        'รายงานตรวจสอบผลสัมฤทธิ์ สตง. ในกรุงเทพมหานคร',
      ];
    }
    const list = [
      `รายงานและผลการตรวจสอบของ สตง. ${shortProv}`,
      `ติดตามมติชี้มูลและคดี ป.ป.ช. ${shortProv}`,
    ];
    if (scope.effectiveProvince !== 'bangkok') {
      list.push(`บัญชีรายชื่อหน่วยรับตรวจของ สตง. ${shortProv}`);
    } else {
      list.push(`เปรียบเทียบชุดข้อมูลงบประมาณ ${ACTIVE_SLUGS.size} จังหวัด`);
    }
    return list;
  }

  if (intents.includes('finance')) {
    if (scope.effectiveProvince === 'nan') {
      return [
        'งบประมาณโครงการท่องเที่ยวในจังหวัดน่าน',
        'รายได้จากการท่องเที่ยวและ OTOP จังหวัดน่าน',
        `เปรียบเทียบชุดข้อมูลงบประมาณ ${ACTIVE_SLUGS.size} จังหวัด`,
      ];
    }
    if (scope.effectiveProvince === 'bangkok') {
      return [
        `เปรียบเทียบชุดข้อมูลงบประมาณ ${ACTIVE_SLUGS.size} จังหวัด`,
        'ปัญหาเมือง กทม. ล่าสุดใน Traffy Fondue',
        'ข่าวประกาศราชการล่าสุดในกรุงเทพมหานคร',
      ];
    }
    if (scope.effectiveProvince === 'all') {
      return [
        'ข้อมูลงบประมาณจังหวัดพะเยา',
        'งบประมาณโครงการในจังหวัดเชียงใหม่',
        'งบประมาณโครงการท่องเที่ยวในจังหวัดน่าน',
      ];
    }
    return [
      `งบประมาณโครงการ${shortProv}`,
      `ชุดข้อมูลเศรษฐกิจและรายได้${shortProv}`,
      `เปรียบเทียบชุดข้อมูลงบประมาณ ${ACTIVE_SLUGS.size} จังหวัด`,
    ];
  }

  if (!intents.includes('earthquake')) {
    candidates.push('วันนี้มีแผ่นดินไหวในไทยและภูมิภาคใกล้เคียงไหม');
  }
  if (!intents.includes('air_quality') && !intents.includes('hotspot')) {
    candidates.push(
      scope.effectiveProvince === 'all'
        ? 'สรุปฝุ่น PM2.5 และจุดความร้อนไฟป่าวันนี้'
        : `ฝุ่น PM2.5 และไฟป่า${shortProv}วันนี้เป็นอย่างไร`
    );
  }
  if (!intents.includes('dam_storage')) {
    candidates.push('เขื่อนไหนมีปริมาณน้ำมากที่สุดตอนนี้');
  }
  if (!intents.includes('traffy')) {
    if (isBkk) candidates.push('ปัญหาเมือง กทม. ล่าสุดใน Traffy Fondue');
    else if (scope.effectiveProvince === 'phuket') candidates.push('ปัญหาเมืองภูเก็ตใน Traffy Fondue ล่าสุดมีอะไรบ้าง');
    else if (scope.effectiveProvince === 'songkhla') candidates.push('รายงานแจ้งปัญหาหาดใหญ่–สงขลาใน Traffy Fondue ล่าสุด');
    else if (scope.effectiveProvince === 'all') candidates.push('สถิติ Traffy Fondue จังหวัดไหนแจ้งเยอะสุด 5 อันดับแรก');
    else candidates.push(`สถิติ Traffy Fondue ${shortProv}เป็นอย่างไร`);
  }
  if (!intents.includes('districts') && scope.effectiveProvince !== 'all') {
    candidates.push(`${scope.provinceLabel}มีกี่อำเภอ มีอำเภออะไรบ้าง`);
  }
  if (!intents.includes('water_level')) {
    candidates.push(
      scope.effectiveProvince === 'all'
        ? 'ระดับน้ำท่าแม่น้ำสายหลักตอนนี้ปกติไหม'
        : `ระดับน้ำท่าและฝน${shortProv}ล่าสุด`
    );
  }
  if (!intents.includes('datasets')) {
    candidates.push(
      isBkk
        ? 'รายชื่อ 50 เขตกรุงเทพมหานคร'
        : `หาชุดข้อมูลการเกษตรและข้าว${shortProv || 'ในน่าน'}`
    );
  }
  if (!intents.includes('news')) {
    candidates.push(`ข่าวประกาศราชการล่าสุด${shortProv}`);
  }

  return candidates.slice(0, 3);
}

// ============================================================
// Mode B: Deterministic Zero-Key Grounded Thai Synthesizer
// ============================================================

function synthesizeGroundedThai(message, scope, intents, ctx) {
  const sections = [];
  const { effectiveProvince, provinceLabel, unlaunchedProvince } = scope;

  if (unlaunchedProvince) {
    const activeNames = getActiveProvinces().map((p) => p.name_th).join(', ');
    sections.push(
      `### ยังไม่เปิดข้อมูล${unlaunchedProvince.name_th}\n` +
        `- ขณะนี้จังหวัด**${unlaunchedProvince.name_th}**อยู่ในแผนขยาย **เฟสถัดไป** จึงยังไม่มีข้อมูลตรวจวัดและชุดข้อมูลสดในระบบ\n` +
        `- ปัจจุบันเปิดใช้งานแล้ว **${ACTIVE_SLUGS.size} จังหวัด**: ${activeNames}\n` +
        `- หากต้องการถามข้อมูลจังหวัดที่เปิดแล้ว สามารถระบุชื่อจังหวัดหรือเลือกจากปุ่มด้านบนได้ทันที`
    );
    return sections.join('\n\n');
  }

  if (intents.includes('stats_overview')) {
    const s = ctx.stats;
    if (s) {
      const updated = formatThaiTime(s.last_synced_at);
      sections.push(
        `### ภาพรวมข้อมูล · ${provinceLabel}\n` +
          `- ชุดข้อมูลเปิดทั้งหมด: **${fmtNum(s.datasets_count)}** ชุด (${fmtNum(s.resources_count)} ไฟล์)\n` +
          `- แถวข้อมูลตารางพร้อมค้น: **${fmtNum(s.tabular_records_count)}** แถว\n` +
          `- จุดตรวจวัดสิ่งแวดล้อม/ดาวเทียม: **${fmtNum(s.env_readings_count)}** รายการ\n` +
          `- ข่าวประกาศราชการ: **${fmtNum(s.news_count)}** รายการ${updated ? ` · อัปเดตล่าสุด ${updated}` : ''}`
      );
    }
  }

  if (intents.includes('hotspot')) {
    const hs = ctx.env.hotspots;
    if (hs.length > 0) {
      const ts = formatThaiTime(latestObserved(hs));
      const lines = [
        `### จุดความร้อนไฟป่า 24 ชม. · ${provinceLabel}`,
        effectiveProvince === 'all'
          ? `- รวมจุดความร้อนทั้ง ${hs.length} จังหวัด: **${fmtNum(ctx.env.totalHotspots)} จุด/24ชม.** (NASA FIRMS NOAA-20 VIIRS${ts ? ` · ข้อมูล ณ ${ts}` : ''})`
          : `- พบจุดความร้อน **${fmtNum(hs[0].primary_value)} จุด/24ชม.** สถานะ **${hs[0].status_label}** (ความแรงสูงสุด ${fmtNum(hs[0].metrics?.max_frp_mw, 1)} MW${ts ? ` · ณ ${ts}` : ''})`,
      ];
      if (effectiveProvince === 'all') {
        for (const r of hs.slice(0, 5)) {
          lines.push(
            `- ${formatProvinceShort(r.province_slug)}: **${fmtNum(r.primary_value)} จุด** (${r.status_label}${r.metrics?.max_frp_mw ? ` · FRP สูงสุด ${fmtNum(r.metrics.max_frp_mw, 1)} MW` : ''})`
          );
        }
      }
      sections.push(lines.join('\n'));
    } else {
      sections.push(`### จุดความร้อนไฟป่า 24 ชม. · ${provinceLabel}\n- ยังไม่มีรายงานจุดความร้อนล่าสุดในฐานข้อมูลสำหรับพื้นที่นี้`);
    }
  }

  if (intents.includes('air_quality')) {
    const airList = effectiveProvince === 'all' ? ctx.env.airTopDistinct : ctx.env.air.slice(0, 6);
    if (airList.length > 0) {
      const ts = formatThaiTime(latestObserved(ctx.env.air));
      const lines = [
        `### ฝุ่น PM2.5 ล่าสุด · ${provinceLabel}${ts ? ` (ณ ${ts})` : ''}`,
      ];
      if (effectiveProvince === 'all') {
        lines.push(`- แสดงสถานีค่าสูงสุดแยกตามจังหวัด จากทั้งหมด **${ctx.env.air.length}** สถานีที่เก็บไว้`);
      }
      for (const r of airList.slice(0, 5)) {
        const place = effectiveProvince === 'all' ? `${formatProvinceShort(r.province_slug)} · ${r.station_name}` : `${r.station_name}${r.district ? ` (${r.district})` : ''}`;
        const aqiStr = r.metrics?.aqi !== null && r.metrics?.aqi !== undefined ? ` · AQI ${fmtNum(r.metrics.aqi)}` : '';
        lines.push(`- ${place}: **${fmtNum(r.primary_value, 1)} µg/m³** (${r.status_label}${aqiStr})`);
      }
      sections.push(lines.join('\n'));
    } else {
      sections.push(`### ฝุ่น PM2.5 ล่าสุด · ${provinceLabel}\n- ยังไม่มีค่าตรวจวัดคุณภาพอากาศล่าสุดในฐานข้อมูลสำหรับพื้นที่นี้`);
    }
  }

  if (intents.includes('dam_storage')) {
    const dams = ctx.env.dams;
    if (dams.length > 0) {
      const ts = formatThaiTime(latestObserved(dams));
      const lines = [`### ปริมาณน้ำเขื่อนหลัก · ${provinceLabel}${ts ? ` (ข้อมูล ${ts})` : ''}`];
      for (const d of dams.slice(0, 6)) {
        const mcm = d.metrics?.dam_storage_mcm !== null && d.metrics?.dam_storage_mcm !== undefined
          ? ` · ${fmtNum(d.metrics.dam_storage_mcm, 1)} ล้าน ลบ.ม.`
          : '';
        const basin = d.metrics?.basin ? ` · ${d.metrics.basin}` : '';
        const provPrefix = effectiveProvince === 'all' ? `${formatProvinceShort(d.province_slug)} ` : '';
        lines.push(`- ${provPrefix}**${d.station_name}**: **${fmtNum(d.primary_value, 2)}% ความจุ** (${d.status_label}${mcm}${basin})`);
      }
      sections.push(lines.join('\n'));
    } else {
      sections.push(`### ปริมาณน้ำเขื่อนหลัก · ${provinceLabel}\n- ไม่พบข้อมูลเขื่อนขนาดใหญ่ในพื้นที่นี้ หากต้องการดูภาพรวมเขื่อนหลัก ลองถาม “เขื่อนไหนน้ำเยอะสุดตอนนี้”`);
    }
  }

  if (intents.includes('water_level')) {
    const water = ctx.env.water;
    if (water.length > 0) {
      const ts = formatThaiTime(latestObserved(water));
      const lines = [`### ระดับน้ำท่า · ${provinceLabel}${ts ? ` (ณ ${ts})` : ''}`];
      for (const w of water.slice(0, 6)) {
        const prov = effectiveProvince === 'all' ? `${formatProvinceShort(w.province_slug)} · ` : '';
        const river = w.metrics?.river ? ` (${w.metrics.river})` : '';
        const diff =
          w.metrics?.diff_wl_bank !== null && w.metrics?.diff_wl_bank !== undefined && w.metrics?.diff_wl_bank_text
            ? ` · ${w.metrics.diff_wl_bank_text} ${fmtNum(w.metrics.diff_wl_bank, 2)}`
            : '';
        lines.push(`- ${prov}**${w.station_name}**${river}: **${fmtNum(w.primary_value, 2)} ${w.primary_unit}** (${w.status_label}${diff})`);
      }
      sections.push(lines.join('\n'));
    } else {
      sections.push(`### ระดับน้ำท่า · ${provinceLabel}\n- ยังไม่มีข้อมูลสถานีวัดระดับน้ำท่าล่าสุดในพื้นที่นี้`);
    }
  }

  if (intents.includes('rainfall')) {
    const rain = ctx.env.rain;
    if (rain.length > 0) {
      const ts = formatThaiTime(latestObserved(rain));
      const maxRain = rain[0];
      const lines = [
        `### ปริมาณฝนสะสม 24 ชม. · ${provinceLabel}${ts ? ` (ณ ${ts})` : ''}`,
        `- สูงสุดอยู่ที่ ${effectiveProvince === 'all' ? `${formatProvinceShort(maxRain.province_slug)} ` : ''}**${maxRain.station_name}**: **${fmtNum(maxRain.primary_value, 1)} มม.** (${maxRain.status_label})`,
      ];
      for (const r of rain.slice(1, 5)) {
        lines.push(`- ${effectiveProvince === 'all' ? `${formatProvinceShort(r.province_slug)} · ` : ''}${r.station_name}: **${fmtNum(r.primary_value, 1)} มม.** (${r.status_label})`);
      }
      sections.push(lines.join('\n'));
    } else {
      sections.push(`### ปริมาณฝนสะสม 24 ชม. · ${provinceLabel}\n- ยังไม่มีข้อมูลปริมาณฝนล่าสุดในพื้นที่นี้`);
    }
  }

  if (intents.includes('weather')) {
    const wx = ctx.env.weather;
    if (wx.length > 0) {
      const ts = formatThaiTime(latestObserved(wx));
      const lines = [`### สภาพอากาศสถานีกรมอุตุนิยมวิทยา · ${provinceLabel}${ts ? ` (ณ ${ts})` : ''}`];
      for (const w of wx.slice(0, 6)) {
        const prov = effectiveProvince === 'all' ? `${formatProvinceShort(w.province_slug)} · ` : '';
        const range =
          w.metrics?.min_temp_c !== undefined && w.metrics?.max_temp_c !== undefined
            ? ` · ต่ำสุด–สูงสุด ${fmtNum(w.metrics.min_temp_c, 1)}–${fmtNum(w.metrics.max_temp_c, 1)} °C`
            : '';
        const hum =
          w.metrics?.relative_humidity_pct !== null && w.metrics?.relative_humidity_pct !== undefined
            ? ` · ความชื้น ${fmtNum(w.metrics.relative_humidity_pct)}%`
            : '';
        lines.push(`- ${prov}**${w.station_name}**: **${fmtNum(w.primary_value, 1)} °C** (${w.status_label}${range}${hum})`);
      }
      sections.push(lines.join('\n'));
    } else {
      sections.push(`### สภาพอากาศ · ${provinceLabel}\n- ยังไม่มีข้อมูลสภาพอากาศล่าสุดในฐานข้อมูลสำหรับพื้นที่นี้`);
    }
  }

  if (intents.includes('earthquake')) {
    const eqEnv = ctx.env.earthquakes || [];
    const eqTable =
      effectiveProvince !== 'all' && ctx.earthquakes?.provinceRows?.length > 0
        ? ctx.earthquakes.provinceRows
        : ctx.earthquakes?.rows || [];
    if (eqTable.length > 0) {
      const lines = [`### รายงานแผ่นดินไหวล่าสุด (TMD) · ${provinceLabel}`];
      for (const r of eqTable.slice(0, 6)) {
        const d = r.record_data || {};
        lines.push(
          `- **M${d['ขนาด (M)'] ?? '—'}** (${d['ระดับ'] || '—'}) ลึก ${d['ความลึก (กม.)'] ?? '—'} กม. · ${d['จุดศูนย์กลาง'] || ''} (${d['วันเวลาไทย'] || ''})`
        );
      }
      if (effectiveProvince !== 'all' && (ctx.earthquakes?.provinceRows?.length || 0) === 0) {
        lines.push(`- *ไม่พบศูนย์กลางแผ่นดินไหวล่าสุดในเขต${provinceLabel} รายการด้านบนเป็นเหตุการณ์ล่าสุดในประเทศไทยและภูมิภาคใกล้เคียง*`);
      }
      sections.push(lines.join('\n'));
    } else if (eqEnv.length > 0) {
      const lines = [`### รายงานแผ่นดินไหวล่าสุด (TMD) · ${provinceLabel}`];
      for (const r of eqEnv.slice(0, 5)) {
        lines.push(
          `- **M${r.primary_value ?? '—'}** (${r.status_label}) ลึก ${r.metrics?.depth_km ?? '—'} กม. · ${r.station_name} (${formatThaiTime(r.observed_at)})`
        );
      }
      sections.push(lines.join('\n'));
    } else {
      sections.push(`### รายงานแผ่นดินไหวล่าสุด (TMD) · ${provinceLabel}\n- ยังไม่พบรายงานแผ่นดินไหวล่าสุดในฐานข้อมูลสำหรับพื้นที่นี้`);
    }
  }

  if (intents.includes('traffy')) {
    const tr = ctx.traffy;
    const lines = [];
    if (tr.provinceStat) {
      const s = tr.provinceStat;
      lines.push(
        `### สถิติ Traffy Fondue · ${provinceLabel}`,
        `- อันดับ **#${s['อันดับ']}** ทั่วประเทศ · เรื่องแจ้งสะสม **${fmtNum(s['เรื่องแจ้งสะสม'])} เรื่อง**`,
        `- หน่วยงานที่ใช้งาน **${fmtNum(s['หน่วยงานที่ใช้งาน'])} หน่วยงาน** · อัตราแก้ไขสำเร็จ **${s['อัตราแก้ไขสำเร็จ (%)']}%**` +
          (s['เวลารับเรื่องมัธยฐาน (ชม.)'] !== null && s['เวลารับเรื่องมัธยฐาน (ชม.)'] !== undefined
            ? ` · เวลารับเรื่องมัธยฐาน ${s['เวลารับเรื่องมัธยฐาน (ชม.)']} ชม.`
            : '')
      );
    } else if (tr.topProvinces?.length > 0 && effectiveProvince === 'all') {
      lines.push(`### สถิติ Traffy Fondue ครบ 77 จังหวัด (อันดับเรื่องแจ้งสูงสุด)`);
      for (const s of tr.topProvinces.slice(0, 5)) {
        lines.push(
          `- #${s['อันดับ']} **${s['จังหวัด']}**: **${fmtNum(s['เรื่องแจ้งสะสม'])} เรื่อง** · แก้ไขสำเร็จ **${s['อัตราแก้ไขสำเร็จ (%)']}%** (${fmtNum(s['หน่วยงานที่ใช้งาน'])} หน่วยงาน)`
        );
      }
    }

    if (tr.rows.length > 0) {
      const topCats = Object.entries(tr.byCategory)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([k, v]) => `${k} (${v})`)
        .join(', ');
      const topStatus = Object.entries(tr.byStatus)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([k, v]) => `${k} (${v})`)
        .join(', ');
      if (lines.length > 0) lines.push('');
      lines.push(
        `### ${tr.liveLabel || 'รายงานแจ้งปัญหาเมือง (Traffy Fondue ล่าสุด)'}`,
        `- ดึงตัวอย่างล่าสุด **${tr.rows.length}** เรื่อง${tr.filteredBy ? ` (กรองคำว่า “${tr.filteredBy}”)` : ''} จากทั้งหมด **${fmtNum(tr.total)}** เรื่องที่ซิงก์ไว้`,
        `- ประเภทที่พบบ่อย: ${topCats}`,
        `- สถานะเรื่อง: ${topStatus}`
      );
      for (const row of tr.rows.slice(0, 5)) {
        const d = row.record_data || {};
        const addr = String(d['ที่อยู่'] || '').replace(/\s+/g, ' ').trim();
        const desc = String(d['รายละเอียด'] || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        lines.push(`- **${d.ticket_id || 'เรื่อง'}** [${d['สถานะ'] || '—'}] ${addr}${desc ? ` — ${desc}` : ''}`);
      }
    }

    if (lines.length > 0) {
      sections.push(lines.join('\n'));
    } else {
      sections.push(`### รายงานแจ้งปัญหาเมือง (Traffy Fondue)\n- ยังไม่พบรายการแจ้งปัญหาในฐานข้อมูลขณะนี้`);
    }
  }

  if (intents.includes('districts')) {
    if (ctx.districts.rows.length > 0) {
      const names = ctx.districts.rows
        .map((r) => {
          const d = r.record_data || {};
          return d['ชื่อเขต'] || d['district_name_th'] || d['ชื่ออำเภอ'] || d['amphoe_th'] || d['name_th'] || Object.values(d)[1] || '';
        })
        .filter(Boolean);
      const totalSubs = ctx.districts.rows.reduce((sum, r) => sum + (Number(r.record_data?.['จำนวนตำบล']) || 0), 0);
      const pObj = getProvince(scope.effectiveProvince);
      const unit = scope.effectiveProvince === 'bangkok' ? 'เขต' : 'อำเภอ';
      const subSuffix = totalSubs > 0 ? ` · รวม ${fmtNum(totalSubs)} ตำบล` : '';
      sections.push(
        `### รายชื่อ ${ctx.districts.total} ${unit} ${scope.effectiveProvince === 'bangkok' ? 'กรุงเทพมหานคร' : pObj ? `จังหวัด${pObj.name_th}` : provinceLabel}${subSuffix}\n` +
          (names.length > 0 ? `- ${names.slice(0, 50).join(', ')}` : `- พบข้อมูลตาราง ${ctx.districts.total} แถว สามารถกดปุ่มชุดข้อมูลด้านล่างเพื่อดูตารางเต็ม`)
      );
    } else if (scope.effectiveProvince !== 'all') {
      const p = getProvince(scope.effectiveProvince);
      sections.push(
        `### ข้อมูลอำเภอ · ${provinceLabel}\n` +
          `- ${provinceLabel} มีจำนวน **${p?.district_count ?? '—'} อำเภอ** ตามข้อมูลทะเบียนกรมการปกครอง (DOPA)`
      );
    } else {
      const totalAll = PROVINCES.reduce((sum, p) => sum + (Number(p.district_count) || 0), 0);
      const top5 = [...PROVINCES]
        .sort((a, b) => (b.district_count || 0) - (a.district_count || 0))
        .slice(0, 5)
        .map((p) => `${p.slug === 'bangkok' ? 'กทม.' : p.name_th} (${p.district_count})`)
        .join(', ');
      sections.push(
        `### ข้อมูลอำเภอ/เขตทั่วประเทศ (DOPA)\n` +
          `- ระบบรองรับตารางรายชื่อครบ **${fmtNum(totalAll)} อำเภอ/เขต ใน 77 จังหวัดทั่วไทย**\n` +
          `- จังหวัดที่มีจำนวนมากที่สุด 5 อันดับแรก: ${top5}\n` +
          `- ลองถาม เช่น “จังหวัดเชียงใหม่มีกี่อำเภอ” หรือ “รายชื่อ 50 เขต กทม.” เพื่อดูรายชื่อเต็ม`
      );
    }
  }

  if (intents.includes('news') || (intents.includes('stats_overview') && ctx.news.length > 0)) {
    if (ctx.news.length > 0) {
      const lines = [`### ข่าวประกาศราชการล่าสุด · ${provinceLabel}`];
      for (const n of ctx.news.slice(0, 4)) {
        const prov = effectiveProvince === 'all' && n.province_slug ? `${formatProvinceShort(n.province_slug)} · ` : '';
        const dt = formatThaiTime(n.published_at);
        lines.push(`- ${prov}**${n.title}** (${n.agency || 'หน่วยงานราชการ'}${dt ? ` · ${dt}` : ''})`);
      }
      sections.push(lines.join('\n'));
    } else if (intents.includes('news')) {
      sections.push(`### ข่าวประกาศราชการ · ${provinceLabel}\n- ยังไม่พบข่าวประกาศล่าสุดในฐานข้อมูลสำหรับพื้นที่นี้`);
    }
  }

  if (intents.includes('oversight') || (intents.includes('finance') && ctx.search.isAudit)) {
    const ov = ctx.oversight || {};
    const hasProvOversight =
      (ov.saoReports?.length || 0) > 0 || (ov.naccItems?.length || 0) > 0 || (ov.saoEntitiesTotal || 0) > 0;
    if (hasProvOversight) {
      const lines = [`### ข้อมูลตรวจสอบ สตง. และ ป.ป.ช. · ${provinceLabel}`];
      if ((ov.saoEntitiesTotal || 0) > 0) {
        lines.push(`- **หน่วยรับตรวจของ สตง.** ในพื้นที่: **${fmtNum(ov.saoEntitiesTotal)} หน่วยงาน** (อปท./ส่วนราชการที่อยู่ในการตรวจสอบของ สตง.จังหวัด)`);
      }
      if ((ov.saoReports?.length || 0) > 0) {
        lines.push(`- **รายงาน/ผลการตรวจสอบ สตง. (${fmtNum(ov.saoReportsTotal)} รายการ)** ตัวอย่างล่าสุด:`);
        for (const r of ov.saoReports.slice(0, 3)) {
          const d = r.record_data || {};
          lines.push(`  - [${d['วันที่'] || '—'}] ${d['หัวข้อรายงานตรวจสอบ'] || ''} (${d['หน่วยงานตรวจสอบ'] || 'สตง.'})`);
        }
      }
      if ((ov.naccItems?.length || 0) > 0) {
        lines.push(`- **ติดตามมติชี้มูล/ตรวจสอบ ป.ป.ช. (${fmtNum(ov.naccTotal)} รายการจากข่าวสาธารณะ)** ตัวอย่างล่าสุด:`);
        for (const r of ov.naccItems.slice(0, 3)) {
          const d = r.record_data || {};
          lines.push(`  - [${d['วันที่'] || '—'} · ${d['หมวดหมู่'] || 'ป.ป.ช.'}] ${d['หัวข้อเรื่อง'] || ''} (${d['แหล่งข่าว'] || ''})`);
        }
        lines.push(`- *หมายเหตุทางกฎหมาย: การชี้มูลของ ป.ป.ช. ยังไม่ถือเป็นที่สุด ผู้ถูกกล่าวหายังเป็นผู้บริสุทธิ์จนกว่าศาลจะมีคำพิพากษาถึงที่สุด*`);
      }
      sections.push(lines.join('\n'));
    } else if ((ov.crossNews?.length || 0) > 0) {
      const lines = [`### ความเคลื่อนไหว สตง. และ ป.ป.ช. · ${provinceLabel}`];
      for (const n of ov.crossNews.slice(0, 6)) {
        const prov = n.province_slug ? `${formatProvinceShort(n.province_slug)} · ` : '';
        lines.push(`- ${prov}**${n.title}** (${n.agency || ''})`);
      }
      lines.push(`- *หมายเหตุ: การชี้มูลของ ป.ป.ช. ยังไม่ถือเป็นที่สุด ผู้ถูกกล่าวหายังเป็นผู้บริสุทธิ์จนกว่าศาลจะมีคำพิพากษาถึงที่สุด*`);
      sections.push(lines.join('\n'));
    }
  }

  if ((ctx.nationalBudget?.ministries?.length || 0) > 0) {
    const lines = [`### งบประมาณแผ่นดินไทย พ.ศ. 2568–2570 (WeVis Open Budget)`];
    for (const m of ctx.nationalBudget.ministries.slice(0, 8)) {
      lines.push(`- ${m['อันดับ']}. **${m['กระทรวง/กลุ่มหน่วยงาน']}**: ปี 2570 **${fmtNum(m['งบปี 2570 (ล้านบาท)'], 2)} ล้านบาท** (ปี 2569: ${fmtNum(m['งบปี 2569 (ล้านบาท)'], 2)} ล้านบาท)`);
    }
    if (ctx.nationalBudget.selectedProvinceRow) {
      const p = ctx.nationalBudget.selectedProvinceRow;
      lines.push(`\n**รายการที่ระบุ${provinceLabel}**`);
      lines.push(`- ปี 2570: **${fmtNum(p['งบที่ระบุจังหวัด ปี 2570 (ล้านบาท)'], 2)} ล้านบาท** (${fmtNum(p['จำนวนรายการปี 2570'])} รายการ) · ปี 2569: ${fmtNum(p['งบที่ระบุจังหวัด ปี 2569 (ล้านบาท)'], 2)} ล้านบาท`);
      lines.push(`- หน่วยรับงบหลัก: ${p['หน่วยรับงบหลักในจังหวัด']}`);
    }
    sections.push(lines.join('\n'));
  }

  if ((ctx.bmaProcurement?.agencies?.length || 0) > 0) {
    const lines = [`### จัดซื้อจัดจ้างและงบประมาณ กทม. (OCDS Publication 158)`];
    for (const a of ctx.bmaProcurement.agencies.slice(0, 5)) {
      lines.push(`- ${a['อันดับ']}. **${a['หน่วยงาน กทม.']}**: สัญญา ${fmtNum(a['จำนวนสัญญา'])} รายการ · มูลค่า **${fmtNum(a['มูลค่าสัญญารวม (ล้านบาท)'], 2)} ล้านบาท**`);
    }
    if ((ctx.bmaProcurement.suppliers?.length || 0) > 0) {
      lines.push(`\n**ผู้รับจ้างมูลค่าสูงสุด (Top 5)**`);
      for (const s of ctx.bmaProcurement.suppliers.slice(0, 5)) {
        lines.push(`- ${s['อันดับ']}. **${s['ชื่อผู้รับจ้าง/ผู้ขาย']}**: **${fmtNum(s['มูลค่าที่ได้รับรวม (ล้านบาท)'], 2)} ล้านบาท** (${fmtNum(s['จำนวนงานที่ชนะประมูล'])} งาน)`);
      }
    }
    sections.push(lines.join('\n'));
  }

  const egp = ctx.egpProcurement || {};
  if (
    egp.provinceSummary ||
    (egp.provinces77?.length || 0) > 0 ||
    (egp.provinceContracts?.length || 0) > 0 ||
    (egp.singleBidder?.length || 0) > 0
  ) {
    const lines = [`### จัดซื้อจัดจ้างภาครัฐ e-GP กรมบัญชีกลาง (ตุลาคม 2569 · 77 จังหวัด)`];
    if (egp.provinceSummary) {
      const p = egp.provinceSummary;
      lines.push(
        `- **${provinceLabel}** (อันดับ **${p['อันดับ']}/77**): **${fmtNum(p['จำนวนสัญญา'])} สัญญา** (${fmtNum(p['จำนวนโครงการ'])} โครงการ) · มูลค่าสัญญารวม **${fmtNum(p['มูลค่าสัญญารวม (ล้านบาท)'], 2)} ล้านบาท** (วงเงินงบประมาณ ${fmtNum(p['วงเงินงบประมาณรวม (ล้านบาท)'], 2)} ล้านบาท)`
      );
      lines.push(
        `- วิธีเฉพาะเจาะจง: ${fmtNum(p['วิธีเฉพาะเจาะจง (สัญญา)'])} สัญญา (${fmtNum(p['วิธีเฉพาะเจาะจง (ล้านบาท)'], 2)} ล้านบาท) · วิธี e-bidding: ${fmtNum(p['วิธี e-bidding (สัญญา)'])} สัญญา (${fmtNum(p['วิธี e-bidding (ล้านบาท)'], 2)} ล้านบาท) · e-bidding ผู้เสนอราคารายเดียว: ${fmtNum(p['e-bidding ผู้เสนอราคารายเดียว (โครงการ)'])} โครงการ`
      );
      if ((egp.provinceContracts?.length || 0) > 0) {
        lines.push(`\n**โครงการ/สัญญามูลค่าสูงสุด (Top 5)**`);
        for (const c of egp.provinceContracts.slice(0, 5)) {
          lines.push(`- ${c['อันดับ']}. **${c['หน่วยงาน']}**: ${String(c['ชื่อโครงการ'] || '').slice(0, 80)} — **${fmtNum(c['มูลค่าสัญญา (บาท)'], 2)} บาท**`);
        }
      }
    } else if ((egp.provinces77?.length || 0) > 0) {
      lines.push(`- ภาพรวมทั้งประเทศเดือนตุลาคม 2569: **199,083 สัญญา** · มูลค่าสัญญารวม **79,243.25 ล้านบาท** (วงเงินงบประมาณ 83,447.26 ล้านบาท)`);
      for (const r of egp.provinces77.slice(0, 8)) {
        lines.push(`- ${r['อันดับ']}. **${r['จังหวัด']}**: ${fmtNum(r['จำนวนสัญญา'])} สัญญา · **${fmtNum(r['มูลค่าสัญญารวม (ล้านบาท)'], 2)} ล้านบาท**`);
      }
    }
    if ((egp.singleBidder?.length || 0) > 0) {
      lines.push(`\n**ตัวอย่างโครงการ e-bidding ผู้เสนอราคารายเดียว (เชิงสถิติ)**`);
      for (const sb of egp.singleBidder.slice(0, 5)) {
        lines.push(`- ${sb['อันดับ']}. [${sb['จังหวัด']}] **${sb['หน่วยงาน']}**: ${String(sb['ชื่อโครงการ'] || '').slice(0, 75)} — **${fmtNum(sb['มูลค่าสัญญา (บาท)'], 2)} บาท**`);
      }
      lines.push(`- *หมายเหตุ: จำนวนผู้เสนอราคารายเดียวเป็นตัวชี้วัดระดับการแข่งขันเชิงสถิติจากข้อมูลเปิดกรมบัญชีกลาง มิได้หมายความหรือกล่าวหาว่ามีการทุจริต*`);
    }
    sections.push(lines.join('\n'));
  }

  if ((ctx.law?.catA2026?.length || 0) > 0 || (ctx.law?.latestNotices?.length || 0) > 0) {
    const lines = [`### ราชกิจจานุเบกษาและกฎหมายไทย (Open Law Data Thailand)`];
    for (const r of (ctx.law.catA2026.length ? ctx.law.catA2026 : ctx.law.latestNotices).slice(0, 6)) {
      lines.push(`- [${r['วันที่ประกาศ']} · ประเภท ${r['ประเภท']}] **${r['ชื่อเรื่อง/กฎหมาย']}**`);
    }
    if ((ctx.law.krisdika2025?.length || 0) > 0) {
      lines.push(`\n**กฎหมายสำนักงานคณะกรรมการกฤษฎีกา ปี 2568 (ตัวอย่าง)**`);
      for (const k of ctx.law.krisdika2025.slice(0, 3)) {
        lines.push(`- [${k['วันที่ประกาศ']}] ${k['ชื่อกฎหมาย']}`);
      }
    }
    sections.push(lines.join('\n'));
  }

  if (
    (ctx.court?.yearlyStats?.length || 0) > 0 ||
    (ctx.court?.topSections?.length || 0) > 0 ||
    (ctx.court?.justices?.length || 0) > 0 ||
    (ctx.court?.cojCorruption?.length || 0) > 0 ||
    (ctx.court?.cojMoneyLaundering?.length || 0) > 0 ||
    (ctx.court?.cojSecurity?.length || 0) > 0 ||
    (ctx.court?.supremeLandmark?.length || 0) > 0 ||
    (ctx.court?.supremeCriminal?.length || 0) > 0 ||
    (ctx.court?.adminLessons?.length || 0) > 0 ||
    (ctx.court?.adminPublications?.length || 0) > 0
  ) {
    if (
      (ctx.court.yearlyStats?.length || 0) > 0 ||
      (ctx.court.topSections?.length || 0) > 0 ||
      (ctx.court.justices?.length || 0) > 0
    ) {
      const lines = [`### ข้อมูลเปิดศาลรัฐธรรมนูญ (สำนักงานศาลรัฐธรรมนูญ · Open Data)`];
      if (ctx.court.yearlyStats.length > 0) {
        lines.push(`\n**สถิติคำวินิจฉัยและคำสั่งรายปีล่าสุด**`);
        for (const y of ctx.court.yearlyStats.slice(0, 4)) {
          const inc = y['จำนวนเรื่องเข้าสู่ศาล'] !== null && y['จำนวนเรื่องเข้าสู่ศาล'] !== undefined ? ` · เรื่องเข้า ${fmtNum(y['จำนวนเรื่องเข้าสู่ศาล'])}` : '';
          lines.push(`- พ.ศ. **${y['ปี พ.ศ.']}**: คำวินิจฉัย **${fmtNum(y['จำนวนคำวินิจฉัย'])} เรื่อง** · คำสั่ง **${fmtNum(y['จำนวนคำสั่ง'])} เรื่อง**${inc}`);
        }
      }
      if (ctx.court.topSections.length > 0) {
        lines.push(`\n**มาตรารัฐธรรมนูญและกฎหมายที่ถูกอ้างอิง**`);
        for (const s of ctx.court.topSections.slice(0, 6)) {
          lines.push(`- อันดับ ${s['อันดับ']}: **${s['กฎหมาย/มาตรารัฐธรรมนูญ']}** (คำวินิจฉัย ${fmtNum(s['จำนวนคำวินิจฉัย'])} / คำสั่ง ${fmtNum(s['จำนวนคำสั่ง'])}, รวม **${fmtNum(s['รวมทั้งหมด'])} ครั้ง**)`);
        }
      }
      if (ctx.court.justices.length > 0) {
        lines.push(`\n**รายชื่อตุลาการศาลรัฐธรรมนูญชุดปัจจุบัน (${ctx.court.justices.length} ท่าน)**`);
        for (const j of ctx.court.justices) {
          lines.push(`- ${j['ลำดับ']}. **${j['ชื่อ-สกุล']}** — ${j['ตำแหน่ง']}`);
        }
      }
      if (ctx.court.durations.length > 0) {
        lines.push(`\n**สรุประยะเวลาพิจารณาคดีล่าสุด**`);
        for (const d of ctx.court.durations.filter((r) => r['ผลการพิจารณาคดี'] !== 'รวม').slice(0, 4)) {
          lines.push(`- ปี ${d['ปี พ.ศ.']} (${d['ผลการพิจารณาคดี']}): **${fmtNum(d['จำนวนเรื่อง'])} เรื่อง** (เสร็จใน < 30 วัน: ${fmtNum(d['น้อยกว่า 30 วัน'])}, < 180 วัน: ${fmtNum(d['น้อยกว่า 180 วัน'])})`);
        }
      }
      sections.push(lines.join('\n'));
    }

    if (
      (ctx.court.cojCorruption?.length || 0) > 0 ||
      (ctx.court.cojMoneyLaundering?.length || 0) > 0 ||
      (ctx.court.cojSecurity?.length || 0) > 0
    ) {
      const lines = [`### ข้อมูลเปิดสำนักงานศาลยุติธรรม (COJ Open Data)`];
      if (ctx.court.cojCorruption.length > 0) {
        lines.push(`\n**สถิติคดีทุจริตตามประมวลกฎหมายอาญา**`);
        for (const r of ctx.court.cojCorruption.slice(0, 9)) {
          lines.push(`- ปี ${r['ปี พ.ศ.']} · **${r['ศาล']}** (${r['ประเภทความผิด']}): ยื่นฟ้อง **${r['ยื่นฟ้องต่อศาล']}** · ถึงที่สุดแล้ว **${r['คดีถึงที่สุดแล้ว']}** ${r['หน่วยวัด']}`);
        }
      }
      if (ctx.court.cojMoneyLaundering.length > 0) {
        lines.push(`\n**สถิติคดีฟอกเงินและการยึดทรัพย์สิน (ปปง.)**`);
        for (const r of ctx.court.cojMoneyLaundering.slice(0, 8)) {
          lines.push(`- ปี ${r['ปี พ.ศ.']} · [${r['หมวดสถิติ']}] ${r['ประเภท/รายละเอียด']}: **${r['จำนวน/มูลค่า']}** ${r['หน่วยวัด']}`);
        }
      }
      if (ctx.court.cojSecurity.length > 0) {
        lines.push(`\n**สถิติคดีความมั่นคงและก่อการร้าย**`);
        for (const r of ctx.court.cojSecurity.slice(0, 6)) {
          lines.push(`- ปี ${r['ปี พ.ศ.']} · [${r['หมวดคดี']}] ${r['ประเภท/ขั้นตอน']} — ${r['รายการ']}: **${r['รวม/จำนวน']}** ${r['หน่วยวัด']}`);
        }
      }
      sections.push(lines.join('\n'));
    }

    if ((ctx.court.supremeLandmark?.length || 0) > 0 || (ctx.court.supremeCriminal?.length || 0) > 0) {
      const lines = [`### คลังคำพิพากษาศาลฎีกาไทย (ThaiLawOnline CC BY 4.0 & TSCC)`];
      if (ctx.court.supremeLandmark.length > 0) {
        lines.push(`\n**คำพิพากษาศาลฎีกาสำคัญ**`);
        for (const r of ctx.court.supremeLandmark.slice(0, 6)) {
          lines.push(`- **ฎีกาที่ ${r['เลขคำพิพากษาฎีกา']}** (${r['ปี พ.ศ.']} · ${r['หมวดคดี']}): ${r['ประเด็นสำคัญ']} [${r['มาตราที่อ้างถึง']}]`);
        }
      }
      if (ctx.court.supremeCriminal.length > 0) {
        lines.push(`\n**ตัวอย่างคำพิพากษาศาลฎีกาคดีอาญา (TSCC)**`);
        for (const r of ctx.court.supremeCriminal.slice(0, 4)) {
          lines.push(`- **ฎีกาที่ ${r['เลขคำพิพากษาฎีกา']}** (${r['ปี พ.ศ.']} · ${r['หมวดคดีอาญา']} · ${r['ผลความผิด']}): ${r['ข้อเท็จจริงโดยย่อ'].slice(0, 140)}…`);
        }
      }
      sections.push(lines.join('\n'));
    }

    if ((ctx.court.adminLessons?.length || 0) > 0 || (ctx.court.adminPublications?.length || 0) > 0) {
      const lines = [`### อุทาหรณ์และแนวคำพิพากษาคดีปกครอง (สำนักงานศาลปกครอง · ACL Library)`];
      for (const r of ctx.court.adminLessons.slice(0, 8)) {
        lines.push(`- [${r['วันที่เผยแพร่']}] **${r['ชื่อเรื่อง/ประเด็นคดีปกครอง']}**`);
      }
      if (ctx.court.adminPublications.length > 0) {
        lines.push(`\n**เอกสารวิชาการและแนวคำวินิจฉัยล่าสุด**`);
        for (const p of ctx.court.adminPublications.slice(0, 4)) {
          lines.push(`- [${p['วันที่เผยแพร่']}] ${p['ชื่อเอกสาร/แนวคำวินิจฉัย']}`);
        }
      }
      sections.push(lines.join('\n'));
    }
  }

  if ((ctx.parliament?.voteEvents?.length || 0) > 0 || (ctx.parliament?.bills?.length || 0) > 0) {
    const lines = [`### รัฐสภา ร่างกฎหมาย และผลลงมติ (WeVis Politigraph)`];
    for (const v of ctx.parliament.voteEvents.slice(0, 5)) {
      lines.push(`- [${v['วันที่ลงมติ']}] **${v['ญัตติ/ร่างกฎหมาย']}** → **${v['ผลการลงมติ']}** (เห็นด้วย ${fmtNum(v['เห็นด้วย'])} / ไม่เห็นด้วย ${fmtNum(v['ไม่เห็นด้วย'])})`);
    }
    if (ctx.parliament.bills.length > 0) {
      lines.push(`\n**ร่างกฎหมายล่าสุด**`);
      for (const b of ctx.parliament.bills.slice(0, 4)) {
        lines.push(`- [${b['วันที่เสนอ']}] ${b['ชื่อร่างกฎหมาย']} (${b['สถานะ']})`);
      }
    }
    sections.push(lines.join('\n'));
  }

  if ((ctx.tourism?.provinceSummary) || (ctx.tourism?.summary77?.length || 0) > 0) {
    const lines = [`### สถิตินักท่องเที่ยวและรายได้ท่องเที่ยว (MOTS · 2568–2569)`];
    if (ctx.tourism.provinceSummary) {
      const p = ctx.tourism.provinceSummary;
      lines.push(`- **${p['จังหวัด']}** (อันดับ ${p['อันดับ']}/77): ปี 2568 ผู้เยี่ยมเยือน **${fmtNum(p['ผู้เยี่ยมเยือน 2568 (คน)'])} คน** · รายได้ **${fmtNum(p['รายได้รวม 2568 (ล้านบาท)'], 2)} ล้านบาท** · เข้าพักเฉลี่ย **${fmtNum(p['อัตราเข้าพักเฉลี่ย 2568 (%)'], 2)}%**`);
      lines.push(`- ปี 2569 (ม.ค.–ก.ย.): ผู้เยี่ยมเยือน **${fmtNum(p['ผู้เยี่ยมเยือน ม.ค.-ก.ย. 2569 (คน)'])} คน** · รายได้ **${fmtNum(p['รายได้ ม.ค.-ก.ย. 2569 (ล้านบาท)'], 2)} ล้านบาท**`);
    } else {
      for (const r of ctx.tourism.summary77.slice(0, 8)) {
        lines.push(`- ${r['อันดับ']}. **${r['จังหวัด']}**: รายได้ปี 2568 **${fmtNum(r['รายได้รวม 2568 (ล้านบาท)'], 2)} ล้านบาท** (${fmtNum(r['ผู้เยี่ยมเยือน 2568 (คน)'])} คน) · ม.ค.–ก.ย. 2569: ${fmtNum(r['รายได้ ม.ค.-ก.ย. 2569 (ล้านบาท)'], 2)} ล้านบาท`);
      }
    }
    sections.push(lines.join('\n'));
  }

  if (intents.includes('finance')) {
    const ds = ctx.search.datasets || [];
    const isAudit = Boolean(ctx.search.isAudit);
    const isCatFallback = Boolean(ctx.search.isCategoryFallback);
    if (isAudit) {
      const lines = [`### ตรวจสอบงบประมาณและการเงิน · ${provinceLabel}`];
      lines.push(
        `- ระบบนี้**ไม่สามารถชี้ว่างบหรือโครงการใด “น่าสงสัย” หรือทุจริต**ได้ เพราะรวบรวมเฉพาะข้อมูลเปิดจากหน่วยงานรัฐ ไม่มีข้อมูลบัญชีรายละเอียดหรือการจัดซื้อจัดจ้างรายสัญญา`
      );
      if (ds.length > 0 && !isCatFallback) {
        lines.push(
          `- แต่พบชุดข้อมูลด้านงบประมาณและรายได้ของ${provinceLabel}ที่เปิดเผยแล้ว **${ds.length} ชุด** ด้านล่าง ใช้ตรวจเทียบตัวเลขต้นทางด้วยตัวเองได้`
        );
      } else if (ds.length > 0 && isCatFallback) {
        lines.push(
          `- ยังไม่พบชุดข้อมูลงบประมาณหรือจัดซื้อจัดจ้างโดยตรงของ${provinceLabel} แต่แสดงชุดข้อมูลหมวดเศรษฐกิจที่ใกล้เคียง **${ds.length} ชุด** ด้านล่าง`
        );
      } else {
        lines.push(
          `- ยังไม่พบชุดข้อมูลงบประมาณหรือการเงินของ${provinceLabel}ในฐานข้อมูลขณะนี้ (หากสลับเป็น **ไทย (${ACTIVE_SLUGS.size} จังหวัด)** จะมีข้อมูลงบประมาณของหลายจังหวัด เช่น พะเยา เชียงใหม่ ลำปาง และน่าน)`
        );
      }
      lines.push(
        `- หากต้องการตรวจสอบจัดซื้อจัดจ้างรายสัญญาหรือความผิดปกติของงบ แนะนำตรวจที่แหล่งทางการโดยตรง ได้แก่ ระบบจัดซื้อจัดจ้างภาครัฐ **e-GP** (` + "`gprocurement.go.th`" + `), ระบบเปิดเผยข้อมูล **ป.ป.ช.** และรายงานตรวจสอบของ **สตง.**`
      );
      sections.push(lines.join('\n'));
    } else if (ds.length === 0) {
      sections.push(
        `### ข้อมูลงบประมาณและการเงิน · ${provinceLabel}\n` +
          `- ยังไม่พบชุดข้อมูลงบประมาณหรือการเงินเปิดเผยของ${provinceLabel}ในระบบขณะนี้\n` +
          `- ลองสลับขอบเขตเป็น **ไทย (${ACTIVE_SLUGS.size} จังหวัด)** เพื่อดูข้อมูลงบประมาณที่มีในจังหวัดอื่น เช่น พะเยา เชียงใหม่ ลำปาง น่าน หรือตรวจข้อมูลจัดซื้อจัดจ้างรายสัญญาได้ที่ระบบ **e-GP** (` + "`gprocurement.go.th`" + `)`
      );
    }
  }

  if (intents.includes('datasets') || (!sections.length && ctx.search.datasets.length > 0)) {
    const ds = ctx.search.datasets || [];
    const tabRows = ctx.search.tabular_records || [];
    if (ds.length > 0) {
      const heading =
        ctx.search.finance && ctx.search.isCategoryFallback
          ? `### ชุดข้อมูลหมวดเศรษฐกิจที่ใกล้เคียง · ${provinceLabel}`
          : ctx.search.finance
            ? `### ชุดข้อมูลงบประมาณและการเงินที่พบ · ${provinceLabel}`
            : `### ชุดข้อมูลที่พบสำหรับ “${ctx.search.query}” · ${provinceLabel}`;
      const lines = [heading];
      for (const item of ds.slice(0, 5)) {
        const prov = effectiveProvince === 'all' ? `${formatProvinceShort(item.province_slug)} · ` : '';
        const org = item.organization || 'หน่วยงานภาครัฐ';
        const fmts = Array.isArray(item.formats) && item.formats.length ? ` [${item.formats.slice(0, 3).join(', ')}]` : '';
        const dt = formatThaiTime(item.source_modified_at || item.updated_at);
        lines.push(`- ${prov}**${item.title}**${fmts} — ${org}${dt ? ` (อัปเดต ${dt})` : ''}`);
      }
      if (tabRows.length > 0) {
        lines.push(`\n**ตัวอย่างข้อมูลแถวตารางที่เกี่ยวข้อง**`);
        for (const row of tabRows.slice(0, 3)) {
          const summary = summarizeRecord(row.record_data) || String(row.row_text || '').slice(0, 120);
          if (summary) lines.push(`- ${summary}`);
        }
      }
      lines.push(`\nกดปุ่มแหล่งอ้างอิงด้านล่างเพื่อเปิดดูไฟล์ดาวน์โหลดและตัวอย่างตารางเต็มได้ทันที`);
      sections.push(lines.join('\n'));
    } else if (intents.includes('datasets') && !intents.includes('finance')) {
      sections.push(
        `### ผลการค้นหาชุดข้อมูล “${ctx.search.query}” · ${provinceLabel}\n` +
          `- ไม่พบชุดข้อมูลที่ตรงกับคำค้นนี้โดยตรง ลองใช้คำสั้นลง เช่น **ข้าว**, **งบประมาณ**, **ขยะ**, **PM2.5**, **เขื่อน**, **ท่องเที่ยว** หรือสลับขอบเขตเป็น “ไทย (${ACTIVE_SLUGS.size} จังหวัด)”`
      );
    }
  }

  if (sections.length === 0) {
    return (
      `### พร้อมช่วยค้นข้อมูลรัฐ · ${provinceLabel}\n` +
      `- สามารถถามเรื่องค่าฝุ่น PM2.5 จุดความร้อนไฟป่า ปริมาณน้ำเขื่อน ระดับน้ำท่า ปริมาณฝน สภาพอากาศ ข่าวราชการ รายงาน Traffy Fondue กทม. หรือค้นหาชุดข้อมูลเปิดและตารางสถิติได้เลย`
    );
  }

  return sections.join('\n\n');
}

// ============================================================
// Mode A: Multi-Key LLM Synthesis (Gemini -> Groq -> Grounded RAG)
// ============================================================

export function parseApiKeys(...rawValues) {
  const out = [];
  const seen = new Set();
  for (const raw of rawValues) {
    if (!raw) continue;
    for (const part of String(raw).split(/[\s,;]+/)) {
      const key = part.trim().replace(/^["']|["']$/g, '');
      if (!key || key.startsWith('$') || seen.has(key)) continue;
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

export function createKeyPool(name) {
  return {
    name,
    cursor: 0,
    cooldowns: new Map(),
  };
}

export function pickPoolKeys(pool, keys, now = Date.now()) {
  if (!Array.isArray(keys) || keys.length === 0) return [];
  const start = pool.cursor % keys.length;
  pool.cursor = (start + 1) % keys.length;

  const ready = [];
  for (let offset = 0; offset < keys.length; offset++) {
    const idx = (start + offset) % keys.length;
    const key = keys[idx];
    const until = pool.cooldowns.get(key) || 0;
    if (until <= now) {
      if (until > 0) pool.cooldowns.delete(key);
      ready.push({ key, slot: idx + 1, total: keys.length });
    }
  }
  return ready;
}

export function markKeyCooldown(pool, key, status, now = Date.now()) {
  let ms = 15_000;
  if (status === 401 || status === 403) ms = 600_000;
  else if (status === 429) ms = 60_000;
  pool.cooldowns.set(key, now + ms);
}

const geminiKeyPool = createKeyPool('gemini');
const groqKeyPool = createKeyPool('groq');

export function getGeminiKeys() {
  return parseApiKeys(
    process.env.GOOGLE_GEMINI_API_KEY,
    process.env.GEMINI_API_KEYS,
    process.env.GEMINI_API_KEY
  );
}

export function getGroqKeys() {
  return parseApiKeys(process.env.GROQ_API_KEY, process.env.GROQ_API_KEYS);
}

export function getLlmProviderSummary() {
  return {
    gemini_keys: getGeminiKeys().length,
    groq_keys: getGroqKeys().length,
  };
}

function buildCompactContextForLlm(scope, intents, ctx) {
  const compact = {
    current_time_th: formatThaiTime(new Date().toISOString()),
    province_scope: scope.provinceLabel,
    province_slug: scope.effectiveProvince,
    unlaunched_province: scope.unlaunchedProvince,
    active_province_names: getActiveProvinces().map((p) => p.name_th),
    intents,
    stats: ctx.stats
      ? {
          datasets_count: ctx.stats.datasets_count,
          resources_count: ctx.stats.resources_count,
          tabular_records_count: ctx.stats.tabular_records_count,
          env_readings_count: ctx.stats.env_readings_count,
          news_count: ctx.stats.news_count,
          last_synced_at: ctx.stats.last_synced_at,
        }
      : null,
  };

  const matchedSet = new Set(scope.matchedActive || []);
  const prioritizeMatched = (rows) => {
    if (matchedSet.size === 0) return rows;
    return [
      ...rows.filter((r) => matchedSet.has(r.province_slug)),
      ...rows.filter((r) => !matchedSet.has(r.province_slug)),
    ];
  };

  if (ctx.env.hotspots.length > 0) {
    compact.hotspots = {
      total_24h: ctx.env.totalHotspots,
      provinces: prioritizeMatched(ctx.env.hotspots).slice(0, 15).map((r) => ({
        province: formatProvinceShort(r.province_slug),
        count_24h: r.primary_value,
        status: r.status_label,
        max_frp_mw: r.metrics?.max_frp_mw ?? null,
        observed_at: r.observed_at,
      })),
    };
  }
  if (ctx.env.air.length > 0) {
    const baseList =
      scope.effectiveProvince === 'all'
        ? prioritizeMatched([
            ...ctx.env.air.filter((r) => matchedSet.has(r.province_slug)),
            ...ctx.env.airTopDistinct,
          ]).filter((r, i, arr) => arr.findIndex((x) => x.id === r.id) === i)
        : ctx.env.air;
    compact.pm25 = {
      total_stations: ctx.env.air.length,
      stations: baseList.slice(0, 15).map((r) => ({
        province: formatProvinceShort(r.province_slug),
        station: r.station_name,
        district: r.district,
        pm25_ug_m3: r.primary_value,
        aqi: r.metrics?.aqi ?? null,
        status: r.status_label,
        observed_at: r.observed_at,
      })),
    };
  }
  if (ctx.env.dams.length > 0) {
    compact.dams = prioritizeMatched(ctx.env.dams).slice(0, 50).map((d) => ({
      province: formatProvinceShort(d.province_slug),
      name: d.station_name,
      storage_pct: d.primary_value,
      storage_mcm: d.metrics?.dam_storage_mcm ?? null,
      basin: d.metrics?.basin ?? null,
      status: d.status_label,
      observed_at: d.observed_at,
    }));
  }
  if (ctx.env.water.length > 0) {
    compact.water_levels = ctx.env.water.slice(0, 8).map((w) => ({
      province: formatProvinceShort(w.province_slug),
      station: w.station_name,
      river: w.metrics?.river ?? null,
      value: w.primary_value,
      unit: w.primary_unit,
      status: w.status_label,
      diff_wl_bank: w.metrics?.diff_wl_bank ?? null,
      diff_wl_bank_text: w.metrics?.diff_wl_bank_text ?? null,
      observed_at: w.observed_at,
    }));
  }
  if (ctx.env.rain.length > 0) {
    compact.rainfall_24h = ctx.env.rain.slice(0, 6).map((r) => ({
      province: formatProvinceShort(r.province_slug),
      station: r.station_name,
      mm: r.primary_value,
      status: r.status_label,
      observed_at: r.observed_at,
    }));
  }
  if (ctx.env.weather.length > 0) {
    compact.weather = ctx.env.weather.slice(0, 8).map((w) => ({
      province: formatProvinceShort(w.province_slug),
      station: w.station_name,
      temp_c: w.primary_value,
      min_temp_c: w.metrics?.min_temp_c ?? null,
      max_temp_c: w.metrics?.max_temp_c ?? null,
      humidity_pct: w.metrics?.relative_humidity_pct ?? null,
      status: w.status_label,
      observed_at: w.observed_at,
    }));
  }
  if ((ctx.earthquakes?.rows?.length || 0) > 0 || (ctx.env.earthquakes?.length || 0) > 0) {
    compact.earthquakes = {
      source: 'กองเฝ้าระวังแผ่นดินไหว กรมอุตุนิยมวิทยา (TMD)',
      total_tracked: ctx.earthquakes?.total || ctx.env.earthquakes?.length || 0,
      province_events: (ctx.earthquakes?.provinceRows || []).slice(0, 6).map((r) => r.record_data),
      recent_events: (ctx.earthquakes?.rows || []).slice(0, 12).map((r) => r.record_data),
      live_telemetry: (ctx.env.earthquakes || []).slice(0, 6).map((r) => ({
        province: formatProvinceShort(r.province_slug),
        origin: r.station_name,
        magnitude: r.primary_value,
        depth_km: r.metrics?.depth_km ?? null,
        status: r.status_label,
        in_thailand: r.metrics?.in_thailand ?? null,
        observed_at: r.observed_at,
        link: r.metrics?.link ?? null,
      })),
    };
  }
  if (ctx.traffy.rows.length > 0 || ctx.traffy.provinceStat || (ctx.traffy.topProvinces?.length || 0) > 0) {
    compact.traffy = {
      province_stat: ctx.traffy.provinceStat || null,
      top_provinces_77: (ctx.traffy.topProvinces || []).slice(0, 15),
      live_feed_label: ctx.traffy.liveLabel || null,
      total_synced: ctx.traffy.total,
      filtered_by: ctx.traffy.filteredBy,
      by_category: ctx.traffy.byCategory,
      by_status: ctx.traffy.byStatus,
      latest_tickets: ctx.traffy.rows.slice(0, 10).map((r) => r.record_data),
    };
  }
  if (ctx.districts.rows.length > 0) {
    compact.districts = {
      dataset_id: ctx.districts.datasetId,
      total: ctx.districts.total,
      rows: ctx.districts.rows.slice(0, 50).map((r) => r.record_data),
    };
  }
  if (ctx.news.length > 0) {
    compact.news = ctx.news.slice(0, 6).map((n) => ({
      province: formatProvinceShort(n.province_slug),
      title: n.title,
      agency: n.agency,
      published_at: n.published_at,
      url: n.url,
    }));
  }
  if (ctx.search.datasets.length > 0) {
    compact.datasets = ctx.search.datasets.slice(0, 6).map((d) => ({
      id: d.id,
      province: formatProvinceShort(d.province_slug),
      title: d.title,
      organization: d.organization,
      formats: d.formats,
      updated_at: d.source_modified_at || d.updated_at,
      description: String(d.description || '').slice(0, 180),
    }));
  }
  if (ctx.search.tabular_records.length > 0) {
    compact.tabular_samples = ctx.search.tabular_records.slice(0, 6).map((r) => ({
      dataset_id: r.dataset_id,
      data: r.record_data,
    }));
  }
  const ov = ctx.oversight;
  if (ov) {
    if ((ov.saoReports?.length || 0) > 0 || (ov.saoEntitiesTotal || 0) > 0) {
      compact.sao_oversight = {
        audited_entities_total: ov.saoEntitiesTotal || 0,
        audited_entities_sample: (ov.saoEntities || []).slice(0, 10).map((r) => r.record_data),
        audit_reports_total: ov.saoReportsTotal || 0,
        audit_reports: (ov.saoReports || []).slice(0, 8).map((r) => r.record_data),
      };
    }
    if ((ov.naccItems?.length || 0) > 0) {
      compact.nacc_oversight = {
        total: ov.naccTotal || 0,
        items: (ov.naccItems || []).slice(0, 8).map((r) => r.record_data),
        legal_note: 'การชี้มูลของ ป.ป.ช. ยังไม่ถือเป็นที่สุด ผู้ถูกกล่าวหายังเป็นผู้บริสุทธิ์จนกว่าศาลจะมีคำพิพากษาถึงที่สุด',
      };
    }
    if ((ov.crossNews?.length || 0) > 0 || (ov.crossDatasets?.length || 0) > 0) {
      compact.cross_province_oversight = {
        datasets: (ov.crossDatasets || []).slice(0, 6).map((d) => ({
          province: formatProvinceShort(d.province_slug),
          title: d.title,
          organization: d.organization,
        })),
        recent_items: (ov.crossNews || []).slice(0, 10).map((n) => ({
          province: formatProvinceShort(n.province_slug),
          title: n.title,
          agency: n.agency,
          published_at: n.published_at,
        })),
      };
    }
  }
  if ((ctx.nationalBudget?.ministries?.length || 0) > 0) {
    compact.national_budget = {
      source: 'WeVis Thailand Open Budget / สำนักงบประมาณ (พ.ศ. 2568–2570)',
      total_fy2570_note: 'รวมวงเงิน พ.ร.บ. งบประมาณฯ ปี 2570 = 3,788,000 ล้านบาท (3.788 ล้านล้านบาท)',
      ministries: ctx.nationalBudget.ministries.slice(0, 33),
      top_agencies: (ctx.nationalBudget.agencies || []).slice(0, 10),
      top_items: (ctx.nationalBudget.topItems || []).slice(0, 10),
      selected_province_explicit_budget: ctx.nationalBudget.selectedProvinceRow || null,
      provinces_top: (ctx.nationalBudget.provinces || []).slice(0, 15),
    };
  }
  if ((ctx.bmaProcurement?.agencies?.length || 0) > 0) {
    compact.bma_procurement = {
      source: 'กรุงเทพมหานคร / Open Contracting Partnership (Publication 158, CC BY 4.0)',
      agencies_top: ctx.bmaProcurement.agencies.slice(0, 12),
      suppliers_top: (ctx.bmaProcurement.suppliers || []).slice(0, 10),
      contracts_top: (ctx.bmaProcurement.contracts || []).slice(0, 10),
    };
  }
  const egp = ctx.egpProcurement || {};
  if (
    egp.provinceSummary ||
    (egp.provinces77?.length || 0) > 0 ||
    (egp.provinceContracts?.length || 0) > 0 ||
    (egp.singleBidder?.length || 0) > 0
  ) {
    compact.cgd_egp_procurement = {
      source: 'กรมบัญชีกลาง e-GP Open Data Batch ตุลาคม 2569 · 199,083 สัญญา · 77 จังหวัด · 79,243.25 ล้านบาท',
      national_totals_oct_2569: {
        unique_projects: 197502,
        valid_contracts: 199083,
        total_budget_million_thb: 83447.26,
        total_contract_million_thb: 79243.25,
        ebidding_contracts: 5649,
        ebidding_million_thb: 35591.39,
        direct_contracts: 192298,
        single_bidder_ebidding_projects: 1094,
        single_bidder_ebidding_million_thb: 7896.98,
      },
      province_summary: egp.provinceSummary || null,
      provinces_77_top: (egp.provinces77 || []).slice(0, 15),
      top_agencies: (egp.topAgencies || []).slice(0, 10),
      top_contractors: (egp.topContractors || []).slice(0, 10),
      top_contracts: (egp.topContracts || []).slice(0, 10),
      province_contracts: (egp.provinceContracts || []).slice(0, 12),
      province_agencies_and_contractors: (egp.provinceAgenciesAndContractors || []).slice(0, 16),
      single_bidder_ebidding_top: (egp.singleBidder || []).slice(0, 10),
      single_bidder_note:
        'single_bidder_ebidding เป็นตัวชี้วัดเชิงสถิติด้านจำนวนผู้ยื่นเสนอราคาเท่านั้น มิได้หมายความหรือกล่าวหาว่ามีการทุจริตหรือผิดกฎหมาย',
    };
  }
  if ((ctx.law?.catA2026?.length || 0) > 0 || (ctx.law?.latestNotices?.length || 0) > 0) {
    compact.open_law = {
      source: 'Open Law Data Thailand (สลค. ราชกิจจานุเบกษา 2569 + กฤษฎีกา 2568, CC BY 4.0)',
      ratchakitcha_2026_cat_a: (ctx.law.catA2026 || []).slice(0, 12),
      ratchakitcha_latest_notices: (ctx.law.latestNotices || []).slice(0, 10),
      krisdika_2025_laws: (ctx.law.krisdika2025 || []).slice(0, 10),
    };
  }
  if (
    (ctx.court?.yearlyStats?.length || 0) > 0 ||
    (ctx.court?.topSections?.length || 0) > 0 ||
    (ctx.court?.justices?.length || 0) > 0
  ) {
    compact.constitutional_court = {
      source: 'สำนักงานศาลรัฐธรรมนูญ Open Data (opendata.constitutionalcourt.or.th)',
      yearly_stats: (ctx.court.yearlyStats || []).slice(0, 10),
      constitution_sections: (ctx.court.topSections || []).slice(0, 12),
      justices: (ctx.court.justices || []).slice(0, 12),
      case_duration: (ctx.court.durations || []).slice(0, 9),
      official_portals: (ctx.court.catalog || []).slice(0, 8),
    };
  }
  if (
    (ctx.court?.cojCorruption?.length || 0) > 0 ||
    (ctx.court?.cojMoneyLaundering?.length || 0) > 0 ||
    (ctx.court?.cojSecurity?.length || 0) > 0
  ) {
    compact.courts_of_justice = {
      source: 'สำนักงานศาลยุติธรรม COJ Open Data (opendata.coj.go.th)',
      corruption_cases: (ctx.court.cojCorruption || []).slice(0, 15),
      money_laundering_and_assets: (ctx.court.cojMoneyLaundering || []).slice(0, 35),
      security_and_terrorism: (ctx.court.cojSecurity || []).slice(0, 15),
    };
  }
  if ((ctx.court?.supremeLandmark?.length || 0) > 0 || (ctx.court?.supremeCriminal?.length || 0) > 0) {
    compact.supreme_court = {
      source: 'ศาลฎีกา / ThaiLawOnline (CC BY 4.0) & TSCC Academic Corpus',
      landmark_decisions: (ctx.court.supremeLandmark || []).slice(0, 15),
      criminal_corpus_tscc: (ctx.court.supremeCriminal || []).slice(0, 10),
    };
  }
  if ((ctx.court?.adminLessons?.length || 0) > 0 || (ctx.court?.adminPublications?.length || 0) > 0) {
    compact.administrative_court = {
      source: 'สำนักงานศาลปกครอง (ACL Library — aclib.admincourt.go.th)',
      case_lessons: (ctx.court.adminLessons || []).slice(0, 15),
      publications: (ctx.court.adminPublications || []).slice(0, 8),
    };
  }
  if (
    compact.constitutional_court ||
    compact.courts_of_justice ||
    compact.supreme_court ||
    compact.administrative_court
  ) {
    compact.courts_coverage_note =
      'เชื่อมต่อข้อมูลครบทั้ง 3 ระบบศาลพลเรือนไทยแล้ว (ศาลรัฐธรรมนูญ, ศาลยุติธรรม/ศาลฎีกา, ศาลปกครอง); มีเพียงศาลทหารที่ไม่มี Open Data API สาธารณะ';
  }
  if ((ctx.parliament?.voteEvents?.length || 0) > 0 || (ctx.parliament?.bills?.length || 0) > 0) {
    compact.parliament = {
      source: 'WeVis Politigraph Open GraphQL API',
      vote_events: (ctx.parliament.voteEvents || []).slice(0, 12),
      bills: (ctx.parliament.bills || []).slice(0, 12),
      organizations: (ctx.parliament.organizations || []).slice(0, 15),
    };
  }
  if (ctx.tourism?.provinceSummary || (ctx.tourism?.summary77?.length || 0) > 0) {
    compact.mots_tourism = {
      source: 'กระทรวงการท่องเที่ยวและกีฬา (MOTS · 2562–ก.ย. 2569)',
      province_summary: ctx.tourism.provinceSummary || null,
      province_series_20rows: (ctx.tourism.provinceMonthly || []).slice(0, 20),
      top_provinces_77: (ctx.tourism.summary77 || []).slice(0, 15),
    };
  }
  if (ctx.search.isAudit) {
    compact.finance_audit_note = {
      can_detect_fraud_or_suspicious: false,
      official_audit_sources: ['e-GP (gprocurement.go.th)', 'ป.ป.ช. (nacc.go.th)', 'สตง. (audit.go.th)'],
    };
  }

  return compact;
}

function buildLlmSystemPrompt() {
  return (
    `คุณคือผู้ช่วย AI ของศูนย์ข้อมูลเปิดภาครัฐไทย (ครอบคลุมครบทั้ง ${ACTIVE_SLUGS.size} จังหวัดทั่วประเทศไทย) พร้อมข้อมูล 928 อำเภอ/เขต (DOPA), จัดซื้อจัดจ้างภาครัฐ e-GP 77 จังหวัด (กรมบัญชีกลาง ต.ค. 2569: 199,083 สัญญา), งบประมาณแผ่นดิน พ.ศ. 2568–2570 (WeVis Open Budget), จัดซื้อจัดจ้าง กทม. (OCDS Publication 158), ราชกิจจานุเบกษา 2569/กฤษฎีกา 2568 (Open Law Data Thailand), รัฐสภา/ผลลงมติ (WeVis Politigraph), ข้อมูล 3 ระบบศาลไทย (ศาลรัฐธรรมนูญ + ศาลยุติธรรม COJ/ศาลฎีกา + ศาลปกครอง), สถิติท่องเที่ยว 77 จังหวัด (MOTS 2562–2569), รายงานแผ่นดินไหว TMD และ Traffy Fondue\n` +
    'กติกาสำคัญ:\n' +
    '1. ตอบเป็นภาษาไทยที่กระชับ เป็นธรรมชาติ อ่านง่าย ใช้หัวข้อ ### และรายการ - กับตัวหนา **ตัวเลขสำคัญ** (ห้ามใช้ตาราง Markdown เพราะหน้าจอมือถือแสดงเป็นหัวข้อและรายการ)\n' +
    '2. ใช้เฉพาะข้อเท็จจริง ตัวเลข ชื่อสถานี ชื่อชุดข้อมูล ชื่อหน่วยงาน และเวลาจาก CONTEXT ที่ให้มาเท่านั้น ห้ามเดาหรือแต่งข้อมูลขึ้นเองเด็ดขาด\n' +
    '3. หากข้อมูลเป็นจังหวัดที่ยังไม่เปิด (unlaunched_province) หรือไม่มีข้อมูลนั้นใน CONTEXT ให้แจ้งตรงๆ อย่างสุภาพ พร้อมแนะนำจังหวัดหรือหัวข้อที่มีข้อมูลในระบบ\n' +
    '4. ระบุหน่วยและวันเวลาอ้างอิงให้ชัดเจนเมื่อกล่าวถึงค่าตรวจวัดหรืองบประมาณ\n' +
    '5. หากผู้ใช้ถามเรื่องงบที่น่าสงสัย ทุจริต ป.ป.ช. สตง. หรือ e-bidding ผู้เสนอราคารายเดียว ให้ชี้แจงว่าระบบไม่ได้ตัดสินความผิดเอง สำหรับ single_bidder_ebidding (ผู้เสนอราคารายเดียว) จาก cgd_egp_procurement ให้ระบุชัดเจนว่าเป็นเพียงตัวชี้วัดระดับการแข่งขันเชิงสถิติจากข้อมูลเปิดกรมบัญชีกลาง ไม่ใช่ข้อกล่าวหาหรือหลักฐานการทุจริต และหากมีข้อมูลจริงจาก sao_oversight หรือ nacc_oversight ให้สรุปประเด็นสำคัญอย่างตรงไปตรงมาพร้อมหมายเหตุทางกฎหมายว่าการชี้มูลของ ป.ป.ช. ยังไม่ถือเป็นที่สุดจนกว่าศาลจะมีคำพิพากษาถึงที่สุด และแนะนำแหล่งทางการ (e-GP, ป.ป.ช., สตง.) เพิ่มเติม\n' +
    '6. หากมีชุดข้อมูลใน CONTEXT ให้แนะนำสั้นๆ ท้ายคำตอบว่าสามารถกดปุ่มแหล่งอ้างอิงด้านล่างเพื่อเปิดดูตารางและไฟล์ดาวน์โหลดได้'
  );
}

function buildLlmUserPrompt(message, scope, intents, ctx) {
  const contextJson = JSON.stringify(buildCompactContextForLlm(scope, intents, ctx));
  return `CONTEXT (ข้อมูลจริงจากฐานข้อมูลกลาง):\n${contextJson}\n\nคำถามผู้ใช้:\n${message}`;
}

class LlmProviderError extends Error {
  constructor(message, { status = 0, retryableKey = true } = {}) {
    super(message);
    this.status = status;
    this.retryableKey = retryableKey;
  }
}

async function synthesizeWithGeminiKey(apiKey, systemPrompt, history, userPrompt, timeoutMs) {
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const contents = [];
  const safeHistory = Array.isArray(history) ? history.slice(-6) : [];
  for (const turn of safeHistory) {
    const role = turn?.role === 'assistant' || turn?.role === 'model' ? 'model' : 'user';
    const text = String(turn?.content || '').trim().slice(0, 600);
    if (!text) continue;
    contents.push({ role, parts: [{ text }] });
  }
  contents.push({ role: 'user', parts: [{ text: userPrompt }] });

  const generationConfig = {
    temperature: 0.2,
    maxOutputTokens: 1200,
  };
  if (model.startsWith('gemini-2.5')) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const isInvalidKey = res.status === 400 && /API_KEY_INVALID|API key not valid/i.test(errText);
    const effectiveStatus = isInvalidKey ? 401 : res.status;
    throw new LlmProviderError(`Gemini HTTP ${effectiveStatus}`, {
      status: effectiveStatus,
      retryableKey: effectiveStatus !== 400,
    });
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts
    ?.filter((p) => !p?.thought)
    .map((p) => p?.text || '')
    .join('')
    .trim();
  if (!text) {
    throw new LlmProviderError('Gemini returned empty text', { status: 502, retryableKey: true });
  }
  return text;
}

async function synthesizeWithGroqKey(apiKey, systemPrompt, history, userPrompt, timeoutMs) {
  const model = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
  const messages = [{ role: 'system', content: systemPrompt }];
  const safeHistory = Array.isArray(history) ? history.slice(-6) : [];
  for (const turn of safeHistory) {
    const role = turn?.role === 'assistant' || turn?.role === 'model' ? 'assistant' : 'user';
    const text = String(turn?.content || '').trim().slice(0, 600);
    if (!text) continue;
    messages.push({ role, content: text });
  }
  messages.push({ role: 'user', content: userPrompt });

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.2,
      max_tokens: 1200,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const effectiveStatus = res.status;
    throw new LlmProviderError(`Groq HTTP ${effectiveStatus}`, {
      status: effectiveStatus,
      retryableKey: effectiveStatus !== 400,
    });
  }

  const data = await res.json();
  const text = String(data?.choices?.[0]?.message?.content || '').trim();
  if (!text) {
    throw new LlmProviderError('Groq returned empty text', { status: 502, retryableKey: true });
  }
  return text;
}

async function tryProviderPool({ pool, keys, invoke, deadline }) {
  const candidates = pickPoolKeys(pool, keys);
  for (const { key, slot, total } of candidates) {
    const remaining = deadline - Date.now();
    if (remaining < 1500) break;
    const timeoutMs = Math.min(10_000, remaining);
    try {
      return await invoke(key, timeoutMs);
    } catch (err) {
      const status = err instanceof LlmProviderError ? err.status : 0;
      const retryableKey = err instanceof LlmProviderError ? err.retryableKey : true;
      markKeyCooldown(pool, key, status);
      const reason = status ? `HTTP ${status}` : err?.name || 'network_error';
      console.warn(`[ask-ai] ${pool.name} key #${slot}/${total} failed (${reason})`);
      if (!retryableKey) break;
    }
  }
  return '';
}

async function synthesizeWithLlmProviders(message, history, scope, intents, ctx) {
  const geminiKeys = getGeminiKeys();
  const groqKeys = getGroqKeys();
  if (geminiKeys.length === 0 && groqKeys.length === 0) {
    return { answer: '', mode: 'grounded_rag' };
  }

  const systemPrompt = buildLlmSystemPrompt();
  const userPrompt = buildLlmUserPrompt(message, scope, intents, ctx);
  const deadline = Date.now() + 18_000;

  if (geminiKeys.length > 0) {
    const geminiAnswer = await tryProviderPool({
      pool: geminiKeyPool,
      keys: geminiKeys,
      deadline,
      invoke: (key, timeoutMs) =>
        synthesizeWithGeminiKey(key, systemPrompt, history, userPrompt, timeoutMs),
    });
    if (geminiAnswer) return { answer: geminiAnswer, mode: 'gemini' };
  }

  if (groqKeys.length > 0) {
    const groqAnswer = await tryProviderPool({
      pool: groqKeyPool,
      keys: groqKeys,
      deadline,
      invoke: (key, timeoutMs) =>
        synthesizeWithGroqKey(key, systemPrompt, history, userPrompt, timeoutMs),
    });
    if (groqAnswer) return { answer: groqAnswer, mode: 'groq' };
  }

  return { answer: '', mode: 'grounded_rag' };
}

// ============================================================
// Public Entry Point
// ============================================================

export async function askGovDataAssistant({ message, province = 'all', history = [] } = {}) {
  const cleanMessage = String(message || '').trim();
  const scope = resolveProvinceScope(cleanMessage, province);
  const intents = detectIntents(cleanMessage);

  const ctx = scope.unlaunchedProvince
    ? {
        stats: null,
        provinces: [],
        env: { air: [], airTopDistinct: [], hotspots: [], totalHotspots: 0, dams: [], water: [], rain: [], weather: [], earthquakes: [], rawCount: 0 },
        earthquakes: { datasetId: '', rows: [], provinceRows: [], total: 0 },
        traffy: { liveDatasetId: '', liveLabel: '', liveUrl: '', rows: [], total: 0, filteredBy: '', byCategory: {}, byStatus: {}, nationalStatsDatasetId: '', provinceStat: null, topProvinces: [], nationalStatsTotal: 0 },
        districts: { datasetId: '', rows: [], total: 0 },
        nationalBudget: { ministries: [], agencies: [], topItems: [], provinces: [], selectedProvinceRow: null },
        bmaProcurement: { agencies: [], suppliers: [], contracts: [] },
        egpProcurement: { provinces77: [], provinceSummary: null, topAgencies: [], topContractors: [], topContracts: [], singleBidder: [], provinceContracts: [], provinceAgenciesAndContractors: [] },
        law: { catA2026: [], latestNotices: [], krisdika2025: [] },
        court: {
          yearlyStats: [],
          topSections: [],
          justices: [],
          durations: [],
          catalog: [],
          cojCorruption: [],
          cojMoneyLaundering: [],
          cojSecurity: [],
          supremeLandmark: [],
          supremeCriminal: [],
          adminLessons: [],
          adminPublications: [],
        },
        parliament: { bills: [], voteEvents: [], organizations: [] },
        tourism: { summary77: [], provinceSummary: null, provinceMonthly: [] },
        news: [],
        oversight: { saoReports: [], saoReportsTotal: 0, saoReportsDatasetId: '', saoEntities: [], saoEntitiesTotal: 0, saoEntitiesDatasetId: '', naccItems: [], naccTotal: 0, naccDatasetId: '', crossDatasets: [], crossNews: [] },
        search: { query: '', finance: false, isAudit: false, isCategoryFallback: false, fallbackKeyword: '', datasets: [], tabular_records: [], news: [] },
      }
    : await retrieveContext(cleanMessage, scope, intents);

  const citations = scope.unlaunchedProvince ? [] : buildCitations(scope, intents, ctx);
  const followUps = buildFollowUps(scope, intents);

  let { answer, mode } = await synthesizeWithLlmProviders(cleanMessage, history, scope, intents, ctx);

  if (!answer) {
    answer = synthesizeGroundedThai(cleanMessage, scope, intents, ctx);
    mode = 'grounded_rag';
  }

  return {
    answer,
    province_used: scope.effectiveProvince,
    province_label: scope.provinceLabel,
    intents,
    mode,
    citations,
    follow_ups: followUps,
    generated_at: new Date().toISOString(),
  };
}
