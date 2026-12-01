import { useEffect, useRef } from 'react'
import { ArrowUp, Square } from 'lucide-react'

export function ChatInput({
  value,
  onChange,
  onSubmit,
  onStop,
  isStreaming,
  disabled,
}) {
  const textareaRef = useRef(null)

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [value])

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      if (!disabled && !isStreaming && value.trim()) {
        onSubmit()
      }
    }
  }

  const handleFormSubmit = (event) => {
    event.preventDefault()
    if (isStreaming) {
      onStop()
      return
    }
    if (!disabled && value.trim()) {
      onSubmit()
    }
  }

  return (
    <div className="composer-inner">
      <form className="composer-box" onSubmit={handleFormSubmit}>
        <textarea
          ref={textareaRef}
          className="composer-textarea"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Ask a question about your notes..."
          rows={1}
          disabled={disabled && !isStreaming}
          aria-label="Message input"
        />

        {isStreaming ? (
          <button
            type="button"
            className="composer-stop-btn"
            onClick={onStop}
            title="Stop generating"
            aria-label="Stop generating"
          >
            <Square size={13} fill="currentColor" strokeWidth={2} />
            <span>Stop</span>
          </button>
        ) : (
          <button
            type="submit"
            className="composer-send-btn"
            disabled={disabled || !value.trim()}
            title="Send message"
            aria-label="Send message"
          >
            <ArrowUp size={16} strokeWidth={2.2} />
          </button>
        )}
      </form>

      <p className="composer-hint">
        {disabled && !isStreaming
          ? 'Another conversation is currently generating a reply.'
          : 'Enter to send · Shift + Enter for new line · Answers grounded in local Markdown'}
      </p>
    </div>
  )
}
