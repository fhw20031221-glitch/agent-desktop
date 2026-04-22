export function normalizeDisplayPath(path) {
  return String(path || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

export function dedupePaths(paths) {
  return [...new Set((paths || []).map(normalizeDisplayPath).filter(Boolean))]
}
