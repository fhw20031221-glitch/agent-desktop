/**
 * 文件树组件 - 递归渲染项目目录结构
 */

/** 文件扩展名 → 语言 */
const EXT_LANG_MAP = {
  '.py': 'python', '.pyw': 'python',
  '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
  '.ts': 'typescript', '.tsx': 'typescript',
  '.jsx': 'javascript',
  '.kt': 'kotlin', '.kts': 'kotlin',
  '.java': 'java',
  '.c': 'c', '.h': 'c',
  '.cpp': 'cpp', '.hpp': 'cpp', '.cc': 'cpp',
  '.go': 'go',
  '.rs': 'rust',
  '.rb': 'ruby',
  '.php': 'php',
  '.json': 'json',
  '.md': 'markdown', '.markdown': 'markdown',
  '.html': 'html', '.htm': 'html',
  '.css': 'css', '.scss': 'css', '.less': 'css',
  '.xml': 'xml',
  '.yaml': 'yaml', '.yml': 'yaml',
  '.toml': 'toml',
  '.gradle': 'gradle',
  '.properties': 'ini',
  '.pro': 'plaintext',
  '.sh': 'shell', '.bash': 'shell',
  '.bat': 'bat', '.cmd': 'bat',
  '.sql': 'sql',
  '.txt': 'plaintext',
  '.cfg': 'ini', '.ini': 'ini', '.conf': 'ini',
  '.gitignore': 'plaintext',
  '.env': 'plaintext',
}

const SPECIAL_FILE_LANG_MAP = {
  'dockerfile': 'dockerfile',
  'makefile': 'plaintext',
  'jenkinsfile': 'groovy',
  'procfile': 'plaintext',
  'gemfile': 'ruby',
  'rakefile': 'ruby',
  'podfile': 'ruby',
  'gradlew': 'shell',
  'gradlew.bat': 'bat',
  '.editorconfig': 'ini',
  '.gitattributes': 'plaintext',
  '.gitmodules': 'ini',
  '.npmrc': 'ini',
  '.prettierrc': 'json',
  '.prettierrc.json': 'json',
  '.eslintrc': 'json',
  '.eslintrc.json': 'json',
  '.yarnrc': 'ini',
  '.yarnrc.yml': 'yaml',
}

/** 文件扩展名 → 图标 CSS class */
function getFileIconClass(name) {
  const ext = '.' + name.split('.').pop().toLowerCase()
  if (['.py', '.pyw'].includes(ext)) return 'file-python'
  if (['.kt', '.kts'].includes(ext)) return 'file-default'
  if (['.java'].includes(ext)) return 'file-java'
  if (['.js', '.mjs', '.cjs', '.jsx'].includes(ext)) return 'file-js'
  if (['.ts', '.tsx'].includes(ext)) return 'file-ts'
  if (['.json'].includes(ext)) return 'file-json'
  if (['.md', '.markdown'].includes(ext)) return 'file-md'
  return 'file-default'
}

/** 检测语言 */
export function detectLanguage(filename) {
  const name = filename.toLowerCase()
  const baseName = name.split('/').pop()
  if (SPECIAL_FILE_LANG_MAP[baseName]) return SPECIAL_FILE_LANG_MAP[baseName]
  if (baseName.startsWith('.env')) return 'plaintext'
  if (['readme', 'license', 'notice', 'changelog'].includes(baseName)) return 'markdown'

  const ext = '.' + name.split('.').pop()
  return EXT_LANG_MAP[ext] || 'plaintext'
}

/** 应忽略的目录/文件 */
const IGNORE_DIRS = new Set([
  '.git', '.svn', '.hg', 'node_modules', '__pycache__', '.venv', 'venv',
  '.idea', '.vscode', '.vs', '.settings', '.gradle', 'build', 'dist',
  '.tox', '.mypy_cache', '.pytest_cache', '.eggs', '*.egg-info',
  '.next', '.nuxt', 'target', 'out', 'bin', 'obj',
])

const IGNORE_FILES = new Set([
  '.DS_Store', 'Thumbs.db', 'desktop.ini',
])

const MAX_FILE_SIZE = 512 * 1024 // 512KB
const CODE_EXTENSIONS = new Set(Object.keys(EXT_LANG_MAP))

function isSpecialFile(name) {
  const lower = name.toLowerCase()
  return Boolean(
    SPECIAL_FILE_LANG_MAP[lower]
    || lower.startsWith('.env')
    || ['readme', 'license', 'notice', 'changelog'].includes(lower),
  )
}

function shouldIgnore(name, kind) {
  if (kind === 'directory') {
    return IGNORE_DIRS.has(name)
  }
  if (IGNORE_FILES.has(name)) return true
  if (isSpecialFile(name)) return false
  const ext = '.' + name.split('.').pop().toLowerCase()
  return !CODE_EXTENSIONS.has(ext) && !name.includes('.')
}

