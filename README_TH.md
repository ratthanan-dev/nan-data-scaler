# ศูนย์ข้อมูลเปิดภาครัฐไทย (Thai Open Government Data Hub — v3.4.0 · 77 จังหวัด)

ระบบรวบรวมข้อมูลเปิดภาครัฐไทยครบทั้ง **77 จังหวัด** ไว้ในที่เดียว เพื่อให้ **AI ทุกโมเดล** (Claude, ChatGPT, Gemini, Cursor, Antigravity, n8n, Ollama) และประชาชนเรียกใช้งานได้ง่าย อัปเดตต่อเนื่อง และถาม-ตอบได้จากหน้าเว็บโดยตรง

- **ระบบจริง (Live URL):** https://thailand-gov-data.cloud.run (Cloud Run alias: https://nan-gov-data-hub-16017480817.asia-southeast1.run.app)
- **GitHub Repository:** https://github.com/ratthanan-dev/thailand-gov-data-hub
- **คู่มือภาษาอังกฤษ:** [`README.md`](./README.md)

## ภาพรวมข้อมูลล่าสุดในระบบ (v3.4.0)

| รายการ | จำนวนปัจจุบัน |
| --- | ---: |
| จังหวัดที่เปิดใช้งาน | **77 / 77 จังหวัด** (928 อำเภอ/เขต · 7,436 ตำบล/แขวง) |
| ชุดข้อมูลทั้งหมด (Datasets) | **30,644** |
| ไฟล์และตารางทรัพยากร (Resources) | **67,151** |
| แถวข้อมูลตารางที่พร้อมสืบค้น (Tabular Records) | **45,255** |
| ข่าวประกาศราชการและกฎหมาย | **2,765** |
| ค่าตรวจวัดสิ่งแวดล้อมและแผ่นดินไหวล่าสุด | **2,521** |
| แหล่งข้อมูลที่ลงทะเบียน (Data Sources) | **1,163** |

*(ตัวเลขตรวจสอบจริงจาก revision `nan-gov-data-hub-00029-zhf` เมื่อ 30 ธันวาคม 2569)*

## แหล่งข้อมูลและตัวเชื่อมต่อหลัก

- **ข้อมูลเปิดรายจังหวัด 77 จังหวัด (`server/connectors/ckan.mjs`)**: ดึงจาก `{slug}.gdcatalog.go.th` และ `data.bangkok.go.th` แบบแบ่งหน้า ตรวจการเปลี่ยนแปลงด้วย SHA-256 และแตกตารางจากไฟล์ CSV/XLSX/JSON
- **จัดซื้อจัดจ้างภาครัฐ e-GP 77 จังหวัด (`server/connectors/cgd_egp.mjs` — Phase 2)**: ข้อมูลทางการกรมบัญชีกลางงวด ต.ค. 2569 (`256910`)
  - **199,083 สัญญา** (`197,502` โครงการ) · วงเงินงบประมาณ (ตัดซ้ำ) **83,447.26 ล้านบาท** · มูลค่าสัญญารวม **79,243.25 ล้านบาท**
  - **1,094 โครงการ** `e-bidding` ที่มีผู้เสนอราคารายเดียว (`7,896.98` ล้านบาท — แสดงเป็นตัวชี้วัดระดับการแข่งขันเชิงสถิติ ไม่ใช่ข้อกล่าวหาทุจริต)
  - **32,397** สัญญาเสร็จสิ้นแล้ว และ **6,365** โครงการก่อสร้างพร้อมพิกัด GPS (แก้สลับ Lat/Lon จากไฟล์ต้นฉบับครบ `13,402/13,402` แถว)
  - แยกบทบาทไฟล์ CSV จาก **หัวคอลัมน์จริง** จึงปลอดภัยแม้หน้าเว็บกรมบัญชีกลางสลับชื่อไฟล์ สร้างทั้งหมด 5 ชุดระดับประเทศ + 154 ชุดรายจังหวัด (`77 × 2`)
