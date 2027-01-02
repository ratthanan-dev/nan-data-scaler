import { PROVINCES, getActiveProvinces } from './connectors/provinces.mjs';
import { getHubStats, listDatasets, getDatasetDetail } from './lib/db.mjs';

const PROVINCE_BY_SLUG = new Map(PROVINCES.map((p) => [p.slug, p]));
function findProvinceBySlug(slug) {
  return PROVINCE_BY_SLUG.get(String(slug || '').trim().toLowerCase()) || null;
}

const SITE_NAME_TH = 'ศูนย์ข้อมูลเปิดภาครัฐไทย';
const SITE_NAME_EN = 'Thai Open Government Data Hub';
const GITHUB_URL = 'https://github.com/ratthanan-dev/thailand-gov-data-hub';

const SITEMAP_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const PAGE_DATA_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const SSR_DB_TIMEOUT_MS = 2500;

const sitemapCache = new Map();
const pageDataCache = new Map();

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function safeJsonLd(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

/**
 * Encodes dataset IDs safely for URL path segments while keeping RFC 3986 colons readable.
 */
export function encodeDatasetPathId(id) {
  return encodeURIComponent(String(id || '')).replace(/%3A/gi, ':');
}

function formatProvinceTitle(p) {
  if (!p) return 'ประเทศไทย (77 จังหวัด)';
  return p.slug === 'bangkok' ? p.name_th : `จังหวัด${p.name_th}`;
}

function withTimeout(promise, ms = SSR_DB_TIMEOUT_MS) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('SSR DB timeout')), ms)),
  ]);
}

async function cachedFetch(key, ttlMs, fn) {
  const now = Date.now();
  const hit = pageDataCache.get(key);
  if (hit && hit.expiresAt > now) return hit.value;
  if (pageDataCache.size > 400) {
    for (const [k, v] of pageDataCache.entries()) {
      if (v.expiresAt <= now) pageDataCache.delete(k);
    }
  }
  const value = await fn();
  pageDataCache.set(key, { expiresAt: now + ttlMs, value });
  return value;
}

function inferMimeFormat(fmt) {
  const f = String(fmt || '').toUpperCase();
  if (f === 'CSV') return 'text/csv';
  if (f === 'XLSX' || f === 'XLS') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (f === 'JSON' || f === 'JSONL' || f === 'TABLE') return 'application/json';
  if (f === 'PDF') return 'application/pdf';
  if (f === 'XML') return 'application/xml';
  if (f === 'HTML') return 'text/html';
  return 'application/octet-stream';
}

function mapLicenseUrl(rawLicense) {
  const s = String(rawLicense || '').toLowerCase();
  if (s.includes('cc by 4.0') || s.includes('cc-by-4.0') || s.includes('cc-by')) {
    return 'https://creativecommons.org/licenses/by/4.0/';
  }
  if (s.includes('cc0') || s.includes('public domain')) {
    return 'https://creativecommons.org/publicdomain/zero/1.0/';
  }
  return 'https://data.go.th/pages/open-government-license';
}

// ============================================================
// robots.txt & OpenSearch
// ============================================================

export function buildRobotsTxt(origin) {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  return [
    '# Thai Open Government Data Hub — Crawler Policy',
    'User-agent: Googlebot',
    'Allow: /',
    'Disallow: /api/v1/sync/',
    'Disallow: /mcp',
    '',
    'User-agent: Bingbot',
    'Allow: /',
    'Disallow: /api/v1/sync/',
    'Disallow: /mcp',
    '',
    'User-agent: DuckDuckBot',
    'Allow: /',
    'Disallow: /api/v1/sync/',
    'Disallow: /mcp',
    '',
    'User-agent: Applebot',
    'Allow: /',
    'Disallow: /api/v1/sync/',
    'Disallow: /mcp',
    '',
    'User-agent: OAI-SearchBot',
    'Allow: /',
    'Disallow: /api/v1/sync/',
    'Disallow: /mcp',
    '',
    'User-agent: PerplexityBot',
    'Allow: /',
    'Disallow: /api/v1/sync/',
    'Disallow: /mcp',
    '',
    'User-agent: ClaudeBot',
    'Allow: /',
    'Disallow: /api/v1/sync/',
    'Disallow: /mcp',
    '',
    'User-agent: GPTBot',
    'Allow: /',
    'Disallow: /api/v1/sync/',
    'Disallow: /mcp',
    '',
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/v1/sync/',
    'Disallow: /mcp',
    '',
    `Sitemap: ${cleanOrigin}/sitemap.xml`,
    '',
  ].join('\n');
}

export function buildOpenSearchXml(origin) {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  return `<?xml version="1.0" encoding="UTF-8"?>
<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/">
  <ShortName>ข้อมูลรัฐไทย</ShortName>
  <LongName>ศูนย์ข้อมูลเปิดภาครัฐไทย (Thai Open Gov Data Hub — 77 จังหวัด)</LongName>
  <Description>ค้นหาชุดข้อมูลเปิดภาครัฐไทย 77 จังหวัด จัดซื้อจัดจ้าง e-GP งบประมาณ 2570 กฎหมาย รัฐสภา ฝุ่น PM2.5 เขื่อน และข่าวราชการ</Description>
  <InputEncoding>UTF-8</InputEncoding>
  <OutputEncoding>UTF-8</OutputEncoding>
  <Language>th</Language>
  <Image width="192" height="192" type="image/png">${escapeXml(cleanOrigin)}/icon-192.png</Image>
  <Url type="text/html" method="get" template="${escapeXml(cleanOrigin)}/datasets?q={searchTerms}" />
</OpenSearchDescription>
`;
}

// ============================================================
// Dynamic XML Sitemaps (Index + Pages + Datasets)
// ============================================================

