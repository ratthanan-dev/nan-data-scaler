import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createApp } from '../server/index.mjs';
import { askGovDataAssistantStream } from '../server/lib/ai_assistant.mjs';
import { PROVINCES } from '../server/connectors/provinces.mjs';
import { parseLatLon } from '../server/lib/db.mjs';

function parseSseText(raw) {
  const events = [];
  const blocks = raw.split(/\r?\n\r?\n/);
  for (const block of blocks) {
    if (!block.trim()) continue;
    let event = 'message';
    let data = '';
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    if (data) {
      events.push({ event, data: JSON.parse(data) });
    }
  }
  return events;
}

let server;
let baseUrl;

before(async () => {
  const app = createApp({
    distDir: null,
    runtimeConfig: { serviceId: 'test-phase2', defaultProvince: 'nan' },
    firebaseConfig: { apiKey: 'test-key' },
    checkAskRateLimit: (ip) =>
      ip === 'rate-limited' ? { allowed: false, retryAfterSec: 15 } : { allowed: true, retryAfterSec: 0 },
    askGovDataAssistantStream: async ({ message, province, onEvent }) => {
      onEvent('status', { stage: 'retrieving', province_used: province });
      onEvent('meta', {
        province_used: province,
        province_label: 'ไทย (77 จังหวัด)',
        intents: ['egp_procurement'],
        citations: [{ id: 'c1', title: 'e-GP Summary' }],
        follow_ups: ['ถามต่อ'],
      });
      onEvent('status', { stage: 'generating' });
      onEvent('delta', { text: 'คำตอบ ' });
      onEvent('delta', { text: message });
      const done = {
        answer: `คำตอบ ${message}`,
        province_used: province,
        province_label: 'ไทย (77 จังหวัด)',
        intents: ['egp_procurement'],
        mode: 'grounded_rag',
        citations: [{ id: 'c1', title: 'e-GP Summary' }],
        follow_ups: ['ถามต่อ'],
        generated_at: new Date().toISOString(),
      };
      onEvent('done', done);
      return done;
    },
    getAnalyticsMapData: async ({ province }) => ({
      province,
      provinces_summary: { bangkok: { egp: { contract_mthb: 1000, contracts: 10, gps_projects: 5 }, tourism: null, budget: null, traffy: null } },
      construction_pins: [],
      earthquake_pins: [],
      totals: { egp_contract_mthb: 1000, egp_contracts: 10, egp_gps_projects: 5, tourism_rev_2568_mthb: 0 },
    }),
    getAnalyticsChartsData: async ({ province }) => ({
      budget_ministries: [{ rank: 1, ministry: 'งบกลาง', budget_2570_mthb: 600000, budget_2569_mthb: 580000, budget_2568_mthb: 560000, change_pct: 3.45, share_pct: 16, items_2570: 10, agencies_count: 1 }],
      tourism_province: { slug: province, name_th: 'เชียงใหม่', annual: [], monthly: [] },
      tourism_top_provinces: [],
    }),
    getAnalyticsCompareData: async (slugs) => ({
      provinces: slugs.map((slug) => ({ slug, name_th: slug })),
    }),
  });

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server?.close(resolve));
});

