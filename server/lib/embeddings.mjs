import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { extractConceptFeatures, expandThaiQueryTerms } from './hybrid_rrf.mjs';

export const EMBEDDING_DIM = 256;
export { expandThaiQueryTerms };

const QUERY_EMBED_TTL_MS = 10 * 60 * 1000;
const QUERY_EMBED_MAX = 200;
const queryEmbedCache = new Map();

let cachedVectorMode = null;
export function getVectorMode() {
  if (cachedVectorMode) return cachedVectorMode;
  try {
    const cfgPath = path.resolve(process.cwd(), 'config/runtime.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
    cachedVectorMode = cfg.vectorMode || 'pgvector';
  } catch {
    cachedVectorMode = 'pgvector';
  }
  return cachedVectorMode;
}

/**
 * Deterministic multilingual Thai + English feature-hashed vector (256-dim, L2-normalized).
 * Uses character trigrams (great for Thai without spaces!) and word tokens/bigrams.
 */
export function localHashEmbed(text, dim = EMBEDDING_DIM) {
  const vec = new Float64Array(dim);
  const clean = String(text || '')
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) return Array.from(vec);

  const addFeature = (token, weight) => {
    const h = crypto.createHash('sha256').update(token).digest();
    const idx = h.readUInt16BE(0) % dim;
    const sign = (h[2] & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  };

  // Word/segment tokens
  const tokens = clean.split(/[\s,.;:/\\()\[\]{}"'?!|<>=-]+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.length >= 2) addFeature(`w:${t}`, 2.0);
    if (i + 1 < tokens.length) addFeature(`b:${t}_${tokens[i + 1]}`, 1.4);
  }

  // Character trigrams (captures Thai morphology & partial keywords without segmentation)
  const compact = clean.replace(/\s+/g, '_');
  const limit = Math.min(compact.length, 1500);
  for (let i = 0; i <= limit - 3; i++) {
    const tri = compact.slice(i, i + 3);
    addFeature(`c3:${tri}`, 1.0);
  }

  // Canonical Thai semantic concept features (links น้ำท่วม ↔ อุทกภัย, โรงพยาบาล ↔ สาธารณสุข, etc.)
  const concepts = extractConceptFeatures(clean);
  for (const concept of concepts) {
    addFeature(`concept:${concept}`, 3.5);
  }

  // L2 normalize
  let normSq = 0;
  for (let i = 0; i < dim; i++) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq);
  if (norm > 0) {
    for (let i = 0; i < dim; i++) vec[i] = Number((vec[i] / norm).toFixed(6));
  }
  return Array.from(vec);
}

/**
 * Generates a 256-dim embedding. Uses Gemini Embedding API if GEMINI_API_KEY
 * is set; otherwise falls back cleanly to localHashEmbed.
 */
export async function generateEmbedding(text) {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEYS?.split(',')[0]?.trim();
  const sample = String(text || '').trim().slice(0, 6000);
  if (!sample) return localHashEmbed('');

  if (apiKey && !apiKey.startsWith('$') && process.env.DISABLE_REMOTE_EMBEDDINGS !== '1') {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'models/gemini-embedding-001',
            content: { parts: [{ text: sample }] },
            outputDimensionality: EMBEDDING_DIM,
          }),
          signal: AbortSignal.timeout(8000),
        }
      );
      if (res.ok) {
        const data = await res.json();
        const vals = data?.embedding?.values;
        if (Array.isArray(vals) && vals.length === EMBEDDING_DIM) {
          return vals.map((v) => Number(v.toFixed(6)));
        }
      }
    } catch {
      // Fall back gracefully to deterministic local hash embedding
    }
  }

  return localHashEmbed(sample, EMBEDDING_DIM);
}

/**
 * Cached wrapper around generateEmbedding for search queries.
 */
export async function generateQueryEmbedding(text) {
  const key = String(text || '').trim().toLowerCase().slice(0, 500);
  if (!key) return localHashEmbed('');
  const now = Date.now();
  const hit = queryEmbedCache.get(key);
  if (hit && hit.expiresAt > now) return hit.value;
  const vec = await generateEmbedding(key);
  if (queryEmbedCache.size >= QUERY_EMBED_MAX) {
    const oldest = queryEmbedCache.keys().next().value;
    if (oldest !== undefined) queryEmbedCache.delete(oldest);
  }
  queryEmbedCache.set(key, { expiresAt: now + QUERY_EMBED_TTL_MS, value: vec });
  return vec;
}

/**
 * Formats an embedding array for PostgreSQL PostgREST ingestion
 * matching either pgvector ("[0.1,0.2,...]") or DOUBLE PRECISION[] ([0.1,0.2,...]).
 */
export function formatEmbeddingForDb(vec) {
  if (!Array.isArray(vec) || vec.length !== EMBEDDING_DIM) return null;
  if (getVectorMode() === 'pgvector') {
    return `[${vec.join(',')}]`;
  }
  return vec;
}

export function formatEmbeddingParam(vec) {
  if (!Array.isArray(vec) || vec.length !== EMBEDDING_DIM) return null;
  return `[${vec.join(',')}]`;
}
