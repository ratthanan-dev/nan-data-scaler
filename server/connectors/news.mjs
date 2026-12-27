import crypto from 'node:crypto';
import { getProvince } from './provinces.mjs';
import { httpGetText, stripHtml, decodeHtmlEntities } from '../lib/http.mjs';
import { generateEmbedding, formatEmbeddingForDb } from '../lib/embeddings.mjs';

function parseRssItems(xmlText) {
  const items = [];
  const itemMatches = xmlText.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi);
  for (const m of itemMatches) {
    const block = m[1];
    const getTag = (tag) => {
      const r = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      return r ? r[1] : '';
    };
    const title = stripHtml(getTag('title'));
    const link = decodeHtmlEntities(getTag('link')).trim();
    const pubDateRaw = stripHtml(getTag('pubDate'));
    const description = stripHtml(getTag('description'));
    const source = stripHtml(getTag('source'));

    if (!title || !link) continue;
    let publishedAt = null;
    if (pubDateRaw) {
      const d = new Date(pubDateRaw);
      if (!Number.isNaN(d.getTime())) publishedAt = d.toISOString();
    }

    items.push({
      title,
      url: link,
      summary: description.slice(0, 600),
      agency: source || 'ข่าวราชการท้องถิ่น',
      published_at: publishedAt,
    });
  }
  return items;
}

/**
 * Fetches provincial official announcements and news via Google News Thai RSS
 * (reliable public feed covering PR news, provincial hall, DDPM, local municipalities).
 */
export async function fetchProvincialNews(provinceSlug = 'nan', { limit = 30 } = {}) {
  const province = getProvince(provinceSlug);
  const nowIso = new Date().toISOString();
  const query = encodeURIComponent(`จังหวัด${province.name_th} ราชการ OR ประชาสัมพันธ์ OR ผู้ว่าราชการ`);
  const rssUrl = `https://news.google.com/rss/search?q=${query}&hl=th&gl=TH&ceid=TH:th`;

  const newsItems = [];
  const seen = new Set();

  try {
    const res = await httpGetText(rssUrl, { timeoutMs: 12000 });
    if (res.status >= 200 && res.status < 300) {
      const parsed = parseRssItems(res.text);
      for (const item of parsed) {
        if (newsItems.length >= limit) break;
        const hashId = crypto.createHash('sha256').update(`${province.slug}:${item.url}`).digest('hex').slice(0, 24);
        if (seen.has(hashId)) continue;
        seen.add(hashId);

        const embed = await generateEmbedding(`${item.title} ${item.summary} ${item.agency}`);
        newsItems.push({
          id: `${province.slug}_news_${hashId}`,
          province_slug: province.slug,
          source_id: `${province.slug}_news_rss`,
          title: item.title,
          summary: item.summary || item.title,
          url: item.url,
          agency: item.agency,
          published_at: item.published_at || nowIso,
          tags: [province.name_th, 'ข่าวราชการ', 'ประกาศ'],
          embedding: formatEmbeddingForDb(embed),
          fetched_at: nowIso,
        });
      }
      return {
        items: newsItems,
        sourceResult: { ok: true, count: newsItems.length },
      };
    }
    return { items: [], sourceResult: { ok: false, count: 0, error: `HTTP ${res.status}` } };
  } catch (err) {
    return { items: [], sourceResult: { ok: false, count: 0, error: err.message } };
  }
}
