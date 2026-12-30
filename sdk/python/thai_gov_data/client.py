"""Zero-dependency Python client for Thai Open Government Data Hub (All 77 Provinces — v3.4.0)."""

from __future__ import annotations

import json
import os
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional

DEFAULT_BASE_URL = "https://thailand-gov-data.cloud.run"
SDK_VERSION = "3.4.0"
PROVINCE_DESC = (
    "Province slug: all (all 77 Thai provinces), North 17 (nan, chiangmai, chiangrai, lampang, lamphun, "
    "phrae, phayao, maehongson, uttaradit, phitsanulok, sukhothai, tak, phetchabun, nakhonsawan, "
    "kamphaengphet, phichit, uthaithani), Central 19 (bangkok, samutprakan, nonthaburi, pathumthani, "
    "ayutthaya, angthong, lopburi, singburi, chainat, saraburi, nakhonnayok, ratchaburi, kanchanaburi, "
    "suphanburi, nakhonpathom, samutsakhon, samutsongkhram, phetchaburi, prachuapkhirikhan), "
    "Northeast/Isan 20 (nakhonratchasima, buriram, surin, sisaket, ubonratchathani, yasothon, chaiyaphum, "
    "amnatcharoen, buengkan, nongbualamphu, khonkaen, udonthani, loei, nongkhai, mahasarakham, roiet, "
    "kalasin, sakonnakhon, nakhonphanom, mukdahan), East 7 (chonburi, rayong, chanthaburi, trat, "
    "chachoengsao, prachinburi, sakaeo), South 14 (nakhonsithammarat, krabi, phangnga, phuket, suratthani, "
    "ranong, chumphon, songkhla, satun, trang, phatthalung, pattani, yala, narathiwat)"
)


