# thai-gov-mcp

Open-source **Model Context Protocol (MCP)** server for the **Thai Open Government Data Hub** — covering **all 77 provinces of Thailand (928 districts)** with CGD e-GP procurement, National Budget FY 2568–2570, BMA OCDS, Royal Gazette/Krisdika, Parliament (Politigraph), **3 Thai court systems** (Constitutional Court, Courts of Justice COJ / Supreme Court, Administrative Courts), MOTS Tourism, SAO/NACC oversight, Traffy Fondue, PM2.5, rivers, dams, earthquakes, NASA FIRMS hotspots, official news, and grounded Thai RAG Q&A.

แพ็กเกจ MCP โอเพนซอร์สสำหรับให้ AI Client ทุกตัว (Claude Desktop, Cursor, VS Code, Windsurf, Antigravity) เรียกค้นข้อมูลเปิดภาครัฐไทยครบทั้ง 77 จังหวัด แบบประหยัด token (`compact JSON` + สรุปอัตโนมัติ) พร้อมเครื่องมือถามตอบ AI (`ask_gov_data`)

## Quick Start (Claude Desktop / Cursor / VS Code)

Add to your MCP config file (e.g. `claude_desktop_config.json` or `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "thai-gov-data": {
      "command": "npx",
      "args": ["-y", "thai-gov-mcp"]
    }
  }
}
```

Or connect directly via **Remote Streamable HTTP MCP** without installing anything:

```json
{
  "mcpServers": {
    "thai-gov-data": {
      "url": "https://thailand-gov-data.cloud.run/mcp"
    }
  }
}
```

## CLI Options

```bash
npx -y thai-gov-mcp --self-test     # ตรวจสอบการเชื่อมต่อ API และแสดงสถิติรวม
npx -y thai-gov-mcp --url <URL>     # กำหนด URL ของ Hub เอง
npx -y thai-gov-mcp --version       # แสดงเวอร์ชัน
npx -y thai-gov-mcp --help          # แสดงวิธีใช้งาน
```

## Environment Variables

- `GOVDATA_API_URL` — Custom Hub base URL (default: `https://thailand-gov-data.cloud.run`)

## Available Tools (8 Tools)

1. `search_gov_data` — ค้นหาแบบ Hybrid (คำสำคัญหลายคำ + Local Vector Boost) ข้ามชุดข้อมูล ข่าว และแถวตาราง (CSV/XLSX/JSON)
2. `list_datasets` — ดูรายการชุดข้อมูลพร้อมกรองจังหวัด หมวดหมู่ รูปแบบไฟล์ และคำค้น
3. `get_dataset_detail` — ดูรายละเอียดชุดข้อมูล ไฟล์แนบทั้งหมด และตัวอย่างแถวตาราง (รองรับ `sample_limit`, ค่าเริ่มต้น `8`)
4. `query_tabular_data` — สืบค้นข้อมูลแถวตารางจริงจากชุดข้อมูลที่แตกตารางแล้ว
5. `get_realtime_environment` — PM2.5/AQI (Air4Thai + Open-Meteo), ระดับน้ำ/ฝน/เขื่อนหลัก (ThaiWater สสน.), จุดความร้อนไฟป่า 24 ชม. (NASA FIRMS VIIRS), อากาศ และแผ่นดินไหว (TMD) พร้อม `summary_by_type` และ `limit` (ค่าเริ่มต้น `25`)
6. `get_provincial_news` — ข่าวประกาศและภารกิจราชการจังหวัดล่าสุด
7. `list_provinces_and_sources` — รายชื่อ 77 จังหวัดแยกตามภูมิภาค สรุปแหล่งข้อมูล และสถิติรวม (รองรับ `include_all_sources`)
8. `ask_gov_data` — ถามคำถามภาษาไทยหรืออังกฤษพร้อมคำตอบอ้างอิงแหล่งข้อมูลจริง (RAG)

## MCP Resources (5 Primary Resources + `north/*` / `nan/*` aliases)

- `govdata://provinces`
- `govdata://thailand/summary`
- `govdata://thailand/environment`
- `govdata://nan/summary`
- `govdata://nan/environment`
- Backward-compatible aliases: `govdata://north/summary`, `govdata://north/environment`

## Publishing to npm

Option 1 — From your machine:

```bash
cd packages/thai-gov-mcp
npm pack --dry-run
npm login
npm publish --access public
```

Option 2 — Via GitHub Actions (`.github/workflows/publish-thai-gov-mcp.yml`):
1. Add an npm Automation/Granular Access Token as repository secret `NPM_TOKEN`.
2. Run **Actions → Publish thai-gov-mcp to npm → Run workflow** (or push a tag like `thai-gov-mcp-v0.3.0`).

## License

MIT © ratthanan-dev
