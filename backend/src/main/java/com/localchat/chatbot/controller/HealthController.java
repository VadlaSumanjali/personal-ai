package com.localchat.chatbot.controller;

import com.localchat.chatbot.dto.HealthResponse;
import com.localchat.chatbot.service.OllamaService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Health check endpoint for verifying backend and local Ollama status.
 */
@RestController
@RequestMapping("/api/health")
public class HealthController {

    private final OllamaService ollamaService;

    public HealthController(OllamaService ollamaService) {
        this.ollamaService = ollamaService;
    }

    @GetMapping
    public ResponseEntity<HealthResponse> health() {
        return ResponseEntity.ok(ollamaService.checkHealth());
    }
}
