function getDesktopApi() {
  const api = window.agentApi
  if (!api) {
    throw new Error('桌面 API 不可用')
  }
  return api
}

export function desktopWorkspace() {
  return getDesktopApi().workspace
}

export function desktopAuth() {
  return getDesktopApi().auth
}

export function desktopChat() {
  return getDesktopApi().chat
}

export function desktopAdmin() {
  return getDesktopApi().admin
}

export function desktopDebug() {
  return getDesktopApi().debug
}