export function buildSitemapIndexXml(origin) {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const today = new Date().toISOString().slice(0, 10);
  return `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc>${escapeXml(`${cleanOrigin}/sitemap-pages.xml`)}</loc>
    <lastmod>${today}</lastmod>
  </sitemap>
  <sitemap>
    <loc>${escapeXml(`${cleanOrigin}/sitemap-datasets.xml`)}</loc>
    <lastmod>${today}</lastmod>
  </sitemap>
</sitemapindex>
`;
}

export function buildSitemapPagesXml(origin) {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const cacheKey = `pages:${cleanOrigin}`;
  const hit = sitemapCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) return hit.xml;

  const today = new Date().toISOString().slice(0, 10);
  const entries = [
    { loc: `${cleanOrigin}/`, changefreq: 'daily', priority: '1.0' },
    { loc: `${cleanOrigin}/analytics`, changefreq: 'daily', priority: '0.92' },
    { loc: `${cleanOrigin}/ask`, changefreq: 'daily', priority: '0.9' },
    { loc: `${cleanOrigin}/datasets`, changefreq: 'daily', priority: '0.9' },
    { loc: `${cleanOrigin}/connect`, changefreq: 'weekly', priority: '0.8' },
    { loc: `${cleanOrigin}/sources`, changefreq: 'daily', priority: '0.8' },
    { loc: `${cleanOrigin}/docs`, changefreq: 'weekly', priority: '0.7' },
    { loc: `${cleanOrigin}/llms.txt`, changefreq: 'weekly', priority: '0.7' },
  ];

  for (const p of getActiveProvinces()) {
    entries.push({
      loc: `${cleanOrigin}/province/${p.slug}`,
      changefreq: 'daily',
      priority: p.slug === 'bangkok' || p.slug === 'nan' || p.slug === 'chiangmai' ? '0.9' : '0.85',
    });
  }

  const body = entries
    .map(
      (e) =>
        `  <url>\n    <loc>${escapeXml(e.loc)}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>${e.changefreq}</changefreq>\n    <priority>${e.priority}</priority>\n  </url>`
    )
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
  sitemapCache.set(cacheKey, { expiresAt: Date.now() + SITEMAP_CACHE_TTL_MS, xml });
  return xml;
}

const FLAGSHIP_DATASET_IDS = [
  // Phase 2 & 3: CGD e-GP 77-province national procurement & multi-month time-series
  'bangkok:egp:provinces_summary',
  'bangkok:egp:monthly_timeseries',
  'bangkok:egp:provinces_monthly_timeseries',
  'bangkok:egp:top_agencies',
  'bangkok:egp:top_contractors',
  'bangkok:egp:national_top_contracts',
  'bangkok:egp:single_bidder_ebidding',
  // Phase 3: High-value open datasets (DOPA, DBD, HDC, MOE, Road Safety)
  'bangkok:dopa:population_provinces_77',
  'bangkok:dbd:egp_contractors_registry',
  'bangkok:moph:hdc_provinces_summary',
  'bangkok:moe:education_provinces_77',
  'bangkok:ddc:road_accidents_provinces_77',
  // Phase 1: WeVis National Budget FY 2568-2570
  'bangkok:wevis:budget_2570_ministries',
  'bangkok:wevis:budget_2570_agencies',
  'bangkok:wevis:budget_2570_top_items',
  'bangkok:wevis:budget_2570_provinces',
  // Phase 1: BMA OCDS Procurement
  'bangkok:ocp:bma_procurement_agencies',
  'bangkok:ocp:bma_procurement_top_suppliers',
  'bangkok:ocp:bma_procurement_contracts',
  // Phase 1: Open Law & Parliament
  'bangkok:openlaw:ratchakitcha_2026_laws',
  'bangkok:openlaw:ratchakitcha_latest',
  'bangkok:openlaw:krisdika_2025_laws',
  'bangkok:politigraph:bills',
  'bangkok:politigraph:vote_events',
  'bangkok:politigraph:organizations',
  // Phase 1: MOTS Tourism, Earthquakes, Traffy Fondue
  'bangkok:mots:tourism_77_provinces_summary',
  'bangkok:tmd:earthquakes_latest',
  'bangkok:traffy:national_province_stats',
  'bangkok:traffy:live_reports',
  'phuket:traffy:live_reports',
  'songkhla:traffy:live_reports',
];

