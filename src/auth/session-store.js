const state = {
  user: null,
  quota: null,
  currentSessionId: '',
  sessions: [],
  serverConfig: null,
}

export function getSessionState() {
  return state
}

export function setUser(user) {
  state.user = user || null
}

export function setQuota(quota) {
  state.quota = quota || null
}

export function setCurrentSessionId(sessionId) {
  state.currentSessionId = sessionId || ''
}

export function setSessions(sessions) {
  state.sessions = Array.isArray(sessions) ? sessions : []
}

export function setServerConfig(serverConfig) {
  state.serverConfig = serverConfig || null
}

export function clearSessionState() {
  state.user = null
  state.quota = null
  state.currentSessionId = ''
  state.sessions = []
}
