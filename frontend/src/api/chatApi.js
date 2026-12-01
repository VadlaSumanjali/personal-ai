const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')

async function parseErrorResponse(response) {
  try {
    const data = await response.json()
    if (data && typeof data.message === 'string' && data.message.trim()) {
      return data.message
    }
    if (data && typeof data.detail === 'string' && data.detail.trim()) {
      return data.detail
    }
  } catch {
    // Fall back to HTTP status text when the body is not JSON.
  }
  return `Request failed with status ${response.status}`
}

export async function fetchHealth(probe = false) {
  const query = probe ? '?probe=true' : ''
  const response = await fetch(`${API_BASE}/api/health${query}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  })

  if (!response.ok) {
    const err = new Error(await parseErrorResponse(response))
    err.status = response.status
    err.retryable = ![400, 401, 402, 403].includes(response.status)
    throw err
  }

  return response.json()
}

export async function fetchKnowledgeBaseStatus() {
  const response = await fetch(`${API_BASE}/api/knowledge-base/status`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  })

  if (!response.ok) {
    const err = new Error(await parseErrorResponse(response))
    err.status = response.status
    err.retryable = ![400, 401, 402, 403].includes(response.status)
    throw err
  }

  return response.json()
}

export async function triggerKnowledgeBaseIngest(force = false) {
  const params = new URLSearchParams({ force: String(Boolean(force)) })
  const response = await fetch(`${API_BASE}/api/knowledge-base/ingest?${params.toString()}`, {
    method: 'POST',
    headers: { Accept: 'application/json' },
  })

  if (!response.ok) {
    const err = new Error(await parseErrorResponse(response))
    err.status = response.status
    err.retryable = ![400, 401, 402, 403].includes(response.status)
    throw err
  }

  return response.json()
}

export async function searchKnowledgeBase(query, topK = 4) {
  const params = new URLSearchParams({
    q: query,
    top_k: String(topK),
  })
  const response = await fetch(`${API_BASE}/api/knowledge-base/search?${params.toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  })

  if (!response.ok) {
    const err = new Error(await parseErrorResponse(response))
    err.status = response.status
    err.retryable = ![400, 401, 402, 403].includes(response.status)
    throw err
  }

  return response.json()
}

function handleStreamLine(rawLine, { onChunk, onDone }) {
  const trimmed = rawLine.trim()
  if (!trimmed) {
    return { done: false, hasChunk: false }
  }

  const parsed = JSON.parse(trimmed)
  if (parsed.error) {
    throw new Error(parsed.error)
  }

  if (typeof parsed.chunk === 'string' && parsed.chunk.length > 0) {
    onChunk(parsed.chunk)
    return { done: false, hasChunk: true }
  }

  if (parsed.done) {
    if (onDone) {
      onDone(Array.isArray(parsed.sources) ? parsed.sources : [], parsed.metrics ?? null)
    }
    return { done: true, hasChunk: false }
  }

  return { done: false, hasChunk: false }
}

export async function streamChatMessage(messages, { onChunk, onDone, signal }) {
  const response = await fetch(`${API_BASE}/api/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/x-ndjson',
    },
    signal,
    body: JSON.stringify({
      messages: messages.map((item) => ({
        role: item.role,
        content: item.content,
      })),
    }),
  })

  if (!response.ok) {
    const err = new Error(await parseErrorResponse(response))
    err.status = response.status
    err.retryable = ![400, 401, 402, 403].includes(response.status)
    throw err
  }

  if (!response.body) {
    throw new Error('Streaming response body is not available in this browser.')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let receivedAnyChunk = false
  let receivedDone = false

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) {
        break
      }

      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''

      for (const line of lines) {
        const result = handleStreamLine(line, { onChunk, onDone })
        if (result.hasChunk) receivedAnyChunk = true
        if (result.done) receivedDone = true
      }
    }

    buffer += decoder.decode()
    if (buffer.trim()) {
      const result = handleStreamLine(buffer, { onChunk, onDone })
      if (result.hasChunk) receivedAnyChunk = true
      if (result.done) receivedDone = true
    }
  } finally {
    reader.releaseLock()
  }

  if (!receivedAnyChunk && !receivedDone) {
    throw new Error('The response stream ended unexpectedly without output.')
  }
}
