#!/usr/bin/env node
/**
 * Generates compact, authentic 77-province Thailand SVG paths from
 * OpenGISData-Thailand/provinces.geojson matched against DOPA codes in PROVINCES.
 *
 * Usage: node scripts/build-thailand-map.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { PROVINCES } from '../server/connectors/provinces.mjs';

const GEOJSON_URL =
  'https://raw.githubusercontent.com/chingchai/OpenGISData-Thailand/master/provinces.geojson';
const OUT_PATH = path.resolve(process.cwd(), 'web/src/data/thailandMapPaths.json');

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

const DP_TOLERANCE = 1.1; // SVG pixels
const MIN_ISLAND_DIAG = 4.0; // Keep significant islands (Phuket, Samui, Chang, etc.)

function project(lat, lon) {
  return [
    OFFSET_X + (lon - MIN_LON) * COS_LAT * SCALE,
    OFFSET_Y + (MAX_LAT - lat) * SCALE,
  ];
}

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

function ringBboxDiag(pts) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const dx = maxX - minX;
  const dy = maxY - minY;
  return { diag: Math.hypot(dx, dy), area: dx * dy };
}

function signedRingArea(pts) {
  let area = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    area += pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1];
  }
  return Math.abs(area) / 2;
}

function ringToPath(pts) {
  if (pts.length < 3) return '';
  const r = (n) => Math.round(n * 10) / 10;
  let d = `M${r(pts[0][0])},${r(pts[0][1])}`;
  for (let i = 1; i < pts.length; i++) {
    // Skip duplicate consecutive rounded points
    if (r(pts[i][0]) === r(pts[i - 1][0]) && r(pts[i][1]) === r(pts[i - 1][1])) continue;
    d += `L${r(pts[i][0])},${r(pts[i][1])}`;
  }
  return `${d}Z`;
}

function extractPolygons(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

async function main() {
  console.log('[map] Fetching', GEOJSON_URL);
  const res = await fetch(GEOJSON_URL, { signal: AbortSignal.timeout(25000) });
  if (!res.ok) throw new Error(`GeoJSON download failed: HTTP ${res.status}`);
  const geojson = await res.json();

  const byCode = new Map(PROVINCES.map((p) => [p.code, p]));
  const resultMap = new Map();

  for (const feat of geojson.features || []) {
    const rawCode = String(feat?.properties?.pro_code ?? '').padStart(2, '0');
    const prov = byCode.get(rawCode);
    if (!prov) {
      throw new Error(`Unmatched province code in GeoJSON: ${rawCode} (${feat?.properties?.pro_th})`);
    }

    const polys = extractPolygons(feat.geometry);
    const projectedPolys = polys
      .map((rings) => {
        const outer = (rings[0] || []).map(([lon, lat]) => project(lat, lon));
        if (outer.length < 4) return null;
        const info = ringBboxDiag(outer);
        const area = signedRingArea(outer);
        return { outer, rings: rings.slice(1), diag: info.diag, area };
      })
      .filter(Boolean)
      .sort((a, b) => b.area - a.area);

    if (projectedPolys.length === 0) {
      throw new Error(`No valid polygon for ${prov.slug}`);
    }

    const pathParts = [];
    for (let i = 0; i < projectedPolys.length; i++) {
      const poly = projectedPolys[i];
      if (i > 0 && poly.diag < MIN_ISLAND_DIAG) continue;
      const simplifiedOuter = simplifyDp(poly.outer, DP_TOLERANCE);
      const outerPath = ringToPath(simplifiedOuter);
      if (outerPath) pathParts.push(outerPath);
    }

    const d = pathParts.join('');
    if (!d) throw new Error(`Empty SVG path generated for ${prov.slug}`);

    const [cx, cy] = project(prov.latitude, prov.longitude);
    resultMap.set(prov.slug, {
      slug: prov.slug,
      code: prov.code,
      name_th: prov.name_th,
      name_en: prov.name_en,
      region: prov.region,
      cx: Math.round(cx * 10) / 10,
      cy: Math.round(cy * 10) / 10,
      d,
    });
  }

  if (resultMap.size !== 77) {
    throw new Error(`Expected 77 provinces, matched ${resultMap.size}`);
  }

  const provinces = PROVINCES.map((p) => resultMap.get(p.slug));
  const payload = {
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
    provinces,
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  const json = JSON.stringify(payload);
  fs.writeFileSync(OUT_PATH, json, 'utf8');
  console.log(
    `[map] Wrote ${OUT_PATH} — ${provinces.length} provinces, ${(json.length / 1024).toFixed(1)} KB`
  );
}

main().catch((err) => {
  console.error('[map] Failed:', err);
  process.exit(1);
});
