const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { TextDecoder } = require('node:util')

const { createWorkspaceMcpServer } = require('../electron/workspace-mcp.cjs')
const { applyBlocksToContent, createUnifiedDiff, groupEditsByPath, hashText, NEW_FILE_BASE_HASH } = require('../electron/workspace-edit.cjs')

const GOOGLE_PROXY_ROOT = 'E:\\codes\\google-ai-proxy'

function normalizeProjectPath(projectPath) {
  return String(projectPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

async function collectEntries(root, relativeBase = '') {
  const absolute = relativeBase ? path.join(root, relativeBase) : root
  const dirents = await fs.readdir(absolute, { withFileTypes: true })
  const entries = []
  for (const dirent of dirents) {
    if (dirent.name === '.git' || dirent.name === '__pycache__') continue
    const relativePath = relativeBase ? `${relativeBase}/${dirent.name}` : dirent.name
    if (dirent.isDirectory()) {
      entries.push({ path: relativePath, kind: 'dir' })
      entries.push(...await collectEntries(root, relativePath))
    } else if (dirent.isFile()) {
      const stats = await fs.stat(path.join(root, relativePath))
      entries.push({ path: relativePath, kind: 'file', language: detectLanguage(relativePath), size: stats.size })
    }
  }
  return entries
}

function detectLanguage(projectPath) {
  const ext = path.extname(projectPath).toLowerCase()
  if (ext === '.py') return 'python'
  if (ext === '.md') return 'markdown'
  if (ext === '.yml' || ext === '.yaml') return 'yaml'
  return 'plaintext'
}

function ensureInside(root, projectPath) {
  const normalized = normalizeProjectPath(projectPath)
  const resolved = path.resolve(root, normalized)
  const relative = path.relative(root, resolved)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('非法文件路径')
  }
  return { normalized, resolved }
}

async function createServer(root) {
  const entries = await collectEntries(root)

  async function readProjectFile(projectPath) {
    const { normalized, resolved } = ensureInside(root, projectPath)
    const buffer = await fs.readFile(resolved)
    if (buffer.includes(0)) {
      throw new Error('检测到二进制内容，当前仅支持 UTF-8 文本文件')
    }
    let content = ''
    try {
      content = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
    } catch {
      throw new Error('文件不是有效的 UTF-8 文本')
    }
    return {
      path: normalized,
      language: detectLanguage(normalized),
      content,
      lines: content.split(/\r?\n/).length,
      size: buffer.length,
    }
  }

  async function searchProject(query, limit = 8) {
    const rawTerms = String(query || '').toLowerCase().match(/[a-zA-Z_][a-zA-Z0-9_./-]{1,}|[\u4e00-\u9fff]{2,}/g) || []
    const terms = []
    for (const term of rawTerms) {
      terms.push(term)
      if (/^[\u4e00-\u9fff]+$/.test(term) && term.length > 2) {
        for (let index = 0; index < term.length - 1; index += 2) {
          terms.push(term.slice(index, index + 2))
        }
      }
    }
    const hits = []
    for (const entry of entries.filter((item) => item.kind === 'file')) {
      const loweredPath = entry.path.toLowerCase()
      let score = terms.reduce((total, term) => total + (loweredPath.includes(term.toLowerCase()) ? 4 : 0), 0)
      let preview = ''
      try {
        const loaded = await readProjectFile(entry.path)
        const lowered = loaded.content.toLowerCase()
        for (const term of terms) {
          const normalizedTerm = term.toLowerCase()
          if (lowered.includes(normalizedTerm)) {
            score += 2
            const index = lowered.indexOf(normalizedTerm)
            preview ||= loaded.content.slice(Math.max(0, index - 40), index + 100).replace(/\s+/g, ' ').trim()
          }
        }
      } catch {
        score = 0
      }
      if (score > 0) hits.push({ path: entry.path, score, preview })
    }
    return hits.sort((left, right) => right.score - left.score).slice(0, limit)
  }

  async function loadMaybeProjectFile(projectPath) {
    const { normalized, resolved } = ensureInside(root, projectPath)
    try {
      const stats = await fs.stat(resolved)
      if (!stats.isFile()) {
        throw new Error('目标不是普通文件')
      }
      const loaded = await readProjectFile(normalized)
      return { ...loaded, exists: true }
    } catch (err) {
      if (err?.code === 'ENOENT') {
        return {
          path: normalized,
          language: detectLanguage(normalized),
          content: '',
          lines: 0,
          size: 0,
          exists: false,
        }
      }
      throw err
    }
  }

  async function previewEditPlan(edits = []) {
    const files = []
    for (const [projectPath, blocks] of groupEditsByPath(edits)) {
      const loaded = await loadMaybeProjectFile(projectPath)
      const applied = applyBlocksToContent(loaded.content, blocks, { fileExists: loaded.exists })
      const failedEditIndex = Number.isInteger(applied.failedIndex) ? applied.failedIndex + 1 : null
      const changed = applied.ok && applied.before !== applied.after
      files.push({
        path: projectPath,
        status: applied.ok ? changed ? 'ready' : 'unchanged' : 'error',
        error: applied.error
          ? failedEditIndex
            ? `第 ${failedEditIndex} 个编辑块失败：${applied.error}`
            : applied.error
          : '',
        failedEditIndex,
        before: applied.before,
        after: applied.after,
        baseHash: loaded.exists ? hashText(loaded.content) : NEW_FILE_BASE_HASH,
        diffText: changed ? createUnifiedDiff(projectPath, applied.before, applied.after) : '',
        existsBefore: loaded.exists,
      })
    }
    return {
      files,
      readyCount: files.filter((item) => item.status === 'ready').length,
      errorCount: files.filter((item) => item.status === 'error').length,
    }
  }

  return createWorkspaceMcpServer({
    getProjectRoot: () => root,
    getWorkspaceEntries: () => entries,
    readProjectFile,
    searchProject,
    previewEditPlan,
  })
}

test('workspace_search 命中 google-ai-proxy 的 VALID_ASPECT_RATIOS', async () => {
  const server = await createServer(GOOGLE_PROXY_ROOT)
  const result = await server.callTool('workspace_search', { query: 'VALID_ASPECT_RATIOS', limit: 5 })

  assert.equal(result.isError, undefined)
  assert.ok(result.structuredContent.hits.some((item) => item.path === 'app/main.py'))
})

test('workspace_read_file 读取入口和三个图像路由', async () => {
  const server = await createServer(GOOGLE_PROXY_ROOT)
  const result = await server.callTool('workspace_read_file', { path: 'app/main.py' })
  const content = result.structuredContent.content

  assert.match(content, /FastAPI/)
  assert.match(content, /auth_middleware/)
  assert.match(content, /\/api\/image\/generate/)
  assert.match(content, /\/api\/image\/edit/)
  assert.match(content, /\/api\/image\/compose/)
})

test('workspace_retrieve_context 检索证件照换装相关上下文', async () => {
  const server = await createServer(GOOGLE_PROXY_ROOT)
  const result = await server.callTool('workspace_retrieve_context', { query: '证件照换装接口如何工作', limit: 5 })
  const paths = result.structuredContent.snippets.map((item) => item.path)

  assert.ok(paths.includes('app/main.py'))
  assert.ok(paths.includes('README.md') || paths.includes('docs/API_DOC.md'))
})

test('workspace_read_file 拒绝非法路径且不泄露绝对路径', async () => {
  const server = await createServer(GOOGLE_PROXY_ROOT)
  const result = await server.callTool('workspace_read_file', { path: '../README.md' })

  assert.equal(result.isError, true)
  assert.match(result.structuredContent.error, /非法文件路径/)
  assert.doesNotMatch(result.structuredContent.error, /E:\\/)
})

test('workspace_read_file 拒绝二进制和非 UTF-8 文件', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-desktop-mcp-encoding-'))
  await fs.writeFile(path.join(tempRoot, 'binary.bin'), Buffer.from([0x41, 0x00, 0x42]))
  await fs.writeFile(path.join(tempRoot, 'gbk.txt'), Buffer.from([0xc4, 0xe3, 0xba, 0xc3]))
  const server = await createServer(tempRoot)

  const binaryResult = await server.callTool('workspace_read_file', { path: 'binary.bin' })
  const invalidUtf8Result = await server.callTool('workspace_read_file', { path: 'gbk.txt' })

  assert.equal(binaryResult.isError, true)
  assert.match(binaryResult.structuredContent.error, /二进制/)
  assert.doesNotMatch(binaryResult.structuredContent.error, /E:\\/)
  assert.equal(invalidUtf8Result.isError, true)
  assert.match(invalidUtf8Result.structuredContent.error, /UTF-8/)
  assert.doesNotMatch(invalidUtf8Result.structuredContent.error, /E:\\/)
})

