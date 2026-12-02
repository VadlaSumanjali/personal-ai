from dataclasses import dataclass
import os
from pathlib import Path
import re
import threading
from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BACKEND_DIR.parent
ENV_FILE = BACKEND_DIR / ".env"

_settings_lock = threading.Lock()
_cached_settings: "Settings | None" = None
_cached_env_mtime_ns: int | None = None


def is_configured_secret(value: str | None) -> bool:
    """Return True only when an API key is present and not an obvious placeholder."""
    if not value:
        return False
    cleaned = value.strip()
    if not cleaned:
        return False
    lowered = cleaned.lower()
    if lowered.startswith("your_") or lowered in {"changeme", "replace_me", "none", "null"}:
        return False
    if cleaned.startswith("<") and cleaned.endswith(">"):
        return False
    return True


def _env_int(name: str, default: int, min_value: int = 1) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        parsed = int(raw.strip())
        return max(min_value, parsed)
    except ValueError:
        return default


def _env_float(
    name: str,
    default: float,
    min_value: float = 0.0,
    max_value: float | None = None,
) -> float:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        parsed = float(raw.strip())
        if parsed < min_value:
            return min_value
        if max_value is not None and parsed > max_value:
            return max_value
        return parsed
    except ValueError:
        return default


def _sanitize_collection_segment(value: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9]+", "_", value.strip().lower()).strip("_")
    return cleaned or "default"


@dataclass(frozen=True)
class Settings:
    llm_provider: str
    llm_api_key: str
    llm_base_url: str
    llm_model: str
    ollama_cloud_api_key: str
    ollama_cloud_base_url: str
    ollama_cloud_model: str
    llm_max_tokens: int
    llm_temperature: float
    llm_top_p: float
    llm_timeout_seconds: int
    llm_fallback_models: tuple[str, ...]
    embedding_provider: str
    embedding_api_key: str
    embedding_api_base_url: str
    embedding_model: str
    embedding_dimensions: int | None
    embedding_timeout_seconds: int
    rag_max_distance: float
    cors_origins: tuple[str, ...]
    cors_origin_regex: str | None

    @property
    def active_llm_api_key(self) -> str:
        if self.llm_provider == "ollama_cloud":
            return self.ollama_cloud_api_key
        if self.llm_provider == "gemini":
            return self.llm_api_key or (
                self.embedding_api_key if self.embedding_provider == "gemini" else ""
            )
        return self.llm_api_key

    @property
    def active_llm_base_url(self) -> str:
        if self.llm_provider == "ollama_cloud":
            return self.ollama_cloud_base_url
        return self.llm_base_url

    @property
    def active_llm_model(self) -> str:
        if self.llm_provider == "ollama_cloud":
            return self.ollama_cloud_model
        return self.llm_model

    @property
    def candidate_llm_models(self) -> tuple[str, ...]:
        primary = self.active_llm_model
        if self.llm_provider == "ollama_cloud":
            return (primary,)
        return tuple(dict.fromkeys([primary, *self.llm_fallback_models]))

    @property
    def active_llm_provider_label(self) -> str:
        if self.llm_provider == "ollama_cloud":
            return "Ollama Cloud"
        if self.llm_provider == "gemini":
            return "Google Gemini API"
        return "OpenAI-Compatible API"

    @property
    def has_valid_cloud_key(self) -> bool:
        return is_configured_secret(self.active_llm_api_key)

    @property
    def has_valid_embedding_key(self) -> bool:
        return is_configured_secret(self.embedding_api_key)

    @property
    def active_embedding_model(self) -> str:
        return self.embedding_model

    @property
    def active_embedding_provider_label(self) -> str:
        if self.embedding_provider == "gemini":
            return "Google Gemini API"
        return "OpenAI-Compatible API"

    @property
    def active_collection_name(self) -> str:
        provider_part = _sanitize_collection_segment(self.embedding_provider)
        model_part = _sanitize_collection_segment(self.embedding_model)
        dim_part = f"_{self.embedding_dimensions}" if self.embedding_dimensions else ""
        return f"kb_api_{provider_part}_{model_part}{dim_part}"[:63]


