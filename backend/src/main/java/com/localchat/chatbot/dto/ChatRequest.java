package com.localchat.chatbot.dto;

import java.util.List;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/**
 * Incoming chat request from the React frontend.
 */
public record ChatRequest(
        @NotBlank(message = "Message must not be empty")
        @Size(max = 8000, message = "Message must not exceed 8000 characters")
        String message,

        @Size(max = 40, message = "Conversation history cannot exceed 40 turns")
        List<@Valid ChatMessageDto> history
) {
}
