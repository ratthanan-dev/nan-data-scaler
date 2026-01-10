import time
import logging
import yaml
import os
import sys
import json
from dotenv import load_dotenv
from src.collectors.gov_api import GovAPICollector
from src.collectors.web_scraper import WebScraper
from src.processors.gemini_scaler import GeminiScaler
from src.storage.file_handler import FileHandler
from src.storage.vector_db import VectorDB
from src.utils.deduplicator import Deduplicator
from src.utils.content_loader import ContentLoader
from src.utils.system_monitor import SystemMonitor

# Inspect if .env exists in current or parent dir
# The user's .env is in ../.env relative to data-pipeline/ (if running from there)

# Inspect if .env exists in current or parent dir
# The user's .env is in ../.env relative to data-pipeline/ (if running from there)
# Load .env from project root (data-pipeline/.env)
load_dotenv(os.path.join(os.path.dirname(__file__), '../.env'))


# Configure Logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s',
    handlers=[
        logging.FileHandler("pipeline.log"),
        logging.StreamHandler()
    ]
)
logger = logging.getLogger(__name__)

def load_config(path="config/settings.yaml"):
    with open(path, 'r') as f:
        return yaml.safe_load(f)

def run_pipeline():
    logger.info("Starting Data Pipeline...")
    config = load_config()
    
    # --- System Health Checks ---
    monitor = SystemMonitor(config)
    if not monitor.run_preflight_checks():
        logger.error("🛑 Pipeline aborted due to health check failures.")
        sys.exit(1)
    # ----------------------------
    
    # Initialize Components
    gov_api = GovAPICollector(config['data_sources']['government']['base_url'])
    web_scraper = WebScraper()
    
    # Initialize Processors
    gemini_scaler = GeminiScaler()
    storage = FileHandler()
    vector_db = VectorDB()
    deduplicator = Deduplicator()
    content_loader = ContentLoader()

    # Statistics tracking
    stats = {
        "total": 0,
        "success": 0,
        "skipped": 0,
        "failed": 0,
        "failed_sources": []
    }

    # 1. Fetch from Government API
    logger.info("Fetching data from Government API...")
    gov_data = gov_api.fetch_data(config['data_sources']['government']['default_query'])
    logger.info(f"Fetched {len(gov_data)} items.")
    
    for item in gov_data:
        stats["total"] += 1
        item_title = item.get('title', 'Unknown Item')
        # Generate a unique ID for duplication check (use Title + Link or similar)
        # Assuming 'link' or unique property exists, else fall back to title
        unique_string = item.get('link', item.get('title', str(item)))
        item_id = deduplicator.generate_id(unique_string)
        
        if deduplicator.is_seen(item_id):
            monitor.log_status("SKIP", f"Already processed: {item_title}", success=True)
            stats["skipped"] += 1
            continue

        monitor.log_status("START", f"Processing: {item_title}", success=True)
        
        # --- Deep Content Extraction (Hydration) ---
        full_text_content = ""
        resources = item.get('resources', [])
        if resources and isinstance(resources, list):
            logger.info(f"Found {len(resources)} resources. Attempting to hydrate content...")
            for res in resources:
                url = res.get('url')
                fmt = res.get('format', '')
                if url:
                    extracted = content_loader.fetch_content(url, fmt)
                    if extracted and len(extracted.strip()) > 50:
                        full_text_content += f"\n--- Content from {fmt} ({url}) ---\n{extracted}\n"
        
        if full_text_content:
            item['hydrated_content'] = full_text_content
            monitor.log_status("HYDRATE", f"Enriched with {len(full_text_content)} chars", success=True)
        else:
            item['hydrated_content'] = "No accessible content found in resources."
            # monitor.log_status("ADVISE", f"No deep content found.", success=True)
        
        # ---------------------------------------------

        processed_item = gemini_scaler.process_data(item)
        
        if "error" not in processed_item:
            # Ensure ID and Hydrated Content are preserved
            processed_item["id"] = item_id 
            processed_item["hydrated_content"] = full_text_content
            
            # Save to JSONL
            storage.save_to_jsonl(processed_item)
            
            # Save to Vector DB
            # Use specific fields for vector search
            searchable_text = f"{processed_item.get('summary', '')}\n\n{full_text_content[:20000]}" 
            
            vector_db.add_documents([{
                "id": item_id,
                "content": searchable_text,
                "metadata": {
                    "source": "government_api", 
                    "type": "gemini_scaled", 
                    "title": item_title,
                    "url": item.get('link', '')
                }
            }])
            
            # Mark as seen ONLY after successful processing
            deduplicator.mark_seen(item_id)
            
            stats["success"] += 1
            monitor.log_status("SUCCESS", f"Pipeline completed for item: {item_title}", success=True)
        else:
            stats["failed"] += 1
            stats["failed_sources"].append(item_title)
            monitor.log_status("FAIL", f"AI Processing Failed: {processed_item['error']}", success=False)
        
        
        # Rate limiting to be safe (courtesy to simple Groq/Gemini limits)
        time.sleep(5)

    # 2. Example Web Scrape (Simulated with a reliable public URL if user didn't provide one)
    # Using python.org as a safe test target akin to documentation reading
    test_urls = ["https://www.python.org/"] 
    logger.info("Fetching data from Web Scraper...")
    
    for url in test_urls:
        scraped_data = web_scraper.scrape_page(url)
        if scraped_data:
             logger.info(f"Processing scraped data from {url}...")
             processed_item = gemini_scaler.process_data(scraped_data)
             if "error" not in processed_item:
                storage.save_to_jsonl(processed_item)
        
        time.sleep(1)

    # Final Summary Log
    logger.info("="*50)
    logger.info("PIPELINE EXECUTION SUMMARY")
    logger.info("="*50)
    logger.info(f"Total Processed: {stats['total']}")
    logger.info(f"✅ Successful:    {stats['success']}")
    logger.info(f"❌ Failed:        {stats['failed']}")
    if stats['failed_sources']:
        logger.info("Failed Items:")
        for source in stats['failed_sources']:
            logger.info(f" - {source}")
    logger.info("="*50)

    logger.info("Pipeline run completed.")

if __name__ == "__main__":
    run_pipeline()
