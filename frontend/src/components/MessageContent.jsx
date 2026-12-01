import { memo, useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'

function renderInline(text, keyPrefix) {
  const nodes = []
  const pattern = /(\*\*[^*\n]+?\*\*|`[^`\n]+?`|\[[^\]\n]+?\]\(https?:\/\/[^\s)]+\)|\*[^*\n]+?\*)/g
  let lastIndex = 0
  let matchIndex = 0

  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0
    if (start > lastIndex) {
      nodes.push(text.slice(lastIndex, start))
    }

    const token = match[0]
    const key = `${keyPrefix}-${matchIndex++}`

    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>)
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code key={key} className="inline-code">
          {token.slice(1, -1)}
        </code>,
      )
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/)
      if (linkMatch) {
        nodes.push(
          <a
            key={key}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="md-link"
          >
            {linkMatch[1]}
          </a>,
        )
      } else {
        nodes.push(token)
      }
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>)
    } else {
      nodes.push(token)
    }

    lastIndex = start + token.length
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex))
  }

  return nodes.length > 0 ? nodes : text
}

function parseMarkdownBlocks(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const blocks = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()

    if (!trimmed) {
      i += 1
      continue
    }

    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      blocks.push({ type: 'hr' })
      i += 1
      continue
    }

    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/)
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2].trim(),
      })
      i += 1
      continue
    }

    if (trimmed.startsWith('>')) {
      const quoteLines = []
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''))
        i += 1
      }
      blocks.push({ type: 'blockquote', text: quoteLines.join('\n') })
      continue
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      const items = []
      while (i < lines.length) {
        const currTrimmed = lines[i].trim()
        if (!currTrimmed) {
          let nextNonEmpty = i + 1
          while (nextNonEmpty < lines.length && !lines[nextNonEmpty].trim()) {
            nextNonEmpty += 1
          }
          if (nextNonEmpty < lines.length && /^[-*•]\s+/.test(lines[nextNonEmpty].trim())) {
            i = nextNonEmpty
            continue
          }
          break
        }
        if (!/^[-*•]\s+/.test(currTrimmed)) {
          break
        }
        items.push({ text: currTrimmed.replace(/^[-*•]\s+/, ''), subItems: [] })
        i += 1
      }
      blocks.push({ type: 'ul', items })
      continue
    }

    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items = []
      while (i < lines.length) {
        const currLine = lines[i]
        const currTrimmed = currLine.trim()
        if (!currTrimmed) {
          let nextNonEmpty = i + 1
          while (nextNonEmpty < lines.length && !lines[nextNonEmpty].trim()) {
            nextNonEmpty += 1
          }
          if (
            nextNonEmpty < lines.length &&
            (/^\d+[.)]\s+/.test(lines[nextNonEmpty].trim()) ||
              (/^\s+[-*•]\s+/.test(lines[nextNonEmpty]) && items.length > 0))
          ) {
            i = nextNonEmpty
            continue
          }
          break
        }
        if (/^\d+[.)]\s+/.test(currTrimmed)) {
          items.push({ text: currTrimmed.replace(/^\d+[.)]\s+/, ''), subItems: [] })
          i += 1
          continue
        }
        if (/^\s*[-*•]\s+/.test(currLine) && items.length > 0) {
          items[items.length - 1].subItems.push(currTrimmed.replace(/^[-*•]\s+/, ''))
          i += 1
          continue
        }
        break
      }
      blocks.push({ type: 'ol', items })
      continue
    }

    const paraLines = []
    while (i < lines.length) {
      const curr = lines[i]
      const currTrimmed = curr.trim()
      if (
        !currTrimmed ||
        /^(#{1,4})\s+/.test(curr) ||
        /^([-*_])\1{2,}$/.test(currTrimmed) ||
        currTrimmed.startsWith('>') ||
        /^[-*•]\s+/.test(currTrimmed) ||
        /^\d+[.)]\s+/.test(currTrimmed)
      ) {
        break
      }
      paraLines.push(curr)
      i += 1
    }
    blocks.push({ type: 'paragraph', text: paraLines.join('\n') })
  }

  return blocks
}

function CodeBlock({ language, code }) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
      }
    }
  }, [])

  async function handleCopy() {
    if (!navigator?.clipboard) return
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => setCopied(false), 1800)
    } catch {
      // Ignore clipboard failures in restricted contexts.
    }
  }

  return (
    <div className="code-block-shell">
      <div className="code-block-header">
        <span className="code-block-lang">{language || 'text'}</span>
        <button
          type="button"
          className="code-copy-btn"
          onClick={handleCopy}
          aria-label={copied ? 'Copied code' : 'Copy code'}
        >
          {copied ? <Check size={13} strokeWidth={2} /> : <Copy size={13} strokeWidth={1.8} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="message-code">
        <code>{code}</code>
      </pre>
    </div>
  )
}

function MarkdownSegment({ text, segmentKey }) {
  const blocks = parseMarkdownBlocks(text)

  return blocks.map((block, idx) => {
    const key = `${segmentKey}-b-${idx}`
    if (block.type === 'hr') {
      return <hr key={key} className="md-divider" />
    }
    if (block.type === 'heading') {
      const Tag = block.level === 1 ? 'h2' : block.level === 2 ? 'h3' : 'h4'
      return (
        <Tag key={key} className={`md-heading md-h${block.level}`}>
          {renderInline(block.text, key)}
        </Tag>
      )
    }
    if (block.type === 'blockquote') {
      return (
        <blockquote key={key} className="md-blockquote">
          {renderInline(block.text, key)}
        </blockquote>
      )
    }
    if (block.type === 'ul') {
      return (
        <ul key={key} className="md-list">
          {block.items.map((item, itemIdx) => (
            <li key={`${key}-li-${itemIdx}`}>
              <span>{renderInline(item.text, `${key}-${itemIdx}`)}</span>
              {item.subItems.length > 0 && (
                <ul className="md-sublist">
                  {item.subItems.map((sub, subIdx) => (
                    <li key={`${key}-sub-${itemIdx}-${subIdx}`}>
                      {renderInline(sub, `${key}-sub-${itemIdx}-${subIdx}`)}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )
    }
    if (block.type === 'ol') {
      return (
        <ol key={key} className="md-list md-list-ordered">
          {block.items.map((item, itemIdx) => (
            <li key={`${key}-li-${itemIdx}`}>
              <span>{renderInline(item.text, `${key}-${itemIdx}`)}</span>
              {item.subItems.length > 0 && (
                <ul className="md-sublist">
                  {item.subItems.map((sub, subIdx) => (
                    <li key={`${key}-sub-${itemIdx}-${subIdx}`}>
                      {renderInline(sub, `${key}-sub-${itemIdx}-${subIdx}`)}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      )
    }
    return (
      <p key={key} className="message-text">
        {renderInline(block.text, key)}
      </p>
    )
  })
}

export const MessageContent = memo(function MessageContent({ content, plain = false }) {
  if (plain) {
    return <p className="message-text message-text-user">{content}</p>
  }

  const parts = content.split(/(```[\s\S]*?```)/g)

  return (
    <div className="markdown-body">
      {parts.map((part, index) => {
        if (!part) return null
        if (part.startsWith('```') && part.endsWith('```') && part.length >= 6) {
          const inner = part.slice(3, -3)
          const firstNewline = inner.indexOf('\n')
          const rawHeader = firstNewline >= 0 ? inner.slice(0, firstNewline).trim() : ''
          const language = rawHeader && !rawHeader.includes(' ') ? rawHeader : ''
          const codeBody =
            firstNewline >= 0 && language ? inner.slice(firstNewline + 1) : inner.replace(/^\n/, '')

          return <CodeBlock key={`code-${index}`} language={language} code={codeBody} />
        }

        return <MarkdownSegment key={`seg-${index}`} text={part} segmentKey={`s-${index}`} />
      })}
    </div>
  )
})
