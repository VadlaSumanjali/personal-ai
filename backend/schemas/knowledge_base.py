from pydantic import BaseModel


class SourceIndexSummary(BaseModel):
    """Metadata summary for a single indexed Markdown file."""

    source: str
    chunks: int
    file_hash: str
    indexed_at: str
    up_to_date: bool


class IngestResponse(BaseModel):
    """Response returned after running knowledge-base ingestion."""

    status: str
    knowledge_base_dir: str
    embedding_model: str
    collection_name: str
    files_scanned: int
    files_indexed: int
    files_skipped_unchanged: int
    files_removed: int
    total_chunks: int
    sources: list[SourceIndexSummary]


class KnowledgeBaseStatusResponse(BaseModel):
    """Current indexing status and source breakdown for the knowledge base."""

    indexed: bool
    needs_reindex: bool
    knowledge_base_dir: str
    chroma_dir: str
    embedding_model: str
    collection_name: str
    total_chunks: int
    sources: list[SourceIndexSummary]


class RetrievalChunk(BaseModel):
    """Single retrieved Markdown chunk with source metadata and similarity distance."""

    source: str
    category: str = "general"
    section: str
    heading_path: str
    distance: float
    content: str


class SearchResponse(BaseModel):
    """Response returned by semantic search over the knowledge base."""

    query: str
    embedding_model: str
    results: list[RetrievalChunk]