- **งบประมาณแผ่นดิน พ.ศ. 2568–2570 (`server/connectors/national_budget.mjs`)**: WeVis Open Budget / สำนักงบประมาณ (ปี 2570 รวม **3,788,000 ล้านบาท** · 33 กระทรวง · 150 หน่วยรับงบ · 200 รายการสูงสุด · รายการระบุจังหวัด 77 จังหวัด)
- **จัดซื้อจัดจ้าง กทม. มาตรฐาน OCDS (`server/connectors/bma_procurement.mjs`)**: Open Contracting Partnership (Publication 158) รวม **208,218 แผนงาน**, **55,917 รหัสงบประมาณไม่ซ้ำ** (**139,887.09 ล้านบาท** ปีงบ 2566–2569), **48,383 สัญญา**, **70** สำนักและ 50 เขต, **1,103** ผู้รับจ้าง — นับครบทั้งวิธีประกาศเชิญชวน/e-bidding (**3,029**), วิธีคัดเลือก (**308**) และวิธีเฉพาะเจาะจง (**45,046**)
- **กฎหมายและรัฐสภา (`open_law.mjs`, `politigraph.mjs`)**: ราชกิจจานุเบกษาปี 2569 (**41,540** รายการ / ประเภท ก **434** ฉบับ) + กฤษฎีกาปี 2568 (**161** ฉบับ) จาก Open Law Data Thailand และข้อมูลรัฐสภา/ร่างกฎหมาย/ผลลงมติจาก WeVis Politigraph GraphQL (**916** ร่าง, **525** มติ, **1,633** บุคคล, **120** องค์กร)
- **ข้อมูล 3 ระบบศาลไทย (`constitutional_court.mjs`, `thai_courts.mjs`)**: ศาลรัฐธรรมนูญ Open Data (2541–2569: สถิติคดีรายปี, มาตรารัฐธรรมนูญ, รายนามตุลาการ, ระยะเวลาพิจารณา), ศาลยุติธรรม COJ Open Data (คดีทุจริต, ฟอกเงิน/ทรัพย์สิน, ความมั่นคง), ศาลฎีกา (คำพิพากษาสำคัญ & TSCC corpus) และศาลปกครอง (อุทาหรณ์คดีปกครอง & สิ่งพิมพ์จาก ACL Library)
- **สถิติท่องเที่ยว 77 จังหวัด (`server/connectors/mots_tourism.mjs`)**: กระทรวงการท่องเที่ยวและกีฬา (2562–ก.ย. 2569) รวม 78 ชุดข้อมูล
- **ธรรมาภิบาลและการตรวจสอบ (`server/connectors/oversight.mjs`)**: รายงานตรวจสอบ/บัญชีหน่วยรับตรวจ สตง. และรายการติดตามสาธารณะ ป.ป.ช. ครบทั้ง 77 จังหวัด
- **สิ่งแวดล้อม ภัยพิบัติ เมือง และพิกัด (`environment.mjs`, `earthquakes.mjs`, `traffy.mjs`, `thai_geo.mjs`, `news.mjs`)**: Air4Thai PM2.5/AQI, Open-Meteo, ThaiWater/เขื่อน/น้ำฝน, TMD WeatherToday V2, จุดความร้อนไฟป่า NASA FIRMS 24 ชม., แผ่นดินไหว TMD เรียลไทม์, Traffy Fondue (กทม./ภูเก็ต/หาดใหญ่–สงขลา + สถิติ 77 จังหวัด), รหัส DOPA 928 อำเภอ/เขต และข่าวประกาศราชการ RSS

## ช่องทางเชื่อมต่อและ API

