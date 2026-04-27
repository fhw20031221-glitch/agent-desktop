export function buildRepoMapText({ projectName = '', entries = [], activeFile = '', chatFiles = [] } = {}) {
  const sorted = [...entries].sort((left, right) => String(left.path || '').localeCompare(String(right.path || '')))
  const lines = [
    `项目名: ${projectName || '未命名项目'}`,
    `当前激活文件: ${activeFile || '无'}`,
    `当前 in-chat files: ${chatFiles.length ? chatFiles.join(', ') : '无'}`,
    '',
    '项目结构:',
  ]

  for (const entry of sorted.slice(0, 180)) {
    const path = String(entry.path || '')
    if (!path) continue
    const depth = path.split('/').length - 1
    const indent = '  '.repeat(depth)
    const suffix = entry.kind === 'dir' ? '/' : ''
    lines.push(`${indent}- ${path.split('/').pop()}${suffix}`)
  }

  if (!sorted.length) {
    lines.push('(空项目，暂无文件。可以根据用户需求创建新文件。)')
  }

  if (sorted.length > 180) {
    lines.push(`- ... 其余 ${sorted.length - 180} 个节点已省略`)
  }

  return lines.join('\n')
}
