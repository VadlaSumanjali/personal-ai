import logging
import threading
import time
import requests

from core.config import get_settings

logger = logging.getLogger(__name__)

EMBED_CONNECT_TIMEOUT_SECONDS = 5
_VALIDATION_CACHE_TTL_SECONDS = 60.0

_embed_session = requests.Session()
_validation_lock = threading.Lock()
_cached_validation: dict[str, object] | None = None
_cached_validation_key: tuple[str, str, str, int | None, bool] | None = None
_cached_validation_ts: float = 0.0


class EmbeddingServiceError(Exception):
    """Raised when generating embeddings via the configured cloud API fails."""

    def __init__(self, message: str, status_code: int = 502):
        super().__init__(message)
        self.message = message
        self.status_code = status_code


def _set_validation_cache(settings, result: dict[str, object]) -> None:
    global _cached_validation, _cached_validation_key, _cached_validation_ts
    key = (
        settings.embedding_provider,
        settings.embedding_api_base_url,
        settings.embedding_model,
        settings.embedding_dimensions,
        settings.has_valid_embedding_key,
    )
    with _validation_lock:
        _cached_validation = result
        _cached_validation_key = key
        _cached_validation_ts = time.monotonic()


def _map_embedding_http_error(resp: requests.Response, provider_label: str) -> EmbeddingServiceError:
    status = resp.status_code
    detail = ""
    try:
        data = resp.json()
        err = data.get("error")
        if isinstance(err, dict) and isinstance(err.get("message"), str):
            detail = err["message"].strip()
        elif isinstance(err, str):
            detail = err.strip()
    except ValueError:
        pass

    logger.warning("[EMBEDDING] %s returned HTTP %s", provider_label, status)

    if status in (401, 403):
        return EmbeddingServiceError(
            f"{provider_label} authentication failed (HTTP {status}). Verify EMBEDDING_API_KEY in backend/.env.",
            status_code=401,
        )
    if status == 402:
        return EmbeddingServiceError(
            f"{provider_label} returned HTTP 402 (Payment Required): active billing/credits are needed.",
            status_code=402,
        )
    if status == 429:
        return EmbeddingServiceError(
            f"{provider_label} rate limit exceeded (HTTP 429). Please retry shortly.",
            status_code=429,
        )
    if status >= 500:
        return EmbeddingServiceError(
            f"{provider_label} server error (HTTP {status}). Please try again later.",
            status_code=502,
        )
    suffix = f": {detail}" if detail else ""
    return EmbeddingServiceError(
        f"{provider_label} returned HTTP {status}{suffix}.",
        status_code=502,
    )