export async function buildSitemapDatasetsXml(origin) {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const cacheKey = `datasets:${cleanOrigin}`;
  const hit = sitemapCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) return hit.xml;

  const today = new Date().toISOString().slice(0, 10);
  const urlMap = new Map();

  for (const id of FLAGSHIP_DATASET_IDS) {
    urlMap.set(id, { lastmod: today, changefreq: 'weekly', priority: '0.9' });
  }

  for (const p of getActiveProvinces()) {
    const dopaCode = p.slug === 'bangkok' ? '50' : p.code;
    urlMap.set(`${p.slug}:egp:top_contracts`, { lastmod: today, changefreq: 'monthly', priority: '0.8' });
    urlMap.set(`${p.slug}:egp:agencies_and_contractors`, { lastmod: today, changefreq: 'monthly', priority: '0.75' });
    urlMap.set(`${p.slug}:mots:tourism_monthly`, { lastmod: today, changefreq: 'monthly', priority: '0.75' });
    urlMap.set(`${p.slug}:ref:dopa_districts_${dopaCode}`, { lastmod: today, changefreq: 'monthly', priority: '0.7' });
  }

  // Enrich with up to 150 recently updated datasets across provinces
  try {
    const [p1, p2] = await Promise.all([
      withTimeout(listDatasets({ province: 'all', limit: 100, offset: 0 }), 3500),
      withTimeout(listDatasets({ province: 'all', limit: 50, offset: 100 }), 3500),
    ]);
    for (const item of [...(p1.items || []), ...(p2.items || [])]) {
      if (!item?.id || urlMap.has(item.id)) continue;
      const lm = String(item.source_modified_at || item.updated_at || today).slice(0, 10);
      urlMap.set(item.id, { lastmod: /^\d{4}-\d{2}-\d{2}$/.test(lm) ? lm : today, changefreq: 'weekly', priority: '0.7' });
    }
  } catch {
    // Fallback cleanly to deterministic flagship + 77-province dataset URLs
  }

  const body = [...urlMap.entries()]
    .map(([id, meta]) => {
      const loc = `${cleanOrigin}/dataset/${encodeDatasetPathId(id)}`;
      return `  <url>\n    <loc>${escapeXml(loc)}</loc>\n    <lastmod>${meta.lastmod}</lastmod>\n    <changefreq>${meta.changefreq}</changefreq>\n    <priority>${meta.priority}</priority>\n  </url>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
  sitemapCache.set(cacheKey, { expiresAt: Date.now() + SITEMAP_CACHE_TTL_MS, xml });
  return xml;
}

// ============================================================
// Dynamic SEO Head, JSON-LD & Pre-Rendered Semantic Fallback
// ============================================================

function buildHeadTags({
  origin,
  title,
  description,
  keywords,
  canonicalUrl,
  robots = 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
  ogType = 'website',
  jsonLdList = [],
}) {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const ogImage = `${cleanOrigin}/og-image.png`;
  const googleVerify = String(process.env.GOOGLE_SITE_VERIFICATION || '').trim();
  const bingVerify = String(process.env.BING_SITE_VERIFICATION || '').trim();

  const lines = [
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}" />`,
    keywords ? `<meta name="keywords" content="${escapeHtml(keywords)}" />` : '',
    `<meta name="robots" content="${escapeHtml(robots)}" />`,
    `<meta name="author" content="${SITE_NAME_TH} (${SITE_NAME_EN})" />`,
    `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`,
    `<link rel="alternate" hreflang="th" href="${escapeHtml(canonicalUrl)}" />`,
    `<link rel="alternate" hreflang="x-default" href="${escapeHtml(canonicalUrl)}" />`,
    googleVerify ? `<meta name="google-site-verification" content="${escapeHtml(googleVerify)}" />` : '',
    bingVerify ? `<meta name="msvalidate.01" content="${escapeHtml(bingVerify)}" />` : '',
    `<meta property="og:type" content="${escapeHtml(ogType)}" />`,
    `<meta property="og:site_name" content="${SITE_NAME_TH}" />`,
    `<meta property="og:locale" content="th_TH" />`,
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta property="og:description" content="${escapeHtml(description)}" />`,
    `<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`,
    `<meta property="og:image" content="${escapeHtml(ogImage)}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${escapeHtml(`${SITE_NAME_TH} — ${SITE_NAME_EN}`)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtml(title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(ogImage)}" />`,
  ].filter(Boolean);

  for (const schema of jsonLdList) {
    lines.push(`<script type="application/ld+json">${safeJsonLd(schema)}</script>`);
  }

  return lines.join('\n    ');
}

function buildOrgAndWebsiteGraph(origin) {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${cleanOrigin}/#organization`,
        name: SITE_NAME_TH,
        alternateName: SITE_NAME_EN,
        url: `${cleanOrigin}/`,
        logo: {
          '@type': 'ImageObject',
          url: `${cleanOrigin}/icon-512.png`,
          width: 512,
          height: 512,
        },
        sameAs: [GITHUB_URL],
      },
      {
        '@type': 'WebSite',
        '@id': `${cleanOrigin}/#website`,
        name: `${SITE_NAME_TH} (${SITE_NAME_EN})`,
        url: `${cleanOrigin}/`,
        inLanguage: ['th', 'en'],
        publisher: { '@id': `${cleanOrigin}/#organization` },
        potentialAction: {
          '@type': 'SearchAction',
          target: {
            '@type': 'EntryPoint',
            urlTemplate: `${cleanOrigin}/datasets?q={search_term_string}`,
          },
          'query-input': 'required name=search_term_string',
        },
      },
      {
        '@type': 'DataCatalog',
        '@id': `${cleanOrigin}/#datacatalog`,
        name: `${SITE_NAME_TH} — คลังข้อมูลเปิด 77 จังหวัด`,
        description:
          'คลังข้อมูลเปิดภาครัฐไทยครบทั้ง 77 จังหวัด รวมข้อมูลจัดซื้อจัดจ้าง e-GP กรมบัญชีกลาง งบประมาณแผ่นดิน พ.ศ. 2568–2570 ราชกิจจานุเบกษา รัฐสภา สถิติท่องเที่ยว MOTS ฝุ่น PM2.5 แผ่นดินไหว และ Traffy Fondue พร้อม REST API และ MCP',
        url: `${cleanOrigin}/`,
        inLanguage: ['th', 'en'],
        license: 'https://creativecommons.org/licenses/by/4.0/',
        spatialCoverage: {
          '@type': 'Country',
          name: 'Thailand',
        },
        publisher: { '@id': `${cleanOrigin}/#organization` },
      },
    ],
  };
}

