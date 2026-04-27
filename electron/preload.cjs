const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('agentApi', {
  workspace: {
    openProject() {
      return ipcRenderer.invoke('workspace:openProject')
    },
    readProjectFile(projectPath) {
      return ipcRenderer.invoke('workspace:readProjectFile', projectPath)
    },
    searchProject(query, limit = 8) {
      return ipcRenderer.invoke('workspace:searchProject', { query, limit })
    },
    listMcpTools() {
      return ipcRenderer.invoke('workspace:listMcpTools')
    },
    callMcpTool(name, args = {}) {
      return ipcRenderer.invoke('workspace:callMcpTool', { name, args })
    },
    previewEditPlan(payload) {
      return ipcRenderer.invoke('workspace:previewEditPlan', payload)
    },
    applyEditPlan(payload) {
      return ipcRenderer.invoke('workspace:applyEditPlan', payload)
    },
    undoApply(payload) {
      return ipcRenderer.invoke('workspace:undoApply', payload)
    },
  },

  auth: {
    bootstrap() {
      return ipcRenderer.invoke('auth:bootstrap')
    },
    register(payload) {
      return ipcRenderer.invoke('auth:register', payload)
    },
    login(payload) {
      return ipcRenderer.invoke('auth:login', payload)
    },
    logout() {
      return ipcRenderer.invoke('auth:logout')
    },
    getServerConfig() {
      return ipcRenderer.invoke('settings:getServerConfig')
    },
    saveServerConfig(payload) {
      return ipcRenderer.invoke('settings:saveServerConfig', payload)
    },
    setTheme(isDark) {
      return ipcRenderer.invoke('theme:set', isDark)
    },
  },

  debug: {
    getAgentLogPath() {
      return ipcRenderer.invoke('debug:getAgentLogPath')
    },
  },

  chat: {
    createSession(payload) {
      return ipcRenderer.invoke('chat:createSession', payload)
    },
    listSessions() {
      return ipcRenderer.invoke('chat:listSessions')
    },
    getMessages(sessionId) {
      return ipcRenderer.invoke('chat:getMessages', sessionId)
    },
    getQuota() {
      return ipcRenderer.invoke('chat:getQuota')
    },
    listModels() {
      return ipcRenderer.invoke('chat:listModels')
    },
    startAgentTurnStream({ payload, onWorking, onToolCall, onPartialResponse, onReasoning, onDone, onError }) {
      const streamId = `stream-${Date.now()}-${Math.random().toString(16).slice(2)}`
      const channel = `chat:stream:${streamId}`

      const handler = (_event, data) => {
        if (!data) return
        if (data.type === 'working') onWorking?.(data.payload)
        else if (data.type === 'tool_call') onToolCall?.(data.tool_call)
        else if (data.type === 'partial') onPartialResponse?.(data.text)
        else if (data.type === 'reasoning') onReasoning?.(data.text)
        else if (data.type === 'result') {
          cleanup()
          onDone?.(data)
        } else if (data.type === 'error') {
          cleanup()
          onError?.(new Error(data.message))
        } else if (data.type === 'done') {
          cleanup()
        }
      }

      function cleanup() {
        ipcRenderer.removeListener(channel, handler)
      }

      ipcRenderer.on(channel, handler)
      ipcRenderer.invoke('chat:startAgentTurnStream', { streamId, payload }).then((result) => {
        if (!result?.ok) {
          cleanup()
          onError?.(new Error(result?.error || '启动 Agent Turn 失败'))
        }
      })

      return {
        abort() {
          ipcRenderer.invoke('chat:abortStream', { streamId })
          cleanup()
        },
      }
    },
  },

  admin: {
    listUsers() {
      return ipcRenderer.invoke('admin:listUsers')
    },
    setUserQuotaLimit(payload) {
      return ipcRenderer.invoke('admin:setUserQuotaLimit', payload)
    },
    setUserRemainingQuota(payload) {
      return ipcRenderer.invoke('admin:setUserRemainingQuota', payload)
    },
    updateUserStatus(payload) {
      return ipcRenderer.invoke('admin:updateUserStatus', payload)
    },
    listModels() {
      return ipcRenderer.invoke('admin:listModels')
    },
    createModel(payload) {
      return ipcRenderer.invoke('admin:createModel', payload)
    },
    updateModel(payload) {
      return ipcRenderer.invoke('admin:updateModel', payload)
    },
    deleteModel(modelId) {
      return ipcRenderer.invoke('admin:deleteModel', modelId)
    },
  },
})
