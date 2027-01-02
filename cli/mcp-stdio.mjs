#!/usr/bin/env node
/**
 * Local stdio MCP bridge proxying tool calls to the deployed Thai Open Government Data Hub API (v3.5.0).
 * Set GOVDATA_API_URL to override the default Hub URL (https://thailand-gov-data.cloud.run).
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createHttpGovDataBackend, registerGovDataMcp } from '../server/lib/mcp_shared.mjs';

const API_URL = (process.env.GOVDATA_API_URL || 'https://thailand-gov-data.cloud.run').replace(/\/$/, '');

const server = new McpServer({
  name: 'thai-gov-data-hub-bridge',
  version: '3.5.0',
});

registerGovDataMcp(
  server,
  createHttpGovDataBackend(API_URL, { userAgent: 'thai-gov-data-hub-bridge/3.5.0' })
);

const transport = new StdioServerTransport();
await server.connect(transport);
