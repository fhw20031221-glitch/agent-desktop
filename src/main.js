import Split from 'split.js'
import './style.css'

import { FileTree, buildTreeFromWorkspaceEntries } from './components/file-tree.js'
import { CodeEditor } from './components/code-editor.js'
import { ChatPanel } from './components/chat-panel.js'
import { desktopWorkspace } from './lib/desktop-api.js'
import {
  bootstrapAuth,
  createChatSession,
  getMyQuota,
  getServerConfig,
  getSessionMessages,
  listChatSessions,
  loginUser,
  logoutUser,
  registerUser,
  saveServerConfig,
  startAskStream,
} from './server/client.js'
import {
  clearSessionState,
  getSessionState,
  setCurrentSessionId,
  setQuota,
  setServerConfig,
  setSessions,
  setUser,
} from './auth/session-store.js'
import { buildRepoMapText } from './workspace/repo-map.js'
import { buildSnippets, collectRelevantPaths } from './workspace/search.js'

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
const authDialog = document.getElementById('auth-dialog')
const authUsername = document.getElementById('auth-username')
const authPassword = document.getElementById('auth-password')
const authEmail = document.getElementById('auth-email')
const authFeedback = document.getElementById('auth-feedback')
const serverUrlInput = document.getElementById('server-url-input')
const allowInsecureTls = document.getElementById('allow-insecure-tls')

let fileOpenRequestId = 0
let activeStream = null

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
    authStatusEl.innerHTML = `<i class="codicon codicon-account"></i><span>${user.username}</span>`
    statusUserEl.textContent = quota ? `${user.username} · 剩余 ${quota.remaining_tokens} tok` : user.username
    loginBtn.style.display = 'none'
    logoutBtn.style.display = ''
  } else {
    authStatusEl.className = 'status-badge loading'
    authStatusEl.innerHTML = '<i class="codicon codicon-person"></i><span>未登录</span>'
    statusUserEl.textContent = '未登录'
    loginBtn.style.display = ''
    logoutBtn.style.display = 'none'
  }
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
    summaryText: `可应用 ${readyFiles.length} 个文件${previewResult?.errorCount ? `，失败 ${previewResult.errorCount} 个` : ''}`,
    note: applicableEdits.length > 0 ? '' : '没有可应用的本地修改。',
    files,
    diffText: readyFiles.map((item) => item.diffText).filter(Boolean).join('\n\n'),
    applicableEdits,
    baseHashes,
    onApply: null,
    onCancel: null,
  }
}

function refreshOpenFiles(updatedFiles = []) {
  const activePath = codeEditor.getActivePath()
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

  if (activePath) {
    const activeEntry = fileTree.getFileEntry(activePath)
    if (activeEntry?.language) {
      statusLanguage.innerHTML = `<i class="codicon codicon-symbol-keyword"></i> ${activeEntry.language}`
    }
  }
  updateRepoMap()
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
  try {
    if (!appState.workspaceEntries.length) {
      throw new Error('请先打开本地项目')
    }

    activeStream?.abort?.()
    streamHandle = chatPanel.beginAssistantStream({ mode })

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
    recordActivity({
      phase: 'local',
      title: '本地检索上下文',
      detail: `已选中 ${relevantPaths.length} 个候选文件`,
      status: 'done',
    })

    const snippets = await buildSnippets(relevantPaths, (projectPath) => workspaceApi.readProjectFile(projectPath))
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

    activeStream = startAskStream({
      sessionId,
      payload: {
        mode,
        question,
        project_name: appState.projectName,
        active_file: codeEditor.getActivePath(),
        chat_files: chatPanel.chatFiles,
        repo_map_text: repoMapText,
        snippets,
      },
      onActivity: (activity) => {
        recordActivity(activity, remoteActivities)
      },
      onPartialResponse: (text) => {
        if (mode === 'ask') {
          streamHandle.setPartial(text)
        }
      },
      onDone: async (result) => {
        const resolvedMode = result.mode || mode
        let preview = null
        let extraSteps = []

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
            if (applyResult.updatedFiles?.length) {
              refreshOpenFiles(applyResult.updatedFiles)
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
        }

        streamHandle.finish({
          ...result,
          mode: resolvedMode,
          execution_summary: mergeExecutionSummary(result.execution_summary, [...localActivities, ...remoteActivities], extraSteps),
          preview,
        })

        if (result.quota_remaining_tokens != null) {
          const quota = await getMyQuota().catch(() => null)
          if (quota) {
            setQuota(quota)
            updateAuthUi()
          }
        }
      },
      onError: (err) => {
        streamHandle.error(err.message || '请求失败')
      },
    })
  } catch (err) {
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
    serverUrlInput.value = serverConfig.baseUrl
    allowInsecureTls.checked = Boolean(serverConfig.allowInsecureTls)
    chatPanel.setSettingsMeta(`当前服务端：${serverConfig.baseUrl}`)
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
    await ensureSessionReady().catch(() => {})
  }
  updateAuthUi()
}

fileTree.onFileSelect((projectPath) => openLocalFile(projectPath))
codeEditor.onCursorChange(({ line, column }) => {
  statusCursor.textContent = `Ln ${line}, Col ${column}`
})

chatPanel.setSendHandler(handleSend)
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

document.getElementById('auth-login-btn').addEventListener('click', async () => {
  try {
    const payload = await loginUser({
      username: authUsername.value.trim(),
      password: authPassword.value,
    })
    setUser(payload.user)
    setQuota({
      monthly_token_limit: payload.user.monthly_token_limit,
      used_tokens: payload.user.monthly_token_limit - payload.quota_remaining_tokens,
      remaining_tokens: payload.quota_remaining_tokens,
    })
    setCurrentSessionId('')
    authFeedback.textContent = '登录成功'
    authDialog.classList.add('hidden')
    await ensureSessionReady()
    updateAuthUi()
  } catch (err) {
    authFeedback.textContent = err.message
  }
})

document.getElementById('auth-register-btn').addEventListener('click', async () => {
  try {
    const payload = await registerUser({
      username: authUsername.value.trim(),
      password: authPassword.value,
      email: authEmail.value.trim() || null,
    })
    setUser(payload.user)
    setQuota({
      monthly_token_limit: payload.user.monthly_token_limit,
      used_tokens: payload.user.monthly_token_limit - payload.quota_remaining_tokens,
      remaining_tokens: payload.quota_remaining_tokens,
    })
    setCurrentSessionId('')
    authFeedback.textContent = '注册成功'
    authDialog.classList.add('hidden')
    await ensureSessionReady()
    updateAuthUi()
  } catch (err) {
    authFeedback.textContent = err.message
  }
})

logoutBtn.addEventListener('click', async () => {
  await logoutUser().catch(() => {})
  clearSessionState()
  updateAuthUi()
  chatPanel.appendHistory([])
})

document.getElementById('save-server-config-btn').addEventListener('click', async () => {
  const payload = await saveServerConfig({
    baseUrl: serverUrlInput.value.trim(),
    allowInsecureTls: allowInsecureTls.checked,
  })
  setServerConfig(payload)
  chatPanel.setSettingsMeta(`当前服务端：${payload.baseUrl}`)
})

document.addEventListener('keydown', (event) => {
  if (event.ctrlKey && event.key === 'o') {
    event.preventDefault()
    openFolder()
  }
})

bootstrap()