- **Web Dashboard & Ask AI (`/`)**: ค้นหาชุดข้อมูล ตัวกรองหมวดหมู่แบบดรอปดาวน์ การ์ดคลิกได้ทั้งใบ พร้อมผู้ช่วย AI (`POST /api/v1/ask` สลับคีย์ Gemini + Groq อัตโนมัติ และมีโหมดสรุปจากฐานข้อมูลจริงสำรอง)
- **Remote MCP Server (`/mcp`)**: Streamable HTTP (compact token-safe JSON) พร้อม **8 Tools** (`search_gov_data`, `list_datasets`, `get_dataset_detail`, `query_tabular_data`, `get_realtime_environment`, `get_provincial_news`, `list_provinces_and_sources`, `ask_gov_data`) และ **7 Resources** (`govdata://provinces`, `govdata://thailand/summary`, `govdata://thailand/environment`, `govdata://nan/summary`, `govdata://nan/environment` พร้อม alias `govdata://north/summary`, `govdata://north/environment`) หรือใช้งานผ่าน npm: `npx -y thai-gov-mcp`
- **REST API v1 & Docs**: `/api/v1/*` (`health`, `stats`, `provinces`, `sources`, `datasets`, `datasets/:id`, `datasets/:id/records`, `search`, `environment`, `news`, `sync/runs`, `POST /ask`, `POST /sync/trigger` ป้องกันด้วย `X-Sync-Secret` หรือ Admin allowlist ผ่าน `SYNC_ADMIN_UIDS`/`SYNC_ADMIN_EMAILS`), `/openapi.json`, `/docs` (Swagger UI), `/llms.txt`, `/robots.txt`, `/sitemap.xml`, `/opensearch.xml`
- **CLI & Python SDK**: `cli/govdata.mjs`, `cli/mcp-stdio.mjs`, และ Zero-dependency Python SDK (`sdk/python/thai_gov_data`)

## ชุดข้อมูลสำคัญ (Dataset IDs)

- **CGD e-GP 77 จังหวัด**: `bangkok:egp:provinces_summary`, `bangkok:egp:top_agencies`, `bangkok:egp:top_contractors`, `bangkok:egp:national_top_contracts`, `bangkok:egp:single_bidder_ebidding`, `<slug>:egp:top_contracts`, `<slug>:egp:agencies_and_contractors`
- **งบแผ่นดิน 2568–2570 (WeVis)**: `bangkok:wevis:budget_2570_ministries`, `bangkok:wevis:budget_2570_agencies`, `bangkok:wevis:budget_2570_top_items`, `bangkok:wevis:budget_2570_provinces`
- **จัดซื้อจัดจ้าง กทม. (OCDS)**: `bangkok:ocp:bma_procurement_agencies`, `bangkok:ocp:bma_procurement_top_suppliers`, `bangkok:ocp:bma_procurement_contracts`
- **กฎหมายและรัฐสภา**: `bangkok:openlaw:ratchakitcha_2026_laws`, `bangkok:openlaw:ratchakitcha_latest`, `bangkok:openlaw:krisdika_2025_laws`, `bangkok:politigraph:bills`, `bangkok:politigraph:vote_events`, `bangkok:politigraph:organizations`
- **3 ระบบศาลไทย**: `bangkok:ccourt:yearly_case_stats`, `bangkok:ccourt:constitution_sections`, `bangkok:ccourt:justices`, `bangkok:coj:corruption_cases`, `bangkok:coj:money_laundering_and_assets`, `bangkok:supreme_court:landmark_decisions`, `bangkok:supreme_court:criminal_corpus_tscc`, `bangkok:admincourt:case_lessons`, `bangkok:admincourt:publications`
- **ท่องเที่ยว MOTS / DOPA / แผ่นดินไหว / Traffy**: `bangkok:mots:tourism_77_provinces_summary`, `<slug>:mots:tourism_monthly`, `<slug>:ref:dopa_districts_<code>`, `bangkok:tmd:earthquakes_latest`, `bangkok:traffy:national_province_stats`, `{bangkok|phuket|songkhla}:traffy:live_reports`

## โครงสร้างโปรเจกต์

```text
├── sql/migrations/              # PostgreSQL + pgvector + pg_trgm + RLS + Hybrid Search
├── server/
│   ├── index.mjs                # Express 5 REST API v1 + /mcp + /docs + /llms.txt + SSR SEO + Static SPA
│   ├── mcp.mjs                  # Remote MCP Server (v3.4.0: 8 tools, 7 resources)
│   ├── openapi.mjs              # OpenAPI 3.1 + Swagger UI + llms.txt
│   ├── seo.mjs                  # SSR SEO metadata, Schema.org JSON-LD, Sitemaps, robots.txt, OpenSearch
│   ├── connectors/              # Provinces (77), CKAN, CGD e-GP, Budget, BMA OCDS, Law, Parliament, 3 Court Systems, MOTS, Oversight, Env, Earthquakes, Traffy, Geo, News
│   └── lib/                     # db.mjs, ai_assistant.mjs (facade), ai/, mcp_shared.mjs, embeddings.mjs, http.mjs, sync_auth.mjs
├── tests/                       # ชุดทดสอบอัตโนมัติ offline & contract tests (`npm test`)
├── scripts/
│   ├── sync.mjs                 # Incremental sync pipeline
│   ├── import-egp-csv.mjs       # ตัวนำเข้าไฟล์ CGD e-GP Batch CSV/ZIP (รองรับ --dry-run)
│   └── sync-dga-local.mjs       # CLI เรียก DGA API จากเครือข่ายในไทย (จำกัดโควตาไม่เกิน 950/1,000 ครั้ง/วัน)
├── packages/thai-gov-mcp/       # แพ็กเกจ npm stdio MCP (`npx -y thai-gov-mcp`, ใช้ lib/mcp_shared.mjs ร่วมกัน)
├── web/                         # React + Vite Dashboard (src/components/* แยกตามแท็บ/Drawer) & Ask AI
├── cli/                         # Node CLI & stdio MCP bridge
├── sdk/python/                  # Zero-dependency Python SDK
└── .github/workflows/           # Auto-sync ทุก 6 ชม. และ workflow เผยแพร่ npm
```

