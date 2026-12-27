# ศูนย์ข้อมูลเปิดภาครัฐจังหวัดน่าน (Thai Open Government Data Hub — Nan Pilot)

ระบบรวบรวมข้อมูลเปิดภาครัฐจังหวัดน่านไว้ในที่เดียว เพื่อให้ **AI ทุกโมเดล** (Claude, ChatGPT, Gemini, Cursor, Antigravity, n8n, Ollama) เรียกใช้งานได้ง่าย อัปเดตต่อเนื่อง และออกแบบพร้อมขยายสู่ทั้ง 77 จังหวัดของประเทศไทย

## ความสามารถหลัก

- **ฐานข้อมูลเดียวครบจบ**: PostgreSQL + `pgvector` + `pg_trgm` (ผ่าน Firebase SQL Connect) เก็บทั้งบัญชีชุดข้อมูล ตารางข้อมูลที่แตกไฟล์แล้ว ค่าตรวจวัดสิ่งแวดล้อม ข่าวประกาศราชการ และประวัติซิงก์
- **เชื่อมต่อ AI ได้ทุกช่องทาง**:
  - **Remote MCP Server**: `POST /mcp` (Streamable HTTP พร้อม 7 Tools และ 3 Resources)
  - **REST API v1 + OpenAPI 3.1**: `/api/v1/*`, `/openapi.json`, `/docs` (Swagger UI), `/llms.txt`
  - **Web Dashboard & Interactive Playground**: `/`
  - **CLI & Local stdio MCP Bridge**: `cli/govdata.mjs`, `cli/mcp-stdio.mjs`
  - **Zero-dependency Python SDK**: `sdk/python/thai_gov_data` (พร้อม `as_openai_tools()` / `as_gemini_tools()`)
- **แหล่งข้อมูลจริงของจังหวัดน่าน (นำร่อง)**:
  1. `nan.gdcatalog.go.th` (CKAN API แบบแบ่งหน้า + ตรวจจับการเปลี่ยนแปลงด้วย SHA-256)
  2. ตารางอ้างอิง 15 อำเภอจังหวัดน่าน (รหัสกรมการปกครอง DOPA `5501`–`5515` และพิกัด)
  3. Air4Thai (กรมควบคุมมลพิษ — ฝุ่น PM2.5 / AQI สถานีจังหวัดน่าน)
  4. Open-Meteo Air Quality (ค่าดัชนีคุณภาพอากาศเสริม)
  5. ThaiWater / สสน. (ระดับน้ำท่าและฝนสะสม 24 ชม. สถานีในจังหวัดน่าน)
  6. กรมอุตุนิยมวิทยา TMD WeatherToday V2 (อุณหภูมิ ความชื้น ความกดอากาศ 4 สถานีน่าน)
  7. ข่าวประกาศและภารกิจราชการจังหวัดน่าน (Google News Thai RSS)
- **อัปเดตอัตโนมัติ**: GitHub Actions (`.github/workflows/sync-gov-data.yml`) รันทุก 6 ชั่วโมง

## โครงสร้างโปรเจกต์

```text
├── sql/migrations/          # PostgreSQL + pgvector + RLS + Hybrid Search RPC
├── server/
│   ├── index.mjs            # Express 5 REST API v1 + /mcp + /docs + Static SPA
│   ├── mcp.mjs              # Remote MCP Server (7 tools, 3 resources)
│   ├── openapi.mjs          # OpenAPI 3.1 + Swagger UI + llms.txt
│   ├── connectors/          # Provinces, CKAN, Environment, News, DOPA Geo
│   └── lib/                 # DB client (firebase/sql + PostgREST), Embeddings, HTTP
├── scripts/sync.mjs         # Incremental sync pipeline
├── web/                     # React + Vite + Vanilla CSS Dashboard
├── cli/                     # Node CLI & stdio MCP bridge
├── sdk/python/              # Zero-dependency Python SDK
└── .github/workflows/       # Auto-sync GitHub Actions workflow
```

## คำสั่งใช้งานหลัก

```bash
# 1. ติดตั้งแพ็กเกจ
npm install

# 2. ซิงก์ข้อมูลจังหวัดน่านจริงเข้าสู่ PostgreSQL
npm run sync -- --province nan --export-snapshot

# 3. ตรวจสอบ Type และ Build หน้าเว็บ
npm run typecheck
npm run build

# 4. รันเซิร์ฟเวอร์
npm start
```

## การเพิ่มจังหวัดใหม่ (ขยายระดับประเทศ)

เพิ่มรายการจังหวัดใน `server/connectors/provinces.mjs` แล้วตั้งค่า `is_active: true` จากนั้นรัน:

```bash
npm run sync -- --province chiangmai
```
