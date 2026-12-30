#!/usr/bin/env node
/**
 * Thailand-Local DGA opend.data.go.th Sync CLI (quota-budgeted, zero hardcoded keys).
 *
 * Designed to run from a Thailand IP address (Cloudflare WAF blocks remote cloud IPs).
 * Usage:
 *   export DGA_API_KEY="YOUR_KEY"
 *   node scripts/sync-dga-local.mjs --mode test
 *   node scripts/sync-dga-local.mjs --mode cgd-egp --year 2569 --province น่าน --out data/egp_raw/nan_2569.json
 *   node scripts/sync-dga-local.mjs --mode ckan-search --q "งบประมาณ" --limit 20
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
function getFlag(name, fallback = '') {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}
const hasFlag = (name) => args.includes(`--${name}`);

const HARD_DAILY_CAP = 950;
const DGA_DAILY_LIMIT = 1000;

if (hasFlag('help') || hasFlag('h')) {
  console.log(`Thailand-Local DGA Open Data Sync CLI (opend.data.go.th)

วิธีใช้งานจากเครื่อง/เครือข่ายในประเทศไทย (เพื่อไม่ติด Cloudflare WAF 403):
  export DGA_API_KEY="YOUR_DGA_API_KEY"
  node scripts/sync-dga-local.mjs --mode test
  node scripts/sync-dga-local.mjs --mode cgd-egp --year 2569 --province น่าน --out data/egp_raw/nan_2569.json
  node scripts/sync-dga-local.mjs --mode ckan-search --q "จัดซื้อจัดจ้าง" --limit 20

Options:
  --mode <mode>          test | cgd-egp | ckan-search (default: test)
  --year <BE>            ปีงบประมาณ พ.ศ. สำหรับ cgd-egp (default: 2569)
  --province <name_th>   ชื่อจังหวัดภาษาไทย (เช่น น่าน, เชียงใหม่)
  --keyword <text>       คำค้นโครงการเพิ่มเติมสำหรับ cgd-egp
  --q <text>             คำค้นสำหรับ ckan-search
  --limit <N>            จำนวนรายการต่อหน้า (default: 20, max: 100)
  --max-pages <N>        จำนวนหน้าสูงสุดต่อรอบ (default: 5)
  --max-requests <N>     งบเรียก API สูงสุดต่อวัน (default: 900, hard cap: 950/1,000)
  --out <path>           บันทึกผลลัพธ์เป็นไฟล์ JSON
  --help, -h             แสดงวิธีใช้งาน

Security & Quota:
  - อ่าน API Key จากตัวแปรแวดล้อม DGA_API_KEY เท่านั้น (ไม่ฝังคีย์ลงในโค้ดหรือ Git)
  - บันทึกยอดการใช้งานรายวันใน data/state/dga_quota_YYYY-MM-DD.json (ถูก ignore โดย Git)
`);
  process.exit(0);
}

const apiKey = String(process.env.DGA_API_KEY || '').trim();
const mode = getFlag('mode', 'test').trim().toLowerCase();
const year = getFlag('year', '2569').trim();
const province = getFlag('province', '').trim();
const keyword = getFlag('keyword', '').trim();
const query = getFlag('q', 'งบประมาณ').trim();
const limit = Math.min(100, Math.max(1, Number(getFlag('limit', '20')) || 20));
const maxPages = Math.max(1, Number(getFlag('max-pages', '5')) || 5);
const requestedCap = Number(getFlag('max-requests', '900')) || 900;
const dailyCap = Math.min(HARD_DAILY_CAP, Math.max(1, requestedCap));
const outPath = getFlag('out', '').trim();

if (!apiKey) {
  console.error(
    '[sync-dga-local] Error: ไม่พบตัวแปรแวดล้อม DGA_API_KEY\n' +
      'กรุณากำหนดก่อนรัน เช่น:\n' +
      '  export DGA_API_KEY="YOUR_DGA_API_KEY"\n' +
      '  node scripts/sync-dga-local.mjs --mode test'
  );
  process.exit(1);
}

function getQuotaPath() {
  const today = new Date().toISOString().slice(0, 10);
  const dir = path.resolve(process.cwd(), 'data/state');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `dga_quota_${today}.json`);
}

function loadQuota() {
  const file = getQuotaPath();
  if (!fs.existsSync(file)) {
    return { date: new Date().toISOString().slice(0, 10), used: 0, limit: DGA_DAILY_LIMIT, cap: dailyCap, log: [] };
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return { date: new Date().toISOString().slice(0, 10), used: 0, limit: DGA_DAILY_LIMIT, cap: dailyCap, log: [] };
  }
}

function saveQuota(q) {
  q.cap = dailyCap;
  fs.writeFileSync(getQuotaPath(), JSON.stringify(q, null, 2));
}

async function dgaFetch(url, quota) {
  if (quota.used >= dailyCap) {
    throw new Error(`Daily quota safety cap reached (${quota.used}/${dailyCap}, DGA limit=${DGA_DAILY_LIMIT})`);
  }
  quota.used += 1;
  quota.log.push({ at: new Date().toISOString(), url: url.replace(apiKey, '***') });
  if (quota.log.length > 100) quota.log = quota.log.slice(-100);
  saveQuota(quota);

  const res = await fetch(url, {
    headers: {
      'api-key': apiKey,
      Accept: 'application/json',
      'User-Agent': 'ThaiGovDataHub-LocalCLI/3.3',
    },
    signal: AbortSignal.timeout(25000),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 240)}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Non-JSON response (possible WAF challenge): ${text.slice(0, 200)}`);
  }
}

async function main() {
  const quota = loadQuota();
  console.log(`[sync-dga-local] mode=${mode} quotaUsed=${quota.used}/${dailyCap} (DGA limit ${DGA_DAILY_LIMIT}/day)`);

  let payload = null;

  if (mode === 'test') {
    const url = `https://opend.data.go.th/get-ckan/datastore_search?resource_id=test&limit=1`;
    const ckanUrl = `https://opend.data.go.th/get-ckan/package_search?q=${encodeURIComponent('งบประมาณ')}&rows=3`;
    const data = await dgaFetch(ckanUrl, quota).catch(async (err) => {
      console.warn('[sync-dga-local] CKAN test warning:', err.message);
      return await dgaFetch(url, quota);
    });
    payload = { ok: true, mode, quota_used: quota.used, sample: data?.result?.results?.map((r) => r.title) || data };
  } else if (mode === 'ckan-search') {
    const url = `https://opend.data.go.th/get-ckan/package_search?q=${encodeURIComponent(query)}&rows=${limit}`;
    const data = await dgaFetch(url, quota);
    payload = {
      ok: true,
      mode,
      query,
      count: data?.result?.count ?? 0,
      results: (data?.result?.results || []).map((r) => ({
        id: r.id,
        name: r.name,
        title: r.title,
        org: r.organization?.title || '',
        resources: (r.resources || []).map((x) => ({ format: x.format, url: x.url, name: x.name })),
      })),
    };
  } else if (mode === 'cgd-egp') {
    const rows = [];
    for (let page = 1; page <= maxPages; page++) {
      if (quota.used >= dailyCap) break;
      const offset = (page - 1) * limit;
      const params = new URLSearchParams({
        year,
        limit: String(limit),
        offset: String(offset),
      });
      if (province) params.set('province', province);
      if (keyword) params.set('keyword', keyword);
      const url = `https://opend.data.go.th/govspending/cgdcontract?${params.toString()}`;
      const data = await dgaFetch(url, quota);
      const batch = Array.isArray(data?.result) ? data.result : Array.isArray(data?.data) ? data.data : [];
      rows.push(...batch);
      console.log(`[sync-dga-local] page=${page} fetched=${batch.length} total=${rows.length} quota=${quota.used}/${dailyCap}`);
      if (batch.length < limit) break;
    }
    payload = { ok: true, mode, year, province, keyword, count: rows.length, rows };
  } else {
    throw new Error(`Unknown --mode "${mode}". Use test | cgd-egp | ckan-search`);
  }

  if (outPath) {
    const resolved = path.resolve(outPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, JSON.stringify(payload, null, 2));
    console.log(`[sync-dga-local] Saved output to ${resolved}`);
  } else {
    console.log(JSON.stringify(payload, null, 2).slice(0, 3000));
  }
}

main().catch((err) => {
  console.error('[sync-dga-local] ERROR:', err.message);
  process.exit(1);
});
