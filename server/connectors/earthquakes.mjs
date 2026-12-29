import crypto from 'node:crypto';
import { PROVINCES, getProvince } from './provinces.mjs';
import { httpGetJson, httpGetText } from '../lib/http.mjs';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

const TMD_EQ_RSS_URL = 'https://earthquake.tmd.go.th/feed/rss_tmd.xml';
const TMD_EQ_JSON_URL =
  'https://data.tmd.go.th/api/DailySeismicEvent/v1/?uid=api&ukey=api12345&format=json';
const PROVIDER_NAME = 'กองเฝ้าระวังแผ่นดินไหว กรมอุตุนิยมวิทยา (TMD)';

function toNum(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).trim());
  return Number.isFinite(n) ? n : null;
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .trim();
}

function extractTag(block, tagName) {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = String(block || '').match(new RegExp(`<${escaped}[^>]*>([\\s\\S]*?)</${escaped}>`, 'i'));
  return m ? decodeXmlEntities(m[1]) : '';
}

function parseUtcToIso(raw) {
  const cleaned = String(raw || '')
    .replace(/\s*UTC\s*$/i, '')
    .trim()
    .replace(' ', 'T');
  if (!cleaned) return null;
  const withZ = /[zZ]|[+-]\d{2}:?\d{2}$/.test(cleaned) ? cleaned : `${cleaned}Z`;
  const d = new Date(withZ);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function formatThaiDateTimeFromIso(iso) {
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

export function earthquakeStatusLabel(mag) {
  const m = Number(mag);
  if (!Number.isFinite(m)) return 'ไม่ระบุ';
  if (m >= 5.0) return 'รุนแรง';
  if (m >= 4.0) return 'ปานกลาง';
  if (m >= 3.0) return 'เล็กน้อย';
  if (m >= 2.0) return 'เบา';
  return 'เบามาก';
}

function normalizeProvinceName(raw) {
  return String(raw || '')
    .trim()
    .replace(/^จังหวัด\s*/, '')
    .replace(/^จ\.\s*/, '')
    .replace(/ประจวบคิรีขันธ์/g, 'ประจวบคีรีขันธ์')
    .replace(/กาฬสินธ์ุ/g, 'กาฬสินธุ์')
    .trim();
}

const PROVINCE_BY_NAME_TH = new Map(PROVINCES.map((p) => [p.name_th, p]));

export function matchThaiProvinceFromOrigin(originText) {
  const text = String(originText || '').trim();
  if (!text) return null;

  const explicitMatches = [...text.matchAll(/(?:จังหวัด|จ\.)\s*([ก-๙]+)/g)];
  for (const m of explicitMatches) {
    const norm = normalizeProvinceName(m[1]);
    if (PROVINCE_BY_NAME_TH.has(norm)) {
      return PROVINCE_BY_NAME_TH.get(norm);
    }
  }

  if (/กรุงเทพมหานคร|กรุงเทพฯ/.test(text)) {
    return PROVINCE_BY_NAME_TH.get('กรุงเทพมหานคร') || null;
  }

  if (/(?:^|\s)(?:ต\.|ตำบล|อ\.|อำเภอ)/.test(text)) {
    for (const [nameTh, prov] of PROVINCE_BY_NAME_TH.entries()) {
      if (text.includes(nameTh)) return prov;
    }
  }

  return null;
}

function extractAmphoe(originText) {
  const m = String(originText || '').match(/(?:อำเภอ|อ\.)\s*([ก-๙]+)/);
  return m && m[1] ? `อ.${m[1]}` : '';
}

function splitOriginThEn(rawOrigin) {
  const full = String(rawOrigin || '').replace(/\s+/g, ' ').trim();
  const parenMatch = full.match(/^(.+?)\s*\(([^()]+)\)\s*$/);
  if (parenMatch) {
    return {
      originTh: parenMatch[1].trim(),
      originEn: parenMatch[2].trim(),
    };
  }
  return { originTh: full, originEn: '' };
}

function makeDedupKey(observedIso, mag) {
  const ts = observedIso ? new Date(observedIso).getTime() : 0;
  const bucket = Math.round(ts / 5000);
  const mKey = Number.isFinite(mag) ? mag.toFixed(1) : 'na';
  return `${bucket}:${mKey}`;
}

function parseRssItems(xmlText) {
  const items = [];
  const matches = String(xmlText || '').matchAll(/<item>([\s\S]*?)<\/item>/gi);
  for (const m of matches) {
    const block = m[1];
    const title = extractTag(block, 'title');
    const link = extractTag(block, 'link');
    const lat = toNum(extractTag(block, 'geo:lat'));
    const lon = toNum(extractTag(block, 'geo:long'));
    const depth = toNum(extractTag(block, 'tmd:depth'));
    const mag = toNum(extractTag(block, 'tmd:magnitude'));
    const timeRaw = extractTag(block, 'tmd:time');
    const observedIso = parseUtcToIso(timeRaw);
    if (!observedIso || mag === null) continue;

    const eqIdMatch = link.match(/earthquake=(\d+)/);
    const { originTh, originEn } = splitOriginThEn(title);
    const prov = matchThaiProvinceFromOrigin(title);
    items.push({
      source: 'rss',
      eventKey: eqIdMatch ? eqIdMatch[1] : `${Math.round(new Date(observedIso).getTime() / 1000)}_${mag.toFixed(1)}`,
      observedIso,
      dtUtc: timeRaw.replace(/\s*UTC\s*$/i, '').trim(),
      dtThai: formatThaiDateTimeFromIso(observedIso),
      magnitude: mag,
      depthKm: depth,
      latitude: lat,
      longitude: lon,
      originFull: title,
      originTh,
      originEn,
      link: link || 'https://earthquake.tmd.go.th/',
      province: prov,
      inThailand: Boolean(prov),
      amphoe: prov ? extractAmphoe(originTh) : '',
    });
  }
  return items;
}

function parseDailyJsonItems(jsonData) {
  const list = Array.isArray(jsonData?.DailyEarthquakes) ? jsonData.DailyEarthquakes : [];
  const items = [];
  for (const row of list) {
    const mag = toNum(row?.Magnitude);
    const observedIso = parseUtcToIso(row?.DateTimeUTC);
    if (!observedIso || mag === null) continue;

    const rawTitle = String(row?.TitleThai || row?.OriginThai || '')
      .replace(/^แผ่นดินไหว\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();
    const { originTh, originEn } = splitOriginThEn(rawTitle);
    const prov = matchThaiProvinceFromOrigin(rawTitle) || matchThaiProvinceFromOrigin(row?.OriginThai);
    const tsSec = Math.round(new Date(observedIso).getTime() / 1000);
    items.push({
      source: 'json',
      eventKey: `${tsSec}_${mag.toFixed(1)}`,
      observedIso,
      dtUtc: String(row?.DateTimeUTC || '').replace(/\.000$/, '').trim(),
      dtThai: row?.DateTimeThai
        ? formatThaiDateTimeFromIso(observedIso) || String(row.DateTimeThai).replace(/\.000$/, '')
        : formatThaiDateTimeFromIso(observedIso),
      magnitude: mag,
      depthKm: toNum(row?.Depth),
      latitude: toNum(row?.Latitude),
      longitude: toNum(row?.Longitude),
      originFull: rawTitle,
      originTh,
      originEn,
      link: 'https://earthquake.tmd.go.th/',
      province: prov,
      inThailand: Boolean(prov),
      amphoe: prov ? extractAmphoe(originTh) : '',
    });
  }
  return items;
}

async function fetchMergedEarthquakeEvents({ limit = 80 } = {}) {
  const [rssRes, jsonRes] = await Promise.allSettled([
    httpGetText(TMD_EQ_RSS_URL, { timeoutMs: 12000 }),
    httpGetJson(TMD_EQ_JSON_URL, { timeoutMs: 12000, allowInsecureTls: true }),
  ]);

  const rssItems =
    rssRes.status === 'fulfilled' && rssRes.value?.status >= 200 && rssRes.value?.status < 300
      ? parseRssItems(rssRes.value.text)
      : [];
  const jsonItems =
    jsonRes.status === 'fulfilled' ? parseDailyJsonItems(jsonRes.value) : [];

  const merged = new Map();
  // Seed with RSS items first so official clickable links and full origins take priority
  for (const ev of rssItems) {
    merged.set(makeDedupKey(ev.observedIso, ev.magnitude), ev);
  }
  for (const ev of jsonItems) {
    const key = makeDedupKey(ev.observedIso, ev.magnitude);
    if (!merged.has(key)) {
      merged.set(key, ev);
    } else {
      const existing = merged.get(key);
      if (existing.originFull.length < ev.originFull.length) {
        existing.originFull = ev.originFull;
        existing.originTh = ev.originTh;
        existing.originEn = ev.originEn;
      }
      if (!existing.province && ev.province) {
        existing.province = ev.province;
        existing.inThailand = true;
        existing.amphoe = ev.amphoe;
      }
    }
  }

  const events = [...merged.values()]
    .sort((a, b) => new Date(b.observedIso).getTime() - new Date(a.observedIso).getTime())
    .slice(0, limit);

  const ok = rssItems.length > 0 || jsonItems.length > 0;
  const errors = [];
  if (rssRes.status === 'rejected') errors.push(`RSS: ${rssRes.reason?.message || 'failed'}`);
  if (jsonRes.status === 'rejected') errors.push(`JSON: ${jsonRes.reason?.message || 'failed'}`);

  return { events, ok, error: ok ? null : errors.join('; ') || 'TMD earthquake feeds unavailable', errors };
}

function buildReadingsFromEvents(events, provinces, nowIso) {
  const targetSlugSet = new Set(provinces.map((p) => p.slug));
  const readings = [];
  const countByProvince = new Map();

  for (const ev of events) {
    if (!ev.inThailand || !ev.province) continue;
    const slug = ev.province.slug;
    if (!targetSlugSet.has(slug)) continue;
    const seenCount = countByProvince.get(slug) || 0;
    if (seenCount >= 3) continue;
    countByProvince.set(slug, seenCount + 1);

    readings.push({
      id: `${slug}:earthquake:tmd:${ev.eventKey}`,
      province_slug: slug,
      source_id: `${slug}_tmd_weather`,
      metric_type: 'earthquake',
      station_id: String(ev.eventKey),
      station_name: ev.originTh || ev.originFull,
      district: ev.amphoe || ev.province.name_th,
      latitude: ev.latitude,
      longitude: ev.longitude,
      primary_value: ev.magnitude,
      primary_unit: 'M',
      status_label: earthquakeStatusLabel(ev.magnitude),
      metrics: {
        magnitude: ev.magnitude,
        depth_km: ev.depthKm,
        origin_th: ev.originTh,
        origin_en: ev.originEn,
        datetime_th: ev.dtThai,
        datetime_utc: ev.dtUtc,
        link: ev.link,
        in_thailand: true,
        scope: 'thailand',
        provider: PROVIDER_NAME,
      },
      observed_at: ev.observedIso,
      fetched_at: nowIso,
    });
  }

  // Attach up to 5 latest non-Thailand regional events to bangkok_tmd_earthquake with in_thailand=false
  // UI and Ask AI show these strictly for nationwide ("all") scope, never attributing them to Bangkok.
  if (targetSlugSet.has('bangkok')) {
    const regional = events.filter((ev) => !ev.inThailand).slice(0, 5);
    for (const ev of regional) {
      readings.push({
        id: `bangkok:earthquake:tmd:reg_${ev.eventKey}`,
        province_slug: 'bangkok',
        source_id: 'bangkok_tmd_earthquake',
        metric_type: 'earthquake',
        station_id: `REG_${ev.eventKey}`,
        station_name: ev.originTh || ev.originFull,
        district: 'ภูมิภาคใกล้เคียง',
        latitude: ev.latitude,
        longitude: ev.longitude,
        primary_value: ev.magnitude,
        primary_unit: 'M',
        status_label: earthquakeStatusLabel(ev.magnitude),
        metrics: {
          magnitude: ev.magnitude,
          depth_km: ev.depthKm,
          origin_th: ev.originTh,
          origin_en: ev.originEn,
          datetime_th: ev.dtThai,
          datetime_utc: ev.dtUtc,
          link: ev.link,
          in_thailand: false,
          scope: 'regional',
          provider: PROVIDER_NAME,
        },
        observed_at: ev.observedIso,
        fetched_at: nowIso,
      });
    }
  }

  return readings;
}

/**
 * Lightweight live telemetry helper used by environment.mjs (no embeddings / dataset build).
 */
export async function fetchEarthquakeReadings(provinces = []) {
  const nowIso = new Date().toISOString();
  const { events, ok, error } = await fetchMergedEarthquakeEvents({ limit: 80 });
  const readings = ok ? buildReadingsFromEvents(events, provinces, nowIso) : [];
  const sourceResults = {};
  if (provinces.some((p) => p.slug === 'bangkok')) {
    sourceResults.bangkok_tmd_earthquake = ok
      ? { ok: true, count: events.length }
      : { ok: false, count: 0, error };
  }
  return { readings, sourceResults, events };
}

/**
 * Full sync bundle: live env_readings + 80-row structured dataset (`bangkok:tmd:earthquakes_latest`).
 */
export async function fetchEarthquakeBundle(provinceSlugs = []) {
  const uniqueSlugs = [...new Set(provinceSlugs.filter(Boolean))];
  const provinces = uniqueSlugs.map((s) => getProvince(s)).filter(Boolean);
  const nowIso = new Date().toISOString();

  const { events, ok, error } = await fetchMergedEarthquakeEvents({ limit: 80 });
  const readings = ok ? buildReadingsFromEvents(events, provinces, nowIso) : [];

  const datasets = [];
  const resources = [];
  const tabularRecords = [];
  const sourceResults = {};

  const includeBangkok = uniqueSlugs.includes('bangkok');
  if (!ok) {
    if (includeBangkok) {
      sourceResults.bangkok_tmd_earthquake = { ok: false, count: 0, error };
    }
    return { readings, datasets, resources, tabularRecords, sourceResults, eventCount: 0 };
  }

  if (includeBangkok && events.length > 0) {
    const datasetId = 'bangkok:tmd:earthquakes_latest';
    const resourceId = `${datasetId}:res:latest_80`;
    const thailandCount = events.filter((e) => e.inThailand).length;
    const latest = events[0];

    const searchText = [
      'รายงานแผ่นดินไหวประเทศไทยและภูมิภาคใกล้เคียง TMD กรมอุตุนิยมวิทยา ขนาด แมกนิจูด ความลึก จุดศูนย์กลาง รอยเลื่อน',
      ...events.slice(0, 30).map((ev) => `${ev.dtThai} M${ev.magnitude} ${ev.originTh} ${ev.province?.name_th || ''}`),
    ]
      .join(' ')
      .slice(0, 4000);

    const embedding = await generateEmbedding(searchText);
    const contentHash = crypto
      .createHash('sha256')
      .update(`${latest.eventKey}:${latest.observedIso}:${events.length}`)
      .digest('hex');

    datasets.push({
      id: datasetId,
      external_id: 'tmd_earthquakes_latest',
      province_slug: 'bangkok',
      source_id: 'bangkok_tmd_earthquake',
      title: 'รายงานแผ่นดินไหวประเทศไทยและภูมิภาคใกล้เคียงล่าสุด (กองเฝ้าระวังแผ่นดินไหว TMD)',
      description: `รวบรวมเหตุการณ์แผ่นดินไหวล่าสุด ${events.length} ครั้ง (ในประเทศไทย ${thailandCount} ครั้ง และภูมิภาคใกล้เคียง ${events.length - thailandCount} ครั้ง) จาก RSS และ DailySeismicEvent API ของกองเฝ้าระวังแผ่นดินไหว กรมอุตุนิยมวิทยา`,
      organization: PROVIDER_NAME,
      category: 'environment',
      tags: ['แผ่นดินไหว', 'TMD', 'กรมอุตุนิยมวิทยา', 'ภัยพิบัติ', 'เรียลไทม์', 'แมกนิจูด'],
      formats: ['JSON', 'TABLE'],
      license: 'Open Government Data (TMD Earthquake Feed)',
      update_frequency: 'hourly',
      source_url: 'https://earthquake.tmd.go.th/',
      source_created_at: nowIso,
      source_modified_at: latest.observedIso || nowIso,
      content_hash: contentHash,
      search_text: searchText,
      embedding: formatEmbeddingForDb(embedding),
      raw_metadata: {
        event_count: events.length,
        thailand_event_count: thailandCount,
        latest_event_at: latest.observedIso,
        latest_magnitude: latest.magnitude,
        latest_origin: latest.originTh,
      },
      fetched_at: nowIso,
      updated_at: nowIso,
    });

    resources.push({
      id: resourceId,
      dataset_id: datasetId,
      name: `ตารางเหตุการณ์แผ่นดินไหวล่าสุด ${events.length} รายการ (TMD)`,
      format: 'TABLE',
      url: TMD_EQ_RSS_URL,
      size_bytes: null,
      mimetype: 'application/json',
      last_modified: latest.observedIso || nowIso,
      row_count: events.length,
      columns: ['วันเวลาไทย', 'ขนาด (M)', 'ความลึก (กม.)', 'ระดับ', 'จุดศูนย์กลาง', 'พื้นที่', 'ในไทย', 'พิกัด', 'ลิงก์'],
      extracted_text: events
        .slice(0, 8)
        .map(
          (ev) =>
            `${ev.dtThai} M${ev.magnitude.toFixed(1)} ลึก ${ev.depthKm ?? '—'} กม. ${ev.originTh}`
        )
        .join('\n')
        .slice(0, 2000),
      content_hash: contentHash,
      hydrated_at: nowIso,
    });

    events.forEach((ev, idx) => {
      const areaLabel = ev.inThailand && ev.province ? `จ.${ev.province.name_th}` : 'ต่างประเทศ/ภูมิภาคใกล้เคียง';
      const coords =
        ev.latitude !== null && ev.longitude !== null ? `${ev.latitude}, ${ev.longitude}` : '';
      const rec = {
        วันเวลาไทย: ev.dtThai || ev.dtUtc,
        'ขนาด (M)': ev.magnitude,
        'ความลึก (กม.)': ev.depthKm ?? '',
        ระดับ: earthquakeStatusLabel(ev.magnitude),
        จุดศูนย์กลาง: ev.originTh || ev.originFull,
        พื้นที่: areaLabel,
        ในไทย: ev.inThailand ? 'ใช่' : 'ไม่ใช่',
        พิกัด: coords,
        ลิงก์: ev.link,
      };
      tabularRecords.push({
        dataset_id: datasetId,
        resource_id: resourceId,
        province_slug: 'bangkok',
        row_index: idx + 1,
        record_data: rec,
        row_text: `${rec['วันเวลาไทย']} M${ev.magnitude} ลึก ${rec['ความลึก (กม.)']} ${rec['ระดับ']} ${rec['จุดศูนย์กลาง']} ${areaLabel} ${ev.province?.name_th || ''} ${ev.originEn}`.slice(
          0,
          1500
        ),
      });
    });

    sourceResults.bangkok_tmd_earthquake = { ok: true, count: events.length };
  }

  return {
    readings,
    datasets,
    resources,
    tabularRecords,
    sourceResults,
    eventCount: events.length,
  };
}
