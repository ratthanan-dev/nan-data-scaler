import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  getHubStats,
  hybridSearch,
  listDatasets,
  getDatasetDetail,
  queryTabularRecords,
  listEnvironmentReadings,
  listNews,
  listProvinces,
  listSources,
  liveEnvCache,
} from './lib/db.mjs';
import { askGovDataAssistant } from './lib/ai_assistant.mjs';
import { aggregateTabularData, compareProvinces } from './lib/analytics.mjs';
import { getEntityProfile } from './lib/entity_linker.mjs';
import { registerGovDataMcp } from './lib/mcp_shared.mjs';

export function createDbBackend() {
  return {
    hybridSearch,
    listDatasets,
    getDatasetDetail,
    queryTabularRecords,
    aggregateTabularData,
    compareProvinces,
    getEntityProfile,
    async getEnvironment({ province = 'all', metricType = 'all' }) {
      const cached = liveEnvCache.get(province);
      if (cached?.readings?.length) {
        const items =
          metricType === 'all'
            ? cached.readings
            : cached.readings.filter((r) => r.metric_type === metricType);
        return { items, source: 'live_cache' };
      }
      const items = await listEnvironmentReadings({ province, metricType });
      return { items, source: 'database' };
    },
    listNews,
    listProvinces,
    listSources,
    getHubStats,
    async ask({ question, province = 'all' }) {
      return askGovDataAssistant({ message: question, province });
    },
  };
}

export function createGovDataMcpServer(backend = createDbBackend()) {
  const server = new McpServer({
    name: 'thai-gov-data-hub',
    version: '3.5.0',
  });
  registerGovDataMcp(server, backend);
  return server;
}
