import { useState } from 'react'
import { ChevronDown, ChevronRight, FileText, Loader2 } from 'lucide-react'
import { searchKnowledgeBase } from '../api/chatApi'

function formatSimilarity(distance) {
  if (typeof distance !== 'number' || Number.isNaN(distance)) return null
  const score = Math.max(0, Math.min(1, 1 - distance))
  return `${Math.round(score * 100)}% match`
}

export function SourcesPanel({ sources, userQuery }) {
  const [isOpen, setIsOpen] = useState(false)
  const [chunks, setChunks] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  if (!Array.isArray(sources) || sources.length === 0) {
    return null
  }

  async function handleToggle() {
    const nextOpen = !isOpen
    setIsOpen(nextOpen)

    if (nextOpen && chunks === null && !loading && userQuery && userQuery.trim()) {
      setLoading(true)
      setError('')
      try {
        const data = await searchKnowledgeBase(userQuery.trim(), 4)
        const results = Array.isArray(data.results) ? data.results : []
        const sourceSet = new Set(sources)
        const matching = results.filter((item) => sourceSet.has(item.source))
        setChunks(matching.length > 0 ? matching : results)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load retrieved snippets.')
      } finally {
        setLoading(false)
      }
    }
  }

  return (
    <div className="sources-panel">
      <button
        type="button"
        className="sources-toggle"
        onClick={handleToggle}
        aria-expanded={isOpen}
      >
        <FileText size={13} strokeWidth={1.8} />
        <span>
          Sources ({sources.length})
        </span>
        <span className="sources-preview-names">{sources.join(', ')}</span>
        {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      </button>

      {isOpen && (
        <div className="sources-drawer">
          <div className="sources-files-row">
            {sources.map((filename) => (
              <span key={filename} className="source-file-pill">
                <FileText size={12} strokeWidth={1.8} />
                <span>{filename}</span>
              </span>
            ))}
          </div>

          {loading && (
            <div className="sources-status-row">
              <Loader2 size={13} className="spin-icon" />
              <span>Loading retrieved snippets...</span>
            </div>
          )}

          {!loading && error && (
            <p className="sources-note">{error}</p>
          )}

          {!loading && !error && Array.isArray(chunks) && chunks.length > 0 && (
            <div className="sources-snippets">
              {chunks.map((chunk, index) => {
                const matchLabel = formatSimilarity(chunk.distance)
                return (
                  <div key={`${chunk.source}-${index}`} className="source-snippet-card">
                    <div className="source-snippet-meta">
                      <span className="source-snippet-file">{chunk.source}</span>
                      {(chunk.section || chunk.heading_path) && (
                        <span className="source-snippet-section">
                          {chunk.heading_path || chunk.section}
                        </span>
                      )}
                      {matchLabel && (
                        <span className="source-snippet-score">{matchLabel}</span>
                      )}
                    </div>
                    <p className="source-snippet-text">{chunk.content}</p>
                  </div>
                )
              })}
            </div>
          )}

          {!loading && !error && !userQuery && (
            <p className="sources-note">
              Saved from an earlier session; snippet preview is available for new replies.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
