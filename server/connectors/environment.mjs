import { getProvince } from './provinces.mjs';
import { httpGetJson } from '../lib/http.mjs';

function toNum(v) {
  if (v === null || v === undefined || v === '' || v === '-1' || v === -1) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function toIsoThaiDateTime(dtStr) {
  if (!dtStr) return new Date().toISOString();
  const s = String(dtStr).trim().replace(' ', 'T');
  // If already has timezone
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
  }
  // Treat Thai local time (UTC+7)
  const d = new Date(`${s}+07:00`);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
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

function parseTmdVal(field) {
  if (field === null || field === undefined) return null;
  if (typeof field === 'object' && '@value' in field) return toNum(field['@value']);
  return toNum(field);
}

/**
 * Fetches all live environmental telemetry for a Thai province:
 * Air4Thai (PCD), Open-Meteo AQI, ThaiWater water level, ThaiWater 24h rain, TMD WeatherToday.
 */
export async function fetchEnvironmentReadings(provinceSlug = 'nan') {
  const province = getProvince(provinceSlug);
  const nowIso = new Date().toISOString();
  const readings = [];
  const sourceResults = {};

  // 1. Air4Thai (กรมควบคุมมลพิษ) — strictly filter province after last comma in areaTH
  try {
    const data = await httpGetJson('http://air4thai.pcd.go.th/services/getNewAQI_JSON.php', {
      timeoutMs: 12000,
      allowInsecureTls: true,
    });
    const matched = (data?.stations || []).filter((s) => {
      const area = String(s.areaTH || '');
      const parts = area.split(',');
      const lastPart = parts[parts.length - 1]?.trim() || '';
      return lastPart === province.name_th;
    });
    const rows = matched.map((s) => {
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
    });
    readings.push(...rows);
    sourceResults[`${province.slug}_air4thai`] = { ok: true, count: rows.length };
  } catch (err) {
    sourceResults[`${province.slug}_air4thai`] = { ok: false, count: 0, error: err.message };
  }

  // 2. Open-Meteo Air Quality (supplemental atmospheric data for province center)
  try {
    const omUrl =
      `https://air-quality-api.open-meteo.com/v1/air-quality` +
      `?latitude=${province.latitude}&longitude=${province.longitude}` +
      `&current=pm2_5,pm10,us_aqi,ozone,nitrogen_dioxide&timezone=Asia%2FBangkok`;
    const data = await httpGetJson(omUrl, { timeoutMs: 10000 });
    const cur = data?.current || {};
    const pm25 = toNum(cur.pm2_5);
    const row = {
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
    };
    readings.push(row);
    sourceResults[`${province.slug}_open_meteo_aqi`] = { ok: true, count: 1 };
  } catch (err) {
    sourceResults[`${province.slug}_open_meteo_aqi`] = { ok: false, count: 0, error: err.message };
  }

  // 3. ThaiWater Water Level (สสน.)
  try {
    const data = await httpGetJson('https://api-v3.thaiwater.net/api/v1/thaiwater30/public/waterlevel_load', {
      timeoutMs: 15000,
    });
    const list = data?.waterlevel_data?.data || [];
    const matched = list.filter((x) => x?.geocode?.province_name?.th === province.name_th);
    const rows = matched.slice(0, 40).map((x) => {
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
  } catch (err) {
    sourceResults[`${province.slug}_thaiwater_level`] = { ok: false, count: 0, error: err.message };
  }

  // 4. ThaiWater Rainfall 24h (สสน.) — sort by highest rain first, cap top 30 stations
  try {
    const data = await httpGetJson('https://api-v3.thaiwater.net/api/v1/thaiwater30/public/rain_24h', {
      timeoutMs: 15000,
    });
    const list = data?.data || [];
    const matched = list
      .filter((x) => x?.geocode?.province_name?.th === province.name_th)
      .sort((a, b) => (toNum(b.rain_24h) ?? -1) - (toNum(a.rain_24h) ?? -1))
      .slice(0, 30);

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
  } catch (err) {
    sourceResults[`${province.slug}_thaiwater_rain`] = { ok: false, count: 0, error: err.message };
  }

  // 5. TMD WeatherToday V2 (กรมอุตุนิยมวิทยา)
  try {
    const data = await httpGetJson('https://data.tmd.go.th/api/WeatherToday/V2/?uid=api&ukey=api12345&format=json', {
      timeoutMs: 12000,
      allowInsecureTls: true,
    });
    const list = data?.Stations?.Station || [];
    const matched = (Array.isArray(list) ? list : [list]).filter(
      (s) => String(s?.Province || '').trim() === province.name_th
    );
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
  } catch (err) {
    sourceResults[`${province.slug}_tmd_weather`] = { ok: false, count: 0, error: err.message };
  }

  return { readings, sourceResults };
}
