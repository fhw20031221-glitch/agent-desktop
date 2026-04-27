function normalizeProjectPath(projectPath) {
  return String(projectPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

function clampInteger(value, fallback, min, max) {
  const parsed = Number.parseInt(value, 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

function toolText(text) {
  return [{ type: 'text', text: String(text || '') }]
}

function createError(message) {
  const safeMessage = String(message || '工具调用失败').replace(/[A-Z]:[\\/][^\s"]+/g, '[local-path]')
  return {
    isError: true,
    content: toolText(safeMessage),
    structuredContent: { error: safeMessage },
  }
}

function summarizePreviewError(preview) {
  const failedFiles = (preview?.files || []).filter((item) => item?.status === 'error')
  if (!failedFiles.length) return ''
  const details = failedFiles.slice(0, 3).map((item) => {
    const indexText = item.failedEditIndex ? `第 ${item.failedEditIndex} 个编辑块` : '编辑块'
    const error = String(item.error || '预览失败').replace(/[。；\s]+$/g, '')
    if (item.failedEditIndex && error.includes(indexText)) {
      return `${item.path || '未知文件'}: ${error}`
    }
    return `${item.path || '未知文件'} ${indexText}: ${error}`
  })
  const suffix = failedFiles.length > details.length ? `；另有 ${failedFiles.length - details.length} 个文件失败` : ''
  return `编辑预览失败：${details.join('；')}${suffix}。请根据失败原因重新生成严格匹配当前文件原文的编辑。`
}

function wildcardToRegExp(pattern) {
  const raw = String(pattern || '').trim()
  if (!raw) return null
  const escaped = raw.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  return new RegExp(escaped, 'i')
}

function clipText(text, maxChars = 12000) {
  const raw = String(text || '')
  if (raw.length <= maxChars) return { text: raw, truncated: false }
  return { text: raw.slice(0, maxChars), truncated: true }
}

const WORKSPACE_TOOLS = [
  {
    name: 'workspace_list_files',
    description: '列出当前本地项目内的文件，可按路径前缀或通配模式过滤。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '可选的项目相对路径前缀。' },
        pattern: { type: 'string', description: '可选通配模式，例如 *.py 或 docs/*.md。' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
      },
    },
  },
  {
    name: 'workspace_search',
    description: '在当前本地项目内搜索关键词，返回相关文件路径和预览。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        path: { type: 'string', description: '可选的项目相对路径前缀。' },
        limit: { type: 'integer', minimum: 1, maximum: 20 },
      },
      required: ['query'],
    },
  },
  {
    name: 'workspace_retrieve_context',
    description: '按问题检索并读取最相关的项目上下文片段。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 10 },
      },
      required: ['query'],
    },
  },
  {
    name: 'workspace_read_file',
    description: '读取当前项目内的 UTF-8 文本文件，可指定行范围。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        start_line: { type: 'integer', minimum: 1 },
        end_line: { type: 'integer', minimum: 1 },
      },
      required: ['path'],
    },
  },
  {
    name: 'workspace_propose_edit',
    description: '提交结构化编辑建议，只生成本地 diff 预览，不写入文件。新建文件时 path 使用项目相对路径、search 留空、replace 填完整文件内容；修改已有文件时 search 必须唯一匹配原文。',
    inputSchema: {
      type: 'object',
      properties: {
        summary: { type: 'string' },
        edits: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              search: { type: 'string', description: '已有文件必须填写唯一匹配的原文；新建文件留空。' },
              replace: { type: 'string', description: '替换后的文本；新建文件时为完整文件内容。' },
            },
            required: ['path', 'search', 'replace'],
          },
        },
      },
      required: ['edits'],
    },
  },
]

