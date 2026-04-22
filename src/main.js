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
import { clearSessionState, getSessionState, setCurrentSessionId, setQuota, setServerConfig, setSessions, setUser } from './auth/session-store.js'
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

async function handleSend(question) {
  let streamHandle = null
  try {
    if (!appState.workspaceEntries.length) {
      throw new Error('请先打开本地项目')
    }

    activeStream?.abort?.()
    streamHandle = chatPanel.beginAssistantStream()
    streamHandle.update('**准备请求**\n\n正在检查登录状态与会话...')

    const sessionId = await ensureSessionReady()
    streamHandle.update('**分析问题**\n\n正在从本地项目检索相关文件...')

    const relevantPaths = await collectRelevantPaths({
      question,
      activeFile: codeEditor.getActivePath(),
      chatFiles: chatPanel.chatFiles,
      searchFn: (query, limit) => workspaceApi.searchProject(query, limit),
    })
    streamHandle.update(`**读取上下文**\n\n正在读取 ${relevantPaths.length} 个相关文件片段...`)

    const snippets = await buildSnippets(relevantPaths, (projectPath) => workspaceApi.readProjectFile(projectPath))
    streamHandle.update('**整理工作区**\n\n正在生成 repo-map 并准备发送到服务端...')

    const repoMapText = buildRepoMapText({
      projectName: appState.projectName,
      entries: appState.workspaceEntries,
      activeFile: codeEditor.getActivePath(),
      chatFiles: chatPanel.chatFiles,
    })
    chatPanel.setRepoMap(repoMapText)

    let latestActivityText = '正在准备请求...'
    activeStream = startAskStream({
      sessionId,
      payload: {
        question,
        project_name: appState.projectName,
        active_file: codeEditor.getActivePath(),
        chat_files: chatPanel.chatFiles,
        repo_map_text: repoMapText,
        snippets,
      },
      onActivity: (activity) => {
        latestActivityText = `**${activity.title || '处理中'}**\n\n${activity.detail || ''}`.trim()
        streamHandle.update(latestActivityText)
      },
      onPartialResponse: (text) => streamHandle.update(text),
      onDone: async (result) => {
        streamHandle.finish(result.response, result.stats)
        if (result.quota_remaining_tokens != null) {
          const quota = await getMyQuota().catch(() => null)
          if (quota) {
            setQuota(quota)
            updateAuthUi()
          }
        }
      },
      onError: (err) => streamHandle.error(err.message || latestActivityText || '请求失败'),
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

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key === 'o') {
    e.preventDefault()
    openFolder()
  }
})

bootstrap()
