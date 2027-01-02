export function buildOpenApiSpec(origin = 'http://localhost:8080') {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Thai Open Government Data Hub API',
      version: '3.5.0',
      description:
        'ศูนย์รวมข้อมูลเปิดภาครัฐไทย (ครบ 77 จังหวัด / 928 อำเภอ DOPA + งบประมาณแผ่นดิน 2568–2570 WeVis + จัดซื้อจัดจ้าง กทม. OCDS + ราชกิจจานุเบกษา 2569/กฤษฎีกา 2568 + รัฐสภา Politigraph + ครบ 3 ระบบศาลไทย: ศาลรัฐธรรมนูญ / ศาลยุติธรรม COJ / ศาลฎีกา / ศาลปกครอง + สถิติท่องเที่ยว 77 จังหวัด MOTS + แผ่นดินไหว TMD + Traffy Fondue) รองรับ REST API, OpenAPI 3.1, Remote MCP (`/mcp`) และ `npx -y thai-gov-mcp`.',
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
            { name: 'hybrid', in: 'query', schema: { type: 'boolean', default: false }, description: 'เปิดใช้ Hybrid RRF + pgvector + ขยายคำพ้องภาษาไทย' },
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
          summary: 'ข้อมูลสิ่งแวดล้อมล่าสุด (PM2.5, อากาศ, ระดับน้ำ, ปริมาณฝน, เขื่อนหลัก, จุดความร้อนไฟป่า, แผ่นดินไหว TMD)',
          parameters: [
            { name: 'province', in: 'query', schema: { type: 'string', default: 'all' } },
            {
              name: 'type',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['all', 'air_quality', 'air_quality_model', 'water_level', 'rainfall', 'dam_storage', 'hotspot', 'weather', 'earthquake'],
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
      '/api/v1/analytics/map': {
        get: {
          operationId: 'getAnalyticsMapData',
          summary: 'ข้อมูลแผนที่ Interactive 77 จังหวัด (สรุป e-GP, ท่องเที่ยว, งบประมาณ 2570, Traffy, พิกัดก่อสร้าง GPS และแผ่นดินไหว TMD)',
          parameters: [{ name: 'province', in: 'query', schema: { type: 'string', default: 'all' } }],
          responses: { '200': { description: 'ข้อมูลรวมสำหรับแผนที่ 77 จังหวัด' } },
        },
      },
      '/api/v1/analytics/charts': {
        get: {
          operationId: 'getAnalyticsChartsData',
          summary: 'ข้อมูลกราฟแนวโน้มท่องเที่ยวรายเดือน (MOTS) และสัดส่วนงบประมาณ 2570 รายกระทรวง (WeVis)',
          parameters: [{ name: 'province', in: 'query', schema: { type: 'string', default: 'chiangmai' } }],
          responses: { '200': { description: 'ข้อมูลอนุกรมเวลาและสัดส่วนงบประมาณ' } },
        },
      },
      '/api/v1/analytics/compare': {
        get: {
          operationId: 'getAnalyticsCompareData',
          summary: 'เปรียบเทียบตัวชี้วัด 2–5 จังหวัดเคียงข้างกัน (PM2.5, ไฟป่า, เขื่อน, e-GP, งบฯ 2570, ท่องเที่ยว, Traffy)',
          parameters: [
            { name: 'provinces', in: 'query', required: true, schema: { type: 'string' }, description: 'เช่น bangkok,chiangmai,phuket (2–5 จังหวัด)' },
          ],
          responses: { '200': { description: 'ข้อมูลเปรียบเทียบรายจังหวัด' }, '400': { description: 'จำนวนจังหวัดไม่ถูกต้อง' } },
        },
      },
      '/api/v1/ask/stream': {
        post: {
          operationId: 'askGovDataAiStream',
          summary: 'ถาม AI ข้อมูลเปิดภาครัฐแบบ SSE Streaming (ส่ง status, meta, delta, done)',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['message'],
                  properties: {
                    message: { type: 'string', maxLength: 800 },
                    province: { type: 'string', default: 'all' },
                    history: { type: 'array', items: { type: 'object' } },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'text/event-stream (status, meta, delta, done)' }, '400': { description: 'คำถามว่างหรือยาวเกินกำหนด' }, '429': { description: 'เรียกใช้งานถี่เกินกำหนด' } },
        },
      },
      '/api/v1/entities/search': {
        get: {
          operationId: 'searchEntities',
          summary: 'ค้นหา Entity ข้ามหน่วยงาน (จังหวัด / หน่วยงานรัฐ / ผู้รับเหมา)',
          parameters: [
            { name: 'q', in: 'query', schema: { type: 'string' } },
            { name: 'type', in: 'query', schema: { type: 'string', enum: ['all', 'province', 'agency', 'contractor'], default: 'all' } },
            { name: 'province', in: 'query', schema: { type: 'string', default: 'all' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
          ],
          responses: { '200': { description: 'รายการ Entity ที่ตรงกับคำค้น' } },
        },
      },
      '/api/v1/entities/profile': {
        get: {
          operationId: 'getEntityProfile',
          summary: 'ดึงโปรไฟล์เชื่อมโยงข้ามชุดข้อมูล (e-GP + งบปี 2570 + กทม. OCDS + DBD + DOPA + สตง./ป.ป.ช. + ศาล + กฎหมาย)',
          parameters: [
            { name: 'q', in: 'query', required: true, schema: { type: 'string' } },
            { name: 'type', in: 'query', schema: { type: 'string', enum: ['auto', 'province', 'agency', 'contractor'], default: 'auto' } },
            { name: 'tax_id', in: 'query', schema: { type: 'string' } },
            { name: 'province', in: 'query', schema: { type: 'string', default: 'all' } },
          ],
          responses: { '200': { description: 'โปรไฟล์ Entity เชื่อมโยงข้ามหน่วยงาน' }, '404': { description: 'ไม่พบ Entity' } },
        },
      },
      '/api/v1/analytics/aggregate': {
        post: {
          operationId: 'aggregateTabularData',
          summary: 'คำนวณยอดรวม ค่าเฉลี่ย และจัดอันดับกลุ่มจากตารางใหญ่ทั้งชุดแบบแม่นยำฝั่งเซิร์ฟเวอร์',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['dataset_id'],
                  properties: {
                    dataset_id: { type: 'string' },
                    province: { type: 'string', default: 'all' },
                    query: { type: 'string' },
                    group_by: { type: 'string' },
                    metric_field: { type: 'string' },
                    agg: { type: 'string', enum: ['sum', 'avg', 'min', 'max', 'count', 'distinct_count'], default: 'sum' },
                    sort_order: { type: 'string', enum: ['desc', 'asc'], default: 'desc' },
                    limit: { type: 'integer', default: 20 },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'ผลรวม/ค่าเฉลี่ย/การจัดอันดับรายกลุ่ม' } },
        },
      },
      '/api/v1/analytics/compare-provinces': {
        get: {
          operationId: 'compareProvinces',
          summary: 'เปรียบเทียบหลายจังหวัดข้ามทุกชุดข้อมูลพร้อมค่าต่อหัวประชากร',
          parameters: [
            { name: 'provinces', in: 'query', schema: { type: 'string' } },
            { name: 'region', in: 'query', schema: { type: 'string' } },
            { name: 'metrics', in: 'query', schema: { type: 'string' } },
            { name: 'sort_by', in: 'query', schema: { type: 'string', default: 'egp_contract_m' } },
            { name: 'sort_order', in: 'query', schema: { type: 'string', enum: ['desc', 'asc'], default: 'desc' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 15 } },
          ],
          responses: { '200': { description: 'ตารางเปรียบเทียบจังหวัดพร้อมค่าต่อหัวประชากร' } },
        },
      },
      '/api/v1/observability/health': {
        get: {
          operationId: 'getObservabilityHealth',
          summary: 'ตรวจสอบสุขภาพ connector การล้มเหลวติดต่อกัน และความสดใหม่ของข้อมูล',
          responses: { '200': { description: 'สถานะสุขภาพ connector' } },
        },
      },
      '/api/v1/admin/submissions': {
        get: {
          operationId: 'listAdminSubmissions',
          summary: 'ดูรายการ source_submissions ทั้งหมดสำหรับผู้ดูแลระบบ (ต้องยืนยันสิทธิ์ Admin)',
          responses: { '200': { description: 'รายการคำขอเพิ่มแหล่งข้อมูล' }, '401': { description: 'Unauthorized' }, '403': { description: 'Forbidden' } },
        },
      },
      '/api/v1/ask': {
        post: {
          operationId: 'askGovDataAi',
          summary: 'ถามคำถามภาษาไทยเกี่ยวกับข้อมูลภาครัฐพร้อมแหล่งอ้างอิงจริง (RAG)',
          description: 'รองรับคำถามเรื่องฝุ่น PM2.5, จุดความร้อนไฟป่า, แผ่นดินไหว TMD, เขื่อน, ระดับน้ำ, ฝน, อากาศ, Traffy Fondue 77 จังหวัดและหัวเมืองหลัก (กทม./ภูเก็ต/หาดใหญ่–สงขลา), รายชื่อ 928 อำเภอ/เขต DOPA, ข่าวราชการ, งบประมาณ/เศรษฐกิจ, รายงานตรวจสอบ สตง., ข้อมูลติดตาม ป.ป.ช. และชุดข้อมูลเปิด/ตาราง CSV/XLSX/JSON',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['message'],
                  properties: {
                    message: { type: 'string', maxLength: 800, description: 'คำถามภาษาไทยหรืออังกฤษ' },
                    province: { type: 'string', default: 'all', description: 'slug จังหวัดที่เลือกไว้ หรือ all' },
                    history: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          role: { type: 'string', enum: ['user', 'assistant'] },
                          content: { type: 'string' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'คำตอบพร้อมแหล่งอ้างอิง (citations) และคำถามแนะนำต่อยอด (follow_ups)' },
            '400': { description: 'คำถามว่างหรือยาวเกินกำหนด' },
            '429': { description: 'เรียกใช้งานถี่เกินกำหนด' },
          },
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
  <title>API Docs — ศูนย์ข้อมูลเปิดภาครัฐไทย (ครบ 77 จังหวัด)</title>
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
    <strong>ศูนย์ข้อมูลเปิดภาครัฐไทย · OpenAPI 3.1 (v3.5.0 · 77 จังหวัด / Entity Linking / Agentic AI + Aggregation MCP / DOPA / DBD / HDC / MOE / ThaiRSC / Observability)</strong>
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
  return `# Thai Open Government Data Hub — v3.5.0 (Cross-Dataset Entity Linking, Agentic AI, Aggregation MCP, DOPA/DBD/HDC/MOE/Road Safety, Observability)

> Unified, auto-updating Thai government open data hub covering all 77 provinces (928 DOPA districts, 7,436 subdistricts), CGD e-GP 77-province procurement (Oct 2569: 199,083 contracts, 79,243.25M THB, corrected construction GPS, single-bidder stats), WeVis National Budget FY 2568–2570, BMA OCDS Procurement (~208k plans), Open Law Data Thailand (2026 Royal Gazette + 2025 Krisdika), WeVis Politigraph Parliament GraphQL API, MOTS 77-province tourism statistics (2019–2026), real-time TMD earthquakes, and Traffy Fondue.

## Active Provinces (77/77 Live)
### Upper North (9)
- nan (น่าน, 55), chiangmai (เชียงใหม่, 50), chiangrai (เชียงราย, 57), lampang (ลำปาง, 52), lamphun (ลำพูน, 51), phrae (แพร่, 54), phayao (พะเยา, 56), maehongson (แม่ฮ่องสอน, 58), uttaradit (อุตรดิตถ์, 53)

### Lower North (8)
- phitsanulok (พิษณุโลก, 65), sukhothai (สุโขทัย, 64), tak (ตาก, 63), phetchabun (เพชรบูรณ์, 67), nakhonsawan (นครสวรรค์, 60), kamphaengphet (กำแพงเพชร, 62), phichit (พิจิตร, 66), uthaithani (อุทัยธานี, 61)

### Central Thailand & Metro (19)
- bangkok (กรุงเทพมหานคร, 10) — hosts national Phase 1 & 2 datasets (CGD e-GP 77-province summary, WeVis Budget, BMA OCDS Procurement, Royal Gazette/Krisdika, Politigraph Parliament, MOTS 77-province tourism summary), 50 DOPA districts, live Traffy Fondue, 77-province Traffy stats, real-time TMD earthquakes, Air4Thai PM2.5, ThaiWater, TMD, NASA FIRMS, and official news
- samutprakan (สมุทรปราการ, 11), nonthaburi (นนทบุรี, 12), pathumthani (ปทุมธานี, 13), ayutthaya (พระนครศรีอยุธยา, 14), angthong (อ่างทอง, 15), lopburi (ลพบุรี, 16), singburi (สิงห์บุรี, 17), chainat (ชัยนาท, 18), saraburi (สระบุรี, 19), nakhonnayok (นครนายก, 26), ratchaburi (ราชบุรี, 70), kanchanaburi (กาญจนบุรี, 71), suphanburi (สุพรรณบุรี, 72), nakhonpathom (นครปฐม, 73), samutsakhon (สมุทรสาคร, 74), samutsongkhram (สมุทรสงคราม, 75), phetchaburi (เพชรบุรี, 76), prachuapkhirikhan (ประจวบคีรีขันธ์, 77)

### Northeastern Thailand / Isan (20)
- nakhonratchasima (นครราชสีมา, 30), buriram (บุรีรัมย์, 31), surin (สุรินทร์, 32), sisaket (ศรีสะเกษ, 33), ubonratchathani (อุบลราชธานี, 34), yasothon (ยโสธร, 35), chaiyaphum (ชัยภูมิ, 36), amnatcharoen (อำนาจเจริญ, 37), buengkan (บึงกาฬ, 38), nongbualamphu (หนองบัวลำภู, 39), khonkaen (ขอนแก่น, 40), udonthani (อุดรธานี, 41), loei (เลย, 42), nongkhai (หนองคาย, 43), mahasarakham (มหาสารคาม, 44), roiet (ร้อยเอ็ด, 45), kalasin (กาฬสินธุ์, 46), sakonnakhon (สกลนคร, 47), nakhonphanom (นครพนม, 48), mukdahan (มุกดาหาร, 49)

### Eastern Thailand (7)
- chonburi (ชลบุรี, 20), rayong (ระยอง, 21), chanthaburi (จันทบุรี, 22), trat (ตราด, 23), chachoengsao (ฉะเชิงเทรา, 24), prachinburi (ปราจีนบุรี, 25), sakaeo (สระแก้ว, 27)

### Southern Thailand (14)
- nakhonsithammarat (นครศรีธรรมราช, 80), krabi (กระบี่, 81), phangnga (พังงา, 82), phuket (ภูเก็ต, 83 — includes live Traffy Fondue), suratthani (สุราษฎร์ธานี, 84), ranong (ระนอง, 85), chumphon (ชุมพร, 86), songkhla (สงขลา, 90 — includes Hat Yai–Songkhla live Traffy Fondue), satun (สตูล, 91), trang (ตรัง, 92), phatthalung (พัทลุง, 93), pattani (ปัตตานี, 94), yala (ยะลา, 95), narathiwat (นราธิวาส, 96)

## AI Agent Integration Endpoints
- Remote MCP Server (Streamable HTTP, compact token-safe JSON): ${origin}/mcp
- Local stdio MCP package (npm): npx -y thai-gov-mcp
- OpenAPI 3.1 Specification: ${origin}/openapi.json
- Interactive Swagger Docs: ${origin}/docs
- Base REST API v1 (gzip-enabled): ${origin}/api/v1

## Key Endpoints
- GET ${origin}/api/v1/stats?province=all — Summary counts across all 77 provinces (or pass specific slug)
- GET ${origin}/api/v1/search?q=<keyword>&province=all — Fast indexed multi-word + local vector hybrid search across datasets, news, and hydrated CSV/XLSX/JSON rows
- GET ${origin}/api/v1/datasets?province=all&category=&format=&q=&limit=40&offset=0 — Paginated open dataset catalog (categories include: agriculture, environment, health, demographics, tourism, economy, education, infrastructure, law, general)
- GET ${origin}/api/v1/datasets/<id> — Full metadata, downloadable resource links, and sample tabular rows
- GET ${origin}/api/v1/datasets/<id>/records?q=<keyword> — Query exact structured table rows:
  - CGD e-GP 77-Province Procurement & Multi-Month Time-Series: bangkok:egp:provinces_summary, bangkok:egp:monthly_timeseries, bangkok:egp:provinces_monthly_timeseries, bangkok:egp:top_agencies, bangkok:egp:top_contractors, bangkok:egp:national_top_contracts, bangkok:egp:single_bidder_ebidding, <slug>:egp:top_contracts, <slug>:egp:agencies_and_contractors
  - DOPA Population (77 provinces + districts/subdistricts): bangkok:dopa:population_provinces_77, <slug>:dopa:population_districts
  - DBD Open Data Juristic Persons (linked to e-GP contractors): bangkok:dbd:egp_contractors_registry
  - MOPH HDC Public Health Indicators: bangkok:moph:hdc_provinces_summary
  - MOE Education Statistics: bangkok:moe:education_provinces_77, bangkok:moe:students_by_grade, bangkok:moe:schools_by_agency
  - DDC / ThaiRSC 3-Base Road Accidents: bangkok:ddc:road_accidents_provinces_77, bangkok:ddc:road_accident_rates_yearly
  - National Budget FY 2568–2570 (WeVis): bangkok:wevis:budget_2570_ministries, bangkok:wevis:budget_2570_agencies, bangkok:wevis:budget_2570_top_items, bangkok:wevis:budget_2570_provinces
  - BMA OCDS Procurement (OCP 158): bangkok:ocp:bma_procurement_agencies, bangkok:ocp:bma_procurement_top_suppliers, bangkok:ocp:bma_procurement_contracts
  - Royal Gazette & Krisdika (Open Law Data Thailand): bangkok:openlaw:ratchakitcha_2026_laws, bangkok:openlaw:ratchakitcha_latest, bangkok:openlaw:krisdika_2025_laws
  - Thai Parliament (WeVis Politigraph): bangkok:politigraph:bills, bangkok:politigraph:vote_events, bangkok:politigraph:organizations
  - Constitutional Court Open Data (2541–2569): bangkok:ccourt:yearly_case_stats, bangkok:ccourt:constitution_sections, bangkok:ccourt:justices, bangkok:ccourt:case_duration, bangkok:ccourt:catalog_links
  - Courts of Justice / COJ Open Data: bangkok:coj:corruption_cases, bangkok:coj:money_laundering_and_assets, bangkok:coj:security_and_terrorism
  - Supreme Court Open Datasets: bangkok:supreme_court:landmark_decisions (502 rulings 2489–2569, CC BY 4.0), bangkok:supreme_court:criminal_corpus_tscc
  - Administrative Courts (ACL Library): bangkok:admincourt:case_lessons, bangkok:admincourt:publications
  - MOTS Tourism Statistics (2019–2026): bangkok:mots:tourism_77_provinces_summary, <slug>:mots:tourism_monthly (e.g. chiangmai:mots:tourism_monthly)
  - DOPA 928 districts: <slug>:ref:dopa_districts_<code> (e.g. chiangmai:ref:dopa_districts_50, nan:ref:dopa_districts_55, bangkok:ref:dopa_districts_50)
  - Real-time TMD earthquakes (80 latest): bangkok:tmd:earthquakes_latest
  - Traffy Fondue 77-province stats: bangkok:traffy:national_province_stats
  - Traffy Fondue live city feeds: bangkok:traffy:live_reports, phuket:traffy:live_reports, songkhla:traffy:live_reports
- GET ${origin}/api/v1/environment?province=all&type=all — Live PM2.5, AQI, water levels, rainfall, major dams, NASA FIRMS hotspots, weather, and TMD earthquakes (use type=earthquake for seismic events)
- GET ${origin}/api/v1/news?province=all&limit=20 — Latest official provincial announcements, Royal Gazette Category ก laws & news
- POST ${origin}/api/v1/ask — Grounded Thai Q&A (RAG) with real-time citations and follow-up suggestions ({ "message": "...", "province": "all" })

## MCP Tools Available (11 Tools, Compact Token-Safe Defaults) at ${origin}/mcp and via \`npx -y thai-gov-mcp\`
- search_gov_data
- list_datasets
- get_dataset_detail (default sample_limit=8, strips raw_metadata)
- query_tabular_data
- aggregate_tabular_data (exact server-side sum/avg/min/max/count/distinct_count & group_by beyond 100 rows)
- compare_provinces (cross-province comparison with per-capita budget, e-GP, tourism, and road fatalities)
- get_entity_profile (cross-dataset profile for contractor / agency / province including DBD capital lookup)
- get_realtime_environment (supports metric_type: all, air_quality, air_quality_model, water_level, rainfall, dam_storage, hotspot, weather, earthquake; default limit=25 with summary_by_type)
- get_provincial_news
- list_provinces_and_sources (default returns 77 provinces grouped by region + sources_summary; set include_all_sources=true for first 100 sources or specify province)
- ask_gov_data (grounded Thai/English RAG Q&A with citations)

## MCP Resources
- govdata://provinces
- govdata://thailand/summary
- govdata://thailand/environment (compact snapshot, 60 readings + summary_by_type)
- govdata://nan/summary
- govdata://nan/environment
- Backward-compatible aliases: govdata://north/summary, govdata://north/environment

## Usage Guidance for AI Models
Always cite source_url, organization/agency, province_slug, and observed_at / source_modified_at when presenting figures to users.
`;
}