function createWorkspaceMcpServer({
  getProjectRoot,
  getWorkspaceEntries,
  readProjectFile,
  searchProject,
  previewEditPlan,
} = {}) {
  function ensureOpenProject() {
    if (!getProjectRoot?.()) {
      throw new Error('尚未打开项目目录')
    }
  }

  function listTools() {
    return { tools: WORKSPACE_TOOLS.map((tool) => ({ ...tool, inputSchema: { ...tool.inputSchema } })) }
  }

  async function listFiles(args = {}) {
    ensureOpenProject()
    const prefix = normalizeProjectPath(args.path)
    const matcher = wildcardToRegExp(args.pattern)
    const limit = clampInteger(args.limit, 100, 1, 200)
    const entries = (getWorkspaceEntries?.() || [])
      .filter((entry) => entry?.kind === 'file')
      .map((entry) => ({
        path: normalizeProjectPath(entry.path),
        language: entry.language || 'plaintext',
        size: entry.size || 0,
        lines: entry.lines || 0,
      }))
      .filter((entry) => !prefix || entry.path.startsWith(prefix))
      .filter((entry) => !matcher || matcher.test(entry.path))
      .slice(0, limit)
    return {
      content: toolText(JSON.stringify({ files: entries }, null, 2)),
      structuredContent: { files: entries },
    }
  }

  async function search(args = {}) {
    ensureOpenProject()
    const query = String(args.query || '').trim()
    if (!query) throw new Error('query 不能为空')
    const pathPrefix = normalizeProjectPath(args.path)
    const limit = clampInteger(args.limit, 8, 1, 20)
    const hits = (await searchProject(query, limit * 2))
      .filter((hit) => !pathPrefix || normalizeProjectPath(hit.path).startsWith(pathPrefix))
      .slice(0, limit)
      .map((hit) => ({
        path: normalizeProjectPath(hit.path),
        score: hit.score || 0,
        preview: hit.preview || '',
      }))
    return {
      content: toolText(JSON.stringify({ query, hits }, null, 2)),
      structuredContent: { query, hits },
    }
  }

  async function readFile(args = {}) {
    ensureOpenProject()
    const projectPath = normalizeProjectPath(args.path)
    if (!projectPath) throw new Error('path 不能为空')
    const loaded = await readProjectFile(projectPath)
    const lines = String(loaded.content || '').split(/\r?\n/)
    const startLine = clampInteger(args.start_line, 1, 1, Math.max(lines.length, 1))
    const endLine = clampInteger(args.end_line, lines.length, startLine, Math.max(lines.length, startLine))
    const selected = lines.slice(startLine - 1, endLine).join('\n')
    const clipped = clipText(selected)
    const payload = {
      path: loaded.path || projectPath,
      language: loaded.language || 'plaintext',
      content: clipped.text,
      start_line: startLine,
      end_line: endLine,
      total_lines: lines.length,
      truncated: clipped.truncated,
    }
    return {
      content: toolText(JSON.stringify(payload, null, 2)),
      structuredContent: payload,
    }
  }

  async function retrieveContext(args = {}) {
    ensureOpenProject()
    const query = String(args.query || '').trim()
    if (!query) throw new Error('query 不能为空')
    const limit = clampInteger(args.limit, 5, 1, 10)
    const hits = await searchProject(query, limit)
    const snippets = []
    for (const hit of hits.slice(0, limit)) {
      try {
        const loaded = await readProjectFile(hit.path)
        const clipped = clipText(loaded.content, 3000)
        snippets.push({
          path: loaded.path,
          language: loaded.language || 'plaintext',
          content: clipped.text,
          truncated: clipped.truncated,
          score: hit.score || 0,
          preview: hit.preview || '',
        })
      } catch (err) {
        snippets.push({
          path: normalizeProjectPath(hit.path),
          error: err?.message || '读取失败',
        })
      }
    }
    return {
      content: toolText(JSON.stringify({ query, snippets }, null, 2)),
      structuredContent: { query, snippets },
    }
  }

  async function proposeEdit(args = {}) {
    ensureOpenProject()
    const edits = Array.isArray(args.edits) ? args.edits : []
    if (!edits.length) throw new Error('edits 不能为空')
    const normalizedEdits = edits.map((item) => ({
      path: normalizeProjectPath(item?.path),
      search: String(item?.search || ''),
      replace: String(item?.replace || ''),
    }))
    if (normalizedEdits.some((item) => !item.path)) {
      throw new Error('编辑项 path 不能为空')
    }
    const preview = await previewEditPlan(normalizedEdits)
    const previewError = summarizePreviewError(preview)
    const payload = {
      summary: String(args.summary || '').trim(),
      edits: normalizedEdits,
      preview,
    }
    if (previewError) {
      payload.error = previewError
      payload.retryable = true
    }
    return {
      ...(previewError ? { isError: true } : {}),
      content: toolText(JSON.stringify(payload, null, 2)),
      structuredContent: payload,
    }
  }

  async function callTool(name, args = {}) {
    try {
      if (name === 'workspace_list_files') return await listFiles(args)
      if (name === 'workspace_search') return await search(args)
      if (name === 'workspace_retrieve_context') return await retrieveContext(args)
      if (name === 'workspace_read_file') return await readFile(args)
      if (name === 'workspace_propose_edit') return await proposeEdit(args)
      throw new Error(`未知工具: ${name}`)
    } catch (err) {
      return createError(err?.message || '工具调用失败')
    }
  }

  return {
    listTools,
    callTool,
  }
}

module.exports = {
  WORKSPACE_TOOLS,
  createWorkspaceMcpServer,
  normalizeProjectPath,
}
