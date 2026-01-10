import chromadb
import uuid
from chromadb.utils import embedding_functions
import logging
from typing import List, Dict, Any

logger = logging.getLogger(__name__)

class VectorDB:
    def __init__(self, persist_path: str = "data/chroma_db"):
        self.client = chromadb.PersistentClient(path=persist_path)
        
        # Use Google Generative AI for embeddings if possible, 
        # or default to a lightweight local model for complete "Zero Cost" / Offline capability
        # For this prototype, we'll use Chroma's default Sentence Transformer (free, local)
        self.embedding_fn = embedding_functions.DefaultEmbeddingFunction()
        
        self.collection = self.client.get_or_create_collection(
            name="nan_government_data",
            embedding_function=self.embedding_fn
        )

    def add_documents(self, documents: List[Dict[str, Any]]):
        """
        Adds processed documents to the vector database.
        Expects documents to have 'content', 'metadata', and optionally 'id'.
        """
        if not documents:
            return

        ids = [doc.get("id", str(uuid.uuid4())) for doc in documents]
        contents = [doc.get("content", "") for doc in documents]
        metadatas = [doc.get("metadata", {}) for doc in documents]
        
        # Ensure content is string
        contents = [str(c) for c in contents]

        try:
            self.collection.upsert( # Changed from add to upsert to handle duplicates gracefully
                documents=contents,
                metadatas=metadatas,
                ids=ids
            )
            logger.info(f"Upserted {len(documents)} documents to Vector DB.")
        except Exception as e:
            logger.error(f"Error adding documents to Vector DB: {e}")

    def query(self, query_text: str, n_results: int = 5) -> List[Dict[str, Any]]:
        """
        Searches for relevant documents.
        """
        try:
            results = self.collection.query(
                query_texts=[query_text],
                n_results=n_results
            )
            
            # Formatting results
            formatted_results = []
            if results['documents']:
                for i in range(len(results['documents'][0])):
                    formatted_results.append({
                        "content": results['documents'][0][i],
                        "metadata": results['metadatas'][0][i] if results['metadatas'] else {},
                        "distance": results['distances'][0][i] if results['distances'] else 0.0
                    })
            
            return formatted_results
            
        except Exception as e:
            logger.error(f"Error querying Vector DB: {e}")
            return []

if __name__ == "__main__":
    # Test
    logging.basicConfig(level=logging.INFO)
    db = VectorDB()
    db.add_documents([{"content": "Nan is a province in Thailand.", "metadata": {"source": "test"}}])
    print(db.query("Where is Nan?"))
