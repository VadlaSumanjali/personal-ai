package com.localchat.chatbot.controller;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;

import com.localchat.chatbot.dto.ChatResponse;
import com.localchat.chatbot.dto.HealthResponse;
import com.localchat.chatbot.exception.OllamaServiceException;
import com.localchat.chatbot.service.OllamaService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest({ChatController.class, HealthController.class})
class ChatControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private OllamaService ollamaService;

    @Test
    void chatReturnsModelReply() throws Exception {
        when(ollamaService.generateReply(any())).thenReturn(
                new ChatResponse("Hello from Llama!", "llama3.2:3b", Instant.now(), 420L)
        );

        mockMvc.perform(post("/api/chat")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"message":"Hello","history":[]}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.reply").value("Hello from Llama!"))
                .andExpect(jsonPath("$.model").value("llama3.2:3b"))
                .andExpect(jsonPath("$.totalDurationMs").value(420));
    }

    @Test
    void chatRejectsBlankMessage() throws Exception {
        mockMvc.perform(post("/api/chat")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"message":"   "}
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
    }

    @Test
    void chatReturnsServiceUnavailableWhenOllamaIsDown() throws Exception {
        when(ollamaService.generateReply(any())).thenThrow(
                new OllamaServiceException("Ollama unreachable", HttpStatus.SERVICE_UNAVAILABLE)
        );

        mockMvc.perform(post("/api/chat")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"message":"Hi"}
                                """))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.message").value("Ollama unreachable"));
    }

    @Test
    void healthEndpointReturnsStatus() throws Exception {
        when(ollamaService.checkHealth()).thenReturn(
                new HealthResponse("UP", true, true, "llama3.2:3b", "http://localhost:11434", Instant.now())
        );

        mockMvc.perform(get("/api/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.ollamaReachable").value(true))
                .andExpect(jsonPath("$.modelAvailable").value(true))
                .andExpect(jsonPath("$.model").value("llama3.2:3b"));
    }
}
