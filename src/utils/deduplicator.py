import hashlib
import json
import os
import logging
from typing import Set

logger = logging.getLogger(__name__)

class Deduplicator:
    def __init__(self, state_file: str = "data/state/seen_ids.json"):
        self.state_file = state_file
        self.seen_ids: Set[str] = self._load_state()

    def _load_state(self) -> Set[str]:
        if os.path.exists(self.state_file):
            try:
                with open(self.state_file, 'r') as f:
                    return set(json.load(f))
            except Exception as e:
                logger.warning(f"Could not load state file: {e}. Starting fresh.")
                return set()
        return set()

    def _save_state(self):
        # Ensure directory exists
        os.makedirs(os.path.dirname(self.state_file), exist_ok=True)
        try:
            with open(self.state_file, 'w') as f:
                json.dump(list(self.seen_ids), f)
        except Exception as e:
            logger.error(f"Could not save state file: {e}")

    def generate_id(self, content: str) -> str:
        """
        Generates a deterministic SHA-256 hash from content.
        Useful for checking changes.
        """
        return hashlib.sha256(content.encode('utf-8')).hexdigest()

    def is_seen(self, item_id: str) -> bool:
        """Checks if the ID exists in the seen set."""
        return item_id in self.seen_ids

    def mark_seen(self, item_id: str):
        """Adds ID to the set and persists to disk."""
        if item_id not in self.seen_ids:
            self.seen_ids.add(item_id)
            self._save_state()

if __name__ == "__main__":
    # Test
    dedup = Deduplicator("data/state/test_dedup.json")
    print(f"Is seen 'abc'? {dedup.is_seen('abc')}")
    dedup.mark_seen('abc')
    print(f"Is seen 'abc'? {dedup.is_seen('abc')}")
