package com.localchat.chatbot.dto;

import java.time.Instant;

/**
 * Standard error payload returned by the API when a request fails.
 */
public record ErrorResponse(
        Instant timestamp,
        int status,
        String error,
        String message
) {
}
