export function buildOpenApiSpec(origin = 'http://localhost:8080') {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Thai Open Government Data Hub API',
      version: '2.1.0',
      description:
        'ศูนย์รวมข้อมูลเปิดภาครัฐไทย (เฟส 1: ภาคเหนือตอนบน 9 จังหวัด — น่าน, เชียงใหม่, เชียงราย, ลำปาง, ลำพูน, แพร่, พะเยา, แม่ฮ่องสอน, อุตรดิตถ์ พร้อมขยายครบ 77 จังหวัด) รองรับ REST API, OpenAPI 3.1, Remote MCP (`/mcp`) และ `npx -y thai-gov-mcp`.',
    },
    servers: [{ url: origin, description: 'Active Hub Server' }],
    paths: {
      '/api/v1/health': {
        get: {
          operationId: 'getHealth',
          summary: 'ตรวจสอบสถานะระบบ',
          responses: { '200': { description: 'OK' } },
        },
      },
      '/api/v1/stats': {
        get: {
          operationId: 'getHubStats',
          summary: 'สรุปสถิติชุดข้อมูลและเวลาอัปเดตล่าสุด',
          parameters: [
            { name: 'province', in: 'query', schema: { type: 'string', default: 'all' } },
          ],
          responses: { '200': { description: 'สถิติภาพรวม' } },
        },
      },
      '/api/v1/provinces': {
        get: {
          operationId: 'listProvinces',
          summary: 'รายชื่อจังหวัดที่รองรับและสถานะการเปิดใช้งาน',
          responses: { '200': { description: 'รายการจังหวัด' } },
        },
      },
      '/api/v1/sources': {
        get: {
          operationId: 'listDataSources',
          summary: 'รายการแหล่งข้อมูลรัฐที่เชื่อมต่อและสถานะซิงก์ล่าสุด',
          parameters: [
            { name: 'province', in: 'query', schema: { type: 'string', default: 'all' } },
          ],
          responses: { '200': { description: 'รายการแหล่งข้อมูล' } },
        },
      },
      '/api/v1/search': {
        get: {
          operationId: 'searchGovData',
          summary: 'ค้นหาข้อมูลภาครัฐแบบ Hybrid (คำสำคัญ + ความหมาย Vector)',
          description: 'ค้นหาพร้อมกันทั้งชุดข้อมูลเปิด ข่าวประกาศราชการ และข้อมูลตาราง (CSV/XLSX/JSON) พร้อมลิงก์อ้างอิงและวันอัปเดต',
          parameters: [
            { name: 'q', in: 'query', required: true, schema: { type: 'string' }, description: 'คำค้นภาษาไทยหรืออังกฤษ เช่น ขยะ, ข้าว, เชียงใหม่, ปัว, ฝุ่น' },
            { name: 'province', in: 'query', schema: { type: 'string', default: 'all' } },
            { name: 'category', in: 'query', schema: { type: 'string' } },
            { name: 'type', in: 'query', schema: { type: 'string', enum: ['all', 'datasets', 'news', 'tabular'], default: 'all' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 10, minimum: 1, maximum: 50 } },
          ],
          responses: { '200': { description: 'ผลการค้นหาแบบ Hybrid พร้อมแหล่งอ้างอิง' } },
        },
      },
      '/api/v1/datasets': {
        get: {
          operationId: 'listDatasets',
          summary: 'ค้นหาและกรองชุดข้อมูลเปิดภาครัฐ',
          parameters: [
            { name: 'q', in: 'query', schema: { type: 'string' } },
            { name: 'province', in: 'query', schema: { type: 'string', default: 'all' } },
            { name: 'category', in: 'query', schema: { type: 'string' } },
            { name: 'format', in: 'query', schema: { type: 'string' } },
            { name: 'organization', in: 'query', schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 20, minimum: 1, maximum: 100 } },
            { name: 'offset', in: 'query', schema: { type: 'integer', default: 0, minimum: 0 } },
          ],
          responses: { '200': { description: 'รายการชุดข้อมูล' } },
        },
      },
      '/api/v1/datasets/{id}': {
        get: {
          operationId: 'getDatasetDetail',
          summary: 'ดูรายละเอียดชุดข้อมูล ไฟล์แนบ และตัวอย่างข้อมูลตาราง',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'รายละเอียดชุดข้อมูล' }, '404': { description: 'ไม่พบชุดข้อมูล' } },
        },
      },
      '/api/v1/datasets/{id}/records': {
        get: {
          operationId: 'queryDatasetRecords',
          summary: 'สืบค้นข้อมูลแถวตารางจริงจากชุดข้อมูล',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'q', in: 'query', schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 50, minimum: 1, maximum: 200 } },
            { name: 'offset', in: 'query', schema: { type: 'integer', default: 0, minimum: 0 } },
          ],
          responses: { '200': { description: 'แถวข้อมูลตาราง JSON' } },
        },
      },
      '/api/v1/environment': {
        get: {
          operationId: 'getEnvironmentReadings',
          summary: 'ข้อมูลสิ่งแวดล้อมล่าสุด (PM2.5, อากาศ, ระดับน้ำ, ปริมาณฝน, เขื่อนหลัก, จุดความร้อนไฟป่า)',
          parameters: [
            { name: 'province', in: 'query', schema: { type: 'string', default: 'all' } },
            {
              name: 'type',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['all', 'air_quality', 'air_quality_model', 'water_level', 'rainfall', 'dam_storage', 'hotspot', 'weather'],
                default: 'all',
              },
            },
            { name: 'live', in: 'query', schema: { type: 'boolean', default: false }, description: 'true เพื่อดึงข้อมูลสดจากหน่วยงานต้นทางทันที' },
          ],
          responses: { '200': { description: 'ค่าตรวจวัดจากสถานีจริงและดาวเทียม' } },
        },
      },
      '/api/v1/news': {
        get: {
          operationId: 'getProvincialNews',
          summary: 'ข่าวประกาศและภารกิจราชการจังหวัดล่าสุด',
          parameters: [
            { name: 'province', in: 'query', schema: { type: 'string', default: 'all' } },
            { name: 'q', in: 'query', schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 20, minimum: 1, maximum: 50 } },
          ],
          responses: { '200': { description: 'รายการข่าวประกาศ' } },
        },
      },
      '/api/v1/sync/runs': {
        get: {
          operationId: 'getSyncRuns',
          summary: 'ประวัติการอัปเดตข้อมูลล่าสุด',
          parameters: [
            { name: 'province', in: 'query', schema: { type: 'string', default: 'all' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 15, minimum: 1, maximum: 50 } },
          ],
          responses: { '200': { description: 'ประวัติการซิงก์' } },
        },
      },
    },
  };
}