## คำสั่งใช้งานหลัก

```bash
# 1. ติดตั้งแพ็กเกจ
npm install

# 2. ซิงก์ข้อมูลระดับประเทศ Phase 1 (งบแผ่นดิน / กทม. OCDS / กฎหมาย / รัฐสภา / ท่องเที่ยว 77 จังหวัด)
npm run sync -- --province all --source phase1

# 3. นำเข้าไฟล์ CGD e-GP รายเดือน (CSV คั่นด้วย | หรือ ZIP) — แยกออกจาก --source all เพื่อให้ CI ไม่ติด error
npm run import:egp -- --dir /path/to/egp_csvs --dry-run
npm run import:egp -- --dir /path/to/egp_csvs

# 4. เรียก DGA opend.data.go.th จากเครื่องในไทย (อ่านคีย์จาก env เท่านั้น ไม่ฝังใน Git)
export DGA_API_KEY="YOUR_DGA_API_KEY"
node scripts/sync-dga-local.mjs --mode test

# 5. รันชุดทดสอบ, ตรวจสอบ Type, Build และรันเซิร์ฟเวอร์
npm test
npm run typecheck && npm run build
npm start
```

## ตัวแปรสภาพแวดล้อมสำคัญ (Environment Variables)

- `SYNC_API_SECRET` — คีย์ลับสำหรับ header `X-Sync-Secret` ของ `POST /api/v1/sync/trigger`
- `SYNC_ADMIN_UIDS` — รายการ Firebase UID (คั่นด้วย `,`) ที่อนุญาตให้เรียก `POST /api/v1/sync/trigger` ผ่าน Bearer token
- `SYNC_ADMIN_EMAILS` — รายการอีเมลแอดมินที่ยืนยันตัวตนแล้ว (`emailVerified = true`, คั่นด้วย `,`) สำหรับเรียก `POST /api/v1/sync/trigger`
- `DISABLE_REMOTE_EMBEDDINGS` — ตั้งเป็น `1` เพื่อบังคับใช้ local Thai/English hash embeddings

## อัปเดตอัตโนมัติ

GitHub Actions (`.github/workflows/sync-gov-data.yml`) รันอัตโนมัติทุก **6 ชั่วโมง** ครอบคลุมทั้ง 77 จังหวัด (`source=all`) และเผยแพร่ snapshot เป็นไฟล์ `thai-gov-snapshots-latest.tar.gz` ผ่าน **GitHub Actions Artifacts** (เก็บ 14 วัน) และ **rolling GitHub Release (`snapshots-latest`)** แทนการ commit ลง Git history ส่วนการนำเข้าไฟล์ Batch CSV ของกรมบัญชีกลาง (`--source egp`) แยกเป็นคำสั่ง opt-in เพื่อไม่ให้กระทบงานอัปเดตอัตโนมัติใน CI และห้ามคอมมิทไฟล์ CSV ดิบหรือ API Key ลงใน Git (ตั้งค่า ignore ไว้ใน `.gitignore` แล้ว)

และ `.github/workflows/ci.yml` จะรัน `npm test`, `npm run typecheck` และ `npm run build` อัตโนมัติทุกครั้งที่มี push หรือ pull request เข้า `master`
