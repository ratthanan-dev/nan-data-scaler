import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import JSZip from 'jszip';
import { PROVINCES } from './provinces.mjs';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

const CGD_PORTAL_URL = 'https://process5.gprocurement.go.th/egp-ogpc01-web/service-catalog/batch-file-list';
const CGD_LICENSE = 'Open Government Data (กรมบัญชีกลาง กระทรวงการคลัง — e-GP Data Gateway)';
const CGD_ORG = 'กรมบัญชีกลาง (Comptroller General\'s Department — e-GP)';

const THAI_MONTHS = [
  '',
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
];

function parseNum(s) {
  const cleaned = String(s || '').trim().replace(/,/g, '');
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function roundThb(v) {
  return Number(Number(v || 0).toFixed(2));
}

function roundM(v) {
  return Number((Number(v || 0) / 1_000_000).toFixed(2));
}

function roundPct(v) {
  return Number(Number(v || 0).toFixed(2));
}

function sanitize(s) {
  return String(s || '')
    .replace(/\uFEFF/g, '')
    .replace(/\0/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatPeriodLabel(mmYyyy) {
  const m = String(mmYyyy || '').match(/^(\d{2})\/(\d{4})$/);
  if (!m) return { code: 'unknown', label: mmYyyy || 'ไม่ระบุงวด' };
  const monthIdx = Number(m[1]);
  const beYear = m[2];
  const monthName = THAI_MONTHS[monthIdx] || m[1];
  return { code: `${beYear}${m[1]}`, label: `${monthName} ${beYear} (${beYear}${m[1]})` };
}

/**
 * Reads only the first line of a pipe-delimited CSV file to detect its role
 * purely from header columns (never trusting filename, since CGD swaps files #3 and #4).
 */
async function detectCsvRole(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(16384);
    const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
    const text = buf.subarray(0, bytesRead).toString('utf8').replace(/^\uFEFF/, '');
    const firstLine = text.split(/\r?\n/)[0] || '';
    const cols = firstLine.split('|').map((c) => sanitize(c));
    const colSet = new Set(cols);
    if (colSet.has('เลขที่โครงการ') && colSet.has('จังหวัดของหน่วยงานย่อย') && colSet.has('มูลค่าสัญญา')) {
      return { role: 'master', cols };
    }
    if (colSet.has('เลขที่โครงการ') && (colSet.has('ชื่อผู้เสนอราคา') || colSet.has('ราคาที่เสนอ'))) {
      return { role: 'bidders', cols };
    }
    if (colSet.has('เลขที่โครงการ') && colSet.has('เลขคุมสัญญาบน_EGP') && !colSet.has('มูลค่าสัญญา')) {
      return { role: 'completed', cols };
    }
    if (colSet.has('เลขที่โครงการ') && colSet.has('ละติจูด') && colSet.has('ลองติจูด')) {
      return { role: 'coords', cols };
    }
    return { role: 'unknown', cols };
  } finally {
    fs.closeSync(fd);
  }
}

async function expandInputCsvFiles(inputPaths, tempDirs) {
  const csvCandidates = [];
  for (const rawPath of inputPaths) {
    if (!rawPath) continue;
    const resolved = path.resolve(rawPath);
    if (!fs.existsSync(resolved)) {
      console.warn(`[cgd-egp] Path not found (skipped): ${resolved}`);
      continue;
    }
    const stat = fs.statSync(resolved);
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(resolved)) {
        const full = path.join(resolved, entry);
        const st = fs.statSync(full);
        if (!st.isFile()) continue;
        const lower = entry.toLowerCase();
        if (lower.endsWith('.csv')) csvCandidates.push(full);
        else if (lower.endsWith('.zip')) {
          const extracted = await extractZipCsvs(full, tempDirs);
          csvCandidates.push(...extracted);
        }
      }
    } else if (stat.isFile()) {
      const lower = resolved.toLowerCase();
      if (lower.endsWith('.csv')) csvCandidates.push(resolved);
      else if (lower.endsWith('.zip')) {
        const extracted = await extractZipCsvs(resolved, tempDirs);
        csvCandidates.push(...extracted);
      }
    }
  }
  return [...new Set(csvCandidates)];
}

async function extractZipCsvs(zipPath, tempDirs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cgd-egp-'));
  tempDirs.push(dir);
  const data = fs.readFileSync(zipPath);
  const zip = await JSZip.loadAsync(data);
  const out = [];
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir || !name.toLowerCase().endsWith('.csv')) continue;
    const safeName = `${out.length}_${path.basename(name)}`;
    const dest = path.join(dir, safeName);
    const buf = await entry.async('nodebuffer');
    fs.writeFileSync(dest, buf);
    out.push(dest);
  }
  return out;
}

function createLineReader(filePath) {
  return readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 1024 * 256 }),
    crlfDelay: Infinity,
  });
}

function trimTopList(list, limit, maxBeforeTrim) {
  if (list.length >= maxBeforeTrim) {
    list.sort((a, b) => b.rankVal - a.rankVal);
    list.length = limit;
    return list[limit - 1]?.rankVal || 0;
  }
  return list.length === limit ? list[limit - 1]?.rankVal || 0 : 0;
}

/**
 * Memory-safe 4-pass streaming parser for CGD e-GP Open Data Batch CSV dumps.
 * Joins master contracts, bidder lists, completed contracts, and construction GPS coordinates
 * across all 77 Thai provinces while fixing CGD's upstream filename & lat/lon swaps.
 */
