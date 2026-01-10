"""
Graph Extractor - Extract entities and relationships from text using AI.
Used to populate Neo4j Knowledge Graph for GraphRAG.
"""

import os
import json
import logging
from typing import Dict, Any, List, Optional, Tuple
from dataclasses import dataclass, asdict
import google.generativeai as genai
from dotenv import load_dotenv

load_dotenv()
logger = logging.getLogger(__name__)


@dataclass
class Entity:
    """Represents an extracted entity."""
    id: str
    name: str
    type: str  # Place, Person, Organization, Event
    properties: Dict[str, Any]


@dataclass 
class Relationship:
    """Represents an extracted relationship."""
    from_id: str
    from_type: str
    to_id: str
    to_type: str
    relation_type: str
    properties: Dict[str, Any]


@dataclass
class ExtractionResult:
    """Result of entity/relationship extraction."""
    entities: List[Entity]
    relationships: List[Relationship]
    doc_id: str
    

class GraphExtractor:
    """
    Extracts entities and relationships from text using Gemini.
    Designed for Thai language content about Nan Province.
    """
    
    EXTRACTION_PROMPT = """คุณคือผู้เชี่ยวชาญด้านการสกัดความรู้ (Knowledge Extraction) จากข้อความภาษาไทย

จากข้อมูลต่อไปนี้ ให้สกัด Entities (สิ่งที่มีตัวตน) และ Relationships (ความสัมพันธ์) ออกมา

ข้อมูล:
---
{text}
---

กฎการสกัด:
1. Entity Types ที่รองรับ:
   - Place: สถานที่ (วัด, อำเภอ, ตำบล, แหล่งท่องเที่ยว, ร้านอาหาร)
   - Person: บุคคล (บุคคลในประวัติศาสตร์, ศิลปิน, ผู้ก่อตั้ง)
   - Organization: องค์กร (หน่วยงานรัฐ, บริษัท, สมาคม)
   - Event: เหตุการณ์ (เทศกาล, งานประเพณี, เหตุการณ์สำคัญ)

2. Relationship Types ที่รองรับ:
   - LOCATED_IN: ตั้งอยู่ใน (สถานที่อยู่ในสถานที่อื่น)
   - CREATED_BY: สร้างโดย (สิ่งก่อสร้างถูกสร้างโดยบุคคล)
   - PART_OF: เป็นส่วนหนึ่งของ
   - ORGANIZED_BY: จัดโดย (เหตุการณ์จัดโดยองค์กร)
   - HELD_AT: จัดขึ้นที่ (เหตุการณ์จัดที่สถานที่)
   - RELATED_TO: เกี่ยวข้องกับ (ความสัมพันธ์ทั่วไป)

3. สร้าง ID โดยใช้ชื่อภาษาอังกฤษหรือ romanized Thai (ใช้ underscore แทนช่องว่าง)

ตอบในรูปแบบ JSON เท่านั้น:
{{
  "entities": [
    {{
      "id": "entity_id",
      "name": "ชื่อภาษาไทย",
      "type": "Place|Person|Organization|Event",
      "properties": {{"key": "value"}}
    }}
  ],
  "relationships": [
    {{
      "from_id": "entity_id_1",
      "from_type": "Place",
      "to_id": "entity_id_2", 
      "to_type": "Place",
      "relation_type": "LOCATED_IN",
      "properties": {{}}
    }}
  ]
}}
"""

    def __init__(self):
        api_key = os.getenv("GEMINI_API_KEY") or os.getenv("GEMINI_API_KEYS", "").split(",")[0].strip()
        if not api_key:
            raise ValueError("No Gemini API key found")
        
        genai.configure(api_key=api_key)
        self.model = genai.GenerativeModel('gemini-2.0-flash')
    
    def extract(self, text: str, doc_id: str) -> ExtractionResult:
        """
        Extract entities and relationships from text.
        
        Args:
            text: Text content to extract from
            doc_id: Document ID for linking
            
        Returns:
            ExtractionResult with entities and relationships
        """
        # Truncate text if too long
        max_chars = 10000
        if len(text) > max_chars:
            text = text[:max_chars] + "..."
        
        prompt = self.EXTRACTION_PROMPT.format(text=text)
        
        try:
            response = self.model.generate_content(
                prompt,
                generation_config={"response_mime_type": "application/json"}
            )
            
            result = json.loads(response.text)
            
            # Parse entities
            entities = []
            for e in result.get("entities", []):
                entities.append(Entity(
                    id=e.get("id", ""),
                    name=e.get("name", ""),
                    type=e.get("type", ""),
                    properties=e.get("properties", {})
                ))
            
            # Parse relationships
            relationships = []
            for r in result.get("relationships", []):
                relationships.append(Relationship(
                    from_id=r.get("from_id", ""),
                    from_type=r.get("from_type", ""),
                    to_id=r.get("to_id", ""),
                    to_type=r.get("to_type", ""),
                    relation_type=r.get("relation_type", "RELATED_TO"),
                    properties=r.get("properties", {})
                ))
            
            logger.info(f"Extracted {len(entities)} entities and {len(relationships)} relationships from doc: {doc_id}")
            
            return ExtractionResult(
                entities=entities,
                relationships=relationships,
                doc_id=doc_id
            )
            
        except Exception as e:
            logger.error(f"Graph extraction failed for {doc_id}: {e}")
            return ExtractionResult(entities=[], relationships=[], doc_id=doc_id)
    
    def extract_batch(self, documents: List[Dict[str, Any]]) -> List[ExtractionResult]:
        """
        Extract from multiple documents.
        
        Args:
            documents: List of dicts with 'doc_id' and 'content'
        """
        results = []
        for doc in documents:
            doc_id = doc.get("doc_id", "unknown")
            content = doc.get("content", "")
            
            if content:
                result = self.extract(content, doc_id)
                results.append(result)
        
        return results


