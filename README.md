# Thai Open Government Data Hub (v3.4.0 — All 77 Provinces)

A unified, continuously updated open government data platform covering **all 77 provinces of Thailand** — accessible from **any AI model** via **Remote MCP**, **REST API / OpenAPI 3.1**, an interactive **Web Dashboard with built-in Ask AI**, **CLI tools**, and a **zero-dependency Python SDK**.

- **Live Deployment:** https://thailand-gov-data.cloud.run (Cloud Run alias: https://nan-gov-data-hub-16017480817.asia-southeast1.run.app)
- **GitHub Repository:** https://github.com/ratthanan-dev/thailand-gov-data-hub
- **Thai Guide:** [`README_TH.md`](./README_TH.md)

## Verified Coverage Snapshot (v3.4.0)

| Metric | Live Count |
| --- | ---: |
| Active Thai Provinces | **77 / 77** (928 DOPA districts · 7,436 subdistricts) |
| Catalog Datasets | **30,644** |
| Downloadable / Table Resources | **67,151** |
| Hydrated Tabular Records | **45,255** |
| Official News & Law Notices | **2,765** |
| Live Environmental & Seismic Readings | **2,521** |
| Registered Data Sources | **1,163** |

*(Snapshot verified live after deploying `nan-gov-data-hub-00029-zhf` on December 30, 2026.)*

## Data Coverage & Connectors

| Domain | Connector | Coverage & Highlights |
| --- | --- | --- |
| **Provincial Open Data (CKAN)** | `server/connectors/ckan.mjs` | `{slug}.gdcatalog.go.th` & `data.bangkok.go.th` across all 77 provinces with SHA-256 incremental sync and CSV/XLSX/JSON table hydration |
| **CGD e-GP National Procurement (Phase 2)** | `server/connectors/cgd_egp.mjs` | Oct 2569 (`256910`) official batch data: **199,083 contracts** (**197,502 projects**), **83,447.26M THB** deduplicated budget, **79,243.25M THB** contract value, **1,094** single-bidder e-bidding statistical transparency projects (**7,896.98M THB**), **32,397** completed contracts, and **6,365** construction projects with auto-corrected GPS (`13,402/13,402` swapped lat/lon fixed). Emits 5 national + 154 provincial datasets (`77 × 2`). Automatically detects CSV roles by header columns (immune to upstream CGD filename swaps) |
| **Thailand National Budget (FY 2568–2570)** | `server/connectors/national_budget.mjs` | WeVis Open Budget / Bureau of the Budget: FY 2570 = **3,788,000M THB** (33 ministries, 150 agencies, 200 top items, and 77-province explicit allocations) |
| **BMA OCDS Procurement** | `server/connectors/bma_procurement.mjs` | Open Contracting Partnership Publication 158: **208,218 plans**, **55,917 deduplicated budget lines** (**139,887.09M THB** FY 2566–2569), **48,383 contracts**, **5,363 awards**, **70** BMA agencies & 50 districts, **1,103** suppliers. Counts tender methods across open/e-bidding (**3,029**), selective (**308**), and direct (**45,046**) |
| **Open Law & Royal Gazette** | `server/connectors/open_law.mjs` | Open Law Data Thailand (Hugging Face): 2026 Royal Gazette (**41,540** total docs, **434** Category ก laws) + 2025 Krisdika (**161** laws) |
| **3 Thai Court Systems** | `server/connectors/constitutional_court.mjs`, `thai_courts.mjs` | Constitutional Court Open Data (2541–2569: yearly stats, sections, justices, durations), Courts of Justice / COJ Open Data (corruption, money laundering/assets, security), Supreme Court landmark rulings & TSCC criminal corpus, and Administrative Courts (ACL Library case lessons & publications) |
| **Thai Parliament & Voting** | `server/connectors/politigraph.mjs` | WeVis Politigraph GraphQL API: **916** bills, **525** vote events, **1,633** people, and **120** organizations |
| **Tourism Statistics (2019–2026)** | `server/connectors/mots_tourism.mjs` | Ministry of Tourism and Sports (MOTS): monthly visitors, revenue & hotel occupancy across all 77 provinces (1 national summary + 77 provincial series) |
| **Oversight & Transparency** | `server/connectors/oversight.mjs` | SAO (สตง.) inspection reports & audited entity registries + NACC (ป.ป.ช.) public watchlists across all 77 provinces |
| **Real-Time Environment & Disasters** | `server/connectors/environment.mjs`, `earthquakes.mjs` | Air4Thai PM2.5/AQI, Open-Meteo AQ, ThaiWater levels/rainfall/major dams, TMD WeatherToday V2, NASA FIRMS 24h fire hotspots, and real-time TMD earthquakes |
| **Civic Complaints, Geo & News** | `server/connectors/traffy.mjs`, `thai_geo.mjs`, `bangkok_civic.mjs`, `news.mjs` | Traffy Fondue live feeds (Bangkok, Phuket, Songkhla/Hat Yai + 77-province stats), DOPA 928 districts / 7,436 subdistricts, and provincial RSS news |

## Endpoints & AI Integration

- **`/`** — Web Dashboard with province selector, category dropdown, clickable dataset cards, live environmental telemetry, built-in **Ask AI Assistant** (`POST /api/v1/ask` with Gemini + Groq multi-key rotation and deterministic grounded RAG fallback), AI Connect Hub, and Interactive Playground
- **`/mcp`** — Remote MCP Server (Streamable HTTP, compact token-safe JSON):
  - **8 Tools:** `search_gov_data`, `list_datasets`, `get_dataset_detail`, `query_tabular_data`, `get_realtime_environment`, `get_provincial_news`, `list_provinces_and_sources`, `ask_gov_data`
  - **7 Resources:** `govdata://provinces`, `govdata://thailand/summary`, `govdata://thailand/environment`, `govdata://nan/summary`, `govdata://nan/environment` (plus backward-compatible aliases `govdata://north/summary`, `govdata://north/environment`)
  - **Local stdio bridge (npm):** `npx -y thai-gov-mcp`
- **`/api/v1/*`** — REST API v1:
  - `GET /api/v1/health`, `/stats`, `/provinces`, `/sources`
  - `GET /api/v1/datasets`, `/datasets/:id`, `/datasets/:id/records`
  - `GET /api/v1/search`, `/environment`, `/news`, `/sync/runs`
  - `POST /api/v1/ask` — Grounded Thai Q&A with citations & follow-ups
  - `POST /api/v1/sync/trigger` — Protected incremental sync trigger (`X-Sync-Secret` or allowlisted admin Firebase Bearer token via `SYNC_ADMIN_UIDS` / verified `SYNC_ADMIN_EMAILS`)
- **`/openapi.json` & `/docs`** — OpenAPI 3.1 specification & interactive Swagger UI
- **`/llms.txt`, `/robots.txt`, `/sitemap.xml`, `/opensearch.xml`** — AI agent discovery & SSR SEO metadata (`server/seo.mjs`)
- **CLI & Python SDK** — Node CLI (`cli/govdata.mjs`), stdio MCP bridge (`cli/mcp-stdio.mjs`), and zero-dependency Python SDK (`sdk/python/thai_gov_data`)

## Key Dataset IDs (Quick Reference)

| Dataset | ID Pattern |
| --- | --- |
| CGD e-GP 77-province summary | `bangkok:egp:provinces_summary` |
| CGD e-GP top 150 agencies / contractors | `bangkok:egp:top_agencies`, `bangkok:egp:top_contractors` |
| CGD e-GP top 200 contracts | `bangkok:egp:national_top_contracts` |
| CGD e-GP single-bidder e-bidding (statistical) | `bangkok:egp:single_bidder_ebidding` |
| Per-province e-GP top 30 contracts / top agencies & contractors | `<slug>:egp:top_contracts`, `<slug>:egp:agencies_and_contractors` |
| National Budget FY 2568–2570 (WeVis) | `bangkok:wevis:budget_2570_ministries`, `_agencies`, `_top_items`, `_provinces` |
| BMA OCDS Procurement (OCP 158) | `bangkok:ocp:bma_procurement_agencies`, `_top_suppliers`, `_contracts` |
| Royal Gazette 2026 & Krisdika 2025 | `bangkok:openlaw:ratchakitcha_2026_laws`, `ratchakitcha_latest`, `krisdika_2025_laws` |
| Constitutional Court (2541–2569) | `bangkok:ccourt:yearly_case_stats`, `bangkok:ccourt:constitution_sections`, `bangkok:ccourt:justices`, `bangkok:ccourt:case_duration`, `bangkok:ccourt:catalog_links` |
| Courts of Justice (COJ) Open Data | `bangkok:coj:corruption_cases`, `bangkok:coj:money_laundering_and_assets`, `bangkok:coj:security_and_terrorism` |
| Supreme Court & Administrative Courts | `bangkok:supreme_court:landmark_decisions`, `bangkok:supreme_court:criminal_corpus_tscc`, `bangkok:admincourt:case_lessons`, `bangkok:admincourt:publications` |
| Thai Parliament (WeVis Politigraph) | `bangkok:politigraph:bills`, `vote_events`, `organizations` |
| MOTS Tourism (2019–2026) | `bangkok:mots:tourism_77_provinces_summary`, `<slug>:mots:tourism_monthly` |
| DOPA 928 districts | `<slug>:ref:dopa_districts_<code>` |
| TMD earthquakes & Traffy Fondue | `bangkok:tmd:earthquakes_latest`, `bangkok:traffy:national_province_stats`, `{bangkok\|phuket\|songkhla}:traffy:live_reports` |

## Project Structure

