const crypto = require('crypto')

const NEW_FILE_BASE_HASH = '__new_file__'

function normalizeProjectPath(projectPath) {
  return String(projectPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

function normalizeNewlines(text) {
  return String(text || '').replace(/\r\n/g, '\n')
}

function hashBuffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex')
}

function decodeUtf8Strict(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    throw new Error('文件内容不是二进制缓冲区')
  }
  if (buffer.includes(0)) {
    throw new Error('检测到二进制内容，当前仅支持 UTF-8 文本文件')
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    throw new Error('文件不是有效的 UTF-8 文本')
  }
}

function applySingleBlock(content, search, replace) {
  const normalizedContent = normalizeNewlines(content)
  const normalizedSearch = normalizeNewlines(search)
  const normalizedReplace = normalizeNewlines(replace)

  if (!normalizedSearch) {
    return { content: normalizedContent, error: '空 SEARCH，不执行修改。' }
  }

  const hitCount = normalizedContent.split(normalizedSearch).length - 1
  if (hitCount === 0) {
    return { content: normalizedContent, error: 'SEARCH 未命中文件原文。' }
  }
  if (hitCount > 1) {
    return { content: normalizedContent, error: 'SEARCH 命中多处，修改不唯一。' }
  }

  return {
    content: normalizedContent.replace(normalizedSearch, normalizedReplace),
    error: '',
  }
}

function createFileFromBlocks(blocks = []) {
  if (!blocks.length) {
    return { ok: false, error: '没有可用于新建文件的编辑块。', before: '', after: '' }
  }
  if (blocks.some((block) => normalizeNewlines(block.search))) {
    return { ok: false, error: '新建文件只能使用空 SEARCH 编辑块。', before: '', after: '' }
  }
  if (blocks.length > 1) {
    return { ok: false, error: '同一个新文件只允许一个空 SEARCH 编辑块。', before: '', after: '' }
  }
  return {
    ok: true,
    error: '',
    before: '',
    after: normalizeNewlines(String(blocks[0].replace || '')),
  }
}

function groupEditsByPath(edits = []) {
  const grouped = new Map()
  for (const raw of edits) {
    const projectPath = normalizeProjectPath(raw?.path)
    if (!projectPath) continue
    const item = {
      path: projectPath,
      search: String(raw?.search || ''),
      replace: String(raw?.replace || ''),
    }
    const list = grouped.get(projectPath) || []
    list.push(item)
    grouped.set(projectPath, list)
  }
  return grouped
}

function applyBlocksToContent(originalText, blocks = [], options = {}) {
  const fileExists = options.fileExists !== false
  const newline = String(originalText || '').includes('\r\n') ? '\r\n' : '\n'
  const createMode = !fileExists

  if (createMode) {
    const created = createFileFromBlocks(blocks)
    if (!created.ok) return created
    return {
      ok: true,
      error: '',
      before: '',
      after: created.after.replace(/\n/g, newline),
    }
  }

  let current = normalizeNewlines(originalText)
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index]
    if (!normalizeNewlines(block.search)) {
      return {
        ok: false,
        error: '空 SEARCH 仅允许用于新建文件。',
        failedIndex: index,
        before: originalText,
        after: originalText,
      }
    }
    const next = applySingleBlock(current, block.search, block.replace)
    if (next.error) {
      return {
        ok: false,
        error: next.error,
        failedIndex: index,
        before: originalText,
        after: originalText,
      }
    }
    current = next.content
  }
  return {
    ok: true,
    error: '',
    before: originalText,
    after: current.replace(/\n/g, newline),
  }
}

function hashText(text) {
  return hashBuffer(Buffer.from(String(text || ''), 'utf8'))
}

function formatUnifiedRange(start, count) {
  if (count === 0) return `${start},0`
  if (count === 1) return `${start}`
  return `${start},${count}`
}

function buildLineDiff(beforeLines, afterLines) {
  const lineProduct = beforeLines.length * afterLines.length
  if (lineProduct > 400000) {
    return [
      ...beforeLines.map((line) => ({ type: 'remove', line })),
      ...afterLines.map((line) => ({ type: 'add', line })),
    ]
  }

  const rows = beforeLines.length
  const cols = afterLines.length
  const dp = Array.from({ length: rows + 1 }, () => Array(cols + 1).fill(0))

  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      if (beforeLines[i] === afterLines[j]) dp[i][j] = dp[i + 1][j + 1] + 1
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }

  const ops = []
  let i = 0
  let j = 0
  while (i < rows && j < cols) {
    if (beforeLines[i] === afterLines[j]) {
      ops.push({ type: 'context', line: beforeLines[i] })
      i += 1
      j += 1
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: 'remove', line: beforeLines[i] })
      i += 1
    } else {
      ops.push({ type: 'add', line: afterLines[j] })
      j += 1
    }
  }

  while (i < rows) {
    ops.push({ type: 'remove', line: beforeLines[i] })
    i += 1
  }
  while (j < cols) {
    ops.push({ type: 'add', line: afterLines[j] })
    j += 1
  }

  return ops
}

function createUnifiedDiff(filePath, beforeText, afterText) {
  if (beforeText === afterText) return ''

  const beforeLines = normalizeNewlines(beforeText).split('\n')
  const afterLines = normalizeNewlines(afterText).split('\n')
  const ops = buildLineDiff(beforeLines, afterLines)
  const lines = [
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
    `@@ -${formatUnifiedRange(1, beforeLines.length)} +${formatUnifiedRange(1, afterLines.length)} @@`,
  ]

  for (const op of ops) {
    const prefix = op.type === 'context' ? ' ' : op.type === 'remove' ? '-' : '+'
    lines.push(`${prefix}${op.line}`)
  }
  return lines.join('\n')
}

module.exports = {
  applyBlocksToContent,
  createUnifiedDiff,
  decodeUtf8Strict,
  groupEditsByPath,
  hashBuffer,
  hashText,
  NEW_FILE_BASE_HASH,
  normalizeProjectPath,
}
