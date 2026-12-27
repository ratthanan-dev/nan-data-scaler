# Thai Open Government Data Hub — Nan Province Pilot

A unified, continuously updated open government data hub for **Nan Province, Thailand** (architected to scale to all 77 provinces), accessible from **any AI model** via **Remote MCP**, **REST API / OpenAPI 3.1**, **Web Dashboard**, **CLI**, and a **zero-dependency Python SDK**.

See [`README_TH.md`](./README_TH.md) for the Thai guide.

## Endpoints

- `/` — Web Dashboard, Dataset Catalog, AI Connect Hub, Interactive Playground
- `/mcp` — Remote MCP Server (Streamable HTTP: 7 tools, 3 resources)
- `/api/v1/*` — REST API v1 (`health`, `stats`, `provinces`, `sources`, `datasets`, `search`, `environment`, `news`, `sync/runs`)
- `/openapi.json` & `/docs` — OpenAPI 3.1 spec & Swagger UI
- `/llms.txt` — LLM discovery index

## Quick Start

```bash
npm install
npm run sync -- --province nan --export-snapshot
npm run typecheck && npm run build
npm start
```