def _generate_gemini_embeddings(texts: list[str], settings) -> list[list[float]]:
    model_path = (
        settings.embedding_model
        if settings.embedding_model.startswith("models/")
        else f"models/{settings.embedding_model}"
    )
    url = f"{settings.embedding_api_base_url}/{model_path}:batchEmbedContents"
    requests_payload = []
    for text in texts:
        item: dict[str, object] = {
            "model": model_path,
            "content": {"parts": [{"text": text}]},
        }
        if settings.embedding_dimensions:
            item["outputDimensionality"] = settings.embedding_dimensions
        requests_payload.append(item)

    try:
        resp = _embed_session.post(
            url,
            json={"requests": requests_payload},
            headers={
                "x-goog-api-key": settings.embedding_api_key,
                "Content-Type": "application/json",
            },
            timeout=(EMBED_CONNECT_TIMEOUT_SECONDS, settings.embedding_timeout_seconds),
        )
    except requests.ConnectionError as exc:
        logger.warning("[EMBEDDING] Connection error reaching Google Gemini Embeddings API")
        raise EmbeddingServiceError(
            "Could not reach Google Gemini Embeddings API. Check your internet connection.",
            status_code=503,
        ) from exc
    except requests.Timeout as exc:
        logger.warning("[EMBEDDING] Timed out calling Google Gemini Embeddings API")
        raise EmbeddingServiceError(
            "Timed out generating embeddings via Google Gemini API.",
            status_code=504,
        ) from exc
    except requests.RequestException as exc:
        logger.warning("[EMBEDDING] Unexpected request failure calling Google Gemini Embeddings API: %s", type(exc).__name__)
        raise EmbeddingServiceError(
            "Unexpected error calling Google Gemini Embeddings API.",
            status_code=502,
        ) from exc

    if not resp.ok:
        raise _map_embedding_http_error(resp, "Google Gemini Embeddings API")

    try:
        data = resp.json()
    except ValueError as exc:
        logger.warning("[EMBEDDING] Google Gemini Embeddings API returned invalid JSON")
        raise EmbeddingServiceError("Google Gemini Embeddings API returned invalid JSON.", status_code=502) from exc

    raw_embeddings = data.get("embeddings")
    if not isinstance(raw_embeddings, list) or len(raw_embeddings) != len(texts):
        logger.warning("[EMBEDDING] Google Gemini Embeddings API returned unexpected embedding count")
        raise EmbeddingServiceError(
            "Google Gemini Embeddings API returned an unexpected embedding count.",
            status_code=502,
        )

    vectors: list[list[float]] = []
    for item in raw_embeddings:
        values = item.get("values") if isinstance(item, dict) else None
        if not isinstance(values, list) or not values:
            logger.warning("[EMBEDDING] Google Gemini Embeddings API returned an empty embedding vector")
            raise EmbeddingServiceError("Google Gemini Embeddings API returned an empty embedding vector.", status_code=502)
        vectors.append([float(v) for v in values])
    return vectors


def _generate_openai_compatible_embeddings(texts: list[str], settings) -> list[list[float]]:
    url = f"{settings.embedding_api_base_url}/embeddings"
    payload: dict[str, object] = {
        "model": settings.embedding_model,
        "input": texts,
    }
    if settings.embedding_dimensions:
        payload["dimensions"] = settings.embedding_dimensions

    try:
        resp = _embed_session.post(
            url,
            json=payload,
            headers={
                "Authorization": f"Bearer {settings.embedding_api_key}",
                "Content-Type": "application/json",
            },
            timeout=(EMBED_CONNECT_TIMEOUT_SECONDS, settings.embedding_timeout_seconds),
        )
    except requests.ConnectionError as exc:
        logger.warning("[EMBEDDING] Connection error reaching Cloud Embeddings API")
        raise EmbeddingServiceError(
            "Could not reach the configured cloud Embeddings API. Check your internet connection.",
            status_code=503,
        ) from exc
    except requests.Timeout as exc:
        logger.warning("[EMBEDDING] Timed out calling Cloud Embeddings API")
        raise EmbeddingServiceError(
            "Timed out generating embeddings via the cloud Embeddings API.",
            status_code=504,
        ) from exc
    except requests.RequestException as exc:
        logger.warning("[EMBEDDING] Unexpected request failure calling Cloud Embeddings API: %s", type(exc).__name__)
        raise EmbeddingServiceError(
            "Unexpected error calling cloud Embeddings API.",
            status_code=502,
        ) from exc

    if not resp.ok:
        raise _map_embedding_http_error(resp, "Cloud Embeddings API")

    try:
        data = resp.json()
    except ValueError as exc:
        logger.warning("[EMBEDDING] Cloud Embeddings API returned invalid JSON")
        raise EmbeddingServiceError("Cloud Embeddings API returned invalid JSON.", status_code=502) from exc

    items = data.get("data")
    if not isinstance(items, list) or len(items) != len(texts):
        logger.warning("[EMBEDDING] Cloud Embeddings API returned unexpected embedding count")
        raise EmbeddingServiceError(
            "Cloud Embeddings API returned an unexpected embedding count.",
            status_code=502,
        )

    sorted_items = sorted(items, key=lambda entry: entry.get("index", 0) if isinstance(entry, dict) else 0)
    vectors: list[list[float]] = []
    for item in sorted_items:
        vec = item.get("embedding") if isinstance(item, dict) else None
        if not isinstance(vec, list) or not vec:
            logger.warning("[EMBEDDING] Cloud Embeddings API returned an empty embedding vector")
            raise EmbeddingServiceError("Cloud Embeddings API returned an empty embedding vector.", status_code=502)
        vectors.append([float(v) for v in vec])
    return vectors


