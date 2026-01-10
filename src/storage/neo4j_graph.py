"""
Neo4j Knowledge Graph - Entity and relationship storage for GraphRAG.
Stores extracted entities and their relationships from documents.
"""

import os
import logging
from typing import List, Dict, Any, Optional, Tuple
from dotenv import load_dotenv

from neo4j import GraphDatabase
from neo4j.exceptions import ServiceUnavailable

load_dotenv()
logger = logging.getLogger(__name__)


class Neo4jGraph:
    """
    Neo4j-based knowledge graph for storing entities and relationships.
    Used in conjunction with Qdrant for Hybrid RAG + GraphRAG.
    """
    
    def __init__(
        self,
        uri: Optional[str] = None,
        user: Optional[str] = None,
        password: Optional[str] = None
    ):
        self.uri = uri or os.getenv("NEO4J_URI", "bolt://localhost:7687")
        self.user = user or os.getenv("NEO4J_USER", "neo4j")
        self.password = password or os.getenv("NEO4J_PASSWORD", "nanpassword123")
        
        self._driver = None
    
    def connect(self):
        """Establish connection to Neo4j."""
        if self._driver is None:
            self._driver = GraphDatabase.driver(
                self.uri,
                auth=(self.user, self.password)
            )
            # Verify connectivity
            self._driver.verify_connectivity()
            logger.info(f"Connected to Neo4j: {self.uri}")
        return self._driver
    
    def close(self) -> None:
        """Close the Neo4j connection."""
        if self._driver:
            self._driver.close()
            self._driver = None
    
    def _run_query(self, query: str, params: Dict[str, Any] = None) -> List[Dict]:
        """Execute a Cypher query."""
        driver = self.connect()
        with driver.session() as session:
            result = session.run(query, params or {})
            return [record.data() for record in result]
    
    # ==========================================
    # Schema / Constraints
    # ==========================================
    
    def create_constraints(self) -> None:
        """Create uniqueness constraints for entity types."""
        constraints = [
            "CREATE CONSTRAINT IF NOT EXISTS FOR (p:Place) REQUIRE p.id IS UNIQUE",
            "CREATE CONSTRAINT IF NOT EXISTS FOR (p:Person) REQUIRE p.id IS UNIQUE",
            "CREATE CONSTRAINT IF NOT EXISTS FOR (o:Organization) REQUIRE o.id IS UNIQUE",
            "CREATE CONSTRAINT IF NOT EXISTS FOR (e:Event) REQUIRE e.id IS UNIQUE",
            "CREATE CONSTRAINT IF NOT EXISTS FOR (d:Document) REQUIRE d.doc_id IS UNIQUE",
        ]
        
        for constraint in constraints:
            try:
                self._run_query(constraint)
            except Exception as e:
                logger.debug(f"Constraint may already exist: {e}")
        
        logger.info("Neo4j constraints created/verified")
    
    def create_indexes(self) -> None:
        """Create indexes for common queries."""
        indexes = [
            "CREATE INDEX IF NOT EXISTS FOR (p:Place) ON (p.name)",
            "CREATE INDEX IF NOT EXISTS FOR (p:Person) ON (p.name)",
            "CREATE INDEX IF NOT EXISTS FOR (o:Organization) ON (o.name)",
            "CREATE INDEX IF NOT EXISTS FOR (e:Event) ON (e.name)",
        ]
        
        for index in indexes:
            try:
                self._run_query(index)
            except Exception as e:
                logger.debug(f"Index may already exist: {e}")
        
        logger.info("Neo4j indexes created/verified")
    
    def initialize(self) -> None:
        """Initialize schema (constraints and indexes)."""
        self.create_constraints()
        self.create_indexes()
    
    # ==========================================
    # Node Operations
    # ==========================================
    
    def create_entity(
        self,
        entity_type: str,
        entity_id: str,
        name: str,
        properties: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        """
        Create or update an entity node.
        
        Args:
            entity_type: Type of entity (Place, Person, Organization, Event)
            entity_id: Unique identifier
            name: Display name
            properties: Additional properties
            
        Returns:
            Created/updated node data
        """
        props = properties or {}
        props["name"] = name
        props["id"] = entity_id
        
        query = f"""
        MERGE (n:{entity_type} {{id: $entity_id}})
        SET n += $props
        RETURN n
        """
        
        result = self._run_query(query, {"entity_id": entity_id, "props": props})
        return result[0] if result else {}
    
    def create_document_node(
        self,
        doc_id: str,
        title: str,
        category: str,
        properties: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        """Create a document node (source of entities)."""
        props = properties or {}
        props["title"] = title
        props["category"] = category
        
        query = """
        MERGE (d:Document {doc_id: $doc_id})
        SET d += $props
        RETURN d
        """
        
        result = self._run_query(query, {"doc_id": doc_id, "props": props})
        return result[0] if result else {}
    
    # ==========================================
    # Relationship Operations
    # ==========================================
    
    def create_relationship(
        self,
        from_type: str,
        from_id: str,
        to_type: str,
        to_id: str,
        rel_type: str,
        properties: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        """
        Create a relationship between two entities.
        
        Args:
            from_type: Source entity type
            from_id: Source entity ID
            to_type: Target entity type
            to_id: Target entity ID
            rel_type: Relationship type (e.g., LOCATED_IN, CREATED_BY)
            properties: Relationship properties
            
        Returns:
            Created relationship data
        """
        props = properties or {}
        
        # Sanitize relationship type (Neo4j naming rules)
        rel_type = rel_type.upper().replace(" ", "_").replace("-", "_")
        
        query = f"""
        MATCH (a:{from_type} {{id: $from_id}})
        MATCH (b:{to_type} {{id: $to_id}})
        MERGE (a)-[r:{rel_type}]->(b)
        SET r += $props
        RETURN a, r, b
        """
        
        result = self._run_query(query, {
            "from_id": from_id,
            "to_id": to_id,
            "props": props
        })
        return result[0] if result else {}
    
    def link_entity_to_document(
        self,
        entity_type: str,
        entity_id: str,
        doc_id: str
    ) -> Dict[str, Any]:
        """Link an entity to its source document."""
        query = f"""
        MATCH (e:{entity_type} {{id: $entity_id}})
        MATCH (d:Document {{doc_id: $doc_id}})
        MERGE (e)-[r:MENTIONED_IN]->(d)
        RETURN e, r, d
        """
        
        result = self._run_query(query, {
            "entity_id": entity_id,
            "doc_id": doc_id
        })
        return result[0] if result else {}
    
    # ==========================================
    # Query Operations
    # ==========================================
    
    def find_entity(
        self,
        entity_type: str,
        name: str
    ) -> List[Dict[str, Any]]:
        """Find entities by name (fuzzy search)."""
        query = f"""
        MATCH (n:{entity_type})
        WHERE n.name CONTAINS $name
        RETURN n
        LIMIT 10
        """
        
        return self._run_query(query, {"name": name})
    
    def get_related_entities(
        self,
        entity_type: str,
        entity_id: str,
        max_depth: int = 2
    ) -> List[Dict[str, Any]]:
        """Get all entities connected to a given entity."""
        query = f"""
        MATCH (start:{entity_type} {{id: $entity_id}})
        CALL apoc.path.subgraphAll(start, {{maxLevel: $max_depth}})
        YIELD nodes, relationships
        RETURN nodes, relationships
        """
        
        try:
            return self._run_query(query, {
                "entity_id": entity_id,
                "max_depth": max_depth
            })
        except Exception:
            # Fallback without APOC
            query = f"""
            MATCH path = (start:{entity_type} {{id: $entity_id}})-[*1..{max_depth}]-(related)
            RETURN DISTINCT related
            LIMIT 50
            """
            return self._run_query(query, {"entity_id": entity_id})
    
    def find_path(
        self,
        from_type: str,
        from_name: str,
        to_type: str,
        to_name: str,
        max_depth: int = 4
    ) -> List[Dict[str, Any]]:
        """
        Find shortest path between two entities.
        
        Returns:
            Path with nodes and relationships
        """
        query = f"""
        MATCH (start:{from_type}), (end:{to_type})
        WHERE start.name CONTAINS $from_name AND end.name CONTAINS $to_name
        MATCH path = shortestPath((start)-[*1..{max_depth}]-(end))
        RETURN path
        LIMIT 5
        """
        
        return self._run_query(query, {
            "from_name": from_name,
            "to_name": to_name
        })
    
    def get_context_for_query(
        self,
        entity_names: List[str],
        max_depth: int = 1
    ) -> str:
        """
        Get graph context for RAG augmentation.
        Returns a text description of entities and their relationships.
        
        Args:
            entity_names: List of entity names to find context for
            max_depth: How deep to traverse relationships
            
        Returns:
            Text description of graph context
        """
        context_parts = []
        
        for name in entity_names:
            query = """
            MATCH (e)
            WHERE e.name CONTAINS $name
            OPTIONAL MATCH (e)-[r]-(related)
            RETURN e.name as entity, type(r) as relationship, related.name as related_entity
            LIMIT 20
            """
            
            results = self._run_query(query, {"name": name})
            
            for row in results:
                if row.get("related_entity"):
                    rel = row["relationship"].replace("_", " ").lower()
                    context_parts.append(
                        f"{row['entity']} {rel} {row['related_entity']}"
                    )
        
        return "\n".join(set(context_parts))
    
    # ==========================================
    # Statistics
    # ==========================================
    
    def get_stats(self) -> Dict[str, int]:
        """Get graph statistics."""
        query = """
        MATCH (n)
        WITH labels(n) as types
        UNWIND types as type
        RETURN type, count(*) as count
        ORDER BY count DESC
        """
        
        results = self._run_query(query)
        return {r["type"]: r["count"] for r in results}
    
    def count_relationships(self) -> int:
        """Count total relationships."""
        query = "MATCH ()-[r]->() RETURN count(r) as count"
        result = self._run_query(query)
        return result[0]["count"] if result else 0


# Singleton instance
_neo4j_graph: Optional[Neo4jGraph] = None


def get_neo4j_graph() -> Neo4jGraph:
    """Get global Neo4j graph instance."""
    global _neo4j_graph
    if _neo4j_graph is None:
        _neo4j_graph = Neo4jGraph()
    return _neo4j_graph


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    
    graph = Neo4jGraph()
    
    try:
        graph.initialize()
        
        # Create sample entities
        print("\n=== Creating Entities ===")
        graph.create_entity("Place", "wat_phumin", "วัดภูมินทร์", {
            "type": "temple",
            "district": "เมืองน่าน"
        })
        graph.create_entity("Place", "muang_nan", "อำเภอเมืองน่าน", {
            "type": "district"
        })
        graph.create_entity("Person", "puman_yaman", "ปู่ม่านย่าม่าน", {
            "type": "historical_figure"
        })
        
        # Create relationships
        print("\n=== Creating Relationships ===")
        graph.create_relationship(
            "Place", "wat_phumin",
            "Place", "muang_nan",
            "LOCATED_IN"
        )
        graph.create_relationship(
            "Person", "puman_yaman",
            "Place", "wat_phumin",
            "DEPICTED_AT"
        )
        
        # Query
        print("\n=== Find Path ===")
        paths = graph.find_path("Person", "ปู่ม่าน", "Place", "เมืองน่าน")
        print(f"Paths found: {len(paths)}")
        
        # Stats
        print("\n=== Graph Stats ===")
        stats = graph.get_stats()
        for entity_type, count in stats.items():
            print(f"  {entity_type}: {count}")
        
        print(f"\nTotal relationships: {graph.count_relationships()}")
        
    finally:
        graph.close()