export function buildSwaggerHtml(origin = 'http://localhost:8080') {
  return `<!doctype html>
<html lang="th">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>API Docs — ศูนย์ข้อมูลเปิดภาครัฐไทย (ภาคเหนือ 9 จังหวัด)</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5.18.2/swagger-ui.css" />
  <style>
    body { margin: 0; background: #F7F6F2; font-family: system-ui, sans-serif; }
    .top-bar { background: #14533C; color: #fff; padding: 12px 16px; display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
    .top-bar a { color: #d8f3e5; text-decoration: none; font-size: 14px; white-space: nowrap; }
    .top-bar-links { display: flex; gap: 10px; flex-wrap: wrap; }
  </style>
</head>
<body>
  <div class="top-bar">
    <strong>ศูนย์ข้อมูลเปิดภาครัฐไทย · OpenAPI 3.1 (v2.1)</strong>
    <div class="top-bar-links"><a href="${origin}/llms.txt">llms.txt</a> · <a href="${origin}/openapi.json">openapi.json</a> · <a href="${origin}/">กลับหน้าหลัก</a></div>
  </div>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5.18.2/swagger-ui-bundle.js"></script>
  <script>
    SwaggerUIBundle({ url: '${origin}/openapi.json', dom_id: '#swagger-ui', deepLinking: true });
  </script>
</body>
</html>`;
}

export function buildLlmsTxt(origin = 'http://localhost:8080') {
  return `# Thai Open Government Data Hub — Upper North Wave 1 (9 Provinces)

> Unified, auto-updating Thai government open data hub covering 9 Upper North provinces (scaling toward all 77 provinces of Thailand).

## Active Provinces (Wave 1: Upper North)
- nan (น่าน, 55)
- chiangmai (เชียงใหม่, 50)
- chiangrai (เชียงราย, 57)
- lampang (ลำปาง, 52)
- lamphun (ลำพูน, 51)
- phrae (แพร่, 54)
- phayao (พะเยา, 56)
- maehongson (แม่ฮ่องสอน, 58)
- uttaradit (อุตรดิตถ์, 53)

## AI Agent Integration Endpoints
- Remote MCP Server (Streamable HTTP): ${origin}/mcp
- Local stdio MCP package (npm): npx -y thai-gov-mcp
- OpenAPI 3.1 Specification: ${origin}/openapi.json
- Interactive Swagger Docs: ${origin}/docs
- Base REST API v1: ${origin}/api/v1

## Key Endpoints
- GET ${origin}/api/v1/stats?province=all — Summary counts across all active provinces (or pass specific slug)
- GET ${origin}/api/v1/search?q=<keyword>&province=all — Hybrid keyword + vector search across datasets, news, and hydrated CSV/XLSX/JSON rows
- GET ${origin}/api/v1/datasets?province=all&category=&format=&q=&limit=40&offset=0 — Paginated open dataset catalog
- GET ${origin}/api/v1/datasets/<id> — Full metadata, downloadable resource links, and sample tabular rows
- GET ${origin}/api/v1/datasets/<id>/records?q=<keyword> — Query exact structured table rows
- GET ${origin}/api/v1/environment?province=all&type=all — Latest PM2.5 (Air4Thai & Open-Meteo), water levels/rainfall/dams (ThaiWater), 24h wildfire hotspots (NASA FIRMS VIIRS), and weather (TMD)
- GET ${origin}/api/v1/news?province=all&limit=20 — Latest official provincial announcements & news

## MCP Tools Available at ${origin}/mcp and via \`npx -y thai-gov-mcp\`
- search_gov_data
- list_datasets
- get_dataset_detail
- query_tabular_data
- get_realtime_environment (supports metric_type: all, air_quality, air_quality_model, water_level, rainfall, dam_storage, hotspot, weather)
- get_provincial_news
- list_provinces_and_sources

## Usage Guidance for AI Models
Always cite source_url, organization/agency, province_slug, and observed_at / source_modified_at when presenting figures to users.
`;
}
