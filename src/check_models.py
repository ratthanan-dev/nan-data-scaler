import google.generativeai as genai
import os
from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(__file__), '../../.env'))

api_keys_str = os.getenv("GEMINI_API_KEYS")
api_key = api_keys_str.split(',')[0].strip().strip('"')

print(f"Using key: {api_key[:10]}...")
genai.configure(api_key=api_key)

try:
    for m in genai.list_models():
        if 'generateContent' in m.supported_generation_methods:
            print(m.name)
except Exception as e:
    print(f"Error: {e}")
