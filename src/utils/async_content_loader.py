"""
Async Content Loader - Pipelining for high-throughput data collection.
Uses aiohttp + asyncio to download multiple files concurrently.

Network: [โหลด 1][โหลด 2][โหลด 3][โหลด 4][โหลด 5]...
AI Layer:      [ AI 1 ][ AI 2 ][ AI 3 ][ AI 4 ][ AI 5 ]...
"""

import asyncio
import aiohttp
import logging
from io import BytesIO
from typing import Optional, List, Dict, Any, AsyncGenerator
from dataclasses import dataclass
import pandas as pd
from pypdf import PdfReader

logger = logging.getLogger(__name__)


@dataclass
class FetchResult:
    """Result of a single fetch operation."""
    url: str
    content: Optional[str]
    success: bool
    error: Optional[str] = None
    file_format: Optional[str] = None


class AsyncContentLoader:
    """
    Asynchronous content loader for parallel downloads.
    Implements pre-fetch queue pattern for AI pipelining.
    """
    
    def __init__(
        self,
        timeout: int = 30,
        max_chars: int = 15000,
        concurrency_limit: int = 5
    ):
        self.timeout = aiohttp.ClientTimeout(total=timeout)
        self.max_chars = max_chars
        self.concurrency_limit = concurrency_limit
        self._semaphore: Optional[asyncio.Semaphore] = None
    
    async def _get_semaphore(self) -> asyncio.Semaphore:
        """Lazy initialization of semaphore."""
        if self._semaphore is None:
            self._semaphore = asyncio.Semaphore(self.concurrency_limit)
        return self._semaphore
    
    async def fetch_single(
        self,
        session: aiohttp.ClientSession,
        url: str,
        file_format: str
    ) -> FetchResult:
        """
        Fetch and extract content from a single URL.
        Uses semaphore to limit concurrent requests.
        """
        semaphore = await self._get_semaphore()
        
        async with semaphore:
            try:
                logger.info(f"[Async] Downloading: {url}")
                async with session.get(url) as response:
                    response.raise_for_status()
                    content_bytes = await response.read()
                    
                    content_lower = file_format.lower()
                    extracted_text = None
                    
                    if "pdf" in content_lower:
                        extracted_text = self._extract_pdf(content_bytes)
                    elif "csv" in content_lower:
                        extracted_text = self._extract_csv(content_bytes)
                    elif "xls" in content_lower or "xlsx" in content_lower:
                        extracted_text = self._extract_excel(content_bytes)
                    elif "zip" in content_lower:
                        extracted_text = "Content skipped: ZIP format not supported."
                    else:
                        content_type = response.headers.get("Content-Type", "").lower()
                        if "text" in content_type or "json" in content_type or "xml" in content_type:
                            extracted_text = (await response.text())[:self.max_chars]
                        else:
                            extracted_text = f"Content skipped: Unsupported format ({content_type})"
                    
                    return FetchResult(
                        url=url,
                        content=extracted_text,
                        success=True,
                        file_format=file_format
                    )
                    
            except asyncio.TimeoutError:
                logger.warning(f"[Async] Timeout: {url}")
                return FetchResult(url=url, content=None, success=False, error="Timeout")
            except Exception as e:
                logger.warning(f"[Async] Error fetching {url}: {e}")
                return FetchResult(url=url, content=None, success=False, error=str(e))
    
    async def fetch_batch(
        self,
        urls_with_formats: List[Dict[str, str]]
    ) -> List[FetchResult]:
        """
        Fetch multiple URLs concurrently.
        
        Args:
            urls_with_formats: List of dicts with 'url' and 'format' keys
            
        Returns:
            List of FetchResult objects
        """
        async with aiohttp.ClientSession(timeout=self.timeout) as session:
            tasks = [
                self.fetch_single(session, item["url"], item.get("format", "text"))
                for item in urls_with_formats
            ]
            results = await asyncio.gather(*tasks, return_exceptions=True)
            
            # Handle any exceptions that weren't caught
            processed_results = []
            for i, result in enumerate(results):
                if isinstance(result, Exception):
                    processed_results.append(FetchResult(
                        url=urls_with_formats[i]["url"],
                        content=None,
                        success=False,
                        error=str(result)
                    ))
                else:
                    processed_results.append(result)
            
            return processed_results
    
    async def fetch_stream(
        self,
        urls_with_formats: List[Dict[str, str]]
    ) -> AsyncGenerator[FetchResult, None]:
        """
        Stream fetch results as they complete (for AI pipelining).
        Yields results as soon as each download finishes.
        """
        async with aiohttp.ClientSession(timeout=self.timeout) as session:
            tasks = {
                asyncio.create_task(
                    self.fetch_single(session, item["url"], item.get("format", "text"))
                ): item
                for item in urls_with_formats
            }
            
            while tasks:
                done, pending = await asyncio.wait(
                    tasks.keys(),
                    return_when=asyncio.FIRST_COMPLETED
                )
                
                for task in done:
                    try:
                        result = task.result()
                        yield result
                    except Exception as e:
                        item = tasks[task]
                        yield FetchResult(
                            url=item["url"],
                            content=None,
                            success=False,
                            error=str(e)
                        )
                    finally:
                        del tasks[task]
    
    def _extract_pdf(self, file_bytes: bytes) -> str:
        """Extract text from PDF bytes."""
        try:
            reader = PdfReader(BytesIO(file_bytes))
            text = ""
            for page in reader.pages:
                page_text = page.extract_text()
                if page_text:
                    text += page_text + "\n"
            return text[:self.max_chars]
        except Exception as e:
            logger.error(f"PDF extraction error: {e}")
            return ""
    
    def _extract_csv(self, file_bytes: bytes) -> str:
        """Extract text from CSV bytes."""
        try:
            df = pd.read_csv(BytesIO(file_bytes))
            return df.to_string()[:self.max_chars]
        except Exception as e:
            logger.error(f"CSV extraction error: {e}")
            return ""
    
    def _extract_excel(self, file_bytes: bytes) -> str:
        """Extract text from Excel bytes."""
        try:
            df = pd.read_excel(BytesIO(file_bytes))
            return df.to_string()[:self.max_chars]
        except Exception as e:
            logger.error(f"Excel extraction error: {e}")
            return ""


