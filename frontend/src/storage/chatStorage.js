export const CONVERSATIONS_STORAGE_KEY = 'local_chatbot_conversations_v1'
export const LEGACY_MESSAGES_STORAGE_KEY = 'local_chatbot_messages_v1'
export const DEFAULT_CONVERSATION_TITLE = 'New Chat'

function getStorage() {
  if (typeof window === 'undefined' || !window.localStorage) {
    return null
  }
  return window.localStorage
}

export function createId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function generateConversationTitle(text) {
  if (typeof text !== 'string') {
    return DEFAULT_CONVERSATION_TITLE
  }
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (!normalized) {
    return DEFAULT_CONVERSATION_TITLE
  }
  const maxLength = 40
  if (normalized.length <= maxLength) {
    return normalized
  }
  const slice = normalized.slice(0, maxLength)
  const lastSpace = slice.lastIndexOf(' ')
  const shortened = lastSpace > 16 ? slice.slice(0, lastSpace) : slice
  return `${shortened.replace(/[.,!?:;]+$/, '')}...`
}

function isValidStoredMessage(item) {
  if (!item || typeof item !== 'object') {
    return false
  }
  if (item.role !== 'user' && item.role !== 'assistant') {
    return false
  }
  if (typeof item.content !== 'string' || item.content.trim().length === 0) {
    return false
  }
  if (item.isStreaming === true) {
    return false
  }
  return true
}

function normalizeStoredMessage(item, index) {
  const validSources = Array.isArray(item.sources)
    ? item.sources.filter((s) => typeof s === 'string' && s.trim().length > 0)
    : []

  return {
    id:
      typeof item.id === 'string' && item.id.trim()
        ? item.id
        : `restored-${index}-${item.role}`,
    role: item.role,
    content: item.content,
    timestamp: typeof item.timestamp === 'string' ? item.timestamp : '',
    ...(typeof item.model === 'string' && item.model ? { model: item.model } : {}),
    ...(typeof item.userQuery === 'string' && item.userQuery.trim()
      ? { userQuery: item.userQuery }
      : {}),
    ...(validSources.length > 0 ? { sources: validSources } : {}),
  }
}

export function sanitizeMessages(messages) {
  if (!Array.isArray(messages)) {
    return []
  }
  return messages
    .filter(isValidStoredMessage)
    .map((item, index) => normalizeStoredMessage(item, index))
}

export function createEmptyConversation(title = DEFAULT_CONVERSATION_TITLE) {
  const now = new Date().toISOString()
  return {
    id: createId('conv'),
    title,
    hasCustomTitle: false,
    createdAt: now,
    updatedAt: now,
    messages: [],
  }
}

export function sortConversationsByRecent(conversations) {
  return [...conversations].sort((a, b) => {
    const timeA = Date.parse(a.updatedAt || a.createdAt || '') || 0
    const timeB = Date.parse(b.updatedAt || b.createdAt || '') || 0
    return timeB - timeA
  })
}

function normalizeConversation(item) {
  if (!item || typeof item !== 'object') {
    return null
  }
  if (typeof item.id !== 'string' || !item.id.trim()) {
    return null
  }

  const now = new Date().toISOString()
  const messages = sanitizeMessages(item.messages)
  const rawTitle =
    typeof item.title === 'string' && item.title.trim()
      ? item.title.trim()
      : ''

  const firstUserMsg = messages.find((m) => m.role === 'user')
  const title =
    rawTitle ||
    (firstUserMsg ? generateConversationTitle(firstUserMsg.content) : DEFAULT_CONVERSATION_TITLE)

  return {
    id: item.id,
    title,
    hasCustomTitle: Boolean(item.hasCustomTitle),
    createdAt: typeof item.createdAt === 'string' && item.createdAt ? item.createdAt : now,
    updatedAt: typeof item.updatedAt === 'string' && item.updatedAt ? item.updatedAt : now,
    messages,
  }
}

function migrateLegacyMessages(storage) {
  try {
    const rawLegacy = storage.getItem(LEGACY_MESSAGES_STORAGE_KEY)
    if (!rawLegacy) {
      return null
    }

    const parsed = JSON.parse(rawLegacy)
    const messages = sanitizeMessages(parsed)
    if (messages.length === 0) {
      storage.removeItem(LEGACY_MESSAGES_STORAGE_KEY)
      return null
    }

    const firstUserMsg = messages.find((m) => m.role === 'user')
    const now = new Date().toISOString()
    const migratedConversation = {
      id: createId('conv'),
      title: firstUserMsg
        ? generateConversationTitle(firstUserMsg.content)
        : DEFAULT_CONVERSATION_TITLE,
      hasCustomTitle: false,
      createdAt: now,
      updatedAt: now,
      messages,
    }

    const state = {
      conversations: [migratedConversation],
      activeConversationId: migratedConversation.id,
    }

    saveConversationState(state)
    storage.removeItem(LEGACY_MESSAGES_STORAGE_KEY)
    return state
  } catch {
    try {
      storage.removeItem(LEGACY_MESSAGES_STORAGE_KEY)
    } catch {
      // Ignore cleanup errors.
    }
    return null
  }
}

export function loadConversationState() {
  const storage = getStorage()
  if (!storage) {
    const initial = createEmptyConversation()
    return { conversations: [initial], activeConversationId: initial.id }
  }

  try {
    const raw = storage.getItem(CONVERSATIONS_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.conversations)) {
        const validConversations = sortConversationsByRecent(
          parsed.conversations
            .map(normalizeConversation)
            .filter(Boolean)
        )

        if (validConversations.length > 0) {
          const hasActive = validConversations.some(
            (c) => c.id === parsed.activeConversationId
          )
          return {
            conversations: validConversations,
            activeConversationId: hasActive
              ? parsed.activeConversationId
              : validConversations[0].id,
          }
        }
      }
      storage.removeItem(CONVERSATIONS_STORAGE_KEY)
    }
  } catch {
    try {
      storage.removeItem(CONVERSATIONS_STORAGE_KEY)
    } catch {
      // Ignore cleanup errors.
    }
  }

  const migrated = migrateLegacyMessages(storage)
  if (migrated) {
    return migrated
  }

  const initial = createEmptyConversation()
  return { conversations: [initial], activeConversationId: initial.id }
}

export function saveConversationState(state) {
  const storage = getStorage()
  if (!storage || !state || !Array.isArray(state.conversations)) {
    return
  }

  const cleanConversations = state.conversations.map((conv) => ({
    id: conv.id,
    title:
      typeof conv.title === 'string' && conv.title.trim()
        ? conv.title.trim()
        : DEFAULT_CONVERSATION_TITLE,
    hasCustomTitle: Boolean(conv.hasCustomTitle),
    createdAt: conv.createdAt,
    updatedAt: conv.updatedAt,
    messages: sanitizeMessages(conv.messages),
  }))

  const payload = {
    conversations: cleanConversations,
    activeConversationId: state.activeConversationId,
  }

  try {
    storage.setItem(CONVERSATIONS_STORAGE_KEY, JSON.stringify(payload))
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}
