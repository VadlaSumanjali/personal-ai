from typing import Literal
from pydantic import BaseModel, Field, field_validator


class ChatMessage(BaseModel):
    """Represents a single turn in the conversation."""

    role: Literal["user", "assistant"]
    content: str = Field(..., min_length=1, max_length=8000)

    @field_validator("content")
    @classmethod
    def content_must_not_be_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Message content must not be empty")
        return cleaned


class ChatRequest(BaseModel):
    """Incoming request body for POST /api/chat containing conversation history."""

    messages: list[ChatMessage] = Field(..., min_length=1, max_length=100)


class ChatResponse(BaseModel):
    """Response body returned by POST /api/chat."""

    response: str


class HealthResponse(BaseModel):
    """Response body returned by GET /api/health (never includes secrets)."""

    status: str
    provider: str | None = None
    provider_label: str | None = None
    model: str | None = None
    embedding_provider: str | None = None
    embedding_provider_label: str | None = None
    embedding_model: str | None = None
    cloud_configured: bool | None = None
    embedding_configured: bool | None = None
    chat_ok: bool | None = None
    chat_status: str | None = None
    chat_message: str | None = None
    embedding_ok: bool | None = None
    embedding_status: str | None = None
    embedding_message: str | None = None
    embedding_dimensions: int | None = None
