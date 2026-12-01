# Personal AI Chatbot (API-Based RAG + Ollama Cloud)

A personal-knowledge RAG chatbot powered by **React + Vite** on the frontend, **Python + FastAPI** on the backend, **ChromaDB** for vector similarity retrieval over Markdown notes in `knowledge-base/`, **cloud embedding APIs** (Google Gemini Embeddings API or OpenAI-compatible Embeddings API), and **Ollama Cloud** (`https://ollama.com/v1`) for hosted streaming chat generation.

Zero local AI models or local Ollama installations are required.

## Architecture

1. **Frontend (`frontend/`):** React 19 + Vite UI with date-grouped conversation sidebar, Markdown + code-block rendering, collapsible RAG **Sources** inspector, **Knowledge Base** management & semantic search page, and **Settings** page. Never accesses or stores API keys.
2. **Backend (`backend/`):** Python + FastAPI:
   - `core/config.py`: Loads `backend/.env` via `python-dotenv`.
   - `services/embedding_service.py`: Calls the configured cloud embedding API (`gemini` via Google AI Studio or `openai_compatible`) with explicit error handling (`401`, `402`, `429`, `5xx`, timeouts).
   - `services/knowledge_base_service.py`: Chunks `knowledge-base/*.md`, stores vectors in a model-scoped ChromaDB collection (`kb_api_<provider>_<model>_<dims>`), caches queries in memory, and guards against vector dimension mismatches.
   - `services/llm_service.py`: Retrieves personal context from ChromaDB, builds a concise grounded prompt, and streams OpenAI-compatible SSE completions from **Ollama Cloud** (`POST https://ollama.com/v1/chat/completions`) to React as progressive NDJSON chunks.

## API Configuration

1. Copy the example environment file:
   ```powershell
   Copy-Item backend\.env.example backend\.env
   ```
2. Configure `backend/.env` (excluded from Git via `.gitignore`):
   ```env
   # Chat LLM ("gemini" | "ollama_cloud" | "openai_compatible")
   LLM_PROVIDER=gemini
   LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
   LLM_MODEL=gemini-3.1-flash-lite
   # Leave LLM_API_KEY blank to reuse EMBEDDING_API_KEY when LLM_PROVIDER=gemini
   LLM_API_KEY=

   # Optional Ollama Cloud settings (when LLM_PROVIDER=ollama_cloud with active credits)
   OLLAMA_CLOUD_API_KEY=your_ollama_cloud_api_key_here
   OLLAMA_CLOUD_BASE_URL=https://ollama.com/v1
   OLLAMA_CLOUD_MODEL=gpt-oss:20b

   LLM_MAX_TOKENS=500
   LLM_TEMPERATURE=0.2
   LLM_TOP_P=0.9
   LLM_TIMEOUT_SECONDS=60

   # Hosted Embeddings (Google Gemini AI Studio free tier or OpenAI-compatible API)
   EMBEDDING_PROVIDER=gemini
   EMBEDDING_API_KEY=your_embedding_api_key_here
   EMBEDDING_API_BASE_URL=https://generativelanguage.googleapis.com/v1beta
   EMBEDDING_MODEL=gemini-embedding-001
   EMBEDDING_DIMENSIONS=768
   EMBEDDING_TIMEOUT_SECONDS=30
   ```
   - **Why `LLM_PROVIDER=gemini` works out of the box:** Your single Google AI Studio API key powers both **embeddings** (`gemini-embedding-001`, 768 dims) and fast streaming **chat** (`gemini-3.1-flash-lite`). If you add Ollama Cloud credits later, switch `LLM_PROVIDER=ollama_cloud` in `backend/.env`.
   - **Legacy backup:** Your original 768-dim local `personal_knowledge_base` collection is backed up in `backend/chroma_db_backup_embeddinggemma_768/`. Once `EMBEDDING_API_KEY` is configured, restart the backend (or click **Re-index** in the **Knowledge Base** page) to populate the new API-embedded collection safely without overwriting the legacy collection.

## Prerequisites & Running Locally (Windows PowerShell)

Only **Python 3.11+** and **Node.js 20+** are required (no local Ollama needed).

### 0. Prepare Your Private Knowledge Base
Create a `knowledge-base/` folder (ignored by Git via `.gitignore`) and add your personal `.md` notes, or start from the template:
```powershell
Copy-Item -Recurse knowledge-base.example knowledge-base
```

### 1. Start the Backend
```powershell
cd backend
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8080
```

### 2. Start the Frontend
```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`.

## API Endpoints

- `GET /api/health` — Returns backend status and non-secret configuration (`provider`, `model`, `embedding_provider`, `embedding_model`, `cloud_configured`, `embedding_configured`).
- `GET /api/knowledge-base/status` — Reports indexed Markdown files, chunk counts, active embedding model, and ChromaDB collection name.
- `POST /api/knowledge-base/ingest?force=false` — Indexes new or updated Markdown files via the configured cloud embedding API.
- `GET /api/knowledge-base/search?q=...&top_k=4` — Semantic retrieval preview against ChromaDB.
- `POST /api/chat` — Streams progressive NDJSON chunks (`{"chunk": "..."}` and `{"done": true, "sources": [...], "metrics": {...}}`).

## Testing

```powershell
# Backend unit & migration tests
cd backend
.\.venv\Scripts\python.exe -m unittest discover -s tests -v

# Frontend unit tests, linter, and production build
cd ..\frontend
node --test src/storage/chatStorage.test.js
npm run lint
npm run build
```