def _build_settings() -> Settings:
    llm_provider = os.getenv("LLM_PROVIDER", "gemini").strip().lower()
    if llm_provider not in {"gemini", "ollama_cloud", "openai_compatible"}:
        llm_provider = "gemini"

    default_llm_base = (
        "https://generativelanguage.googleapis.com/v1beta/openai"
        if llm_provider == "gemini"
        else "https://ollama.com/v1"
        if llm_provider == "ollama_cloud"
        else "https://api.openai.com/v1"
    )
    default_llm_model = (
        "gemini-flash-lite-latest"
        if llm_provider == "gemini"
        else "gpt-oss:20b"
        if llm_provider == "ollama_cloud"
        else "gpt-4o-mini"
    )
    default_fallbacks = (
        ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]
        if llm_provider == "gemini"
        else []
    )
    raw_fallbacks = os.getenv("LLM_FALLBACK_MODELS")
    if raw_fallbacks is not None:
        fallback_models = tuple(m.strip() for m in raw_fallbacks.split(",") if m.strip())
    else:
        fallback_models = tuple(default_fallbacks)

    embedding_provider = os.getenv("EMBEDDING_PROVIDER", "gemini").strip().lower()
    if embedding_provider not in {"gemini", "openai_compatible"}:
        embedding_provider = "gemini"

    default_embed_base = (
        "https://generativelanguage.googleapis.com/v1beta"
        if embedding_provider == "gemini"
        else "https://api.openai.com/v1"
    )
    default_embed_model = (
        "gemini-embedding-001"
        if embedding_provider == "gemini"
        else "text-embedding-3-small"
    )

    raw_dim = os.getenv("EMBEDDING_DIMENSIONS", "").strip()
    embedding_dimensions: int | None = None
    if raw_dim:
        try:
            parsed_dim = int(raw_dim)
            if parsed_dim > 0:
                embedding_dimensions = parsed_dim
        except ValueError:
            embedding_dimensions = None

    default_cors = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:5174",
        "http://127.0.0.1:5174",
        "https://personal-ai-frontend-d3j8.onrender.com",
    ]
    extra_cors = [
        origin.strip().rstrip("/")
        for origin in os.getenv("CORS_ORIGINS", "").split(",")
        if origin.strip()
    ]
    merged_cors = tuple(dict.fromkeys([*default_cors, *extra_cors]))
    cors_origin_regex = os.getenv(
        "CORS_ORIGIN_REGEX",
        r"^https://[a-zA-Z0-9-]+\.onrender\.com$",
    ).strip() or None

    return Settings(
        llm_provider=llm_provider,
        llm_api_key=os.getenv("LLM_API_KEY", "").strip(),
        llm_base_url=os.getenv("LLM_BASE_URL", default_llm_base).strip().rstrip("/"),
        llm_model=os.getenv("LLM_MODEL", default_llm_model).strip() or default_llm_model,
        ollama_cloud_api_key=os.getenv("OLLAMA_CLOUD_API_KEY", "").strip(),
        ollama_cloud_base_url=os.getenv("OLLAMA_CLOUD_BASE_URL", "https://ollama.com/v1").strip().rstrip("/"),
        ollama_cloud_model=os.getenv("OLLAMA_CLOUD_MODEL", "gpt-oss:20b").strip() or "gpt-oss:20b",
        llm_max_tokens=_env_int("LLM_MAX_TOKENS", 500, min_value=16),
        llm_temperature=_env_float("LLM_TEMPERATURE", 0.2, min_value=0.0, max_value=2.0),
        llm_top_p=_env_float("LLM_TOP_P", 0.9, min_value=0.05, max_value=1.0),
        llm_timeout_seconds=_env_int("LLM_TIMEOUT_SECONDS", 60, min_value=5),
        llm_fallback_models=fallback_models,
        embedding_provider=embedding_provider,
        embedding_api_key=os.getenv("EMBEDDING_API_KEY", "").strip(),
        embedding_api_base_url=os.getenv("EMBEDDING_API_BASE_URL", default_embed_base).strip().rstrip("/"),
        embedding_model=os.getenv("EMBEDDING_MODEL", default_embed_model).strip() or default_embed_model,
        embedding_dimensions=embedding_dimensions,
        embedding_timeout_seconds=_env_int("EMBEDDING_TIMEOUT_SECONDS", 30, min_value=5),
        rag_max_distance=_env_float("RAG_MAX_DISTANCE", 0.43, min_value=0.05, max_value=2.0),
        cors_origins=merged_cors,
        cors_origin_regex=cors_origin_regex,
    )


def get_settings() -> Settings:
    """Return Settings, automatically reloading backend/.env if its modification time changes."""
    global _cached_settings, _cached_env_mtime_ns
    try:
        current_mtime_ns = ENV_FILE.stat().st_mtime_ns if ENV_FILE.exists() else None
    except OSError:
        current_mtime_ns = None

    if _cached_settings is not None and current_mtime_ns == _cached_env_mtime_ns:
        return _cached_settings

    with _settings_lock:
        if _cached_settings is not None and current_mtime_ns == _cached_env_mtime_ns:
            return _cached_settings
        if ENV_FILE.exists():
            load_dotenv(dotenv_path=ENV_FILE, override=_cached_settings is not None)
        _cached_env_mtime_ns = current_mtime_ns
        _cached_settings = _build_settings()
        return _cached_settings
