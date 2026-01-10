"""
Qdrant Vector Store - Semantic search with bge-m3 multilingual embeddings.
Optimized for Thai language search.
"""

import os
import uuid
import logging
from typing import List, Dict, Any, Optional
from dotenv import load_dotenv

from qdrant_client import QdrantClient
from qdrant_client.http import models
from qdrant_client.http.models import (
    Distance,
    VectorParams,
    PointStruct,
    Filter,
    FieldCondition,
    MatchValue,
    MatchAny
)

load_dotenv()
logger = logging.getLogger(__name__)


class QdrantStore:
    """
    Qdrant vector store with bge-m3 embeddings.
    Supports semantic search with metadata filtering.
    """
    
    def __init__(
        self,
        host: Optional[str] = None,
        port: Optional[int] = None,
        collection_name: Optional[str] = None
    ):
        self.host = host or os.getenv("QDRANT_HOST", "localhost")
        self.port = port or int(os.getenv("QDRANT_PORT", "6333"))
        self.collection_name = collection_name or os.getenv("QDRANT_COLLECTION", "nan_vectors")
        
        self._client: Optional[QdrantClient] = None
        self._embedding_model = None
        self._embedding_dim = 1024  # bge-m3 dimension
    
    def _get_client(self) -> QdrantClient:
        """Get Qdrant client (lazy initialization)."""
        if self._client is None:
            self._client = QdrantClient(host=self.host, port=self.port)
            logger.info(f"Connected to Qdrant: {self.host}:{self.port}")
        return self._client
    
    def _get_embedding_model(self):
        """Load bge-m3 embedding model (lazy loading)."""
        if self._embedding_model is None:
            try:
                from FlagEmbedding import BGEM3FlagModel
                
                model_name = os.getenv("EMBEDDING_MODEL", "BAAI/bge-m3")
                logger.info(f"Loading embedding model: {model_name}")
                
                self._embedding_model = BGEM3FlagModel(
                    model_name,
                    use_fp16=True  # Use half precision for speed
                )
                logger.info("bge-m3 model loaded successfully")
                
            except ImportError:
                logger.warning("FlagEmbedding not available, using sentence-transformers fallback")
                from sentence_transformers import SentenceTransformer
                
                self._embedding_model = SentenceTransformer("BAAI/bge-m3")
                self._embedding_dim = 1024
        
        return self._embedding_model
    
    def _embed(self, texts: List[str]) -> List[List[float]]:
        """Generate embeddings for texts."""
        model = self._get_embedding_model()
        
        if hasattr(model, 'encode'):
            # FlagEmbedding model
            embeddings = model.encode(
                texts,
                return_dense=True,
                return_sparse=False,
                return_colbert_vecs=False
            )
            if isinstance(embeddings, dict):
                return embeddings['dense_vecs'].tolist()
            return embeddings.tolist()
        else:
            # sentence-transformers fallback
            return model.encode(texts).tolist()
    
    def create_collection(self, recreate: bool = False) -> None:
        """Create or recreate the collection."""
        client = self._get_client()
        
        collections = client.get_collections().collections
        exists = any(c.name == self.collection_name for c in collections)
        
        if exists and recreate:
            client.delete_collection(self.collection_name)
            logger.info(f"Deleted existing collection: {self.collection_name}")
            exists = False
        
        if not exists:
            client.create_collection(
                collection_name=self.collection_name,
                vectors_config=VectorParams(
                    size=self._embedding_dim,
                    distance=Distance.COSINE
                )
            )
            logger.info(f"Created collection: {self.collection_name}")
    
    def ensure_collection(self) -> None:
        """Ensure collection exists."""
        self.create_collection(recreate=False)
    
    def upsert_documents(self, documents: List[Dict[str, Any]]) -> int:
        """
        Upsert documents to Qdrant.
        
        Args:
            documents: List of dicts with 'doc_id', 'content', and optional metadata
            
        Returns:
            Number of documents upserted
        """
        if not documents:
            return 0
        
        client = self._get_client()
        self.ensure_collection()
        
        # Extract content for embedding
        contents = [doc.get("content", "") for doc in documents]
        embeddings = self._embed(contents)
        
        # Prepare points
        points = []
        for doc, embedding in zip(documents, embeddings):
            doc_id = doc.get("doc_id", str(uuid.uuid4()))
            
            # Build payload (metadata)
            payload = {
                "doc_id": doc_id,
                "content": doc.get("content", "")[:1000],  # Store truncated content
                "title": doc.get("title", ""),
                "category": doc.get("category", ""),
            }
            
            # Add any extra metadata
            for key, value in doc.items():
                if key not in ["doc_id", "content", "embedding"]:
                    payload[key] = value
            
            points.append(PointStruct(
                id=doc_id,
                vector=embedding,
                payload=payload
            ))
        
        # Upsert in batches
        batch_size = 100
        for i in range(0, len(points), batch_size):
            batch = points[i:i + batch_size]
            client.upsert(
                collection_name=self.collection_name,
                points=batch
            )
        
        logger.info(f"Upserted {len(points)} documents to Qdrant")
        return len(points)
    
    def search(
        self,
        query: str,
        limit: int = 5,
        category: Optional[str] = None,
        doc_ids: Optional[List[str]] = None,
        score_threshold: float = 0.0
    ) -> List[Dict[str, Any]]:
        """
        Semantic search with optional filtering.
        
        Args:
            query: Search query text
            limit: Maximum number of results
            category: Filter by category (optional)
            doc_ids: Filter by specific document IDs (optional)
            score_threshold: Minimum score threshold
            
        Returns:
            List of search results with score and metadata
        """
        client = self._get_client()
        
        # Generate query embedding
        query_embedding = self._embed([query])[0]
        
        # Build filter
        filter_conditions = []
        
        if category:
            filter_conditions.append(
                FieldCondition(key="category", match=MatchValue(value=category))
            )
        
        if doc_ids:
            filter_conditions.append(
                FieldCondition(key="doc_id", match=MatchAny(any=doc_ids))
            )
        
        query_filter = None
        if filter_conditions:
            query_filter = Filter(must=filter_conditions)
        
        # Search
        results = client.search(
            collection_name=self.collection_name,
            query_vector=query_embedding,
            limit=limit,
            query_filter=query_filter,
            score_threshold=score_threshold
        )
        
        # Format results
        formatted = []
        for hit in results:
            formatted.append({
                "doc_id": hit.id,
                "score": hit.score,
                **hit.payload
            })
        
        return formatted
    
    def delete_documents(self, doc_ids: List[str]) -> int:
        """Delete documents by IDs."""
        client = self._get_client()
        
        client.delete(
            collection_name=self.collection_name,
            points_selector=models.PointIdsList(points=doc_ids)
        )
        
        logger.info(f"Deleted {len(doc_ids)} documents from Qdrant")
        return len(doc_ids)
    
    def get_collection_info(self) -> Dict[str, Any]:
        """Get collection statistics."""
        client = self._get_client()
        
        info = client.get_collection(self.collection_name)
        return {
            "name": self.collection_name,
            "vectors_count": info.vectors_count,
            "points_count": info.points_count,
            "status": info.status.value
        }


