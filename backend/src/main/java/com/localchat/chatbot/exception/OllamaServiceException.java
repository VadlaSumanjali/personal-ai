package com.localchat.chatbot.exception;

import org.springframework.http.HttpStatus;

/**
 * Exception thrown when communication with the local Ollama service fails.
 */
public class OllamaServiceException extends RuntimeException {

    private final HttpStatus status;

    public OllamaServiceException(String message, HttpStatus status) {
        super(message);
        this.status = status;
    }

    public OllamaServiceException(String message, HttpStatus status, Throwable cause) {
        super(message, cause);
        this.status = status;
    }

    public HttpStatus getStatus() {
        return status;
    }
}
