# 🏭 nan-data-scaler

**ระบบขยายขีดความสามารถข้อมูลจังหวัดน่าน (Hybrid RAG: Vector + Knowledge Graph)**

เปลี่ยนข้อมูลดิบให้เป็นปัญญาประดิษฐ์ที่พร้อมใช้งาน รองรับการขยายตัวของข้อมูลจังหวัดน่านอย่างไร้ขีดจำกัด

## ✨ คุณสมบัติหลัก

- **ดาวน์โหลดแบบ Async** - ดึงข้อมูลหลายไฟล์พร้อมกันด้วย `aiohttp`
- **AI หลายโมเดล** - Gemini (หลัก) + Groq (สำรอง) พร้อมหมุนเวียน Key
- **ฐานข้อมูลหลายชั้น**:
  - 📊 MongoDB - เก็บข้อมูลเมตา
  - 🔍 Qdrant - ค้นหาเชิงความหมาย (Semantic Search)
  - 🕸️ Neo4j - กราฟความรู้ (Knowledge Graph)
  - ⚡ Redis - แคชข้อมูล
- **Dashboard** - ติดตามสถานะผ่าน Terminal
- **GraphRAG** - สกัดความสัมพันธ์เพื่อ AI ที่ฉลาดขึ้น

## 🚀 วิธีเริ่มต้นใช้งาน

```bash
# 1. เปิด Services ด้วย Docker
docker compose up -d

# 2. ติดตั้ง Dependencies
pip install -r requirements.txt

# 3. ตั้งค่า Environment
cp .env.example .env
# แก้ไข .env ใส่ API Keys ของคุณ

# 4. ตรวจสอบความพร้อม
python -m src.ui.dashboard health

# 5. รัน Pipeline
python -m src.main
```

## 📊 คำสั่ง Dashboard

```bash
python -m src.ui.dashboard          # ดูสถานะ
python -m src.ui.dashboard live     # ดูแบบ Real-time
python -m src.ui.dashboard health   # ตรวจสอบ Services
python -m src.ui.dashboard errors   # ดู Errors ล่าสุด
```

## 🏗️ โครงสร้างระบบ

```mermaid
graph TD
    subgraph "แหล่งข้อมูล"
        A[API รัฐ] --> C[AsyncLoader]
        B[Web Scraper] --> C
    end
    
    C --> D["GeminiScaler<br/>(ทำความสะอาด)"]
    
    D --> E[GraphExtractor]
    
    subgraph "ชั้นจัดเก็บข้อมูล"
        E --> F[("MongoDB<br/>(เมตา)")]
        E --> G[("Qdrant<br/>(เวกเตอร์)")]
        E --> H[("Neo4j<br/>(กราฟ)")]
    end
    
    subgraph "ชั้นแคช"
        I[("Redis<br/>(แคช)")]
        F <-.-> I
        G <-.-> I
    end
    
    J[Dashboard] -.-> F
    J -.-> G
    J -.-> H
```

## 📁 โครงสร้างไฟล์

```
data-pipeline/
├── docker-compose.yml      # ตั้งค่า Docker
├── requirements.txt        # Dependencies
├── .env.example           # ตัวอย่างการตั้งค่า
├── src/
│   ├── main.py            # โปรแกรมหลัก
│   ├── collectors/        # ตัวดึงข้อมูล
│   ├── processors/        # ตัวประมวลผล AI
│   ├── storage/           # ตัวเชื่อมต่อฐานข้อมูล
│   ├── utils/             # เครื่องมือช่วย
│   └── ui/                # Dashboard
└── config/                # ไฟล์ตั้งค่า
```

## ⚙️ การตั้งค่า

สร้างไฟล์ `.env`:

```env
# Gemini API Keys (คั่นด้วย comma)
GEMINI_API_KEYS=key1,key2,key3

# Groq API Keys (สำรอง)
GROQ_API_KEYS=key1,key2,key3

# Services
MONGODB_URI=mongodb://localhost:27017
REDIS_URL=redis://localhost:6379
QDRANT_HOST=localhost
NEO4J_URI=bolt://localhost:7687
```

## 📝 สัญญาอนุญาต

MIT
