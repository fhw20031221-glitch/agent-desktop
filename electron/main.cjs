const { app, BrowserWindow, dialog, ipcMain, safeStorage } = require('electron')
const fs = require('fs/promises')
const path = require('path')
const { Agent } = require('undici')
const {
  applyBlocksToContent,
  createUnifiedDiff,
  decodeUtf8Strict,
  groupEditsByPath,
  hashBuffer,
} = require('./workspace-edit.cjs')

const APP_ROOT = path.resolve(__dirname, '..')
const DIST_INDEX = path.join(APP_ROOT, 'dist', 'index.html')
const USE_DIST = process.env.AGENT_DESKTOP_USE_DIST === '1' || app.isPackaged
const IS_DEV = !USE_DIST
const DEFAULT_SERVER_CONFIG = {
  baseUrl: 'https://localhost:8443',
  allowInsecureTls: false,
}

const IGNORE_DIRS = new Set([
  '.git', '.svn', '.hg', 'node_modules', '__pycache__', '.venv', 'venv',
  '.idea', '.vscode', '.vs', '.settings', '.gradle', 'build', 'dist',
  '.tox', '.mypy_cache', '.pytest_cache', '.eggs', '.next', '.nuxt', 'target', 'out', 'bin', 'obj',
])

const IGNORE_FILES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini'])

const EXT_LANG_MAP = {
  '.py': 'python', '.pyw': 'python',
  '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
  '.ts': 'typescript', '.tsx': 'typescript',
  '.jsx': 'javascript',
  '.kt': 'kotlin', '.kts': 'kotlin',
  '.java': 'java',
  '.c': 'c', '.h': 'c',
  '.cpp': 'cpp', '.hpp': 'cpp', '.cc': 'cpp',
  '.go': 'go',
  '.rs': 'rust',
  '.rb': 'ruby',
  '.php': 'php',
  '.json': 'json',
  '.md': 'markdown', '.markdown': 'markdown',
  '.html': 'html', '.htm': 'html',
  '.css': 'css', '.scss': 'css', '.less': 'css',
  '.xml': 'xml',
  '.yaml': 'yaml', '.yml': 'yaml',
  '.toml': 'toml',
  '.gradle': 'gradle',
  '.properties': 'ini',
  '.pro': 'plaintext',
  '.sh': 'shell', '.bash': 'shell',
  '.bat': 'bat', '.cmd': 'bat',
  '.sql': 'sql',
  '.txt': 'plaintext',
  '.cfg': 'ini', '.ini': 'ini', '.conf': 'ini',
  '.gitignore': 'plaintext',
  '.env': 'plaintext',
}

const SPECIAL_FILE_LANG_MAP = {
  dockerfile: 'dockerfile',
  makefile: 'plaintext',
  jenkinsfile: 'groovy',
  procfile: 'plaintext',
  gemfile: 'ruby',
  rakefile: 'ruby',
  podfile: 'ruby',
  gradlew: 'shell',
  'gradlew.bat': 'bat',
  '.editorconfig': 'ini',
  '.gitattributes': 'plaintext',
  '.gitmodules': 'ini',
  '.npmrc': 'ini',
  '.prettierrc': 'json',
  '.prettierrc.json': 'json',
  '.eslintrc': 'json',
  '.eslintrc.json': 'json',
  '.yarnrc': 'ini',
  '.yarnrc.yml': 'yaml',
}

let mainWindow = null
let currentProjectRoot = ''
let currentWorkspaceEntries = []
let currentProjectName = ''
let accessToken = ''
const streamControllers = new Map()

function userDataPath(filename) {
  return path.join(app.getPath('userData'), filename)
}

