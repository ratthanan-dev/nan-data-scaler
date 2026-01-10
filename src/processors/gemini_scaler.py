import google.generativeai as genai
import os
import logging
import json
import time
import random
from typing import Dict, Any, Union, List
from io import BytesIO
from pypdf import PdfReader
from groq import Groq

logger = logging.getLogger(__name__)

class GeminiScaler:
    def __init__(self, config_path: str = "config/prompts.yaml"):
        # Load Prompts
        import yaml
        with open(config_path, 'r', encoding='utf-8') as f:
            self.prompts = yaml.safe_load(f)
            
        self._setup_gemini_models()
        self._setup_groq_models()

    def _setup_gemini_models(self):
        # Load keys from env
        api_keys_str = os.getenv("GEMINI_API_KEYS", "")
        if not api_keys_str:
             # Fallback to single key
            self.api_keys = [os.getenv("GEMINI_API_KEY")]
        else:
            self.api_keys = [k.strip() for k in api_keys_str.split(",") if k.strip() and not k.strip().startswith("$")]
            
        if not self.api_keys or not self.api_keys[0]:
            raise ValueError("No valid GEMINI_API_KEYS found.")

        logger.info(f"Loaded {len(self.api_keys)} Gemini API keys.")
        self.current_key_index = 0
        self._configure_current_key()

    def _setup_groq_models(self):
        # Load Groq keys
        groq_keys_str = os.getenv("GROQ_API_KEYS", "")
        if groq_keys_str:
            self.groq_keys = [k.strip() for k in groq_keys_str.split(",") if k.strip()]
            logger.info(f"Loaded {len(self.groq_keys)} Groq API keys.")
        else:
            self.groq_keys = []
            logger.warning("No GROQ_API_KEYS found. Fallback disabled.")
        
        self.current_groq_index = 0
        
    def _configure_current_key(self):
        current_key = self.api_keys[self.current_key_index]
        genai.configure(api_key=current_key)
        # Verify model availability logic could go here
        
        # Initialize Model (Cheap & Fast)
        # Using gemini-2.0-flash or 1.5-flash as configured, defaulting to 2.0-flash for now
        self.model = genai.GenerativeModel('gemini-2.0-flash')
        logger.info(f"Switched to Gemini Key ending in ...{current_key[-4:]}")

    def _rotate_key(self):
        self.current_key_index = (self.current_key_index + 1) % len(self.api_keys)
        self._configure_current_key()

    def extract_text_from_pdf(self, file_source: Union[str, bytes]) -> str:
        """
        Extracts text from PDF.
        If file_source is bytes, processing directly.
        If file_source is path, opens it.
        """
        try:
            if isinstance(file_source, bytes):
                reader = PdfReader(BytesIO(file_source))
            else:
                reader = PdfReader(file_source)
            
            text = ""
            for page in reader.pages:
                text += page.extract_text() + "\n"
            
            # Simple check: if text is too short, might be scanned image
            if len(text.strip()) < 50:
                 logger.info("PDF text extraction yielded little text. Attempting OCR fallback...")
                 return self._perform_gemini_ocr(file_source)

            return text
        except Exception as e:
            logger.error(f"PDF extraction failed: {e}")
            return ""

    def _perform_gemini_ocr(self, file_source: Union[str, bytes]) -> str:
        """
        Uploads PDF to Gemini to extract text via Vision capabilities.
        """
        import tempfile
        
        try:
            # Create a temp file for upload
            with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tmp:
                if isinstance(file_source, bytes):
                    tmp.write(file_source)
                else:
                    with open(file_source, "rb") as f:
                         tmp.write(f.read())
                tmp_path = tmp.name

            uploaded_file = genai.upload_file(tmp_path)
            
            prompt = "Please transcribe the full text content of this detailed document exactly as it appears."
            response = self.model.generate_content([prompt, uploaded_file])
            
            os.remove(tmp_path)
            return response.text
            
        except Exception as e:
            logger.error(f"Gemini OCR failed: {e}")
            return "[Error: Could not extract text from scanned document]"

    def _process_with_groq(self, prompt: str) -> Dict[str, Any]:
        """
        Fallback processing using Groq (Llama-3).
        """
        if not self.groq_keys:
            raise Exception("No Groq keys available for fallback.")

        for attempt in range(len(self.groq_keys)):
            try:
                api_key = self.groq_keys[self.current_groq_index]
                client = Groq(api_key=api_key)
                
                logger.info(f"Using Groq Fallback with key ...{api_key[-4:]}")
                
                chat_completion = client.chat.completions.create(
                    messages=[
                        {
                            "role": "system",
                            "content": "You are a data processing assistant. Output strictly JSON."
                        },
                        {
                            "role": "user",
                            "content": prompt + "\n\nIMPORTANT: Return ONLY valid JSON."
                        }
                    ],
                    model="llama-3.3-70b-versatile", # Powerful fallback
                    response_format={"type": "json_object"}
                )
                
                result = chat_completion.choices[0].message.content
                return json.loads(result)

            except Exception as e:
                logger.warning(f"Groq error with key ...{api_key[-4:]}: {e}")
                self.current_groq_index = (self.current_groq_index + 1) % len(self.groq_keys)
        
        raise Exception("All Groq keys exhausted.")

    def process_data(self, raw_data: Dict[str, Any], groq_approved: bool = False) -> Dict[str, Any]:
        """
        Sends raw data to Gemini to be cleaned and scaled.
        Retries with key rotation on failure. Falls back to Groq ONLY if approved.
        
        Args:
            raw_data: Raw data to process
            groq_approved: If True, allow Groq fallback. If False, raise exception when Gemini exhausted.
        """
        # Prepare Prompt
        try:
            # Prune raw_data to avoid exploding token counts with large metadata
            pruned_data = {
                "title": raw_data.get("title", ""),
                "notes": raw_data.get("notes", ""),
                "description": raw_data.get("description", ""),
                "objective": raw_data.get("objective", []),
                "tags": raw_data.get("tags", []),
                "groups": raw_data.get("groups", []),
                "hydrated_content": raw_data.get("hydrated_content", "")[:15000] # Audit redundancy
            }
            
            # Include extras if they are small
            if "extras" in raw_data:
                 pruned_data["extras"] = raw_data["extras"]

            raw_str = json.dumps(pruned_data, ensure_ascii=False)
            user_prompt = self.prompts['data_cleaning']['user_prompt_template'].format(raw_data=raw_str)
        except Exception as e:
             return {"error": f"Prompt preparation failed: {e}", "raw_data": raw_data}

        # Try Gemini First
        max_retries = len(self.api_keys) * 1 # Don't try too hard if we have fallback
        
        for attempt in range(max_retries):
            try:
                response = self.model.generate_content(
                    user_prompt,
                    generation_config={"response_mime_type": "application/json"}
                )
                cleaned_data = json.loads(response.text)
                return cleaned_data
                
            except Exception as e:
                error_str = str(e)
                if "429" in error_str or "quota" in error_str.lower():
                    logger.warning(f"Gemini Rate Limit (Key ...{self.api_keys[self.current_key_index][-4:]}). Rotating...")
                    self._rotate_key()
                else:
                    logger.error(f"Gemini Error: {e}")
                    # If it's not a rate limit, maybe don't loop forever? But for now safety first.
                    self._rotate_key()

        # If we reach here, Gemini is exhausted.
        logger.warning("⚠️ All Gemini Keys exhausted!")
        
        # Check if Groq fallback is approved
        if not groq_approved:
            logger.info("🔴 Groq fallback NOT approved. Returning error.")
            return {
                "error": "gemini_exhausted",
                "message": "All Gemini keys exhausted. Groq fallback requires approval.",
                "raw_data": raw_data,
                "requires_groq_approval": True
            }
        
        logger.info("✅ Groq fallback APPROVED. Switching to Groq...")
        
        try:
            return self._process_with_groq(user_prompt)
        except Exception as e:
            logger.error(f"❌ Both Gemini and Groq Failed. Error: {e}")
            return {"error": "All AI providers exhausted.", "raw_data": raw_data}
    
    def process_data_with_groq_prompt(self, raw_data: Dict[str, Any], prompt_callback=None) -> Dict[str, Any]:
        """
        Process data with interactive Groq approval prompt.
        
        Args:
            raw_data: Raw data to process
            prompt_callback: Optional callback function that returns True/False for Groq approval.
                           If None, will print to console and wait for input.
        """
        # First try without Groq
        result = self.process_data(raw_data, groq_approved=False)
        
        # Check if Groq is needed
        if result.get("requires_groq_approval"):
            if prompt_callback:
                # Use callback
                approved = prompt_callback()
            else:
                # Interactive prompt
                print("\n" + "="*50)
                print("⚠️  Gemini API exhausted for this data.")
                print("📋 Title:", raw_data.get("title", "Unknown"))
                print("="*50)
                response = input("Use Groq fallback? (y/n): ").strip().lower()
                approved = response in ['y', 'yes']
            
            if approved:
                return self.process_data(raw_data, groq_approved=True)
            else:
                return {
                    "error": "user_declined_groq",
                    "message": "User declined Groq fallback.",
                    "raw_data": raw_data
                }
        
        return result

