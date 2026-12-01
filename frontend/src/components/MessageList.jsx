import { memo, useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check, Copy } from 'lucide-react'
import { MessageContent } from './MessageContent'
import { SourcesPanel } from './SourcesPanel'

const SUGGESTED_QUESTIONS = [
  'What are my projects and their current status?',
  'Tell me about my education background and CGPA.',
  'What is my current internship role and experience?',
  'What are my technical skills and career goals?',
]

function CopyAnswerButton({ text }) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  async function handleCopy() {
    if (!navigator?.clipboard || !text) return
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => setCopied(false), 1800)
    } catch {
      // Ignore clipboard failures in restricted environments.
    }
  }

  return (
    <button
      type="button"
      className="msg-action-btn"
      onClick={handleCopy}
      title={copied ? 'Copied' : 'Copy answer'}
      aria-label={copied ? 'Copied answer' : 'Copy answer'}
    >
      {copied ? <Check size={13} /> : <Copy size={13} />}
      <span>{copied ? 'Copied' : 'Copy'}</span>
    </button>
  )
}

const MessageTurn = memo(function MessageTurn({ msg, inferredUserQuery }) {
  const isUser = msg.role === 'user'
  const showWaiting = !isUser && msg.isStreaming && !msg.content

  if (isUser) {
    return (
      <div className="turn-user">
        <div className="turn-user-bubble">
          <MessageContent content={msg.content} plain />
        </div>
        {msg.timestamp && <span className="turn-time">{msg.timestamp}</span>}
      </div>
    )
  }

  return (
    <article className="turn-assistant">
      <div className="turn-assistant-meta">
        <span className="turn-assistant-label">Personal AI</span>
        {msg.timestamp && <span className="turn-time">{msg.timestamp}</span>}
      </div>

      <div className="turn-assistant-body">
        {showWaiting ? (
          <div className="thinking-row">
            <span className="thinking-dots" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            <span className="thinking-label">Searching notes and generating...</span>
          </div>
        ) : (
          <MessageContent content={msg.content} />
        )}
      </div>

      {!msg.isStreaming && msg.content && (
        <div className="turn-assistant-footer">
          <SourcesPanel
            sources={msg.sources}
            userQuery={inferredUserQuery}
          />
          <div className="turn-assistant-actions">
            <CopyAnswerButton text={msg.content} />
          </div>
        </div>
      )}
    </article>
  )
})

export function MessageList({
  messages,
  isLoading,
  kbStatus,
  onSelectPrompt,
  onOpenKnowledgeBase,
}) {
  const endRef = useRef(null)

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: isLoading ? 'auto' : 'smooth' })
  }, [messages, isLoading])

  if (messages.length === 0) {
    const docCount = Array.isArray(kbStatus?.sources) ? kbStatus.sources.length : null
    const chunkCount = typeof kbStatus?.total_chunks === 'number' ? kbStatus.total_chunks : null

    return (
      <div className="chat-scroll">
        <div className="welcome-wrap">
          <div className="welcome-kicker">
            <span className="welcome-kicker-dot" />
            <span>
              {docCount !== null && chunkCount !== null
                ? `${docCount} Markdown files · ${chunkCount} indexed chunks`
                : 'Local Knowledge Workspace'}
            </span>
          </div>

          <h1 className="welcome-heading">Ask anything about your knowledge.</h1>
          <p className="welcome-description">
            Search and reason across your personal Markdown notes. Answers are
            grounded in retrieved chunks from ChromaDB and generated via your configured LLM.
          </p>

          <div className="welcome-prompts">
            {SUGGESTED_QUESTIONS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="welcome-prompt-card"
                onClick={() => onSelectPrompt(prompt)}
                disabled={isLoading}
              >
                <span className="welcome-prompt-text">{prompt}</span>
                <ArrowUpRight size={15} strokeWidth={1.75} className="welcome-prompt-icon" />
              </button>
            ))}
          </div>

          {onOpenKnowledgeBase && (
            <button
              type="button"
              className="welcome-kb-link"
              onClick={onOpenKnowledgeBase}
            >
              Inspect indexed documents
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="chat-scroll">
      <div className="chat-thread" role="log" aria-live="polite">
        {messages.map((msg, index) => {
          let inferredUserQuery = msg.userQuery || ''
          if (msg.role !== 'user' && !inferredUserQuery) {
            for (let i = index - 1; i >= 0; i -= 1) {
              if (messages[i]?.role === 'user') {
                inferredUserQuery = messages[i].content
                break
              }
            }
          }

          return (
            <MessageTurn
              key={msg.id}
              msg={msg}
              inferredUserQuery={inferredUserQuery}
            />
          )
        })}
        <div ref={endRef} />
      </div>
    </div>
  )
}