function normalizeProjectPath(projectPath) {
  return String(projectPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

function detectLanguage(filename) {
  const name = String(filename || '').toLowerCase()
  const baseName = name.split('/').pop()
  if (SPECIAL_FILE_LANG_MAP[baseName]) return SPECIAL_FILE_LANG_MAP[baseName]
  if (baseName.startsWith('.env')) return 'plaintext'
  if (['readme', 'license', 'notice', 'changelog'].includes(baseName)) return 'markdown'
  const ext = `.${name.split('.').pop()}`
  return EXT_LANG_MAP[ext] || 'plaintext'
}

function isSpecialFile(name) {
  const lower = String(name || '').toLowerCase()
  return Boolean(
    SPECIAL_FILE_LANG_MAP[lower]
    || lower.startsWith('.env')
    || ['readme', 'license', 'notice', 'changelog'].includes(lower)
  )
}

function shouldIgnore(name, kind) {
  if (kind === 'directory') {
    if (IGNORE_DIRS.has(name)) return true
    return name.endsWith('.egg-info')
  }
  if (IGNORE_FILES.has(name)) return true
  if (isSpecialFile(name)) return false
  return false
}

function countLines(text) {
  if (!text) return 0
  return text.split(/\r?\n/).length
}

async function safeReadJson(filePath, fallbackValue) {
  try {
    const raw = await fs.readFile(filePath, 'utf8')
    return JSON.parse(raw)
  } catch {
    return fallbackValue
  }
}

async function writeJson(filePath, payload) {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, JSON.stringify(payload, null, 2), 'utf8')
}

async function getServerConfig() {
  const configPath = userDataPath('config.json')
  return {
    ...DEFAULT_SERVER_CONFIG,
    ...(await safeReadJson(configPath, {})),
  }
}

async function saveServerConfig(payload) {
  const next = {
    baseUrl: String(payload?.baseUrl || DEFAULT_SERVER_CONFIG.baseUrl).trim() || DEFAULT_SERVER_CONFIG.baseUrl,
    allowInsecureTls: Boolean(payload?.allowInsecureTls),
  }
  await writeJson(userDataPath('config.json'), next)
  return next
}

async function loadRefreshToken() {
  const sessionPath = userDataPath('session.json')
  const payload = await safeReadJson(sessionPath, {})
  const encrypted = String(payload.refreshToken || '')
  if (!encrypted) return ''
  if (!safeStorage.isEncryptionAvailable()) return ''
  try {
    return safeStorage.decryptString(Buffer.from(encrypted, 'base64'))
  } catch {
    return ''
  }
}

async function saveRefreshToken(refreshToken) {
  if (!refreshToken || !safeStorage.isEncryptionAvailable()) return
  const encrypted = safeStorage.encryptString(refreshToken).toString('base64')
  await writeJson(userDataPath('session.json'), { refreshToken: encrypted })
}

async function clearRefreshToken() {
  await writeJson(userDataPath('session.json'), {})
}

function getFetchDispatcher(allowInsecureTls) {
  return new Agent({
    connect: {
      rejectUnauthorized: !allowInsecureTls,
    },
  })
}

async function performJsonRequest(endpoint, { method = 'GET', body, auth = false } = {}) {
  const config = await getServerConfig()
  const dispatcher = getFetchDispatcher(config.allowInsecureTls)
  const doFetch = async () => {
    const headers = { 'Content-Type': 'application/json' }
    if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`
    return fetch(`${config.baseUrl}${endpoint}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      dispatcher,
    })
  }

  let response = await doFetch()
  if (auth && response.status === 401) {
    const refreshed = await refreshAccessToken().catch(() => null)
    if (refreshed?.access_token) {
      response = await doFetch()
    }
  }
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(data.detail || data.error || `请求失败: ${response.status}`)
  }
  return data
}

async function refreshAccessToken() {
  const refreshToken = await loadRefreshToken()
  if (!refreshToken) return null
  const payload = await performJsonRequest('/auth/refresh', {
    method: 'POST',
    body: { refresh_token: refreshToken },
  })
  accessToken = payload.access_token || ''
  if (payload.refresh_token) {
    await saveRefreshToken(payload.refresh_token)
  }
  return payload
}

async function ensureAuthorized() {
  if (accessToken) return true
  const payload = await refreshAccessToken()
  return Boolean(payload?.access_token)
}

function ensureInsideProjectRoot(projectPath) {
  if (!currentProjectRoot) {
    throw new Error('尚未打开项目目录')
  }
  const normalized = normalizeProjectPath(projectPath)
  if (!normalized) throw new Error('文件路径不能为空')
  const resolved = path.resolve(currentProjectRoot, normalized)
  const relative = path.relative(currentProjectRoot, resolved)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('非法文件路径')
  }
  return { normalized, resolved }
}