```text
├── sql/migrations/              # PostgreSQL + pgvector + pg_trgm + RLS + Hybrid Search schema
├── server/
│   ├── index.mjs                # Express 5 REST API v1 + /mcp + /docs + /llms.txt + SSR SEO + Static SPA
│   ├── mcp.mjs                  # Remote MCP Server (v3.4.0: 8 tools, 7 resources)
│   ├── openapi.mjs              # OpenAPI 3.1 + Swagger UI + llms.txt
│   ├── seo.mjs                  # SSR SEO metadata, Schema.org JSON-LD, sitemaps, robots.txt, OpenSearch
│   ├── connectors/              # 77-province registry, CKAN, CGD e-GP, Budget, BMA OCDS, Law, Parliament, 3 Court Systems, MOTS, Oversight, Env, Earthquakes, Traffy, Geo, News
│   └── lib/                     # db.mjs, ai_assistant.mjs facade, ai/ modules, mcp_shared.mjs, embeddings.mjs, http.mjs, sync_auth.mjs
├── tests/                       # Offline Node built-in unit & contract test suite (`npm test`)
├── scripts/
│   ├── sync.mjs                 # Incremental sync pipeline (--source all|phase1|egp|...)
│   ├── import-egp-csv.mjs       # Standalone CGD e-GP batch CSV/ZIP importer (supports --dry-run)
│   └── sync-dga-local.mjs       # Thailand-local quota-budgeted DGA opend.data.go.th CLI
├── packages/thai-gov-mcp/       # Published npm stdio MCP bridge (`npx -y thai-gov-mcp`, mirrors lib/mcp_shared.mjs)
├── web/                         # React + Vite Dashboard (src/components/* per tab & drawer) & Ask AI Panel
├── cli/                         # Node CLI (`govdata.mjs`) & stdio MCP bridge (`mcp-stdio.mjs`)
├── sdk/python/                  # Zero-dependency Python SDK (`thai_gov_data`)
└── .github/workflows/           # Auto-sync (every 6h) & npm publish workflows
```

## Quick Start

```bash
npm install
npm run sync -- --province all --source phase1
npm test
npm run typecheck && npm run build
npm start
```

### Importing Monthly CGD e-GP Batch CSV / ZIP Files

CGD's e-GP Data Gateway (`process5.gprocurement.go.th`) blocks non-Thailand cloud IPs via WAF. Download the monthly pipe-delimited CSV (or ZIP) batch files locally, then run:

```bash
# Dry-run verification (no DB writes)
npm run import:egp -- --dir /path/to/egp_csvs --dry-run

# Import all 77 provinces into PostgreSQL
npm run import:egp -- --dir /path/to/egp_csvs

# Or via sync.mjs (opt-in only; excluded from --source all so scheduled CI stays green)
node scripts/sync.mjs --province all --source egp --egp-dir /path/to/egp_csvs
```

### Thailand-Local DGA API Key CLI (`opend.data.go.th`)

Because `opend.data.go.th` also enforces Cloudflare WAF against remote cloud IPs, run the quota-budgeted helper from a Thailand network (reads key strictly from env, hard-capped at `950/1,000` req/day):

```bash
export DGA_API_KEY="YOUR_DGA_API_KEY"
node scripts/sync-dga-local.mjs --mode test
node scripts/sync-dga-local.mjs --mode cgd-egp --year 2569 --province น่าน --out data/egp_raw/nan_2569.json
```

## Environment Variables

Never commit real API keys or raw e-GP CSV dumps (`data/egp_raw/`, `data/state/`, `*.egp.csv`, and `.env` are gitignored).

| Variable | Purpose |
| --- | --- |
| `GOOGLE_GEMINI_API_KEY` | Single or comma-separated Gemini keys for Ask AI synthesis (multi-key rotation) |
| `GROQ_API_KEY` | Single or comma-separated Groq keys as secondary Ask AI provider |
| `DGA_API_KEY` | Used locally by `scripts/sync-dga-local.mjs` for `opend.data.go.th` (never committed) |
| `SYNC_API_SECRET` | Secret header (`X-Sync-Secret`) authorizing `POST /api/v1/sync/trigger` |
| `SYNC_ADMIN_UIDS` | Comma-separated Firebase UIDs allowed to trigger `POST /api/v1/sync/trigger` via Bearer token |
| `SYNC_ADMIN_EMAILS` | Comma-separated verified admin emails allowed to trigger `POST /api/v1/sync/trigger` via Bearer token |
| `DISABLE_REMOTE_EMBEDDINGS` | Set to `1` to force deterministic local Thai/English hash embeddings |

## Automated Sync

GitHub Actions (`.github/workflows/sync-gov-data.yml`) runs every **6 hours** across all 77 active provinces (`source=all` covers CKAN, environment, earthquakes, Traffy Fondue, oversight, news, geo, budget, BMA OCDS, law, parliament, 3 Thai court systems, and MOTS tourism). Snapshots are packaged as `thai-gov-snapshots-latest.tar.gz` and published to GitHub Actions Artifacts (14-day retention) and the rolling `snapshots-latest` GitHub Release instead of being committed to Git history. Heavy monthly CGD e-GP batch CSV imports remain explicitly opt-in (`--source egp --egp-dir ...`) so automated CI runs stay green.

CI verification (`.github/workflows/ci.yml`) runs `npm test`, `npm run typecheck`, and `npm run build` on pushes and pull requests to `master`.