# ============================================================
# Pre-fetch Queue for AI Pipelining
# ============================================================

class PreFetchQueue:
    """
    Queue that pre-fetches content ahead of AI processing.
    Allows network and AI to work in parallel.
    """
    
    def __init__(
        self,
        loader: AsyncContentLoader,
        queue_size: int = 10
    ):
        self.loader = loader
        self.queue_size = queue_size
        self._queue: asyncio.Queue[FetchResult] = asyncio.Queue(maxsize=queue_size)
        self._producer_task: Optional[asyncio.Task] = None
        self._stop_event = asyncio.Event()
    
    async def start(self, urls_with_formats: List[Dict[str, str]]) -> None:
        """Start pre-fetching URLs in the background."""
        self._stop_event.clear()
        self._producer_task = asyncio.create_task(
            self._produce(urls_with_formats)
        )
    
    async def _produce(self, urls_with_formats: List[Dict[str, str]]) -> None:
        """Background task that fetches and queues results."""
        async for result in self.loader.fetch_stream(urls_with_formats):
            if self._stop_event.is_set():
                break
            await self._queue.put(result)
        
        # Signal end of queue
        await self._queue.put(None)  # type: ignore
    
    async def get_next(self) -> Optional[FetchResult]:
        """Get next fetched result (for AI processing)."""
        result = await self._queue.get()
        return result
    
    async def stop(self) -> None:
        """Stop pre-fetching."""
        self._stop_event.set()
        if self._producer_task:
            self._producer_task.cancel()
            try:
                await self._producer_task
            except asyncio.CancelledError:
                pass


# ============================================================
# Convenience Functions
# ============================================================

async def fetch_all(urls_with_formats: List[Dict[str, str]], **kwargs) -> List[FetchResult]:
    """
    Convenience function to fetch all URLs.
    
    Example:
        results = await fetch_all([
            {"url": "https://example.com/file.pdf", "format": "pdf"},
            {"url": "https://example.com/data.csv", "format": "csv"},
        ])
    """
    loader = AsyncContentLoader(**kwargs)
    return await loader.fetch_batch(urls_with_formats)


def run_fetch_all(urls_with_formats: List[Dict[str, str]], **kwargs) -> List[FetchResult]:
    """
    Synchronous wrapper for fetch_all.
    Use this from non-async code.
    """
    return asyncio.run(fetch_all(urls_with_formats, **kwargs))


if __name__ == "__main__":
    # Test
    import time
    
    logging.basicConfig(level=logging.INFO)
    
    test_urls = [
        {"url": "https://httpbin.org/delay/1", "format": "json"},
        {"url": "https://httpbin.org/delay/1", "format": "json"},
        {"url": "https://httpbin.org/delay/1", "format": "json"},
        {"url": "https://httpbin.org/delay/1", "format": "json"},
        {"url": "https://httpbin.org/delay/1", "format": "json"},
    ]
    
    print("=== Async Test (should take ~1-2 seconds) ===")
    start = time.time()
    results = run_fetch_all(test_urls, concurrency_limit=5)
    elapsed = time.time() - start
    
    print(f"Fetched {len(results)} URLs in {elapsed:.2f}s")
    print(f"Success: {sum(1 for r in results if r.success)}")
    print(f"Failed: {sum(1 for r in results if not r.success)}")