async function scanProjectDirectory(projectRoot, relativeBase = '') {
  const absDir = relativeBase ? path.join(projectRoot, relativeBase) : projectRoot
  const dirents = await fs.readdir(absDir, { withFileTypes: true })
  const ordered = dirents
    .filter((entry) => !entry.isSymbolicLink())
    .sort((left, right) => {
      const leftIsDir = left.isDirectory()
      const rightIsDir = right.isDirectory()
      if (leftIsDir !== rightIsDir) return leftIsDir ? -1 : 1
      return left.name.localeCompare(right.name, 'zh-CN')
    })

  const entries = []
  let fileCount = 0
  let activeFile = ''

  for (const entry of ordered) {
    const kind = entry.isDirectory() ? 'directory' : 'file'
    if (shouldIgnore(entry.name, kind)) continue
    const relativePath = relativeBase ? `${relativeBase}/${entry.name}` : entry.name
    const absolutePath = path.join(absDir, entry.name)

    if (entry.isDirectory()) {
      entries.push({ path: relativePath, kind: 'dir' })
      const child = await scanProjectDirectory(projectRoot, relativePath)
      entries.push(...child.entries)
      fileCount += child.fileCount
      if (!activeFile && child.activeFile) activeFile = child.activeFile
      continue
    }

    if (!entry.isFile()) continue
    const stats = await fs.stat(absolutePath)
    entries.push({
      path: relativePath,
      kind: 'file',
      language: detectLanguage(relativePath),
      size: stats.size,
      lines: 0,
      has_content: false,
      summary: '',
    })
    fileCount += 1
    if (!activeFile) activeFile = relativePath
  }

  return { entries, fileCount, activeFile }
}

function updateWorkspaceEntry(projectPath, patch = {}) {
  const normalized = normalizeProjectPath(projectPath)
  const entry = currentWorkspaceEntries.find((item) => normalizeProjectPath(item.path) === normalized)
  if (!entry) return
  Object.assign(entry, patch)
}

async function loadUtf8ProjectFile(projectPath) {
  const { normalized, resolved } = ensureInsideProjectRoot(projectPath)
  const stats = await fs.stat(resolved)
  if (!stats.isFile()) {
    throw new Error('目标不是普通文件')
  }
  const buffer = await fs.readFile(resolved)
  const content = decodeUtf8Strict(buffer)
  return {
    normalized,
    resolved,
    stats,
    buffer,
    content,
  }
}

async function previewEditPlan(edits = []) {
  const grouped = groupEditsByPath(edits)
  const files = []

  for (const [projectPath, blocks] of grouped.entries()) {
    try {
      const loaded = await loadUtf8ProjectFile(projectPath)
      const applied = applyBlocksToContent(loaded.content, blocks)
      if (!applied.ok) {
        files.push({
          path: projectPath,
          status: 'error',
          error: applied.error,
          before: loaded.content,
          after: loaded.content,
          baseHash: hashBuffer(loaded.buffer),
          diffText: '',
        })
        continue
      }

      const changed = applied.before !== applied.after
      files.push({
        path: projectPath,
        status: changed ? 'ready' : 'unchanged',
        error: '',
        before: applied.before,
        after: applied.after,
        baseHash: hashBuffer(loaded.buffer),
        diffText: changed ? createUnifiedDiff(projectPath, applied.before, applied.after) : '',
      })
    } catch (err) {
      files.push({
        path: projectPath,
        status: 'error',
        error: err.message || '生成预览失败',
        before: '',
        after: '',
        baseHash: '',
        diffText: '',
      })
    }
  }

  return {
    files,
    readyCount: files.filter((item) => item.status === 'ready').length,
    errorCount: files.filter((item) => item.status === 'error').length,
  }
}

async function applyEditPlan(edits = [], baseHashes = {}) {
  const grouped = groupEditsByPath(edits)
  const updatedFiles = []
  const errors = []

  for (const [projectPath, blocks] of grouped.entries()) {
    try {
      const loaded = await loadUtf8ProjectFile(projectPath)
      const currentHash = hashBuffer(loaded.buffer)
      const expectedHash = String(baseHashes?.[projectPath] || '')
      if (!expectedHash) {
        errors.push(`${projectPath}: 缺少 baseHash，无法确认文件是否已变化。`)
        continue
      }
      if (currentHash !== expectedHash) {
        errors.push(`${projectPath}: 文件已变化，请重新生成预览后再应用。`)
        continue
      }

      const applied = applyBlocksToContent(loaded.content, blocks)
      if (!applied.ok) {
        errors.push(`${projectPath}: ${applied.error}`)
        continue
      }
      if (applied.before === applied.after) {
        continue
      }

      await fs.writeFile(loaded.resolved, applied.after, 'utf8')
      const size = Buffer.byteLength(applied.after, 'utf8')
      const language = detectLanguage(projectPath)
      const lines = countLines(applied.after)
      updateWorkspaceEntry(projectPath, {
        kind: 'file',
        language,
        size,
        lines,
        has_content: true,
        summary: '',
      })
      updatedFiles.push({
        path: projectPath,
        language,
        content: applied.after,
        lines,
        size,
        summary: '',
      })
    } catch (err) {
      errors.push(`${projectPath}: ${err.message || '应用修改失败'}`)
    }
  }

  return {
    updatedFiles,
    errors,
  }
}

