/**
 * 代码编辑器组件 - Monaco Editor 封装
 */

import * as monaco from 'monaco-editor'

// Web Worker 配置（Vite 环境）
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'
import JsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker'
import CssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker'
import HtmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker'
import TsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker'

self.MonacoEnvironment = {
  getWorker(_, label) {
    if (label === 'json') return new JsonWorker()
    if (label === 'css' || label === 'scss' || label === 'less') return new CssWorker()
    if (label === 'html' || label === 'handlebars' || label === 'razor') return new HtmlWorker()
    if (label === 'typescript' || label === 'javascript') return new TsWorker()
    return new EditorWorker()
  },
}

/** 文件语言 → Monaco 语言 ID */
const MONACO_LANG_MAP = {
  python: 'python',
  javascript: 'javascript',
  typescript: 'typescript',
  kotlin: 'kotlin',
  java: 'java',
  c: 'c',
  cpp: 'cpp',
  go: 'go',
  rust: 'rust',
  ruby: 'ruby',
  php: 'php',
  json: 'json',
  markdown: 'markdown',
  html: 'html',
  css: 'css',
  xml: 'xml',
  yaml: 'yaml',
  shell: 'shell',
  bat: 'bat',
  sql: 'sql',
  plaintext: 'plaintext',
  ini: 'ini',
  toml: 'plaintext',
  dockerfile: 'dockerfile',
  gradle: 'plaintext',
  groovy: 'plaintext',
}