function buildFaqSchema() {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [
      {
        '@type': 'Question',
        name: 'ศูนย์ข้อมูลเปิดภาครัฐไทย (Thai Open Gov Data Hub) ครอบคลุมกี่จังหวัดและมีข้อมูลอะไรบ้าง?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'ครอบคลุมครบทั้ง 77 จังหวัดทั่วประเทศไทย (928 อำเภอ/เขต) กว่า 30,600 ชุดข้อมูล รวมถึงจัดซื้อจัดจ้างภาครัฐ e-GP กรมบัญชีกลาง งบประมาณแผ่นดิน พ.ศ. 2568–2570 จัดซื้อจัดจ้าง กทม. (OCDS) ราชกิจจานุเบกษา รัฐสภา สถิติท่องเที่ยว MOTS รายงาน สตง./ป.ป.ช. ฝุ่น PM2.5 เขื่อน แผ่นดินไหว TMD และ Traffy Fondue',
        },
      },
      {
        '@type': 'Question',
        name: 'สามารถตรวจสอบข้อมูลจัดซื้อจัดจ้างภาครัฐ e-GP รายจังหวัดได้อย่างไร?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'สามารถเลือกจังหวัดจากทั้ง 77 จังหวัด หรือเปิดหน้า /province/<slug> และชุดข้อมูล bangkok:egp:provinces_summary รวมถึงถามผู้ช่วย AI ในหน้าเว็บเพื่อสรุปมูลค่าสัญญา โครงการสูงสุด หน่วยงาน คู่สัญญา พิกัดก่อสร้าง และสถิติ e-bidding ได้ทันที',
        },
      },
      {
        '@type': 'Question',
        name: 'AI และนักพัฒนาสามารถเชื่อมต่อข้อมูลผ่าน MCP หรือ REST API ได้ไหม?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'ได้ฟรีผ่าน Remote MCP Server (/mcp), แพ็กเกจ npx -y thai-gov-mcp, REST API v1 (/api/v1/*), OpenAPI 3.1 (/openapi.json และ /docs), ไฟล์ /llms.txt และ Python SDK ที่ไม่ต้องติดตั้งไลบรารีเสริม',
        },
      },
      {
        '@type': 'Question',
        name: 'ข้อมูลสิ่งแวดล้อม ฝุ่น PM2.5 น้ำ เขื่อน และแผ่นดินไหวอัปเดตบ่อยแค่ไหน?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'ระบบซิงก์ข้อมูลอัตโนมัติทุก 6 ชั่วโมงผ่าน GitHub Actions และรองรับการดึงค่าตรวจวัดสดแบบเรียลไทม์จาก Air4Thai, ThaiWater สสน., NASA FIRMS และกรมอุตุนิยมวิทยา TMD',
        },
      },
    ],
  };
}

function buildSsrShellHtml(innerHtml) {
  return `<div class="ssr-shell" style="max-width:960px;margin:0 auto;padding:24px 16px;font-family:'IBM Plex Sans Thai',system-ui,sans-serif;line-height:1.6;color:#12211b">${innerHtml}</div>`;
}

async function renderHomeSsr(origin) {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const stats = await cachedFetch('home:stats', PAGE_DATA_CACHE_TTL_MS, () =>
    withTimeout(getHubStats('all')).catch(() => null)
  );

  const dsCount = stats?.datasets_count ? Number(stats.datasets_count).toLocaleString() : '30,644';
  const resCount = stats?.resources_count ? Number(stats.resources_count).toLocaleString() : '67,151';
  const rowCount = stats?.tabular_records_count ? Number(stats.tabular_records_count).toLocaleString() : '45,255';

  const title = 'ศูนย์ข้อมูลเปิดภาครัฐไทย (77 จังหวัด) · e-GP งบประมาณ 2570 กฎหมาย ฝุ่น PM2.5 | Thai Open Gov Data Hub';
  const description = `ศูนย์รวมข้อมูลเปิดภาครัฐไทยครบ 77 จังหวัด (${dsCount} ชุดข้อมูล) รวมจัดซื้อจัดจ้าง e-GP กรมบัญชีกลาง งบประมาณแผ่นดิน 2570 ราชกิจจานุเบกษา รัฐสภา ท่องเที่ยว PM2.5 เขื่อน แผ่นดินไหว พร้อม Ask AI, MCP และ Open API`;
  const keywords =
    'ศูนย์ข้อมูลเปิดภาครัฐไทย, ข้อมูลเปิดภาครัฐ, Thai Open Government Data, จัดซื้อจัดจ้าง e-GP, กรมบัญชีกลาง, งบประมาณแผ่นดิน 2570, ราชกิจจานุเบกษา, ฝุ่น PM2.5, ระดับน้ำ เขื่อน, แผ่นดินไหว TMD, Traffy Fondue, 77 จังหวัด, MCP, Open API';

  const headHtml = buildHeadTags({
    origin: cleanOrigin,
    title,
    description,
    keywords,
    canonicalUrl: `${cleanOrigin}/`,
    jsonLdList: [buildOrgAndWebsiteGraph(cleanOrigin), buildFaqSchema()],
  });

  const provinceLinks = getActiveProvinces()
    .map((p) => `<a href="/province/${p.slug}">${escapeHtml(p.name_th)}</a>`)
    .join(' · ');

  const flagshipLinks = [
    ['bangkok:egp:provinces_summary', 'สรุปจัดซื้อจัดจ้างภาครัฐ e-GP 77 จังหวัด (กรมบัญชีกลาง ต.ค. 2569)'],
    ['bangkok:egp:national_top_contracts', '200 สัญญาจัดซื้อจัดจ้างภาครัฐ e-GP มูลค่าสูงสุดทั่วประเทศ'],
    ['bangkok:egp:single_bidder_ebidding', 'โครงการ e-bidding ที่มีผู้เสนอราคารายเดียว มูลค่าสูงสุด (เชิงสถิติ)'],
    ['bangkok:wevis:budget_2570_ministries', 'งบประมาณแผ่นดินไทย พ.ศ. 2568–2570 แยกรายกระทรวง (WeVis)'],
    ['bangkok:ocp:bma_procurement_agencies', 'สรุปงบประมาณและการจัดซื้อจัดจ้าง กทม. รายสำนักและ 50 เขต (OCDS)'],
    ['bangkok:openlaw:ratchakitcha_2026_laws', 'ราชกิจจานุเบกษา ประเภท ก ปี 2569 (Open Law Data Thailand)'],
    ['bangkok:politigraph:vote_events', 'ผลการลงมติและร่างกฎหมายรัฐสภาไทย (WeVis Politigraph)'],
    ['bangkok:mots:tourism_77_provinces_summary', 'สถิตินักท่องเที่ยวและรายได้ท่องเที่ยว 77 จังหวัด 2562–2569 (MOTS)'],
    ['bangkok:tmd:earthquakes_latest', 'รายงานแผ่นดินไหวทั่วไทยและภูมิภาคแบบเรียลไทม์ (TMD)'],
    ['bangkok:traffy:national_province_stats', 'สถิติรับแจ้งปัญหาเมือง Traffy Fondue 77 จังหวัด'],
  ]
    .map(([id, label]) => `<li><a href="/dataset/${encodeDatasetPathId(id)}">${escapeHtml(label)}</a></li>`)
    .join('');

  const ssrHtml = buildSsrShellHtml(`
    <header><p><strong>${SITE_NAME_TH}</strong> · ${SITE_NAME_EN}</p></header>
    <main>
      <h1>ศูนย์ข้อมูลเปิดภาครัฐไทย ครบทั้ง 77 จังหวัด พร้อม Ask AI, Remote MCP และ REST API</h1>
      <p>${escapeHtml(description)}</p>
      <p>ข้อมูลในระบบปัจจุบัน: <strong>${dsCount} ชุดข้อมูล</strong> · <strong>${resCount} ไฟล์ทรัพยากร</strong> · <strong>${rowCount} แถวตารางสืบค้นได้</strong> ครอบคลุม 77 จังหวัด และ 928 อำเภอ/เขต</p>
      <section>
        <h2>ชุดข้อมูลเปิดระดับประเทศที่สำคัญ</h2>
        <ul>${flagshipLinks}</ul>
      </section>
      <section>
        <h2>เลือกดูข้อมูลเปิดภาครัฐรายจังหวัด (ครบทั้ง 77 จังหวัด)</h2>
        <nav aria-label="รายชื่อ 77 จังหวัด">${provinceLinks}</nav>
      </section>
      <nav aria-label="ลิงก์นักพัฒนา">
        <a href="/ask">ถาม AI ข้อมูลรัฐ</a> ·
        <a href="/datasets">คลังชุดข้อมูลทั้งหมด</a> ·
        <a href="/connect">เชื่อมต่อ MCP / API</a> ·
        <a href="/sources">แหล่งข้อมูลทั้งหมด</a> ·
        <a href="/docs">OpenAPI Swagger Docs</a> ·
        <a href="/llms.txt">llms.txt</a> ·
        <a href="/sitemap.xml">Sitemap</a>
      </nav>
    </main>
  `);

  return { status: 200, headHtml, ssrHtml };
}

async function renderProvinceSsr(origin, slug) {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const prov = findProvinceBySlug(slug);
  if (!prov) {
    return renderNotFoundSsr(cleanOrigin, `/province/${slug}`);
  }

  const provLabel = formatProvinceTitle(prov);
  const canonicalUrl = `${cleanOrigin}/province/${prov.slug}`;
  const data = await cachedFetch(`prov:${prov.slug}`, PAGE_DATA_CACHE_TTL_MS, async () => {
    const [stats, dsRes] = await Promise.all([
      withTimeout(getHubStats(prov.slug)).catch(() => null),
      withTimeout(listDatasets({ province: prov.slug, limit: 12, offset: 0 })).catch(() => ({ items: [], total: 0 })),
    ]);
    return { stats, dsRes };
  });

  const dsTotal = data.stats?.datasets_count ?? data.dsRes?.total ?? 0;
  const title = `ข้อมูลเปิดภาครัฐ${provLabel} (${prov.name_en}) · จัดซื้อจัดจ้าง e-GP งบประมาณ PM2.5 น้ำ เขื่อน | ${SITE_NAME_TH}`;
  const description = `รวมข้อมูลเปิดภาครัฐ${provLabel} (${prov.region} · ${prov.district_count} อำเภอ/เขต) ${dsTotal > 0 ? `${dsTotal.toLocaleString()} ชุดข้อมูล ` : ''}ครบทั้งจัดซื้อจัดจ้าง e-GP กรมบัญชีกลาง งบประมาณ ท่องเที่ยว MOTS รายงาน สตง./ป.ป.ช. ฝุ่น PM2.5 ระดับน้ำ และข่าวราชการ`;
  const keywords = `ข้อมูลเปิดภาครัฐ${provLabel}, ${prov.name_th}, ${prov.name_en}, จัดซื้อจัดจ้าง e-GP ${prov.name_th}, งบประมาณ${provLabel}, ฝุ่น PM2.5 ${prov.name_th}, ${prov.region}, Open Data Thailand`;

  const breadcrumbSchema = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: SITE_NAME_TH, item: `${cleanOrigin}/` },
      { '@type': 'ListItem', position: 2, name: provLabel, item: canonicalUrl },
    ],
  };

  const catalogSchema = {
    '@context': 'https://schema.org',
    '@type': 'DataCatalog',
    name: `คลังข้อมูลเปิดภาครัฐ${provLabel}`,
    description,
    url: canonicalUrl,
    inLanguage: 'th',
    spatialCoverage: {
      '@type': 'Place',
      name: provLabel,
      geo: {
        '@type': 'GeoCoordinates',
        latitude: prov.latitude,
        longitude: prov.longitude,
      },
      address: {
        '@type': 'PostalAddress',
        addressRegion: prov.name_th,
        addressCountry: 'TH',
      },
    },
    isPartOf: { '@type': 'DataCatalog', name: SITE_NAME_TH, url: `${cleanOrigin}/` },
  };

  const headHtml = buildHeadTags({
    origin: cleanOrigin,
    title,
    description,
    keywords,
    canonicalUrl,
    jsonLdList: [catalogSchema, breadcrumbSchema],
  });

  const dsLinks = (data.dsRes?.items || [])
    .map(
      (d) =>
        `<li><a href="/dataset/${encodeDatasetPathId(d.id)}">${escapeHtml(d.title)}</a> — ${escapeHtml(d.organization || '')}</li>`
    )
    .join('');

  const egpUrl = `/dataset/${encodeDatasetPathId(`${prov.slug}:egp:top_contracts`)}`;
  const motsUrl = `/dataset/${encodeDatasetPathId(`${prov.slug}:mots:tourism_monthly`)}`;
  const dopaCode = prov.slug === 'bangkok' ? '50' : prov.code;
  const dopaUrl = `/dataset/${encodeDatasetPathId(`${prov.slug}:ref:dopa_districts_${dopaCode}`)}`;

  const ssrHtml = buildSsrShellHtml(`
    <nav aria-label="Breadcrumb"><a href="/">หน้าหลัก (${SITE_NAME_TH})</a> / <span>${escapeHtml(provLabel)}</span></nav>
    <main>
      <h1>ข้อมูลเปิดภาครัฐ${escapeHtml(provLabel)} (${escapeHtml(prov.name_en)})</h1>
      <p>${escapeHtml(description)}</p>
      <section>
        <h2>ชุดข้อมูลเด่นของ${escapeHtml(provLabel)}</h2>
        <ul>
          <li><a href="${egpUrl}">30 สัญญาจัดซื้อจัดจ้าง e-GP มูลค่าสูงสุด ${escapeHtml(provLabel)}</a></li>
          <li><a href="/dataset/${encodeDatasetPathId(`${prov.slug}:egp:agencies_and_contractors`)}">15 หน่วยงานรัฐและ 15 คู่สัญญา e-GP มูลค่าสูงสุด ${escapeHtml(provLabel)}</a></li>
          <li><a href="${motsUrl}">สถิตินักท่องเที่ยวและรายได้ท่องเที่ยว ${escapeHtml(provLabel)} (MOTS)</a></li>
          <li><a href="${dopaUrl}">โครงสร้างอำเภอ/เขตและรหัสกรมการปกครอง ${escapeHtml(provLabel)} (DOPA)</a></li>
        </ul>
      </section>
      ${dsLinks ? `<section><h2>ชุดข้อมูลล่าสุดใน${escapeHtml(provLabel)}</h2><ul>${dsLinks}</ul></section>` : ''}
    </main>
  `);

  return { status: 200, headHtml, ssrHtml };
}

async function renderDatasetSsr(origin, rawId) {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  let decodedId = rawId;
  try {
    decodedId = decodeURIComponent(rawId);
  } catch {
    decodedId = rawId;
  }

  const detail = await cachedFetch(`ds:${decodedId}`, PAGE_DATA_CACHE_TTL_MS, () =>
    withTimeout(getDatasetDetail(decodedId)).catch(() => null)
  );

  if (!detail?.dataset) {
    return renderNotFoundSsr(cleanOrigin, `/dataset/${encodeDatasetPathId(decodedId)}`);
  }

  const ds = detail.dataset;
  const prov = findProvinceBySlug(ds.province_slug);
  const provLabel = prov ? formatProvinceTitle(prov) : 'ประเทศไทย';
  const canonicalUrl = `${cleanOrigin}/dataset/${encodeDatasetPathId(ds.id)}`;
  const cleanDesc = String(ds.description || `${ds.title} — ข้อมูลเปิดภาครัฐจาก ${ds.organization || SITE_NAME_TH}`).replace(/\s+/g, ' ').trim();
  const shortDesc = cleanDesc.length > 165 ? `${cleanDesc.slice(0, 162)}...` : cleanDesc;
  const title = `${ds.title} (${provLabel}) · ${SITE_NAME_TH}`;
  const keywords = [...(Array.isArray(ds.tags) ? ds.tags : []), prov?.name_th, ds.organization, 'ข้อมูลเปิดภาครัฐไทย', 'Open Data Thailand']
    .filter(Boolean)
    .slice(0, 15)
    .join(', ');

  const distributions = (detail.resources || [])
    .filter((r) => r?.url)
    .slice(0, 10)
    .map((r) => ({
      '@type': 'DataDownload',
      name: r.name || `${ds.title} (${r.format || 'DATA'})`,
      encodingFormat: r.mimetype || inferMimeFormat(r.format),
      contentUrl: r.url,
    }));
  distributions.push({
    '@type': 'DataDownload',
    name: `${ds.title} (JSON API)`,
    encodingFormat: 'application/json',
    contentUrl: `${cleanOrigin}/api/v1/datasets/${encodeDatasetPathId(ds.id)}/records`,
  });

  // Google Dataset Search Schema.org/Dataset structured data
  const datasetSchema = {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    name: ds.title,
    description: cleanDesc.slice(0, 1200),
    url: canonicalUrl,
    identifier: ds.id,
    inLanguage: 'th',
    keywords: Array.isArray(ds.tags) && ds.tags.length > 0 ? ds.tags : ['ข้อมูลเปิดภาครัฐไทย', provLabel],
    license: mapLicenseUrl(ds.license),
    isAccessibleForFree: true,
    dateModified: ds.source_modified_at || ds.updated_at || new Date().toISOString(),
    creator: {
      '@type': 'Organization',
      name: ds.organization || SITE_NAME_TH,
    },
    publisher: {
      '@type': 'Organization',
      name: SITE_NAME_TH,
      url: `${cleanOrigin}/`,
    },
    spatialCoverage: prov
      ? {
          '@type': 'Place',
          name: provLabel,
          geo: { '@type': 'GeoCoordinates', latitude: prov.latitude, longitude: prov.longitude },
        }
      : { '@type': 'Country', name: 'Thailand' },
    includedInDataCatalog: {
      '@type': 'DataCatalog',
      name: SITE_NAME_TH,
      url: `${cleanOrigin}/`,
    },
    distribution: distributions,
  };

  const breadcrumbItems = [
    { '@type': 'ListItem', position: 1, name: SITE_NAME_TH, item: `${cleanOrigin}/` },
  ];
  if (prov) {
    breadcrumbItems.push({ '@type': 'ListItem', position: 2, name: provLabel, item: `${cleanOrigin}/province/${prov.slug}` });
    breadcrumbItems.push({ '@type': 'ListItem', position: 3, name: ds.title, item: canonicalUrl });
  } else {
    breadcrumbItems.push({ '@type': 'ListItem', position: 2, name: ds.title, item: canonicalUrl });
  }
  const breadcrumbSchema = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: breadcrumbItems,
  };

  const headHtml = buildHeadTags({
    origin: cleanOrigin,
    title,
    description: shortDesc,
    keywords,
    canonicalUrl,
    ogType: 'article',
    jsonLdList: [datasetSchema, breadcrumbSchema],
  });

  const resourceListHtml = (detail.resources || [])
    .slice(0, 8)
    .map((r) => `<li><a href="${escapeHtml(r.url || '#')}" rel="noopener noreferrer">${escapeHtml(r.name || r.format)} (${escapeHtml(r.format || 'DATA')})</a></li>`)
    .join('');

  let previewTableHtml = '';
  const sampleRows = (detail.sample_records || []).slice(0, 10);
  if (sampleRows.length > 0 && sampleRows[0]?.record_data) {
    const cols = Object.keys(sampleRows[0].record_data).slice(0, 8);
    const thead = cols.map((c) => `<th>${escapeHtml(c)}</th>`).join('');
    const tbody = sampleRows
      .map(
        (r) =>
          `<tr>${cols.map((c) => `<td>${escapeHtml(String(r.record_data?.[c] ?? '').slice(0, 120))}</td>`).join('')}</tr>`
      )
      .join('');
    previewTableHtml = `<section><h2>ตัวอย่างข้อมูลตาราง</h2><table><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table></section>`;
  }

  const ssrHtml = buildSsrShellHtml(`
    <nav aria-label="Breadcrumb">
      <a href="/">หน้าหลัก</a>
      ${prov ? ` / <a href="/province/${prov.slug}">${escapeHtml(provLabel)}</a>` : ''}
      / <span>${escapeHtml(ds.title)}</span>
    </nav>
    <main>
      <h1>${escapeHtml(ds.title)}</h1>
      <p><strong>หน่วยงาน:</strong> ${escapeHtml(ds.organization || '—')} · <strong>พื้นที่:</strong> ${escapeHtml(provLabel)} · <strong>สัญญาอนุญาต:</strong> ${escapeHtml(ds.license || 'Open Government Data')}</p>
      <p>${escapeHtml(cleanDesc)}</p>
      ${resourceListHtml ? `<section><h2>ไฟล์ดาวน์โหลดและตารางข้อมูล</h2><ul>${resourceListHtml}</ul></section>` : ''}
      ${previewTableHtml}
    </main>
  `);

  return { status: 200, headHtml, ssrHtml };
}

const SECTION_SEO = {
  analytics: {
    title: `แผนที่ 77 จังหวัดและกราฟวิเคราะห์ข้อมูลภาครัฐ · PM2.5 e-GP งบ 2570 ท่องเที่ยว | ${SITE_NAME_TH}`,
    description:
      'แผนที่ Interactive 77 จังหวัดสลับเลเยอร์ PM2.5 มูลค่า e-GP พิกัดก่อสร้าง GPS จุดความร้อนไฟป่า แผ่นดินไหว และเขื่อนหลัก พร้อมกราฟท่องเที่ยว MOTS งบประมาณ 2570 และโหมดเปรียบเทียบ 2–5 จังหวัด',
    heading: 'แผนที่ Interactive 77 จังหวัดและกราฟวิเคราะห์ข้อมูลเปิดภาครัฐ',
  },
  ask: {
    title: `ถาม AI ข้อมูลเปิดภาครัฐไทย 77 จังหวัด · งบประมาณ e-GP กฎหมาย ฝุ่น PM2.5 | ${SITE_NAME_TH}`,
    description:
      'ผู้ช่วย AI ถาม-ตอบข้อมูลเปิดภาครัฐไทยครบ 77 จังหวัด อ้างอิงฐานข้อมูลจริงทั้งจัดซื้อจัดจ้าง e-GP งบประมาณแผ่นดิน 2570 ราชกิจจานุเบกษา รัฐสภา ฝุ่น PM2.5 เขื่อน และแผ่นดินไหว',
    heading: 'ผู้ช่วย AI ถาม-ตอบข้อมูลเปิดภาครัฐไทย 77 จังหวัด',
  },
  datasets: {
    title: `คลังชุดข้อมูลเปิดภาครัฐไทย 30,644+ รายการ (CSV, XLSX, JSON) | ${SITE_NAME_TH}`,
    description:
      'ค้นหาและดาวน์โหลดชุดข้อมูลเปิดภาครัฐไทยครบ 77 จังหวัด แยกหมวดหมู่ เศรษฐกิจ e-GP งบประมาณ กฎหมาย สิ่งแวดล้อม สาธารณสุข ท่องเที่ยว การศึกษา และโครงสร้างพื้นฐาน',
    heading: 'คลังชุดข้อมูลเปิดภาครัฐไทย 77 จังหวัด',
  },
  connect: {
    title: `เชื่อมต่อข้อมูลเปิดภาครัฐไทยกับ AI ผ่าน MCP, REST API และ Python SDK | ${SITE_NAME_TH}`,
    description:
      'คู่มือเชื่อมต่อข้อมูลเปิดภาครัฐไทย 77 จังหวัดกับ Claude, ChatGPT, Gemini, Cursor และ n8n ผ่าน Remote MCP (/mcp), npx thai-gov-mcp, OpenAPI 3.1 และ Python SDK',
    heading: 'เชื่อมต่อข้อมูลเปิดภาครัฐไทยกับ AI ทุกโมเดล (MCP & Open API)',
  },
  playground: {
    title: `ทดลองเรียกค้น API ข้อมูลเปิดภาครัฐไทยแบบสด (Interactive Playground) | ${SITE_NAME_TH}`,
    description:
      'ทดลองยิง Hybrid Search, ตรวจสอบตารางข้อมูล DOPA 928 อำเภอ, แผ่นดินไหว TMD, Traffy Fondue และค่าสิ่งแวดล้อมสดผ่าน REST API ของศูนย์ข้อมูลเปิดภาครัฐไทย',
    heading: 'ทดลองเรียกค้นข้อมูลเปิดภาครัฐไทย (API Playground)',
  },
  entity: {
    title: `โปรไฟล์เชื่อมโยงข้อมูลข้ามหน่วยงาน (Entity Profile) · ${SITE_NAME_TH}`,
    description:
      'สำรวจความเชื่อมโยงข้ามชุดข้อมูลของ ผู้รับเหมา/คู่สัญญา e-GP, หน่วยงานรัฐ และจังหวัด ทั้งสัญญา e-GP, single-bidder, งบประมาณ 2570, กทม. OCDS, ทุนจดทะเบียน DBD, สตง./ป.ป.ช. และคำพิพากษา',
    heading: 'โปรไฟล์เชื่อมโยงข้อมูลข้ามหน่วยงาน (Entity Profile)',
  },
  sources: {
    title: `สถานะแหล่งข้อมูลเปิดภาครัฐไทย 1,163 แหล่ง ครบ 77 จังหวัด | ${SITE_NAME_TH}`,
    description:
      'ตรวจสอบสถานะการซิงก์อัตโนมัติของแหล่งข้อมูลภาครัฐไทยครบ 77 จังหวัด ทั้ง CKAN, e-GP กรมบัญชีกลาง, WeVis, Open Law, Politigraph, MOTS, สตง., ป.ป.ช., Air4Thai, ThaiWater และ TMD',
    heading: 'สถานะแหล่งข้อมูลเปิดภาครัฐไทยครบ 77 จังหวัด',
  },
};

function renderSectionSsr(origin, sectionKey) {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const meta = SECTION_SEO[sectionKey];
  const canonicalUrl = `${cleanOrigin}/${sectionKey}`;
  const breadcrumbSchema = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: SITE_NAME_TH, item: `${cleanOrigin}/` },
      { '@type': 'ListItem', position: 2, name: meta.heading, item: canonicalUrl },
    ],
  };

  const headHtml = buildHeadTags({
    origin: cleanOrigin,
    title: meta.title,
    description: meta.description,
    keywords: 'ศูนย์ข้อมูลเปิดภาครัฐไทย, Thai Open Government Data, e-GP, งบประมาณ 2570, Ask AI, MCP, Open API, 77 จังหวัด',
    canonicalUrl,
    jsonLdList: [buildOrgAndWebsiteGraph(cleanOrigin), breadcrumbSchema],
  });

  const ssrHtml = buildSsrShellHtml(`
    <nav aria-label="Breadcrumb"><a href="/">หน้าหลัก (${SITE_NAME_TH})</a> / <span>${escapeHtml(meta.heading)}</span></nav>
    <main>
      <h1>${escapeHtml(meta.heading)}</h1>
      <p>${escapeHtml(meta.description)}</p>
    </main>
  `);

  return { status: 200, headHtml, ssrHtml };
}

function renderNotFoundSsr(origin, reqPath) {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const headHtml = buildHeadTags({
    origin: cleanOrigin,
    title: `ไม่พบหน้าที่ต้องการ (404) · ${SITE_NAME_TH}`,
    description: 'ไม่พบหน้าหรือชุดข้อมูลที่ค้นหา สามารถกลับไปหน้าหลักของศูนย์ข้อมูลเปิดภาครัฐไทยเพื่อค้นหาข้อมูลครบทั้ง 77 จังหวัด',
    canonicalUrl: `${cleanOrigin}/`,
    robots: 'noindex, follow',
    jsonLdList: [],
  });
  const ssrHtml = buildSsrShellHtml(`
    <main>
      <h1>ไม่พบหน้าที่ต้องการ (404)</h1>
      <p>ไม่พบเส้นทาง <code>${escapeHtml(reqPath)}</code> ในระบบ</p>
      <p><a href="/">กลับสู่หน้าหลักศูนย์ข้อมูลเปิดภาครัฐไทย (77 จังหวัด)</a></p>
    </main>
  `);
  return { status: 404, headHtml, ssrHtml };
}

/**
 * Renders the SPA HTML template with route-specific SEO head tags, Schema.org JSON-LD,
 * and crawlable semantic pre-rendered fallback HTML inside #root.
 */
export async function renderSeoPage({ templateHtml, req, origin }) {
  const cleanPath = String(req.path || '/').replace(/\/+$/, '') || '/';
  let result;

  if (cleanPath === '/') {
    const qProv = String(req.query?.province || '').trim().toLowerCase();
    if (qProv && qProv !== 'all' && findProvinceBySlug(qProv)) {
      result = await renderProvinceSsr(origin, qProv);
    } else {
      result = await renderHomeSsr(origin);
    }
  } else if (cleanPath.startsWith('/province/')) {
    const slug = cleanPath.slice('/province/'.length).trim().toLowerCase();
    if (!slug || slug.includes('/')) {
      result = renderNotFoundSsr(origin, cleanPath);
    } else {
      result = await renderProvinceSsr(origin, slug);
    }
  } else if (cleanPath.startsWith('/dataset/')) {
    const rawId = cleanPath.slice('/dataset/'.length).trim();
    if (!rawId) {
      result = renderNotFoundSsr(origin, cleanPath);
    } else {
      result = await renderDatasetSsr(origin, rawId);
    }
  } else if (cleanPath === '/entity' || cleanPath.startsWith('/entity/')) {
    result = renderSectionSsr(origin, 'entity');
  } else if (Object.prototype.hasOwnProperty.call(SECTION_SEO, cleanPath.slice(1))) {
    result = renderSectionSsr(origin, cleanPath.slice(1));
  } else {
    result = renderNotFoundSsr(origin, cleanPath);
  }

  let html = templateHtml.replace(
    /<!--\s*SEO_HEAD_START\s*-->[\s\S]*?<!--\s*SEO_HEAD_END\s*-->/,
    `<!-- SEO_HEAD_START -->\n    ${result.headHtml}\n    <!-- SEO_HEAD_END -->`
  );
  html = html.replace('<!-- SSR_CONTENT -->', result.ssrHtml);

  return { status: result.status, html };
}
