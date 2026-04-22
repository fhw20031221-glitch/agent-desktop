import { desktopAuth, desktopChat } from '../lib/desktop-api.js'

export async function bootstrapAuth() {
  return desktopAuth().bootstrap()
}

export async function registerUser(payload) {
  return desktopAuth().register(payload)
}

export async function loginUser(payload) {
  return desktopAuth().login(payload)
}

export async function logoutUser() {
  return desktopAuth().logout()
}

export async function getServerConfig() {
  return desktopAuth().getServerConfig()
}

export async function saveServerConfig(payload) {
  return desktopAuth().saveServerConfig(payload)
}

export async function createChatSession(payload) {
  return desktopChat().createSession(payload)
}

export async function listChatSessions() {
  return desktopChat().listSessions()
}

export async function getSessionMessages(sessionId) {
  return desktopChat().getMessages(sessionId)
}

export async function getMyQuota() {
  return desktopChat().getQuota()
}

export function startAskStream({ sessionId, payload, onActivity, onPartialResponse, onDone, onError }) {
  return desktopChat().startAskStream({
    sessionId,
    payload,
    onActivity,
    onPartialResponse,
    onDone,
    onError,
  })
}
