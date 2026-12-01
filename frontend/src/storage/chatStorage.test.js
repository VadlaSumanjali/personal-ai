import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CONVERSATIONS_STORAGE_KEY,
  DEFAULT_CONVERSATION_TITLE,
  LEGACY_MESSAGES_STORAGE_KEY,
  createEmptyConversation,
  generateConversationTitle,
  loadConversationState,
  saveConversationState,
  sortConversationsByRecent,
} from './chatStorage.js'

function createMockStorage() {
  const store = new Map()
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
  }
}

test('loadConversationState initializes a clean empty conversation when storage is empty', () => {
  globalThis.window = { localStorage: createMockStorage() }
  const state = loadConversationState()

  assert.equal(state.conversations.length, 1)
  assert.equal(state.conversations[0].title, DEFAULT_CONVERSATION_TITLE)
  assert.deepEqual(state.conversations[0].messages, [])
  assert.equal(state.activeConversationId, state.conversations[0].id)
})

test('loadConversationState migrates Phase 3 legacy messages without deleting user data', () => {
  const localStorage = createMockStorage()
  globalThis.window = { localStorage }

  localStorage.setItem(
    LEGACY_MESSAGES_STORAGE_KEY,
    JSON.stringify([
      { id: 'u1', role: 'user', content: 'Explain Java OOP in detail', timestamp: '02:00 PM' },
      { id: 'a1', role: 'assistant', content: 'Java OOP covers encapsulation...', timestamp: '02:00 PM' },
    ])
  )

  const state = loadConversationState()
  assert.equal(state.conversations.length, 1)
  assert.equal(state.conversations[0].title, 'Explain Java OOP in detail')
  assert.equal(state.conversations[0].messages.length, 2)
  assert.equal(localStorage.getItem(LEGACY_MESSAGES_STORAGE_KEY), null)
  assert.ok(localStorage.getItem(CONVERSATIONS_STORAGE_KEY))
})

test('loadConversationState recovers safely from corrupted JSON', () => {
  const localStorage = createMockStorage()
  globalThis.window = { localStorage }

  localStorage.setItem(CONVERSATIONS_STORAGE_KEY, '{corrupted-json')
  const state = loadConversationState()

  assert.equal(state.conversations.length, 1)
  assert.deepEqual(state.conversations[0].messages, [])
  assert.equal(localStorage.getItem(CONVERSATIONS_STORAGE_KEY), null)
})

test('saveConversationState persists multiple conversations, excludes streaming placeholders, and restores active ID', () => {
  const localStorage = createMockStorage()
  globalThis.window = { localStorage }

  const older = {
    ...createEmptyConversation('Java Learning'),
    id: 'conv-1',
    hasCustomTitle: true,
    createdAt: '2026-11-30T08:00:00.000Z',
    updatedAt: '2026-11-30T08:05:00.000Z',
    messages: [
      { id: 'm1', role: 'user', content: 'Explain Java', timestamp: '08:00' },
      { id: 'm2', role: 'assistant', content: 'Java is...', timestamp: '08:01' },
    ],
  }

  const newer = {
    ...createEmptyConversation('Python FastAPI'),
    id: 'conv-2',
    createdAt: '2026-11-30T09:00:00.000Z',
    updatedAt: '2026-11-30T09:10:00.000Z',
    messages: [
      { id: 'm3', role: 'user', content: 'How does FastAPI work?', timestamp: '09:00' },
      { id: 'm4', role: 'assistant', content: '', isStreaming: true, timestamp: '09:00' },
    ],
  }

  saveConversationState({
    conversations: sortConversationsByRecent([older, newer]),
    activeConversationId: 'conv-1',
  })

  const restored = loadConversationState()
  assert.equal(restored.conversations.length, 2)
  assert.equal(restored.conversations[0].id, 'conv-2')
  assert.equal(restored.conversations[1].id, 'conv-1')
  assert.equal(restored.activeConversationId, 'conv-1')
  assert.equal(restored.conversations[0].messages.length, 1)
  assert.equal(restored.conversations[1].messages.length, 2)
})

test('generateConversationTitle shortens long prompts cleanly at word boundary', () => {
  assert.equal(generateConversationTitle('   '), DEFAULT_CONVERSATION_TITLE)
  assert.equal(generateConversationTitle('Explain Java'), 'Explain Java')
  const longTitle = generateConversationTitle(
    'Please explain how PostgreSQL pgvector indexing works with local embeddings'
  )
  assert.ok(longTitle.endsWith('...'))
  assert.ok(longTitle.length <= 43)
})
