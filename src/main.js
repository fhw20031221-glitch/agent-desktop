import Split from 'split.js'
import './style.css'

import { FileTree, buildTreeFromWorkspaceEntries, detectLanguage } from './components/file-tree.js'
import { CodeEditor } from './components/code-editor.js'
import { ChatPanel } from './components/chat-panel.js'
import { desktopDebug, desktopWorkspace } from './lib/desktop-api.js'
import {
  bootstrapAuth,
  createAdminModel,
  createChatSession,
  deleteAdminModel,
  getMyQuota,
  getServerConfig,
  getSessionMessages,
  listAdminModels,
  listAdminUsers,
  listChatSessions,
  listModels,
  loginUser,
  logoutUser,
  registerUser,
  setUserQuotaLimit,
  setUserRemainingQuota,
  startAgentTurnStream,
  updateAdminModel,
  updateUserStatus,
} from './server/client.js'
import {
  clearSessionState,
  getSessionState,
  setCurrentSessionId,
  setModels,
  setQuota,
  setSelectedModelKey,
  setServerConfig,
  setSessions,
  setUser,
} from './auth/session-store.js'
import { buildRepoMapText } from './workspace/repo-map.js'
import { runAgentLoop } from './workspace/agent-runner.js'

// 桌面端桥接 API：与 Electron preload 暴露的能力通信。
const workspaceApi = desktopWorkspace()
const debugApi = desktopDebug()

// 前端主状态：只保存“当前打开项目”的运行时信息，不持久化到磁盘。
const appState = {
  projectName: '',
  projectRoot: '',
  workspaceEntries: [],
}

const fileTree = new FileTree(document.getElementById('file-tree'))
const codeEditor = new CodeEditor(
  document.getElementById('editor-container'),
  document.getElementById('tab-list'),
)
const chatPanel = new ChatPanel({
  messages: document.getElementById('chat-messages'),
  input: document.getElementById('chat-input'),
  sendBtn: document.getElementById('send-btn'),
  clearBtn: document.getElementById('clear-chat-btn'),
  settingsBtn: document.getElementById('settings-btn'),
  settingsPanel: document.getElementById('settings-panel'),
  contextFiles: document.getElementById('context-files'),
  repoMapBtn: document.getElementById('repo-map-btn'),
  repoMapPanel: document.getElementById('repo-map-panel'),
  repoMapContent: document.getElementById('repo-map-content'),
  addActiveFileBtn: document.getElementById('add-active-file-btn'),
  clearContextFilesBtn: document.getElementById('clear-context-files-btn'),
  settingsMeta: document.getElementById('settings-meta'),
  modeAskBtn: document.getElementById('mode-ask-btn'),
  modeCodeBtn: document.getElementById('mode-code-btn'),
  modelSelect: document.getElementById('model-select'),
})

Split(['#panel-sidebar', '#panel-editor', '#panel-chat'], {
  sizes: [18, 50, 32],
  minSize: [180, 300, 260],
  gutterSize: 4,
  cursor: 'col-resize',
  onDrag: () => codeEditor.layout(),
  onDragEnd: () => codeEditor.layout(),
})

window.addEventListener('resize', () => codeEditor.layout())

const statusFileCount = document.getElementById('status-file-count')
const statusLanguage = document.getElementById('status-language')
const statusCursor = document.getElementById('status-cursor')
const projectNameEl = document.getElementById('project-name')
const authStatusEl = document.getElementById('auth-status')
const statusUserEl = document.getElementById('status-user')
const loginBtn = document.getElementById('login-btn')
const logoutBtn = document.getElementById('logout-btn')
const newSessionBtn = document.getElementById('new-session-btn')
const sessionSelect = document.getElementById('session-select')
const adminBtn = document.getElementById('admin-btn')
const authDialog = document.getElementById('auth-dialog')
const authUsername = document.getElementById('auth-username')
const authPassword = document.getElementById('auth-password')
const authEmail = document.getElementById('auth-email')
const authFeedback = document.getElementById('auth-feedback')
const tabLogin = document.getElementById('tab-login')
const tabRegister = document.getElementById('tab-register')
const emailGroup = document.getElementById('email-group')
const authSubmitBtn = document.getElementById('auth-submit-btn')
const themeToggleBtn = document.getElementById('theme-toggle-btn')
const settingsBtn = document.getElementById('settings-btn')
const settingsView = document.getElementById('settings-view')
const adminView = document.getElementById('admin-view')
const adminRefreshBtn = document.getElementById('admin-refresh-btn')
const adminFeedback = document.getElementById('admin-feedback')
const adminUsersTable = document.getElementById('admin-users-table')
const adminModelsTable = document.getElementById('admin-models-table')
const adminModelForm = document.getElementById('admin-model-form')
const adminModelKey = document.getElementById('admin-model-key')
const adminModelName = document.getElementById('admin-model-name')
const adminModelBaseUrl = document.getElementById('admin-model-base-url')
const adminModelUpstream = document.getElementById('admin-model-upstream')
const adminModelApiKeyEnv = document.getElementById('admin-model-api-key-env')
const adminModelMaxTokens = document.getElementById('admin-model-max-tokens')
const adminModelEnabled = document.getElementById('admin-model-enabled')
const adminModelDefault = document.getElementById('admin-model-default')

let isLoginMode = true
let isDarkMode = true

