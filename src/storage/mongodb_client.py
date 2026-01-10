"""
MongoDB Client - Async metadata storage for Nan Pipeline.
Uses Motor (async MongoDB driver) for non-blocking operations.
"""

import os
import logging
from typing import Dict, Any, List, Optional
from datetime import datetime
from motor.motor_asyncio import AsyncIOMotorClient
from pymongo import ASCENDING, DESCENDING
from dotenv import load_dotenv

load_dotenv()
logger = logging.getLogger(__name__)


class MongoDBClient:
    """
    Async MongoDB client for metadata storage.
    Stores document metadata separately from vector embeddings.
    """
    
    def __init__(
        self,
        uri: Optional[str] = None,
        database: Optional[str] = None
    ):
        self.uri = uri or os.getenv("MONGODB_URI", "mongodb://localhost:27017")
        self.database_name = database or os.getenv("MONGODB_DATABASE", "nan_pipeline")
        
        self._client: Optional[AsyncIOMotorClient] = None
        self._db = None
    
    async def connect(self) -> None:
        """Establish connection to MongoDB."""
        if self._client is None:
            self._client = AsyncIOMotorClient(self.uri)
            self._db = self._client[self.database_name]
            
            # Create indexes
            await self._create_indexes()
            logger.info(f"Connected to MongoDB: {self.database_name}")
    
    async def _create_indexes(self) -> None:
        """Create indexes for common queries."""
        # Documents collection
        docs = self._db["documents"]
        await docs.create_index([("doc_id", ASCENDING)], unique=True)
        await docs.create_index([("category", ASCENDING)])
        await docs.create_index([("created_at", DESCENDING)])
        await docs.create_index([("status", ASCENDING)])
        
        # Pipeline stats collection
        stats = self._db["pipeline_stats"]
        await stats.create_index([("timestamp", DESCENDING)])
    
    async def close(self) -> None:
        """Close MongoDB connection."""
        if self._client:
            self._client.close()
            self._client = None
            self._db = None
    
    @property
    def documents(self):
        """Get documents collection."""
        return self._db["documents"]
    
    @property
    def stats(self):
        """Get pipeline stats collection."""
        return self._db["pipeline_stats"]
    
    # ==========================================
    # Document Operations
    # ==========================================
    
    async def insert_document(self, doc: Dict[str, Any]) -> str:
        """
        Insert a new document metadata.
        
        Args:
            doc: Document with at least 'doc_id', 'title', 'category'
            
        Returns:
            Inserted document ID
        """
        await self.connect()
        
        doc["created_at"] = doc.get("created_at", datetime.utcnow())
        doc["updated_at"] = datetime.utcnow()
        doc["status"] = doc.get("status", "processed")
        
        result = await self.documents.update_one(
            {"doc_id": doc["doc_id"]},
            {"$set": doc},
            upsert=True
        )
        
        logger.debug(f"Upserted document: {doc.get('doc_id')}")
        return doc["doc_id"]
    
    async def insert_many(self, docs: List[Dict[str, Any]]) -> int:
        """Insert multiple documents."""
        await self.connect()
        
        now = datetime.utcnow()
        for doc in docs:
            doc["created_at"] = doc.get("created_at", now)
            doc["updated_at"] = now
            doc["status"] = doc.get("status", "processed")
        
        # Use bulk upsert
        from pymongo import UpdateOne
        operations = [
            UpdateOne(
                {"doc_id": doc["doc_id"]},
                {"$set": doc},
                upsert=True
            )
            for doc in docs
        ]
        
        result = await self.documents.bulk_write(operations)
        logger.info(f"Bulk upserted {result.upserted_count + result.modified_count} documents")
        return result.upserted_count + result.modified_count
    
    async def find_by_id(self, doc_id: str) -> Optional[Dict[str, Any]]:
        """Find document by ID."""
        await self.connect()
        return await self.documents.find_one({"doc_id": doc_id})
    
    async def find_by_filter(
        self,
        filter_dict: Dict[str, Any],
        limit: int = 100,
        skip: int = 0
    ) -> List[Dict[str, Any]]:
        """Find documents by filter."""
        await self.connect()
        
        cursor = self.documents.find(filter_dict).skip(skip).limit(limit)
        return await cursor.to_list(length=limit)
    
    async def find_by_category(self, category: str, limit: int = 100) -> List[Dict[str, Any]]:
        """Find documents by category."""
        return await self.find_by_filter({"category": category}, limit=limit)
    
    async def get_all_ids(self, filter_dict: Optional[Dict[str, Any]] = None) -> List[str]:
        """Get all document IDs (for Qdrant filtering)."""
        await self.connect()
        
        query = filter_dict or {}
        cursor = self.documents.find(query, {"doc_id": 1})
        docs = await cursor.to_list(length=10000)
        return [doc["doc_id"] for doc in docs]
    
    async def update_status(self, doc_id: str, status: str) -> bool:
        """Update document status."""
        await self.connect()
        
        result = await self.documents.update_one(
            {"doc_id": doc_id},
            {"$set": {"status": status, "updated_at": datetime.utcnow()}}
        )
        return result.modified_count > 0
    
    async def count_documents(self, filter_dict: Optional[Dict[str, Any]] = None) -> int:
        """Count documents matching filter."""
        await self.connect()
        return await self.documents.count_documents(filter_dict or {})
    
    # ==========================================
    # Pipeline Stats Operations
    # ==========================================
    
    async def log_pipeline_stats(
        self,
        records_processed: int,
        errors: int,
        api_calls: int,
        tokens_used: int = 0
    ) -> None:
        """Log pipeline run statistics."""
        await self.connect()
        
        await self.stats.insert_one({
            "timestamp": datetime.utcnow(),
            "records_processed": records_processed,
            "errors": errors,
            "api_calls": api_calls,
            "tokens_used": tokens_used
        })
    
    async def get_stats_summary(self, days: int = 7) -> Dict[str, Any]:
        """Get aggregated stats for last N days."""
        await self.connect()
        
        from datetime import timedelta
        since = datetime.utcnow() - timedelta(days=days)
        
        pipeline = [
            {"$match": {"timestamp": {"$gte": since}}},
            {"$group": {
                "_id": None,
                "total_records": {"$sum": "$records_processed"},
                "total_errors": {"$sum": "$errors"},
                "total_api_calls": {"$sum": "$api_calls"},
                "total_tokens": {"$sum": "$tokens_used"},
                "runs": {"$sum": 1}
            }}
        ]
        
        result = await self.stats.aggregate(pipeline).to_list(length=1)
        if result:
            return result[0]
        return {
            "total_records": 0,
            "total_errors": 0,
            "total_api_calls": 0,
            "total_tokens": 0,
            "runs": 0
        }


# Singleton instance for convenience
_mongo_client: Optional[MongoDBClient] = None


async def get_mongo_client() -> MongoDBClient:
    """Get global MongoDB client instance."""
    global _mongo_client
    if _mongo_client is None:
        _mongo_client = MongoDBClient()
        await _mongo_client.connect()
    return _mongo_client


if __name__ == "__main__":
    import asyncio
    
    logging.basicConfig(level=logging.INFO)
    
    async def test():
        client = MongoDBClient()
        await client.connect()
        
        # Test insert
        doc_id = await client.insert_document({
            "doc_id": "test_001",
            "title": "ทดสอบระบบ",
            "category": "test",
            "content": "เนื้อหาทดสอบ"
        })
        print(f"Inserted: {doc_id}")
        
        # Test find
        doc = await client.find_by_id("test_001")
        print(f"Found: {doc}")
        
        # Test count
        count = await client.count_documents()
        print(f"Total documents: {count}")
        
        await client.close()
    
    asyncio.run(test())
