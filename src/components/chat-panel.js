import { marked } from 'marked'
import hljs from 'highlight.js/lib/core'
import python from 'highlight.js/lib/languages/python'
import javascript from 'highlight.js/lib/languages/javascript'
import java from 'highlight.js/lib/languages/java'
import json from 'highlight.js/lib/languages/json'
import bash from 'highlight.js/lib/languages/bash'
import xml from 'highlight.js/lib/languages/xml'
import css from 'highlight.js/lib/languages/css'
import 'highlight.js/styles/vs2015.css'

hljs.registerLanguage('python', python)
hljs.registerLanguage('javascript', javascript)
hljs.registerLanguage('java', java)
hljs.registerLanguage('json', json)
hljs.registerLanguage('bash', bash)
hljs.registerLanguage('xml', xml)
hljs.registerLanguage('html', xml)
hljs.registerLanguage('css', css)

marked.setOptions({
  highlight(code, lang) {
    if (lang && hljs.getLanguage(lang)) {
      try { return hljs.highlight(code, { language: lang }).value } catch {}
    }
    return code
  },
  breaks: true,
  gfm: true,
})

export class ChatPanel {
  constructor(elements) {
    this.messagesEl = elements.messages
    this.inputEl = elements.input
    this.sendBtn = elements.sendBtn
    this.clearBtn = elements.clearBtn
    this.settingsBtn = elements.settingsBtn
    this.settingsPanel = elements.settingsPanel
    this.contextFilesEl = elements.contextFiles
    this.repoMapBtn = elements.repoMapBtn
    this.repoMapPanel = elements.repoMapPanel
    this.repoMapContent = elements.repoMapContent
    this.addActiveFileBtn = elements.addActiveFileBtn
    this.clearContextFilesBtn = elements.clearContextFilesBtn
    this.settingsMeta = elements.settingsMeta

    this.activeFile = ''
    this.chatFiles = []
    this.repoMapText = ''
    this.onSend = null
    this.onAddActiveFile = null

    this._initEvents()
    this._renderContextFiles()
  }