// 运行期控制变量：
// - fileOpenRequestId: 避免异步读文件回包乱序覆盖
// - activeStream / activeRunId: 用于取消当前生成
// - sessionRenderCache: 会话切换时保留聊天 UI 渲染状态
let fileOpenRequestId = 0
let activeStream = null
let activeStreamHandle = null
let activeRunId = ''
let activeEditPreview = null
const sessionRenderCache = new Map()
const sessionTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})

function abortActiveStream(message = '已停止生成。') {
  activeRunId = ''
  activeStream?.abort?.()
  activeStream = null
  if (activeStreamHandle) {
    activeStreamHandle.cancel?.(message)
    activeStreamHandle = null
  } else {
    chatPanel.cancelRunning(message)
  }
}

function normalizeProjectPath(projectPath) {
  return String(projectPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

function nextPreviewId() {
  return `preview-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function updateProjectHeader(projectName, projectRoot = '') {
  projectNameEl.textContent = projectName ? `📂 ${projectName}` : '未加载项目'
  projectNameEl.title = projectRoot || projectName || ''
}

function parseSessionTime(session) {
  const candidates = [
    session?.updated_at,
    session?.updatedAt,
    session?.last_message_at,
    session?.lastMessageAt,
    session?.created_at,
    session?.createdAt,
  ]
  for (const raw of candidates) {
    const parsed = Date.parse(String(raw || ''))
    if (Number.isFinite(parsed)) return parsed
  }
  return 0
}

// 统一清洗会话列表：去重 + 按最近活跃时间倒序，保证下拉框和默认选择一致。
function normalizeSessions(list) {
  const source = Array.isArray(list) ? list : []
  const seen = new Set()
  const sessions = []
  for (const item of source) {
    const id = String(item?.id || '').trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    sessions.push(item)
  }
  sessions.sort((a, b) => parseSessionTime(b) - parseSessionTime(a))
  return sessions
}

function formatSessionLabel(session, index) {
  const title = String(session?.title || '').trim() || `会话 ${index + 1}`
  const timestamp = parseSessionTime(session)
  if (!timestamp) return title
  return `${title} · ${sessionTimeFormatter.format(new Date(timestamp))}`
}

function renderSessionSelect(preferredSessionId = '') {
  if (!sessionSelect) return
  const { user, sessions, currentSessionId } = getSessionState()
  sessionSelect.innerHTML = ''
  if (!user) {
    const option = document.createElement('option')
    option.value = ''
    option.textContent = '未登录'
    sessionSelect.appendChild(option)
    sessionSelect.disabled = true
    sessionSelect.value = ''
    return
  }
  if (!sessions.length) {
    const option = document.createElement('option')
    option.value = ''
    option.textContent = '暂无会话'
    sessionSelect.appendChild(option)
    sessionSelect.disabled = true
    sessionSelect.value = ''
    return
  }

  const preferredId = String(preferredSessionId || '').trim()
  for (let index = 0; index < sessions.length; index += 1) {
    const session = sessions[index]
    const option = document.createElement('option')
    option.value = String(session.id)
    option.textContent = formatSessionLabel(session, index)
    sessionSelect.appendChild(option)
  }
  sessionSelect.disabled = false

  const fallbackId = sessions.some((item) => item.id === currentSessionId)
    ? currentSessionId
    : sessions[0].id
  const selectedId = sessions.some((item) => item.id === preferredId) ? preferredId : fallbackId
  sessionSelect.value = selectedId
}

async function refreshSessionList({ preferredSessionId = '' } = {}) {
  const sessions = normalizeSessions(await listChatSessions())
  setSessions(sessions)
  renderSessionSelect(preferredSessionId)
  return sessions
}

// 缓存当前会话的消息渲染态（时间线/预览卡片展开态等），
// 避免切回历史会话时退化成“纯文本历史”。
function cacheSessionRenderState(sessionId) {
  const normalizedId = String(sessionId || '').trim()
  if (!normalizedId) return
  const snapshots = chatPanel.captureHistoryState?.()
  if (Array.isArray(snapshots)) {
    sessionRenderCache.set(normalizedId, snapshots)
  }
}

// 切换会话时，优先恢复本地缓存的渲染状态；若无缓存再向服务端拉取历史消息。
async function switchToSession(sessionId, { abortRunning = false } = {}) {
  const normalizedId = String(sessionId || '').trim()
  if (!normalizedId) return ''
  if (abortRunning && (activeRunId || activeStream || activeStreamHandle)) {
    abortActiveStream('已切换会话，停止当前生成。')
  }
  const currentSessionId = String(getSessionState().currentSessionId || '').trim()
  if (currentSessionId && currentSessionId !== normalizedId) {
    cacheSessionRenderState(currentSessionId)
  }
  setCurrentSessionId(normalizedId)
  renderSessionSelect(normalizedId)

  if (sessionRenderCache.has(normalizedId)) {
    chatPanel.appendHistory(sessionRenderCache.get(normalizedId))
    return normalizedId
  }

  const messages = await getSessionMessages(normalizedId)
  chatPanel.appendHistory(messages)
  cacheSessionRenderState(normalizedId)
  return normalizedId
}

function updateAuthUi() {
  const { user, quota } = getSessionState()
  if (user) {
    authStatusEl.className = 'status-badge ready'
    const roleLabel = user.role === 'admin' ? '管理员' : user.username
    authStatusEl.innerHTML = `<i class="codicon codicon-account"></i><span>${escapeHtml(roleLabel)}</span>`
    statusUserEl.textContent = quota ? `${user.username} · 剩余 ${quota.remaining_tokens} tok` : user.username
    adminBtn.classList.toggle('hidden', user.role !== 'admin')
    loginBtn.style.display = 'none'
    logoutBtn.style.display = ''
  } else {
    authStatusEl.className = 'status-badge loading'
    authStatusEl.innerHTML = '<i class="codicon codicon-person"></i><span>未登录</span>'
    statusUserEl.textContent = '未登录'
    adminBtn.classList.add('hidden')
    loginBtn.style.display = ''
    logoutBtn.style.display = 'none'
  }
  renderSessionSelect()
}

function escapeHtml(text) {
  const div = document.createElement('div')
  div.textContent = String(text ?? '')
  return div.innerHTML
}

function formatTokens(value) {
  return Number(value || 0).toLocaleString('zh-CN')
}

async function refreshModels() {
  const models = await listModels().catch(() => [])
  const state = getSessionState()
  const defaultModel = models.find((item) => item.is_default) || models[0]
  const selectedKey = state.selectedModelKey || defaultModel?.model_key || ''
  setModels(models)
  setSelectedModelKey(selectedKey)
  chatPanel.setModels(models, selectedKey)
}

function updateRepoMap() {
  const text = buildRepoMapText({
    projectName: appState.projectName,
    entries: appState.workspaceEntries,
    activeFile: codeEditor.getActivePath(),
    chatFiles: chatPanel.chatFiles,
  })
  chatPanel.setRepoMap(text)
}

function resetWorkspaceForProject() {
  fileOpenRequestId += 1
  activeEditPreview = null
  fileTree.clearPreviewFiles?.()
  codeEditor.clearEditPreview?.({ restoreActive: false })
  codeEditor.clearTabs()
  chatPanel.reset()
  chatPanel.setActiveFile('')
  statusLanguage.innerHTML = '<i class="codicon codicon-symbol-keyword"></i> —'
  statusCursor.textContent = 'Ln 1, Col 1'
}

function mergeExecutionSummary(summary, fallbackSteps = [], extraSteps = []) {
  const merged = [
    ...fallbackSteps,
    ...(Array.isArray(summary?.steps) ? summary.steps : []),
    ...extraSteps,
  ]
  const seen = new Set()
  const steps = merged.filter((item) => {
    const key = [
      String(item?.phase || ''),
      String(item?.title || ''),
      String(item?.detail || ''),
      String(item?.status || ''),
    ].join('|')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  if (!steps.length) return null
  return {
    headline: String(summary?.headline || steps[steps.length - 1]?.title || '执行摘要'),
    steps: steps.map((item) => ({
      phase: String(item?.phase || 'thinking'),
      title: String(item?.title || '处理中'),
      detail: String(item?.detail || ''),
      status: String(item?.status || 'done'),
    })),
  }
}

function buildPreviewModel(previewResult, edits) {
  const files = Array.isArray(previewResult?.files) ? previewResult.files : []
  const readyFiles = files.filter((item) => item.status === 'ready')
  const readyPaths = new Set(readyFiles.map((item) => normalizeProjectPath(item.path)))
  const applicableEdits = (Array.isArray(edits) ? edits : []).filter((item) => readyPaths.has(normalizeProjectPath(item.path)))
  const baseHashes = Object.fromEntries(
    readyFiles
      .filter((item) => item.baseHash)
      .map((item) => [normalizeProjectPath(item.path), item.baseHash]),
  )

  return {
    id: nextPreviewId(),
    interactive: true,
    state: 'pending',
    busy: false,
    canApply: applicableEdits.length > 0,
    canUndo: false,
    summaryText: `可应用 ${readyFiles.length} 个文件${previewResult?.errorCount ? `，失败 ${previewResult.errorCount} 个` : ''}`,
    note: applicableEdits.length > 0
      ? ''
      : previewResult?.errorCount
        ? '编辑预览失败，已把失败原因回灌给模型用于重新生成。'
        : '没有可应用的本地修改。',
    files,
    diffText: readyFiles.map((item) => item.diffText).filter(Boolean).join('\n\n'),
    applicableEdits,
    baseHashes,
    historyId: '',
    onApply: null,
    onCancel: null,
    onUndo: null,
  }
}

function restoreEditorStatusLanguage() {
  const activePath = codeEditor.getActivePath()
  const activeEntry = activePath ? fileTree.getFileEntry(activePath) : null
  if (activeEntry?.language) {
    statusLanguage.innerHTML = `<i class="codicon codicon-symbol-keyword"></i> ${activeEntry.language}`
  } else {
    statusLanguage.innerHTML = '<i class="codicon codicon-symbol-keyword"></i> —'
  }
}

function showProjectEditPreview(preview, projectPath = '') {
  if (!preview) return false
  if (activeEditPreview?.id !== preview.id) {
    activeEditPreview = preview
    fileTree.setPreviewFiles?.(preview.files || [], { previewId: preview.id })
  }
  const shown = codeEditor.showEditPreview?.(preview, { path: projectPath })
  if (!shown?.path) return false
  fileTree.setActiveFile(shown.path)
  const language = shown.language || detectLanguage(shown.path)
  statusLanguage.innerHTML = `<i class="codicon codicon-diff"></i> 预览 ${language}`
  return true
}

function clearProjectEditPreview(preview = null) {
  const previewId = preview?.id || activeEditPreview?.id || ''
  const clearedEditor = codeEditor.clearEditPreview?.({ previewId })
  const clearedTree = fileTree.clearPreviewFiles?.({ previewId })
  if (!previewId || activeEditPreview?.id === previewId) {
    activeEditPreview = null
  }
  if (clearedEditor || clearedTree) restoreEditorStatusLanguage()
  return Boolean(clearedEditor || clearedTree)
}

function attachPreviewActions(preview) {
  if (!preview) return preview
  preview.onApply = async () => {
    const applyResult = await workspaceApi.applyEditPlan({
      edits: preview.applicableEdits,
      baseHashes: preview.baseHashes,
    })
    const updatedCount = applyResult.updatedFiles?.length || 0
    const errorCount = applyResult.errors?.length || 0
    preview.historyId = applyResult.historyId || ''
    preview.canUndo = Boolean(preview.historyId) && updatedCount > 0
    if (errorCount > 0 && updatedCount === 0) {
      throw new Error(applyResult.errors.join('\n'))
    }
    clearProjectEditPreview(preview)
    if (applyResult.updatedFiles?.length) {
      refreshOpenFiles(applyResult.updatedFiles, applyResult.removedPaths || [])
      chatPanel.addLocalSystemMessage({
        title: '本地修改已应用',
        body: errorCount > 0
          ? `已成功写入 ${updatedCount} 个文件，另有 ${errorCount} 个文件未应用。`
          : `已成功写入 ${updatedCount} 个文件。`,
        paths: applyResult.updatedFiles.map((item) => item.path),
      })
    }
    if (errorCount > 0) {
      return `已应用 ${updatedCount} 个文件的修改，另有 ${errorCount} 个文件失败`
    }
    return `已应用 ${updatedCount} 个文件的修改`
  }
  preview.onCancel = async () => {
    clearProjectEditPreview(preview)
    return '已取消本地应用'
  }
  preview.onUndo = async () => {
    if (!preview.historyId) {
      throw new Error('当前没有可撤销的修改记录。')
    }
    clearProjectEditPreview(preview)
    const undoResult = await workspaceApi.undoApply({ historyId: preview.historyId })
    const restoredCount = undoResult.updatedFiles?.length || 0
    const removedCount = undoResult.removedPaths?.length || 0
    if (restoredCount > 0 || removedCount > 0) {
      refreshOpenFiles(undoResult.updatedFiles || [], undoResult.removedPaths || [])
      chatPanel.addLocalSystemMessage({
        title: '已撤销本地修改',
        body: `恢复 ${restoredCount} 个文件，删除 ${removedCount} 个新增文件。`,
        paths: [
          ...(undoResult.updatedFiles || []).map((item) => item.path),
          ...(undoResult.removedPaths || []),
        ],
      })
    }
    if (undoResult.errors?.length) {
      throw new Error(undoResult.errors.join('\n'))
    }
    preview.canUndo = false
    return `已撤销本次修改：恢复 ${restoredCount} 个文件，删除 ${removedCount} 个新增文件`
  }
  return preview
}

function buildPreviewFromProposedEdit(proposedEdit) {
  if (!proposedEdit?.preview) return null
  const preview = buildPreviewModel(proposedEdit.preview, proposedEdit.edits || [])
  if (proposedEdit.summary && preview.canApply) {
    preview.note = proposedEdit.summary
  } else if (proposedEdit.error) {
    preview.note = proposedEdit.error
  }
  return attachPreviewActions(preview)
}

function startAgentTurnAsPromise({ payload, streamHandle, recordActivity, isRunActive, turnIndex = 0 }) {
  return new Promise((resolve, reject) => {
    if (!isRunActive()) {
      reject(new Error('本次请求已停止'))
      return
    }
    streamHandle.startResponseSegment?.({
      label: turnIndex === 0 ? '模型输出' : `模型输出 ${turnIndex + 1}`,
    })
    activeStream = startAgentTurnStream({
      payload,
      onWorking: (activity) => {
        if (!isRunActive()) return
        recordActivity(activity)
      },
      onReasoning: (text) => {
        if (!isRunActive()) return
        streamHandle.reasoning(text)
      },
      onPartialResponse: (text) => {
        if (!isRunActive()) return
        streamHandle.setPartial(text)
      },
      onDone: (result) => {
        if (!isRunActive()) return
        activeStream = null
        resolve(result)
      },
      onError: (err) => {
        if (!isRunActive()) return
        activeStream = null
        reject(err)
      },
    })
  })
}

function rebuildWorkspaceTree() {
  const tree = buildTreeFromWorkspaceEntries(appState.workspaceEntries || [])
  const activePath = codeEditor.getActivePath()
  fileTree.setTree(tree, { projectOpen: Boolean(appState.projectRoot) })
  if (activePath && fileTree.getFileEntry(activePath)) {
    fileTree.setActiveFile(activePath)
  }
}

function refreshOpenFiles(updatedFiles = [], removedPaths = []) {
  const activePath = codeEditor.getActivePath()
  const removedSet = new Set((removedPaths || []).map(normalizeProjectPath))

  if (removedSet.size > 0) {
    appState.workspaceEntries = appState.workspaceEntries.filter((item) => !removedSet.has(normalizeProjectPath(item.path)))
  }

  for (const item of updatedFiles) {
    const normalized = normalizeProjectPath(item.path)
    const entry = appState.workspaceEntries.find((raw) => normalizeProjectPath(raw.path) === normalized)
    if (entry) {
      Object.assign(entry, {
        kind: 'file',
        language: item.language,
        size: item.size,
        lines: item.lines,
        has_content: true,
        summary: item.summary || '',
      })
    } else {
      appState.workspaceEntries.push({
        path: normalized,
        kind: 'file',
        language: item.language,
        size: item.size,
        lines: item.lines,
        has_content: true,
        summary: item.summary || '',
      })
    }

    fileTree.updateFileEntry(normalized, {
      content: item.content,
      language: item.language,
      hasContent: true,
      lines: item.lines,
      size: item.size,
      summary: item.summary || '',
    })

    if (codeEditor.hasTab(normalized)) {
      codeEditor.updateTabContent(normalized, item.content, item.language)
    }
  }

  for (const removedPath of removedSet) {
    if (codeEditor.hasTab(removedPath)) {
      codeEditor.closeTab(removedPath)
    }
  }

  rebuildWorkspaceTree()

  if (activePath) {
    const activeEntry = fileTree.getFileEntry(activePath)
    if (activeEntry?.language) {
      statusLanguage.innerHTML = `<i class="codicon codicon-symbol-keyword"></i> ${activeEntry.language}`
    }
  }
  updateRepoMap()
}

function renderAdminUsers(users) {
  if (!Array.isArray(users) || !users.length) {
    adminUsersTable.innerHTML = '<div class="admin-empty">暂无用户</div>'
    return
  }

  adminUsersTable.innerHTML = `
    <table class="admin-grid">
      <thead>
        <tr>
          <th>用户名</th>
          <th>角色</th>
          <th>状态</th>
          <th>初始配额</th>
          <th>调整</th>
          <th>已用</th>
          <th>剩余</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        ${users.map((user) => `
          <tr data-user-id="${escapeHtml(user.id)}">
            <td>${escapeHtml(user.username)}</td>
            <td>${escapeHtml(user.role)}</td>
            <td>${escapeHtml(user.status)}</td>
            <td>${formatTokens(user.monthly_token_limit)}</td>
            <td>${formatTokens(user.adjustment_tokens)}</td>
            <td>${formatTokens(user.used_tokens)}</td>
            <td>${formatTokens(user.remaining_tokens)}</td>
            <td class="admin-actions-cell">
              <button class="mini-btn" data-action="set-limit">改初始配额</button>
              <button class="mini-btn" data-action="set-remaining">改剩余配额</button>
              <button class="mini-btn" data-action="toggle-status">${user.status === 'active' ? '停用' : '启用'}</button>
            </td>
          </tr>`).join('')}
      </tbody>
    </table>`
}

function renderAdminModels(models) {
  if (!Array.isArray(models) || !models.length) {
    adminModelsTable.innerHTML = '<div class="admin-empty">暂无模型</div>'
    return
  }
  adminModelsTable.innerHTML = `
    <table class="admin-grid">
      <thead>
        <tr>
          <th>模型名</th>
          <th>默认</th>
          <th>启用</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        ${models.map((model) => `
          <tr data-model-id="${escapeHtml(model.id)}">
            <td>${escapeHtml(model.display_name || model.model_key)}</td>
            <td>${model.is_default ? '是' : '否'}</td>
            <td>${model.is_enabled ? '是' : '否'}</td>
            <td class="admin-actions-cell">
              <button class="mini-btn" data-action="toggle-model-enabled">${model.is_enabled ? '禁用' : '启用'}</button>
              <button class="mini-btn" data-action="set-model-default">设默认</button>
              <button class="mini-btn" data-action="delete-model">删除</button>
            </td>
          </tr>`).join('')}
      </tbody>
    </table>`
}

async function refreshAdminView() {
  const { user } = getSessionState()
  if (!user || user.role !== 'admin') return
  adminFeedback.textContent = '正在刷新管理员数据...'
  const [users, models] = await Promise.all([listAdminUsers(), listAdminModels()])
  renderAdminUsers(users)
  renderAdminModels(models)
  adminFeedback.textContent = `用户 ${users.length} 个，模型 ${models.length} 个`
}

async function openLocalFile(projectPath) {
  if (!projectPath) return
  const cached = fileTree.getFileEntry(projectPath)
  const requestId = ++fileOpenRequestId
  const cachedLanguage = cached?.language || 'plaintext'

  fileTree.setActiveFile(projectPath)
  chatPanel.setActiveFile(projectPath)

  if (cached?.hasContent && typeof cached.content === 'string') {
    codeEditor.openFile(projectPath, cached.content, cachedLanguage)
    statusLanguage.innerHTML = `<i class="codicon codicon-symbol-keyword"></i> ${cachedLanguage}`
    updateRepoMap()
    return
  }

  statusLanguage.innerHTML = '<i class="codicon codicon-loading codicon-modifier-spin"></i> 读取中...'
  try {
    const result = await workspaceApi.readProjectFile(projectPath)
    if (requestId !== fileOpenRequestId) return

    fileTree.updateFileEntry(projectPath, {
      content: result.content,
      language: result.language,
      hasContent: true,
      lines: result.lines,
      size: result.size,
      summary: result.summary,
    })
    codeEditor.openFile(projectPath, result.content, result.language)
    statusLanguage.innerHTML = `<i class="codicon codicon-symbol-keyword"></i> ${result.language}`
    updateRepoMap()
  } catch (err) {
    statusLanguage.innerHTML = '<i class="codicon codicon-error"></i> 读取失败'
    alert(`读取文件失败: ${err.message}`)
  }
}

async function openFolder() {
  try {
    statusFileCount.innerHTML = '<i class="codicon codicon-loading codicon-modifier-spin"></i> 扫描本地项目中...'
    const result = await workspaceApi.openProject()
    if (!result) {
      statusFileCount.innerHTML = '<i class="codicon codicon-file"></i> 0 个文件'
      return
    }

    appState.projectName = result.projectName
    appState.projectRoot = result.projectRoot
    appState.workspaceEntries = result.entries || []

    resetWorkspaceForProject()
    updateProjectHeader(result.projectName, result.projectRoot)
    fileTree.setTree(buildTreeFromWorkspaceEntries(result.entries || []), { projectOpen: true })
    statusFileCount.innerHTML = `<i class="codicon codicon-device-desktop"></i> ${result.fileCount} 个本地文件`
    updateRepoMap()

    if (result.activeFile) {
      await openLocalFile(result.activeFile)
    }
  } catch (err) {
    statusFileCount.innerHTML = '<i class="codicon codicon-error"></i> 打开失败'
    alert(`打开文件夹失败: ${err.message}`)
  }
}

async function ensureSessionReady() {
  const state = getSessionState()
  if (!state.user) {
    throw new Error('请先登录')
  }
  if (state.currentSessionId) return state.currentSessionId

  const session = await createFreshSession({ abortRunning: false })
  if (!session?.id) {
    throw new Error('会话初始化失败')
  }
  return session.id
}

// 创建“干净的新会话”，并立即切换到该会话。
async function createFreshSession({ abortRunning = true } = {}) {
  const { user, sessions } = getSessionState()
  if (!user) {
    authDialog.classList.remove('hidden')
    return null
  }
  const session = await createChatSession({
    title: appState.projectName ? `${appState.projectName} 新对话` : '新对话',
    project_name: appState.projectName || null,
  })
  setSessions(normalizeSessions([session, ...(Array.isArray(sessions) ? sessions : [])]))
  await switchToSession(session.id, { abortRunning })
  await refreshSessionList({ preferredSessionId: session.id }).catch(() => {})
  return session
}

// 单次发送主流程：
// 1) 准备会话与上下文
// 2) 进入 runAgentLoop（可多轮工具调用）
// 3) 把过程与最终结果渲染到聊天时间线
async function handleSend({ question, mode }) {
  let streamHandle = null
  const runId = `run-${Date.now()}-${Math.random().toString(16).slice(2)}`
  const isRunActive = () => activeRunId === runId
  try {
    if (!appState.projectRoot) {
      throw new Error('请先打开本地项目')
    }

    const conversationHistory = chatPanel.captureHistoryState?.() || []
    abortActiveStream('已停止上一次生成。')
    activeRunId = runId
    streamHandle = chatPanel.beginAssistantStream({ mode })
    activeStreamHandle = streamHandle

    const localActivities = []
    const recordActivity = (activity) => {
      const normalized = {
        phase: String(activity?.phase || 'agent'),
        title: String(activity?.title || '处理中'),
        detail: String(activity?.detail || ''),
        status: String(activity?.status || 'done'),
      }
      localActivities.push(normalized)
      streamHandle.addActivity(normalized)
      return normalized
    }

    recordActivity({
      phase: 'system',
      title: '准备 Agent',
      detail: '正在检查登录状态与会话',
      status: 'running',
    })
    const sessionId = await ensureSessionReady()
    if (!isRunActive()) return
    recordActivity({
      phase: 'system',
      title: '会话已就绪',
      detail: `当前会话 ${sessionId.slice(0, 8)}`,
      status: 'done',
    })

    const repoMapText = buildRepoMapText({
      projectName: appState.projectName,
      entries: appState.workspaceEntries,
      activeFile: codeEditor.getActivePath(),
      chatFiles: chatPanel.chatFiles,
    })
    chatPanel.setRepoMap(repoMapText)

    let streamedPreviewCount = 0
    // runAgentLoop 会在“模型输出 ↔ 工具调用”之间循环，直到无工具调用或达到上限。
    const outcome = await runAgentLoop({
      question,
      mode,
      sessionId,
      modelKey: getSessionState().selectedModelKey || undefined,
      projectName: appState.projectName,
      activeFile: codeEditor.getActivePath(),
      chatFiles: chatPanel.chatFiles,
      repoMapText,
      conversationHistory,
      listTools: () => workspaceApi.listMcpTools(),
      callTool: (name, args) => workspaceApi.callMcpTool(name, args),
      startTurn: (payload, turnContext = {}) => startAgentTurnAsPromise({
        payload,
        streamHandle,
        recordActivity,
        isRunActive,
        turnIndex: turnContext.round || 0,
      }),
      onActivity: recordActivity,
      onPartial: (text) => streamHandle.setPartial(text),
      onReasoning: (text) => streamHandle.reasoning(text),
      onProposedEdit: (proposedEdit) => {
        const preview = buildPreviewFromProposedEdit(proposedEdit)
        if (!preview) return
        streamedPreviewCount += 1
        showProjectEditPreview(preview)
        streamHandle.preview?.(preview)
      },
      maxToolRounds: 8,
    })
    if (!isRunActive()) return

    const preview = streamedPreviewCount > 0 ? null : buildPreviewFromProposedEdit(outcome.proposedEdit)
    if (preview) showProjectEditPreview(preview)
    const result = outcome.result || {
      mode,
      response: '模型未返回内容。',
      execution_summary: { steps: [] },
      next_actions: [],
      stats: {},
    }

    streamHandle.finish({
      ...result,
      mode: result.mode || mode,
      execution_summary: mergeExecutionSummary(result.execution_summary, localActivities),
      preview,
    })

    activeStream = null
    activeStreamHandle = null
    activeRunId = ''

    if (result.quota_remaining_tokens != null) {
      const quota = await getMyQuota().catch(() => null)
      if (quota) {
        setQuota(quota)
        updateAuthUi()
      }
    }
    cacheSessionRenderState(getSessionState().currentSessionId)
  } catch (err) {
    if (activeStreamHandle === streamHandle) {
      activeStream = null
      activeStreamHandle = null
      activeRunId = ''
    }
    if (streamHandle) {
      streamHandle.error(err.message || '请求失败')
    } else {
      chatPanel.addAssistantMessage(`❌ ${err.message}`)
    }
    cacheSessionRenderState(getSessionState().currentSessionId)
  }
}

// 应用启动入口：
// - 读取服务端配置
// - 自动恢复登录态
// - 初始化模型与会话
async function bootstrap() {
  const serverConfig = await getServerConfig().catch(() => null)
  if (serverConfig) {
    setServerConfig(serverConfig)
    const debugLog = await debugApi.getAgentLogPath().catch(() => null)
    const debugSuffix = debugLog?.enabled ? ` · Agent debug: ${debugLog.path}` : ''
    chatPanel.setSettingsMeta(`当前服务端：${serverConfig.baseUrl} · HTTP 固定直连${debugSuffix}`)
  }

  const boot = await bootstrapAuth().catch(() => null)
  if (boot?.user) {
    setUser(boot.user)
    const quota = await getMyQuota().catch(() => ({
      monthly_token_limit: boot.user.monthly_token_limit,
      used_tokens: 0,
      remaining_tokens: boot.quota_remaining_tokens,
    }))
    setQuota(quota)
    await refreshModels().catch(() => {})
    await refreshSessionList().catch(() => {})
    await ensureSessionReady().catch(() => {})
  } else {
    chatPanel.setModels([], '')
  }
  updateAuthUi()
}

fileTree.onFileSelect((projectPath, entry) => {
  if (entry?.previewId && activeEditPreview?.id === entry.previewId) {
    showProjectEditPreview(activeEditPreview, projectPath)
    return
  }
  openLocalFile(projectPath)
})
codeEditor.onCursorChange(({ line, column }) => {
  statusCursor.textContent = `Ln ${line}, Col ${column}`
})

chatPanel.setSendHandler(handleSend)
chatPanel.setAbortHandler(() => {
  abortActiveStream()
})
chatPanel.setAddActiveFileHandler(() => {
  const current = codeEditor.getActivePath()
  if (!current) return
  const next = new Set(chatPanel.chatFiles)
  if (next.has(current)) next.delete(current)
  else next.add(current)
  chatPanel.setContextFiles([...next])
})
chatPanel.setContextFilesChangeHandler(() => {
  updateRepoMap()
})

document.getElementById('open-folder-btn').addEventListener('click', openFolder)
document.getElementById('welcome-open-btn').addEventListener('click', openFolder)
newSessionBtn.addEventListener('click', () => createFreshSession().catch((err) => alert(err.message)))
sessionSelect?.addEventListener('change', () => {
  const sessionId = sessionSelect.value
  if (!sessionId) return
  switchToSession(sessionId, { abortRunning: true }).catch((err) => {
    alert(`切换会话失败: ${err.message}`)
    renderSessionSelect(getSessionState().currentSessionId)
  })
})

loginBtn.addEventListener('click', () => authDialog.classList.remove('hidden'))
document.getElementById('auth-cancel-btn').addEventListener('click', () => authDialog.classList.add('hidden'))

tabLogin.addEventListener('click', () => {
  isLoginMode = true
  tabLogin.classList.add('active')
  tabRegister.classList.remove('active')
  emailGroup.classList.add('hidden')
  authSubmitBtn.textContent = '登录'
  authFeedback.textContent = ''
})

tabRegister.addEventListener('click', () => {
  isLoginMode = false
  tabRegister.classList.add('active')
  tabLogin.classList.remove('active')
  emailGroup.classList.remove('hidden')
  authSubmitBtn.textContent = '注册'
  authFeedback.textContent = ''
})

authSubmitBtn.addEventListener('click', async () => {
  try {
    let payload;
    if (isLoginMode) {
      payload = await loginUser({
        username: authUsername.value.trim(),
        password: authPassword.value,
      })
    } else {
      payload = await registerUser({
        username: authUsername.value.trim(),
        password: authPassword.value,
        email: authEmail.value.trim() || null,
      })
    }
    setUser(payload.user)
    const quota = await getMyQuota().catch(() => ({
      monthly_token_limit: payload.user.monthly_token_limit,
      used_tokens: 0,
      adjustment_tokens: 0,
      remaining_tokens: payload.quota_remaining_tokens,
    }))
    setQuota(quota)
    setCurrentSessionId('')
    setSessions([])
    sessionRenderCache.clear()
    chatPanel.appendHistory([])
    renderSessionSelect('')
    await refreshModels().catch(() => {})
    await refreshSessionList().catch(() => {})
    authFeedback.textContent = isLoginMode ? '登录成功' : '注册成功'
    authDialog.classList.add('hidden')
    await ensureSessionReady()
    updateAuthUi()
  } catch (err) {
    authFeedback.textContent = err.message
  }
})

themeToggleBtn.addEventListener('click', () => {
  isDarkMode = !isDarkMode;
  if (isDarkMode) {
    document.body.classList.remove('light-mode');
    themeToggleBtn.innerHTML = '<i class="codicon codicon-color-mode"></i>';
    codeEditor.setTheme(true);
    if (typeof window.agentApi !== 'undefined') window.agentApi.auth.setTheme(true);
  } else {
    document.body.classList.add('light-mode');
    themeToggleBtn.innerHTML = '<i class="codicon codicon-color-mode"></i>';
    codeEditor.setTheme(false);
    if (typeof window.agentApi !== 'undefined') window.agentApi.auth.setTheme(false);
  }
});

settingsBtn.addEventListener('click', () => {
  codeEditor.openCustomTab('settings', '⚙️ 设置', settingsView);
});

adminBtn.addEventListener('click', async () => {
  codeEditor.openCustomTab('admin', '管理员', adminView)
  await refreshAdminView().catch((err) => {
    adminFeedback.textContent = err.message || '管理员数据加载失败'
  })
})

adminRefreshBtn?.addEventListener('click', () => {
  refreshAdminView().catch((err) => {
    adminFeedback.textContent = err.message || '管理员数据加载失败'
  })
})

chatPanel.modelSelect?.addEventListener('change', () => {
  setSelectedModelKey(chatPanel.getSelectedModelKey())
})

adminUsersTable?.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action]')
  if (!button) return
  const row = button.closest('tr[data-user-id]')
  const userId = row?.dataset.userId
  if (!userId) return

  try {
    if (button.dataset.action === 'set-limit') {
      const value = window.prompt('输入新的初始月配额', '')
      if (value == null || value.trim() === '') return
      await setUserQuotaLimit({ userId, monthlyTokenLimit: Number(value) })
    } else if (button.dataset.action === 'set-remaining') {
      const value = window.prompt('输入新的剩余额度', '')
      if (value == null || value.trim() === '') return
      await setUserRemainingQuota({ userId, remainingTokens: Number(value), reason: '桌面端管理员调整' })
    } else if (button.dataset.action === 'toggle-status') {
      const currentStatus = row.children[2]?.textContent?.trim() === 'active' ? 'disabled' : 'active'
      await updateUserStatus({ userId, status: currentStatus })
    }
    await refreshAdminView()
  } catch (err) {
    adminFeedback.textContent = err.message || '用户更新失败'
  }
})

adminModelsTable?.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action]')
  if (!button) return
  const row = button.closest('tr[data-model-id]')
  const modelId = row?.dataset.modelId
  if (!modelId) return

  try {
    if (button.dataset.action === 'toggle-model-enabled') {
      const enabled = row.children[5]?.textContent?.trim() !== '是'
      await updateAdminModel({ modelId, patch: { is_enabled: enabled } })
    } else if (button.dataset.action === 'set-model-default') {
      await updateAdminModel({ modelId, patch: { is_default: true } })
    } else if (button.dataset.action === 'delete-model') {
      if (!window.confirm('确认删除这个模型配置？')) return
      await deleteAdminModel(modelId)
    }
    await refreshAdminView()
    await refreshModels().catch(() => {})
  } catch (err) {
    adminFeedback.textContent = err.message || '模型更新失败'
  }
})

adminModelForm?.addEventListener('submit', async (event) => {
  event.preventDefault()
  try {
    await createAdminModel({
      model_key: adminModelKey.value.trim(),
      display_name: adminModelName.value.trim(),
      provider: 'openai-compatible',
      base_url: adminModelBaseUrl.value.trim(),
      api_key_env: adminModelApiKeyEnv.value.trim() || 'AGENT_SERVER_OPENAI_API_KEY',
      upstream_model: adminModelUpstream.value.trim(),
      max_tokens: Number(adminModelMaxTokens.value || 2048),
      temperature_default: 0.2,
      is_enabled: adminModelEnabled.checked,
      is_default: adminModelDefault.checked,
      sort_order: 100,
    })
    adminModelForm.reset()
    adminModelApiKeyEnv.value = 'AGENT_SERVER_OPENAI_API_KEY'
    adminModelMaxTokens.value = '2048'
    adminModelEnabled.checked = true
    adminModelDefault.checked = false
    await refreshAdminView()
    await refreshModels().catch(() => {})
  } catch (err) {
    adminFeedback.textContent = err.message || '模型创建失败'
  }
})

logoutBtn.addEventListener('click', async () => {
  abortActiveStream('已停止生成。')
  await logoutUser().catch(() => {})
  clearSessionState()
  sessionRenderCache.clear()
  chatPanel.setModels([], '')
  updateAuthUi()
  chatPanel.appendHistory([])
})

document.addEventListener('keydown', (event) => {
  if (event.ctrlKey && event.key === 'o') {
    event.preventDefault()
    openFolder()
  }
})

bootstrap()
