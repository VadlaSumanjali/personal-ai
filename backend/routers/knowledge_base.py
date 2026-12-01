from fastapi import APIRouter, Query

from core.config import get_settings
from schemas.knowledge_base import (
    IngestResponse,
    KnowledgeBaseStatusResponse,
    SearchResponse,
)
from services.knowledge_base_service import (
    get_knowledge_base_status,
    ingest_knowledge_base,
    search_knowledge_base,
)

router = APIRouter(prefix="/api/knowledge-base", tags=["knowledge-base"])


@router.post("/ingest", response_model=IngestResponse)
def trigger_ingest(
    force: bool = Query(default=False, description="Force re-indexing all Markdown files"),
) -> IngestResponse:
    """Ingest or re-index Markdown files from the local knowledge-base directory."""
    return ingest_knowledge_base(force=force)


@router.get("/status", response_model=KnowledgeBaseStatusResponse)
def knowledge_base_status() -> KnowledgeBaseStatusResponse:
    """Return indexed knowledge-base sources, chunk counts, and re-index status."""
    return get_knowledge_base_status()


@router.get("/search", response_model=SearchResponse)
def search_knowledge(
    q: str = Query(..., min_length=1, description="Semantic search query"),
    top_k: int = Query(default=4, ge=1, le=10),
) -> SearchResponse:
    """Retrieve the most relevant knowledge-base chunks for a query."""
    results = search_knowledge_base(q, top_k=top_k)
    return SearchResponse(
        query=q,
        embedding_model=get_settings().active_embedding_model,
        results=results,
    )
