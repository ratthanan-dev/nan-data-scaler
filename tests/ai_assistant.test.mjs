import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveProvinceScope,
  detectIntents,
  parseApiKeys,
  createKeyPool,
  pickPoolKeys,
  markKeyCooldown,
  checkAskRateLimit,
} from '../server/lib/ai_assistant.mjs';

describe('resolveProvinceScope', () => {
  it('detects direct Thai and English province names', () => {
    assert.equal(resolveProvinceScope('ฝุ่น PM2.5 เชียงใหม่ วันนี้').effectiveProvince, 'chiangmai');
    assert.equal(resolveProvinceScope('จัดซื้อจัดจ้าง กทม. ล่าสุด').effectiveProvince, 'bangkok');
    assert.equal(resolveProvinceScope('นักท่องเที่ยวภูเก็ต 2569').effectiveProvince, 'phuket');
    assert.equal(resolveProvinceScope('weather in chiang mai').effectiveProvince, 'chiangmai');
  });

  it('does not misclassify ambiguous Thai words as provinces', () => {
    assert.equal(resolveProvinceScope('การเผยแพร่ข้อมูลเปิดภาครัฐ', 'all').effectiveProvince, 'all');
    assert.equal(resolveProvinceScope('สถานการณ์โรคแพร่ระบาดวันนี้', 'all').effectiveProvince, 'all');
    assert.equal(resolveProvinceScope('วิธีตากแดดเมล็ดกาแฟ', 'all').effectiveProvince, 'all');
    assert.equal(resolveProvinceScope('เขตน่านน้ำไทยมีกี่กิโลเมตร', 'all').effectiveProvince, 'all');
  });

  it('matches explicit disambiguated province forms', () => {
    assert.equal(resolveProvinceScope('งบประมาณจังหวัดแพร่ ปี 2570').effectiveProvince, 'phrae');
    assert.equal(resolveProvinceScope('น้ำท่วม จ.ตาก').effectiveProvince, 'tak');
    assert.equal(resolveProvinceScope('ฝุ่นแม่สอดวันนี้').effectiveProvince, 'tak');
    assert.equal(resolveProvinceScope('อากาศเมืองน่าน').effectiveProvince, 'nan');
  });

  it('falls back to requestedProvince when message has no province mention', () => {
    assert.equal(resolveProvinceScope('ค่าฝุ่นวันนี้เท่าไร', 'lampang').effectiveProvince, 'lampang');
  });
});

describe('detectIntents', () => {
  it('detects core domain intents accurately', () => {
    assert.ok(detectIntents('สรุปจัดซื้อจัดจ้าง e-GP 77 จังหวัด').includes('egp_procurement'));
    assert.ok(detectIntents('งบประมาณแผ่นดินปี 2570 กระทรวงไหนสูงสุด').includes('national_budget'));
    assert.ok(detectIntents('จัดซื้อจัดจ้าง กทม. ผู้รับจ้างรายไหนสูงสุด').includes('bma_procurement'));
    assert.ok(detectIntents('คำพิพากษาศาลฎีกาคดีทุจริต').includes('court'));
    assert.ok(detectIntents('ราชกิจจานุเบกษา ประเภท ก ปี 2569').includes('law'));
    assert.ok(detectIntents('ผลลงมติร่างกฎหมายในรัฐสภา').includes('parliament'));
    assert.ok(detectIntents('ฝุ่น PM2.5 เชียงใหม่').includes('air_quality'));
    assert.ok(detectIntents('ปริมาณน้ำเขื่อนภูมิพลวันนี้').includes('dam_storage'));
    assert.ok(detectIntents('แผ่นดินไหวล่าสุดที่เชียงราย').includes('earthquake'));
    assert.ok(detectIntents('สถิตินักท่องเที่ยวและรายได้ท่องเที่ยวภูเก็ต').includes('tourism'));
    assert.ok(detectIntents('แจ้งปัญหา Traffy Fondue กทม.').includes('traffy'));
    assert.ok(detectIntents('รายงานตรวจสอบ สตง. และคดี ป.ป.ช.').includes('oversight'));
  });
});

describe('LLM key pool utilities', () => {
  it('parses and deduplicates comma-separated keys', () => {
    assert.deepEqual(parseApiKeys('k1, k2, k1', 'k3\nk2,  '), ['k1', 'k2', 'k3']);
  });

  it('rotates keys and skips keys in cooldown', () => {
    const pool = createKeyPool('test');
    const keys = ['k1', 'k2', 'k3'];
    const now = 1_000_000;

    const first = pickPoolKeys(pool, keys, now);
    assert.deepEqual(first.map((x) => x.key), ['k1', 'k2', 'k3']);

    markKeyCooldown(pool, 'k2', 429, now);
    const second = pickPoolKeys(pool, keys, now + 100);
    assert.equal(second.length, 2);
    assert.equal(second.some((x) => x.key === 'k2'), false);

    // After cooldown expires (60s), all keys are eligible again
    const third = pickPoolKeys(pool, keys, now + 65_000);
    assert.equal(third.length, 3);
  });
});

describe('checkAskRateLimit', () => {
  it('allows up to max requests and rate limits the next one', () => {
    const client = `test-client-${Date.now()}-${Math.random()}`;
    assert.equal(checkAskRateLimit(client, { max: 3, windowMs: 60_000 }).allowed, true);
    assert.equal(checkAskRateLimit(client, { max: 3, windowMs: 60_000 }).allowed, true);
    assert.equal(checkAskRateLimit(client, { max: 3, windowMs: 60_000 }).allowed, true);
    const blocked = checkAskRateLimit(client, { max: 3, windowMs: 60_000 });
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSec >= 1);
  });
});
