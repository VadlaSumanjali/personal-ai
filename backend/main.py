from contextlib import asynccontextmanager
import logging
from fastapi import FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from core.config import get_settings
from routers.chat import router as chat_router
from routers.knowledge_base import router as knowledge_base_router
from schemas.chat import HealthResponse
from services.embedding_service import EmbeddingServiceError, verify_embedding_connection
from services.knowledge_base_service import ingest_knowledge_base
from services.llm_service import LLMServiceError, verify_chat_connection

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Validate API connectivity and auto-index Markdown files on startup when configured."""
    settings = get_settings()
    embed_check = verify_embedding_connection(force=True)
    if not embed_check.get("ok"):
        logger.warning(
            "[EMBEDDING] Startup check did not pass (status=%s): %s",
            embed_check.get("status"),
            embed_check.get("message"),
        )
    elif settings.has_valid_embedding_key:
        try:
            summary = ingest_knowledge_base(force=False)
            logger.info(
                "[EMBEDDING] Knowledge base auto-index complete (collection=%s, model=%s): scanned=%s indexed=%s skipped=%s removed=%s total_chunks=%s",
                summary.collection_name,
                summary.embedding_model,
                summary.files_scanned,
                summary.files_indexed,
                summary.files_skipped_unchanged,
                summary.files_removed,
                summary.total_chunks,
            )
        except Exception as exc:
            logger.warning("[EMBEDDING] Knowledge base startup indexing failed: %s", exc)

    chat_check = verify_chat_connection(force=True)
    if not chat_check.get("ok"):
        logger.warning(
            "[CHAT_LLM] Startup check did not pass (status=%s): %s",
            chat_check.get("status"),
            chat_check.get("message"),
        )
    yield


app = FastAPI(
    title="Personal AI Chatbot API",
    description="API-first FastAPI RAG backend using ChromaDB, cloud embeddings, and Ollama Cloud LLM streaming.",
    version="3.1.0",
    lifespan=lifespan,
)

_startup_settings = get_settings()
app.add_middleware(
    CORSMiddleware,
    allow_origins=list(_startup_settings.cors_origins),
    allow_origin_regex=_startup_settings.cors_origin_regex,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Accept", "Authorization"],
)


@app.exception_handler(LLMServiceError)
async def handle_llm_error(_request: Request, exc: LLMServiceError) -> JSONResponse:
    logger.warning("[CHAT_LLM] HTTP %s: %s", exc.status_code, exc.message)
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.message, "message": exc.message},
    )


@app.exception_handler(EmbeddingServiceError)
async def handle_embedding_error(_request: Request, exc: EmbeddingServiceError) -> JSONResponse:
    logger.warning("[EMBEDDING] HTTP %s: %s", exc.status_code, exc.message)
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.message, "message": exc.message},
    )


@app.exception_handler(RequestValidationError)
async def handle_validation_error(_request: Request, exc: RequestValidationError) -> JSONResponse:
    errors = exc.errors()
    first_msg = errors[0].get("msg", "Invalid request") if errors else "Invalid request"
    return JSONResponse(
        status_code=400,
        content={"detail": first_msg, "message": first_msg},
    )


@app.exception_handler(Exception)
async def handle_unexpected_error(_request: Request, exc: Exception) -> JSONResponse:
    logger.exception("Unhandled error: %s", exc)
    return JSONResponse(
        status_code=500,
        content={
            "detail": "An unexpected internal server error occurred.",
            "message": "An unexpected internal server error occurred.",
        },
    )


@app.get("/", tags=["root"])
def root() -> dict[str, object]:
    """Root endpoint explaining available API routes."""
    return {
        "status": "UP",
        "message": "Personal AI Chatbot API is running. Open the React frontend (Vite) to use the chat UI.",
        "endpoints": {
            "health": "/api/health",
            "chat": "/api/chat",
            "knowledge_base_ingest": "/api/knowledge-base/ingest",
            "knowledge_base_status": "/api/knowledge-base/status",
            "knowledge_base_search": "/api/knowledge-base/search",
            "docs": "/docs",
        },
    }


@app.get("/api/health", response_model=HealthResponse, tags=["health"])
def health(
    probe: bool = Query(default=False, description="Force fresh validation against Embedding and Chat APIs"),
) -> HealthResponse:
    """Health check endpoint returning independently validated embedding and chat status (never secrets)."""
    settings = get_settings()
    embed_check = verify_embedding_connection(force=probe)
    chat_check = verify_chat_connection(force=probe)

    return HealthResponse(
        status="UP",
        provider=settings.llm_provider,
        provider_label=settings.active_llm_provider_label,
        model=settings.active_llm_model,
        embedding_provider=settings.embedding_provider,
        embedding_provider_label=settings.active_embedding_provider_label,
        embedding_model=settings.active_embedding_model,
        cloud_configured=settings.has_valid_cloud_key,
        embedding_configured=settings.has_valid_embedding_key,
        chat_ok=bool(chat_check.get("ok")),
        chat_status=str(chat_check.get("status") or "unknown"),
        chat_message=str(chat_check.get("message") or ""),
        embedding_ok=bool(embed_check.get("ok")),
        embedding_status=str(embed_check.get("status") or "unknown"),
        embedding_message=str(embed_check.get("message") or ""),
        embedding_dimensions=(
            int(embed_check["dimensions"])
            if isinstance(embed_check.get("dimensions"), int)
            else settings.embedding_dimensions
        ),
    )


app.include_router(chat_router)
app.include_router(knowledge_base_router)
