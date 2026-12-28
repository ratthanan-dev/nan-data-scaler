"""Zero-dependency Python client for Thai Open Government Data Hub (Nan Pilot)."""

from __future__ import annotations

import json
import os
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional


class GovDataClient:
    """Connect any Python app or LLM (OpenAI, Gemini, Claude, Ollama, LangChain) to the Hub."""

    def __init__(self, base_url: Optional[str] = None, timeout: int = 15):
        self.base_url = (
            base_url
            or os.getenv(
                "GOVDATA_API_URL",
                "https://nan-gov-data-hub-16017480817.asia-southeast1.run.app",
            )
        ).rstrip("/")
        self.timeout = timeout

    def _get(self, path: str, params: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        url = f"{self.base_url}{path}"
        if params:
            clean = {k: v for k, v in params.items() if v is not None and v != ""}
            if clean:
                url = f"{url}?{urllib.parse.urlencode(clean)}"
        req = urllib.request.Request(url, headers={"User-Agent": "thai-gov-data-py/2.1"})
        with urllib.request.urlopen(req, timeout=self.timeout) as resp:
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


def as_openai_tools() -> List[Dict[str, Any]]:
    """Return OpenAI-compatible function-calling tool definitions."""
    return [
        {
            "type": "function",
            "function": {
                "name": "search_gov_data",
                "description": "Search Thai government open datasets, news, and structured tables (Upper North 9 provinces).",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": {"type": "string", "description": "Keyword in Thai or English"},
                        "province": {"type": "string", "default": "all"},
                        "category": {"type": "string"},
                        "limit": {"type": "integer", "default": 10},
                    },
                    "required": ["query"],
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "get_realtime_environment",
                "description": "Get latest PM2.5, AQI, river water levels, 24h rainfall, major dam storage, 24h wildfire hotspots, and weather observations.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "province": {"type": "string", "default": "all"},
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
                            ],
                            "default": "all",
                        },
                    },
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "query_tabular_data",
                "description": "Query exact structured table rows inside a government dataset.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "dataset_id": {"type": "string"},
                        "q": {"type": "string", "default": ""},
                        "limit": {"type": "integer", "default": 30},
                    },
                    "required": ["dataset_id"],
                },
            },
        },
    ]


def as_gemini_tools() -> List[Dict[str, Any]]:
    """Return Gemini function_declarations compatible with google-genai."""
    return [tool["function"] for tool in as_openai_tools()]
