import { PROVINCES, getProvince, getActiveProvinces } from '../../connectors/provinces.mjs';

// ============================================================
// Province Scope Resolution
// ============================================================

export const ACTIVE_PROVINCE_MATCHERS = [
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

export const ACTIVE_SLUGS = new Set(getActiveProvinces().map((p) => p.slug));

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

