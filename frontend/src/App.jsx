import { useCallback, useEffect, useRef, useState } from 'react'
import {
  fetchHealth,
  fetchKnowledgeBaseStatus,
  streamChatMessage,
} from './api/chatApi'
import { ChatInput } from './components/ChatInput'
import { Header } from './components/Header'
import { KnowledgeBaseView } from './components/KnowledgeBaseView'
import { MessageList } from './components/MessageList'
import { SettingsView } from './components/SettingsView'
import { Sidebar } from './components/Sidebar'
import {
  DEFAULT_CONVERSATION_TITLE,
  createEmptyConversation,
  createId,
  generateConversationTitle,
  loadConversationState,
  saveConversationState,
  sortConversationsByRecent,
} from './storage/chatStorage'
import './App.css'

const MAX_CONTEXT_MESSAGES = 6

function formatTime(date = new Date()) {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export function App() {
  const [chatState, setChatState] = useState(() => loadConversationState())
  const [activeView, setActiveView] = useState('chat')
  const [input, setInput] = useState('')
  const [streamingTarget, setStreamingTarget] = useState(null)
  const [errorState, setErrorState] = useState(null)
  const [health, setHealth] = useState(null)
  const [healthError, setHealthError] = useState(false)
  const [kbStatus, setKbStatus] = useState(null)
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false)
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false)

  const abortControllerRef = useRef(null)

  useEffect(() => {
    if (!streamingTarget) {
      saveConversationState(chatState)
    }
  }, [chatState, streamingTarget])

  const activeConversation =
    chatState.conversations.find(
      (conv) => conv.id === chatState.activeConversationId
    ) || chatState.conversations[0]

  const messages = activeConversation ? activeConversation.messages : []
  const isAnyStreaming = streamingTarget !== null
  const isActiveStreaming =
    streamingTarget?.conversationId === activeConversation?.id
  const activeError =
    errorState && errorState.conversationId === activeConversation?.id
      ? errorState
      : null

  const refreshSystemStatus = useCallback(async (probe = false) => {
    try {
      const [healthRes, kbRes] = await Promise.allSettled([
        fetchHealth(probe),
        fetchKnowledgeBaseStatus(),
      ])

      if (healthRes.status === 'fulfilled') {
        setHealth(healthRes.value)
        setHealthError(false)
      } else {
        setHealth(null)
        setHealthError(true)
      }

      if (kbRes.status === 'fulfilled') {
        setKbStatus(kbRes.value)
      }
    } catch {
      setHealth(null)
      setHealthError(true)
    }
  }, [])

  useEffect(() => {
    let active = true

    Promise.allSettled([fetchHealth(), fetchKnowledgeBaseStatus()]).then(
      ([healthRes, kbRes]) => {
        if (!active) return
        if (healthRes.status === 'fulfilled') {
          setHealth(healthRes.value)
          setHealthError(false)
        } else {
          setHealth(null)
          setHealthError(true)
        }
        if (kbRes.status === 'fulfilled') {
          setKbStatus(kbRes.value)
        }
      }
    )

    return () => {
      active = false
    }
  }, [])

  const sendConversation = async (targetConversationId, conversationMessages) => {
    const assistantId = createId('assistant')
    const nowIso = new Date().toISOString()

    let latestUserQuery = ''
    for (let i = conversationMessages.length - 1; i >= 0; i -= 1) {
      if (conversationMessages[i].role === 'user') {
        latestUserQuery = conversationMessages[i].content
        break
      }
    }

    const assistantPlaceholder = {
      id: assistantId,
      role: 'assistant',
      content: '',
      userQuery: latestUserQuery,
      isStreaming: true,
      timestamp: formatTime(),
    }

    const firstUserMessage = conversationMessages.find((m) => m.role === 'user')
    const contextMessages = conversationMessages.slice(-MAX_CONTEXT_MESSAGES)

    setChatState((prev) => {
      const updated = prev.conversations.map((conv) => {
        if (conv.id !== targetConversationId) {
          return conv
        }
        const shouldAutoTitle =
          !conv.hasCustomTitle &&
          conv.title === DEFAULT_CONVERSATION_TITLE &&
          firstUserMessage
        return {
          ...conv,
          title: shouldAutoTitle
            ? generateConversationTitle(firstUserMessage.content)
            : conv.title,
          updatedAt: nowIso,
          messages: [...conversationMessages, assistantPlaceholder],
        }
      })
      return {
        ...prev,
        conversations: sortConversationsByRecent(updated),
      }
    })

    const controller = new AbortController()
    abortControllerRef.current = controller

    setErrorState(null)
    setStreamingTarget({ conversationId: targetConversationId, messageId: assistantId })

    let pendingChunks = ''
    let flushTimer = null
    let hasFlushedFirst = false

    const flushPendingChunks = () => {
      if (flushTimer !== null) {
        clearTimeout(flushTimer)
        flushTimer = null
      }
      if (!pendingChunks) return
      const delta = pendingChunks
      pendingChunks = ''
      setChatState((prev) => ({
        ...prev,
        conversations: prev.conversations.map((conv) => {
          if (conv.id !== targetConversationId) {
            return conv
          }
          return {
            ...conv,
            messages: conv.messages.map((msg) =>
              msg.id === assistantId
                ? { ...msg, content: msg.content + delta }
                : msg
            ),
          }
        }),
      }))
    }

    try {
      let streamSources = []
      await streamChatMessage(contextMessages, {
        signal: controller.signal,
        onChunk: (chunk) => {
          pendingChunks += chunk
          if (!hasFlushedFirst) {
            hasFlushedFirst = true
            flushPendingChunks()
            return
          }
          if (flushTimer === null) {
            flushTimer = setTimeout(flushPendingChunks, 45)
          }
        },
        onDone: (sources) => {
          flushPendingChunks()
          streamSources = sources
        },
      })

      flushPendingChunks()
      const finishedAt = new Date().toISOString()
      setChatState((prev) => {
        const updated = prev.conversations.map((conv) => {
          if (conv.id !== targetConversationId) {
            return conv
          }
          return {
            ...conv,
            updatedAt: finishedAt,
            messages: conv.messages.map((msg) =>
              msg.id === assistantId
                ? {
                    ...msg,
                    isStreaming: false,
                    timestamp: formatTime(),
                    ...(streamSources.length > 0 ? { sources: streamSources } : {}),
                  }
                : msg
            ),
          }
        })
        return {
          ...prev,
          conversations: sortConversationsByRecent(updated),
        }
      })
    } catch (err) {
      flushPendingChunks()
      const wasAborted = err?.name === 'AbortError'

      setChatState((prev) => ({
        ...prev,
        conversations: prev.conversations.map((conv) => {
          if (conv.id !== targetConversationId) {
            return conv
          }
          return {
            ...conv,
            messages: conv.messages
              .filter((msg) => !(msg.id === assistantId && !msg.content))
              .map((msg) =>
                msg.id === assistantId
                  ? { ...msg, isStreaming: false, timestamp: formatTime() }
                  : msg
              ),
          }
        }),
      }))

      if (!wasAborted) {
        const allowRetry = err?.retryable !== false
        setErrorState({
          conversationId: targetConversationId,
          message: err.message || 'Failed to stream response from the LLM provider.',
          retryMessages: allowRetry ? conversationMessages : null,
        })
        if (!allowRetry) {
          refreshSystemStatus(false)
        }
      }
    } finally {
      if (flushTimer !== null) {
        clearTimeout(flushTimer)
        flushTimer = null
      }
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null
      }
      setStreamingTarget((current) =>
        current &&
        current.conversationId === targetConversationId &&
        current.messageId === assistantId
          ? null
          : current
      )
    }
  }

  const submitMessage = async (promptText) => {
    const trimmed = promptText.trim()
    if (!trimmed || isAnyStreaming || !activeConversation) {
      return
    }

    const userMessage = {
      id: createId('user'),
      role: 'user',
      content: trimmed,
      timestamp: formatTime(),
    }

    const nextMessages = [...activeConversation.messages, userMessage]
    setInput('')
    await sendConversation(activeConversation.id, nextMessages)
  }

  const handleStopStreaming = () => {
    abortControllerRef.current?.abort()
  }

  const handleRetry = () => {
    if (!activeError?.retryMessages || isAnyStreaming) return
    sendConversation(activeError.conversationId, activeError.retryMessages)
  }

  const handleNewChat = () => {
    const newConversation = createEmptyConversation()
    setChatState((prev) => ({
      conversations: sortConversationsByRecent([
        newConversation,
        ...prev.conversations,
      ]),
      activeConversationId: newConversation.id,
    }))
    setInput('')
    setActiveView('chat')
  }

  const handleSelectConversation = (conversationId) => {
    setChatState((prev) => ({
      ...prev,
      activeConversationId: conversationId,
    }))
    setActiveView('chat')
  }

  const handleRenameConversation = (conversationId, newTitle) => {
    setChatState((prev) => ({
      ...prev,
      conversations: prev.conversations.map((conv) =>
        conv.id === conversationId
          ? { ...conv, title: newTitle, hasCustomTitle: true }
          : conv
      ),
    }))
  }

  const handleDeleteConversation = (conversationId) => {
    if (streamingTarget?.conversationId === conversationId) {
      return
    }

    setChatState((prev) => {
      const remaining = prev.conversations.filter(
        (conv) => conv.id !== conversationId
      )
      if (remaining.length === 0) {
        const fresh = createEmptyConversation()
        return {
          conversations: [fresh],
          activeConversationId: fresh.id,
        }
      }
      const nextActiveId =
        prev.activeConversationId === conversationId
          ? remaining[0].id
          : prev.activeConversationId
      return {
        conversations: remaining,
        activeConversationId: nextActiveId,
      }
    })

    if (errorState?.conversationId === conversationId) {
      setErrorState(null)
    }
  }

  const handleClearChat = () => {
    if (!activeConversation || isActiveStreaming) return
    const targetId = activeConversation.id
    setChatState((prev) => ({
      ...prev,
      conversations: prev.conversations.map((conv) =>
        conv.id === targetId
          ? {
              ...conv,
              title: conv.hasCustomTitle ? conv.title : DEFAULT_CONVERSATION_TITLE,
              messages: [],
            }
          : conv
      ),
    }))
    if (errorState?.conversationId === targetId) {
      setErrorState(null)
    }
  }

  const handleClearAllConversations = () => {
    if (isAnyStreaming) return
    const fresh = createEmptyConversation()
    setChatState({
      conversations: [fresh],
      activeConversationId: fresh.id,
    })
    setErrorState(null)
  }

  const healthIsReady =
    !healthError &&
    Boolean(health) &&
    health.status === 'UP' &&
    health.chat_ok === true &&
    health.embedding_ok === true

  const healthBadgeStatus = healthError
    ? 'Backend offline'
    : !health
      ? 'Checking...'
      : health.embedding_ok === false
        ? `Embeddings: ${health.embedding_message || health.embedding_status || 'Unavailable'}`
        : health.chat_ok === false
          ? `Chat: ${health.chat_message || health.chat_status || 'Unavailable'}`
          : healthIsReady
            ? 'Connected & ready'
            : 'Partial connection'

  return (
    <div className="app-layout">
      <Sidebar
        conversations={chatState.conversations}
        activeConversationId={activeConversation?.id}
        activeView={activeView}
        onSelectView={setActiveView}
        onSelectConversation={handleSelectConversation}
        onNewChat={handleNewChat}
        onRenameConversation={handleRenameConversation}
        onDeleteConversation={handleDeleteConversation}
        isMobileOpen={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed(true)}
        isStreaming={isAnyStreaming}
      />

      <div className="app-shell">
        <Header
          activeView={activeView}
          activeTitle={activeConversation?.title}
          health={health}
          healthError={healthError}
          onRefreshHealth={refreshSystemStatus}
          onClearChat={handleClearChat}
          onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
          isSidebarCollapsed={isSidebarCollapsed}
          onExpandSidebar={() => setIsSidebarCollapsed(false)}
          hasMessages={messages.length > 0}
          isLoading={isActiveStreaming}
        />

        {activeView === 'chat' && (
          <>
            <main className="chat-main">
              <MessageList
                messages={messages}
                isLoading={isActiveStreaming}
                kbStatus={kbStatus}
                onSelectPrompt={(prompt) => submitMessage(prompt)}
                onOpenKnowledgeBase={() => setActiveView('knowledge-base')}
              />
            </main>

            <footer className="composer-container">
              {activeError && (
                <div className="error-banner" role="alert">
                  <span className="error-text">{activeError.message}</span>
                  <div className="error-actions">
                    {activeError.retryMessages && (
                      <button
                        type="button"
                        className="btn-link"
                        onClick={handleRetry}
                        disabled={isAnyStreaming}
                      >
                        Retry
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => setErrorState(null)}
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}

              <ChatInput
                value={input}
                onChange={setInput}
                onSubmit={() => submitMessage(input)}
                onStop={handleStopStreaming}
                isStreaming={isActiveStreaming}
                disabled={isAnyStreaming}
              />
            </footer>
          </>
        )}

        {activeView === 'knowledge-base' && (
          <KnowledgeBaseView onStatusUpdated={setKbStatus} />
        )}

        {activeView === 'settings' && (
          <SettingsView
            healthStatus={{
              status: healthIsReady ? 'ready' : 'warn',
              label: healthBadgeStatus,
              model: health?.model,
              providerLabel: health?.provider_label,
              embeddingProviderLabel: health?.embedding_provider_label,
              chatOk: health?.chat_ok,
              chatStatus: health?.chat_status,
              embeddingOk: health?.embedding_ok,
              embeddingStatus: health?.embedding_status,
              embeddingMessage: health?.embedding_message,
            }}
            kbStatus={kbStatus}
            conversations={chatState.conversations}
            onRefreshSystemStatus={refreshSystemStatus}
            onClearAllConversations={handleClearAllConversations}
          />
        )}
      </div>
    </div>
  )
}

export default App
