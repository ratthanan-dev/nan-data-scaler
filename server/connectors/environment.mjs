import { getProvince, getActiveProvinces } from './provinces.mjs';
import { httpGetJson, httpGetText } from '../lib/http.mjs';
import { fetchEarthquakeReadings } from './earthquakes.mjs';

function toNum(v) {
  if (v === null || v === undefined || v === '' || v === '-1' || v === -1) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function toIsoThaiDateTime(dtStr) {
  if (!dtStr) return new Date().toISOString();
  const s = String(dtStr).trim().replace(' ', 'T');
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
  }
  const d = new Date(`${s}+07:00`);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function toIsoFirmsUtc(acqDate, acqTime) {
  if (!acqDate) return null;
  const padded = String(acqTime || '0000').replace(/\D/g, '').padStart(4, '0');
  const hh = padded.slice(0, 2);
  const mm = padded.slice(2, 4);
  const d = new Date(`${acqDate}T${hh}:${mm}:00Z`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function aqiLabelFromValue(pm25) {
  if (pm25 === null) return 'ไม่มีข้อมูล';
  if (pm25 <= 15) return 'ดีมาก';
  if (pm25 <= 25) return 'ดี';
  if (pm25 <= 37.5) return 'ปานกลาง';
  if (pm25 <= 75) return 'เริ่มมีผลกระทบต่อสุขภาพ';
  return 'มีผลกระทบต่อสุขภาพ';
}

function waterSituationLabel(level) {
  const map = {
    1: 'น้ำน้อยวิกฤติ',
    2: 'น้ำน้อย',
    3: 'ปกติ',
    4: 'น้ำมาก',
    5: 'ล้นตลิ่ง',
  };
  return map[Number(level)] || 'ไม่ระบุ';
}

function damStatusLabel(pct) {
  if (pct === null) return 'ไม่ระบุ';
  if (pct >= 80) return 'น้ำมาก';
  if (pct >= 50) return 'ปกติ';
  if (pct >= 30) return 'น้ำปานกลาง';
  return 'น้ำน้อย';
}

function hotspotStatusLabel(count) {
  if (count === 0) return 'ปกติ';
  if (count <= 10) return 'เฝ้าระวังเล็กน้อย';
  if (count <= 30) return 'ปานกลาง';
  return 'หนาแน่นสูง';
}

function parseTmdVal(field) {
  if (field === null || field === undefined) return null;
  if (typeof field === 'object' && '@value' in field) return toNum(field['@value']);
  return toNum(field);
}

async function runWithConcurrency(items, limit, worker) {
  const out = [];
  let idx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      out[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return out;
}

function normalizeThaiProvinceName(raw) {
  return String(raw || '')
    .trim()
    .replace(/^จังหวัด\s*/, '')
    .replace(/^จ\.\s*/, '')
    .replace(/ประจวบคิรีขันธ์/g, 'ประจวบคีรีขันธ์')
    .replace(/กาฬสินธ์ุ/g, 'กาฬสินธุ์')
    .trim();
}

/**
 * Batch-fetches national environmental feeds ONCE and partitions readings across all requested provinces:
 * - Air4Thai (PCD)
 * - Open-Meteo AQI (per province coordinates)
 * - ThaiWater river water levels (`waterlevel_load`)
 * - ThaiWater 24h rainfall (`rain_24h`)
 * - ThaiWater major dams (`thailand_main_dam`)
 * - TMD WeatherToday V2
 * - NASA FIRMS NOAA-20 VIIRS 24h wildfire hotspots (province bounding-box summary + top 10 points)
 * - TMD Earthquakes (RSS + DailySeismicEvent V1)
 */
export async function fetchEnvironmentReadingsBatch(provinceSlugs = ['nan']) {
  const nowIso = new Date().toISOString();
  const uniqueSlugs = [...new Set(provinceSlugs.filter(Boolean))];
  const provinces = uniqueSlugs.map((slug) => getProvince(slug));
  const readings = [];
  const sourceResults = {};

  // Kick off all national feeds in parallel (downloaded only once per batch)
  const [air4Res, waterRes, rainRes, damRes, tmdRes, firmsRes, eqRes] = await Promise.allSettled([
    httpGetJson('http://air4thai.pcd.go.th/services/getNewAQI_JSON.php', {
      timeoutMs: 12000,
      allowInsecureTls: true,
    }),
    httpGetJson('https://api-v3.thaiwater.net/api/v1/thaiwater30/public/waterlevel_load', {
      timeoutMs: 15000,
    }),
    httpGetJson('https://api-v3.thaiwater.net/api/v1/thaiwater30/public/rain_24h', {
      timeoutMs: 15000,
    }),
    httpGetJson('https://api-v3.thaiwater.net/api/v1/thaiwater30/public/thailand_main_dam', {
      timeoutMs: 12000,
    }),
    httpGetJson('https://data.tmd.go.th/api/WeatherToday/V2/?uid=api&ukey=api12345&format=json', {
      timeoutMs: 12000,
      allowInsecureTls: true,
    }),
    httpGetText(
      'https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_SouthEast_Asia_24h.csv',
      { timeoutMs: 15000 }
    ),
    fetchEarthquakeReadings(provinces),
  ]);

  // 1. Air4Thai (PCD)
  if (air4Res.status === 'fulfilled') {
    const stations = air4Res.value?.stations || [];
    for (const province of provinces) {
      const matched = stations.filter((s) => {
        const area = String(s.areaTH || '');
        const parts = area.split(',');
        const lastPart = parts[parts.length - 1]?.trim() || '';
        return (
          normalizeThaiProvinceName(lastPart) === province.name_th ||
          (province.slug === 'bangkok' && /กรุงเทพ/.test(lastPart))
        );
      });
      const rows = matched
        .map((s) => {
          const aqiLast = s.AQILast || {};
          const pm25 = toNum(aqiLast?.PM25?.value);
          const pm10 = toNum(aqiLast?.PM10?.value);
          const aqi = toNum(aqiLast?.AQI?.aqi);
          const observedAt = aqiLast?.date
            ? toIsoThaiDateTime(`${aqiLast.date} ${aqiLast.time || '00:00'}:00`)
            : nowIso;
          const areaClean = String(s.areaTH || '').split(',')[0]?.trim() || '';
          return {
            id: `${province.slug}:air_quality:air4thai:${s.stationID}`,
            province_slug: province.slug,
            source_id: `${province.slug}_air4thai`,
            metric_type: 'air_quality',
            station_id: String(s.stationID),
            station_name: String(s.nameTH || s.nameEN || s.stationID).trim(),
            district: areaClean,
            latitude: toNum(s.lat),
            longitude: toNum(s.long),
            primary_value: pm25,
            primary_unit: 'µg/m³ (PM2.5)',
            status_label: aqiLabelFromValue(pm25),
            metrics: {
              pm25,
              pm10,
              aqi,
              o3: toNum(aqiLast?.O3?.value),
              co: toNum(aqiLast?.CO?.value),
              no2: toNum(aqiLast?.NO2?.value),
              so2: toNum(aqiLast?.SO2?.value),
              provider: 'Air4Thai (กรมควบคุมมลพิษ)',
              area: s.areaTH,
            },
            observed_at: observedAt,
            fetched_at: nowIso,
          };
        })
        .sort((a, b) => (b.primary_value ?? -1) - (a.primary_value ?? -1))
        .slice(0, 15);
      readings.push(...rows);
      sourceResults[`${province.slug}_air4thai`] = { ok: true, count: rows.length };
    }
  } else {
    const errMsg = air4Res.reason?.message || 'Air4Thai failed';
    for (const province of provinces) {
      sourceResults[`${province.slug}_air4thai`] = { ok: false, count: 0, error: errMsg };
    }
  }

  // 2. Open-Meteo AQI (per province coordinates, concurrency 5)
  await runWithConcurrency(provinces, 5, async (province) => {
    try {
      const omUrl =
        `https://air-quality-api.open-meteo.com/v1/air-quality` +
        `?latitude=${province.latitude}&longitude=${province.longitude}` +
        `&current=pm2_5,pm10,us_aqi,ozone,nitrogen_dioxide&timezone=Asia%2FBangkok`;
      const data = await httpGetJson(omUrl, { timeoutMs: 10000 });
      const cur = data?.current || {};
      const pm25 = toNum(cur.pm2_5);
      readings.push({
        id: `${province.slug}:air_quality:open_meteo:${province.slug}_center`,
        province_slug: province.slug,
        source_id: `${province.slug}_open_meteo_aqi`,
        metric_type: 'air_quality_model',
        station_id: `OM_${province.code}`,
        station_name: `จุดศูนย์กลางจังหวัด${province.name_th} (Open-Meteo)`,
        district: `อ.เมือง${province.name_th}`,
        latitude: toNum(data?.latitude) ?? province.latitude,
        longitude: toNum(data?.longitude) ?? province.longitude,
        primary_value: pm25,
        primary_unit: 'µg/m³ (PM2.5)',
        status_label: aqiLabelFromValue(pm25),
        metrics: {
          pm25,
          pm10: toNum(cur.pm10),
          us_aqi: toNum(cur.us_aqi),
          ozone: toNum(cur.ozone),
          no2: toNum(cur.nitrogen_dioxide),
          provider: 'Open-Meteo Atmospheric Model',
        },
        observed_at: cur.time ? toIsoThaiDateTime(cur.time) : nowIso,
        fetched_at: nowIso,
      });
      sourceResults[`${province.slug}_open_meteo_aqi`] = { ok: true, count: 1 };
    } catch (err) {
      sourceResults[`${province.slug}_open_meteo_aqi`] = { ok: false, count: 0, error: err.message };
    }
  });

  // 3. ThaiWater Water Level (sort critical/non-normal first, cap 20 per province)
  if (waterRes.status === 'fulfilled') {
    const list = waterRes.value?.waterlevel_data?.data || [];
    for (const province of provinces) {
      const matched = list
        .filter((x) => normalizeThaiProvinceName(x?.geocode?.province_name?.th) === province.name_th)
        .sort((a, b) => {
          const sa = Math.abs((toNum(a.situation_level) ?? 3) - 3);
          const sb = Math.abs((toNum(b.situation_level) ?? 3) - 3);
          return sb - sa;
        })
        .slice(0, 20);
      const rows = matched.map((x) => {
        const st = x.station || {};
        const geo = x.geocode || {};
        const msl = toNum(x.waterlevel_msl);
        const levelM = toNum(x.waterlevel_m);
        const stationName = st?.tele_station_name?.th || st?.tele_station_oldcode || `สถานี ${x.id}`;
        const district = geo?.amphoe_name?.th ? `อ.${geo.amphoe_name.th}` : '';
        return {
          id: `${province.slug}:water_level:thaiwater:${st.id || x.id}`,
          province_slug: province.slug,
          source_id: `${province.slug}_thaiwater_level`,
          metric_type: 'water_level',
          station_id: String(st.tele_station_oldcode || st.id || x.id),
          station_name: String(stationName),
          district,
          latitude: toNum(st.tele_station_lat),
          longitude: toNum(st.tele_station_long),
          primary_value: msl ?? levelM,
          primary_unit: msl !== null ? 'ม.รทก.' : 'ม.',
          status_label: waterSituationLabel(x.situation_level),
          metrics: {
            waterlevel_msl: msl,
            waterlevel_m: levelM,
            storage_percent: toNum(x.storage_percent),
            situation_level: toNum(x.situation_level),
            river: x?.river_name || null,
            diff_wl_bank: toNum(x.diff_wl_bank),
            diff_wl_bank_text: x.diff_wl_bank_text || null,
            tambon: geo?.tumbon_name?.th || null,
            agency: x?.agency?.agency_shortname?.th || x?.agency?.agency_name?.th || 'สสน.',
          },
          observed_at: toIsoThaiDateTime(x.waterlevel_datetime),
          fetched_at: nowIso,
        };
      });
      readings.push(...rows);
      sourceResults[`${province.slug}_thaiwater_level`] = { ok: true, count: rows.length };
    }
  } else {
    const errMsg = waterRes.reason?.message || 'ThaiWater level failed';
    for (const province of provinces) {
      sourceResults[`${province.slug}_thaiwater_level`] = { ok: false, count: 0, error: errMsg };
    }
  }

  // 4. ThaiWater Rainfall 24h (sort highest rain first, cap 15 per province)
  if (rainRes.status === 'fulfilled') {
    const list = rainRes.value?.data || [];
    for (const province of provinces) {
      const matched = list
        .filter((x) => normalizeThaiProvinceName(x?.geocode?.province_name?.th) === province.name_th)
        .sort((a, b) => (toNum(b.rain_24h) ?? -1) - (toNum(a.rain_24h) ?? -1))
        .slice(0, 15);
      const rows = matched.map((x) => {
        const st = x.station || {};
        const geo = x.geocode || {};
        const rain24 = toNum(x.rain_24h) ?? 0;
        let status = 'ไม่มีฝน';
        if (rain24 > 90) status = 'ฝนตกหนักมาก';
        else if (rain24 > 35) status = 'ฝนตกหนัก';
        else if (rain24 > 10) status = 'ฝนตกปานกลาง';
        else if (rain24 > 0.1) status = 'ฝนตกเล็กน้อย';
        return {
          id: `${province.slug}:rainfall:thaiwater:${st.id || x.id}`,
          province_slug: province.slug,
          source_id: `${province.slug}_thaiwater_rain`,
          metric_type: 'rainfall',
          station_id: String(st.tele_station_oldcode || st.id || x.id),
          station_name: String(st?.tele_station_name?.th || `สถานีฝน ${x.id}`),
          district: geo?.amphoe_name?.th ? `อ.${geo.amphoe_name.th}` : '',
          latitude: toNum(st.tele_station_lat),
          longitude: toNum(st.tele_station_long),
          primary_value: rain24,
          primary_unit: 'มม./24ชม.',
          status_label: status,
          metrics: {
            rain_24h: rain24,
            rain_1h: toNum(x.rain_1h),
            tambon: geo?.tumbon_name?.th || null,
            agency: x?.agency?.agency_shortname?.th || 'สสน.',
          },
          observed_at: toIsoThaiDateTime(x.rainfall_datetime),
          fetched_at: nowIso,
        };
      });
      readings.push(...rows);
      sourceResults[`${province.slug}_thaiwater_rain`] = { ok: true, count: rows.length };
    }
  } else {
    const errMsg = rainRes.reason?.message || 'ThaiWater rain failed';
    for (const province of provinces) {
      sourceResults[`${province.slug}_thaiwater_rain`] = { ok: false, count: 0, error: errMsg };
    }
  }

  // 5. ThaiWater Major Dams (`thailand_main_dam`)
  if (damRes.status === 'fulfilled') {
    const list = Array.isArray(damRes.value) ? damRes.value : [];
    for (const province of provinces) {
      const matched = list.filter((d) => normalizeThaiProvinceName(d?.geocode?.province_name?.th) === province.name_th);
      const rows = matched.map((d) => {
        const dam = d.dam || {};
        const geo = d.geocode || {};
        const pct = toNum(d.dam_storage_percent);
        const rawName = String(dam?.dam_name?.th || dam?.dam_name?.en || `เขื่อน ${dam.id || d.id}`).trim();
        const damName = rawName.startsWith('เขื่อน') ? rawName : `เขื่อน${rawName}`;
        const amphoe = geo?.amphoe_name?.th ? `อ.${geo.amphoe_name.th}` : '';
        return {
          id: `${province.slug}:dam_storage:thaiwater:${dam.id || d.id}`,
          province_slug: province.slug,
          source_id: `${province.slug}_thaiwater_dam`,
          metric_type: 'dam_storage',
          station_id: String(dam.dam_oldcode || dam.id || d.id),
          station_name: damName,
          district: amphoe,
          latitude: toNum(dam.dam_lat),
          longitude: toNum(dam.dam_long),
          primary_value: pct,
          primary_unit: '% ความจุ',
          status_label: damStatusLabel(pct),
          metrics: {
            dam_storage_mcm: toNum(d.dam_storage),
            dam_storage_percent: pct,
            dam_inflow: toNum(d.dam_inflow),
            dam_released: toNum(d.dam_released),
            dam_uses_water: toNum(d.dam_uses_water),
            basin: d?.basin?.basin_name?.th || null,
            dam_date: d.dam_date || null,
            agency: d?.agency?.agency_shortname?.th || 'สสน.',
            provider: 'สถาบันสารสนเทศทรัพยากรน้ำ (สสน.)',
          },
          observed_at: d.dam_date ? toIsoThaiDateTime(`${d.dam_date} 07:00:00`) : nowIso,
          fetched_at: nowIso,
        };
      });
      readings.push(...rows);
      sourceResults[`${province.slug}_thaiwater_dam`] = { ok: true, count: rows.length };
    }
  } else {
    const errMsg = damRes.reason?.message || 'ThaiWater dam failed';
    for (const province of provinces) {
      sourceResults[`${province.slug}_thaiwater_dam`] = { ok: false, count: 0, error: errMsg };
    }
  }

  // 6. TMD WeatherToday V2
  if (tmdRes.status === 'fulfilled') {
    const rawList = tmdRes.value?.Stations?.Station || [];
    const list = Array.isArray(rawList) ? rawList : [rawList];
    for (const province of provinces) {
      const matched = list.filter((s) => normalizeThaiProvinceName(s?.Province) === province.name_th);
      const rows = matched.map((s) => {
        const obs = s.Observation || {};
        const temp = parseTmdVal(obs.Temperature);
        const maxTemp = parseTmdVal(obs.MaxTemperature);
        const minTemp = parseTmdVal(obs.MinTemperature);
        const humidity = parseTmdVal(obs.RelativeHumidity);
        const pressure = parseTmdVal(obs.MeanSeaLevelPressure);
        const rainfall = parseTmdVal(obs.Rainfall);
        const windSpeed = parseTmdVal(obs.WindSpeed);
        return {
          id: `${province.slug}:weather:tmd:${s.WmoStationNumber}`,
          province_slug: province.slug,
          source_id: `${province.slug}_tmd_weather`,
          metric_type: 'weather',
          station_id: String(s.WmoStationNumber),
          station_name: `สถานีอุตุนิยมวิทยา ${s.StationNameThai || s.StationNameEnglish}`,
          district: s.StationNameThai ? `สถานี${s.StationNameThai}` : province.name_th,
          latitude: parseTmdVal(s.Latitude),
          longitude: parseTmdVal(s.Longitude),
          primary_value: temp,
          primary_unit: '°C',
          status_label: temp !== null ? (temp < 20 ? 'อากาศเย็น' : temp > 34 ? 'อากาศร้อน' : 'ปกติ') : 'ไม่ระบุ',
          metrics: {
            temperature_c: temp,
            max_temp_c: maxTemp,
            min_temp_c: minTemp,
            relative_humidity_pct: humidity,
            pressure_hpa: pressure,
            rainfall_mm: rainfall,
            wind_speed_kmh: windSpeed,
            provider: 'กรมอุตุนิยมวิทยา (TMD)',
          },
          observed_at: toIsoThaiDateTime(obs.DateTime),
          fetched_at: nowIso,
        };
      });
      readings.push(...rows);
      sourceResults[`${province.slug}_tmd_weather`] = { ok: true, count: rows.length };
    }
  } else {
    const errMsg = tmdRes.reason?.message || 'TMD failed';
    for (const province of provinces) {
      sourceResults[`${province.slug}_tmd_weather`] = { ok: false, count: 0, error: errMsg };
    }
  }

  // 7. NASA FIRMS NOAA-20 VIIRS 24h Hotspots (bounding-box summary + top 10 FRP points)
  if (firmsRes.status === 'fulfilled' && firmsRes.value?.status >= 200 && firmsRes.value?.status < 300) {
    const lines = String(firmsRes.value.text || '').trim().split(/\r?\n/);
    if (lines.length >= 2) {
      const header = lines[0].split(',').map((h) => h.trim());
      const latIdx = header.indexOf('latitude');
      const lonIdx = header.indexOf('longitude');
      const frpIdx = header.indexOf('frp');
      const confIdx = header.indexOf('confidence');
      const dateIdx = header.indexOf('acq_date');
      const timeIdx = header.indexOf('acq_time');

      const buckets = new Map(provinces.map((p) => [p.slug, { count: 0, highConf: 0, maxFrp: 0, latestIso: null, points: [] }]));

      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',');
        const lat = Number(cols[latIdx]);
        const lon = Number(cols[lonIdx]);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const frp = Number(cols[frpIdx]) || 0;
        const conf = String(cols[confIdx] || '').trim().toLowerCase();
        const acqDate = String(cols[dateIdx] || '').trim();
        const acqTime = String(cols[timeIdx] || '').trim();
        const isoUtc = toIsoFirmsUtc(acqDate, acqTime);

        for (const province of provinces) {
          if (!Array.isArray(province.bbox) || province.bbox.length !== 4) continue;
          const [minLat, maxLat, minLon, maxLon] = province.bbox;
          if (lat >= minLat && lat <= maxLat && lon >= minLon && lon <= maxLon) {
            const b = buckets.get(province.slug);
            b.count++;
            if (conf === 'high' || conf === 'h') b.highConf++;
            if (frp > b.maxFrp) b.maxFrp = frp;
            if (isoUtc && (!b.latestIso || isoUtc > b.latestIso)) b.latestIso = isoUtc;
            b.points.push({ lat, lon, frp: Number(frp.toFixed(2)), confidence: conf, acq_date: acqDate, acq_time: acqTime });
          }
        }
      }

      for (const province of provinces) {
        const b = buckets.get(province.slug);
        const top10 = b.points.sort((a, c) => c.frp - a.frp).slice(0, 10);
        readings.push({
          id: `${province.slug}:hotspot:firms_viirs:${province.slug}`,
          province_slug: province.slug,
          source_id: `${province.slug}_nasa_firms`,
          metric_type: 'hotspot',
          station_id: `VIIRS_${province.code}`,
          station_name: `จุดความร้อนดาวเทียม 24 ชม. พื้นที่จังหวัด${province.name_th}และแนวชายแดน`,
          district: `ครอบคลุมพื้นที่จังหวัด${province.name_th}`,
          latitude: province.latitude,
          longitude: province.longitude,
          primary_value: b.count,
          primary_unit: 'จุด/24ชม.',
          status_label: hotspotStatusLabel(b.count),
          metrics: {
            hotspot_count_24h: b.count,
            high_confidence_count: b.highConf,
            max_frp_mw: Number(b.maxFrp.toFixed(2)),
            satellite: 'NOAA-20 VIIRS (375m)',
            matching_method: 'province_bbox',
            bbox: province.bbox,
            sample_hotspots: top10,
            provider: 'NASA FIRMS',
          },
          observed_at: b.latestIso || nowIso,
          fetched_at: nowIso,
        });
        sourceResults[`${province.slug}_nasa_firms`] = { ok: true, count: b.count };
      }
    } else {
      for (const province of provinces) {
        sourceResults[`${province.slug}_nasa_firms`] = { ok: false, count: 0, error: 'Empty FIRMS CSV' };
      }
    }
  } else {
    const errMsg = firmsRes.reason?.message || `HTTP ${firmsRes.value?.status || 0}`;
    for (const province of provinces) {
      sourceResults[`${province.slug}_nasa_firms`] = { ok: false, count: 0, error: errMsg };
    }
  }

  // 8. TMD Earthquakes (RSS + DailySeismicEvent V1)
  if (eqRes.status === 'fulfilled' && eqRes.value) {
    readings.push(...(eqRes.value.readings || []));
    Object.assign(sourceResults, eqRes.value.sourceResults || {});
  } else if (provinces.some((p) => p.slug === 'bangkok')) {
    sourceResults.bangkok_tmd_earthquake = {
      ok: false,
      count: 0,
      error: eqRes.reason?.message || 'TMD earthquake feed failed',
    };
  }

  return { readings, sourceResults };
}

/**
 * Fetches live environmental telemetry for a single province or `'all'` active provinces.
 */
export async function fetchEnvironmentReadings(provinceSlug = 'nan') {
  if (provinceSlug === 'all' || provinceSlug === 'active') {
    return fetchEnvironmentReadingsBatch(getActiveProvinces().map((p) => p.slug));
  }
  return fetchEnvironmentReadingsBatch([provinceSlug]);
}
