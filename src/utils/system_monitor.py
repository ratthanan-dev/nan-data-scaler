
import os
import logging
import requests
import time
from typing import List, Dict

logger = logging.getLogger(__name__)

class SystemMonitor:
    def __init__(self, config: Dict):
        self.config = config
        self.critical_errors = []

    def run_preflight_checks(self) -> bool:
        """Runs a series of checks before the pipeline starts."""
        logger.info("🔍 Running Pre-flight Checks (ตรวจสอบความพร้อมระบบ)...")
        
        checks = [
            self._check_api_keys,
            self._check_internet_connectivity,
            self._check_storage_permissions,
            self._check_vector_db_connection
        ]

        all_passed = True
        for check in checks:
            try:
                if not check():
                    all_passed = False
            except Exception as e:
                logger.error(f"❌ Check failed with exception: {e}")
                all_passed = False
        
        if all_passed:
            logger.info("✅ All Pre-flight Checks Passed. Logging cleared for takeoff.")
        else:
            logger.error(f"🛑 Pre-flight Checks FAILED. Critical Errors: {self.critical_errors}")

        return all_passed

    def _check_api_keys(self) -> bool:
        gemini_key = os.getenv("GEMINI_API_KEYS") or self.config.get("api_keys", {}).get("gemini_api_key")
        
        if not gemini_key:
            self.critical_errors.append("Missing GEMINI_API_KEYS")
            logger.error("❌ API Key Check Failed: No Gemini API Key found.")
            return False
            
        logger.info("✅ API Key Check Passed: Gemini Key present.")
        return True

    def _check_internet_connectivity(self) -> bool:
        targets = ["https://www.google.com", "https://api.groq.com", "https://data.go.th"]
        for target in targets:
            try:
                requests.get(target, timeout=5)
                logger.info(f"✅ Connectivity Check Passed: Can reach {target}")
                return True # If one works, we likely have internet
            except requests.RequestException:
                continue
        
        self.critical_errors.append("No Internet Connectivity")
        logger.error("❌ Connectivity Check Failed: Cannot reach external APIs.")
        return False

    def _check_storage_permissions(self) -> bool:
        paths = ["data/processed", "data/state", "pipeline.log"]
        for path in paths:
            # Check directory or file writability
            if os.path.exists(path):
                if not os.access(path, os.W_OK):
                    self.critical_errors.append(f"No write access to {path}")
                    logger.error(f"❌ Storage Check Failed: Cannot write to {path}")
                    return False
            else:
                # Try to create if dir
                try:
                    if "." not in path: # assume dir
                         os.makedirs(path, exist_ok=True)
                except OSError:
                     self.critical_errors.append(f"Cannot create directory {path}")
                     logger.error(f"❌ Storage Check Failed: Cannot create {path}")
                     return False
                     
        logger.info("✅ Storage Check Passed: Write permissions verified.")
        return True
    
    def _check_vector_db_connection(self) -> bool:
        # Assuming local ChromaDB, just check strict import or path availability
        try:
            import chromadb
            # If we had a client instance, we would ping it here.
            # For now, just verifying the dependency load is safe.
            logger.info("✅ Vector DB Check Passed: ChromaDB library loaded.")
            return True
        except ImportError:
            self.critical_errors.append("ChromaDB not installed")
            logger.error("❌ Vector DB Check Failed: Module not found.")
            return False

    def log_status(self, phase: str, message: str, success: bool = True):
        """Visual helper for runtime logs"""
        icon = "✅" if success else "❌"
        logger.info(f"{icon} [{phase}] {message}")