async function searchProject(query, limit = 8) {
  const terms = String(query || '')
    .toLowerCase()
    .match(/[a-zA-Z_][a-zA-Z0-9_./-]{1,}/g) || []
  const uniqueTerms = [...new Set(terms)].slice(0, 6)
  if (!currentProjectRoot || uniqueTerms.length === 0) return []

  const fileEntries = currentWorkspaceEntries.filter((entry) => entry.kind === 'file').slice(0, 500)
  const hits = []
  for (const entry of fileEntries) {
    const relativePath = entry.path
    const pathScore = uniqueTerms.reduce((score, term) => score + (relativePath.toLowerCase().includes(term) ? 4 : 0), 0)
    let contentScore = 0
    let preview = ''
    if (pathScore > 0 || hits.length < limit) {
      const { resolved } = ensureInsideProjectRoot(relativePath)
      try {
        const content = await fs.readFile(resolved, 'utf8')
        const lowered = content.toLowerCase()
        contentScore = uniqueTerms.reduce((score, term) => score + (lowered.includes(term) ? 2 : 0), 0)
        if (contentScore > 0) {
          const firstTerm = uniqueTerms.find((term) => lowered.includes(term)) || ''
          const index = lowered.indexOf(firstTerm)
          preview = content.slice(Math.max(0, index - 40), Math.max(0, index - 40) + 140).replace(/\s+/g, ' ').trim()
        }
      } catch {
        contentScore = 0
      }
    }
    const score = pathScore + contentScore
    if (score > 0) {
      hits.push({ path: relativePath, score, preview })
    }
  }

  return hits.sort((left, right) => right.score - left.score).slice(0, limit)
}

async function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1600,
    height: 980,
    minWidth: 1180,
    minHeight: 720,
    backgroundColor: '#1e1e1e',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  if (IS_DEV) {
    await mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL || 'http://127.0.0.1:5173/')
  } else {
    await mainWindow.loadFile(DIST_INDEX)
  }
}

ipcMain.handle('settings:getServerConfig', async () => getServerConfig())
ipcMain.handle('settings:saveServerConfig', async (_event, payload) => saveServerConfig(payload))

ipcMain.handle('workspace:openProject', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择项目根目录',
    properties: ['openDirectory'],
  })
  if (result.canceled || !result.filePaths?.[0]) return null

  currentProjectRoot = path.resolve(result.filePaths[0])
  currentProjectName = path.basename(currentProjectRoot)
  const scanned = await scanProjectDirectory(currentProjectRoot)
  currentWorkspaceEntries = scanned.entries
  return {
    projectRoot: currentProjectRoot,
    projectName: currentProjectName,
    entries: scanned.entries,
    fileCount: scanned.fileCount,
    activeFile: scanned.activeFile,
  }
})

ipcMain.handle('workspace:readProjectFile', async (_event, projectPath) => {
  const { normalized, resolved } = ensureInsideProjectRoot(projectPath)
  const stats = await fs.stat(resolved)
  const content = await fs.readFile(resolved, 'utf8')
  return {
    path: normalized,
    language: detectLanguage(normalized),
    content,
    lines: countLines(content),
    size: stats.size,
    summary: '',
  }
})

ipcMain.handle('workspace:searchProject', async (_event, { query, limit }) => searchProject(query, limit))
ipcMain.handle('workspace:previewEditPlan', async (_event, payload) => previewEditPlan(payload?.edits || []))
ipcMain.handle('workspace:applyEditPlan', async (_event, payload) => applyEditPlan(payload?.edits || [], payload?.baseHashes || {}))