/**
 * 递归扫描 FileSystemDirectoryHandle
 * @param {FileSystemDirectoryHandle} dirHandle
 * @param {string} basePath
 * @returns {Promise<Array<{path, name, kind, language, content, size}>>}
 */
export async function scanDirectory(dirHandle, basePath = '') {
  const entries = []

  for await (const [name, handle] of dirHandle.entries()) {
    if (shouldIgnore(name, handle.kind)) continue

    const path = basePath ? `${basePath}/${name}` : name

    if (handle.kind === 'directory') {
      const children = await scanDirectory(handle, path)
      entries.push({
        path,
        name,
        kind: 'directory',
        children,
      })
    } else {
      const language = detectLanguage(name)
      let size = 0
      let lines = 0
      let content = '文件内容未载入，当前仅同步结构信息。'
      let hasContent = false

      try {
        const file = await handle.getFile()
        size = file.size
        if (file.size <= MAX_FILE_SIZE) {
          content = await file.text()
          lines = content.split('\n').length
          hasContent = true
        } else {
          content = `文件过大（${Math.ceil(file.size / 1024)} KB），当前仅同步结构信息，未载入正文。`
        }
        entries.push({
          path,
          name,
          kind: 'file',
          language,
          content,
          size,
          lines,
          hasContent,
        })
      } catch {
        entries.push({
          path,
          name,
          kind: 'file',
          language,
          content,
          size,
          lines,
          hasContent,
        })
      }
    }
  }

  // 目录在前，文件在后，各自按名称排序
  entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1
    return a.name.localeCompare(b.name)
  })

  return entries
}

/**
 * 将扫描结果展平为文件列表
 */
export function flattenFiles(tree) {
  const files = []
  function walk(entries) {
    for (const entry of entries) {
      if (entry.kind === 'file' && entry.hasContent) {
        files.push({
          path: entry.path,
          language: entry.language,
          content: entry.content,
          size: entry.size,
        })
      } else if (entry.children) {
        walk(entry.children)
      }
    }
  }
  walk(tree)
  return files
}

/**
 * 将扫描结果展平为结构树元数据
 */
export function collectWorkspaceEntries(tree) {
  const entries = []

  function walk(items) {
    for (const entry of items) {
      if (entry.kind === 'directory') {
        entries.push({
          path: entry.path,
          kind: 'dir',
        })
        walk(entry.children || [])
        continue
      }

      entries.push({
        path: entry.path,
        kind: 'file',
        language: entry.language,
        size: entry.size || 0,
        lines: entry.lines || 0,
        has_content: Boolean(entry.hasContent),
      })
    }
  }

  walk(tree)
  return entries
}

/**
 * 将扁平结构节点转换为前端递归文件树
 */
export function buildTreeFromWorkspaceEntries(entries) {
  const root = []
  const nodeMap = new Map()

  function ensureDir(path) {
    if (!path) return { children: root }
    if (nodeMap.has(path)) return nodeMap.get(path)

    const name = path.split('/').pop()
    const parentPath = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
    const parent = ensureDir(parentPath)
    const node = {
      path,
      name,
      kind: 'directory',
      children: [],
    }
    parent.children.push(node)
    nodeMap.set(path, node)
    return node
  }

  for (const raw of [...(entries || [])].sort((a, b) => {
    const pathA = String(a.path || '')
    const pathB = String(b.path || '')
    return pathA.localeCompare(pathB)
  })) {
    const path = String(raw.path || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    if (!path) continue

    const kind = raw.kind === 'dir' ? 'directory' : 'file'
    const name = path.split('/').pop()
    const parentPath = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
    const parent = ensureDir(parentPath)

    if (kind === 'directory') {
      ensureDir(path)
      continue
    }

    if (nodeMap.has(path)) continue
    const node = {
      path,
      name,
      kind: 'file',
      language: raw.language || detectLanguage(name),
      content: '',
      size: raw.size || 0,
      lines: raw.lines || 0,
      hasContent: false,
      bridgeReadable: Boolean(raw.has_content),
      summary: raw.summary || '',
    }
    parent.children.push(node)
    nodeMap.set(path, node)
  }

  function sortEntries(items) {
    items.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1
      return a.name.localeCompare(b.name)
    })
    for (const item of items) {
      if (item.kind === 'directory') sortEntries(item.children || [])
    }
  }

  sortEntries(root)
  return root
}

/**
 * 文件树 UI 组件
 */
export class FileTree {
  constructor(container) {
    this.container = container
    this.tree = []
    this.fileMap = new Map() // path → entry
    this.activeFile = null
    this._onFileSelect = null
  }

  /** 注册文件选择回调 */
  onFileSelect(callback) {
    this._onFileSelect = callback
  }

