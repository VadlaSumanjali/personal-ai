from collections import OrderedDict
from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import logging
from pathlib import Path
import re
import threading
import time

import chromadb

from core.config import get_settings
from schemas.knowledge_base import (
    IngestResponse,
    KnowledgeBaseStatusResponse,
    RetrievalChunk,
    SourceIndexSummary,
)
from services.embedding_service import (
    EmbeddingServiceError,
    generate_embeddings,
    generate_query_embedding,
)

logger = logging.getLogger(__name__)

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
KNOWLEDGE_BASE_DIR = PROJECT_ROOT / "knowledge-base"
CHROMA_DB_DIR = Path(__file__).resolve().parent.parent / "chroma_db"
COLLECTION_NAME = "personal_knowledge_base"

MAX_CHUNK_CHARS = 1100
HEADING_RE = re.compile(r"^(#{1,3})\s+(.+?)\s*$")
CATEGORY_BY_FILENAME = {
    "01-personal-profile.md": "personal_profile",
    "02-family.md": "family",
    "03-education.md": "education",
    "04-experience-and-internships.md": "experience",
    "05-skills-and-learning.md": "skills",
    "06-projects.md": "projects",
    "07-career-and-job-search.md": "career",
    "08-hobbies-and-interests.md": "hobbies",
    "09-achievements-and-certifications.md": "achievements",
    "10-goals-and-plans.md": "goals",
    "11-daily-routine-and-preferences.md": "preferences",
    "12-missing-information.md": "missing_information",
}


def _infer_category(source_rel_path: str) -> str:
    name = Path(source_rel_path).name.lower()
    if name in CATEGORY_BY_FILENAME:
        return CATEGORY_BY_FILENAME[name]
    return Path(source_rel_path).stem.lstrip("0123456789-_") or "general"

_chroma_client: chromadb.PersistentClient | None = None
_chroma_collections: dict[str, object] = {}
_cached_chunk_counts: dict[str, int] = {}
_QUERY_EMBED_CACHE_MAX = 128
_query_embed_cache: OrderedDict[tuple[str, str, str], list[float]] = OrderedDict()
_cache_lock = threading.Lock()


@dataclass
class MarkdownChunk:
    chunk_id: str
    content: str
    metadata: dict[str, str | int]


def get_chroma_collection():
    """Return the cached persistent ChromaDB collection for the active embedding provider."""
    global _chroma_client
    settings = get_settings()
    collection_name = settings.active_collection_name
    cached = _chroma_collections.get(collection_name)
    if cached is not None:
        return cached

    with _cache_lock:
        cached = _chroma_collections.get(collection_name)
        if cached is not None:
            return cached
        CHROMA_DB_DIR.mkdir(parents=True, exist_ok=True)
        if _chroma_client is None:
            _chroma_client = chromadb.PersistentClient(path=str(CHROMA_DB_DIR))
        collection = _chroma_client.get_or_create_collection(
            name=collection_name,
            metadata={
                "hnsw:space": "cosine",
                "embedding_provider": settings.embedding_provider,
                "embedding_model": settings.active_embedding_model,
            },
        )
        _chroma_collections[collection_name] = collection
        return collection


def _get_collection_count(collection) -> int:
    """Return cached ChromaDB chunk count for the active collection."""
    collection_name = get_settings().active_collection_name
    if collection_name in _cached_chunk_counts:
        return _cached_chunk_counts[collection_name]
    count = collection.count()
    _cached_chunk_counts[collection_name] = count
    return count


def invalidate_kb_caches() -> None:
    """Clear cached collection counts and query embeddings after re-indexing."""
    with _cache_lock:
        _cached_chunk_counts.clear()
        _query_embed_cache.clear()


def discover_markdown_files() -> list[Path]:
    """Recursively find non-empty personal-knowledge Markdown files, skipping README.md."""
    if not KNOWLEDGE_BASE_DIR.exists() or not KNOWLEDGE_BASE_DIR.is_dir():
        return []

    discovered: list[Path] = []
    for path in sorted(KNOWLEDGE_BASE_DIR.rglob("*.md")):
        if not path.is_file():
            continue
        # knowledge-base/README.md is an index document, not personal facts.
        if path.name.lower() == "readme.md":
            continue
        # Skip empty or whitespace-only files.
        if not path.read_text(encoding="utf-8").strip():
            continue
        discovered.append(path)
    return discovered


def _compute_file_hash(content: str) -> str:
    return hashlib.sha256(content.encode("utf-8")).hexdigest()


