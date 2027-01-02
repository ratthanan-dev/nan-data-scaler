#!/usr/bin/env node
/**
 * Generates watermark-free, high-detail Thailand SVG vector assets from
 * OpenGISData-Thailand GeoJSON matched against DOPA codes in PROVINCES,
 * enriched with official subdistrict names and postal codes from
 * thailand-geography-json.
 *
 * Outputs:
 *   1. web/src/data/thailandMapPaths.json          (national 77-province SVG paths)
 *   2. web/public/maps/districts/<slug>.json       (per-province 928 amphoe/khet detail maps)
 *   3. web/public/maps/subdistricts/<slug>.json    (per-province 7,367 tambon/khwaeng overlays)
 *
 * Usage: node scripts/build-thailand-map.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { PROVINCES } from '../server/connectors/provinces.mjs';

const PROVINCES_URL =
  'https://raw.githubusercontent.com/chingchai/OpenGISData-Thailand/master/provinces.geojson';
const DISTRICTS_URL =
  'https://raw.githubusercontent.com/chingchai/OpenGISData-Thailand/master/districts.geojson';
const SUBDISTRICTS_URL =
  'https://raw.githubusercontent.com/chingchai/OpenGISData-Thailand/master/subdistricts.geojson';
const GEO_SUBDISTRICTS_URL =
  'https://raw.githubusercontent.com/thailand-geography-data/thailand-geography-json/main/src/subdistricts.json';

const OUT_NATIONAL = path.resolve(process.cwd(), 'web/src/data/thailandMapPaths.json');
const OUT_DISTRICTS_NATIONAL = path.resolve(process.cwd(), 'web/public/maps/districts-national.json');
const OUT_DISTRICTS_DIR = path.resolve(process.cwd(), 'web/public/maps/districts');
const OUT_SUBDISTRICTS_DIR = path.resolve(process.cwd(), 'web/public/maps/subdistricts');

// National SVG canvas (must remain 580x1000 for existing tests & projection compatibility)
const VIEW_W = 580;
const VIEW_H = 1000;
const PAD = 16;
const MIN_LON = 97.0;
const MAX_LON = 106.0;
const MIN_LAT = 5.3;
const MAX_LAT = 20.8;
const COS_LAT = Math.cos((13.0 * Math.PI) / 180);

const spanX = (MAX_LON - MIN_LON) * COS_LAT;
const spanY = MAX_LAT - MIN_LAT;
const SCALE = Math.min((VIEW_W - PAD * 2) / spanX, (VIEW_H - PAD * 2) / spanY);
const OFFSET_X = (VIEW_W - spanX * SCALE) / 2;
const OFFSET_Y = (VIEW_H - spanY * SCALE) / 2;

const NATIONAL_DP_TOL = 0.45;
const NATIONAL_MIN_ISLAND_DIAG = 1.8;

// Per-province zoomed modal SVG canvas
const PROV_W = 820;
const PROV_H = 680;
const PROV_PAD = 36;
const DISTRICT_DP_TOL = 0.45;
const DISTRICT_MIN_ISLAND_DIAG = 2.0;
const SUBDISTRICT_DP_TOL = 0.6;
const SUBDISTRICT_MIN_ISLAND_DIAG = 2.0;

function makeProjector(proj) {
  return (lat, lon) => [
    proj.offsetX + (lon - proj.minLon) * proj.cosLat * proj.scale,
    proj.offsetY + (proj.maxLat - lat) * proj.scale,
  ];
}

const nationalProj = {
  minLon: MIN_LON,
  maxLon: MAX_LON,
  minLat: MIN_LAT,
  maxLat: MAX_LAT,
  cosLat: COS_LAT,
  scale: SCALE,
  offsetX: OFFSET_X,
  offsetY: OFFSET_Y,
};
const projectNational = makeProjector(nationalProj);

function perpDistSq(p, a, b) {
  let dx = b[0] - a[0];
  let dy = b[1] - a[1];
  if (dx !== 0 || dy !== 0) {
    const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy);
    if (t > 1) {
      dx = p[0] - b[0];
      dy = p[1] - b[1];
      return dx * dx + dy * dy;
    } else if (t > 0) {
      dx = p[0] - (a[0] + dx * t);
      dy = p[1] - (a[1] + dy * t);
      return dx * dx + dy * dy;
    }
  }
  dx = p[0] - a[0];
  dy = p[1] - a[1];
  return dx * dx + dy * dy;
}

function simplifyDp(points, tol) {
  if (points.length <= 4) return points;
  const tolSq = tol * tol;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const stack = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop();
    let maxDistSq = 0;
    let index = -1;
    for (let i = start + 1; i < end; i++) {
      const d = perpDistSq(points[i], points[start], points[end]);
      if (d > maxDistSq) {
        maxDistSq = d;
        index = i;
      }
    }
    if (maxDistSq > tolSq && index !== -1) {
      keep[index] = 1;
      if (index - start > 1) stack.push([start, index]);
      if (end - index > 1) stack.push([index, end]);
    }
  }

  const out = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) out.push(points[i]);
  }
  return out;
}

function ringBbox(pts) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const dx = maxX - minX;
  const dy = maxY - minY;
  return { minX, maxX, minY, maxY, diag: Math.hypot(dx, dy), area: dx * dy };
}

function signedRingArea(pts) {
  let area = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    area += pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1];
  }
  return Math.abs(area) / 2;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

function ringToPath(pts) {
  if (pts.length < 3) return '';
  const fx = round1(pts[0][0]);
  const fy = round1(pts[0][1]);
  let d = `M${fx},${fy}`;
  let prevX = fx;
  let prevY = fy;
  let emitted = 1;
  for (let i = 1; i < pts.length; i++) {
    const x = round1(pts[i][0]);
    const y = round1(pts[i][1]);
    if (x === prevX && y === prevY) continue;
    d += `L${x},${y}`;
    prevX = x;
    prevY = y;
    emitted++;
  }
  if (emitted < 3) return '';
  return `${d}Z`;
}

function extractPolygons(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

function geometryLonLatBbox(features) {
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const feat of features) {
    for (const rings of extractPolygons(feat.geometry)) {
      const outer = rings[0] || [];
      for (const [lon, lat] of outer) {
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
    }
  }
  return { minLon, maxLon, minLat, maxLat };
}

function buildProvinceProjection(bbox) {
  const centerLat = (bbox.minLat + bbox.maxLat) / 2;
  const cosLat = Math.cos((centerLat * Math.PI) / 180);
  const spanLon = Math.max(0.05, (bbox.maxLon - bbox.minLon) * cosLat);
  const spanLat = Math.max(0.05, bbox.maxLat - bbox.minLat);
  const scale = Math.min((PROV_W - PROV_PAD * 2) / spanLon, (PROV_H - PROV_PAD * 2) / spanLat);
  const offsetX = (PROV_W - spanLon * scale) / 2;
  const offsetY = (PROV_H - spanLat * scale) / 2;
  return {
    minLon: bbox.minLon,
    maxLon: bbox.maxLon,
    minLat: bbox.minLat,
    maxLat: bbox.maxLat,
    cosLat: Number(cosLat.toFixed(6)),
    scale: Number(scale.toFixed(6)),
    offsetX: Number(offsetX.toFixed(3)),
    offsetY: Number(offsetY.toFixed(3)),
  };
}

function geometryToSvgPath(geometry, projectFn, dpTol, minIslandDiag, keepHoles = false) {
  const polys = extractPolygons(geometry);
  const projected = polys
    .map((rings) => {
      const outer = (rings[0] || []).map(([lon, lat]) => projectFn(lat, lon));
      if (outer.length < 4) return null;
      const bb = ringBbox(outer);
      const area = signedRingArea(outer);
      const holes = keepHoles
        ? rings.slice(1).map((r) => r.map(([lon, lat]) => projectFn(lat, lon)))
        : [];
      return { outer, holes, bb, area };
    })
    .filter(Boolean)
    .sort((a, b) => b.area - a.area);

  if (projected.length === 0) return { d: '', bbox: null };

  const parts = [];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < projected.length; i++) {
    const poly = projected[i];
    if (i > 0 && poly.bb.diag < minIslandDiag) continue;
    const simpOuter = simplifyDp(poly.outer, dpTol);
    const outerPath = ringToPath(simpOuter);
    if (!outerPath) continue;
    parts.push(outerPath);
    if (poly.bb.minX < minX) minX = poly.bb.minX;
    if (poly.bb.maxX > maxX) maxX = poly.bb.maxX;
    if (poly.bb.minY < minY) minY = poly.bb.minY;
    if (poly.bb.maxY > maxY) maxY = poly.bb.maxY;

    if (keepHoles && poly.holes.length > 0) {
      for (const h of poly.holes) {
        if (h.length < 4) continue;
        const hbb = ringBbox(h);
        if (hbb.diag < minIslandDiag * 1.5) continue;
        const hp = ringToPath(simplifyDp(h, dpTol));
        if (hp) parts.push(hp);
      }
    }
  }

  const bbox = Number.isFinite(minX)
    ? [round1(minX), round1(minY), round1(maxX), round1(maxY)]
    : null;
  return { d: parts.join(''), bbox };
}

async function fetchJson(url) {
  console.log('[map] Fetching', url);
  const res = await fetch(url, { signal: AbortSignal.timeout(45000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

function normalizePostcodes(val) {
  if (!Array.isArray(val)) return val ? [String(val).trim()] : [];
  return [...new Set(val.map((x) => String(x || '').trim()).filter(Boolean))].sort();
}

async function main() {
  const [provGeo, distGeo, subGeo, geoSubsRaw] = await Promise.all([
    fetchJson(PROVINCES_URL),
    fetchJson(DISTRICTS_URL),
    fetchJson(SUBDISTRICTS_URL),
    fetchJson(GEO_SUBDISTRICTS_URL),
  ]);

  const byCode = new Map(PROVINCES.map((p) => [p.code, p]));

  // Group GeoJSON features by province code
  const provFeatMap = new Map();
  for (const feat of provGeo.features || []) {
    const code = String(feat?.properties?.pro_code ?? '').padStart(2, '0');
    if (!byCode.has(code)) {
      throw new Error(`Unmatched province code in GeoJSON: ${code}`);
    }
    provFeatMap.set(code, feat);
  }

  const distByProv = new Map();
  for (const feat of distGeo.features || []) {
    const pCode = String(feat?.properties?.pro_code ?? '').padStart(2, '0');
    if (!distByProv.has(pCode)) distByProv.set(pCode, []);
    distByProv.get(pCode).push(feat);
  }

  const subByProv = new Map();
  for (const feat of subGeo.features || []) {
    const pCode = String(feat?.properties?.pro_code ?? '').padStart(2, '0');
    if (!subByProv.has(pCode)) subByProv.set(pCode, []);
    subByProv.get(pCode).push(feat);
  }

  // Build subdistrict metadata index by 4-digit districtCode
  const subMetaByDist = new Map();
  for (const row of Array.isArray(geoSubsRaw) ? geoSubsRaw : []) {
    const dCode = String(row?.districtCode ?? '').padStart(4, '0');
    if (!subMetaByDist.has(dCode)) subMetaByDist.set(dCode, []);
    subMetaByDist.get(dCode).push({
      code: String(row?.subdistrictCode ?? '').padStart(6, '0'),
      name_th: String(row?.subdistrictNameTh || '').trim(),
      postcode: row?.postalCode ? String(row.postalCode).trim() : '',
    });
  }
  for (const list of subMetaByDist.values()) {
    list.sort((a, b) => Number(a.code) - Number(b.code));
  }

  fs.mkdirSync(path.dirname(OUT_NATIONAL), { recursive: true });
  fs.mkdirSync(OUT_DISTRICTS_DIR, { recursive: true });
  fs.mkdirSync(OUT_SUBDISTRICTS_DIR, { recursive: true });

  const nationalProvinces = [];
  const nationalDistrictPaths = [];
  let totalDistrictBytes = 0;
  let totalSubdistrictBytes = 0;
  let totalDistrictCount = 0;
  let totalSubdistrictFeatCount = 0;

  for (const prov of PROVINCES) {
    const provFeat = provFeatMap.get(prov.code);
    if (!provFeat) throw new Error(`Missing province geometry for ${prov.slug} (${prov.code})`);

    // 1. National path
    const natRes = geometryToSvgPath(
      provFeat.geometry,
      projectNational,
      NATIONAL_DP_TOL,
      NATIONAL_MIN_ISLAND_DIAG,
      false
    );
    if (!natRes.d) throw new Error(`Empty national path for ${prov.slug}`);

    const [cx, cy] = projectNational(prov.latitude, prov.longitude);
    const provProps = provFeat.properties || {};
    const distFeats = (distByProv.get(prov.code) || []).sort(
      (a, b) => Number(a.properties?.amp_code || 0) - Number(b.properties?.amp_code || 0)
    );
    const subFeats = (subByProv.get(prov.code) || []).sort(
      (a, b) => Number(a.properties?.tam_code || 0) - Number(b.properties?.tam_code || 0)
    );

    if (distFeats.length === 0) {
      throw new Error(`No districts found for ${prov.slug} (${prov.code})`);
    }

    nationalProvinces.push({
      slug: prov.slug,
      code: prov.code,
      name_th: prov.name_th,
      name_en: prov.name_en,
      region: prov.region,
      cx: round1(cx),
      cy: round1(cy),
      area_sqkm: provProps.area_sqkm ? Math.round(Number(provProps.area_sqkm) * 10) / 10 : null,
      district_count: distFeats.length,
      d: natRes.d,
    });

    // 2. Per-province local projection (shared by districts & subdistricts for exact alignment)
    const bbox = geometryLonLatBbox([provFeat, ...distFeats]);
    const localProj = buildProvinceProjection(bbox);
    const projectLocal = makeProjector(localProj);

    const provOutline = geometryToSvgPath(
      provFeat.geometry,
      projectLocal,
      DISTRICT_DP_TOL,
      DISTRICT_MIN_ISLAND_DIAG,
      true
    );

    const subCountFromGeoJson = new Map();
    for (const sf of subFeats) {
      const aCode = String(sf.properties?.amp_code || '').padStart(4, '0');
      subCountFromGeoJson.set(aCode, (subCountFromGeoJson.get(aCode) || 0) + 1);
    }

    let provSubTotal = 0;
    const districtsOut = [];
    for (const df of distFeats) {
      const dp = df.properties || {};
      const ampCode = String(dp.amp_code || '').padStart(4, '0');
      const dPathRes = geometryToSvgPath(
        df.geometry,
        projectLocal,
        DISTRICT_DP_TOL,
        DISTRICT_MIN_ISLAND_DIAG,
        true
      );
      if (!dPathRes.d) continue;

      const dLat = Number(dp.lat);
      const dLon = Number(dp.lon);
      let dcx, dcy;
      if (Number.isFinite(dLat) && Number.isFinite(dLon)) {
        [dcx, dcy] = projectLocal(dLat, dLon);
      } else if (dPathRes.bbox) {
        dcx = (dPathRes.bbox[0] + dPathRes.bbox[2]) / 2;
        dcy = (dPathRes.bbox[1] + dPathRes.bbox[3]) / 2;
      } else {
        dcx = PROV_W / 2;
        dcy = PROV_H / 2;
      }

      const subList = subMetaByDist.get(ampCode) || [];
      const subCount = subList.length || subCountFromGeoJson.get(ampCode) || 0;
      provSubTotal += subCount;

      const postcodes = normalizePostcodes(dp.postcode);
      const subNamesPostcodes = subList.length > 0 ? subList : [];

      const natDistRes = geometryToSvgPath(
        df.geometry,
        projectNational,
        0.55,
        2.0,
        false
      );
      if (natDistRes.d) {
        nationalDistrictPaths.push(natDistRes.d);
      }

      districtsOut.push({
        code: ampCode,
        name_th: String(dp.amp_th || '').trim(),
        name_en: String(dp.amp_en || '').trim(),
        area_sqkm: dp.area_sqkm ? Math.round(Number(dp.area_sqkm) * 10) / 10 : null,
        perimeter_km: dp.perimeter ? Math.round(Number(dp.perimeter) * 10) / 10 : null,
        postcodes:
          postcodes.length > 0
            ? postcodes
            : normalizePostcodes(subNamesPostcodes.map((s) => s.postcode)),
        subdistrict_count: subCount,
        subdistricts: subNamesPostcodes,
        cx: round1(dcx),
        cy: round1(dcy),
        bbox: dPathRes.bbox,
        d: dPathRes.d,
      });
    }

    const districtPayload = {
      slug: prov.slug,
      code: prov.code,
      name_th: prov.name_th,
      name_en: prov.name_en,
      region: prov.region,
      area_sqkm: provProps.area_sqkm ? Math.round(Number(provProps.area_sqkm) * 10) / 10 : null,
      district_count: districtsOut.length,
      subdistrict_count: provSubTotal,
      postcodes: normalizePostcodes(provProps.postcode),
      viewBox: { width: PROV_W, height: PROV_H },
      projection: localProj,
      provincePath: provOutline.d,
      districts: districtsOut,
    };

    const distJson = JSON.stringify(districtPayload);
    fs.writeFileSync(path.join(OUT_DISTRICTS_DIR, `${prov.slug}.json`), distJson, 'utf8');
    totalDistrictBytes += distJson.length;
    totalDistrictCount += districtsOut.length;

    // 3. Per-province subdistricts overlay (lazy-loaded)
    const subsOut = [];
    for (const sf of subFeats) {
      const sp = sf.properties || {};
      const tamCode = String(sp.tam_code || '').padStart(6, '0');
      const ampCode = String(sp.amp_code || '').padStart(4, '0');
      const sPathRes = geometryToSvgPath(
        sf.geometry,
        projectLocal,
        SUBDISTRICT_DP_TOL,
        SUBDISTRICT_MIN_ISLAND_DIAG,
        false
      );
      if (!sPathRes.d) continue;

      const sLat = Number(sp.lat);
      const sLon = Number(sp.lon);
      let scx, scy;
      if (Number.isFinite(sLat) && Number.isFinite(sLon)) {
        [scx, scy] = projectLocal(sLat, sLon);
      } else if (sPathRes.bbox) {
        scx = (sPathRes.bbox[0] + sPathRes.bbox[2]) / 2;
        scy = (sPathRes.bbox[1] + sPathRes.bbox[3]) / 2;
      } else {
        scx = PROV_W / 2;
        scy = PROV_H / 2;
      }

      subsOut.push({
        code: tamCode,
        amp_code: ampCode,
        name_th: String(sp.tam_th || '').trim(),
        name_en: String(sp.tam_en || '').trim(),
        area_sqkm: sp.area_sqkm ? Math.round(Number(sp.area_sqkm) * 100) / 100 : null,
        postcodes: normalizePostcodes(sp.postcode),
        cx: round1(scx),
        cy: round1(scy),
        d: sPathRes.d,
      });
    }

    const subPayload = {
      slug: prov.slug,
      code: prov.code,
      viewBox: { width: PROV_W, height: PROV_H },
      subdistricts: subsOut,
    };

    const subJson = JSON.stringify(subPayload);
    fs.writeFileSync(path.join(OUT_SUBDISTRICTS_DIR, `${prov.slug}.json`), subJson, 'utf8');
    totalSubdistrictBytes += subJson.length;
    totalSubdistrictFeatCount += subsOut.length;
  }

  if (nationalProvinces.length !== 77) {
    throw new Error(`Expected 77 provinces, generated ${nationalProvinces.length}`);
  }

  const nationalPayload = {
    viewBox: { width: VIEW_W, height: VIEW_H },
    projection: {
      minLon: MIN_LON,
      maxLon: MAX_LON,
      minLat: MIN_LAT,
      maxLat: MAX_LAT,
      cosLat: Number(COS_LAT.toFixed(6)),
      scale: Number(SCALE.toFixed(6)),
      offsetX: Number(OFFSET_X.toFixed(4)),
      offsetY: Number(OFFSET_Y.toFixed(4)),
    },
    provinces: nationalProvinces,
  };

  const natJson = JSON.stringify(nationalPayload);
  fs.writeFileSync(OUT_NATIONAL, natJson, 'utf8');

  const natDistPayload = {
    viewBox: { width: VIEW_W, height: VIEW_H },
    count: nationalDistrictPaths.length,
    d: nationalDistrictPaths.join(''),
  };
  const natDistJson = JSON.stringify(natDistPayload);
  fs.writeFileSync(OUT_DISTRICTS_NATIONAL, natDistJson, 'utf8');

  console.log(
    `[map] Wrote national map: ${(natJson.length / 1024).toFixed(1)} KB (${nationalProvinces.length} provinces)`
  );
  console.log(
    `[map] Wrote national district overlay: ${(natDistJson.length / 1024).toFixed(1)} KB (${nationalDistrictPaths.length} districts)`
  );
  console.log(
    `[map] Wrote district maps: ${totalDistrictCount} districts across 77 files, ${(totalDistrictBytes / 1024).toFixed(1)} KB total (avg ${(totalDistrictBytes / 77 / 1024).toFixed(1)} KB/province)`
  );
  console.log(
    `[map] Wrote subdistrict overlays: ${totalSubdistrictFeatCount} subdistricts across 77 files, ${(totalSubdistrictBytes / 1024).toFixed(1)} KB total (avg ${(totalSubdistrictBytes / 77 / 1024).toFixed(1)} KB/province)`
  );
}

main().catch((err) => {
  console.error('[map] Failed:', err);
  process.exit(1);
});
