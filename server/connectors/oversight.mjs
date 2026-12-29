import crypto from 'node:crypto';
import { getProvince } from './provinces.mjs';
import { httpGetJson, httpGetText, stripHtml, decodeHtmlEntities } from '../lib/http.mjs';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

/**
 * Official State Audit Office (สตง.) provincial & regional WordPress portals
 * covering all 77 active provinces (17 North + 19 Central incl. Bangkok + 20 Isan + 7 East + 14 South).
 */
export const SAO_PROVINCE_PORTALS = {
  nan: { subdomain: 'nan', region: 'rao9', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดน่าน' },
  chiangmai: { subdomain: 'cmi', region: 'rao8', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดเชียงใหม่' },
  chiangrai: { subdomain: 'cri', region: 'rao8', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดเชียงราย' },
  lampang: { subdomain: 'lpa', region: 'rao9', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดลำปาง' },
  lamphun: { subdomain: 'lpn', region: 'rao8', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดลำพูน' },
  phrae: { subdomain: 'pre', region: 'rao9', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดแพร่' },
  phayao: { subdomain: 'pyo', region: 'rao9', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดพะเยา' },
  maehongson: { subdomain: 'msn', region: 'rao8', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดแม่ฮ่องสอน' },
  uttaradit: { subdomain: 'utt', region: 'rao9', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดอุตรดิตถ์' },
  phitsanulok: { subdomain: 'plk', region: 'rao10', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดพิษณุโลก' },
  sukhothai: { subdomain: 'sti', region: 'rao10', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดสุโขทัย' },
  tak: { subdomain: 'tak', region: 'rao10', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดตาก' },
  phetchabun: { subdomain: 'pnb', region: 'rao10', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดเพชรบูรณ์' },
  nakhonsawan: { subdomain: 'nsn', region: 'rao11', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดนครสวรรค์' },
  kamphaengphet: { subdomain: 'kpt', region: 'rao11', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดกำแพงเพชร' },
  phichit: { subdomain: 'pck', region: 'rao11', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดพิจิตร' },
  uthaithani: { subdomain: 'uti', region: 'rao11', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดอุทัยธานี' },
  bangkok: { subdomain: null, region: 'central', officeTh: 'สำนักงานการตรวจเงินแผ่นดิน (ส่วนกลาง)' },
  // Central Thailand (18 new provinces)
  samutprakan: { subdomain: 'spk', region: 'rao3', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดสมุทรปราการ' },
  nonthaburi: { subdomain: 'nbi', region: 'rao3', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดนนทบุรี' },
  pathumthani: { subdomain: 'pte', region: 'rao3', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดปทุมธานี' },
  ayutthaya: { subdomain: 'aya', region: 'rao1', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดพระนครศรีอยุธยา' },
  angthong: { subdomain: 'atg', region: 'rao1', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดอ่างทอง' },
  lopburi: { subdomain: 'lri', region: 'rao1', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดลพบุรี' },
  singburi: { subdomain: 'sbr', region: 'rao11', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดสิงห์บุรี' },
  chainat: { subdomain: 'cnt', region: 'rao11', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดชัยนาท' },
  saraburi: { subdomain: 'sri', region: 'rao1', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดสระบุรี' },
  nakhonnayok: { subdomain: 'nyk', region: 'rao1', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดนครนายก' },
  ratchaburi: { subdomain: 'rbr', region: 'rao12', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดราชบุรี' },
  kanchanaburi: { subdomain: 'kri', region: 'rao12', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดกาญจนบุรี' },
  suphanburi: { subdomain: 'spb', region: 'rao3', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดสุพรรณบุรี' },
  nakhonpathom: { subdomain: 'npt', region: 'rao3', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดนครปฐม' },
  samutsakhon: { subdomain: 'skn', region: 'rao3', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดสมุทรสาคร' },
  samutsongkhram: { subdomain: 'skm', region: 'rao12', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดสมุทรสงคราม' },
  phetchaburi: { subdomain: 'pbi', region: 'rao12', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดเพชรบุรี' },
  prachuapkhirikhan: { subdomain: 'pkn', region: 'rao12', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดประจวบคีรีขันธ์' },
  // Northeastern Thailand / Isan (20 provinces)
  nakhonratchasima: { subdomain: 'nma', region: 'rao4', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดนครราชสีมา' },
  buriram: { subdomain: 'brm', region: 'rao4', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดบุรีรัมย์' },
  surin: { subdomain: 'srn', region: 'rao4', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดสุรินทร์' },
  sisaket: { subdomain: 'ssk', region: 'rao5', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดศรีสะเกษ' },
  ubonratchathani: { subdomain: 'ubn', region: 'rao5', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดอุบลราชธานี' },
  yasothon: { subdomain: 'yst', region: 'rao5', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดยโสธร' },
  chaiyaphum: { subdomain: 'cpm', region: 'rao4', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดชัยภูมิ' },
  amnatcharoen: { subdomain: 'acr', region: 'rao5', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดอำนาจเจริญ' },
  buengkan: { subdomain: 'bkn', region: 'rao6', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดบึงกาฬ' },
  nongbualamphu: { subdomain: 'nbp', region: 'rao6', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดหนองบัวลำภู' },
  khonkaen: { subdomain: 'khk', region: 'rao7', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดขอนแก่น' },
  udonthani: { subdomain: 'udn', region: 'rao6', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดอุดรธานี' },
  loei: { subdomain: 'lei', region: 'rao6', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดเลย' },
  nongkhai: { subdomain: 'nki', region: 'rao6', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดหนองคาย' },
  mahasarakham: { subdomain: 'mkm', region: 'rao7', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดมหาสารคาม' },
  roiet: { subdomain: 'ret', region: 'rao7', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดร้อยเอ็ด' },
  kalasin: { subdomain: 'ksn', region: 'rao7', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดกาฬสินธุ์' },
  sakonnakhon: { subdomain: 'snk', region: 'rao6', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดสกลนคร' },
  nakhonphanom: { subdomain: 'npm', region: 'rao5', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดนครพนม' },
  mukdahan: { subdomain: 'mdh', region: 'rao5', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดมุกดาหาร' },
  // Eastern Thailand (7 provinces)
  chonburi: { subdomain: 'cbi', region: 'rao2', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดชลบุรี' },
  rayong: { subdomain: 'ryg', region: 'rao2', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดระยอง' },
  chanthaburi: { subdomain: 'cti', region: 'rao2', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดจันทบุรี' },
  trat: { subdomain: 'trt', region: 'rao2', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดตราด' },
  chachoengsao: { subdomain: 'cco', region: 'rao2', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดฉะเชิงเทรา' },
  prachinburi: { subdomain: 'pri', region: 'rao1', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดปราจีนบุรี' },
  sakaeo: { subdomain: 'skw', region: 'rao2', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดสระแก้ว' },
  // Southern Thailand (14 provinces)
  nakhonsithammarat: { subdomain: 'nrt', region: 'rao14', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดนครศรีธรรมราช' },
  krabi: { subdomain: 'kbi', region: 'rao14', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดกระบี่' },
  phangnga: { subdomain: 'pna', region: 'rao13', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดพังงา' },
  phuket: { subdomain: 'pkt', region: 'rao13', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดภูเก็ต' },
  suratthani: { subdomain: 'sre', region: 'rao13', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดสุราษฎร์ธานี' },
  ranong: { subdomain: 'rng', region: 'rao13', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดระนอง' },
  chumphon: { subdomain: 'cpn', region: 'rao13', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดชุมพร' },
  songkhla: { subdomain: 'ska', region: 'rao15', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดสงขลา' },
  satun: { subdomain: 'stn', region: 'rao15', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดสตูล' },
  trang: { subdomain: 'trg', region: 'rao14', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดตรัง' },
  phatthalung: { subdomain: 'plg', region: 'rao14', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดพัทลุง' },
  pattani: { subdomain: 'ptn', region: 'rao15', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดปัตตานี' },
  yala: { subdomain: 'yla', region: 'rao15', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดยะลา' },
  narathiwat: { subdomain: 'nwt', region: 'rao15', officeTh: 'สำนักตรวจเงินแผ่นดินจังหวัดนราธิวาส' },
};

const SAO_REGIONAL_PORTALS = {
  rao1: {
    subdomain: 'rao1',
    officeTh: 'สำนักงานการตรวจเงินแผ่นดินภูมิภาคที่ 1 (พระนครศรีอยุธยา)',
    provinces: ['ayutthaya', 'angthong', 'lopburi', 'saraburi', 'nakhonnayok', 'prachinburi'],
  },
  rao2: {
    subdomain: 'rao2',
    officeTh: 'สำนักงานการตรวจเงินแผ่นดินภูมิภาคที่ 2 (ชลบุรี)',
    provinces: ['chonburi', 'chachoengsao', 'rayong', 'chanthaburi', 'trat', 'sakaeo'],
  },
  rao3: {
    subdomain: 'rao3',
    officeTh: 'สำนักงานการตรวจเงินแผ่นดินภูมิภาคที่ 3 (นครปฐม)',
    provinces: ['nakhonpathom', 'nonthaburi', 'pathumthani', 'samutprakan', 'samutsakhon', 'suphanburi'],
  },
  rao4: {
    subdomain: 'rao4',
    officeTh: 'สำนักงานการตรวจเงินแผ่นดินภูมิภาคที่ 4 (นครราชสีมา)',
    provinces: ['nakhonratchasima', 'buriram', 'surin', 'chaiyaphum'],
  },
  rao5: {
    subdomain: 'rao5',
    officeTh: 'สำนักงานการตรวจเงินแผ่นดินภูมิภาคที่ 5 (อุบลราชธานี)',
    provinces: ['ubonratchathani', 'sisaket', 'yasothon', 'amnatcharoen', 'mukdahan', 'nakhonphanom'],
  },
  rao6: {
    subdomain: 'rao6',
    officeTh: 'สำนักงานการตรวจเงินแผ่นดินภูมิภาคที่ 6 (อุดรธานี)',
    provinces: ['udonthani', 'nongbualamphu', 'sakonnakhon', 'nongkhai', 'buengkan', 'loei'],
  },
  rao7: {
    subdomain: 'rao7',
    officeTh: 'สำนักงานการตรวจเงินแผ่นดินภูมิภาคที่ 7 (ขอนแก่น)',
    provinces: ['khonkaen', 'mahasarakham', 'roiet', 'kalasin'],
  },
  rao8: {
    subdomain: 'rao8',
    officeTh: 'สำนักงานการตรวจเงินแผ่นดินภูมิภาคที่ 8 (เชียงใหม่)',
    provinces: ['chiangmai', 'chiangrai', 'lamphun', 'maehongson'],
  },
  rao9: {
    subdomain: 'rao9',
    officeTh: 'สำนักงานการตรวจเงินแผ่นดินภูมิภาคที่ 9 (ลำปาง)',
    provinces: ['lampang', 'phrae', 'nan', 'phayao', 'uttaradit'],
  },
  rao10: {
    subdomain: 'rao10',
    officeTh: 'สำนักงานการตรวจเงินแผ่นดินภูมิภาคที่ 10 (พิษณุโลก)',
    provinces: ['phitsanulok', 'sukhothai', 'tak', 'phetchabun'],
  },
  rao11: {
    subdomain: 'rao11',
    officeTh: 'สำนักงานการตรวจเงินแผ่นดินภูมิภาคที่ 11 (นครสวรรค์)',
    provinces: ['nakhonsawan', 'kamphaengphet', 'phichit', 'uthaithani', 'chainat', 'singburi'],
  },
  rao12: {
    subdomain: 'rao12',
    officeTh: 'สำนักงานการตรวจเงินแผ่นดินภูมิภาคที่ 12 (เพชรบุรี)',
    provinces: ['phetchaburi', 'prachuapkhirikhan', 'ratchaburi', 'kanchanaburi', 'samutsongkhram'],
  },
  rao13: {
    subdomain: 'rao13',
    officeTh: 'สำนักงานการตรวจเงินแผ่นดินภูมิภาคที่ 13 (สุราษฎร์ธานี)',
    provinces: ['suratthani', 'phangnga', 'phuket', 'ranong', 'chumphon'],
  },
  rao14: {
    subdomain: 'rao14',
    officeTh: 'สำนักงานการตรวจเงินแผ่นดินภูมิภาคที่ 14 (นครศรีธรรมราช)',
    provinces: ['nakhonsithammarat', 'krabi', 'trang', 'phatthalung'],
  },
  rao15: {
    subdomain: 'rao15',
    officeTh: 'สำนักงานการตรวจเงินแผ่นดินภูมิภาคที่ 15 (สงขลา)',
    provinces: ['songkhla', 'satun', 'pattani', 'yala', 'narathiwat'],
  },
};

const PROVINCE_MATCH_RULES = [
  { slug: 'bangkok', re: /กรุงเทพมหานคร|กรุงเทพฯ|กรุงเทพ|กทม\.?/ },
  { slug: 'chiangmai', re: /เชียงใหม่/ },
  { slug: 'chiangrai', re: /เชียงราย/ },
  { slug: 'lampang', re: /ลำปาง/ },
  { slug: 'lamphun', re: /ลำพูน/ },
  { slug: 'phrae', re: /จังหวัดแพร่|จ\.แพร่|เมืองแพร่|อบจ\.แพร่|สตจ\.แพร่|ป\.ป\.ช\.แพร่|(?<!เผย|การ|ที่|มี|จะ|ให้|ถูก|ออก)แพร่(?!ระบาด|กระจาย|หลาย|ภาพ|เชื้อ|พันธุ์|สะพัด|ข่าว|ออก)/ },
  { slug: 'phayao', re: /พะเยา/ },
  { slug: 'maehongson', re: /แม่ฮ่องสอน/ },
  { slug: 'uttaradit', re: /อุตรดิตถ์/ },
  { slug: 'nan', re: /จังหวัดน่าน|จ\.น่าน|เมืองน่าน|อบจ\.น่าน|สตจ\.น่าน|ป\.ป\.ช\.น่าน|น่าน(?!น้ำ|ฟ้า)/ },
  { slug: 'phitsanulok', re: /พิษณุโลก/ },
  { slug: 'sukhothai', re: /สุโขทัย/ },
  { slug: 'tak', re: /จังหวัดตาก|จ\.ตาก|เมืองตาก|แม่สอด|สตจ\.ตาก|ป\.ป\.ช\.ตาก|(?<!กระ|ไป|โดน|ถูก)ตาก(?!ผ้า|แดด|แห้ง|ลม|อากาศ|น้ำค้าง)/ },
  { slug: 'phetchabun', re: /เพชรบูรณ์/ },
  { slug: 'nakhonsawan', re: /นครสวรรค์|ปากน้ำโพ/ },
  { slug: 'kamphaengphet', re: /กำแพงเพชร/ },
  { slug: 'phichit', re: /พิจิตร/ },
  { slug: 'uthaithani', re: /อุทัยธานี/ },
  // Central Thailand (18 new provinces)
  { slug: 'samutprakan', re: /สมุทรปราการ|ปากน้ำ(?!โพ)/ },
  { slug: 'nonthaburi', re: /นนทบุรี/ },
  { slug: 'pathumthani', re: /ปทุมธานี/ },
  { slug: 'ayutthaya', re: /พระนครศรีอยุธยา|อยุธยา/ },
  { slug: 'angthong', re: /อ่างทอง/ },
  { slug: 'lopburi', re: /ลพบุรี/ },
  { slug: 'singburi', re: /สิงห์บุรี/ },
  { slug: 'chainat', re: /ชัยนาท/ },
  { slug: 'saraburi', re: /สระบุรี/ },
  { slug: 'nakhonnayok', re: /นครนายก/ },
  { slug: 'ratchaburi', re: /ราชบุรี/ },
  { slug: 'kanchanaburi', re: /กาญจนบุรี/ },
  { slug: 'suphanburi', re: /สุพรรณบุรี/ },
  { slug: 'nakhonpathom', re: /นครปฐม/ },
  { slug: 'samutsakhon', re: /สมุทรสาคร|มหาชัย/ },
  { slug: 'samutsongkhram', re: /สมุทรสงคราม|แม่กลอง/ },
  { slug: 'phetchaburi', re: /เพชรบุรี/ },
  { slug: 'prachuapkhirikhan', re: /ประจวบคีรีขันธ์|ประจวบคิรีขันธ์|จ\.ประจวบ|จังหวัดประจวบ|หัวหิน/ },
  // Northeastern Thailand / Isan (20 provinces)
  { slug: 'nakhonratchasima', re: /นครราชสีมา|โคราช/ },
  { slug: 'buriram', re: /บุรีรัมย์/ },
  { slug: 'surin', re: /สุรินทร์/ },
  { slug: 'sisaket', re: /ศรีสะเกษ/ },
  { slug: 'ubonratchathani', re: /อุบลราชธานี|จ\.อุบล|จังหวัดอุบล|เมืองอุบล|อุบล(?!รัตน์)/ },
  { slug: 'yasothon', re: /ยโสธร/ },
  { slug: 'chaiyaphum', re: /ชัยภูมิ/ },
  { slug: 'amnatcharoen', re: /อำนาจเจริญ/ },
  { slug: 'buengkan', re: /บึงกาฬ/ },
  { slug: 'nongbualamphu', re: /หนองบัวลำภู/ },
  { slug: 'khonkaen', re: /ขอนแก่น/ },
  { slug: 'udonthani', re: /อุดรธานี/ },
  { slug: 'loei', re: /จังหวัดเลย|จ\.เลย|เมืองเลย|อบจ\.เลย|สตจ\.เลย|ป\.ป\.ช\.เลย|เชียงคาน|ภูกระดึง|ภูเรือ|ด่านซ้าย|วังสะพุง/ },
  { slug: 'nongkhai', re: /หนองคาย/ },
  { slug: 'mahasarakham', re: /มหาสารคาม/ },
  { slug: 'roiet', re: /ร้อยเอ็ด/ },
  { slug: 'kalasin', re: /กาฬสินธุ์|กาฬสินธ์ุ/ },
  { slug: 'sakonnakhon', re: /สกลนคร/ },
  { slug: 'nakhonphanom', re: /นครพนม/ },
  { slug: 'mukdahan', re: /มุกดาหาร/ },
  // Eastern Thailand (7 provinces)
  { slug: 'chonburi', re: /ชลบุรี|พัทยา|บางแสน|ศรีราชา/ },
  { slug: 'rayong', re: /ระยอง|มาบตาพุด/ },
  { slug: 'chanthaburi', re: /จันทบุรี/ },
  { slug: 'trat', re: /ตราด|เกาะช้าง/ },
  { slug: 'chachoengsao', re: /ฉะเชิงเทรา|แปดริ้ว/ },
  { slug: 'prachinburi', re: /ปราจีนบุรี/ },
  { slug: 'sakaeo', re: /สระแก้ว|อรัญประเทศ/ },
  // Southern Thailand (14 provinces)
  { slug: 'nakhonsithammarat', re: /นครศรีธรรมราช|เมืองคอน/ },
  { slug: 'krabi', re: /จังหวัดกระบี่|จ\.กระบี่|เมืองกระบี่|กระบี่(?!กระบอง)/ },
  { slug: 'phangnga', re: /พังงา/ },
  { slug: 'phuket', re: /ภูเก็ต/ },
  { slug: 'suratthani', re: /สุราษฎร์ธานี|สุราษฎร์|เกาะสมุย/ },
  { slug: 'ranong', re: /ระนอง/ },
  { slug: 'chumphon', re: /ชุมพร/ },
  { slug: 'songkhla', re: /สงขลา|หาดใหญ่/ },
  { slug: 'satun', re: /สตูล/ },
  { slug: 'trang', re: /จังหวัดตรัง|จ\.ตรัง|เมืองตรัง|(?<!ส|ก)ตรัง/ },
  { slug: 'phatthalung', re: /พัทลุง/ },
  { slug: 'pattani', re: /ปัตตานี/ },
  { slug: 'yala', re: /ยะลา|เบตง/ },
  { slug: 'narathiwat', re: /นราธิวาส|สุไหงโก-?ลก/ },
];

const AUDIT_CATEGORY_RE = /ตรวจ|การเงิน|กฎหมาย|ผลสัมฤทธิ์|จัดซื้อ|รายงาน|วินัย/;
const AUDIT_TITLE_RE =
  /ตรวจสอบ|รายงานการเงิน|ผลสัมฤทธิ์|ข้อตรวจพบ|จัดซื้อ|จัดจ้าง|งบประมาณ|ธรรมาภิบาล|วินัยการเงิน|non\s*audit|อปท\.|ภาษี|ป\.ป\.ช\.|ทุจริต|โปร่งใส|เบิกจ่าย|โครงการ/i;
const CEREMONY_SKIP_RE =
  /ถวายพระเพลิง|พระราชพิธี|ถวายดอกไม้จันทน์|พิธีสวดพระพุทธมนต์|วันคล้ายวัน|วันปิยมหาราช|วันนวมินทรมหาราช|วันชาติ|วันพ่อแห่งชาติ|สวมใส่ชุดไทย|โรงทาน|ทำบุญตักบาตร|รับสมัครสอบ|รับสมัครงาน|ลูกจ้างชั่วคราว|วันสมเด็จพระเจ้าตากสิน|วันพระบาทสมเด็จ/i;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cleanText(raw, maxLen = 600) {
  return decodeHtmlEntities(stripHtml(String(raw || '')))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function isoDateOnly(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function matchProvincesInText(text, allowedSet = null) {
  const s = String(text || '');
  const matched = [];
  for (const { slug, re } of PROVINCE_MATCH_RULES) {
    if (allowedSet && !allowedSet.has(slug)) continue;
    if (re.test(s)) matched.push(slug);
  }
  return matched;
}

const SOCIAL_NOISE_SOURCE_RE = /^(?:facebook|tiktok|instagram|youtube|x|twitter)$/i;

export function classifyNaccTopic(text) {
  const s = String(text || '');
  if (/ชี้มูล|ฟัน|ส่งฟ้อง|ศาลอาญาคดีทุจริต|ตีตกคดี/.test(s)) return 'ชี้มูลความผิด/ดำเนินคดี';
  if (/ทรัพย์สิน|หนี้สิน|ร่ำรวยผิดปกติ/.test(s)) return 'บัญชีทรัพย์สิน/ร่ำรวยผิดปกติ';
  if (/\bITA\b|คุณธรรมและความโปร่งใส|ข้อตกลงคุณธรรม/i.test(s)) return 'ประเมิน ITA/ความโปร่งใส';
  if (/ลงตรวจ|ลงพื้นที่|ลุยตรวจ|ลุยสอบ|ตรวจโครงการ|ตรวจสอบ|ไต่สวน|ร้องเรียน|จับตา/.test(s)) {
    return 'ลงพื้นที่ตรวจสอบ/ไต่สวน';
  }
  return 'ภารกิจป้องกันการทุจริต';
}

export function classifySaoAuditType(title, categories = []) {
  const joined = `${title} ${categories.join(' ')}`;
  if (/รายงานการเงิน|งบการเงิน|ส่งรายงานการเงิน/.test(joined)) return 'ตรวจสอบรายงานการเงิน';
  if (/ผลสัมฤทธิ์|ประสิทธิภาพ|performance/i.test(joined)) return 'ตรวจสอบผลสัมฤทธิ์และประสิทธิภาพ';
  if (/ปฏิบัติตามกฎหมาย|วินัยการเงิน/.test(joined)) return 'ตรวจสอบการปฏิบัติตามกฎหมาย';
  if (/จัดซื้อ|จัดจ้าง/.test(joined)) return 'จัดซื้อจัดจ้าง/โครงการ';
  if (/non\s*audit/i.test(joined)) return 'รายงานวิเคราะห์ (Non-Audit)';
  if (/แถลงผล|ข้อตรวจพบ/.test(joined)) return 'แถลงผลและข้อตรวจพบสำคัญ';
  return 'กิจกรรมตรวจสอบ สตง.';
}

/**
 * Extracts structured audited-entity rows from a provincial SAO WordPress page.
 * Handles both standard `aum110-data` JSON blocks (16 Northern provinces)
 * and Mae Hong Son's inline `const allData = [...]` JS array.
 */
export function parseSaoAuditedEntitiesFromHtml(html, provinceNameTh, officeTh) {
  if (!html) return [];

  // Pattern A: <script type="application/json" class="aum110-data">...</script>
  const jsonMatch = html.match(/<script[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/i);
  if (jsonMatch) {
    try {
      const obj = JSON.parse(jsonMatch[1]);
      const rows = Array.isArray(obj?.rows) ? obj.rows : [];
      return rows
        .map((r) => {
          const unit = cleanText(r['หน่วยรับตรวจ'] || r.unit || r.name || '', 220);
          if (!unit) return null;
          return {
            หน่วยรับตรวจ: unit,
            จังหวัด: cleanText(r['จังหวัด'] || provinceNameTh, 80),
            อำเภอ: cleanText(r['อำเภอ'] || '', 80),
            ตำบล: cleanText(r['ตำบล'] || '', 80),
            หน่วยตรวจสอบ: cleanText(r['หน่วยตรวจสอบ'] || officeTh, 140),
          };
        })
        .filter(Boolean);
    } catch {
      // fall through
    }
  }

  // Pattern B: Mae Hong Son inline JS array `const allData = [ {no: 1, unit: "...", tambon: "...", amphoe: "...", province: "..."}, ... ];`
  const jsArrayMatch = html.match(/const\s+allData\s*=\s*(\[[\s\S]*?\]);/);
  if (jsArrayMatch) {
    const out = [];
    const objMatches = jsArrayMatch[1].matchAll(/\{([^{}]+)\}/g);
    for (const m of objMatches) {
      const block = m[1];
      const getField = (k) => {
        const fm = block.match(new RegExp(`${k}\\s*:\\s*["']([^"']*)["']`));
        return fm ? cleanText(fm[1], 220) : '';
      };
      const unit = getField('unit');
      if (!unit) continue;
      out.push({
        หน่วยรับตรวจ: unit,
        จังหวัด: getField('province') || provinceNameTh,
        อำเภอ: getField('amphoe'),
        ตำบล: getField('tambon'),
        หน่วยตรวจสอบ: officeTh,
      });
    }
    return out;
  }

  return [];
}

/**
 * Fetches audited entities + official audit posts from a single *.audit.go.th WordPress portal.
 */
async function fetchSaoWordpressPortal(subdomain, officeTh, provinceNameTh = '', { includeEntities = true } = {}) {
  const base = `https://${subdomain}.audit.go.th`;
  let entities = [];
  let entityPageUrl = `${base}/`;
  const auditPosts = [];
  const seenUrls = new Set();

  // 1. Fetch categories & pages in parallel
  const [catsRes, pagesRes] = await Promise.all([
    httpGetJson(`${base}/wp-json/wp/v2/categories?per_page=50`, { timeoutMs: 10000 }).catch(() => []),
    includeEntities
      ? httpGetJson(`${base}/wp-json/wp/v2/pages?per_page=35`, { timeoutMs: 12000 }).catch(() => [])
      : Promise.resolve([]),
  ]);

  const cats = Array.isArray(catsRes) ? catsRes : [];
  const catNameById = new Map(cats.map((c) => [c.id, cleanText(c.name, 80)]));
  const auditCatIds = cats
    .filter((c) => c.count > 0 && AUDIT_CATEGORY_RE.test(String(c.name || '')))
    .map((c) => c.id);

  // Extract audited entities from pages
  if (includeEntities && Array.isArray(pagesRes)) {
    for (const pg of pagesRes) {
      const title = cleanText(pg?.title?.rendered || '', 120);
      if (!/หน่วยรับตรวจ/.test(title)) continue;
      const parsed = parseSaoAuditedEntitiesFromHtml(pg?.content?.rendered || '', provinceNameTh, officeTh);
      if (parsed.length > 0) {
        entities = parsed;
        entityPageUrl = pg.link || `${base}/`;
        break;
      }
    }
  }

  // 2. Fetch posts from audit categories + latest general posts (filtered for audit relevance)
  const postCalls = [];
  if (auditCatIds.length > 0) {
    postCalls.push(
      httpGetJson(
        `${base}/wp-json/wp/v2/posts?categories=${auditCatIds.join(',')}&per_page=20`,
        { timeoutMs: 10000 }
      ).catch(() => [])
    );
  }
  postCalls.push(
    httpGetJson(`${base}/wp-json/wp/v2/posts?per_page=15`, { timeoutMs: 10000 }).catch(() => [])
  );

  const postLists = await Promise.all(postCalls);
  for (const list of postLists) {
    if (!Array.isArray(list)) continue;
    for (const p of list) {
      const url = String(p?.link || '').trim();
      const title = cleanText(p?.title?.rendered || '', 260);
      if (!url || !title || seenUrls.has(url)) continue;
      if (CEREMONY_SKIP_RE.test(title)) continue;

      const postCatNames = (Array.isArray(p.categories) ? p.categories : [])
        .map((id) => catNameById.get(id) || '')
        .filter(Boolean);
      const inAuditCat = postCatNames.some((n) => AUDIT_CATEGORY_RE.test(n));
      const hasAuditKeyword = AUDIT_TITLE_RE.test(title);
      if (!inAuditCat && !hasAuditKeyword) continue;

      seenUrls.add(url);
      const summary = cleanText(p?.excerpt?.rendered || p?.content?.rendered || '', 360) || title;
      const publishedAt = p?.date_gmt ? `${p.date_gmt}Z` : p?.date || new Date().toISOString();
      auditPosts.push({
        title,
        summary,
        url,
        published_at: publishedAt,
        audit_type: classifySaoAuditType(title, postCatNames),
        agency: officeTh,
        categories: postCatNames,
        is_official: true,
      });
    }
  }

  auditPosts.sort((a, b) => new Date(b.published_at).getTime() - new Date(a.published_at).getTime());

  return {
    entities,
    entityPageUrl,
    auditPosts: auditPosts.slice(0, 20),
  };
}

/**
 * Fetches central SAO important inspection results (www.audit.go.th/th/inspection-results).
 * Returns recent performance audit & non-audit reports with clean links.
 */
async function fetchCentralSaoInspectionResults({ pages = 8 } = {}) {
  const reports = [];
  const seen = new Set();

  for (let page = 0; page < pages; page++) {
    const url = `https://www.audit.go.th/th/inspection-results?page=${page}`;
    try {
      const res = await httpGetText(url, { timeoutMs: 12000 });
      if (res.status < 200 || res.status >= 300) break;
      const m =
        res.text.match(/class="view-content"([\s\S]*?)class="pager/i) ||
        res.text.match(/class="view-content"([\s\S]{0,14000})/i);
      const chunk = m ? m[1] : '';
      if (!chunk) continue;

      const linkMatches = chunk.matchAll(/<a[^>]+href="(\/th\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi);
      for (const lm of linkMatches) {
        const relHref = lm[1];
        const title = cleanText(lm[2], 260);
        if (title.length < 15 || /\/th\/node\b/.test(relHref)) continue;
        const fullUrl = `https://www.audit.go.th${relHref}`;
        if (seen.has(fullUrl)) continue;
        seen.add(fullUrl);
        reports.push({
          title,
          summary: title,
          url: fullUrl,
          published_at: null,
          audit_type: classifySaoAuditType(title, ['ผลสัมฤทธิ์']),
          agency: 'สำนักงานการตรวจเงินแผ่นดิน (สตง. ส่วนกลาง)',
          is_official: true,
        });
      }
    } catch {
      break;
    }
  }

  return reports;
}

function parseRssItems(xmlText) {
  const items = [];
  const itemMatches = String(xmlText || '').matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi);
  for (const m of itemMatches) {
    const block = m[1];
    const getTag = (tag) => {
      const r = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      return r ? r[1] : '';
    };
    const rawTitle = cleanText(getTag('title'), 240);
    const link = decodeHtmlEntities(getTag('link')).trim();
    const pubDateRaw = cleanText(getTag('pubDate'), 80);
    const source = cleanText(getTag('source'), 100);
    if (!rawTitle || !link) continue;
    if (SOCIAL_NOISE_SOURCE_RE.test(source)) continue;

    // Strip trailing " - SourceName" from Google News titles for cleaner display
    const title = source && rawTitle.endsWith(` - ${source}`)
      ? rawTitle.slice(0, -(source.length + 3)).trim()
      : rawTitle;
    if (title.length < 10) continue;

    let publishedAt = null;
    if (pubDateRaw) {
      const d = new Date(pubDateRaw);
      if (!Number.isNaN(d.getTime())) publishedAt = d.toISOString();
    }

    items.push({
      title,
      url: link,
      source: source || 'ข่าวสาธารณะ',
      published_at: publishedAt,
    });
  }
  return items;
}

/**
 * Fetches paced regional Google News Thai RSS batches for NACC (ป.ป.ช.) & SAO (สตง.)
 * so we never trigger 429 rate limits while covering all 77 active provinces.
 */
async function fetchOversightRssBatches(targetSlugs) {
  const targetSet = new Set(targetSlugs);
  const naccByProvince = new Map(targetSlugs.map((s) => [s, []]));
  const saoNewsByProvince = new Map(targetSlugs.map((s) => [s, []]));
  const seenNacc = new Map(targetSlugs.map((s) => [s, new Set()]));
  const seenSao = new Map(targetSlugs.map((s) => [s, new Set()]));

  // Group target provinces into compact batches of up to 3 provinces each for rich recall without 429
  const batches = [];
  for (let i = 0; i < targetSlugs.length; i += 3) {
    batches.push(targetSlugs.slice(i, i + 3));
  }

  for (let idx = 0; idx < batches.length; idx++) {
    const group = batches[idx];
    const provClause = group
      .map((slug) => {
        const p = getProvince(slug);
        if (slug === 'bangkok') return '(กรุงเทพมหานคร OR กทม)';
        if (slug === 'ayutthaya') return '(พระนครศรีอยุธยา OR อยุธยา)';
        return `จังหวัด${p.name_th}`;
      })
      .join(' OR ');

    const query = `"ป.ป.ช." (ชี้มูล OR ทุจริต OR ITA OR ไต่สวน OR ทรัพย์สิน OR ร่ำรวยผิดปกติ OR ตรวจสอบ) (${provClause})`;
    const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=th&gl=TH&ceid=TH:th`;

    try {
      const res = await httpGetText(rssUrl, { timeoutMs: 12000 });
      if (res.status >= 200 && res.status < 300) {
        const items = parseRssItems(res.text);
        for (const it of items) {
          if (!/ป\.?ป\.?ช\.?|\bITA\b/i.test(it.title)) continue;
          const matched = matchProvincesInText(it.title, targetSet);
          // Fallback: if single-province sync and title didn't repeat province name, assign only when group size is 1
          const targets = matched.length > 0 ? matched : group.length === 1 ? group : [];
          for (const slug of targets) {
            const seen = seenNacc.get(slug);
            if (!seen || seen.has(it.title)) continue;
            seen.add(it.title);
            naccByProvince.get(slug).push({
              ...it,
              topic: classifyNaccTopic(it.title),
            });
          }
        }
      }
    } catch {
      // keep going across batches
    }

    if (idx < batches.length - 1) await sleep(1600);
  }

  // Also fetch compact SAO press-findings batches (6 provinces/request) to supplement official *.audit.go.th posts
  const nonBkkSlugs = targetSlugs.filter((s) => s !== 'bangkok');
  const saoBatches = [];
  for (let i = 0; i < nonBkkSlugs.length; i += 6) {
    const chunk = nonBkkSlugs.slice(i, i + 6);
    const terms = chunk
      .map((s) => {
        if (s === 'ayutthaya') return '(พระนครศรีอยุธยา OR อยุธยา)';
        if (s === 'nakhonratchasima') return '(นครราชสีมา OR โคราช)';
        if (s === 'loei') return 'จังหวัดเลย';
        if (s === 'chonburi') return '(ชลบุรี OR พัทยา)';
        if (s === 'songkhla') return '(สงขลา OR หาดใหญ่)';
        if (s === 'krabi') return 'จังหวัดกระบี่';
        return getProvince(s).name_th;
      })
      .join(' OR ');
    saoBatches.push({
      slugs: chunk,
      q: `"สตง." (ตรวจสอบ OR ข้อตรวจพบ OR งบประมาณ OR ปล่อยร้าง OR อปท OR อบจ) (${terms})`,
    });
  }
  if (targetSet.has('bangkok')) {
    saoBatches.push({
      slugs: ['bangkok'],
      q: `"สตง." (ตรวจสอบ OR ข้อตรวจพบ OR งบประมาณ OR ผลสัมฤทธิ์) (กรุงเทพมหานคร OR กทม)`,
    });
  }

  for (const sb of saoBatches) {
    await sleep(1600);
    const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(sb.q)}&hl=th&gl=TH&ceid=TH:th`;
    try {
      const res = await httpGetText(rssUrl, { timeoutMs: 12000 });
      if (res.status >= 200 && res.status < 300) {
        const items = parseRssItems(res.text);
        for (const it of items) {
          if (!/สตง\.?|ตรวจเงินแผ่นดิน/.test(it.title)) continue;
          const matched = matchProvincesInText(it.title, new Set(sb.slugs));
          for (const slug of matched) {
            const seen = seenSao.get(slug);
            if (!seen || seen.has(it.title)) continue;
            seen.add(it.title);
            saoNewsByProvince.get(slug).push({
              title: it.title,
              summary: `${it.title} (ที่มา: ${it.source})`,
              url: it.url,
              published_at: it.published_at,
              audit_type: classifySaoAuditType(it.title),
              agency: `สตง. / ${it.source}`,
            });
          }
        }
      }
    } catch {
      // non-fatal
    }
  }

  // Sort each province's NACC & SAO news newest-first
  for (const map of [naccByProvince, saoNewsByProvince]) {
    for (const [slug, arr] of map.entries()) {
      arr.sort((a, b) => (new Date(b.published_at || 0).getTime() || 0) - (new Date(a.published_at || 0).getTime() || 0));
      map.set(slug, arr.slice(0, 25));
    }
  }

  return { naccByProvince, saoNewsByProvince };
}

async function runWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function next() {
    while (cursor < items.length) {
      const i = cursor++;
      results[i] = await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, next));
  return results;
}

/**
 * Batch-fetches NACC (ป.ป.ช.) and SAO (สตง.) oversight datasets, tabular records,
 * and news items for all requested active provinces.
 */
export async function fetchOversightDataBatch(provinceSlugs = ['nan']) {
  const slugs = [...new Set(provinceSlugs.filter((s) => SAO_PROVINCE_PORTALS[s]))];
  const nowIso = new Date().toISOString();
  const targetSet = new Set(slugs);

  const datasets = [];
  const resources = [];
  const tabularRecords = [];
  const newsItems = [];
  const sourceResults = {};

  // 1. Determine which regional SAO portals (rao8..rao11) we need
  const neededRegions = new Set();
  for (const slug of slugs) {
    const reg = SAO_PROVINCE_PORTALS[slug]?.region;
    if (reg && SAO_REGIONAL_PORTALS[reg]) neededRegions.add(reg);
  }

  // 2. Fetch regional SAO portals, central www.audit.go.th inspection results, and paced NACC/SAO RSS in parallel!
  const [regionalResults, centralReports, rssData] = await Promise.all([
    runWithConcurrency([...neededRegions], 4, async (regKey) => {
      const cfg = SAO_REGIONAL_PORTALS[regKey];
      const data = await fetchSaoWordpressPortal(cfg.subdomain, cfg.officeTh, '', { includeEntities: false }).catch(
        () => ({ entities: [], auditPosts: [] })
      );
      return [regKey, data.auditPosts || []];
    }),
    fetchCentralSaoInspectionResults({ pages: 8 }).catch(() => []),
    fetchOversightRssBatches(slugs),
  ]);

  const regionalPostsByKey = new Map(regionalResults);

  // 3. Fetch provincial SAO portals (entities + audit posts) with concurrency 4
  const provincialSaoResults = await runWithConcurrency(slugs, 4, async (slug) => {
    const cfg = SAO_PROVINCE_PORTALS[slug];
    const p = getProvince(slug);
    if (!cfg?.subdomain) {
      return [slug, { entities: [], entityPageUrl: 'https://www.audit.go.th/th/inspection-results', auditPosts: [] }];
    }
    const data = await fetchSaoWordpressPortal(cfg.subdomain, cfg.officeTh, p.name_th, { includeEntities: true }).catch(
      () => ({ entities: [], entityPageUrl: `https://${cfg.subdomain}.audit.go.th/`, auditPosts: [] })
    );
    return [slug, data];
  });

  const provincialSaoMap = new Map(provincialSaoResults);

  // 4. Assemble per-province structured datasets, resources, tabular records, and news items
  for (const slug of slugs) {
    const p = getProvince(slug);
    const cfg = SAO_PROVINCE_PORTALS[slug];
    const provLabel = slug === 'bangkok' ? 'กรุงเทพมหานคร' : `จังหวัด${p.name_th}`;
    const provSao = provincialSaoMap.get(slug) || { entities: [], entityPageUrl: '', auditPosts: [] };

    let saoCountForSource = 0;

    // 4a. SAO Audited Government Entities Registry (17 Northern provinces)
    if (provSao.entities.length > 0) {
      const datasetId = `${slug}:sao:audited_entities`;
      const resourceId = `${datasetId}:res:table`;
      const districtSummary = [...new Set(provSao.entities.map((r) => r['อำเภอ']).filter(Boolean))].slice(0, 20);
      const searchText = [
        `สตง สำนักงานการตรวจเงินแผ่นดิน หน่วยรับตรวจ ${provLabel} ${p.name_th} อบจ เทศบาล อบต องค์กรปกครองส่วนท้องถิ่น`,
        ...provSao.entities.slice(0, 60).map((r) => `${r['หน่วยรับตรวจ']} ${r['อำเภอ']} ${r['ตำบล']}`),
      ]
        .join(' ')
        .slice(0, 4000);
      const embedding = await generateEmbedding(searchText);
      const contentHash = crypto
        .createHash('sha256')
        .update(`${datasetId}:${provSao.entities.length}:${provSao.entities[0]?.['หน่วยรับตรวจ'] || ''}`)
        .digest('hex');

      datasets.push({
        id: datasetId,
        external_id: 'sao_audited_entities',
        province_slug: slug,
        source_id: `${slug}_sao_audit`,
        title: `บัญชีรายชื่อหน่วยรับตรวจของ สตง. ${provLabel} (${provSao.entities.length} หน่วยงาน)`,
        description: `รายชื่อหน่วยรับตรวจ (อปท. อบจ. เทศบาล อบต. และหน่วยงานภาครัฐ) ในเขตอำนาจตรวจสอบของ${cfg.officeTh} ครอบคลุม ${districtSummary.length} อำเภอ ดึงข้อมูลโดยตรงจากพอร์ทัลทางการของ สตง.`,
        organization: `${cfg.officeTh} (สตง.)`,
        category: 'economy',
        tags: ['สตง.', 'SAO', 'หน่วยรับตรวจ', 'ตรวจสอบการเงิน', 'อปท.', p.name_th],
        formats: ['JSON', 'TABLE'],
        license: 'Public Government Data (SAO Thailand)',
        update_frequency: 'monthly',
        source_url: provSao.entityPageUrl,
        source_created_at: nowIso,
        source_modified_at: nowIso,
        content_hash: contentHash,
        search_text: searchText,
        embedding: formatEmbeddingForDb(embedding),
        raw_metadata: { entity_count: provSao.entities.length, subdomain: cfg.subdomain },
        fetched_at: nowIso,
        updated_at: nowIso,
      });

      resources.push({
        id: resourceId,
        dataset_id: datasetId,
        name: `ตารางหน่วยรับตรวจ ${provLabel} (${provSao.entities.length} หน่วยงาน)`,
        format: 'TABLE',
        url: provSao.entityPageUrl,
        size_bytes: null,
        mimetype: 'application/json',
        last_modified: nowIso,
        row_count: provSao.entities.length,
        columns: ['หน่วยรับตรวจ', 'จังหวัด', 'อำเภอ', 'ตำบล', 'หน่วยตรวจสอบ'],
        extracted_text: provSao.entities
          .slice(0, 15)
          .map((r) => `${r['หน่วยรับตรวจ']} (${r['อำเภอ']})`)
          .join('\n'),
        content_hash: contentHash,
        hydrated_at: nowIso,
      });

      provSao.entities.forEach((row, idx) => {
        tabularRecords.push({
          dataset_id: datasetId,
          resource_id: resourceId,
          province_slug: slug,
          row_index: idx + 1,
          record_data: row,
          row_text: `${row['หน่วยรับตรวจ']} อ.${row['อำเภอ']} ต.${row['ตำบล']} จ.${row['จังหวัด']} สตง. หน่วยรับตรวจ`.slice(0, 800),
        });
      });

      saoCountForSource += provSao.entities.length;
    }

    // 4b. SAO Official Audit Reports & Findings (Provincial + Regional + Central + Press)
    const combinedAudit = [];
    const seenAudit = new Set();
    const addAudit = (item) => {
      const key = item.url || item.title;
      if (!key || seenAudit.has(key)) return;
      seenAudit.add(key);
      combinedAudit.push(item);
    };

    for (const post of provSao.auditPosts) addAudit(post);

    // Regional SAO reports matching this province OR regional summaries
    if (cfg.region && regionalPostsByKey.has(cfg.region)) {
      for (const rp of regionalPostsByKey.get(cfg.region)) {
        const text = `${rp.title} ${rp.summary}`;
        const matched = matchProvincesInText(text, targetSet);
        const isRegionalSummary = /ในเขตพื้นที่รับผิดชอบ|แถลงผลการตรวจสอบ|บูรณาการ|ภาค\s*\d+|สตภ\.\s*\d+|ภูมิภาคที่/.test(rp.title);
        if (matched.includes(slug) || (matched.length === 0 && isRegionalSummary)) {
          addAudit(rp);
        }
      }
    }

    // Central www.audit.go.th performance audit reports (Bangkok-specific first, then national highlights for Bangkok)
    const bkkCentralSpecific = [];
    const bkkCentralNational = [];
    for (const cr of centralReports) {
      const matched = matchProvincesInText(cr.title, targetSet);
      if (matched.includes(slug)) {
        if (slug === 'bangkok') bkkCentralSpecific.push(cr);
        else addAudit(cr);
      } else if (slug === 'bangkok') {
        bkkCentralNational.push(cr);
      }
    }
    if (slug === 'bangkok') {
      for (const cr of bkkCentralSpecific) addAudit(cr);
      for (const cr of bkkCentralNational.slice(0, 12)) addAudit(cr);
    }

    // Press-reported SAO audit findings for this province
    for (const sn of rssData.saoNewsByProvince.get(slug) || []) {
      addAudit(sn);
    }

    combinedAudit.sort((a, b) => {
      const offA = a.is_official ? 1 : 0;
      const offB = b.is_official ? 1 : 0;
      if (offB !== offA) return offB - offA;
      return (new Date(b.published_at || 0).getTime() || 0) - (new Date(a.published_at || 0).getTime() || 0);
    });
    const finalAudit = combinedAudit.slice(0, 25);

    if (finalAudit.length > 0) {
      const datasetId = `${slug}:sao:audit_reports`;
      const resourceId = `${datasetId}:res:reports_table`;
      const searchText = [
        `สตง สำนักงานการตรวจเงินแผ่นดิน รายงานผลการตรวจสอบ ข้อตรวจพบ การเงินการคลัง ผลสัมฤทธิ์ ${provLabel} ${p.name_th}`,
        ...finalAudit.slice(0, 20).map((r) => `${r.audit_type} ${r.title} ${r.agency}`),
      ]
        .join(' ')
        .slice(0, 4000);
      const embedding = await generateEmbedding(searchText);
      const contentHash = crypto
        .createHash('sha256')
        .update(finalAudit.map((r) => r.url).join('|'))
        .digest('hex');

      const portalUrl = cfg.subdomain
        ? `https://${cfg.subdomain}.audit.go.th/`
        : 'https://www.audit.go.th/th/inspection-results';

      datasets.push({
        id: datasetId,
        external_id: 'sao_audit_reports',
        province_slug: slug,
        source_id: `${slug}_sao_audit`,
        title: `รายงานและผลการตรวจสอบของ สตง. · ${provLabel}`,
        description: `รวบรวมรายงานการตรวจสอบรายงานการเงิน การตรวจสอบการปฏิบัติตามกฎหมาย การตรวจสอบผลสัมฤทธิ์และประสิทธิภาพ และข้อตรวจพบสำคัญของ${cfg.officeTh}และสำนักงานการตรวจเงินแผ่นดิน พร้อมลิงก์ต้นทาง`,
        organization: `${cfg.officeTh} (สตง.)`,
        category: 'economy',
        tags: ['สตง.', 'SAO', 'รายงานผลการตรวจสอบ', 'ข้อตรวจพบ', 'งบประมาณ', 'การเงินการคลัง', p.name_th],
        formats: ['JSON', 'TABLE'],
        license: 'Public Government Data (SAO Thailand)',
        update_frequency: 'daily',
        source_url: portalUrl,
        source_created_at: nowIso,
        source_modified_at: finalAudit[0]?.published_at || nowIso,
        content_hash: contentHash,
        search_text: searchText,
        embedding: formatEmbeddingForDb(embedding),
        raw_metadata: { report_count: finalAudit.length, region: cfg.region },
        fetched_at: nowIso,
        updated_at: nowIso,
      });

      resources.push({
        id: resourceId,
        dataset_id: datasetId,
        name: `ตารางรายงานและผลการตรวจสอบ สตง. ${provLabel} (${finalAudit.length} รายการ)`,
        format: 'TABLE',
        url: portalUrl,
        size_bytes: null,
        mimetype: 'application/json',
        last_modified: finalAudit[0]?.published_at || nowIso,
        row_count: finalAudit.length,
        columns: ['วันที่', 'ประเภทการตรวจสอบ', 'หัวข้อรายงานตรวจสอบ', 'หน่วยงานตรวจสอบ', 'ลิงก์ต้นทาง'],
        extracted_text: finalAudit
          .slice(0, 12)
          .map((r) => `[${r.audit_type}] ${r.title}`)
          .join('\n'),
        content_hash: contentHash,
        hydrated_at: nowIso,
      });

      finalAudit.forEach((r, idx) => {
        tabularRecords.push({
          dataset_id: datasetId,
          resource_id: resourceId,
          province_slug: slug,
          row_index: idx + 1,
          record_data: {
            วันที่: isoDateOnly(r.published_at) || 'ไม่ระบุวันที่',
            ประเภทการตรวจสอบ: r.audit_type,
            หัวข้อรายงานตรวจสอบ: r.title,
            หน่วยงานตรวจสอบ: r.agency,
            ลิงก์ต้นทาง: r.url,
          },
          row_text: `สตง. ${r.audit_type} ${r.title} ${r.agency} ${provLabel}`.slice(0, 800),
        });
      });

      // Also push newest 6 official SAO reports into gov_news
      for (const r of finalAudit.slice(0, 6)) {
        const hashId = crypto.createHash('sha256').update(`sao:${slug}:${r.url}`).digest('hex').slice(0, 24);
        const emb = await generateEmbedding(`${r.title} ${r.summary} สตง. ${provLabel}`);
        newsItems.push({
          id: `${slug}_sao_${hashId}`,
          province_slug: slug,
          source_id: `${slug}_sao_audit`,
          title: `[สตง.] ${r.title}`.slice(0, 300),
          summary: (r.summary || r.title).slice(0, 600),
          url: r.url,
          agency: r.agency,
          published_at: r.published_at || nowIso,
          tags: [p.name_th, 'สตง.', 'ตรวจสอบงบประมาณ', r.audit_type],
          embedding: formatEmbeddingForDb(emb),
          fetched_at: nowIso,
        });
      }

      saoCountForSource += finalAudit.length;
    }

    sourceResults[`${slug}_sao_audit`] = {
      ok: saoCountForSource > 0,
      count: saoCountForSource,
      ...(saoCountForSource === 0 ? { note: 'no_sao_items_found' } : {}),
    };

    // 4c. NACC (ป.ป.ช.) Provincial Case Resolutions, Probes & ITA Watchlist
    const naccItems = rssData.naccByProvince.get(slug) || [];
    if (naccItems.length > 0) {
      const datasetId = `${slug}:nacc:cases_and_ita`;
      const resourceId = `${datasetId}:res:cases_table`;
      const searchText = [
        `ป.ป.ช. ปปช NACC ชี้มูลความผิด ทุจริต ไต่สวน ITA คุณธรรมและความโปร่งใส บัญชีทรัพย์สิน ${provLabel} ${p.name_th}`,
        ...naccItems.slice(0, 20).map((it) => `${it.topic} ${it.title} ${it.source}`),
      ]
        .join(' ')
        .slice(0, 4000);
      const embedding = await generateEmbedding(searchText);
      const contentHash = crypto
        .createHash('sha256')
        .update(naccItems.map((it) => it.url).join('|'))
        .digest('hex');

      datasets.push({
        id: datasetId,
        external_id: 'nacc_cases_and_ita',
        province_slug: slug,
        source_id: `${slug}_nacc_watch`,
        title: `ติดตามมติชี้มูล คดีทุจริต และความโปร่งใส ป.ป.ช. · ${provLabel}`,
        description:
          `รวบรวมข่าวมติชี้มูลความผิด การลงพื้นที่ตรวจสอบโครงการ บัญชีทรัพย์สิน และผลประเมินคุณธรรมและความโปร่งใส (ITA) ของสำนักงาน ป.ป.ช. ที่เกี่ยวข้องกับ${provLabel}จากแหล่งข่าวสาธารณะ (หมายเหตุ: ตามกฎหมาย การชี้มูลของ ป.ป.ช. ยังไม่ถือเป็นที่สุด ผู้ถูกกล่าวหายังเป็นผู้บริสุทธิ์จนกว่าศาลจะมีคำพิพากษาถึงที่สุด)`,
        organization: 'สำนักงาน ป.ป.ช. (รวบรวมจากข่าวและแถลงการณ์สาธารณะ)',
        category: 'economy',
        tags: ['ป.ป.ช.', 'NACC', 'ชี้มูลความผิด', 'ทุจริต', 'ITA', 'ความโปร่งใส', p.name_th],
        formats: ['JSON', 'TABLE'],
        license: 'Public News & Official Announcements Index',
        update_frequency: 'daily',
        source_url: 'https://www.nacc.go.th',
        source_created_at: nowIso,
        source_modified_at: naccItems[0]?.published_at || nowIso,
        content_hash: contentHash,
        search_text: searchText,
        embedding: formatEmbeddingForDb(embedding),
        raw_metadata: { item_count: naccItems.length, source_type: 'public_rss_index' },
        fetched_at: nowIso,
        updated_at: nowIso,
      });

      resources.push({
        id: resourceId,
        dataset_id: datasetId,
        name: `รายการมติชี้มูล การตรวจสอบ และ ITA ป.ป.ช. ${provLabel} (${naccItems.length} รายการ)`,
        format: 'TABLE',
        url: 'https://www.nacc.go.th',
        size_bytes: null,
        mimetype: 'application/json',
        last_modified: naccItems[0]?.published_at || nowIso,
        row_count: naccItems.length,
        columns: ['วันที่', 'หมวดหมู่', 'หัวข้อเรื่อง', 'แหล่งข่าว', 'ลิงก์ต้นทาง'],
        extracted_text: naccItems
          .slice(0, 12)
          .map((it) => `[${it.topic}] ${it.title}`)
          .join('\n'),
        content_hash: contentHash,
        hydrated_at: nowIso,
      });

      naccItems.forEach((it, idx) => {
        tabularRecords.push({
          dataset_id: datasetId,
          resource_id: resourceId,
          province_slug: slug,
          row_index: idx + 1,
          record_data: {
            วันที่: isoDateOnly(it.published_at) || 'ไม่ระบุวันที่',
            หมวดหมู่: it.topic,
            หัวข้อเรื่อง: it.title,
            แหล่งข่าว: it.source,
            ลิงก์ต้นทาง: it.url,
          },
          row_text: `ป.ป.ช. ${it.topic} ${it.title} ${it.source} ${provLabel}`.slice(0, 800),
        });
      });

      // Also push newest 6 NACC items into gov_news
      for (const it of naccItems.slice(0, 6)) {
        const hashId = crypto.createHash('sha256').update(`nacc:${slug}:${it.url}`).digest('hex').slice(0, 24);
        const emb = await generateEmbedding(`${it.title} ป.ป.ช. ${it.topic} ${provLabel}`);
        newsItems.push({
          id: `${slug}_nacc_${hashId}`,
          province_slug: slug,
          source_id: `${slug}_nacc_watch`,
          title: `[ป.ป.ช.] ${it.title}`.slice(0, 300),
          summary: `${it.topic} — ${it.title} (แหล่งข่าว: ${it.source})`.slice(0, 600),
          url: it.url,
          agency: `ป.ป.ช. / ${it.source}`,
          published_at: it.published_at || nowIso,
          tags: [p.name_th, 'ป.ป.ช.', 'ต้านทุจริต', it.topic],
          embedding: formatEmbeddingForDb(emb),
          fetched_at: nowIso,
        });
      }
    }

    sourceResults[`${slug}_nacc_watch`] = {
      ok: true,
      count: naccItems.length,
      ...(naccItems.length === 0 ? { note: 'no_recent_nacc_items' } : {}),
    };
  }

  return {
    datasets,
    resources,
    tabularRecords,
    newsItems,
    sourceResults,
  };
}
