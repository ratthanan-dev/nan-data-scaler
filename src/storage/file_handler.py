import json
import os
import logging
from typing import Dict, Any, List

logger = logging.getLogger(__name__)

class FileHandler:
    def __init__(self, output_dir: str = "data/processed"):
        self.output_dir = output_dir
        os.makedirs(output_dir, exist_ok=True)
        self.output_file = os.path.join(output_dir, "dataset.jsonl")

    def save_to_jsonl(self, record: Dict[str, Any]):
        """
        Appends a processed record to the JSONL file.
        """
        try:
            with open(self.output_file, 'a', encoding='utf-8') as f:
                f.write(json.dumps(record, ensure_ascii=False) + '\n')
            logger.info("Saved record successfully.")
        except Exception as e:
            logger.error(f"Failed to save record: {e}")

    def save_batch(self, records: List[Dict[str, Any]]):
        for record in records:
            self.save_to_jsonl(record)
