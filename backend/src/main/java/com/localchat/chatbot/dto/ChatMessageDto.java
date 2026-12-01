package com.localchat.chatbot.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;

/**
 * Represents a single turn in a conversation sent to or from the model.
 */
public record ChatMessageDto(
        @NotBlank(message = "Role must not be blank")
        @Pattern(regexp = "user|assistant", message = "Role must be 'user' or 'assistant'")
        String role,

        @NotBlank(message = "Message content must not be blank")
        String content
) {
}