describe('POST /api/v1/ask/stream SSE contract', () => {
  it('validates 400 and 429 JSON errors before opening SSE stream', async () => {
    const emptyRes = await fetch(`${baseUrl}/api/v1/ask/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '' }),
    });
    assert.equal(emptyRes.status, 400);
    assert.match(emptyRes.headers.get('content-type') || '', /application\/json/);

    const limitedRes = await fetch(`${baseUrl}/api/v1/ask/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': 'rate-limited' },
      body: JSON.stringify({ message: 'สวัสดี' }),
    });
    assert.equal(limitedRes.status, 429);
    assert.equal(limitedRes.headers.get('retry-after'), '15');
  });

  it('streams status, meta, delta, and done SSE events with proper headers', async () => {
    const res = await fetch(`${baseUrl}/api/v1/ask/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'สรุป e-GP', province: 'all' }),
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/event-stream/);
    assert.equal(res.headers.get('x-accel-buffering'), 'no');

    const raw = await res.text();
    const events = parseSseText(raw);
    const names = events.map((e) => e.event);
    assert.deepEqual(names, ['status', 'meta', 'status', 'delta', 'delta', 'done']);
    assert.equal(events[1].data.citations.length, 1);
    assert.equal(events[5].data.answer, 'คำตอบ สรุป e-GP');
  });
});

describe('askGovDataAssistantStream fallback', () => {
  it('emits streaming events cleanly for unlaunched or zero-key grounded mode', async () => {
    const prevG = process.env.GEMINI_API_KEY;
    const prevGs = process.env.GEMINI_API_KEYS;
    const prevGG = process.env.GOOGLE_GEMINI_API_KEY;
    const prevQ = process.env.GROQ_API_KEY;
    const prevQs = process.env.GROQ_API_KEYS;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEYS;
    delete process.env.GOOGLE_GEMINI_API_KEY;
    delete process.env.GROQ_API_KEY;
    delete process.env.GROQ_API_KEYS;

    try {
      const events = [];
      const res = await askGovDataAssistantStream({
        message: 'คำถามทดสอบ',
        province: 'mars',
        chunkDelayMs: 0,
        onEvent: (event, data) => events.push({ event, data }),
      });
      assert.ok(events.some((e) => e.event === 'status'));
      assert.ok(events.some((e) => e.event === 'meta'));
      assert.ok(events.some((e) => e.event === 'delta'));
      assert.ok(events.some((e) => e.event === 'done'));
      assert.equal(res.mode, 'grounded_rag');
    } finally {
      if (prevG !== undefined) process.env.GEMINI_API_KEY = prevG;
      if (prevGs !== undefined) process.env.GEMINI_API_KEYS = prevGs;
      if (prevGG !== undefined) process.env.GOOGLE_GEMINI_API_KEY = prevGG;
      if (prevQ !== undefined) process.env.GROQ_API_KEY = prevQ;
      if (prevQs !== undefined) process.env.GROQ_API_KEYS = prevQs;
    }
  });
});

describe('Analytics REST endpoints', () => {
  it('serves /api/v1/analytics/map and /api/v1/analytics/charts', async () => {
    const mapRes = await fetch(`${baseUrl}/api/v1/analytics/map?province=all`);
    assert.equal(mapRes.status, 200);
    const mapJson = await mapRes.json();
    assert.equal(mapJson.totals.egp_gps_projects, 5);

    const chartRes = await fetch(`${baseUrl}/api/v1/analytics/charts?province=chiangmai`);
    assert.equal(chartRes.status, 200);
    const chartJson = await chartRes.json();
    assert.equal(chartJson.tourism_province.slug, 'chiangmai');
    assert.equal(chartJson.budget_ministries.length, 1);
  });

  it('validates 2–5 provinces on /api/v1/analytics/compare', async () => {
    assert.equal((await fetch(`${baseUrl}/api/v1/analytics/compare?provinces=bangkok`)).status, 400);
    assert.equal(
      (await fetch(`${baseUrl}/api/v1/analytics/compare?provinces=a,b,c,d,e,f`)).status,
      400
    );
    const ok = await fetch(`${baseUrl}/api/v1/analytics/compare?provinces=bangkok,chiangmai,phuket`);
    assert.equal(ok.status, 200);
    const json = await ok.json();
    assert.equal(json.provinces.length, 3);
  });
});

describe('Thailand 77-province SVG map asset & parseLatLon', () => {
  it('contains all 77 active province slugs with non-empty SVG paths', () => {
    const mapAsset = JSON.parse(fs.readFileSync('web/src/data/thailandMapPaths.json', 'utf8'));
    assert.equal(mapAsset.viewBox.width, 580);
    assert.equal(mapAsset.viewBox.height, 1000);
    assert.equal(mapAsset.provinces.length, 77);

    const slugs = new Set(mapAsset.provinces.map((p) => p.slug));
    for (const p of PROVINCES) {
      assert.ok(slugs.has(p.slug), `Missing province in map asset: ${p.slug}`);
    }
    for (const p of mapAsset.provinces) {
      assert.ok(typeof p.d === 'string' && p.d.startsWith('M') && p.d.endsWith('Z'));
    }
  });

  it('parses valid and swapped lat/lon strings and rejects invalid placeholders', () => {
    assert.deepEqual(parseLatLon('18.847365, 99.01381'), { lat: 18.847365, lon: 99.01381 });
    assert.deepEqual(parseLatLon('99.01381, 18.847365'), { lat: 18.847365, lon: 99.01381 });
    assert.equal(parseLatLon('—'), null);
    assert.equal(parseLatLon(''), null);
  });
});