def _split_oversized_section(header_prefix: str, body: str, max_chars: int) -> list[str]:
    """Split a long section along blank-line or line boundaries while keeping the heading."""
    available = max(250, max_chars - len(header_prefix) - 2)
    paragraphs = [p.strip() for p in re.split(r"\n\s*\n", body) if p.strip()]
    if not paragraphs:
        return []

    parts: list[str] = []
    current_blocks: list[str] = []
    current_len = 0

    for para in paragraphs:
        if len(para) > available:
            if current_blocks:
                parts.append(f"{header_prefix}\n\n" + "\n\n".join(current_blocks))
                current_blocks = []
                current_len = 0

            lines = para.splitlines()
            line_buf: list[str] = []
            line_len = 0
            for line in lines:
                if line_buf and line_len + len(line) + 1 > available:
                    parts.append(f"{header_prefix}\n\n" + "\n".join(line_buf))
                    line_buf = [line]
                    line_len = len(line)
                else:
                    line_buf.append(line)
                    line_len += len(line) + 1
            if line_buf:
                parts.append(f"{header_prefix}\n\n" + "\n".join(line_buf))
            continue

        added_len = len(para) + (2 if current_blocks else 0)
        if current_blocks and current_len + added_len > available:
            parts.append(f"{header_prefix}\n\n" + "\n\n".join(current_blocks))
            current_blocks = [para]
            current_len = len(para)
        else:
            current_blocks.append(para)
            current_len += added_len

    if current_blocks:
        parts.append(f"{header_prefix}\n\n" + "\n\n".join(current_blocks))

    return parts


def chunk_markdown_document(
    source_rel_path: str,
    filename: str,
    raw_content: str,
    file_hash: str,
    indexed_at: str,
) -> list[MarkdownChunk]:
    """Split a Markdown file by headings while preserving document and section context."""
    lines = raw_content.splitlines()
    doc_title = filename
    h2_title = ""
    h3_title = ""

    sections: list[tuple[str, str, list[str]]] = []
    current_lines: list[str] = []

    def current_heading_info() -> tuple[str, str]:
        parts = [p for p in (doc_title, h2_title, h3_title) if p]
        section_name = h3_title or h2_title or doc_title
        return section_name, " > ".join(parts)

    def flush_section() -> None:
        text = "\n".join(current_lines).strip()
        if text:
            section_name, heading_path = current_heading_info()
            sections.append((section_name, heading_path, [text]))
        current_lines.clear()

    for line in lines:
        match = HEADING_RE.match(line)
        if match:
            level = len(match.group(1))
            heading_text = match.group(2).strip()
            if level == 1:
                flush_section()
                doc_title = heading_text
                h2_title = ""
                h3_title = ""
            elif level == 2:
                flush_section()
                h2_title = heading_text
                h3_title = ""
            else:
                flush_section()
                h3_title = heading_text
        else:
            current_lines.append(line)

    flush_section()

    if not sections and raw_content.strip():
        sections.append((doc_title, doc_title, [raw_content.strip()]))

    chunks: list[MarkdownChunk] = []
    chunk_index = 0

    for section_name, heading_path, body_parts in sections:
        body = "\n\n".join(body_parts).strip()
        if not body:
            continue

        header_prefix = f"Source: {source_rel_path}\nSection: {heading_path}"
        full_text = f"{header_prefix}\n\n{body}"

        if len(full_text) <= MAX_CHUNK_CHARS:
            piece_texts = [full_text]
        else:
            piece_texts = _split_oversized_section(header_prefix, body, MAX_CHUNK_CHARS)

        for piece in piece_texts:
            chunk_id = hashlib.sha256(
                f"{source_rel_path}::{chunk_index}::{file_hash}".encode("utf-8")
            ).hexdigest()
            chunks.append(
                MarkdownChunk(
                    chunk_id=chunk_id,
                    content=piece,
                    metadata={
                        "source": source_rel_path,
                        "filename": filename,
                        "category": _infer_category(source_rel_path),
                        "section": section_name,
                        "heading_path": heading_path,
                        "chunk_index": chunk_index,
                        "file_hash": file_hash,
                        "indexed_at": indexed_at,
                    },
                )
            )
            chunk_index += 1

    return chunks


def _get_existing_source_map(collection) -> dict[str, dict]:
    """Return stored chunk counts and hashes grouped by source filename."""
    result = collection.get(include=["metadatas"])
    metadatas = result.get("metadatas") or []
    by_source: dict[str, dict] = {}

    for meta in metadatas:
        if not meta:
            continue
        source = str(meta.get("source", ""))
        if not source:
            continue
        entry = by_source.setdefault(
            source,
            {
                "chunks": 0,
                "file_hash": str(meta.get("file_hash", "")),
                "indexed_at": str(meta.get("indexed_at", "")),
            },
        )
        entry["chunks"] += 1

    return by_source


