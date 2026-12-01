package com.localchat.chatbot.dto;

import java.time.Instant;

/**
 * Health check response reporting backend and local Ollama availability.
 */
public record HealthResponse(
        String status,
        boolean ollamaReachable,
        boolean modelAvailable,
        String model,
        String ollamaUrl,
        Instant timestamp
) {
}
