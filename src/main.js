import Split from 'split.js'
import './style.css'

import { FileTree, buildTreeFromWorkspaceEntries } from './components/file-tree.js'
import { CodeEditor } from './components/code-editor.js'
import { ChatPanel } from './components/chat-panel.js'
import { desktopWorkspace } from './lib/desktop-api.js'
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
  startAskStream,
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
import { buildSnippets, collectRelevantPaths } from './workspace/search.js'
import { collectContextRequestSnippets, mergeSnippets } from './workspace/context-request.js'

const workspaceApi = desktopWorkspace()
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

let fileOpenRequestId = 0
let activeStream = null
let activeStreamHandle = null
let activeRunId = ''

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

function updateProjectHeader(projectName, projectRoot = '') {
  projectNameEl.textContent = projectName ? `📂 ${projectName}` : '未加载项目'
  projectNameEl.title = projectRoot || projectName || ''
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
    interactive: true,
    state: 'pending',
    busy: false,
    canApply: applicableEdits.length > 0,
    canUndo: false,
    summaryText: `可应用 ${readyFiles.length} 个文件${previewResult?.errorCount ? `，失败 ${previewResult.errorCount} 个` : ''}`,
    note: applicableEdits.length > 0 ? '' : '没有可应用的本地修改。',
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

function rebuildWorkspaceTree() {
  const tree = buildTreeFromWorkspaceEntries(appState.workspaceEntries || [])
  const activePath = codeEditor.getActivePath()
  fileTree.setTree(tree)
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
          <th>标识</th>
          <th>展示名</th>
          <th>上游模型</th>
          <th>Base URL</th>
          <th>默认</th>
          <th>启用</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        ${models.map((model) => `
          <tr data-model-id="${escapeHtml(model.id)}">
            <td>${escapeHtml(model.model_key)}</td>
            <td>${escapeHtml(model.display_name)}</td>
            <td>${escapeHtml(model.upstream_model)}</td>
            <td class="admin-nowrap">${escapeHtml(model.base_url)}</td>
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
    fileTree.setTree(buildTreeFromWorkspaceEntries(result.entries || []))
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

  const sessions = await listChatSessions()
  setSessions(sessions)
  let selected = sessions?.[0]
  if (!selected) {
    selected = await createChatSession({
      title: appState.projectName ? `${appState.projectName} 问答` : '新对话',
      project_name: appState.projectName || null,
    })
  }
  setCurrentSessionId(selected.id)
  const messages = await getSessionMessages(selected.id)
  chatPanel.appendHistory(messages)
  return selected.id
}

async function createFreshSession() {
  const { user } = getSessionState()
  if (!user) {
    authDialog.classList.remove('hidden')
    return
  }
  const session = await createChatSession({
    title: appState.projectName ? `${appState.projectName} 新对话` : '新对话',
    project_name: appState.projectName || null,
  })
  setCurrentSessionId(session.id)
  chatPanel.appendHistory([])
}

async function handleSend({ question, mode }) {
  let streamHandle = null
  const runId = `run-${Date.now()}-${Math.random().toString(16).slice(2)}`
  const isRunActive = () => activeRunId === runId
  try {
    if (!appState.workspaceEntries.length) {
      throw new Error('请先打开本地项目')
    }

    abortActiveStream('已停止上一次生成。')
    activeRunId = runId
    streamHandle = chatPanel.beginAssistantStream({ mode })
    activeStreamHandle = streamHandle

    const localActivities = []
    const remoteActivities = []
    const recordActivity = (activity, target = localActivities) => {
      const normalized = {
        phase: String(activity?.phase || 'thinking'),
        title: String(activity?.title || '处理中'),
        detail: String(activity?.detail || ''),
        status: String(activity?.status || 'done'),
      }
      target.push(normalized)
      streamHandle.addActivity(normalized)
      return normalized
    }

    recordActivity({
      phase: 'system',
      title: '准备请求',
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

    const relevantPaths = await collectRelevantPaths({
      question,
      activeFile: codeEditor.getActivePath(),
      chatFiles: chatPanel.chatFiles,
      searchFn: (query, limit) => workspaceApi.searchProject(query, limit),
    })
    if (!isRunActive()) return
    recordActivity({
      phase: 'local',
      title: '本地检索上下文',
      detail: `已选中 ${relevantPaths.length} 个候选文件`,
      status: 'done',
    })

    const snippets = await buildSnippets(relevantPaths, (projectPath) => workspaceApi.readProjectFile(projectPath))
    if (!isRunActive()) return
    let currentSnippets = snippets
    let contextRetryAttempted = false
    recordActivity({
      phase: 'local',
      title: '读取代码片段',
      detail: `已读取 ${snippets.length} 个本地代码片段`,
      status: 'done',
    })

    const repoMapText = buildRepoMapText({
      projectName: appState.projectName,
      entries: appState.workspaceEntries,
      activeFile: codeEditor.getActivePath(),
      chatFiles: chatPanel.chatFiles,
    })
    chatPanel.setRepoMap(repoMapText)
    recordActivity({
      phase: 'local',
      title: '生成编辑提示词',
      detail: '已整理 repo-map、最近会话与本地工作区上下文',
      status: 'done',
    })

    const buildStreamPayload = () => ({
      mode,
      model_key: getSessionState().selectedModelKey || undefined,
      question,
      project_name: appState.projectName,
      active_file: codeEditor.getActivePath(),
      chat_files: chatPanel.chatFiles,
      repo_map_text: repoMapText,
      snippets: currentSnippets,
      context_retry: contextRetryAttempted || undefined,
    })

    const startRequestStream = () => {
      if (!isRunActive()) return
      activeStream = startAskStream({
        sessionId,
        payload: buildStreamPayload(),
        onActivity: (activity) => {
          if (!isRunActive()) return
          recordActivity(activity, remoteActivities)
        },
        onReasoning: (text) => {
          if (!isRunActive()) return
          streamHandle.reasoning(text)
        },
        onPartialResponse: (text) => {
          if (!isRunActive()) return
          if (mode === 'ask') {
            streamHandle.setPartial(text)
          }
        },
        onDone: async (result) => {
          if (!isRunActive()) return
          const resolvedMode = result.mode || mode
          let preview = null
          let extraSteps = []

        if (
          resolvedMode === 'code'
          && result.edit_plan?.status === 'needs_context'
          && !contextRetryAttempted
        ) {
          const contextStartStep = {
            phase: 'local',
            title: 'CONTEXT_REQUEST',
            detail: result.edit_plan.explanation || '模型请求读取更多相关文件',
            status: 'done',
          }
          recordActivity(contextStartStep)

          const contextResult = await collectContextRequestSnippets({
            editPlan: result.edit_plan,
            question,
            existingSnippets: currentSnippets,
            searchFn: (query, limit) => workspaceApi.searchProject(query, limit),
            readFileFn: (projectPath) => workspaceApi.readProjectFile(projectPath),
          })
          if (!isRunActive()) return

          const addedSnippets = contextResult.snippets || []
          recordActivity({
            phase: 'local',
            title: '补充本地上下文',
            detail: addedSnippets.length
              ? `已追加 ${addedSnippets.length} 个片段，准备重试生成`
              : '未找到更多可读取上下文，保留模型说明',
            status: 'done',
          })

          if (addedSnippets.length) {
            currentSnippets = mergeSnippets(currentSnippets, addedSnippets)
            contextRetryAttempted = true
            recordActivity({
              phase: 'local',
              title: '重试代码生成',
              detail: `携带 ${currentSnippets.length} 个上下文片段重新请求模型`,
              status: 'done',
            })
            startRequestStream()
            return
          }
        }

        if (
          resolvedMode === 'code'
          && result.edit_plan?.status === 'ready'
          && Array.isArray(result.edit_plan.edits)
          && result.edit_plan.edits.length > 0
        ) {
          const previewStartStep = {
            phase: 'local',
            title: '生成本地预览',
            detail: `正在为 ${new Set(result.edit_plan.edits.map((item) => normalizeProjectPath(item.path))).size} 个文件生成 diff`,
            status: 'running',
          }
          streamHandle.addActivity(previewStartStep)

          const previewResult = await workspaceApi.previewEditPlan({ edits: result.edit_plan.edits })
          if (!isRunActive()) return
          const previewDoneStep = {
            phase: 'local',
            title: '生成本地预览',
            detail: previewResult.readyCount > 0
              ? `已生成 ${previewResult.readyCount} 个文件的补丁预览${previewResult.errorCount ? `，${previewResult.errorCount} 个失败` : ''}`
              : '没有生成可应用的本地补丁预览',
            status: previewResult.readyCount > 0 ? 'done' : 'error',
          }
          extraSteps = [previewStartStep, previewDoneStep]
          streamHandle.addActivity(previewDoneStep)
          preview = buildPreviewModel(previewResult, result.edit_plan.edits)
          preview.onApply = async () => {
            const applyResult = await workspaceApi.applyEditPlan({
              edits: preview.applicableEdits,
              baseHashes: preview.baseHashes,
            })
            const updatedCount = applyResult.updatedFiles?.length || 0
            const errorCount = applyResult.errors?.length || 0
            preview.historyId = applyResult.historyId || ''
            preview.canUndo = Boolean(preview.historyId) && updatedCount > 0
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
            if (errorCount > 0 && updatedCount === 0) {
              throw new Error(applyResult.errors.join('\n'))
            }
            if (errorCount > 0) {
              return `已应用 ${updatedCount} 个文件的修改，另有 ${errorCount} 个文件失败`
            }
            return `已应用 ${updatedCount} 个文件的修改`
          }
          preview.onCancel = async () => '已取消本地应用'
          preview.onUndo = async () => {
            if (!preview.historyId) {
              throw new Error('当前没有可撤销的修改记录。')
            }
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
        }

          streamHandle.finish({
            ...result,
            mode: resolvedMode,
            execution_summary: mergeExecutionSummary(result.execution_summary, [...localActivities, ...remoteActivities], extraSteps),
            preview,
          })
          if (isRunActive()) {
            activeStream = null
            activeStreamHandle = null
            activeRunId = ''
          }

          if (result.quota_remaining_tokens != null) {
            const quota = await getMyQuota().catch(() => null)
            if (quota) {
              setQuota(quota)
              updateAuthUi()
            }
          }
        },
        onError: (err) => {
          if (!isRunActive()) return
          streamHandle.error(err.message || '请求失败')
          activeStream = null
          activeStreamHandle = null
          activeRunId = ''
        },
      })
    }
    startRequestStream()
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
  }
}

async function bootstrap() {
  const serverConfig = await getServerConfig().catch(() => null)
  if (serverConfig) {
    setServerConfig(serverConfig)
    chatPanel.setSettingsMeta(`当前服务端：${serverConfig.baseUrl} · HTTP 固定直连`)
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
    await ensureSessionReady().catch(() => {})
  } else {
    chatPanel.setModels([], '')
  }
  updateAuthUi()
}

fileTree.onFileSelect((projectPath) => openLocalFile(projectPath))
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
    await refreshModels().catch(() => {})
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
