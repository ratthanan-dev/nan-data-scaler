import requests
from bs4 import BeautifulSoup
import logging
from typing import List, Dict, Any

logger = logging.getLogger(__name__)

class WebScraper:
    def __init__(self):
        self.headers = {
            'User-Agent': 'Mozilla/5.0 (compatible; GeminiDataPipeline/1.0;)'
        }

    def scrape_page(self, url: str) -> Dict[str, Any]:
        """
        Scrapes a single page and returns the title and text content.
        """
        try:
            response = requests.get(url, headers=self.headers, timeout=10)
            response.raise_for_status()
            
            soup = BeautifulSoup(response.content, 'html.parser')
            
            # Basic extraction - can be customized
            title = soup.title.string if soup.title else "No Title"
            # Get text from paragraphs to avoid navigation/scripts
            text_content = ' '.join([p.get_text() for p in soup.find_all('p')])
            
            return {
                "source_url": url,
                "title": title.strip(),
                "content": text_content.strip()
            }
            
        except requests.RequestException as e:
            logger.error(f"Error scraping {url}: {e}")
            return {}

if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    scraper = WebScraper()
    data = scraper.scrape_page("https://example.com")
    print(data)