def ingest_knowledge_base(force: bool = False) -> IngestResponse:
    """Discover Markdown files in knowledge-base/, chunk them, embed via Ollama, and store in ChromaDB."""
    collection = get_chroma_collection()
    files = discover_markdown_files()
    existing_by_source = _get_existing_source_map(collection)

    disk_sources: dict[str, tuple[Path, str, str]] = {}
    for path in files:
        rel_source = path.relative_to(KNOWLEDGE_BASE_DIR).as_posix()
        raw_content = path.read_text(encoding="utf-8")
        file_hash = _compute_file_hash(raw_content)
        disk_sources[rel_source] = (path, raw_content, file_hash)

    files_removed = 0
    for old_source in list(existing_by_source.keys()):
        if old_source not in disk_sources:
            collection.delete(where={"source": old_source})
            files_removed += 1

    files_indexed = 0
    files_skipped_unchanged = 0
    now_iso = datetime.now(timezone.utc).isoformat()

    for rel_source, (path, raw_content, file_hash) in disk_sources.items():
        existing = existing_by_source.get(rel_source)
        if not force and existing and existing["file_hash"] == file_hash and existing["chunks"] > 0:
            files_skipped_unchanged += 1
            continue

        # Remove any stale chunks for this source before inserting fresh chunks.
        if existing:
            collection.delete(where={"source": rel_source})

        chunks = chunk_markdown_document(
            source_rel_path=rel_source,
            filename=path.name,
            raw_content=raw_content,
            file_hash=file_hash,
            indexed_at=now_iso,
        )

        if chunks:
            embeddings = generate_embeddings([c.content for c in chunks])
            collection.upsert(
                ids=[c.chunk_id for c in chunks],
                documents=[c.content for c in chunks],
                embeddings=embeddings,
                metadatas=[c.metadata for c in chunks],
            )

        files_indexed += 1

    invalidate_kb_caches()
    updated_map = _get_existing_source_map(collection)
    summaries = [
        SourceIndexSummary(
            source=source,
            chunks=info["chunks"],
            file_hash=info["file_hash"],
            indexed_at=info["indexed_at"],
            up_to_date=(
                source in disk_sources
                and disk_sources[source][2] == info["file_hash"]
            ),
        )
        for source, info in sorted(updated_map.items())
    ]

    settings = get_settings()
    return IngestResponse(
        status="ok",
        knowledge_base_dir=str(KNOWLEDGE_BASE_DIR),
        embedding_model=settings.active_embedding_model,
        collection_name=settings.active_collection_name,
        files_scanned=len(files),
        files_indexed=files_indexed,
        files_skipped_unchanged=files_skipped_unchanged,
        files_removed=files_removed,
        total_chunks=collection.count(),
        sources=summaries,
    )


def get_knowledge_base_status() -> KnowledgeBaseStatusResponse:
    """Report indexed sources, chunk counts, and whether any Markdown files changed on disk."""
    settings = get_settings()
    collection = get_chroma_collection()
    existing_by_source = _get_existing_source_map(collection)
    files = discover_markdown_files()

    disk_hashes: dict[str, str] = {}
    for path in files:
        rel_source = path.relative_to(KNOWLEDGE_BASE_DIR).as_posix()
        raw_content = path.read_text(encoding="utf-8")
        disk_hashes[rel_source] = _compute_file_hash(raw_content)

    needs_reindex = set(existing_by_source.keys()) != set(disk_hashes.keys())
    if not needs_reindex:
        for source, disk_hash in disk_hashes.items():
            if existing_by_source.get(source, {}).get("file_hash") != disk_hash:
                needs_reindex = True
                break

    summaries = [
        SourceIndexSummary(
            source=source,
            chunks=info["chunks"],
            file_hash=info["file_hash"],
            indexed_at=info["indexed_at"],
            up_to_date=(disk_hashes.get(source) == info["file_hash"]),
        )
        for source, info in sorted(existing_by_source.items())
    ]

    total_chunks = collection.count()
    return KnowledgeBaseStatusResponse(
        indexed=total_chunks > 0,
        needs_reindex=needs_reindex,
        knowledge_base_dir=str(KNOWLEDGE_BASE_DIR),
        chroma_dir=str(CHROMA_DB_DIR),
        embedding_model=settings.active_embedding_model,
        collection_name=settings.active_collection_name,
        total_chunks=total_chunks,
        sources=summaries,
    )