# Singleton instance
_qdrant_store: Optional[QdrantStore] = None


def get_qdrant_store() -> QdrantStore:
    """Get global Qdrant store instance."""
    global _qdrant_store
    if _qdrant_store is None:
        _qdrant_store = QdrantStore()
    return _qdrant_store


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    
    store = QdrantStore()
    store.create_collection(recreate=True)
    
    # Test upsert
    docs = [
        {
            "doc_id": "wat_phumin_001",
            "content": "วัดภูมินทร์ เป็นวัดที่สำคัญในจังหวัดน่าน มีจิตรกรรมฝาผนังปู่ม่านย่าม่านที่มีชื่อเสียง",
            "title": "วัดภูมินทร์",
            "category": "attraction"
        },
        {
            "doc_id": "khao_soi_001",
            "content": "ข้าวซอย เป็นอาหารพื้นเมืองภาคเหนือ มีเส้นบะหมี่ในน้ำแกงกะทิ",
            "title": "ข้าวซอย",
            "category": "food"
        }
    ]
    
    store.upsert_documents(docs)
    
    # Test search
    print("\n=== Search: วัด ===")
    results = store.search("วัดเก่าแก่ในน่าน", limit=3)
    for r in results:
        print(f"  {r['title']}: {r['score']:.4f}")
    
    # Test with filter
    print("\n=== Search with category filter ===")
    results = store.search("อาหาร", category="food", limit=3)
    for r in results:
        print(f"  {r['title']}: {r['score']:.4f}")
    
    # Collection info
    print("\n=== Collection Info ===")
    print(store.get_collection_info())
