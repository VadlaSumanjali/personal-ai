import { useState } from 'react'
import { Download, RefreshCw, Trash2 } from 'lucide-react'

export function SettingsView({
  healthStatus,
  kbStatus,
  conversations,
  onRefreshSystemStatus,
  onClearAllConversations,
}) {
  const [refreshing, setRefreshing] = useState(false)
  const [confirmClearAll, setConfirmClearAll] = useState(false)

  const totalMessages = conversations.reduce(
    (sum, conv) => sum + (Array.isArray(conv.messages) ? conv.messages.length : 0),
    0,
  )

  async function handleRefresh() {
    setRefreshing(true)
    try {
      await onRefreshSystemStatus(true)
    } finally {
      setRefreshing(false)
    }
  }

  function handleExportConversations() {
    const payload = JSON.stringify(conversations, null, 2)
    const blob = new Blob([payload], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `personal-ai-chats-${new Date().toISOString().slice(0, 10)}.json`
    document.body.appendChild(anchor)
    anchor.click()
    document.body.removeChild(anchor)
    URL.revokeObjectURL(url)
  }

  return (
    <div className="page-scroll">
      <div className="page-container">
        <div className="page-header-row">
          <div>
            <h1 className="page-title">Settings</h1>
            <p className="page-subtitle">
              Runtime status and local browser storage for your personal RAG workspace.
            </p>
          </div>

          <button
            type="button"
            className="btn-secondary"
            onClick={handleRefresh}
            disabled={refreshing}
          >
            <RefreshCw size={14} className={refreshing ? 'spin-icon' : ''} />
            <span>Check Status</span>
          </button>
        </div>

        <section className="section-card">
          <div className="section-head">
            <h2 className="section-title">LLM Provider & Vector Store</h2>
            <span className="section-caption">Read from backend runtime configuration</span>
          </div>

          <dl className="settings-dl">
            <div className="settings-row">
              <dt>Overall Status</dt>
              <dd>
                <span className={`inline-status ${healthStatus.status === 'ready' ? 'is-ready' : ''}`}>
                  <span className="status-dot" />
                  <span>{healthStatus.label}</span>
                </span>
              </dd>
            </div>
            <div className="settings-row">
              <dt>Chat LLM API</dt>
              <dd>
                <code>{healthStatus.model || 'gemini-flash-lite-latest'}</code>
                <span className="dd-meta">
                  via {healthStatus.providerLabel || 'Google Gemini API'} ·{' '}
                  {healthStatus.chatOk ? 'Connected' : healthStatus.chatStatus || 'Unavailable'}
                </span>
              </dd>
            </div>
            <div className="settings-row">
              <dt>Embeddings API</dt>
              <dd>
                <code>{kbStatus?.embedding_model || 'gemini-embedding-001'}</code>
                <span className="dd-meta">
                  {healthStatus.embeddingProviderLabel
                    ? `via ${healthStatus.embeddingProviderLabel} · `
                    : ''}
                  {healthStatus.embeddingOk
                    ? healthStatus.embeddingMessage || 'Connected'
                    : healthStatus.embeddingStatus || 'Unavailable'}
                </span>
              </dd>
            </div>
            <div className="settings-row">
              <dt>ChromaDB Collection</dt>
              <dd>
                <code>{kbStatus?.collection_name || 'personal_knowledge'}</code>
                {typeof kbStatus?.total_chunks === 'number' && (
                  <span className="dd-meta">{kbStatus.total_chunks} chunks</span>
                )}
              </dd>
            </div>
            <div className="settings-row">
              <dt>Knowledge Base Path</dt>
              <dd>
                <code className="code-path">{kbStatus?.knowledge_base_dir || '—'}</code>
              </dd>
            </div>
            <div className="settings-row">
              <dt>ChromaDB Storage Path</dt>
              <dd>
                <code className="code-path">{kbStatus?.chroma_dir || '—'}</code>
              </dd>
            </div>
          </dl>
        </section>

        <section className="section-card">
          <div className="section-head">
            <h2 className="section-title">Browser Conversation History</h2>
            <span className="section-caption">
              Stored locally in browser <code>localStorage</code>
            </span>
          </div>

          <dl className="settings-dl">
            <div className="settings-row">
              <dt>Saved Conversations</dt>
              <dd>{conversations.length}</dd>
            </div>
            <div className="settings-row">
              <dt>Total Messages</dt>
              <dd>{totalMessages}</dd>
            </div>
          </dl>

          <div className="settings-actions-bar">
            <button
              type="button"
              className="btn-secondary"
              onClick={handleExportConversations}
              disabled={conversations.length === 0}
            >
              <Download size={14} />
              <span>Export JSON</span>
            </button>

            {!confirmClearAll ? (
              <button
                type="button"
                className="btn-danger-outline"
                onClick={() => setConfirmClearAll(true)}
                disabled={totalMessages === 0 && conversations.length <= 1}
              >
                <Trash2 size={14} />
                <span>Clear All History</span>
              </button>
            ) : (
              <div className="confirm-inline">
                <span className="confirm-label">Remove all saved chats?</span>
                <button
                  type="button"
                  className="btn-danger"
                  onClick={() => {
                    onClearAllConversations()
                    setConfirmClearAll(false)
                  }}
                >
                  Confirm
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setConfirmClearAll(false)}
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