ipcMain.handle('auth:bootstrap', async () => {
  try {
    const payload = await refreshAccessToken()
    return payload || null
  } catch {
    accessToken = ''
    return null
  }
})

ipcMain.handle('auth:register', async (_event, payload) => {
  const result = await performJsonRequest('/auth/register', { method: 'POST', body: payload })
  accessToken = result.access_token || ''
  if (result.refresh_token) await saveRefreshToken(result.refresh_token)
  return result
})

ipcMain.handle('auth:login', async (_event, payload) => {
  const result = await performJsonRequest('/auth/login', { method: 'POST', body: payload })
  accessToken = result.access_token || ''
  if (result.refresh_token) await saveRefreshToken(result.refresh_token)
  return result
})

ipcMain.handle('auth:logout', async () => {
  const refreshToken = await loadRefreshToken()
  try {
    if (refreshToken) {
      await performJsonRequest('/auth/logout', { method: 'POST', body: { refresh_token: refreshToken } })
    }
  } catch {
    // ignore logout failure
  }
  accessToken = ''
  await clearRefreshToken()
  return { status: 'ok' }
})

ipcMain.handle('chat:createSession', async (_event, payload) => {
  await ensureAuthorized()
  return performJsonRequest('/chat/sessions', { method: 'POST', body: payload, auth: true })
})

ipcMain.handle('chat:listSessions', async () => {
  await ensureAuthorized()
  return performJsonRequest('/chat/sessions', { auth: true })
})

ipcMain.handle('chat:getMessages', async (_event, sessionId) => {
  await ensureAuthorized()
  return performJsonRequest(`/chat/sessions/${sessionId}/messages`, { auth: true })
})

ipcMain.handle('chat:getQuota', async () => {
  await ensureAuthorized()
  return performJsonRequest('/quota/me', { auth: true })
})

ipcMain.handle('chat:startAskStream', async (_event, { streamId, sessionId, payload }) => {
  const authorized = await ensureAuthorized()
  if (!authorized) {
    return { ok: false, error: '未登录或会话已失效' }
  }

  const config = await getServerConfig()
  const controller = new AbortController()
  streamControllers.set(streamId, controller)

  const sendToRenderer = (data) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(`chat:stream:${streamId}`, data)
    }
  }

  ;(async () => {
    try {
      const response = await fetch(`${config.baseUrl}/chat/sessions/${sessionId}/ask/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(payload),
        dispatcher: getFetchDispatcher(config.allowInsecureTls),
        signal: controller.signal,
      })

      if (response.status === 401) {
        const refreshed = await refreshAccessToken().catch(() => null)
        if (refreshed?.access_token) {
          const retryResponse = await fetch(`${config.baseUrl}/chat/sessions/${sessionId}/ask/stream`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${accessToken}`,
            },
            body: JSON.stringify(payload),
            dispatcher: getFetchDispatcher(config.allowInsecureTls),
            signal: controller.signal,
          })
          if (!retryResponse.ok) {
            const retryText = await retryResponse.text()
            sendToRenderer({ type: 'error', message: retryText || `请求失败: ${retryResponse.status}` })
            return
          }
          return await consumeStream(retryResponse, sendToRenderer)
        }
      }

      if (!response.ok) {
        const text = await response.text()
        sendToRenderer({ type: 'error', message: text || `请求失败: ${response.status}` })
        return
      }

      await consumeStream(response, sendToRenderer)
    } catch (err) {
      if (err.name !== 'AbortError') {
        sendToRenderer({ type: 'error', message: err.message })
      }
    } finally {
      streamControllers.delete(streamId)
    }
  })()

  return { ok: true }
})

ipcMain.handle('chat:abortAskStream', async (_event, { streamId }) => {
  const controller = streamControllers.get(streamId)
  if (controller) controller.abort()
  streamControllers.delete(streamId)
  return { status: 'ok' }
})

app.whenReady().then(createMainWindow)

app.on('window-all-closed', () => {
  app.quit()
})

async function consumeStream(response, sendToRenderer) {
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue
      const dataStr = line.slice(6).trim()
      if (dataStr === '[DONE]') {
        sendToRenderer({ type: 'done' })
        return
      }
      try {
        sendToRenderer(JSON.parse(dataStr))
      } catch {
        // ignore malformed sse chunks
      }
    }
  }
  sendToRenderer({ type: 'done' })
}
