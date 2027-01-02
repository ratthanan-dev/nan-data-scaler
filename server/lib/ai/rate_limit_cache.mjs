import { getHubStats, listProvinces, listEnvironmentReadings } from '../db.mjs';

// ============================================================
// Rate Limiting & Short-TTL In-Memory Read Cache
// ============================================================

const rateBuckets = new Map();

/**
 * Simple sliding-window per-client rate limiter to protect the single Cloud Run instance.
 */
export function checkAskRateLimit(clientKey, { max = 20, windowMs = 60_000 } = {}) {
  const key = String(clientKey || 'unknown').slice(0, 128);
  const now = Date.now();
  const cutoff = now - windowMs;

  if (rateBuckets.size > 500) {
    for (const [k, arr] of rateBuckets.entries()) {
      const fresh = arr.filter((t) => t > cutoff);
      if (fresh.length === 0) rateBuckets.delete(k);
      else rateBuckets.set(k, fresh);
    }
  }

  const prev = (rateBuckets.get(key) || []).filter((t) => t > cutoff);
  if (prev.length >= max) {
    const oldest = prev[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBuckets.set(key, prev);
    return { allowed: false, retryAfterSec };
  }

  prev.push(now);
  rateBuckets.set(key, prev);
  return { allowed: true, retryAfterSec: 0 };
}

const CACHE_TTL_MS = 60_000;
const statsCache = new Map();
const envCache = new Map();
let provincesCache = { expiresAt: 0, value: null };

export async function getCachedStats(province) {
  const now = Date.now();
  const hit = statsCache.get(province);
  if (hit && hit.expiresAt > now) return hit.value;
  const value = await getHubStats(province);
  statsCache.set(province, { expiresAt: now + CACHE_TTL_MS, value });
  return value;
}

export async function getCachedEnv(province) {
  const now = Date.now();
  const hit = envCache.get(province);
  if (hit && hit.expiresAt > now) return hit.value;
  const value = await listEnvironmentReadings({ province, metricType: 'all' });
  envCache.set(province, { expiresAt: now + CACHE_TTL_MS, value });
  return value;
}

export async function getCachedProvinces() {
  const now = Date.now();
  if (provincesCache.value && provincesCache.expiresAt > now) return provincesCache.value;
  const value = await listProvinces();
  provincesCache = { expiresAt: now + CACHE_TTL_MS, value };
  return value;
}

