"""
Redis Cache - High-speed caching layer with SHA-256 hashing.
Used for caching AI responses and search results.
"""

import os
import json
import hashlib
import logging
from typing import Any, Optional, List
from datetime import timedelta
import redis
from dotenv import load_dotenv

load_dotenv()
logger = logging.getLogger(__name__)


class RedisCache:
    """
    Redis-based cache with SHA-256 key hashing.
    Supports TTL, pattern invalidation, and rate limiting.
    """
    
    def __init__(
        self,
        url: Optional[str] = None,
        default_ttl: int = 300  # 5 minutes
    ):
        self.url = url or os.getenv("REDIS_URL", "redis://localhost:6379")
        self.default_ttl = int(os.getenv("REDIS_TTL_SECONDS", default_ttl))
        
        self._client: Optional[redis.Redis] = None
    
    def connect(self) -> redis.Redis:
        """Get Redis connection (lazy initialization)."""
        if self._client is None:
            self._client = redis.from_url(
                self.url,
                decode_responses=True
            )
            logger.info(f"Connected to Redis: {self.url}")
        return self._client
    
    def close(self) -> None:
        """Close Redis connection."""
        if self._client:
            self._client.close()
            self._client = None
    
    # ==========================================
    # Hash Functions
    # ==========================================
    
    @staticmethod
    def make_hash(data: Any) -> str:
        """
        Create SHA-256 hash from any data.
        Used for creating cache keys from input data.
        """
        if isinstance(data, str):
            payload = data
        else:
            payload = json.dumps(data, sort_keys=True, ensure_ascii=False)
        
        return hashlib.sha256(payload.encode("utf-8")).hexdigest()
    
    @staticmethod
    def make_cache_key(prefix: str, *args: Any) -> str:
        """
        Create cache key with prefix and hashed arguments.
        
        Example:
            key = cache.make_cache_key("search", query, category)
            # Returns: "search:a1b2c3d4..."
        """
        combined = "|".join(str(arg) for arg in args)
        hash_suffix = RedisCache.make_hash(combined)[:16]  # Use first 16 chars
        return f"{prefix}:{hash_suffix}"
    
    # ==========================================
    # Basic Cache Operations
    # ==========================================
    
    def get(self, key: str) -> Optional[Any]:
        """Get value from cache."""
        client = self.connect()
        value = client.get(key)
        
        if value is None:
            return None
        
        try:
            return json.loads(value)
        except json.JSONDecodeError:
            return value
    
    def set(
        self,
        key: str,
        value: Any,
        ttl: Optional[int] = None
    ) -> bool:
        """
        Set value in cache with TTL.
        
        Args:
            key: Cache key
            value: Value to cache (will be JSON serialized)
            ttl: Time-to-live in seconds (defaults to default_ttl)
        """
        client = self.connect()
        ttl = ttl or self.default_ttl
        
        if isinstance(value, (dict, list)):
            value = json.dumps(value, ensure_ascii=False)
        
        return client.setex(key, ttl, value)
    
    def delete(self, key: str) -> bool:
        """Delete a key from cache."""
        client = self.connect()
        return client.delete(key) > 0
    
    def exists(self, key: str) -> bool:
        """Check if key exists in cache."""
        client = self.connect()
        return client.exists(key) > 0
    
    # ==========================================
    # AI Response Caching
    # ==========================================
    
    def get_ai_response(self, input_text: str) -> Optional[str]:
        """
        Get cached AI response for given input.
        Uses SHA-256 hash of input as key.
        """
        key = f"ai:{self.make_hash(input_text)}"
        return self.get(key)
    
    def set_ai_response(
        self,
        input_text: str,
        output_text: str,
        ttl: int = 3600  # 1 hour default for AI responses
    ) -> bool:
        """
        Cache AI response.
        
        Args:
            input_text: The input sent to AI
            output_text: The response from AI
            ttl: Cache duration in seconds
        """
        key = f"ai:{self.make_hash(input_text)}"
        return self.set(key, output_text, ttl)
    
    # ==========================================
    # Search Result Caching
    # ==========================================
    
    def get_search_results(
        self,
        query: str,
        category: Optional[str] = None
    ) -> Optional[List[dict]]:
        """Get cached search results."""
        key = self.make_cache_key("search", query, category or "all")
        return self.get(key)
    
    def set_search_results(
        self,
        query: str,
        results: List[dict],
        category: Optional[str] = None,
        ttl: int = 300  # 5 minutes
    ) -> bool:
        """Cache search results."""
        key = self.make_cache_key("search", query, category or "all")
        return self.set(key, results, ttl)
    
    # ==========================================
    # Invalidation
    # ==========================================
    
    def invalidate_pattern(self, pattern: str) -> int:
        """
        Delete all keys matching pattern.
        
        Args:
            pattern: Redis pattern (e.g., "search:*", "ai:*")
            
        Returns:
            Number of keys deleted
        """
        client = self.connect()
        keys = list(client.scan_iter(match=pattern))
        
        if keys:
            deleted = client.delete(*keys)
            logger.info(f"Invalidated {deleted} keys matching '{pattern}'")
            return deleted
        return 0
    
    def invalidate_search_cache(self) -> int:
        """Invalidate all search caches."""
        return self.invalidate_pattern("search:*")
    
    def invalidate_ai_cache(self) -> int:
        """Invalidate all AI response caches."""
        return self.invalidate_pattern("ai:*")
    
    # ==========================================
    # Rate Limiting
    # ==========================================
    
    def check_rate_limit(
        self,
        key: str,
        max_requests: int,
        window_seconds: int = 60
    ) -> tuple[bool, int]:
        """
        Check if rate limit is exceeded.
        
        Args:
            key: Unique identifier (e.g., "api:gemini")
            max_requests: Maximum requests allowed in window
            window_seconds: Time window in seconds
            
        Returns:
            Tuple of (is_allowed, remaining_requests)
        """
        client = self.connect()
        rate_key = f"rate:{key}"
        
        current = client.incr(rate_key)
        if current == 1:
            client.expire(rate_key, window_seconds)
        
        remaining = max(0, max_requests - current)
        is_allowed = current <= max_requests
        
        return is_allowed, remaining
    
    def get_rate_limit_remaining(self, key: str, max_requests: int) -> int:
        """Get remaining requests for rate limit key."""
        client = self.connect()
        rate_key = f"rate:{key}"
        current = int(client.get(rate_key) or 0)
        return max(0, max_requests - current)
    
    # ==========================================
    # Pipeline Stats (for Dashboard)
    # ==========================================
    
    def increment_stat(self, stat_name: str, amount: int = 1) -> int:
        """Increment a pipeline statistic."""
        client = self.connect()
        key = f"stats:{stat_name}"
        return client.incrby(key, amount)
    
    def get_stat(self, stat_name: str) -> int:
        """Get a pipeline statistic."""
        client = self.connect()
        key = f"stats:{stat_name}"
        value = client.get(key)
        return int(value) if value else 0
    
    def get_all_stats(self) -> dict:
        """Get all pipeline statistics."""
        client = self.connect()
        keys = list(client.scan_iter(match="stats:*"))
        
        stats = {}
        for key in keys:
            stat_name = key.replace("stats:", "")
            stats[stat_name] = int(client.get(key) or 0)
        
        return stats
    
    def reset_stats(self) -> int:
        """Reset all statistics."""
        return self.invalidate_pattern("stats:*")