test('workspace_propose_edit 只生成临时副本预览，不修改 google-ai-proxy 原仓库', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-desktop-mcp-'))
  await fs.cp(GOOGLE_PROXY_ROOT, tempRoot, { recursive: true, filter: (source) => !source.includes(`${path.sep}.git`) })
  const original = await fs.readFile(path.join(GOOGLE_PROXY_ROOT, 'app/main.py'), 'utf8')
  const server = await createServer(tempRoot)
  const normalizedOriginal = original.replace(/\r\n/g, '\n')
  const start = normalizedOriginal.indexOf('@app.post("/api/image/generate")')
  const end = normalizedOriginal.indexOf('\n\n    payload = {', start)
  const search = normalizedOriginal.slice(start, end)
  const replace = search.replace(
    'Invalid aspectRatio. Valid values:',
    'Invalid aspectRatio. Please use one of these values:',
  )

  const result = await server.callTool('workspace_propose_edit', {
    summary: '优化 aspectRatio 错误提示',
    edits: [{ path: 'app/main.py', search, replace }],
  })
  const afterOriginal = await fs.readFile(path.join(GOOGLE_PROXY_ROOT, 'app/main.py'), 'utf8')

  assert.equal(result.isError, undefined)
  assert.equal(result.structuredContent.preview.readyCount, 1)
  assert.match(result.structuredContent.preview.files[0].diffText, /Please use one of these values/)
  assert.equal(afterOriginal, original)
})