  /** 根据路径获取文件内容 */
  getFileContent(path) {
    const entry = this.fileMap.get(path)
    return entry ? entry.content : ''
  }

  /** 获取文件语言 */
  getFileLanguage(path) {
    const entry = this.fileMap.get(path)
    return entry ? entry.language : 'plaintext'
  }

  /** 获取文件节点 */
  getFileEntry(path) {
    return this.fileMap.get(path) || null
  }

  /** 更新文件节点缓存 */
  updateFileEntry(path, patch = {}) {
    const entry = this.fileMap.get(path)
    if (!entry) return
    Object.assign(entry, patch)
  }

  /** 设置文件树数据并渲染 */
  setTree(tree) {
    this.tree = tree
    this.fileMap.clear()
    this.activeFile = null
    this._indexFiles(tree)
    this.render()
  }

  _indexFiles(entries) {
    for (const entry of entries) {
      if (entry.kind === 'file') {
        this.fileMap.set(entry.path, entry)
      } else if (entry.children) {
        this._indexFiles(entry.children)
      }
    }
  }

  /** 设置当前激活文件 */
  setActiveFile(path) {
    this.activeFile = path
    // 更新 UI 高亮
    this.container.querySelectorAll('.tree-item.active').forEach(el => el.classList.remove('active'))
    const target = this.container.querySelector(`[data-path="${CSS.escape(path)}"]`)
    if (target) {
      target.classList.add('active')
      // 展开父目录
      let parent = target.parentElement
      while (parent && parent !== this.container) {
        if (parent.classList.contains('tree-children')) {
          parent.classList.add('open')
          const prevSibling = parent.previousElementSibling
          if (prevSibling) {
            const chevron = prevSibling.querySelector('.chevron')
            if (chevron) chevron.classList.add('open')
          }
        }
        parent = parent.parentElement
      }
    }
  }

  /** 渲染文件树 */
  render() {
    if (!this.tree.length) {
      this.container.innerHTML = `
        <div class="empty-state">
          <i class="codicon codicon-folder-opened"></i>
          <p>点击「打开文件夹」加载项目</p>
          <p class="hint">工作区保留在本地，服务端只接收本轮上下文</p>
        </div>`
      return
    }

    this.container.innerHTML = ''
    const fragment = document.createDocumentFragment()
    this._renderEntries(this.tree, fragment, 0)
    this.container.appendChild(fragment)
  }

  _renderEntries(entries, parent, depth) {
    for (const entry of entries) {
      if (entry.kind === 'directory') {
        this._renderFolder(entry, parent, depth)
      } else {
        this._renderFile(entry, parent, depth)
      }
    }
  }

  _renderFolder(entry, parent, depth) {
    const item = document.createElement('div')
    item.className = 'tree-item folder'
    item.dataset.path = entry.path
    item.innerHTML = `
      ${'<span class="indent"></span>'.repeat(depth)}
      <span class="chevron codicon codicon-chevron-right"></span>
      <span class="icon folder"><i class="codicon codicon-folder"></i></span>
      <span class="name">${this._escapeHtml(entry.name)}</span>
      <span class="tree-file-count">${this._countFiles(entry.children)}</span>`

    const childContainer = document.createElement('div')
    childContainer.className = 'tree-children'

    item.addEventListener('click', (e) => {
      e.stopPropagation()
      const isOpen = childContainer.classList.toggle('open')
      const chevron = item.querySelector('.chevron')
      chevron.classList.toggle('open', isOpen)
      const folderIcon = item.querySelector('.icon i')
      folderIcon.className = isOpen ? 'codicon codicon-folder-opened' : 'codicon codicon-folder'
    })

    parent.appendChild(item)
    this._renderEntries(entry.children || [], childContainer, depth + 1)
    parent.appendChild(childContainer)
  }

  _renderFile(entry, parent, depth) {
    const item = document.createElement('div')
    item.className = 'tree-item file'
    if (entry.path === this.activeFile) item.classList.add('active')
    item.dataset.path = entry.path

    const iconClass = getFileIconClass(entry.name)
    item.innerHTML = `
      ${'<span class="indent"></span>'.repeat(depth)}
      <span class="chevron hidden"></span>
      <span class="icon ${iconClass}"><i class="codicon codicon-file"></i></span>
      <span class="name">${this._escapeHtml(entry.name)}</span>`

    item.addEventListener('click', (e) => {
      e.stopPropagation()
      this.setActiveFile(entry.path)
      this._onFileSelect?.(entry.path, entry)
    })

    parent.appendChild(item)
  }

  _countFiles(entries) {
    let count = 0
    for (const entry of (entries || [])) {
      if (entry.kind === 'file') count++
      else if (entry.children) count += this._countFiles(entry.children)
    }
    return count
  }

  _escapeHtml(text) {
    const div = document.createElement('div')
    div.textContent = text
    return div.innerHTML
  }
}
