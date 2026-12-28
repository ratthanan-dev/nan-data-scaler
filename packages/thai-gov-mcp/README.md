# thai-gov-mcp

Open-source **Model Context Protocol (MCP)** server for the **Thai Open Government Data Hub** — Wave 1 covers **9 Upper North provinces** (น่าน, เชียงใหม่, เชียงราย, ลำปาง, ลำพูน, แพร่, พะเยา, แม่ฮ่องสอน, อุตรดิตถ์) and scales toward all 77 provinces of Thailand.

แพ็กเกจ MCP โอเพนซอร์สสำหรับให้ AI Client ทุกตัว (Claude Desktop, Cursor, VS Code, Windsurf, Antigravity) เรียกค้นข้อมูลเปิดภาครัฐไทย ฝุ่น PM2.5, ระดับน้ำ, เขื่อนหลัก, จุดความร้อนไฟป่า 24 ชม. และข่าวราชการได้ทันที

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
      "url": "https://nan-gov-data-hub-16017480817.asia-southeast1.run.app/mcp"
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

- `GOVDATA_API_URL` — Custom Hub base URL (default: `https://nan-gov-data-hub-16017480817.asia-southeast1.run.app`)

## Available Tools (7 Tools)

1. `search_gov_data` — ค้นหาแบบ Hybrid (คำสำคัญ + Vector Embedding) ข้ามชุดข้อมูล ข่าว และแถวตาราง (CSV/XLSX/JSON)
2. `list_datasets` — ดูรายการชุดข้อมูลพร้อมกรองจังหวัด หมวดหมู่ รูปแบบไฟล์ และคำค้น
3. `get_dataset_detail` — ดูรายละเอียดชุดข้อมูล ไฟล์แนบทั้งหมด และตัวอย่างแถวตาราง
4. `query_tabular_data` — สืบค้นข้อมูลแถวตารางจริงจากชุดข้อมูลที่แตกตารางแล้ว
5. `get_realtime_environment` — PM2.5/AQI (Air4Thai + Open-Meteo), ระดับน้ำ/ฝน/เขื่อนหลัก (ThaiWater สสน.), จุดความร้อนไฟป่า 24 ชม. (NASA FIRMS VIIRS), อากาศ (TMD)
6. `get_provincial_news` — ข่าวประกาศและภารกิจราชการจังหวัดล่าสุด
7. `list_provinces_and_sources` — รายชื่อจังหวัด แหล่งข้อมูล และสถิติรวม

## MCP Resources (3 Resources)

- `govdata://provinces`
- `govdata://north/summary`
- `govdata://north/environment`

## Publishing to npm

```bash
cd packages/thai-gov-mcp
npm pack --dry-run
npm login
npm publish --access public
```

## License

MIT © ratthanan-dev
