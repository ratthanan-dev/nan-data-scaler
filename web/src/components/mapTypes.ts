import React from 'react';
import {
  Activity,
  Building2,
  Droplets,
  Flame,
  Landmark,
  Wind,
} from 'lucide-react';
import mapDataRaw from '../data/thailandMapPaths.json';
import type { ConstructionPin, EarthquakePin, EnvReading } from '../api';

export type MapLayerKey =
  | 'pm25'
  | 'egp_value'
  | 'egp_construction'
  | 'hotspot'
  | 'earthquake'
  | 'dam';

export type ModalLayerKey = MapLayerKey | 'area';

export interface MapProjection {
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
  cosLat: number;
  scale: number;
  offsetX: number;
  offsetY: number;
}

export interface MapProvincePath {
  slug: string;
  code: string;
  name_th: string;
  name_en: string;
  region: string;
  cx: number;
  cy: number;
  area_sqkm?: number | null;
  district_count?: number;
  d: string;
}

export interface MapDataset {
  viewBox: { width: number; height: number };
  projection: MapProjection;
  provinces: MapProvincePath[];
}

export interface NationalDistrictOverlay {
  viewBox: { width: number; height: number };
  count: number;
  d: string;
}

export interface SubdistrictMeta {
  code: string;
  name_th: string;
  postcode: string;
}

export interface DistrictFeature {
  code: string;
  name_th: string;
  name_en: string;
  area_sqkm: number | null;
  perimeter_km: number | null;
  postcodes: string[];
  subdistrict_count: number;
  subdistricts: SubdistrictMeta[];
  cx: number;
  cy: number;
  bbox: [number, number, number, number] | null;
  d: string;
}

export interface ProvinceDistrictMapData {
  slug: string;
  code: string;
  name_th: string;
  name_en: string;
  region: string;
  area_sqkm: number | null;
  district_count: number;
  subdistrict_count: number;
  postcodes: string[];
  viewBox: { width: number; height: number };
  projection: MapProjection;
  provincePath: string;
  districts: DistrictFeature[];
}

export interface SubdistrictFeature {
  code: string;
  amp_code: string;
  name_th: string;
  name_en: string;
  area_sqkm: number | null;
  postcodes: string[];
  cx: number;
  cy: number;
  d: string;
}

export interface ProvinceSubdistrictMapData {
  slug: string;
  code: string;
  viewBox: { width: number; height: number };
  subdistricts: SubdistrictFeature[];
}

export interface ProvinceEnvAgg {
  pm25: number | null;
  pm25Status: string;
  pm25IsModel: boolean;
  pm25RealCount: number;
  pm25ModelCount: number;
  hotspots: number;
  damPct: number | null;
  damCount: number;
  tempC: number | null;
}

export interface PinItem {
  id: string;
  x: number;
  y: number;
  r: number;
  color: string;
  pulse?: boolean;
  isModel?: boolean;
  label: string;
  sub: string;
  provinceSlug?: string;
  districtHint?: string;
  rawType: 'pm25' | 'egp' | 'hotspot' | 'earthquake' | 'dam' | 'water' | 'rain';
  construction?: ConstructionPin;
  earthquake?: EarthquakePin;
  env?: EnvReading;
}

export const MAP_DATA = mapDataRaw as MapDataset;

export function projectWith(proj: MapProjection, lat: number, lon: number): [number, number] {
  return [
    proj.offsetX + (lon - proj.minLon) * proj.cosLat * proj.scale,
    proj.offsetY + (proj.maxLat - lat) * proj.scale,
  ];
}

export function projectLatLon(lat: number, lon: number): [number, number] {
  return projectWith(MAP_DATA.projection, lat, lon);
}

export const REGION_PRESETS: Array<{ id: string; label: string; vb: [number, number, number, number] }> = [
  { id: 'all', label: 'ทั่วไทย', vb: [0, 0, 580, 1000] },
  { id: 'north', label: 'เหนือ', vb: [10, 0, 310, 360] },
  { id: 'central', label: 'กลาง', vb: [85, 290, 270, 320] },
  { id: 'isan', label: 'อีสาน', vb: [220, 130, 355, 340] },
  { id: 'east', label: 'ตะวันออก', vb: [220, 420, 250, 210] },
  { id: 'south', label: 'ใต้', vb: [30, 540, 310, 460] },
];

export const LAYER_META: Record<
  MapLayerKey,
  {
    label: string;
    short: string;
    unit: string;
    icon: React.ComponentType<{ size?: number }>;
    legend: Array<{ color: string; label: string }>;
  }
