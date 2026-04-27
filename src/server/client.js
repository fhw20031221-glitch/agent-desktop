import { desktopAdmin, desktopAuth, desktopChat } from '../lib/desktop-api.js'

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

export async function listModels() {
  return desktopChat().listModels()
}

export function startAgentTurnStream({ payload, onWorking, onToolCall, onPartialResponse, onReasoning, onDone, onError }) {
  return desktopChat().startAgentTurnStream({
    payload,
    onWorking,
    onToolCall,
    onPartialResponse,
    onReasoning,
    onDone,
    onError,
  })
}

export async function listAdminUsers() {
  return desktopAdmin().listUsers()
}

export async function setUserQuotaLimit(payload) {
  return desktopAdmin().setUserQuotaLimit(payload)
}

export async function setUserRemainingQuota(payload) {
  return desktopAdmin().setUserRemainingQuota(payload)
}

export async function updateUserStatus(payload) {
  return desktopAdmin().updateUserStatus(payload)
}

export async function listAdminModels() {
  return desktopAdmin().listModels()
}

export async function createAdminModel(payload) {
  return desktopAdmin().createModel(payload)
}

export async function updateAdminModel(payload) {
  return desktopAdmin().updateModel(payload)
}

export async function deleteAdminModel(modelId) {
  return desktopAdmin().deleteModel(modelId)
}
