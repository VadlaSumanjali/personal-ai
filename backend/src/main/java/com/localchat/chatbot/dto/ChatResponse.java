package com.localchat.chatbot.dto;

import java.time.Instant;

/**
 * Response returned by the chat endpoint containing the model's reply.
 */
public record ChatResponse(
        String reply,
        String model,
        Instant createdAt,
        Long totalDurationMs
) {
}