> = {
  pm25: {
    label: 'ฝุ่น PM2.5',
    short: 'PM2.5',
    unit: 'µg/m³',
    icon: Wind,
    legend: [
      { color: '#1b9e77', label: '≤15 ดีมาก' },
      { color: '#66c2a5', label: '15–25 ดี' },
      { color: '#f5b041', label: '25–37.5 ปานกลาง' },
      { color: '#e67e22', label: '37.5–75 เริ่มกระทบ' },
      { color: '#c0392b', label: '>75 มีผลกระทบ' },
    ],
  },
  egp_value: {
    label: 'มูลค่า e-GP',
    short: 'e-GP',
    unit: 'ล้านบาท',
    icon: Landmark,
    legend: [
      { color: '#d4ece2', label: '<200' },
      { color: '#8ccbb4', label: '200–500' },
      { color: '#45a385', label: '500–1,000' },
      { color: '#1d755a', label: '1,000–3,000' },
      { color: '#0d4735', label: '>3,000 ลบ.' },
    ],
  },
  egp_construction: {
    label: 'โครงการก่อสร้าง GPS',
    short: 'ก่อสร้าง',
    unit: 'โครงการ',
    icon: Building2,
    legend: [
      { color: '#e8edf5', label: '<20' },
      { color: '#b4cbe5', label: '20–50' },
      { color: '#6d98c9', label: '50–100' },
      { color: '#33669f', label: '100–200' },
      { color: '#183d6b', label: '>200 จุด' },
    ],
  },
  hotspot: {
    label: 'จุดความร้อนไฟป่า',
    short: 'ไฟป่า',
    unit: 'จุด/24ชม.',
    icon: Flame,
    legend: [
      { color: '#e6ede9', label: '0 ปกติ' },
      { color: '#fde3a7', label: '1–10' },
      { color: '#f59f45', label: '11–30' },
      { color: '#d9532f', label: '31–60' },
      { color: '#8c1d18', label: '>60 จุด' },
    ],
  },
  earthquake: {
    label: 'แผ่นดินไหว TMD',
    short: 'แผ่นดินไหว',
    unit: 'M',
    icon: Activity,
    legend: [
      { color: '#f5b041', label: 'M < 2.5 เบา' },
      { color: '#e67e22', label: 'M 2.5–3.4 เล็กน้อย' },
      { color: '#c0392b', label: 'M 3.5–4.9 ปานกลาง' },
      { color: '#7b1113', label: 'M ≥ 5.0 รุนแรง' },
    ],
  },
  dam: {
    label: 'เขื่อนหลัก สสน.',
    short: 'เขื่อน',
    unit: '% ความจุ',
    icon: Droplets,
    legend: [
      { color: '#d97706', label: '<30% น้ำน้อย' },
      { color: '#eab308', label: '30–50% ปานกลาง' },
      { color: '#0d9488', label: '50–80% ปกติ' },
      { color: '#1d4ed8', label: '≥80% น้ำมาก' },
    ],
  },
};

export function colorForValue(layer: MapLayerKey, val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) {
    return 'var(--map-empty)';
  }
  switch (layer) {
    case 'pm25':
      if (val > 75) return '#c0392b';
      if (val > 37.5) return '#e67e22';
      if (val > 25) return '#f5b041';
      if (val > 15) return '#66c2a5';
      return '#1b9e77';
    case 'egp_value':
      if (val >= 3000) return '#0d4735';
      if (val >= 1000) return '#1d755a';
      if (val >= 500) return '#45a385';
      if (val >= 200) return '#8ccbb4';
      return '#d4ece2';
    case 'egp_construction':
      if (val >= 200) return '#183d6b';
      if (val >= 100) return '#33669f';
      if (val >= 50) return '#6d98c9';
      if (val >= 20) return '#b4cbe5';
      return '#e8edf5';
    case 'hotspot':
      if (val > 60) return '#8c1d18';
      if (val > 30) return '#d9532f';
      if (val > 10) return '#f59f45';
      if (val > 0) return '#fde3a7';
      return '#e6ede9';
    case 'dam':
      if (val >= 80) return '#1d4ed8';
      if (val >= 50) return '#0d9488';
      if (val >= 30) return '#eab308';
      return '#d97706';
    default:
      return 'var(--map-base)';
  }
}

export function colorForDistrictCount(layer: 'hotspot' | 'egp_construction', count: number): string {
  if (count <= 0) return 'var(--map-base)';
  if (layer === 'hotspot') {
    if (count >= 10) return '#8c1d18';
    if (count >= 5) return '#d9532f';
    if (count >= 2) return '#f59f45';
    return '#fde3a7';
  }
  if (count >= 10) return '#183d6b';
  if (count >= 5) return '#33669f';
  if (count >= 2) return '#6d98c9';
  return '#b4cbe5';
}

export function colorForArea(area: number | null, maxArea: number): string {
  if (area === null || area <= 0 || maxArea <= 0) return 'var(--map-empty)';
  const ratio = Math.min(1, Math.max(0, area / maxArea));
  if (ratio >= 0.78) return '#14533c';
  if (ratio >= 0.52) return '#1d755a';
  if (ratio >= 0.32) return '#3d997b';
  if (ratio >= 0.16) return '#78bfa6';
  return '#b9dfd1';
}