export async function buildCgdEgpBundle({
  inputPaths = [],
  targetSlugs = null,
  existingMonthlyRows = [],
  existingProvinceMonthlyRows = [],
} = {}) {
  const nowIso = new Date().toISOString();
  const tempDirs = [];
  const datasets = [];
  const resources = [];
  const tabularRecords = [];
  const sourceResults = {};

  try {
    const csvFiles = await expandInputCsvFiles(inputPaths, tempDirs);
    const roleMap = { master: null, bidders: null, completed: null, coords: null };
    const detectedLog = [];

    for (const f of csvFiles) {
      const info = await detectCsvRole(f);
      if (info.role !== 'unknown' && !roleMap[info.role]) {
        roleMap[info.role] = f;
        detectedLog.push(`${info.role}=${path.basename(f)} (${info.cols.length} cols)`);
      }
    }

    if (!roleMap.master) {
      throw new Error(
        `Master CGD e-GP contracts CSV not found in [${inputPaths.join(', ')}]. Detected: ${detectedLog.join(', ') || 'none'}`
      );
    }

    console.log(`[cgd-egp] Detected CSV roles by header: ${detectedLog.join(' | ')}`);

    // Pass 1: Construction GPS coordinates (auto-fix CGD swapped lat/lon!)
    const coordsMap = new Map();
    let gpsRows = 0;
    let gpsSwappedCount = 0;
    let gpsSkippedCount = 0;

    if (roleMap.coords) {
      let isFirst = true;
      for await (const rawLine of createLineReader(roleMap.coords)) {
        if (isFirst) {
          isFirst = false;
          continue;
        }
        if (!rawLine || rawLine.includes('\0')) {
          if (rawLine) gpsSkippedCount += 1;
          continue;
        }
        const parts = rawLine.split('|');
        if (parts.length < 5) {
          gpsSkippedCount += 1;
          continue;
        }
        gpsRows += 1;
        const pid = sanitize(parts[0]);
        if (!pid) continue;
        const c3 = parseNum(parts[3]);
        const c4 = parseNum(parts[4]);
        let lat = c3;
        let lon = c4;
        // Upstream CGD bug: ละติจูด contains longitude (~97-106) and ลองติจูด contains latitude (~5-21)
        if (c3 >= 95 && c3 <= 107 && c4 >= 5 && c4 <= 21) {
          lat = c4;
          lon = c3;
          gpsSwappedCount += 1;
        }
        if (lat >= 5 && lat <= 21.5 && lon >= 97 && lon <= 106.5 && !coordsMap.has(pid)) {
          coordsMap.set(pid, {
            lat: Number(lat.toFixed(6)),
            lon: Number(lon.toFixed(6)),
            kind: sanitize(parts[1]) || 'จุด',
          });
        }
      }
      console.log(
        `[cgd-egp] Pass 1 (coords): rows=${gpsRows.toLocaleString()} uniqueProjects=${coordsMap.size.toLocaleString()} swapped=${gpsSwappedCount.toLocaleString()} skipped=${gpsSkippedCount}`
      );
    }

    // Pass 2: Completed contracts
    const completedKeys = new Set();
    const completedPids = new Set();
    let completedRows = 0;
    let completedSkipped = 0;

    if (roleMap.completed) {
      let isFirst = true;
      for await (const rawLine of createLineReader(roleMap.completed)) {
        if (isFirst) {
          isFirst = false;
          continue;
        }
        if (!rawLine || rawLine.includes('\0')) {
          if (rawLine) completedSkipped += 1;
          continue;
        }
        const parts = rawLine.split('|');
        if (parts.length < 2) {
          completedSkipped += 1;
          continue;
        }
        completedRows += 1;
        const pid = sanitize(parts[0]);
        const ctrlId = sanitize(parts[1]);
        if (!pid) continue;
        if (ctrlId) completedKeys.add(`${pid}|${ctrlId}`);
        else completedPids.add(pid);
      }
      console.log(
        `[cgd-egp] Pass 2 (completed): rows=${completedRows.toLocaleString()} uniqueKeys=${completedKeys.size.toLocaleString()} skipped=${completedSkipped}`
      );
    }

    // Pass 3: Bidders per project (dedup by tax ID or name)
    const biddersByPid = new Map();
    let bidderRows = 0;
    let skippedBidderRows = 0;

    if (roleMap.bidders) {
      let isFirst = true;
      for await (const rawLine of createLineReader(roleMap.bidders)) {
        if (isFirst) {
          isFirst = false;
          continue;
        }
        if (!rawLine || rawLine.includes('\0')) {
          if (rawLine) skippedBidderRows += 1;
          continue;
        }
        const parts = rawLine.split('|');
        if (parts.length !== 7) {
          skippedBidderRows += 1;
          continue;
        }
        bidderRows += 1;
        const pid = sanitize(parts[0]);
        const taxId = sanitize(parts[3]);
        const bidderName = sanitize(parts[4]);
        const bKey = taxId || bidderName;
        if (!pid || !bKey) continue;
        let set = biddersByPid.get(pid);
        if (!set) {
          set = new Set();
          biddersByPid.set(pid, set);
        }
        set.add(bKey);
      }
      console.log(
        `[cgd-egp] Pass 3 (bidders): rows=${bidderRows.toLocaleString()} uniqueProjects=${biddersByPid.size.toLocaleString()} skipped=${skippedBidderRows}`
      );
    }

    // Pass 4: Master contracts across all 77 provinces
    const provinceByNameTh = new Map(PROVINCES.map((p) => [p.name_th.trim(), p]));
    const byProvince = new Map();
    for (const p of PROVINCES) {
      byProvince.set(p.slug, {
        prov: p,
        projectPids: new Set(),
        contracts: 0,
        budgetThb: 0,
        contractThb: 0,
        directCount: 0,
        directThb: 0,
        ebiddingCount: 0,
        ebiddingThb: 0,
        selectiveCount: 0,
        selectiveThb: 0,
        singleBidderEbiddingPids: new Set(),
        singleBidderEbiddingThb: 0,
        constructionGpsPids: new Set(),
        completedCount: 0,
        topContracts: [],
        agencies: new Map(),
        contractors: new Map(),
      });
    }

    const natAgencies = new Map();
    const natContractors = new Map();
    let natTopContracts = [];
    let natTopMin = 0;
    let natSingleBidderTop = [];
    let natSbMin = 0;
    const byDeptType = new Map();
    const byMethod = new Map();
    const byProcType = new Map();
    const signMonthCounts = new Map();
    const unmatchedProvinceCounts = new Map();

    const seenContracts = new Set();
    const seenProjects = new Set();
    const natSingleBidderPids = new Set();
    let natSingleBidderThb = 0;

    let validContracts = 0;
    let duplicateContracts = 0;
    let skippedMasterRows = 0;
    let totalBudgetThb = 0;
    let totalContractThb = 0;
    let totalCompletedContracts = 0;
    let totalEbiddingContracts = 0;
    let totalEbiddingThb = 0;
    let totalDirectContracts = 0;
    let totalDirectThb = 0;
    let totalSelectiveContracts = 0;
    let totalSelectiveThb = 0;
    const natGpsMatchedPids = new Set();

    let isFirst = true;
    for await (const rawLine of createLineReader(roleMap.master)) {
      if (isFirst) {
        isFirst = false;
        continue;
      }
      if (!rawLine) continue;
      if (rawLine.includes('\0')) {
        skippedMasterRows += 1;
        continue;
      }
      const parts = rawLine.split('|');
      if (parts.length !== 23) {
        skippedMasterRows += 1;
        continue;
      }

      const pid = sanitize(parts[0]);
      const title = sanitize(parts[1]).slice(0, 260);
      const deptType = sanitize(parts[2]) || 'ไม่ระบุประเภท';
      const deptName = sanitize(parts[4]) || 'ไม่ระบุหน่วยงาน';
      const subDeptName = sanitize(parts[6]) || deptName;
      const district = sanitize(parts[8]) || '—';
      const provinceTh = sanitize(parts[9]);
      const budget = parseNum(parts[11]);
      const medianPrice = parseNum(parts[12]);
      const method = sanitize(parts[13]) || 'ไม่ระบุวิธี';
      const procType = sanitize(parts[14]) || 'ไม่ระบุประเภทจัดหา';
      const vendorTaxId = sanitize(parts[15]);
      const vendorName = sanitize(parts[16]) || 'ไม่ระบุคู่สัญญา';
      const contractVal = parseNum(parts[17]);
      const ctrlId = sanitize(parts[18]);
      const contractNo = sanitize(parts[19]);
      const signDate = sanitize(parts[20]);
      const vendorType = sanitize(parts[22]) || 'ไม่ระบุ';

      const contractKey = ctrlId ? `${pid}|${ctrlId}` : `${pid}|${vendorTaxId}|${contractNo}|${contractVal}`;
      if (seenContracts.has(contractKey)) {
        duplicateContracts += 1;
        continue;
      }
      seenContracts.add(contractKey);

      const provObj = provinceByNameTh.get(provinceTh);
      if (!provObj) {
        unmatchedProvinceCounts.set(provinceTh || '<empty>', (unmatchedProvinceCounts.get(provinceTh || '<empty>') || 0) + 1);
        continue;
      }

      validContracts += 1;
      const isNewProject = !seenProjects.has(pid);
      if (isNewProject) {
        seenProjects.add(pid);
        totalBudgetThb += budget;
      }
      totalContractThb += contractVal;

      if (signDate.length >= 10) {
        const mmYyyy = signDate.slice(3, 10);
        signMonthCounts.set(mmYyyy, (signMonthCounts.get(mmYyyy) || 0) + 1);
      }

      const isEbidding = method.includes('e-bidding') || method.includes('ประกวดราคาอิเล็กทรอนิกส์');
      const isDirect = method.includes('เฉพาะเจาะจง');
      const isSelective = method.includes('คัดเลือก');

      if (isEbidding) {
        totalEbiddingContracts += 1;
        totalEbiddingThb += contractVal;
      } else if (isDirect) {
        totalDirectContracts += 1;
        totalDirectThb += contractVal;
      } else if (isSelective) {
        totalSelectiveContracts += 1;
        totalSelectiveThb += contractVal;
      }

      const mRec = byMethod.get(method) || { count: 0, valueThb: 0 };
      mRec.count += 1;
      mRec.valueThb += contractVal;
      byMethod.set(method, mRec);

      const dtRec = byDeptType.get(deptType) || { count: 0, valueThb: 0 };
      dtRec.count += 1;
      dtRec.valueThb += contractVal;
      byDeptType.set(deptType, dtRec);

      const ptRec = byProcType.get(procType) || { count: 0, valueThb: 0 };
      ptRec.count += 1;
      ptRec.valueThb += contractVal;
      byProcType.set(procType, ptRec);

      const bidderCount = biddersByPid.has(pid) ? biddersByPid.get(pid).size : null;
      const isSingleBidderEbidding = isEbidding && bidderCount === 1;
      const isCompleted = completedKeys.has(`${pid}|${ctrlId}`) || (!ctrlId && completedPids.has(pid));
      if (isCompleted) totalCompletedContracts += 1;

      const gps = coordsMap.get(pid) || null;
      const gpsStr = gps ? `${gps.lat}, ${gps.lon}` : '—';
      if (gps) natGpsMatchedPids.add(pid);

      if (isSingleBidderEbidding) {
        natSingleBidderPids.add(pid);
        natSingleBidderThb += contractVal;
      }

      // Per-province aggregation
      const pb = byProvince.get(provObj.slug);
      const isNewProvProj = !pb.projectPids.has(pid);
      if (isNewProvProj) {
        pb.projectPids.add(pid);
        pb.budgetThb += budget;
      }
      pb.contracts += 1;
      pb.contractThb += contractVal;
      if (isEbidding) {
        pb.ebiddingCount += 1;
        pb.ebiddingThb += contractVal;
      } else if (isDirect) {
        pb.directCount += 1;
        pb.directThb += contractVal;
      } else if (isSelective) {
        pb.selectiveCount += 1;
        pb.selectiveThb += contractVal;
      }
      if (isSingleBidderEbidding) {
        pb.singleBidderEbiddingPids.add(pid);
        pb.singleBidderEbiddingThb += contractVal;
      }
      if (gps) pb.constructionGpsPids.add(pid);
      if (isCompleted) pb.completedCount += 1;

      // Per-province agency
      let pAg = pb.agencies.get(deptName);
      if (!pAg) {
        pAg = { name: deptName, deptType, contracts: 0, valueThb: 0, directCount: 0, ebiddingCount: 0 };
        pb.agencies.set(deptName, pAg);
      }
      pAg.contracts += 1;
      pAg.valueThb += contractVal;
      if (isDirect) pAg.directCount += 1;
      if (isEbidding) pAg.ebiddingCount += 1;

      // Per-province contractor
      const cKey = vendorTaxId || vendorName;
      let pCo = pb.contractors.get(cKey);
      if (!pCo) {
        pCo = { name: vendorName, taxId: vendorTaxId || '—', vendorType, contracts: 0, valueThb: 0 };
        pb.contractors.set(cKey, pCo);
      }
      pCo.contracts += 1;
      pCo.valueThb += contractVal;

      // Per-province top contracts
      if (contractVal > 0 && (pb.topContracts.length < 30 || contractVal > (pb.minTopVal || 0))) {
        pb.topContracts.push({
          rankVal: contractVal,
          pid,
          district,
          deptName,
          subDeptName,
          title,
          vendorName,
          method,
          procType,
          budget,
          contractVal,
          bidderCount,
          signDate,
          isCompleted,
          gpsStr,
        });
        if (pb.topContracts.length >= 120) {
          pb.topContracts.sort((a, b) => b.rankVal - a.rankVal);
          pb.topContracts.length = 30;
          pb.minTopVal = pb.topContracts[29]?.rankVal || 0;
        }
      }

      // National agency
      let nAg = natAgencies.get(deptName);
      if (!nAg) {
        nAg = {
          name: deptName,
          deptType,
          primaryProvince: provinceTh,
          provCounts: new Map(),
          contracts: 0,
          valueThb: 0,
          directCount: 0,
          ebiddingCount: 0,
          singleBidderEbiddingPids: new Set(),
        };
        natAgencies.set(deptName, nAg);
      }
      nAg.contracts += 1;
      nAg.valueThb += contractVal;
      nAg.provCounts.set(provinceTh, (nAg.provCounts.get(provinceTh) || 0) + 1);
      if (isDirect) nAg.directCount += 1;
      if (isEbidding) nAg.ebiddingCount += 1;
      if (isSingleBidderEbidding) nAg.singleBidderEbiddingPids.add(pid);

      // National contractor
      let nCo = natContractors.get(cKey);
      if (!nCo) {
        nCo = {
          name: vendorName,
          taxId: vendorTaxId || '—',
          vendorType,
          contracts: 0,
          valueThb: 0,
          agencies: new Set(),
          provinces: new Set(),
        };
        natContractors.set(cKey, nCo);
      }
      nCo.contracts += 1;
      nCo.valueThb += contractVal;
      nCo.agencies.add(deptName);
      nCo.provinces.add(provObj.slug);

      // National top contracts
      if (contractVal > 0 && (natTopContracts.length < 200 || contractVal > natTopMin)) {
        natTopContracts.push({
          rankVal: contractVal,
          pid,
          provinceTh,
          deptName,
          subDeptName,
          title,
          vendorName,
          method,
          procType,
          budget,
          contractVal,
          bidderCount,
          signDate,
          isCompleted,
          gpsStr,
        });
        if (natTopContracts.length >= 600) {
          natTopMin = trimTopList(natTopContracts, 200, 600);
        }
      }

      // National single-bidder e-bidding top contracts
      if (
        isSingleBidderEbidding &&
        contractVal > 0 &&
        (natSingleBidderTop.length < 150 || contractVal > natSbMin)
      ) {
        natSingleBidderTop.push({
          rankVal: contractVal,
          pid,
          provinceTh,
          deptName,
          title,
          vendorName,
          budget,
          medianPrice,
          contractVal,
          signDate,
          gpsStr,
        });
        if (natSingleBidderTop.length >= 450) {
          natSbMin = trimTopList(natSingleBidderTop, 150, 450);
        }
      }
    }

    natTopContracts.sort((a, b) => b.rankVal - a.rankVal);
    natTopContracts = natTopContracts.slice(0, 200);
    natSingleBidderTop.sort((a, b) => b.rankVal - a.rankVal);
    natSingleBidderTop = natSingleBidderTop.slice(0, 150);

    const dominantMonthEntry = [...signMonthCounts.entries()].sort((a, b) => b[1] - a[1])[0] || ['10/2569', 0];
    const period = formatPeriodLabel(dominantMonthEntry[0]);
    const matchedProvinces = [...byProvince.values()].filter((x) => x.contracts > 0).length;
    const unmatchedList = [...unmatchedProvinceCounts.entries()];

    console.log(
      `[cgd-egp] Pass 4 (master): validContracts=${validContracts.toLocaleString()} uniqueProjects=${seenProjects.size.toLocaleString()} ` +
        `budget=${roundM(totalBudgetThb).toLocaleString()}M contract=${roundM(totalContractThb).toLocaleString()}M ` +
        `singleBidder=${natSingleBidderPids.size.toLocaleString()} (${roundM(natSingleBidderThb).toLocaleString()}M) ` +
        `matchedProv=${matchedProvinces}/77 unmatched=${unmatchedList.length} skipped=${skippedMasterRows}`
    );

    const seedBase = `${period.code}:${validContracts}:${seenProjects.size}:${roundM(totalBudgetThb)}:${roundM(totalContractThb)}:${natSingleBidderPids.size}:${gpsSwappedCount}`;

    const methodSummary = Object.fromEntries(
      [...byMethod.entries()]
        .sort((a, b) => b[1].valueThb - a[1].valueThb)
        .map(([k, v]) => [k, { contracts: v.count, value_million_thb: roundM(v.valueThb) }])
    );
    const deptTypeSummary = Object.fromEntries(
      [...byDeptType.entries()]
        .sort((a, b) => b[1].valueThb - a[1].valueThb)
        .map(([k, v]) => [k, { contracts: v.count, value_million_thb: roundM(v.valueThb) }])
    );
    const procTypeSummary = Object.fromEntries(
      [...byProcType.entries()]
        .sort((a, b) => b[1].valueThb - a[1].valueThb)
        .map(([k, v]) => [k, { contracts: v.count, value_million_thb: roundM(v.valueThb) }])
    );

    const includeNational = !targetSlugs || targetSlugs.length === 0 || targetSlugs.includes('bangkok') || targetSlugs.length >= PROVINCES.length;
    const provinceSlugsToEmit =
      targetSlugs && targetSlugs.length > 0
        ? PROVINCES.map((p) => p.slug).filter((s) => targetSlugs.includes(s))
        : PROVINCES.map((p) => p.slug);

    async function pushDataset({
      id,
      externalId,
      provinceSlug,
      sourceId,
      title,
      description,
      tags,
      columns,
      rows,
      rowCount,
      rawMetadata,
      searchExtras,
      extractedPreview,
      rowTextFn,
    }) {
      const contentHash = crypto.createHash('sha256').update(`${id}:${seedBase}:${rows.length}`).digest('hex');
      const searchText = [title, description, ...searchExtras].join(' ').slice(0, 4000);
      const emb = await generateEmbedding(searchText);
      const resId = `${id}:res:table`;

      datasets.push({
        id,
        external_id: externalId,
        province_slug: provinceSlug,
        source_id: sourceId,
        title,
        description,
        organization: CGD_ORG,
        category: 'economy',
        tags,
        formats: ['CSV', 'TABLE'],
        license: CGD_LICENSE,
        update_frequency: 'monthly',
        source_url: CGD_PORTAL_URL,
        source_created_at: nowIso,
        source_modified_at: nowIso,
        content_hash: contentHash,
        search_text: searchText,
        embedding: formatEmbeddingForDb(emb),
        raw_metadata: rawMetadata,
        fetched_at: nowIso,
        updated_at: nowIso,
      });

      resources.push({
        id: resId,
        dataset_id: id,
        name: title.slice(0, 180),
        format: 'TABLE',
        url: CGD_PORTAL_URL,
        size_bytes: null,
        mimetype: 'application/json',
        last_modified: nowIso,
        row_count: rowCount ?? rows.length,
        columns,
        extracted_text: extractedPreview.slice(0, 2000),
        content_hash: contentHash,
        hydrated_at: nowIso,
      });

      for (let i = 0; i < rows.length; i++) {
        const rec = rows[i];
        tabularRecords.push({
          dataset_id: id,
          resource_id: resId,
          province_slug: provinceSlug,
          row_index: i + 1,
          record_data: rec,
          row_text: rowTextFn(rec).slice(0, 1500),
        });
      }
    }

    if (includeNational) {
      // 1. 77-Province Summary
      const provSorted = [...byProvince.values()].sort((a, b) => b.contractThb - a.contractThb);
      const provCols = [
        'อันดับ',
        'จังหวัด',
        'province_slug',
        'ภาค',
        'งวดข้อมูล',
        'จำนวนโครงการ',
        'จำนวนสัญญา',
        'วงเงินงบประมาณรวม (ล้านบาท)',
        'มูลค่าสัญญารวม (ล้านบาท)',
        'ประหยัดงบ (%)',
        'วิธีเฉพาะเจาะจง (สัญญา)',
        'วิธีเฉพาะเจาะจง (ล้านบาท)',
        'วิธี e-bidding (สัญญา)',
        'วิธี e-bidding (ล้านบาท)',
        'e-bidding ผู้เสนอราคารายเดียว (โครงการ)',
        'โครงการก่อสร้างมีพิกัด GPS',
        'สัญญาเสร็จสิ้นแล้ว',
      ];
      const provRows = provSorted.map((pb, idx) => {
        const savePct = pb.budgetThb > 0 ? ((pb.budgetThb - pb.contractThb) / pb.budgetThb) * 100 : 0;
        return {
          อันดับ: idx + 1,
          จังหวัด: pb.prov.name_th,
          province_slug: pb.prov.slug,
          ภาค: pb.prov.region,
          งวดข้อมูล: period.code,
          จำนวนโครงการ: pb.projectPids.size,
          จำนวนสัญญา: pb.contracts,
          'วงเงินงบประมาณรวม (ล้านบาท)': roundM(pb.budgetThb),
          'มูลค่าสัญญารวม (ล้านบาท)': roundM(pb.contractThb),
          'ประหยัดงบ (%)': roundPct(savePct),
          'วิธีเฉพาะเจาะจง (สัญญา)': pb.directCount,
          'วิธีเฉพาะเจาะจง (ล้านบาท)': roundM(pb.directThb),
          'วิธี e-bidding (สัญญา)': pb.ebiddingCount,
          'วิธี e-bidding (ล้านบาท)': roundM(pb.ebiddingThb),
          'e-bidding ผู้เสนอราคารายเดียว (โครงการ)': pb.singleBidderEbiddingPids.size,
          โครงการก่อสร้างมีพิกัด_GPS: pb.constructionGpsPids.size,
          สัญญาเสร็จสิ้นแล้ว: pb.completedCount,
        };
      });
      // Match exact requested column label with space
      const provRowsExact = provRows.map(({ โครงการก่อสร้างมีพิกัด_GPS, ...rest }) => ({
        ...rest,
        'โครงการก่อสร้างมีพิกัด GPS': โครงการก่อสร้างมีพิกัด_GPS,
      }));

      await pushDataset({
        id: 'bangkok:egp:provinces_summary',
        externalId: 'cgd_egp_provinces_summary',
        provinceSlug: 'bangkok',
        sourceId: 'bangkok_govspending',
        title: `สรุปจัดซื้อจัดจ้างภาครัฐ e-GP 77 จังหวัด ประจำเดือน${period.label} (${validContracts.toLocaleString()} สัญญา)`,
        description:
          `ข้อมูลเปิดทางการจากกรมบัญชีกลาง (e-GP Data Gateway) ประจำเดือน${period.label} ครอบคลุมครบ ${matchedProvinces}/77 จังหวัด รวม ${seenProjects.size.toLocaleString()} โครงการ (${validContracts.toLocaleString()} สัญญา) วงเงินงบประมาณรวม ${roundM(totalBudgetThb).toLocaleString()} ล้านบาท (ตัดซ้ำตามเลขที่โครงการแล้ว) มูลค่าสัญญารวม ${roundM(totalContractThb).toLocaleString()} ล้านบาท โดยวิธีเฉพาะเจาะจง ${totalDirectContracts.toLocaleString()} สัญญา (${roundM(totalDirectThb).toLocaleString()} ล้านบาท) และ e-bidding ${totalEbiddingContracts.toLocaleString()} สัญญา (${roundM(totalEbiddingThb).toLocaleString()} ล้านบาท)`,
        tags: ['e-GP', 'จัดซื้อจัดจ้าง', 'กรมบัญชีกลาง', '77 จังหวัด', 'e-bidding', 'เฉพาะเจาะจง', 'งบประมาณภาครัฐ', period.code],
        columns: provCols,
        rows: provRowsExact,
        rowCount: provRowsExact.length,
        rawMetadata: {
          period_code: period.code,
          period_label: period.label,
          matched_provinces: matchedProvinces,
          unique_projects: seenProjects.size,
          valid_contracts: validContracts,
          duplicate_contracts: duplicateContracts,
          total_budget_million_thb: roundM(totalBudgetThb),
          total_contract_million_thb: roundM(totalContractThb),
          total_direct_contracts: totalDirectContracts,
          total_direct_million_thb: roundM(totalDirectThb),
          total_ebidding_contracts: totalEbiddingContracts,
          total_ebidding_million_thb: roundM(totalEbiddingThb),
          total_selective_contracts: totalSelectiveContracts,
          total_selective_million_thb: roundM(totalSelectiveThb),
          single_bidder_ebidding_projects: natSingleBidderPids.size,
          single_bidder_ebidding_million_thb: roundM(natSingleBidderThb),
          completed_contracts: totalCompletedContracts,
          gps_matched_projects: natGpsMatchedPids.size,
          gps_swapped_fixed: gpsSwappedCount,
          by_dept_type: deptTypeSummary,
          by_method: methodSummary,
          by_proc_type: procTypeSummary,
        },
        searchExtras: provRowsExact.slice(0, 30).map((r) => `${r.จังหวัด} ${r['มูลค่าสัญญารวม (ล้านบาท)']} ล้านบาท`),
        extractedPreview: provRowsExact
          .slice(0, 10)
          .map((r) => `${r.อันดับ}. ${r.จังหวัด} — ${r.จำนวนสัญญา.toLocaleString()} สัญญา · ${r['มูลค่าสัญญารวม (ล้านบาท)'].toLocaleString()} ล้านบาท`)
          .join('\n'),
        rowTextFn: (r) =>
          `${r.จังหวัด} ${r.province_slug} ${r.ภาค} e-GP สัญญา ${r.จำนวนสัญญา} งบ ${r['วงเงินงบประมาณรวม (ล้านบาท)']} ล้าน มูลค่าสัญญา ${r['มูลค่าสัญญารวม (ล้านบาท)']} ล้าน e-bidding ${r['วิธี e-bidding (สัญญา)']} เฉพาะเจาะจง ${r['วิธีเฉพาะเจาะจง (สัญญา)']} ผู้เสนอราคารายเดียว ${r['e-bidding ผู้เสนอราคารายเดียว (โครงการ)']}`,
      });

      // 2. Top 150 Agencies Nationwide
      const agSorted = [...natAgencies.values()]
        .map((a) => {
          const topProv = [...a.provCounts.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] || a.primaryProvince;
          return { ...a, topProv };
        })
        .sort((a, b) => b.valueThb - a.valueThb)
        .slice(0, 150);
      const agCols = [
        'อันดับ',
        'ชื่อหน่วยงาน',
        'ประเภทหน่วยงาน',
        'จังหวัดหลัก',
        'จำนวนสัญญา',
        'มูลค่าสัญญารวม (ล้านบาท)',
        'วิธีเฉพาะเจาะจง (สัญญา)',
        'วิธี e-bidding (สัญญา)',
        'e-bidding ผู้เสนอราคารายเดียว (โครงการ)',
      ];
      const agRows = agSorted.map((a, idx) => ({
        อันดับ: idx + 1,
        ชื่อหน่วยงาน: a.name,
        ประเภทหน่วยงาน: a.deptType,
        จังหวัดหลัก: a.topProv,
        จำนวนสัญญา: a.contracts,
        'มูลค่าสัญญารวม (ล้านบาท)': roundM(a.valueThb),
        'วิธีเฉพาะเจาะจง (สัญญา)': a.directCount,
        'วิธี e-bidding (สัญญา)': a.ebiddingCount,
        'e-bidding ผู้เสนอราคารายเดียว (โครงการ)': a.singleBidderEbiddingPids.size,
      }));
      await pushDataset({
        id: 'bangkok:egp:top_agencies',
        externalId: 'cgd_egp_top_agencies',
        provinceSlug: 'bangkok',
        sourceId: 'bangkok_govspending',
        title: `150 หน่วยงานภาครัฐที่มีมูลค่าสัญญา e-GP สูงสุดทั่วประเทศ (ประจำเดือน${period.label})`,
        description: `จัดอันดับ 150 หน่วยงานภาครัฐ (ส่วนราชการ, อปท., รัฐวิสาหกิจ, องค์การมหาชน) ที่มีมูลค่าสัญญาจัดซื้อจัดจ้างรวมสูงสุดในเดือน${period.label} จากข้อมูลเปิดกรมบัญชีกลาง e-GP`,
        tags: ['e-GP', 'หน่วยงานรัฐ', 'จัดซื้อจัดจ้าง', 'กรมบัญชีกลาง', '77 จังหวัด', period.code],
        columns: agCols,
        rows: agRows,
        rowCount: natAgencies.size,
        rawMetadata: { period_code: period.code, total_unique_agencies: natAgencies.size },
        searchExtras: agRows.slice(0, 25).map((r) => `${r.ชื่อหน่วยงาน} ${r.จังหวัดหลัก}`),
        extractedPreview: agRows
          .slice(0, 8)
          .map((r) => `${r.อันดับ}. ${r.ชื่อหน่วยงาน} (${r.จังหวัดหลัก}) — ${r['มูลค่าสัญญารวม (ล้านบาท)'].toLocaleString()} ล้านบาท`)
          .join('\n'),
        rowTextFn: (r) =>
          `${r.ชื่อหน่วยงาน} ${r.ประเภทหน่วยงาน} ${r.จังหวัดหลัก} สัญญา ${r.จำนวนสัญญา} มูลค่า ${r['มูลค่าสัญญารวม (ล้านบาท)']} ล้านบาท e-bidding ${r['วิธี e-bidding (สัญญา)']} เฉพาะเจาะจง ${r['วิธีเฉพาะเจาะจง (สัญญา)']}`,
      });

      // 3. Top 150 Contractors Nationwide
      const coSorted = [...natContractors.values()].sort((a, b) => b.valueThb - a.valueThb).slice(0, 150);
      const coCols = [
        'อันดับ',
        'ชื่อคู่สัญญา',
        'เลขประจำตัวผู้เสียภาษี',
        'ประเภทคู่สัญญา',
        'จำนวนสัญญา',
        'มูลค่าสัญญารวม (ล้านบาท)',
        'จำนวนหน่วยงานที่ทำสัญญา',
        'จำนวนจังหวัดที่รับงาน',
      ];
      const coRows = coSorted.map((c, idx) => ({
        อันดับ: idx + 1,
        ชื่อคู่สัญญา: c.name,
        เลขประจำตัวผู้เสียภาษี: c.taxId,
        ประเภทคู่สัญญา: c.vendorType,
        จำนวนสัญญา: c.contracts,
        'มูลค่าสัญญารวม (ล้านบาท)': roundM(c.valueThb),
        จำนวนหน่วยงานที่ทำสัญญา: c.agencies.size,
        จำนวนจังหวัดที่รับงาน: c.provinces.size,
      }));
      await pushDataset({
        id: 'bangkok:egp:top_contractors',
        externalId: 'cgd_egp_top_contractors',
        provinceSlug: 'bangkok',
        sourceId: 'bangkok_govspending',
        title: `150 คู่สัญญา/ผู้รับจ้างภาครัฐมูลค่าสูงสุดทั่วประเทศ e-GP (ประจำเดือน${period.label})`,
        description: `จัดอันดับบริษัทและผู้รับจ้างที่ลงนามสัญญาจัดซื้อจัดจ้างภาครัฐรวมมูลค่าสูงสุดทั่วประเทศในเดือน${period.label} จากข้อมูลทั้งหมด ${natContractors.size.toLocaleString()} ราย`,
        tags: ['e-GP', 'คู่สัญญา', 'ผู้รับจ้าง', 'กรมบัญชีกลาง', 'จัดซื้อจัดจ้าง', period.code],
        columns: coCols,
        rows: coRows,
        rowCount: natContractors.size,
        rawMetadata: { period_code: period.code, total_unique_contractors: natContractors.size },
        searchExtras: coRows.slice(0, 25).map((r) => `${r.ชื่อคู่สัญญา} ${r.เลขประจำตัวผู้เสียภาษี}`),
        extractedPreview: coRows
          .slice(0, 8)
          .map((r) => `${r.อันดับ}. ${r.ชื่อคู่สัญญา} — ${r['มูลค่าสัญญารวม (ล้านบาท)'].toLocaleString()} ล้านบาท (${r.จำนวนสัญญา} สัญญา)`)
          .join('\n'),
        rowTextFn: (r) =>
          `${r.ชื่อคู่สัญญา} ${r.เลขประจำตัวผู้เสียภาษี} ${r.ประเภทคู่สัญญา} สัญญา ${r.จำนวนสัญญา} มูลค่า ${r['มูลค่าสัญญารวม (ล้านบาท)']} ล้านบาท ${r.จำนวนจังหวัดที่รับงาน} จังหวัด`,
      });

      // 4. Top 200 Contracts Nationwide
      const ctCols = [
        'อันดับ',
        'เลขที่โครงการ',
        'จังหวัด',
        'หน่วยงาน',
        'หน่วยงานย่อย',
        'ชื่อโครงการ',
        'คู่สัญญา',
        'วิธีจัดซื้อจัดจ้าง',
        'ประเภทจัดหา',
        'งบประมาณ (บาท)',
        'มูลค่าสัญญา (บาท)',
        'จำนวนผู้เสนอราคา',
        'วันที่ลงนาม',
        'สถานะเสร็จสิ้น',
        'พิกัดก่อสร้าง (lat,lon)',
      ];
      const ctRows = natTopContracts.map((c, idx) => ({
        อันดับ: idx + 1,
        เลขที่โครงการ: c.pid,
        จังหวัด: c.provinceTh,
        หน่วยงาน: c.deptName,
        หน่วยงานย่อย: c.subDeptName,
        ชื่อโครงการ: c.title,
        คู่สัญญา: c.vendorName,
        วิธีจัดซื้อจัดจ้าง: c.method,
        ประเภทจัดหา: c.procType,
        'งบประมาณ (บาท)': roundThb(c.budget),
        'มูลค่าสัญญา (บาท)': roundThb(c.contractVal),
        จำนวนผู้เสนอราคา: c.bidderCount ?? '—',
        วันที่ลงนาม: c.signDate,
        สถานะเสร็จสิ้น: c.isCompleted ? 'เสร็จสิ้นแล้ว' : 'อยู่ระหว่างดำเนินการ/ไม่ระบุ',
        'พิกัดก่อสร้าง (lat,lon)': c.gpsStr,
      }));
      await pushDataset({
        id: 'bangkok:egp:national_top_contracts',
        externalId: 'cgd_egp_national_top_contracts',
        provinceSlug: 'bangkok',
        sourceId: 'bangkok_govspending',
        title: `200 สัญญาจัดซื้อจัดจ้างภาครัฐ e-GP มูลค่าสูงสุดทั่วประเทศ (ประจำเดือน${period.label})`,
        description: `รวม 200 โครงการ/สัญญาภาครัฐมูลค่าสูงที่สุดทั่วประเทศไทยในเดือน${period.label} เชื่อมข้อมูลจำนวนผู้เสนอราคา สถานะโครงการเสร็จสิ้น และพิกัดก่อสร้าง (แก้ไขการสลับละติจูด–ลองติจูดจากไฟล์ต้นฉบับกรมบัญชีกลางแล้ว)`,
        tags: ['e-GP', 'สัญญาภาครัฐ', 'กรมบัญชีกลาง', 'พิกัดก่อสร้าง', 'จัดซื้อจัดจ้าง', period.code],
        columns: ctCols,
        rows: ctRows,
        rowCount: validContracts,
        rawMetadata: { period_code: period.code, total_contracts: validContracts, gps_swapped_fixed: gpsSwappedCount },
        searchExtras: ctRows.slice(0, 20).map((r) => `${r.จังหวัด} ${r.หน่วยงาน} ${r.ชื่อโครงการ.slice(0, 80)} ${r.คู่สัญญา}`),
        extractedPreview: ctRows
          .slice(0, 6)
          .map((r) => `${r.อันดับ}. [${r.จังหวัด}] ${r.หน่วยงาน}: ${r.ชื่อโครงการ.slice(0, 70)} (${Number(r['มูลค่าสัญญา (บาท)']).toLocaleString()} บาท)`)
          .join('\n'),
        rowTextFn: (r) =>
          `${r.เลขที่โครงการ} ${r.จังหวัด} ${r.หน่วยงาน} ${r.หน่วยงานย่อย} ${r.ชื่อโครงการ} ${r.คู่สัญญา} ${r.วิธีจัดซื้อจัดจ้าง} ${r['มูลค่าสัญญา (บาท)']} บาท`,
      });

      // 5. Single-Bidder e-bidding Projects (Neutral statistical transparency framing)
      const sbCols = [
        'อันดับ',
        'เลขที่โครงการ',
        'จังหวัด',
        'หน่วยงาน',
        'ชื่อโครงการ',
        'คู่สัญญา',
        'งบประมาณ (บาท)',
        'ราคากลาง (บาท)',
        'มูลค่าสัญญา (บาท)',
        'ส่วนต่างจากราคากลาง (%)',
        'วันที่ลงนาม',
        'พิกัดก่อสร้าง (lat,lon)',
      ];
      const sbRows = natSingleBidderTop.map((c, idx) => {
        const diffPct = c.medianPrice > 0 ? ((c.contractVal - c.medianPrice) / c.medianPrice) * 100 : 0;
        return {
          อันดับ: idx + 1,
          เลขที่โครงการ: c.pid,
          จังหวัด: c.provinceTh,
          หน่วยงาน: c.deptName,
          ชื่อโครงการ: c.title,
          คู่สัญญา: c.vendorName,
          'งบประมาณ (บาท)': roundThb(c.budget),
          'ราคากลาง (บาท)': roundThb(c.medianPrice),
          'มูลค่าสัญญา (บาท)': roundThb(c.contractVal),
          'ส่วนต่างจากราคากลาง (%)': roundPct(diffPct),
          วันที่ลงนาม: c.signDate,
          'พิกัดก่อสร้าง (lat,lon)': c.gpsStr,
        };
      });
      await pushDataset({
        id: 'bangkok:egp:single_bidder_ebidding',
        externalId: 'cgd_egp_single_bidder_ebidding',
        provinceSlug: 'bangkok',
        sourceId: 'bangkok_govspending',
        title: `150 โครงการ e-bidding ที่มีผู้เสนอราคารายเดียว มูลค่าสูงสุด (${natSingleBidderPids.size.toLocaleString()} โครงการ · ${period.label})`,
        description:
          `ดัชนีเชิงสถิติจากข้อมูลเปิดกรมบัญชีกลาง e-GP ประจำเดือน${period.label} แสดงโครงการประกวดราคาอิเล็กทรอนิกส์ (e-bidding) ที่มีผู้ยื่นเสนอราคาไม่ซ้ำเพียง 1 ราย รวมทั้งสิ้น ${natSingleBidderPids.size.toLocaleString()} โครงการ (${roundM(natSingleBidderThb).toLocaleString()} ล้านบาท) — หมายเหตุสำคัญ: การมีผู้เสนอราคารายเดียวเป็นตัวชี้วัดระดับการแข่งขันเชิงข้อเท็จจริงเพื่อการมีส่วนร่วมติดตามข้อมูลเปิด มิได้หมายความหรือกล่าวหาว่ามีการทุจริตหรือผิดกฎหมายแต่อย่างใด`,
        tags: ['e-GP', 'e-bidding', 'ผู้เสนอราคารายเดียว', 'ความโปร่งใส', 'กรมบัญชีกลาง', period.code],
        columns: sbCols,
        rows: sbRows,
        rowCount: natSingleBidderPids.size,
        rawMetadata: {
          period_code: period.code,
          total_single_bidder_ebidding_projects: natSingleBidderPids.size,
          total_single_bidder_ebidding_million_thb: roundM(natSingleBidderThb),
          disclaimer: 'Single-bidder status is a factual statistical indicator of bidding competition and does NOT imply wrongdoing.',
        },
        searchExtras: sbRows.slice(0, 20).map((r) => `${r.จังหวัด} ${r.หน่วยงาน} ${r.ชื่อโครงการ.slice(0, 70)} ${r.คู่สัญญา}`),
        extractedPreview: sbRows
          .slice(0, 6)
          .map((r) => `${r.อันดับ}. [${r.จังหวัด}] ${r.หน่วยงาน}: ${r.ชื่อโครงการ.slice(0, 70)} (${Number(r['มูลค่าสัญญา (บาท)']).toLocaleString()} บาท)`)
          .join('\n'),
        rowTextFn: (r) =>
          `${r.เลขที่โครงการ} ${r.จังหวัด} ${r.หน่วยงาน} ${r.ชื่อโครงการ} ${r.คู่สัญญา} e-bidding ผู้เสนอราคารายเดียว ${r['มูลค่าสัญญา (บาท)']} บาท`,
      });

      // 6. Multi-Month National Time-Series (accumulates across imports by งวดข้อมูล)
      const monthIdxNum = Number(String(period.code).slice(4, 6)) || 10;
      const beYearNum = Number(String(period.code).slice(0, 4)) || 2569;
      const fiscalYearBe = monthIdxNum >= 10 ? beYearNum + 1 : beYearNum;
      const natSavePct = totalBudgetThb > 0 ? roundPct(((totalBudgetThb - totalContractThb) / totalBudgetThb) * 100) : 0;

      const currentMonthlyRow = {
        งวดข้อมูล: period.code,
        'เดือน/ปี': period.label,
        ปีงบประมาณ: fiscalYearBe,
        จำนวนโครงการ: seenProjects.size,
        จำนวนสัญญา: validContracts,
        'วงเงินงบประมาณรวม (ล้านบาท)': roundM(totalBudgetThb),
        'มูลค่าสัญญารวม (ล้านบาท)': roundM(totalContractThb),
        'วิธี e-bidding (สัญญา)': totalEbiddingContracts,
        'วิธี e-bidding (ล้านบาท)': roundM(totalEbiddingThb),
        'วิธีเฉพาะเจาะจง (สัญญา)': totalDirectContracts,
        'วิธีเฉพาะเจาะจง (ล้านบาท)': roundM(totalDirectThb),
        'e-bidding ผู้เสนอราคารายเดียว (โครงการ)': natSingleBidderPids.size,
        'ประหยัดงบ (%)': natSavePct,
      };
      const monthlyMap = new Map();
      for (const prev of existingMonthlyRows || []) {
        const d = prev?.record_data || prev;
        const pCode = String(d?.['งวดข้อมูล'] || '').trim();
        if (pCode) monthlyMap.set(pCode, d);
      }
      monthlyMap.set(period.code, currentMonthlyRow);
      const mergedMonthlyRows = [...monthlyMap.values()].sort((a, b) =>
        String(a['งวดข้อมูล'] || '').localeCompare(String(b['งวดข้อมูล'] || ''))
      );
      await pushDataset({
        id: 'bangkok:egp:monthly_timeseries',
        externalId: 'cgd_egp_monthly_timeseries',
        provinceSlug: 'bangkok',
        sourceId: 'bangkok_govspending',
        title: `แนวโน้มจัดซื้อจัดจ้างภาครัฐ e-GP รายเดือน/ปีงบประมาณ (${mergedMonthlyRows.length} งวด)`,
        description: `ตารางสะสมหลายเดือน/ปีงบประมาณของข้อมูลจัดซื้อจัดจ้างภาครัฐ e-GP กรมบัญชีกลาง เพื่อติดตามแนวโน้มมูลค่าสัญญา วิธีจัดซื้อจัดจ้าง และโครงการ e-bidding ผู้เสนอราคารายเดียว`,
        tags: ['e-GP', 'Time-Series', 'แนวโน้มรายเดือน', 'กรมบัญชีกลาง', 'ปีงบประมาณ', period.code],
        columns: Object.keys(currentMonthlyRow),
        rows: mergedMonthlyRows,
        rowCount: mergedMonthlyRows.length,
        rawMetadata: { latest_period: period.code, periods_count: mergedMonthlyRows.length },
        searchExtras: mergedMonthlyRows.map((r) => `${r.งวดข้อมูล} ${r['เดือน/ปี']} ปีงบ ${r.ปีงบประมาณ}`),
        extractedPreview: mergedMonthlyRows
          .slice(-6)
          .map((r) => `${r['เดือน/ปี']}: ${Number(r['มูลค่าสัญญารวม (ล้านบาท)']).toLocaleString()} ล้านบาท (${Number(r.จำนวนสัญญา).toLocaleString()} สัญญา)`)
          .join('\n'),
        rowTextFn: (r) =>
          `e-GP ${r.งวดข้อมูล} ${r['เดือน/ปี']} ปีงบประมาณ ${r.ปีงบประมาณ} สัญญา ${r.จำนวนสัญญา} มูลค่า ${r['มูลค่าสัญญารวม (ล้านบาท)']} ล้านบาท`,
      });

      // 7. Multi-Month Province Time-Series (accumulates by งวดข้อมูล|province_slug)
      const provTsMap = new Map();
      for (const prev of existingProvinceMonthlyRows || []) {
        const d = prev?.record_data || prev;
        const pCode = String(d?.['งวดข้อมูล'] || '').trim();
        const pSlug = String(d?.province_slug || '').trim();
        if (pCode && pSlug) provTsMap.set(`${pCode}|${pSlug}`, d);
      }
      for (const pb of provSorted) {
        if (pb.contracts === 0) continue;
        provTsMap.set(`${period.code}|${pb.prov.slug}`, {
          งวดข้อมูล: period.code,
          ปีงบประมาณ: fiscalYearBe,
          จังหวัด: pb.prov.name_th,
          province_slug: pb.prov.slug,
          จำนวนโครงการ: pb.projectPids.size,
          จำนวนสัญญา: pb.contracts,
          'มูลค่าสัญญารวม (ล้านบาท)': roundM(pb.contractThb),
          'วิธี e-bidding (สัญญา)': pb.ebiddingCount,
          'วิธีเฉพาะเจาะจง (สัญญา)': pb.directCount,
          'e-bidding ผู้เสนอราคารายเดียว (โครงการ)': pb.singleBidderEbiddingPids.size,
        });
      }
      const mergedProvTsRows = [...provTsMap.values()].sort((a, b) => {
        const cCmp = String(a['งวดข้อมูล'] || '').localeCompare(String(b['งวดข้อมูล'] || ''));
        if (cCmp !== 0) return cCmp;
        return Number(b['มูลค่าสัญญารวม (ล้านบาท)'] || 0) - Number(a['มูลค่าสัญญารวม (ล้านบาท)'] || 0);
      });
      await pushDataset({
        id: 'bangkok:egp:provinces_monthly_timeseries',
        externalId: 'cgd_egp_provinces_monthly_timeseries',
        provinceSlug: 'bangkok',
        sourceId: 'bangkok_govspending',
        title: `แนวโน้มจัดซื้อจัดจ้าง e-GP รายจังหวัดและรายเดือน (${mergedMonthlyRows.length} งวด)`,
        description: `ข้อมูลอนุกรมเวลารายจังหวัด×รายเดือนของสัญญาจัดซื้อจัดจ้าง e-GP กรมบัญชีกลาง สะสมอัตโนมัติทุกครั้งที่นำเข้างวดใหม่`,
        tags: ['e-GP', 'Time-Series', '77 จังหวัด', 'รายเดือน', 'กรมบัญชีกลาง', period.code],
        columns: Object.keys(mergedProvTsRows[0] || {}),
        rows: mergedProvTsRows,
        rowCount: mergedProvTsRows.length,
        rawMetadata: { latest_period: period.code, periods_count: mergedMonthlyRows.length, rows: mergedProvTsRows.length },
        searchExtras: [period.code, period.label, 'แนวโน้มรายจังหวัด'],
        extractedPreview: mergedProvTsRows
          .slice(-6)
          .map((r) => `[${r.งวดข้อมูล}] ${r.จังหวัด}: ${Number(r['มูลค่าสัญญารวม (ล้านบาท)']).toLocaleString()} ล้านบาท`)
          .join('\n'),
        rowTextFn: (r) =>
          `${r.งวดข้อมูล} ${r.จังหวัด} ${r.province_slug} e-GP สัญญา ${r.จำนวนสัญญา} มูลค่า ${r['มูลค่าสัญญารวม (ล้านบาท)']} ล้านบาท`,
      });
    }

    // Per-province datasets (2 datasets × 77 provinces)
    const pCtCols = [
      'อันดับ',
      'เลขที่โครงการ',
      'อำเภอ/เขต',
      'หน่วยงาน',
      'ชื่อโครงการ',
      'คู่สัญญา',
      'วิธีจัดซื้อจัดจ้าง',
      'ประเภทจัดหา',
      'งบประมาณ (บาท)',
      'มูลค่าสัญญา (บาท)',
      'จำนวนผู้เสนอราคา',
      'วันที่ลงนาม',
      'สถานะเสร็จสิ้น',
      'พิกัดก่อสร้าง (lat,lon)',
    ];
    const pAcCols = [
      'อันดับ',
      'กลุ่ม',
      'ชื่อหน่วยงาน/คู่สัญญา',
      'ประเภท',
      'จำนวนสัญญา',
      'มูลค่าสัญญารวม (ล้านบาท)',
      'รายละเอียดเพิ่มเติม',
    ];

    for (const slug of provinceSlugsToEmit) {
      const pb = byProvince.get(slug);
      if (!pb) continue;
      const pName = pb.prov.name_th;
      const label = slug === 'bangkok' ? 'กทม.' : `จังหวัด${pName}`;
      const srcId = `${slug}_govspending`;

      pb.topContracts.sort((a, b) => b.rankVal - a.rankVal);
      const top30 = pb.topContracts.slice(0, 30);
      const pCtRows = top30.map((c, idx) => ({
        อันดับ: idx + 1,
        เลขที่โครงการ: c.pid,
        'อำเภอ/เขต': c.district,
        หน่วยงาน: c.deptName,
        ชื่อโครงการ: c.title,
        คู่สัญญา: c.vendorName,
        วิธีจัดซื้อจัดจ้าง: c.method,
        ประเภทจัดหา: c.procType,
        'งบประมาณ (บาท)': roundThb(c.budget),
        'มูลค่าสัญญา (บาท)': roundThb(c.contractVal),
        จำนวนผู้เสนอราคา: c.bidderCount ?? '—',
        วันที่ลงนาม: c.signDate,
        สถานะเสร็จสิ้น: c.isCompleted ? 'เสร็จสิ้นแล้ว' : 'อยู่ระหว่างดำเนินการ/ไม่ระบุ',
        'พิกัดก่อสร้าง (lat,lon)': c.gpsStr,
      }));

      await pushDataset({
        id: `${slug}:egp:top_contracts`,
        externalId: `cgd_egp_${slug}_top_contracts`,
        provinceSlug: slug,
        sourceId: srcId,
        title: `30 สัญญาจัดซื้อจัดจ้าง e-GP มูลค่าสูงสุด ${label} (${period.label})`,
        description:
          `สรุปโครงการจัดซื้อจัดจ้างภาครัฐ e-GP ของ${label} ประจำเดือน${period.label} รวมทั้งจังหวัด ${pb.contracts.toLocaleString()} สัญญา (${pb.projectPids.size.toLocaleString()} โครงการ) งบประมาณรวม ${roundM(pb.budgetThb).toLocaleString()} ล้านบาท มูลค่าสัญญารวม ${roundM(pb.contractThb).toLocaleString()} ล้านบาท พร้อมพิกัดก่อสร้างที่แก้ไขการสลับละติจูด–ลองติจูดแล้ว`,
        tags: ['e-GP', 'จัดซื้อจัดจ้าง', 'กรมบัญชีกลาง', pName, 'สัญญาภาครัฐ', period.code],
        columns: pCtCols,
        rows: pCtRows,
        rowCount: pb.contracts,
        rawMetadata: {
          period_code: period.code,
          province_slug: slug,
          province_th: pName,
          unique_projects: pb.projectPids.size,
          total_contracts: pb.contracts,
          total_budget_million_thb: roundM(pb.budgetThb),
          total_contract_million_thb: roundM(pb.contractThb),
          direct_contracts: pb.directCount,
          direct_million_thb: roundM(pb.directThb),
          ebidding_contracts: pb.ebiddingCount,
          ebidding_million_thb: roundM(pb.ebiddingThb),
          single_bidder_ebidding_projects: pb.singleBidderEbiddingPids.size,
          single_bidder_ebidding_million_thb: roundM(pb.singleBidderEbiddingThb),
          gps_matched_projects: pb.constructionGpsPids.size,
          completed_contracts: pb.completedCount,
        },
        searchExtras: [pName, ...pCtRows.slice(0, 10).map((r) => `${r.หน่วยงาน} ${r.ชื่อโครงการ.slice(0, 60)}`)],
        extractedPreview: pCtRows
          .slice(0, 6)
          .map((r) => `${r.อันดับ}. ${r.หน่วยงาน} (${r['อำเภอ/เขต']}): ${r.ชื่อโครงการ.slice(0, 60)} (${Number(r['มูลค่าสัญญา (บาท)']).toLocaleString()} บาท)`)
          .join('\n'),
        rowTextFn: (r) =>
          `${pName} ${r.เลขที่โครงการ} ${r['อำเภอ/เขต']} ${r.หน่วยงาน} ${r.ชื่อโครงการ} ${r.คู่สัญญา} ${r.วิธีจัดซื้อจัดจ้าง} ${r['มูลค่าสัญญา (บาท)']} บาท`,
      });

      const topAgs = [...pb.agencies.values()].sort((a, b) => b.valueThb - a.valueThb).slice(0, 15);
      const topCos = [...pb.contractors.values()].sort((a, b) => b.valueThb - a.valueThb).slice(0, 15);
      const pAcRows = [
        ...topAgs.map((a, idx) => ({
          อันดับ: idx + 1,
          กลุ่ม: 'หน่วยงานรัฐ',
          'ชื่อหน่วยงาน/คู่สัญญา': a.name,
          ประเภท: a.deptType,
          จำนวนสัญญา: a.contracts,
          'มูลค่าสัญญารวม (ล้านบาท)': roundM(a.valueThb),
          รายละเอียดเพิ่มเติม: `e-bidding ${a.ebiddingCount} / เฉพาะเจาะจง ${a.directCount}`,
        })),
        ...topCos.map((c, idx) => ({
          อันดับ: idx + 1,
          กลุ่ม: 'ผู้รับจ้าง/คู่สัญญา',
          'ชื่อหน่วยงาน/คู่สัญญา': c.name,
          ประเภท: c.vendorType,
          จำนวนสัญญา: c.contracts,
          'มูลค่าสัญญารวม (ล้านบาท)': roundM(c.valueThb),
          รายละเอียดเพิ่มเติม: `เลขผู้เสียภาษี: ${c.taxId}`,
        })),
      ];

      await pushDataset({
        id: `${slug}:egp:agencies_and_contractors`,
        externalId: `cgd_egp_${slug}_agencies_contractors`,
        provinceSlug: slug,
        sourceId: srcId,
        title: `15 หน่วยงานรัฐและ 15 คู่สัญญา e-GP มูลค่าสูงสุด ${label} (${period.label})`,
        description: `จัดอันดับหน่วยงานภาครัฐและผู้รับจ้าง/คู่สัญญาที่มีมูลค่าสัญญาจัดซื้อจัดจ้าง e-GP สูงสุดใน${label} ประจำเดือน${period.label} (จากหน่วยงาน ${pb.agencies.size.toLocaleString()} แห่ง และคู่สัญญา ${pb.contractors.size.toLocaleString()} ราย)`,
        tags: ['e-GP', 'หน่วยงานรัฐ', 'คู่สัญญา', 'กรมบัญชีกลาง', pName, period.code],
        columns: pAcCols,
        rows: pAcRows,
        rowCount: pAcRows.length,
        rawMetadata: {
          period_code: period.code,
          province_slug: slug,
          unique_agencies: pb.agencies.size,
          unique_contractors: pb.contractors.size,
        },
        searchExtras: [pName, ...pAcRows.slice(0, 12).map((r) => r['ชื่อหน่วยงาน/คู่สัญญา'])],
        extractedPreview: pAcRows
          .slice(0, 8)
          .map((r) => `[${r.กลุ่ม}] ${r.อันดับ}. ${r['ชื่อหน่วยงาน/คู่สัญญา']} (${r['มูลค่าสัญญารวม (ล้านบาท)'].toLocaleString()} ล้านบาท)`)
          .join('\n'),
        rowTextFn: (r) =>
          `${pName} ${r.กลุ่ม} ${r['ชื่อหน่วยงาน/คู่สัญญา']} ${r.ประเภท} สัญญา ${r.จำนวนสัญญา} มูลค่า ${r['มูลค่าสัญญารวม (ล้านบาท)']} ล้านบาท ${r.รายละเอียดเพิ่มเติม}`,
      });

      sourceResults[srcId] = {
        ok: true,
        count: slug === 'bangkok' && includeNational ? 9 : 2,
      };
    }

    return {
      datasets,
      resources,
      tabularRecords,
      newsItems: [],
      sourceResults,
      summary: {
        periodCode: period.code,
        periodLabel: period.label,
        validContracts,
        uniqueProjects: seenProjects.size,
        duplicateContracts,
        skippedMasterRows,
        skippedBidderRows,
        totalBudgetMillionThb: roundM(totalBudgetThb),
        totalContractMillionThb: roundM(totalContractThb),
        totalEbiddingContracts,
        totalEbiddingMillionThb: roundM(totalEbiddingThb),
        totalDirectContracts,
        totalDirectMillionThb: roundM(totalDirectThb),
        totalSelectiveContracts,
        totalSelectiveMillionThb: roundM(totalSelectiveThb),
        singleBidderEbiddingProjects: natSingleBidderPids.size,
        singleBidderEbiddingMillionThb: roundM(natSingleBidderThb),
        completedContracts: totalCompletedContracts,
        gpsRows,
        gpsSwappedCount,
        gpsMatchedProjects: natGpsMatchedPids.size,
        matchedProvinces,
        unmatchedProvinces: unmatchedList.length,
        unmatchedNames: unmatchedList,
        datasetsCount: datasets.length,
        rowsCount: tabularRecords.length,
      },
    };
  } finally {
    for (const dir of tempDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore temp cleanup errors
      }
    }
  }
}
