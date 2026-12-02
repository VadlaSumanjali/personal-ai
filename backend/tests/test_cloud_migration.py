import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from fastapi.testclient import TestClient  # noqa: E402
import requests  # noqa: E402

from core.config import Settings, is_configured_secret  # noqa: E402
from main import app  # noqa: E402
from schemas.chat import ChatMessage  # noqa: E402
from services import embedding_service, llm_service  # noqa: E402
from services.embedding_service import EmbeddingServiceError  # noqa: E402
from services.knowledge_base_service import (  # noqa: E402
    CHROMA_DB_DIR,
    _get_collection_count,
    search_knowledge_base,
)
import services.knowledge_base_service as kb_service  # noqa: E402


class _FakeStreamResponse:
    def __init__(self, lines: list[str], status_code: int = 200, json_body: dict | None = None):
        self._lines = lines
        self.status_code = status_code
        self.ok = 200 <= status_code < 300
        self._json_body = json_body or {}
        self.closed = False

    def iter_lines(self, decode_unicode: bool = True):
        for line in self._lines:
            yield line

    def json(self):
        return self._json_body

    def close(self):
        self.closed = True


class _FakeJsonResponse:
    def __init__(self, status_code: int = 200, json_body: dict | None = None):
        self.status_code = status_code
        self.ok = 200 <= status_code < 300
        self._json_body = json_body or {}

    def json(self):
        return self._json_body


def _api_settings(**overrides) -> Settings:
    defaults = dict(
        llm_provider="ollama_cloud",
        llm_api_key="",
        llm_base_url="https://generativelanguage.googleapis.com/v1beta/openai",
        llm_model="gemini-3.1-flash-lite",
        ollama_cloud_api_key="test-cloud-secret-never-leak",
        ollama_cloud_base_url="https://ollama.com/v1",
        ollama_cloud_model="gpt-oss:20b",
        llm_max_tokens=500,
        llm_temperature=0.2,
        llm_top_p=0.9,
        llm_timeout_seconds=60,
        llm_fallback_models=("gemini-3.5-flash-lite", "gemini-3.1-flash-lite"),
        embedding_provider="gemini",
        embedding_api_key="test-embed-secret-never-leak",
        embedding_api_base_url="https://generativelanguage.googleapis.com/v1beta",
        embedding_model="gemini-embedding-001",
        embedding_dimensions=768,
        embedding_timeout_seconds=30,
        rag_max_distance=0.43,
        cors_origins=(
            "http://localhost:5173",
            "https://personal-ai-frontend-d3j8.onrender.com",
        ),
        cors_origin_regex=r"^https://[a-zA-Z0-9-]+\.onrender\.com$",
    )
    defaults.update(overrides)
    return Settings(**defaults)