export function colorForQuake(mag: number | null): string {
  const m = mag ?? 0;
  if (m >= 5.0) return '#7b1113';
  if (m >= 3.5) return '#c0392b';
  if (m >= 2.5) return '#e67e22';
  return '#f5b041';
}

export function normalizeDistrictLabel(raw: string | null | undefined): string {
  return String(raw || '')
    .trim()
    .replace(/^(?:อำเภอ|อ\.|เขต|District|Amphoe|Khet)\s*/i, '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

export type Point2D = [number, number];
export type Ring2D = Point2D[];

/**
 * Parses compact SVG path strings produced by build-thailand-map.mjs (M...L...Z)
 * into polygon rings for fast client-side point-in-polygon district assignment.
 */
export function parseSvgPathRings(d: string): Ring2D[] {
  const rings: Ring2D[] = [];
  if (!d) return rings;
  const segments = d.split('Z');
  for (const seg of segments) {
    const trimmed = seg.trim();
    if (!trimmed) continue;
    const nums = trimmed.match(/-?\d+(?:\.\d+)?/g);
    if (!nums || nums.length < 6) continue;
    const ring: Ring2D = [];
    for (let i = 0; i + 1 < nums.length; i += 2) {
      ring.push([Number(nums[i]), Number(nums[i + 1])]);
    }
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}

function pointInRing(x: number, y: number, ring: Ring2D): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Even-odd point-in-multipolygon-with-holes test.
 */
export function pointInRings(x: number, y: number, rings: Ring2D[]): boolean {
  let inside = false;
  for (const ring of rings) {
    if (pointInRing(x, y, ring)) inside = !inside;
  }
  return inside;
}

export function findDistrictCodeForPoint(
  x: number,
  y: number,
  districts: DistrictFeature[],
  ringsCache: Map<string, Ring2D[]>,
  districtHint?: string
): string | null {
  if (districtHint) {
    const normHint = normalizeDistrictLabel(districtHint);
    if (normHint) {
      const exact = districts.find(
        (d) =>
          normalizeDistrictLabel(d.name_th) === normHint ||
          normalizeDistrictLabel(d.name_en) === normHint
      );
      if (exact) return exact.code;
      const partial = districts.find(
        (d) =>
          normHint.includes(normalizeDistrictLabel(d.name_th)) ||
          normalizeDistrictLabel(d.name_th).includes(normHint)
      );
      if (partial) return partial.code;
    }
  }

  for (const d of districts) {
    if (d.bbox && (x < d.bbox[0] || x > d.bbox[2] || y < d.bbox[1] || y > d.bbox[3])) continue;
    let rings = ringsCache.get(d.code);
    if (!rings) {
      rings = parseSvgPathRings(d.d);
      ringsCache.set(d.code, rings);
    }
    if (pointInRings(x, y, rings)) return d.code;
  }
  return null;
}

// Module-level caches so re-opening provinces or toggling district lines is instant
let cachedNationalDistricts: NationalDistrictOverlay | null = null;
let nationalDistrictsPromise: Promise<NationalDistrictOverlay> | null = null;
const districtMapCache = new Map<string, ProvinceDistrictMapData>();
const subdistrictMapCache = new Map<string, ProvinceSubdistrictMapData>();

export async function loadNationalDistrictOverlay(): Promise<NationalDistrictOverlay> {
  if (cachedNationalDistricts) return cachedNationalDistricts;
  if (!nationalDistrictsPromise) {
    nationalDistrictsPromise = fetch('/maps/districts-national.json')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<NationalDistrictOverlay>;
      })
      .then((data) => {
        cachedNationalDistricts = data;
        return data;
      })
      .catch((err) => {
        nationalDistrictsPromise = null;
        throw err;
      });
  }
  return nationalDistrictsPromise;
}

export async function loadProvinceDistrictMap(slug: string): Promise<ProvinceDistrictMapData> {
  const cached = districtMapCache.get(slug);
  if (cached) return cached;
  const res = await fetch(`/maps/districts/${encodeURIComponent(slug)}.json`);
  if (!res.ok) throw new Error(`โหลดแผนที่อำเภอไม่สำเร็จ (HTTP ${res.status})`);
  const data = (await res.json()) as ProvinceDistrictMapData;
  districtMapCache.set(slug, data);
  return data;
}

export async function loadProvinceSubdistrictMap(slug: string): Promise<ProvinceSubdistrictMapData> {
  const cached = subdistrictMapCache.get(slug);
  if (cached) return cached;
  const res = await fetch(`/maps/subdistricts/${encodeURIComponent(slug)}.json`);
  if (!res.ok) throw new Error(`โหลดแผนที่ตำบลไม่สำเร็จ (HTTP ${res.status})`);
  const data = (await res.json()) as ProvinceSubdistrictMapData;
  subdistrictMapCache.set(slug, data);
  return data;
}