def save_to_neo4j(extraction_result: ExtractionResult, graph) -> Dict[str, int]:
    """
    Save extraction result to Neo4j graph.
    
    Args:
        extraction_result: Result from GraphExtractor.extract()
        graph: Neo4jGraph instance
        
    Returns:
        Statistics of saved items
    """
    stats = {"entities": 0, "relationships": 0, "links": 0}
    
    # Create document node first
    graph.create_document_node(
        doc_id=extraction_result.doc_id,
        title=extraction_result.doc_id,
        category="extracted"
    )
    
    # Create entities
    for entity in extraction_result.entities:
        graph.create_entity(
            entity_type=entity.type,
            entity_id=entity.id,
            name=entity.name,
            properties=entity.properties
        )
        
        # Link to document
        graph.link_entity_to_document(
            entity_type=entity.type,
            entity_id=entity.id,
            doc_id=extraction_result.doc_id
        )
        
        stats["entities"] += 1
        stats["links"] += 1
    
    # Create relationships
    for rel in extraction_result.relationships:
        graph.create_relationship(
            from_type=rel.from_type,
            from_id=rel.from_id,
            to_type=rel.to_type,
            to_id=rel.to_id,
            rel_type=rel.relation_type,
            properties=rel.properties
        )
        stats["relationships"] += 1
    
    return stats


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    
    # Test extraction
    sample_text = """
    วัดภูมินทร์ เป็นวัดที่สำคัญในจังหวัดน่าน ตั้งอยู่ในอำเภอเมืองน่าน 
    สร้างขึ้นในสมัยเจ้าเจตบุตรพรหมมินทร์ เมื่อปี พ.ศ. 2139
    
    ภายในวัดมีจิตรกรรมฝาผนังที่มีชื่อเสียง โดยเฉพาะภาพ "ปู่ม่านย่าม่าน" 
    ซึ่งเป็นที่รู้จักในนาม "กระซิบรักบันลือโลก"
    
    ทุกปีจะมีงานประเพณีแห่เทียนพรรษาที่วัดภูมินทร์ จัดโดยเทศบาลเมืองน่าน
    """
    
    extractor = GraphExtractor()
    result = extractor.extract(sample_text, "test_doc_001")
    
    print("\n=== Entities ===")
    for e in result.entities:
        print(f"  [{e.type}] {e.name} (id: {e.id})")
        if e.properties:
            print(f"       Properties: {e.properties}")
    
    print("\n=== Relationships ===")
    for r in result.relationships:
        print(f"  ({r.from_id}) --[{r.relation_type}]--> ({r.to_id})")
