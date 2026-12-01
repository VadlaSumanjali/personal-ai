import { useMemo, useState } from 'react'
import {
  Check,
  Database,
  MessageSquare,
  PanelLeftClose,
  Pencil,
  Plus,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react'

function getDateGroupLabel(isoString) {
  const timestamp = Date.parse(isoString || '')
  if (!timestamp) return 'Older'

  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startOfYesterday = startOfToday - 86400000
  const startOfLastWeek = startOfToday - 7 * 86400000

  if (timestamp >= startOfToday) return 'Today'
  if (timestamp >= startOfYesterday) return 'Yesterday'
  if (timestamp >= startOfLastWeek) return 'Previous 7 Days'
  return 'Older'
}

const GROUP_ORDER = ['Today', 'Yesterday', 'Previous 7 Days', 'Older']

export function Sidebar({
  conversations,
  activeConversationId,
  activeView,
  onSelectView,
  onSelectConversation,
  onNewChat,
  onRenameConversation,
  onDeleteConversation,
  isMobileOpen,
  onCloseMobile,
  isCollapsed,
  onToggleCollapse,
  isStreaming,
}) {
  const [searchQuery, setSearchQuery] = useState('')
  const [editingId, setEditingId] = useState(null)
  const [draftTitle, setDraftTitle] = useState('')
  const [pendingDeleteId, setPendingDeleteId] = useState(null)

  const pendingDeleteConversation = conversations.find((c) => c.id === pendingDeleteId) || null

  const groupedConversations = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    const filtered = query
      ? conversations.filter((conv) => {
          if ((conv.title || '').toLowerCase().includes(query)) return true
          return Array.isArray(conv.messages)
            ? conv.messages.some((m) => (m.content || '').toLowerCase().includes(query))
            : false
        })
      : conversations

    const buckets = new Map(GROUP_ORDER.map((label) => [label, []]))
    for (const conv of filtered) {
      const label = getDateGroupLabel(conv.updatedAt || conv.createdAt)
      buckets.get(label).push(conv)
    }

    return GROUP_ORDER.map((label) => ({
      label,
      items: buckets.get(label),
    })).filter((group) => group.items.length > 0)
  }, [conversations, searchQuery])

  function startRename(event, conversation) {
    event.stopPropagation()
    setEditingId(conversation.id)
    setDraftTitle(conversation.title)
  }

  function cancelRename() {
    setEditingId(null)
    setDraftTitle('')
  }

  function submitRename(event, conversationId) {
    event.preventDefault()
    event.stopPropagation()
    const trimmed = draftTitle.trim()
    if (trimmed) {
      onRenameConversation(conversationId, trimmed)
    }
    setEditingId(null)
    setDraftTitle('')
  }

  function requestDelete(event, conversationId) {
    event.stopPropagation()
    setPendingDeleteId(conversationId)
  }

  function confirmDelete() {
    if (!pendingDeleteId) return
    onDeleteConversation(pendingDeleteId)
    setPendingDeleteId(null)
  }

  return (
    <>
      {isMobileOpen && (
        <div
          className="sidebar-backdrop"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`sidebar ${isMobileOpen ? 'is-open' : ''} ${
          isCollapsed ? 'is-collapsed' : ''
        }`}
        aria-label="Primary navigation and conversations"
      >
        <div className="sidebar-top">
          <div className="sidebar-brand">
            <span className="brand-mark" aria-hidden="true">
              <span className="brand-dot" />
            </span>
            <span className="brand-name">Personal AI</span>
          </div>

          <button
            type="button"
            className="icon-btn sidebar-collapse-btn"
            onClick={onToggleCollapse}
            title="Collapse sidebar"
            aria-label="Collapse sidebar"
          >
            <PanelLeftClose size={17} strokeWidth={1.75} />
          </button>

          <button
            type="button"
            className="icon-btn sidebar-mobile-close"
            onClick={onCloseMobile}
            aria-label="Close sidebar"
          >
            <X size={17} strokeWidth={1.75} />
          </button>
        </div>

        <div className="sidebar-actions">
          <button
            type="button"
            className="btn-new-chat"
            onClick={() => {
              onSelectView('chat')
              onNewChat()
              onCloseMobile()
            }}
          >
            <Plus size={16} strokeWidth={2} />
            <span>New Chat</span>
          </button>

          <div className="sidebar-search">
            <Search size={14} strokeWidth={1.8} className="sidebar-search-icon" />
            <input
              type="text"
              className="sidebar-search-input"
              placeholder="Search chats..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search conversations"
            />
            {searchQuery && (
              <button
                type="button"
                className="sidebar-search-clear"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        <div className="sidebar-history">
          {groupedConversations.length === 0 ? (
            <div className="sidebar-empty-history">
              {searchQuery ? 'No matching conversations.' : 'No conversations yet.'}
            </div>
          ) : (
            groupedConversations.map((group) => (
              <div key={group.label} className="conversation-group">
                <div className="conversation-group-label">{group.label}</div>
                <div className="conversation-group-items">
                  {group.items.map((conversation) => {
                    const isActive =
                      activeView === 'chat' && conversation.id === activeConversationId
                    const isEditing = editingId === conversation.id

                    return (
                      <div
                        key={conversation.id}
                        className={`conversation-item ${isActive ? 'is-active' : ''}`}
                        onClick={() => {
                          if (!isEditing) {
                            onSelectView('chat')
                            onSelectConversation(conversation.id)
                            onCloseMobile()
                          }
                        }}
                      >
                        {isEditing ? (
                          <form
                            className="conversation-rename-form"
                            onSubmit={(e) => submitRename(e, conversation.id)}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="text"
                              className="conversation-rename-input"
                              value={draftTitle}
                              onChange={(e) => setDraftTitle(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  cancelRename()
                                }
                              }}
                              autoFocus
                              maxLength={80}
                              aria-label="Rename conversation"
                            />
                            <button
                              type="submit"
                              className="icon-btn-xs"
                              aria-label="Save title"
                            >
                              <Check size={13} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn-xs"
                              onClick={cancelRename}
                              aria-label="Cancel rename"
                            >
                              <X size={13} />
                            </button>
                          </form>
                        ) : (
                          <>
                            <span className="conversation-title" title={conversation.title}>
                              {conversation.title}
                            </span>

                            <div
                              className="conversation-actions"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                className="icon-btn-xs"
                                onClick={(e) => startRename(e, conversation)}
                                disabled={isStreaming}
                                title="Rename"
                                aria-label={`Rename ${conversation.title}`}
                              >
                                <Pencil size={12} strokeWidth={1.8} />
                              </button>
                              <button
                                type="button"
                                className="icon-btn-xs is-danger"
                                onClick={(e) => requestDelete(e, conversation.id)}
                                disabled={isStreaming}
                                title="Delete"
                                aria-label={`Delete ${conversation.title}`}
                              >
                                <Trash2 size={12} strokeWidth={1.8} />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        <nav className="sidebar-nav" aria-label="Workspace sections">
          <button
            type="button"
            className={`sidebar-nav-item ${activeView === 'chat' ? 'is-active' : ''}`}
            onClick={() => {
              onSelectView('chat')
              onCloseMobile()
            }}
          >
            <MessageSquare size={16} strokeWidth={1.8} />
            <span>Chat</span>
          </button>

          <button
            type="button"
            className={`sidebar-nav-item ${
              activeView === 'knowledge-base' ? 'is-active' : ''
            }`}
            onClick={() => {
              onSelectView('knowledge-base')
              onCloseMobile()
            }}
          >
            <Database size={16} strokeWidth={1.8} />
            <span>Knowledge Base</span>
          </button>

          <button
            type="button"
            className={`sidebar-nav-item ${activeView === 'settings' ? 'is-active' : ''}`}
            onClick={() => {
              onSelectView('settings')
              onCloseMobile()
            }}
          >
            <Settings size={16} strokeWidth={1.8} />
            <span>Settings</span>
          </button>
        </nav>
      </aside>

      {pendingDeleteConversation && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
        >
          <div className="modal-card">
            <h2 id="delete-modal-title" className="modal-title">
              Delete conversation?
            </h2>
            <p className="modal-text">
              &ldquo;{pendingDeleteConversation.title}&rdquo; and its local messages will be
              permanently removed from this browser.
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setPendingDeleteId(null)}
              >
                Cancel
              </button>
              <button type="button" className="btn-danger" onClick={confirmDelete}>
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