def _get_or_create_query_embedding(cleaned_query: str) -> tuple[list[float], bool]:
    """Return a cached query embedding when available, otherwise compute via the active embedder."""
    settings = get_settings()
    cache_key = (
        settings.embedding_provider,
        settings.active_embedding_model,
        " ".join(cleaned_query.lower().split()),
    )
    with _cache_lock:
        cached = _query_embed_cache.get(cache_key)
        if cached is not None:
            _query_embed_cache.move_to_end(cache_key)
            return cached, True

    embedding = generate_query_embedding(cleaned_query)
    with _cache_lock:
        _query_embed_cache[cache_key] = embedding
        _query_embed_cache.move_to_end(cache_key)
        while len(_query_embed_cache) > _QUERY_EMBED_CACHE_MAX:
            _query_embed_cache.popitem(last=False)
    return embedding, False


def search_knowledge_base(
    query: str,
    top_k: int = 4,
    max_distance: float | None = None,
    timings_out: dict[str, float] | None = None,
) -> list[RetrievalChunk]:
    """Run semantic similarity search against ChromaDB using cached query embeddings."""
    cleaned_query = query.strip()
    if not cleaned_query:
        return []

    settings = get_settings()
    collection = get_chroma_collection()
    total = _get_collection_count(collection)
    if total == 0:
        return []

    t_embed_start = time.perf_counter()
    query_embedding, cache_hit = _get_or_create_query_embedding(cleaned_query)
    embedding_ms = (time.perf_counter() - t_embed_start) * 1000
    logger.info(
        "Embedding %s in %.1f ms (provider=%s, model=%s)",
        "cache hit" if cache_hit else "generated",
        embedding_ms,
        settings.embedding_provider,
        settings.active_embedding_model,
    )

    t_retrieval_start = time.perf_counter()
    try:
        result = collection.query(
            query_embeddings=[query_embedding],
            n_results=min(top_k, total),
            include=["documents", "metadatas", "distances"],
        )
    except Exception as exc:
        msg = str(exc)
        if "dimension" in msg.lower():
            raise EmbeddingServiceError(
                f"Vector dimension mismatch for collection '{settings.active_collection_name}' "
                f"(query dim={len(query_embedding)} from '{settings.active_embedding_model}'): {msg}. "
                "Explicitly re-index documents before querying with this embedding model.",
                status_code=409,
            ) from exc
        raise
    retrieval_ms = (time.perf_counter() - t_retrieval_start) * 1000

    documents = (result.get("documents") or [[]])[0]
    metadatas = (result.get("metadatas") or [[]])[0]
    distances = (result.get("distances") or [[]])[0]

    matches: list[RetrievalChunk] = []
    seen_keys: set[tuple[str, str]] = set()
    for doc, meta, dist in zip(documents, metadatas, distances):
        distance_val = float(dist) if dist is not None else 1.0
        if max_distance is not None and distance_val > max_distance:
            continue
        meta = meta or {}
        source_val = str(meta.get("source", "unknown"))
        section_val = str(meta.get("section", "General"))
        dedup_key = (source_val, str(doc).strip()[:160])
        if dedup_key in seen_keys:
            continue
        seen_keys.add(dedup_key)
        matches.append(
            RetrievalChunk(
                source=source_val,
                category=str(meta.get("category", "general")),
                section=section_val,
                heading_path=str(meta.get("heading_path", "")),
                distance=round(distance_val, 4),
                content=str(doc),
            )
        )

    logger.info(
        "ChromaDB retrieval completed in %.1f ms (collection_chunks=%d, top_k=%d, matched=%d)",
        retrieval_ms,
        total,
        top_k,
        len(matches),
    )

    if timings_out is not None:
        timings_out["embedding_ms"] = round(embedding_ms, 1)
        timings_out["retrieval_ms"] = round(retrieval_ms, 1)
        timings_out["retrieval_count"] = len(matches)

    return matches


def get_source_chunks(source_name: str) -> list[RetrievalChunk]:
    """Return all indexed chunks for a specific source file ordered by chunk_index."""
    collection = get_chroma_collection()
    result = collection.get(
        where={"source": source_name},
        include=["documents", "metadatas"],
    )
    documents = result.get("documents") or []
    metadatas = result.get("metadatas") or []

    rows: list[tuple[int, RetrievalChunk]] = []
    for doc, meta in zip(documents, metadatas):
        meta = meta or {}
        idx = int(meta.get("chunk_index", 0))
        rows.append(
            (
                idx,
                RetrievalChunk(
                    source=str(meta.get("source", source_name)),
                    category=str(meta.get("category", "general")),
                    section=str(meta.get("section", "General")),
                    heading_path=str(meta.get("heading_path", "")),
                    distance=0.0,
                    content=str(doc),
                ),
            )
        )

    rows.sort(key=lambda item: item[0])
    return [chunk for _, chunk in rows]