class ApiOnlyMigrationTests(unittest.TestCase):
    def test_placeholder_keys_are_treated_as_unconfigured(self):
        self.assertFalse(is_configured_secret(""))
        self.assertFalse(is_configured_secret("   "))
        self.assertFalse(is_configured_secret("your_embedding_api_key_here"))
        self.assertFalse(is_configured_secret("<replace_me>"))
        self.assertTrue(is_configured_secret("test-real-looking-key"))

    def test_health_exposes_independent_validation_without_secrets(self):
        cfg = _api_settings(llm_provider="gemini")
        client = TestClient(app)
        with (
            patch("main.get_settings", return_value=cfg),
            patch("main.verify_embedding_connection", return_value={"ok": True, "status": "connected", "dimensions": 768, "message": "Verified (768 dims)"}),
            patch("main.verify_chat_connection", return_value={"ok": False, "status": "payment_required", "message": "Ollama Cloud returned HTTP 402"}),
        ):
            resp = client.get("/api/health")
        self.assertEqual(resp.status_code, 200)
        body_text = resp.text
        data = resp.json()
        self.assertEqual(data["status"], "UP")
        self.assertIn(data["provider"], ("gemini", "ollama_cloud", "openai_compatible"))
        self.assertTrue(data["embedding_ok"])
        self.assertEqual(data["embedding_status"], "connected")
        self.assertFalse(data["chat_ok"])
        self.assertEqual(data["chat_status"], "payment_required")
        self.assertNotIn(cfg.ollama_cloud_api_key, body_text)
        self.assertNotIn(cfg.embedding_api_key, body_text)

    def test_verify_chat_connection_reports_402_as_not_connected(self):
        cfg = _api_settings(llm_provider="ollama_cloud")
        fake_402 = _FakeStreamResponse([], status_code=402, json_body={"error": {"message": "Add credits"}})
        with (
            patch("services.llm_service.get_settings", return_value=cfg),
            patch.object(llm_service._http_session, "post", return_value=fake_402),
        ):
            status = llm_service.verify_chat_connection(force=True)
            cached = llm_service.verify_chat_connection(force=False)
        self.assertFalse(status["ok"])
        self.assertEqual(status["status"], "payment_required")
        self.assertEqual(cached["status"], "payment_required")
        self.assertIn("402", status["message"])

    def test_gemini_chat_provider_reuses_embedding_key_when_llm_key_unset(self):
        cfg = _api_settings(llm_provider="gemini", llm_model="gemini-flash-lite-latest", llm_api_key="")
        self.assertEqual(cfg.active_llm_api_key, "test-embed-secret-never-leak")
        self.assertEqual(cfg.active_llm_model, "gemini-flash-lite-latest")
        self.assertEqual(cfg.active_llm_provider_label, "Google Gemini API")

    def test_transient_503_falls_back_to_secondary_gemini_model(self):
        cfg = _api_settings(llm_provider="gemini", llm_model="gemini-flash-lite-latest")
        resp_503 = _FakeStreamResponse([], status_code=503, json_body={"error": {"message": "High demand"}})
        resp_200 = _FakeStreamResponse(
            ['data: {"choices":[{"delta":{"content":"Hi!"}}]}', "data: [DONE]"],
            status_code=200,
        )
        with (
            patch("services.llm_service.get_settings", return_value=cfg),
            patch.object(llm_service._http_session, "post", side_effect=[resp_503, resp_200]) as mock_post,
        ):
            stream, _sources, timings = llm_service.open_llm_stream([ChatMessage(role="user", content="Hi")])
        self.assertIs(stream, resp_200)
        self.assertEqual(mock_post.call_count, 2)
        self.assertEqual(timings["model"], "gemini-3.5-flash-lite")

    def test_hybrid_rag_prompt_allows_general_ai_when_no_relevant_chunks(self):
        cfg = _api_settings(llm_provider="gemini", rag_max_distance=0.43)
        timings: dict[str, object] = {}
        with (
            patch("services.llm_service.get_settings", return_value=cfg),
            patch("services.llm_service.search_knowledge_base", return_value=[]),
        ):
            msgs, sources = llm_service.build_llm_messages(
                [ChatMessage(role="user", content="What is Java?")],
                timings,
            )
        self.assertEqual(sources, [])
        self.assertEqual(timings["retrieval_count"], 0)
        self.assertIn("general knowledge", msgs[0]["content"].lower())
        self.assertNotIn("do not refuse", msgs[0]["content"].lower())

    def test_cors_allows_render_frontend_and_blocks_unknown_origin(self):
        client = TestClient(app)
        render_origin = "https://personal-ai-frontend-d3j8.onrender.com"

        preflight = client.options(
            "/api/knowledge-base/status",
            headers={
                "Origin": render_origin,
                "Access-Control-Request-Method": "GET",
            },
        )
        self.assertEqual(preflight.status_code, 200)
        self.assertEqual(preflight.headers.get("access-control-allow-origin"), render_origin)

        with (
            patch("main.verify_embedding_connection", return_value={"ok": True, "status": "connected", "dimensions": 768, "message": "Verified (768 dims)"}),
            patch("main.verify_chat_connection", return_value={"ok": True, "status": "connected", "message": "Connected"}),
        ):
            health_resp = client.get("/api/health", headers={"Origin": render_origin})
        self.assertEqual(health_resp.status_code, 200)
        self.assertEqual(health_resp.headers.get("access-control-allow-origin"), render_origin)

        evil_preflight = client.options(
            "/api/knowledge-base/status",
            headers={
                "Origin": "https://evil.example.com",
                "Access-Control-Request-Method": "GET",
            },
        )
        self.assertIsNone(evil_preflight.headers.get("access-control-allow-origin"))

    def test_legacy_collection_and_backup_preserved(self):
        backup_dir = BACKEND_DIR / "chroma_db_backup_embeddinggemma_768"
        self.assertTrue((backup_dir / "chroma.sqlite3").exists())
        import chromadb

        client = chromadb.PersistentClient(path=str(CHROMA_DB_DIR))
        legacy = client.get_collection(name="personal_knowledge_base")
        self.assertGreaterEqual(legacy.count(), 26)

    def test_active_collection_name_is_isolated_from_legacy_collection(self):
        gemini_cfg = _api_settings()
        openai_cfg = _api_settings(
            embedding_provider="openai_compatible",
            embedding_model="text-embedding-3-small",
            embedding_dimensions=None,
        )
        self.assertEqual(gemini_cfg.active_collection_name, "kb_api_gemini_gemini_embedding_001_768")
        self.assertEqual(
            openai_cfg.active_collection_name,
            "kb_api_openai_compatible_text_embedding_3_small",
        )
        self.assertNotEqual(gemini_cfg.active_collection_name, "personal_knowledge_base")

    def test_missing_embedding_key_raises_explicit_error_without_local_fallback(self):
        cfg = _api_settings(embedding_api_key="")
        with patch("services.embedding_service.get_settings", return_value=cfg):
            with self.assertRaises(EmbeddingServiceError) as ctx:
                embedding_service.generate_embeddings(["hello"])
            self.assertEqual(ctx.exception.status_code, 503)
            self.assertIn("EMBEDDING_API_KEY", ctx.exception.message)

    def test_gemini_embedding_api_request_and_error_handling(self):
        cfg = _api_settings(embedding_provider="gemini", embedding_dimensions=768)
        ok_resp = _FakeJsonResponse(
            status_code=200,
            json_body={"embeddings": [{"values": [0.1] * 768}, {"values": [0.2] * 768}]},
        )
        with (
            patch("services.embedding_service.get_settings", return_value=cfg),
            patch.object(embedding_service._embed_session, "post", return_value=ok_resp) as mock_post,
        ):
            vecs = embedding_service.generate_embeddings(["first", "second"])
            self.assertEqual(len(vecs), 2)
            self.assertEqual(len(vecs[0]), 768)
            call_headers = mock_post.call_args.kwargs["headers"]
            self.assertEqual(call_headers["x-goog-api-key"], "test-embed-secret-never-leak")
            self.assertNotIn("test-embed-secret-never-leak", mock_post.call_args.args[0])

        err_resp = _FakeJsonResponse(status_code=429, json_body={"error": {"message": "rate limit"}})
        with (
            patch("services.embedding_service.get_settings", return_value=cfg),
            patch.object(embedding_service._embed_session, "post", return_value=err_resp),
        ):
            with self.assertRaises(EmbeddingServiceError) as ctx:
                embedding_service.generate_embeddings(["rate limited"])
            self.assertEqual(ctx.exception.status_code, 429)
            self.assertNotIn("test-embed-secret-never-leak", ctx.exception.message)

    def test_openai_compatible_embedding_api(self):
        cfg = _api_settings(
            embedding_provider="openai_compatible",
            embedding_api_base_url="https://api.openai.com/v1",
            embedding_model="text-embedding-3-small",
            embedding_dimensions=None,
        )
        ok_resp = _FakeJsonResponse(
            status_code=200,
            json_body={
                "data": [
                    {"index": 1, "embedding": [0.4] * 1536},
                    {"index": 0, "embedding": [0.3] * 1536},
                ]
            },
        )
        with (
            patch("services.embedding_service.get_settings", return_value=cfg),
            patch.object(embedding_service._embed_session, "post", return_value=ok_resp),
        ):
            vecs = embedding_service.generate_embeddings(["a", "b"])
            self.assertEqual(vecs[0][0], 0.3)
            self.assertEqual(vecs[1][0], 0.4)

    def test_rag_retrieval_against_preserved_vector_index_and_dimension_guard(self):
        import chromadb

        client = chromadb.PersistentClient(path=str(CHROMA_DB_DIR))
        legacy = client.get_collection(name="personal_knowledge_base")
        sample = legacy.get(where={"source": "03-education.md"}, limit=1, include=["embeddings"])
        stored_vec = [float(x) for x in sample["embeddings"][0]]
        self.assertEqual(len(stored_vec), 768)

        cfg = _api_settings()
        with (
            patch.object(kb_service, "get_settings", return_value=cfg),
            patch.object(kb_service, "get_chroma_collection", return_value=legacy),
            patch.object(kb_service, "_get_collection_count", return_value=legacy.count()),
            patch.object(kb_service, "generate_query_embedding", return_value=stored_vec),
        ):
            results = search_knowledge_base("What is my CGPA?", top_k=3)
            self.assertGreater(len(results), 0)
            self.assertEqual(results[0].source, "03-education.md")

        bad_vec = [0.01] * 384
        with (
            patch.object(kb_service, "get_settings", return_value=cfg),
            patch.object(kb_service, "get_chroma_collection", return_value=legacy),
            patch.object(kb_service, "_get_collection_count", return_value=legacy.count()),
            patch.object(kb_service, "generate_query_embedding", return_value=bad_vec),
        ):
            with self.assertRaises(EmbeddingServiceError) as ctx:
                search_knowledge_base("dimension mismatch check", top_k=2)
            self.assertEqual(ctx.exception.status_code, 409)

    def test_cloud_sse_streaming_and_citations(self):
        sse_lines = [
            'data: {"choices":[{"delta":{"content":"Your current "}}]}',
            'data: {"choices":[{"delta":{"content":"CGPA is 8."}}]}',
            'data: {"choices":[],"usage":{"prompt_tokens":120,"completion_tokens":7}}',
            "data: [DONE]",
        ]
        fake_resp = _FakeStreamResponse(sse_lines, status_code=200)
        timings = {"provider": "ollama_cloud", "model": "gpt-oss:20b", "retrieval_count": 2}
        out = list(
            llm_service.iter_llm_ndjson(
                fake_resp,
                sources=["03-education.md"],
                timings=timings,
            )
        )
        parsed = [json.loads(line) for line in out]
        self.assertEqual(parsed[0], {"chunk": "Your current "})
        self.assertEqual(parsed[1], {"chunk": "CGPA is 8."})
        self.assertTrue(parsed[2]["done"])
        self.assertEqual(parsed[2]["sources"], ["03-education.md"])
        self.assertEqual(parsed[2]["metrics"]["prompt_tokens"], 120)
        self.assertEqual(parsed[2]["metrics"]["eval_tokens"], 7)
        self.assertTrue(fake_resp.closed)

    def test_cloud_error_mapping_and_secret_redaction(self):
        cfg = _api_settings()
        messages = [ChatMessage(role="user", content="Hi")]

        for code, expected_snippet in [
            (401, "HTTP 401"),
            (402, "HTTP 402 (Payment Required)"),
            (429, "HTTP 429"),
            (503, "HTTP 503"),
        ]:
            fake_resp = _FakeStreamResponse(
                [],
                status_code=code,
                json_body={"error": {"message": "provider status"}},
            )
            with (
                patch("services.llm_service.get_settings", return_value=cfg),
                patch.object(llm_service._http_session, "post", return_value=fake_resp),
            ):
                with self.assertRaises(llm_service.LLMServiceError) as ctx:
                    llm_service.open_llm_stream(messages)
                self.assertIn(expected_snippet, ctx.exception.message)
                self.assertNotIn("test-cloud-secret-never-leak", ctx.exception.message)
                self.assertTrue(fake_resp.closed)

        with (
            patch("services.llm_service.get_settings", return_value=cfg),
            patch.object(llm_service._http_session, "post", side_effect=requests.Timeout("timed out")),
        ):
            with self.assertRaises(llm_service.LLMServiceError) as ctx:
                llm_service.open_llm_stream(messages)
            self.assertEqual(ctx.exception.status_code, 504)


if __name__ == "__main__":
    unittest.main()