# Singleton instance
_redis_cache: Optional[RedisCache] = None


def get_redis_cache() -> RedisCache:
    """Get global Redis cache instance."""
    global _redis_cache
    if _redis_cache is None:
        _redis_cache = RedisCache()
    return _redis_cache


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    
    cache = RedisCache()
    
    # Test hash
    print("=== Hash Test ===")
    hash1 = cache.make_hash("วัดภูมินทร์ น่าน")
    print(f"Hash: {hash1}")
    
    # Test cache
    print("\n=== Cache Test ===")
    cache.set("test:key1", {"name": "ทดสอบ", "value": 123})
    result = cache.get("test:key1")
    print(f"Cached: {result}")
    
    # Test AI cache
    print("\n=== AI Cache Test ===")
    cache.set_ai_response("วัดภูมินทร์อยู่ที่ไหน", "วัดภูมินทร์ตั้งอยู่ในอำเภอเมืองน่าน")
    response = cache.get_ai_response("วัดภูมินทร์อยู่ที่ไหน")
    print(f"AI Response: {response}")
    
    # Test rate limit
    print("\n=== Rate Limit Test ===")
    for i in range(5):
        allowed, remaining = cache.check_rate_limit("test_api", max_requests=3)
        print(f"Request {i+1}: allowed={allowed}, remaining={remaining}")
    
    # Cleanup
    cache.delete("test:key1")
    cache.close()