class GovDataClient:
    """Connect any Python app or LLM (OpenAI, Gemini, Claude, Ollama, LangChain) to the Hub."""

    def __init__(self, base_url: Optional[str] = None, timeout: int = 25):
        self.base_url = (
            base_url or os.getenv("GOVDATA_API_URL", DEFAULT_BASE_URL)
        ).rstrip("/")
        self.timeout = timeout

    def _get(self, path: str, params: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        url = f"{self.base_url}{path}"
        if params:
            clean = {k: v for k, v in params.items() if v is not None and v != ""}
            if clean:
                url = f"{url}?{urllib.parse.urlencode(clean)}"
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": f"thai-gov-data-py/{SDK_VERSION}",
                "Accept": "application/json",
            },
        )
        with urllib.request.urlopen(req, timeout=self.timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def _post(
        self,
        path: str,
        payload: Dict[str, Any],
        timeout: Optional[int] = None,
    ) -> Dict[str, Any]:
        url = f"{self.base_url}{path}"
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=data,
            method="POST",
            headers={
                "User-Agent": f"thai-gov-data-py/{SDK_VERSION}",
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
        )
        with urllib.request.urlopen(req, timeout=timeout or self.timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def health(self) -> Dict[str, Any]:
        return self._get("/api/v1/health")

    def stats(self, province: str = "all") -> Dict[str, Any]:
        return self._get("/api/v1/stats", {"province": province})

    def provinces(self) -> Dict[str, Any]:
        return self._get("/api/v1/provinces")

    def sources(self, province: str = "all") -> Dict[str, Any]:
        return self._get("/api/v1/sources", {"province": province})

    def search(
        self,
        query: str,
        province: str = "all",
        category: Optional[str] = None,
        result_type: str = "all",
        limit: int = 10,
    ) -> Dict[str, Any]:
        return self._get(
            "/api/v1/search",
            {"q": query, "province": province, "category": category, "type": result_type, "limit": limit},
        )

    def datasets(
        self,
        province: str = "all",
        q: Optional[str] = None,
        category: Optional[str] = None,
        fmt: Optional[str] = None,
        limit: int = 20,
        offset: int = 0,
    ) -> Dict[str, Any]:
        return self._get(
            "/api/v1/datasets",
            {"province": province, "q": q, "category": category, "format": fmt, "limit": limit, "offset": offset},
        )

    def dataset_detail(self, dataset_id: str) -> Dict[str, Any]:
        return self._get(f"/api/v1/datasets/{urllib.parse.quote(dataset_id, safe='')}")

    def query_records(self, dataset_id: str, q: str = "", limit: int = 50, offset: int = 0) -> Dict[str, Any]:
        return self._get(
            f"/api/v1/datasets/{urllib.parse.quote(dataset_id, safe='')}/records",
            {"q": q, "limit": limit, "offset": offset},
        )

    def environment(self, province: str = "all", metric_type: str = "all", live: bool = False) -> Dict[str, Any]:
        return self._get("/api/v1/environment", {"province": province, "type": metric_type, "live": str(live).lower()})

    def news(self, province: str = "all", q: Optional[str] = None, limit: int = 15) -> Dict[str, Any]:
        return self._get("/api/v1/news", {"province": province, "q": q, "limit": limit})

    def ask(
        self,
        message: str,
        province: str = "all",
        history: Optional[List[Dict[str, str]]] = None,
    ) -> Dict[str, Any]:
        payload: Dict[str, Any] = {"message": message, "province": province}
        if history:
            payload["history"] = history[-6:]
        return self._post("/api/v1/ask", payload, timeout=max(self.timeout, 30))


def as_openai_tools() -> List[Dict[str, Any]]:
    """Return OpenAI-compatible function-calling definitions matching MCP v3.4.0 (all 8 tools)."""
    return [
        {
            "type": "function",
            "function": {
                "name": "search_gov_data",
                "description": (
                    "Search Thai government open datasets (all 77 provinces, CGD e-GP, National Budget, "
                    "BMA OCDS, Royal Gazette, Parliament, MOTS Tourism, Traffy Fondue), news, and hydrated tables."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": {"type": "string", "description": "Keyword in Thai or English"},
                        "province": {"type": "string", "default": "all", "description": PROVINCE_DESC},
                        "category": {"type": "string"},
                        "type": {"type": "string", "enum": ["all", "datasets", "news", "tabular"], "default": "all"},
                        "limit": {"type": "integer", "default": 10, "minimum": 1, "maximum": 30},
                    },
                    "required": ["query"],
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "list_datasets",
                "description": "List Thai open government datasets filtered by province, category, format, or keyword.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "province": {"type": "string", "default": "all", "description": PROVINCE_DESC},
                        "category": {"type": "string"},
                        "format": {"type": "string", "description": "e.g. CSV, XLSX, PDF, JSON, JSONL, GRAPHQL, TABLE"},
                        "q": {"type": "string"},
                        "limit": {"type": "integer", "default": 15, "minimum": 1, "maximum": 50},
                    },
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "get_dataset_detail",
                "description": "Get dataset metadata, downloadable files, and sample tabular rows by dataset ID.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "dataset_id": {"type": "string"},
                        "sample_limit": {"type": "integer", "default": 8, "minimum": 0, "maximum": 25},
                    },
                    "required": ["dataset_id"],
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "query_tabular_data",
                "description": "Query exact structured table rows inside a hydrated CSV, XLSX, JSON, or reference dataset.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "dataset_id": {"type": "string"},
                        "province": {"type": "string", "default": "all", "description": PROVINCE_DESC},
                        "query": {"type": "string", "default": ""},
                        "limit": {"type": "integer", "default": 30, "minimum": 1, "maximum": 100},
                    },
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "get_realtime_environment",
                "description": (
                    "Get compact latest PM2.5, AQI, river water levels, 24h rainfall, major dam storage, "
                    "24h wildfire hotspots (NASA FIRMS), weather, and TMD earthquakes with summary_by_type."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "province": {"type": "string", "default": "all", "description": PROVINCE_DESC},
                        "metric_type": {
                            "type": "string",
                            "enum": [
                                "all",
                                "air_quality",
                                "air_quality_model",
                                "water_level",
                                "rainfall",
                                "dam_storage",
                                "hotspot",
                                "weather",
                                "earthquake",
                            ],
                            "default": "all",
                        },
                        "limit": {"type": "integer", "default": 25, "minimum": 1, "maximum": 200},
                    },
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "get_provincial_news",
                "description": "Get latest official announcements and government news for a province or all 77 provinces.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "province": {"type": "string", "default": "all", "description": PROVINCE_DESC},
                        "query": {"type": "string", "default": ""},
                        "limit": {"type": "integer", "default": 15, "minimum": 1, "maximum": 30},
                    },
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "list_provinces_and_sources",
                "description": "List all 77 Thai provinces grouped by region, hub stats, and connected data source summary.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "province": {"type": "string", "default": "all", "description": PROVINCE_DESC},
                        "include_all_sources": {"type": "boolean", "default": False},
                    },
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "ask_gov_data",
                "description": "Ask a Thai or English question about Thai government open data across all 77 provinces with grounded RAG citations.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "question": {"type": "string", "description": "Question in Thai or English"},
                        "province": {"type": "string", "default": "all", "description": PROVINCE_DESC},
                    },
                    "required": ["question"],
                },
            },
        },
    ]


def as_gemini_tools() -> List[Dict[str, Any]]:
    """Return Gemini function_declarations compatible with google-genai."""
    return [tool["function"] for tool in as_openai_tools()]