test('workspace_propose_edit 预览失败时返回可重试工具错误', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-desktop-mcp-preview-error-'))
  await fs.mkdir(path.join(tempRoot, 'app'), { recursive: true })
  await fs.writeFile(path.join(tempRoot, 'app/main.py'), 'alpha\nbeta\n', 'utf8')
  const server = await createServer(tempRoot)

  const result = await server.callTool('workspace_propose_edit', {
    summary: '测试失败编辑',
    edits: [
      { path: 'app/main.py', search: 'alpha', replace: 'alpha changed' },
      { path: 'app/main.py', search: '# model invented heading\nbeta', replace: 'beta changed' },
    ],
  })

  assert.equal(result.isError, true)
  assert.equal(result.structuredContent.retryable, true)
  assert.match(result.structuredContent.error, /编辑预览失败/)
  assert.equal(result.structuredContent.preview.errorCount, 1)
  assert.equal(result.structuredContent.preview.files[0].failedEditIndex, 2)
})

test('workspace_propose_edit 支持在空项目中新建 Java 文件', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-desktop-mcp-empty-'))
  const server = await createServer(tempRoot)

  const listResult = await server.callTool('workspace_list_files', { limit: 10 })
  const result = await server.callTool('workspace_propose_edit', {
    summary: '创建 HelloWorld',
    edits: [{
      path: 'HelloWorld.java',
      search: '',
      replace: 'public class HelloWorld {\n    public static void main(String[] args) {\n        System.out.println("Hello, World!");\n    }\n}\n',
    }],
  })

  assert.equal(listResult.isError, undefined)
  assert.deepEqual(listResult.structuredContent.files, [])
  assert.equal(result.isError, undefined)
  assert.equal(result.structuredContent.preview.readyCount, 1)
  assert.equal(result.structuredContent.preview.files[0].existsBefore, false)
  assert.equal(result.structuredContent.preview.files[0].baseHash, NEW_FILE_BASE_HASH)
  assert.match(result.structuredContent.preview.files[0].diffText, /\+public class HelloWorld/)
})
