import requests
import json
import logging
from typing import List, Dict, Any

logger = logging.getLogger(__name__)

class GovAPICollector:
    def __init__(self, base_url: str):
        self.base_url = base_url

    def fetch_data(self, query: str = "") -> List[Dict[str, Any]]:
        """
        Fetches data from the government API.
        For demonstration, we check if it looks like a CKAN API (common for data.go.th).
        """
        try:
            # tailored for CKAN-like APIs often used by governments
            params = {'q': query} if query else {}
            response = requests.get(self.base_url, params=params, timeout=10)
            response.raise_for_status()
            
            data = response.json()
            
            # Adjust parsing based on actual API structure
            if 'result' in data and 'results' in data['result']:
                return data['result']['results']
            
            return [data] # Return raw if structure is unknown
            
        except requests.RequestException as e:
            logger.error(f"Error fetching data from Gov API: {e}")
            return []

if __name__ == "__main__":
    # Test run
    logging.basicConfig(level=logging.INFO)
    collector = GovAPICollector("https://data.go.th/api/3/action/package_search")
    results = collector.fetch_data("thailand")
    print(f"Fetched {len(results)} items.")
