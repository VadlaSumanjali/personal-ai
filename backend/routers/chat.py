import logging
import time
from fastapi import APIRouter
from fastapi.responses import StreamingResponse

from schemas.chat import ChatRequest
from services.llm_service import iter_llm_ndjson, open_llm_stream

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["chat"])


@router.post("/chat")
def chat(request: ChatRequest) -> StreamingResponse:
    """Stream assistant tokens progressively using retrieved personal knowledge-base context."""
    request_start = time.perf_counter()
    logger.info("Chat request received (messages=%d)", len(request.messages))

    llm_response, sources, timings = open_llm_stream(
        request.messages,
        request_start_perf=request_start,
    )
    return StreamingResponse(
        iter_llm_ndjson(llm_response, sources=sources, timings=timings),
        media_type="application/x-ndjson",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )
