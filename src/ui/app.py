import streamlit as st
import sys
import os
import time

# Add parent directory to path to allow imports
sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), '../..')))

from src.storage.vector_db import VectorDB
from src.processors.gemini_scaler import GeminiScaler

# Page Config
st.set_page_config(page_title="Nan AI Agent", page_icon="🤖", layout="wide")

# Initialize Session State
if "chat_history" not in st.session_state:
    st.session_state.chat_history = []

@st.cache_resource
def get_resources():
    db = VectorDB()
    # Scaler for Q&A (reusing the scalable agent logic)
    scaler = GeminiScaler() 
    return db, scaler

db, scaler = get_resources()

# Sidebar
with st.sidebar:
    st.header("⚙️ Agent Controls")
    if st.button("🚀 Run Data Ingestion"):
        with st.spinner("Running Scrapers..."):
            # Triggering main.py logic (simplified for UI)
            # In a real app, this might call a subprocess
            import subprocess
            subprocess.Popen(["python", "src/main.py"])
            st.success("Ingestion started in background!")
            
    st.divider()
    st.markdown("**System Status**")
    st.write("🟢 Database: Online")
    st.write("🟢 Gemini API: Active")

# Main Interface
st.title("🤖 Nan Provicial Data Agent")
st.subheader("ระบบ AI อัจฉริยะเพื่อข้อมูลเมืองน่าน (Zero Cost)")

# Tabs
tab1, tab2 = st.tabs(["💬 Chat with Data", "📊 Data Dashboard"])

with tab1:
    # Chat Interface
    user_query = st.chat_input("ถามข้อมูลเกี่ยวกับน่านได้เลย...")
    
    # Display History
    for msg in st.session_state.chat_history:
        with st.chat_message(msg["role"]):
            st.write(msg["content"])
            
    if user_query:
        # User Message
        st.session_state.chat_history.append({"role": "user", "content": user_query})
        with st.chat_message("user"):
            st.write(user_query)
            
        # Agent Logic: RAG (Retrieval Augmented Generation)
        with st.spinner("Thinking..."):
            # 1. Search Vector DB
            results = db.query(user_query, n_results=3)
            context = "\n".join([r['content'] for r in results])
            
            if not context:
                context = "ไม่พบข้อมูลในฐานข้อมูลท้องถิ่น"

            # 2. Ask Gemini with Context
            prompt = f"""
            You are a helpful AI assistant for the Nan provincial government.
            Answer the user's question based on the following context.
            If the answer isn't in the context, say you don't know but suggest where to look.
            
            Context:
            {context}
            
            Question:
            {user_query}
            
            Answer in Thai.
            """
            
            # Use the scaler's model for generation (it's already configured with keys)
            response = scaler.model.generate_content(prompt)
            bot_reply = response.text
            
            # Save and Display
            st.session_state.chat_history.append({"role": "assistant", "content": bot_reply})
            with st.chat_message("assistant"):
                st.write(bot_reply)
                with st.expander("อ้างอิง (References)"):
                    st.json(results)

with tab2:
    st.write("### ข้อมูลล่าสุดที่นำเข้า (Latest Ingestion)")
    # Simple file reader to show latest JSONL entries
    if os.path.exists("data/processed/dataset.jsonl"):
        import pandas as pd
        import json
        
        data = []
        with open("data/processed/dataset.jsonl", "r") as f:
            for line in f:
                try:
                    data.append(json.loads(line))
                except:
                    pass
        
        if data:
            df = pd.DataFrame(data)
            st.dataframe(df.tail(10)) # Show latest 10
        else:
            st.info("No data found yet.")
    else:
        st.warning("Data file not found. Run ingestion first.")
