package com.localchat.chatbot.service;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.localchat.chatbot.config.OllamaProperties;
import com.localchat.chatbot.dto.ChatMessageDto;
import com.localchat.chatbot.dto.ChatRequest;
import com.localchat.chatbot.dto.ChatResponse;
import com.localchat.chatbot.dto.HealthResponse;
import com.localchat.chatbot.exception.OllamaServiceException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

/**
 * Service responsible for calling the local Ollama HTTP API.
 */
@Service
public class OllamaService {

    private static final Logger log = LoggerFactory.getLogger(OllamaService.class);
    private static final String SYSTEM_PROMPT =
            "You are a helpful, concise local assistant running on the user's machine. "
                    + "Answer clearly and accurately.";

    private final RestClient restClient;
    private final OllamaProperties properties;

    public OllamaService(RestClient ollamaRestClient, OllamaProperties properties) {
        this.restClient = ollamaRestClient;
        this.properties = properties;
    }

    /**
     * Sends the user's message (and optional prior turns) to Ollama's /api/chat endpoint.
     */
    public ChatResponse generateReply(ChatRequest request) {
        List<OllamaMessage> messages = buildMessages(request);
        OllamaChatRequest payload = new OllamaChatRequest(properties.getModel(), messages, false);

        try {
            OllamaChatResponse response = restClient.post()
                    .uri("/api/chat")
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(payload)
                    .retrieve()
                    .body(OllamaChatResponse.class);

            if (response == null || response.message() == null || response.message().content() == null) {
                throw new OllamaServiceException(
                        "Ollama returned an empty response.",
                        HttpStatus.BAD_GATEWAY
                );
            }

            Long totalDurationMs = response.totalDuration() != null
                    ? response.totalDuration() / 1_000_000L
                    : null;

            return new ChatResponse(
                    response.message().content().trim(),
                    response.model() != null ? response.model() : properties.getModel(),
                    Instant.now(),
                    totalDurationMs
            );
        } catch (RestClientResponseException ex) {
            log.error("Ollama API returned HTTP {}: {}", ex.getStatusCode(), ex.getResponseBodyAsString());
            throw new OllamaServiceException(
                    "Ollama returned an error (" + ex.getStatusCode().value() + "). Verify model '"
                            + properties.getModel() + "' is pulled.",
                    HttpStatus.BAD_GATEWAY,
                    ex
            );
        } catch (ResourceAccessException ex) {
            log.error("Unable to reach Ollama at {}", properties.getBaseUrl(), ex);
            throw new OllamaServiceException(
                    "Could not reach local Ollama service at " + properties.getBaseUrl()
                            + ". Ensure Ollama is running.",
                    HttpStatus.SERVICE_UNAVAILABLE,
                    ex
            );
        }
    }

    /**
     * Probes the local Ollama /api/tags endpoint to report availability and model presence.
     */
    public HealthResponse checkHealth() {
        boolean ollamaReachable = false;
        boolean modelAvailable = false;

        try {
            OllamaTagsResponse tags = restClient.get()
                    .uri("/api/tags")
                    .retrieve()
                    .body(OllamaTagsResponse.class);

            ollamaReachable = true;
            if (tags != null && tags.models() != null) {
                modelAvailable = tags.models().stream()
                        .anyMatch(m -> properties.getModel().equals(m.name())
                                || properties.getModel().equals(m.model()));
            }
        } catch (Exception ex) {
            log.debug("Health probe to Ollama failed: {}", ex.getMessage());
        }

        return new HealthResponse(
                "UP",
                ollamaReachable,
                modelAvailable,
                properties.getModel(),
                properties.getBaseUrl(),
                Instant.now()
        );
    }

    private List<OllamaMessage> buildMessages(ChatRequest request) {
        List<OllamaMessage> messages = new ArrayList<>();
        messages.add(new OllamaMessage("system", SYSTEM_PROMPT));

        if (request.history() != null) {
            for (ChatMessageDto turn : request.history()) {
                messages.add(new OllamaMessage(turn.role(), turn.content().trim()));
            }
        }

        messages.add(new OllamaMessage("user", request.message().trim()));
        return messages;
    }

    private record OllamaChatRequest(
            String model,
            List<OllamaMessage> messages,
            boolean stream
    ) {
    }

    private record OllamaMessage(
            String role,
            String content
    ) {
    }

    private record OllamaChatResponse(
            String model,
            OllamaMessage message,
            Boolean done,
            @JsonProperty("total_duration") Long totalDuration
    ) {
    }

    private record OllamaTagsResponse(
            List<OllamaModelInfo> models
    ) {
    }

    private record OllamaModelInfo(
            String name,
            String model
    ) {
    }
}
