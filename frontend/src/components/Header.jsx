import { Menu, PanelLeftOpen, RotateCcw } from 'lucide-react'

function formatEmbeddingBadge(status) {
  if (status === 'missing_key') return { status: 'warn', label: 'Embedding key missing' }
  if (status === 'invalid_key') return { status: 'error', label: 'Embedding key invalid' }
  if (status === 'rate_limited') return { status: 'warn', label: 'Embedding rate limited' }
  if (status === 'payment_required') return { status: 'warn', label: 'Embedding billing required' }
  return { status: 'error', label: 'Embedding offline' }
}

function formatChatBadge(status) {
  if (status === 'payment_required') return { status: 'warn', label: 'Billing required (402)' }
  if (status === 'missing_key') return { status: 'warn', label: 'Chat key missing' }
  if (status === 'invalid_key') return { status: 'error', label: 'Chat key invalid' }
  if (status === 'rate_limited') return { status: 'warn', label: 'Chat rate limited' }
  return { status: 'error', label: 'Chat offline' }
}

function getHealthBadge(health, healthError) {
  if (healthError) {
    return { status: 'error', label: 'Backend offline' }
  }
  if (!health) {
    return { status: 'checking', label: 'Connecting...' }
  }
  if (health.embedding_ok === false) {
    return formatEmbeddingBadge(health.embedding_status)
  }
  if (health.chat_ok === false) {
    return formatChatBadge(health.chat_status)
  }
  if (health.status === 'UP' && health.embedding_ok === true && health.chat_ok === true) {
    return { status: 'ready', label: 'Connected' }
  }
  return { status: 'warn', label: 'Partial connection' }
}

export function Header({
  activeView,
  activeTitle,
  health,
  healthError,
  onRefreshHealth,
  onClearChat,
  onOpenMobileSidebar,
  isSidebarCollapsed,
  onExpandSidebar,
  hasMessages,
  isLoading,
}) {
  const badge = getHealthBadge(health, healthError)
  const modelLabel = health?.model || 'gemini-flash-lite-latest'
  const providerLabel = health?.provider_label || 'Google Gemini API'

  const headerTitle =
    activeView === 'knowledge-base'
      ? 'Knowledge Base'
      : activeView === 'settings'
        ? 'Settings'
        : activeTitle || 'New Chat'

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          type="button"
          className="icon-btn mobile-menu-btn"
          onClick={onOpenMobileSidebar}
          aria-label="Open sidebar"
        >
          <Menu size={18} strokeWidth={1.75} />
        </button>

        {isSidebarCollapsed && (
          <button
            type="button"
            className="icon-btn desktop-expand-btn"
            onClick={onExpandSidebar}
            title="Show sidebar"
            aria-label="Show sidebar"
          >
            <PanelLeftOpen size={17} strokeWidth={1.75} />
          </button>
        )}

        <span className="topbar-title" title={headerTitle}>
          {headerTitle}
        </span>
      </div>

      <div className="topbar-right">
        <span className="model-pill" title="Active inference runtime">
          <span>{modelLabel}</span>
          <span className="model-pill-sep">·</span>
          <span>{providerLabel}</span>
        </span>

        <button
          type="button"
          className={`status-pill status-${badge.status}`}
          onClick={() => onRefreshHealth(true)}
          title={
            health
              ? `Chat: ${health.chat_message || health.chat_status || 'unknown'} | Embeddings: ${health.embedding_message || health.embedding_status || 'unknown'}`
              : 'Click to verify Embedding and Chat APIs'
          }
        >
          <span className="status-dot" />
          <span>{badge.label}</span>
        </button>

        {activeView === 'chat' && hasMessages && (
          <button
            type="button"
            className="btn-clear-chat"
            onClick={onClearChat}
            disabled={isLoading}
            title="Clear current conversation"
          >
            <RotateCcw size={13} strokeWidth={1.8} />
            <span>Clear</span>
          </button>
        )}
      </div>
    </header>
  )
}