function normalizeProjectPath(projectPath) {
  return String(projectPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

function detectEditorLanguage(projectPath) {
  const path = normalizeProjectPath(projectPath).toLowerCase()
  const baseName = path.split('/').pop() || ''
  if (baseName === 'dockerfile') return 'dockerfile'
  if (baseName === 'gradlew') return 'shell'
  if (baseName === 'gradlew.bat') return 'bat'
  if (baseName === '.editorconfig') return 'ini'
  if (baseName.endsWith('.gradle') || baseName.endsWith('.gradle.kts')) return 'gradle'
  if (baseName.startsWith('.env')) return 'plaintext'

  const ext = baseName.includes('.') ? `.${baseName.split('.').pop()}` : ''
  const extMap = {
    '.py': 'python',
    '.pyw': 'python',
    '.js': 'javascript',
    '.mjs': 'javascript',
    '.cjs': 'javascript',
    '.jsx': 'javascript',
    '.ts': 'typescript',
    '.tsx': 'typescript',
    '.kt': 'kotlin',
    '.kts': 'kotlin',
    '.java': 'java',
    '.c': 'c',
    '.h': 'c',
    '.cpp': 'cpp',
    '.hpp': 'cpp',
    '.cc': 'cpp',
    '.go': 'go',
    '.rs': 'rust',
    '.rb': 'ruby',
    '.php': 'php',
    '.json': 'json',
    '.md': 'markdown',
    '.markdown': 'markdown',
    '.html': 'html',
    '.htm': 'html',
    '.css': 'css',
    '.scss': 'css',
    '.less': 'css',
    '.xml': 'xml',
    '.yaml': 'yaml',
    '.yml': 'yaml',
    '.toml': 'toml',
    '.properties': 'ini',
    '.sh': 'shell',
    '.bash': 'shell',
    '.bat': 'bat',
    '.cmd': 'bat',
    '.sql': 'sql',
    '.txt': 'plaintext',
    '.cfg': 'ini',
    '.ini': 'ini',
    '.conf': 'ini',
  }
  return extMap[ext] || 'plaintext'
}

export class CodeEditor {
  constructor(container, tabBar) {
    this.container = container
    this.tabBar = tabBar
    this.editor = null
    this.diffEditor = null
    this.diffEditorEl = null
    this.previewState = null
    this.tabs = []
    this.activeTab = null
    this.welcomeScreen = container.querySelector('.welcome-screen')
    this._onCursorChange = null

    this._initEditor()
    this._initTabEvents()
  }

  /** 注册光标变化回调 */
  onCursorChange(callback) {
    this._onCursorChange = callback
  }

  _initEditor() {
    // 创建编辑器容器
    this.editorEl = document.createElement('div')
    this.editorEl.style.cssText = 'width:100%;height:100%;display:none;'
    this.container.appendChild(this.editorEl)

    this.editor = monaco.editor.create(this.editorEl, {
      value: '',
      language: 'plaintext',
      theme: 'vs-dark',
      readOnly: true,
      automaticLayout: true,
      minimap: { enabled: true, maxColumn: 80 },
      fontSize: 13,
      fontFamily: "'JetBrains Mono', 'Cascadia Code', 'Fira Code', Consolas, monospace",
      fontLigatures: true,
      lineNumbers: 'on',
      renderWhitespace: 'selection',
      scrollBeyondLastLine: false,
      wordWrap: 'off',
      cursorBlinking: 'smooth',
      smoothScrolling: true,
      padding: { top: 8 },
      bracketPairColorization: { enabled: true },
      guides: { bracketPairs: true },
    })

    this.diffEditorEl = document.createElement('div')
    this.diffEditorEl.style.cssText = 'width:100%;height:100%;display:none;'
    this.container.appendChild(this.diffEditorEl)
    this.diffEditor = monaco.editor.createDiffEditor(this.diffEditorEl, {
      readOnly: true,
      originalEditable: false,
      automaticLayout: true,
      renderSideBySide: true,
      scrollBeyondLastLine: false,
      minimap: { enabled: true, maxColumn: 80 },
      fontSize: 13,
      fontFamily: "'JetBrains Mono', 'Cascadia Code', 'Fira Code', Consolas, monospace",
      fontLigatures: true,
      renderWhitespace: 'selection',
      smoothScrolling: true,
      padding: { top: 8 },
    })

    // 光标位置变化
    this.editor.onDidChangeCursorPosition((e) => {
      this._onCursorChange?.({
        line: e.position.lineNumber,
        column: e.position.column,
      })
    })
  }

  _initTabEvents() {
    this.tabBar.addEventListener('click', (e) => {
      const tabEl = e.target.closest('.tab-item')
      if (!tabEl) return

      // 关闭按钮
      if (e.target.closest('.tab-close')) {
        e.stopPropagation()
        this.closeTab(tabEl.dataset.path)
        return
      }

      // 切换 Tab
      this.activateTab(tabEl.dataset.path)
    })
  }

  /** 打开或切换到一个文件 */
  openFile(path, content, language = 'plaintext') {
    this.clearEditPreview({ restoreActive: false })
    // 隐藏欢迎页
    if (this.welcomeScreen) {
      this.welcomeScreen.style.display = 'none'
    }
    this.editorEl.style.display = 'block'

    // 查找已有 Tab
    let tab = this.tabs.find(t => t.path === path)
    if (tab) {
      if (tab.model.getValue() !== content) {
        tab.model.setValue(content)
      }
      tab.language = language
      this.activateTab(path)
      return
    }

    // 创建 Monaco Model
    const monacoLang = MONACO_LANG_MAP[language] || 'plaintext'
    const uri = monaco.Uri.parse(`file:///${path}`)
    let model = monaco.editor.getModel(uri)
    if (model) {
      model.setValue(content)
    } else {
      model = monaco.editor.createModel(content, monacoLang, uri)
    }

    // 添加 Tab
    const name = path.split('/').pop()
    tab = { path, name, language, model }
    this.tabs.push(tab)
    this._renderTab(tab)
    this.activateTab(path)
  }

  /** 激活指定 Tab */
  activateTab(path) {
    this.clearEditPreview({ restoreActive: false })
    const tab = this.tabs.find(t => t.path === path)
    if (!tab) return

    this.activeTab = tab
    this.container.querySelectorAll('.settings-view').forEach((el) => {
      el.style.display = 'none'
    })

    if (tab.isCustom) {
      this.editor.setModel(null)
      this.editorEl.style.display = 'none'
      if (this.welcomeScreen) this.welcomeScreen.style.display = 'none'
      tab.element.style.display = ''
    } else {
      this.editor.setModel(tab.model)
      this.editorEl.style.display = 'block'
      if (this.welcomeScreen) this.welcomeScreen.style.display = 'none'
    }

    // 更新 Tab UI
    this.tabBar.querySelectorAll('.tab-item').forEach(el => {
      el.classList.toggle('active', el.dataset.path === path)
    })
  }

  /** 关闭 Tab */
  closeTab(path) {
    this.clearEditPreview({ restoreActive: false })
    const index = this.tabs.findIndex(t => t.path === path)
    if (index === -1) return

    const tab = this.tabs[index]
    if (tab.model) tab.model.dispose()
    if (tab.isCustom && tab.element) tab.element.style.display = 'none'
    this.tabs.splice(index, 1)

    // 移除 Tab DOM
    const tabEl = this.tabBar.querySelector(`[data-path="${CSS.escape(path)}"]`)
    if (tabEl) tabEl.remove()

    // 切换到相邻 Tab 或显示欢迎页
    if (this.activeTab?.path === path) {
      if (this.tabs.length > 0) {
        const nextIndex = Math.min(index, this.tabs.length - 1)
        this.activateTab(this.tabs[nextIndex].path)
      } else {
        this.activeTab = null
        this.editor.setModel(null)
        this.editorEl.style.display = 'none'
        if (this.welcomeScreen) this.welcomeScreen.style.display = ''
      }
    }
  }

  /** 获取当前激活文件路径 */
  getActivePath() {
    return this.activeTab?.isCustom ? '' : this.activeTab?.path || ''
  }

  /** 获取当前激活文件语言 */
  getActiveLanguage() {
    return this.activeTab?.language || ''
  }

  getEditPreviewPath() {
    return this.previewState?.path || ''
  }

  showEditPreview(preview, { path = '' } = {}) {
    const files = Array.isArray(preview?.files) ? preview.files : []
    const requestedPath = normalizeProjectPath(path)
    const activePath = requestedPath || normalizeProjectPath(this.getActivePath())
    const readyFiles = files.filter((file) => (
      file?.status === 'ready'
      && typeof file.before === 'string'
      && typeof file.after === 'string'
      && file.before !== file.after
    ))
    const file = readyFiles.find((item) => normalizeProjectPath(item.path) === activePath) || readyFiles[0]
    if (!file) return null

    this.clearEditPreview({ restoreActive: false })
    this.container.querySelectorAll('.settings-view').forEach((el) => {
      el.style.display = 'none'
    })
    for (const tab of this.tabs) {
      if (tab.isCustom && tab.element) tab.element.style.display = 'none'
    }

    const projectPath = normalizeProjectPath(file.path)
    const language = detectEditorLanguage(projectPath)
    const monacoLang = MONACO_LANG_MAP[language] || 'plaintext'
    const safeId = encodeURIComponent(String(preview?.id || Date.now()))
    const safePath = projectPath.split('/').map((part) => encodeURIComponent(part)).join('/')
    const originalModel = monaco.editor.createModel(
      String(file.before || ''),
      monacoLang,
      monaco.Uri.parse(`agent-preview://original/${safeId}/${safePath}`),
    )
    const modifiedModel = monaco.editor.createModel(
      String(file.after || ''),
      monacoLang,
      monaco.Uri.parse(`agent-preview://modified/${safeId}/${safePath}`),
    )

    this.previewState = {
      id: String(preview?.id || ''),
      path: projectPath,
      language,
      originalModel,
      modifiedModel,
    }
    this.editorEl.style.display = 'none'
    this.diffEditorEl.style.display = 'block'
    if (this.welcomeScreen) this.welcomeScreen.style.display = 'none'
    this.diffEditor.setModel({ original: originalModel, modified: modifiedModel })
    requestAnimationFrame(() => this.diffEditor?.layout())
    return { path: projectPath, language }
  }

  clearEditPreview({ previewId = '', restoreActive = true } = {}) {
    if (!this.previewState) return false
    if (previewId && this.previewState.id && this.previewState.id !== previewId) {
      return false
    }

    const { originalModel, modifiedModel } = this.previewState
    this.diffEditor?.setModel(null)
    originalModel?.dispose?.()
    modifiedModel?.dispose?.()
    this.previewState = null
    if (this.diffEditorEl) this.diffEditorEl.style.display = 'none'

    if (!restoreActive) return true

    if (this.activeTab?.isCustom) {
      this.editor?.setModel(null)
      this.editorEl.style.display = 'none'
      if (this.welcomeScreen) this.welcomeScreen.style.display = 'none'
      if (this.activeTab.element) this.activeTab.element.style.display = ''
      return true
    }

    if (this.activeTab?.model) {
      this.editor.setModel(this.activeTab.model)
      this.editorEl.style.display = 'block'
      if (this.welcomeScreen) this.welcomeScreen.style.display = 'none'
      requestAnimationFrame(() => this.editor?.layout())
      return true
    }

    this.editor?.setModel(null)
    this.editorEl.style.display = 'none'
    if (this.welcomeScreen) this.welcomeScreen.style.display = ''
    return true
  }

  hasTab(path) {
    return this.tabs.some((tab) => tab.path === path)
  }

  updateTabContent(path, content, language = 'plaintext') {
    const tab = this.tabs.find((item) => item.path === path)
    if (!tab) return false

    if (tab.model.getValue() !== content) {
      tab.model.setValue(content)
    }

    const monacoLang = MONACO_LANG_MAP[language] || 'plaintext'
    monaco.editor.setModelLanguage(tab.model, monacoLang)
    tab.language = language
    return true
  }

  openCustomTab(path, name, element) {
    if (!path || !element) return
    if (this.welcomeScreen) {
      this.welcomeScreen.style.display = 'none'
    }

    let tab = this.tabs.find((item) => item.path === path)
    if (!tab) {
      tab = {
        path,
        name,
        language: 'custom',
        model: null,
        isCustom: true,
        element,
      }
      this.tabs.push(tab)
      this._renderTab(tab)
    } else {
      tab.name = name
      tab.element = element
    }
    this.activateTab(path)
  }

  /** 清空全部标签页 */
  clearTabs() {
    this.clearEditPreview({ restoreActive: false })
    for (const tab of this.tabs) {
      if (tab.model) tab.model.dispose()
      if (tab.isCustom && tab.element) tab.element.style.display = 'none'
    }
    this.tabs = []
    this.activeTab = null
    this.tabBar.innerHTML = ''
    if (this.editor) this.editor.setModel(null)
    this.editorEl.style.display = 'none'
    if (this.diffEditorEl) this.diffEditorEl.style.display = 'none'
    if (this.welcomeScreen) this.welcomeScreen.style.display = ''
  }

  /** 渲染 Tab DOM 元素 */
  _renderTab(tab) {
    const el = document.createElement('div')
    el.className = 'tab-item'
    el.dataset.path = tab.path
    el.innerHTML = `
      <span class="tab-name">${this._escapeHtml(tab.name)}</span>
      <span class="tab-close"><i class="codicon codicon-close"></i></span>`
    el.title = tab.path
    this.tabBar.appendChild(el)
  }

  openCustomTab(id, name, element) {
    if (this.welcomeScreen) this.welcomeScreen.style.display = 'none';
    this.editorEl.style.display = 'none';

    let tab = this.tabs.find(t => t.path === id);
    if (!tab) {
      tab = { path: id, name, isCustom: true, element };
      this.tabs.push(tab);
      this._renderTab(tab);
    }
    this.activateTab(id);
  }

  setTheme(isDark) {
    if (this.editor) {
      monaco.editor.setTheme(isDark ? 'vs-dark' : 'vs');
    }
  }

  /** 调整编辑器大小（Split.js 拖拽时调用） */
  layout() {
    if (this.editor) {
      this.editor.layout()
    }
    if (this.diffEditor) {
      this.diffEditor.layout()
    }
  }

  _escapeHtml(text) {
    const div = document.createElement('div')
    div.textContent = text
    return div.innerHTML
  }
}
