import { useEffect, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Database,
  FileText,
  FolderOpen,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react'
import {
  fetchKnowledgeBaseStatus,
  searchKnowledgeBase,
  triggerKnowledgeBaseIngest,
} from '../api/chatApi'

function formatIndexedDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString([], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

function formatMatchScore(distance) {
  if (typeof distance !== 'number' || Number.isNaN(distance)) return null
  const score = Math.max(0, Math.min(1, 1 - distance))
  return `${Math.round(score * 100)}%`
}

export function KnowledgeBaseView({ onStatusUpdated }) {
  const [status, setStatus] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [ingestingMode, setIngestingMode] = useState(null)
  const [ingestSummary, setIngestSummary] = useState('')

  const [searchQuery, setSearchQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchResults, setSearchResults] = useState(null)
  const [searchError, setSearchError] = useState('')

  useEffect(() => {
    let active = true

    async function load() {
      try {
        const data = await fetchKnowledgeBaseStatus()
        if (!active) return
        setStatus(data)
        setError('')
        if (onStatusUpdated) onStatusUpdated(data)
      } catch (err) {
        if (!active) return
        setError(err instanceof Error ? err.message : 'Unable to load knowledge base status.')
      } finally {
        if (active) setLoading(false)
      }
    }

    load()
    return () => {
      active = false
    }
  }, [onStatusUpdated])

  async function handleRefresh() {
    setLoading(true)
    setError('')
    try {
      const data = await fetchKnowledgeBaseStatus()
      setStatus(data)
      if (onStatusUpdated) onStatusUpdated(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refresh knowledge base status.')
    } finally {
      setLoading(false)
    }
  }

  async function handleIngest(force) {
    setIngestingMode(force ? 'force' : 'incremental')
    setIngestSummary('')
    setError('')
    try {
      const result = await triggerKnowledgeBaseIngest(force)
      const refreshed = await fetchKnowledgeBaseStatus()
      setStatus(refreshed)
      if (onStatusUpdated) onStatusUpdated(refreshed)
      setIngestSummary(
        `Scanned ${result.files_scanned} files · indexed ${result.files_indexed} · unchanged ${result.files_skipped_unchanged} · total chunks ${result.total_chunks}.`,
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Re-indexing failed.')
    } finally {
      setIngestingMode(null)
    }
  }

  async function handleSearchSubmit(event) {
    event.preventDefault()
    const trimmed = searchQuery.trim()
    if (!trimmed) return

    setSearching(true)
    setSearchError('')
    try {
      const data = await searchKnowledgeBase(trimmed, 5)
      setSearchResults(Array.isArray(data.results) ? data.results : [])
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Semantic search failed.')
      setSearchResults(null)
    } finally {
      setSearching(false)
    }
  }

  const sources = Array.isArray(status?.sources) ? status.sources : []

  return (
    <div className="page-scroll">
      <div className="page-container">
        <div className="page-header-row">
          <div>
            <h1 className="page-title">Knowledge Base</h1>
            <p className="page-subtitle">
              Local Markdown documents indexed into ChromaDB with{' '}
              <code>{status?.embedding_model || 'configured embedding API'}</code>.
            </p>
          </div>

          <div className="page-actions-row">
            <button
              type="button"
              className="btn-secondary"
              onClick={handleRefresh}
              disabled={loading || ingestingMode !== null}
            >
              <RefreshCw size={14} className={loading ? 'spin-icon' : ''} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => handleIngest(false)}
              disabled={ingestingMode !== null}
            >
              {ingestingMode === 'incremental' ? (
                <Loader2 size={14} className="spin-icon" />
              ) : (
                <Database size={14} />
              )}
              <span>Re-index</span>
            </button>
            <button
              type="button"
              className="btn-primary-dark"
              onClick={() => handleIngest(true)}
              disabled={ingestingMode !== null}
            >
              {ingestingMode === 'force' ? (
                <Loader2 size={14} className="spin-icon" />
              ) : (
                <RefreshCw size={14} />
              )}
              <span>Force Rebuild</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="inline-alert is-error" role="alert">
            <AlertCircle size={15} />
            <span>{error}</span>
          </div>
        )}

        {ingestSummary && (
          <div className="inline-alert is-success" role="status">
            <CheckCircle2 size={15} />
            <span>{ingestSummary}</span>
          </div>
        )}

        <div className="stats-grid">
          <div className="stat-card">
            <span className="stat-label">Documents</span>
            <span className="stat-value">{status ? sources.length : '—'}</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">Indexed Chunks</span>
            <span className="stat-value">{status ? status.total_chunks : '—'}</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">Index State</span>
            <span className="stat-value-sm">
              {!status
                ? 'Checking...'
                : status.needs_reindex
                  ? 'Needs Re-index'
                  : status.indexed
                    ? 'Up to date'
                    : 'Not indexed'}
            </span>
          </div>
        </div>

        {status?.knowledge_base_dir && (
          <div className="path-bar">
            <FolderOpen size={14} />
            <span className="path-label">Source folder:</span>
            <code className="path-value">{status.knowledge_base_dir}</code>
          </div>
        )}

        <section className="section-card" aria-label="Semantic retrieval test">
          <div className="section-head">
            <h2 className="section-title">Retrieval Inspector</h2>
            <span className="section-caption">
              Query your ChromaDB index directly to preview retrieved chunks
            </span>
          </div>

          <form className="kb-search-form" onSubmit={handleSearchSubmit}>
            <div className="kb-search-input-wrap">
              <Search size={15} className="kb-search-icon" />
              <input
                type="text"
                className="kb-search-input"
                placeholder="Test a retrieval query (e.g. current internship, projects, CGPA)..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <button
              type="submit"
              className="btn-primary-dark"
              disabled={searching || !searchQuery.trim()}
            >
              {searching ? 'Searching...' : 'Search'}
            </button>
          </form>

          {searchError && (
            <p className="kb-search-error">{searchError}</p>
          )}

          {Array.isArray(searchResults) && (
            <div className="kb-search-results">
              {searchResults.length === 0 ? (
                <p className="empty-muted">No matching chunks returned.</p>
              ) : (
                searchResults.map((chunk, idx) => (
                  <div key={`${chunk.source}-${idx}`} className="kb-result-item">
                    <div className="kb-result-meta">
                      <span className="kb-result-source">{chunk.source}</span>
                      {(chunk.heading_path || chunk.section) && (
                        <span className="kb-result-section">
                          {chunk.heading_path || chunk.section}
                        </span>
                      )}
                      {formatMatchScore(chunk.distance) && (
                        <span className="kb-result-score">
                          {formatMatchScore(chunk.distance)} match
                        </span>
                      )}
                    </div>
                    <p className="kb-result-content">{chunk.content}</p>
                  </div>
                ))
              )}
            </div>
          )}
        </section>

        <section className="section-card" aria-label="Indexed documents">
          <div className="section-head">
            <h2 className="section-title">Indexed Documents</h2>
            <span className="section-caption">
              {sources.length} Markdown {sources.length === 1 ? 'file' : 'files'}
            </span>
          </div>

          {loading && !status ? (
            <div className="empty-state-box">
              <Loader2 size={18} className="spin-icon" />
              <p>Loading knowledge base files...</p>
            </div>
          ) : sources.length === 0 ? (
            <div className="empty-state-box">
              <FileText size={20} />
              <p>No Markdown files are indexed yet. Add `.md` files to your knowledge-base folder and click Re-index.</p>
            </div>
          ) : (
            <div className="kb-table-wrap">
              <table className="kb-table">
                <thead>
                  <tr>
                    <th>Document</th>
                    <th>Type</th>
                    <th>Chunks</th>
                    <th>Status</th>
                    <th>Indexed</th>
                  </tr>
                </thead>
                <tbody>
                  {sources.map((doc) => (
                    <tr key={doc.source}>
                      <td>
                        <div className="doc-name-cell">
                          <FileText size={14} className="doc-icon" />
                          <span>{doc.source}</span>
                        </div>
                      </td>
                      <td>
                        <span className="type-badge">Markdown</span>
                      </td>
                      <td>{doc.chunks}</td>
                      <td>
                        <span
                          className={`doc-status-badge ${
                            doc.up_to_date ? 'is-ok' : 'is-stale'
                          }`}
                        >
                          {doc.up_to_date ? 'Indexed' : 'Modified'}
                        </span>
                      </td>
                      <td className="muted-cell">{formatIndexedDate(doc.indexed_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
