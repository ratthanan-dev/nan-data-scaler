import React from 'react';
import { Check, Copy, ExternalLink, Terminal } from 'lucide-react';

interface ConnectTabProps {
  origin: string;
  selectedProvince: string;
  copiedKey: string;
  onCopy: (key: string, text: string) => void;
  onOpenPlayground: () => void;
}

export function ConnectTab({
  origin,
  selectedProvince,
  copiedKey,
  onCopy,
  onOpenPlayground,
}: ConnectTabProps) {
  const npxMcpConfigJson = JSON.stringify(
    {
      mcpServers: {
        'thai-gov-data': {
          command: 'npx',
          args: ['-y', 'thai-gov-mcp'],
        },
      },
    },
    null,
    2
  );

  const mcpConfigJson = JSON.stringify(
    {
      mcpServers: {
        'thai-gov-data': {
          url: `${origin}/mcp`,
        },
      },
    },
    null,
    2
  );

  const curlExample = `curl "${origin}/api/v1/search?q=${encodeURIComponent('PM2.5')}&province=${encodeURIComponent(selectedProvince)}&limit=5"`;

  const pythonExample = `from thai_gov_data import GovDataClient, as_openai_tools

client = GovDataClient("${origin}")
print(client.search("ขยะ", province="${selectedProvince}"))
print(client.environment("${selectedProvince}", metric_type="hotspot"))

# ใช้ Tool Definitions กับ OpenAI / Gemini / Agent ได้ทันที
tools = as_openai_tools()`;

  return (
    <>
      <div className="section-header" style={{ marginTop: 0 }}>
        <h2>เชื่อมต่อข้อมูลนี้กับ AI โมเดลไหนก็ได้</h2>
        <div className="section-actions">
          <span className="section-meta">รองรับ npx thai-gov-mcp, Remote MCP, OpenAPI, REST API และ Python SDK</span>
          <button type="button" className="btn btn-sm" onClick={onOpenPlayground}>
            <Terminal size={13} /> ทดลองค้นหา JSON
          </button>
        </div>
      </div>

      <div className="connect-grid">
        <div className="card">
          <div className="copy-row">
            <strong>1. แพ็กเกจ Open-Source: npx thai-gov-mcp</strong>
            <button className="btn btn-sm" onClick={() => onCopy('npx-mcp', npxMcpConfigJson)}>
              {copiedKey === 'npx-mcp' ? <Check size={13} /> : <Copy size={13} />} คัดลอก JSON
            </button>
          </div>
          <p style={{ fontSize: '0.86rem', color: 'var(--ink-soft)', marginTop: 0 }}>
            ใช้งานผ่าน Claude Desktop, Cursor, VS Code หรือ Windsurf ด้วยคำสั่งเดียว (พร้อมแพ็กเกจใน <span style={{ fontFamily: 'var(--font-mono)' }}>packages/thai-gov-mcp</span>)
          </p>
          <div className="code-block">{npxMcpConfigJson}</div>
          <div className="code-block" style={{ marginTop: 10 }}>{`npx -y thai-gov-mcp --self-test`}</div>
        </div>

        <div className="card">
          <div className="copy-row">
            <strong>2. Remote MCP Endpoint (แนะนำสำหรับ Agent)</strong>
            <button className="btn btn-sm" onClick={() => onCopy('mcp-url', `${origin}/mcp`)}>
              {copiedKey === 'mcp-url' ? <Check size={13} /> : <Copy size={13} />} คัดลอก
            </button>
          </div>
          <p style={{ fontSize: '0.86rem', color: 'var(--ink-soft)', marginTop: 0 }}>
            นำ URL นี้ไปเชื่อมต่อกับ Claude, Cursor, Antigravity หรือ AI Client ที่รองรับ Streamable HTTP MCP ได้ทันที
          </p>
          <div className="code-block">{`${origin}/mcp`}</div>
          <div className="copy-row" style={{ marginTop: 12 }}>
            <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>ตัวอย่างไฟล์ตั้งค่า MCP JSON</span>
            <button className="btn btn-sm" onClick={() => onCopy('mcp-json', mcpConfigJson)}>
              {copiedKey === 'mcp-json' ? <Check size={13} /> : <Copy size={13} />} คัดลอก JSON
            </button>
          </div>
          <div className="code-block">{mcpConfigJson}</div>
        </div>

        <div className="card">
          <div className="copy-row">
            <strong>3. OpenAPI 3.1 / Swagger (ChatGPT / Gemini / n8n)</strong>
            <button className="btn btn-sm" onClick={() => onCopy('openapi', `${origin}/openapi.json`)}>
              {copiedKey === 'openapi' ? <Check size={13} /> : <Copy size={13} />} คัดลอก
            </button>
          </div>
          <p style={{ fontSize: '0.86rem', color: 'var(--ink-soft)', marginTop: 0 }}>
            Import Schema URL ด้านล่างเข้า ChatGPT GPT Actions, n8n, Dify หรือ Gemini Function Calling
          </p>
          <div className="code-block">{`${origin}/openapi.json`}</div>
          <div className="tag-row" style={{ marginTop: 12 }}>
            <a className="btn btn-sm btn-primary" href="/docs" target="_blank" rel="noopener noreferrer">
              เปิด Swagger Docs <ExternalLink size={12} />
            </a>
            <a className="btn btn-sm" href="/llms.txt" target="_blank" rel="noopener noreferrer">
              เปิด llms.txt <ExternalLink size={12} />
            </a>
          </div>
        </div>

        <div className="card">
          <div className="copy-row">
            <strong>4. เรียกผ่าน REST API (cURL)</strong>
            <button className="btn btn-sm" onClick={() => onCopy('curl', curlExample)}>
              {copiedKey === 'curl' ? <Check size={13} /> : <Copy size={13} />} คัดลอก
            </button>
          </div>
          <div className="code-block">{curlExample}</div>
        </div>

        <div className="card">
          <div className="copy-row">
            <strong>5. Python SDK & Tool Schemas</strong>
            <button className="btn btn-sm" onClick={() => onCopy('py', pythonExample)}>
              {copiedKey === 'py' ? <Check size={13} /> : <Copy size={13} />} คัดลอก
            </button>
          </div>
          <div className="code-block">{pythonExample}</div>
        </div>
      </div>
    </>
  );
}
