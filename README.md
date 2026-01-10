# 🏭 nan-data-scaler

**High-Performance Data Scaler & Processor for Nan Province**

A production-ready pipeline for scaling raw data into intelligent knowledge using Hybrid RAG (Vector + Knowledge Graph) architecture.

## ✨ Features

- **Async Data Collection** - High-throughput downloads with `aiohttp` + `asyncio`
- **Multi-Model AI** - Gemini (primary) + Groq (fallback) with key rotation
- **Hybrid Storage**:
  - 📊 MongoDB - Metadata storage
  - 🔍 Qdrant - Vector search (bge-m3 multilingual embeddings)
  - 🕸️ Neo4j - Knowledge Graph (Entity & Relationships)
  - ⚡ Redis - Caching layer (SHA-256)
- **Dashboard** - Terminal-based monitoring with Rich
- **GraphRAG Ready** - Entity/Relationship extraction for advanced AI reasoning

## 🚀 Quick Start

```bash
# 1. Start services
docker compose up -d

# 2. Install dependencies
pip install -r requirements.txt

# 3. Setup environment
cp .env.example .env
# Edit .env with your API keys

# 4. Check health
python -m src.ui.dashboard health

# 5. Run pipeline
python -m src.main
```

## 📊 Dashboard Commands

```bash
python -m src.ui.dashboard          # Show stats
python -m src.ui.dashboard live     # Live monitoring
python -m src.ui.dashboard health   # Service health check
python -m src.ui.dashboard errors   # Recent errors
```

## 🏗️ Architecture

```mermaid
graph TD
    subgraph "Data Collection"
        A[Gov API] --> C[AsyncLoader]
        B[Web Scraper] --> C
    end
    
    C --> D[GeminiScaler<br/>AI Cleaning]
    
    D --> E[GraphExtractor]
    
    subgraph "Storage Layer"
        E --> F[(MongoDB<br/>Metadata)]
        E --> G[(Qdrant<br/>Vectors)]
        E --> H[(Neo4j<br/>Graph)]
    end
    
    subgraph "Cache Layer"
        I[(Redis<br/>Cache)]
        F <-.-> I
        G <-.-> I
    end
    
    J[Dashboard] -.-> F
    J -.-> G
    J -.-> H
```

## 📁 Project Structure

```
data-pipeline/
├── docker-compose.yml      # Redis, MongoDB, Qdrant, Neo4j
├── requirements.txt        # Python dependencies
├── .env.example           # Environment template
├── src/
│   ├── main.py            # Pipeline orchestrator
│   ├── collectors/        # Data sources
│   ├── processors/        # AI processing
│   │   ├── gemini_scaler.py
│   │   └── graph_extractor.py
│   ├── storage/           # Database clients
│   │   ├── mongodb_client.py
│   │   ├── qdrant_store.py
│   │   ├── neo4j_graph.py
│   │   └── redis_cache.py
│   ├── utils/             # Utilities
│   │   └── async_content_loader.py
│   └── ui/                # Dashboard
│       └── dashboard.py
└── config/                # Configuration files
```

## ⚙️ Configuration

Create `.env` file with:

```env
# Gemini API Keys (comma-separated)
GEMINI_API_KEYS=key1,key2,key3

# Groq API Keys (fallback)
GROQ_API_KEYS=key1,key2,key3

# Services
MONGODB_URI=mongodb://localhost:27017
REDIS_URL=redis://localhost:6379
QDRANT_HOST=localhost
NEO4J_URI=bolt://localhost:7687
```

## 📝 License

MIT
