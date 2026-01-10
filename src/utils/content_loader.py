import requests
import pandas as pd
import logging
from io import BytesIO
from pypdf import PdfReader
from typing import Optional, Union

logger = logging.getLogger(__name__)

class ContentLoader:
    def __init__(self, timeout: int = 30, max_chars: int = 15000):
        self.timeout = timeout
        self.max_chars = max_chars

    def fetch_content(self, url: str, file_format: str) -> Optional[str]:
        """
        Downloads and extracts text from a given URL based on format.
        """
        try:
            logger.info(f"Downloading resource: {url}")
            response = requests.get(url, timeout=self.timeout)
            response.raise_for_status()
            
            content_lower = file_format.lower()
            
            if "pdf" in content_lower:
                return self._extract_pdf(response.content)
            elif "csv" in content_lower:
                return self._extract_csv(response.content)
            elif "xls" in content_lower or "xlsx" in content_lower:
                return self._extract_excel(response.content)
            elif "zip" in content_lower:
                return "Content skipped: ZIP format not supported."
            else:
                # Text fallback - strict check for text content
                content_type = response.headers.get("Content-Type", "").lower()
                if "text" in content_type or "json" in content_type or "xml" in content_type:
                     return response.text[:self.max_chars]
                else:
                     return f"Content skipped: Unsupported format ({content_type})"
                
        except Exception as e:
            logger.warning(f"Failed to fetch/extract content from {url}: {e}")
            return None

    def _extract_pdf(self, file_bytes: bytes) -> str:
        try:
            reader = PdfReader(BytesIO(file_bytes))
            text = ""
            for page in reader.pages:
                text += page.extract_text() + "\n"
            
            return text[:self.max_chars]
        except Exception as e:
            logger.error(f"PDF extraction error: {e}")
            return ""

    def _extract_csv(self, file_bytes: bytes) -> str:
        try:
            df = pd.read_csv(BytesIO(file_bytes))
            return df.to_string()[:self.max_chars]
        except Exception as e:
            logger.error(f"CSV extraction error: {e}")
            return ""

    def _extract_excel(self, file_bytes: bytes) -> str:
        try:
            df = pd.read_excel(BytesIO(file_bytes))
            return df.to_string()[:self.max_chars]
        except Exception as e:
            logger.error(f"Excel extraction error: {e}")
            return ""