  _initEvents() {
    this.sendBtn.addEventListener('click', () => this._handleSend())
    this.inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        this._handleSend()
      }
    })
    this.inputEl.addEventListener('input', () => {
      this.inputEl.style.height = 'auto'
      this.inputEl.style.height = Math.min(this.inputEl.scrollHeight, 120) + 'px'
    })
    this.clearBtn.addEventListener('click', () => this.reset())
    this.settingsBtn.addEventListener('click', () => this.settingsPanel.classList.toggle('hidden'))
    this.repoMapBtn.addEventListener('click', () => this.repoMapPanel.classList.toggle('hidden'))
    this.addActiveFileBtn.addEventListener('click', () => this.onAddActiveFile?.())
    this.clearContextFilesBtn.addEventListener('click', () => {
      this.chatFiles = []
      this._renderContextFiles()
    })
  }

  setSendHandler(handler) {
    this.onSend = handler
  }

  setAddActiveFileHandler(handler) {
    this.onAddActiveFile = handler
  }

  setActiveFile(path) {
    this.activeFile = path || ''
    this._renderContextFiles()
  }

  setContextFiles(paths) {
    this.chatFiles = Array.from(new Set((paths || []).filter(Boolean)))
    this._renderContextFiles()
  }

  setRepoMap(text) {
    this.repoMapText = text || '尚未生成 repo-map。'
    this.repoMapContent.textContent = this.repoMapText
  }

  setSettingsMeta(text) {
    this.settingsMeta.textContent = text || ''
  }

  appendHistory(messages) {
    this.messagesEl.innerHTML = ''
    for (const item of messages || []) {
      this._addMessage(item.role, item.content)
    }
    if (!messages?.length) {
      this.messagesEl.innerHTML = `
        <div class="chat-welcome">
          <i class="codicon codicon-hubot"></i>
          <p>你好，我是远程 Agent。</p>
          <p class="hint">请先登录，然后打开项目并开始提问。</p>
        </div>`
    }
  }

  reset() {
    this.inputEl.value = ''
    this.appendHistory([])
  }

  addAssistantMessage(text) {
    return this._addMessage('assistant', text, { streaming: false })
  }

  addUserMessage(text) {
    return this._addMessage('user', text, { streaming: false })
  }

  beginAssistantStream() {
    const messageEl = this._addMessage('assistant', '', { streaming: true })
    return {
      update: (text) => {
        messageEl.innerHTML = this._renderMarkdown(text || '') + '<span class="streaming-cursor"></span>'
        this._scrollToBottom()
      },
      finish: (text, stats = null) => {
        messageEl.innerHTML = this._renderMarkdown(text || '')
        if (stats) {
          const statsEl = document.createElement('div')
          statsEl.style.cssText = 'margin-top:8px;padding-top:6px;border-top:1px solid var(--border);font-size:11px;color:var(--text-secondary);'
          const items = []
          if (stats.input_tokens) items.push(`上下文 ${stats.input_tokens} tok`)
          if (stats.generated_tokens) items.push(`生成 ${stats.generated_tokens} tok`)
          if (stats.read_count) items.push(`片段 ${stats.read_count}`)
          statsEl.textContent = items.join(' · ')
          messageEl.appendChild(statsEl)
        }
        this._scrollToBottom()
      },
      error: (message) => {
        messageEl.innerHTML = `<p>❌ ${this._escapeHtml(message)}</p>`
        this._scrollToBottom()
      },
    }
  }

  _handleSend() {
    const question = this.inputEl.value.trim()
    if (!question) return
    this.inputEl.value = ''
    this.inputEl.style.height = 'auto'
    this.addUserMessage(question)
    this.onSend?.(question)
  }

  _addMessage(role, content, opts = {}) {
    const welcome = this.messagesEl.querySelector('.chat-welcome')
    if (welcome) welcome.remove()
    const el = document.createElement('div')
    el.className = `message ${role}`
    if (role === 'user') {
      el.textContent = content
    } else if (opts.streaming) {
      el.innerHTML = '<span class="streaming-cursor"></span>'
    } else {
      el.innerHTML = this._renderMarkdown(content)
    }
    this.messagesEl.appendChild(el)
    this._scrollToBottom()
    return el
  }

  _renderContextFiles() {
    if (!this.chatFiles.length) {
      this.contextFilesEl.innerHTML = '<span class="context-empty">暂无 in-chat files</span>'
    } else {
      this.contextFilesEl.innerHTML = this.chatFiles.map((projectPath) => `
        <button class="context-chip" data-path="${this._escapeHtml(projectPath)}" title="${this._escapeHtml(projectPath)}">
          <span>${this._escapeHtml(projectPath.split('/').pop())}</span>
          <i class="codicon codicon-close"></i>
        </button>`).join('')
    }
    this.contextFilesEl.querySelectorAll('.context-chip').forEach((el) => {
      el.addEventListener('click', () => {
        const projectPath = el.dataset.path || ''
        this.chatFiles = this.chatFiles.filter((item) => item !== projectPath)
        this._renderContextFiles()
      })
    })
    const activeIncluded = this.activeFile && this.chatFiles.includes(this.activeFile)
    this.addActiveFileBtn.classList.toggle('active', Boolean(activeIncluded))
  }

  _renderMarkdown(text) {
    try {
      return marked.parse(text)
    } catch {
      return `<p>${this._escapeHtml(text)}</p>`
    }
  }

  _escapeHtml(text) {
    const div = document.createElement('div')
    div.textContent = text
    return div.innerHTML
  }

  _scrollToBottom() {
    requestAnimationFrame(() => {
      this.messagesEl.scrollTop = this.messagesEl.scrollHeight
    })
  }
}