def generate_embeddings(texts: list[str]) -> list[list[float]]:
    """Generate vector embeddings exclusively via the configured cloud embedding API."""
    if not texts:
        return []

    settings = get_settings()
    if not settings.has_valid_embedding_key:
        logger.warning("[EMBEDDING] EMBEDDING_API_KEY is missing or placeholder in backend/.env")
        result = {
            "ok": False,
            "status": "missing_key",
            "message": "EMBEDDING_API_KEY is missing in backend/.env.",
        }
        _set_validation_cache(settings, result)
        raise EmbeddingServiceError(
            f"EMBEDDING_API_KEY is not configured in backend/.env for provider '{settings.embedding_provider}'. "
            "Add a valid cloud embedding API key and run Knowledge Base Re-index.",
            status_code=503,
        )

    try:
        if settings.embedding_provider == "gemini":
            vectors = _generate_gemini_embeddings(texts, settings)
        else:
            vectors = _generate_openai_compatible_embeddings(texts, settings)
    except EmbeddingServiceError as exc:
        status_label = (
            "invalid_key"
            if exc.status_code == 401
            else "payment_required"
            if exc.status_code == 402
            else "rate_limited"
            if exc.status_code == 429
            else "unreachable"
            if exc.status_code in (503, 504)
            else "error"
        )
        _set_validation_cache(
            settings,
            {"ok": False, "status": status_label, "message": exc.message},
        )
        raise

    dims = len(vectors[0]) if vectors else None
    _set_validation_cache(
        settings,
        {
            "ok": True,
            "status": "connected",
            "dimensions": dims,
            "message": f"Connected ({dims} dims)" if dims else "Connected",
        },
    )
    return vectors


def generate_query_embedding(query: str) -> list[float]:
    """Generate a single embedding vector for a semantic search query."""
    return generate_embeddings([query])[0]


def verify_embedding_connection(force: bool = False) -> dict[str, object]:
    """Validate embedding API key and connectivity independently from chat LLM."""
    settings = get_settings()
    if not settings.has_valid_embedding_key:
        result = {
            "ok": False,
            "status": "missing_key",
            "message": "EMBEDDING_API_KEY missing in backend/.env",
        }
        _set_validation_cache(settings, result)
        return result

    cache_key = (
        settings.embedding_provider,
        settings.embedding_api_base_url,
        settings.embedding_model,
        settings.embedding_dimensions,
        settings.has_valid_embedding_key,
    )
    if not force:
        with _validation_lock:
            if (
                _cached_validation is not None
                and _cached_validation_key == cache_key
                and (time.monotonic() - _cached_validation_ts) < _VALIDATION_CACHE_TTL_SECONDS
            ):
                return dict(_cached_validation)

    try:
        vectors = generate_embeddings(["connectivity check"])
        dims = len(vectors[0]) if vectors else None
        logger.info(
            "[EMBEDDING] Connectivity check succeeded (provider=%s, model=%s, dims=%s)",
            settings.embedding_provider,
            settings.embedding_model,
            dims,
        )
        return {
            "ok": True,
            "status": "connected",
            "dimensions": dims,
            "message": f"Verified ({dims} dims)" if dims else "Verified",
        }
    except EmbeddingServiceError as exc:
        status_label = (
            "invalid_key"
            if exc.status_code == 401
            else "payment_required"
            if exc.status_code == 402
            else "rate_limited"
            if exc.status_code == 429
            else "unreachable"
            if exc.status_code in (503, 504)
            else "error"
        )
        return {
            "ok": False,
            "status": status_label,
            "message": exc.message,
        }
