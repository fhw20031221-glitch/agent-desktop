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
      try {
        return hljs.highlight(code, { language: lang }).value
      } catch {}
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
    this.modeAskBtn = elements.modeAskBtn
    this.modeCodeBtn = elements.modeCodeBtn
    this.modelSelect = elements.modelSelect

    this.activeFile = ''
    this.chatFiles = []
    this.repoMapText = ''
    this.models = []
    this.mode = 'ask'
    this.onSend = null
    this.onAddActiveFile = null
    this.onContextFilesChange = null

    this._initEvents()
    this._renderContextFiles()
    this._syncModeUi()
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
      this.inputEl.style.height = `${Math.min(this.inputEl.scrollHeight, 120)}px`
    })
    this.clearBtn.addEventListener('click', () => this.reset())
    this.repoMapBtn.addEventListener('click', () => this.repoMapPanel.classList.toggle('hidden'))
    this.addActiveFileBtn.addEventListener('click', () => this.onAddActiveFile?.())
    this.clearContextFilesBtn.addEventListener('click', () => {
      this.chatFiles = []
      this._renderContextFiles()
      this.onContextFilesChange?.([...this.chatFiles])
    })
    this.modeAskBtn?.addEventListener('click', () => this.setMode('ask'))
    this.modeCodeBtn?.addEventListener('click', () => this.setMode('code'))
  }

  setSendHandler(handler) {
    this.onSend = handler
  }

  setAbortHandler(handler) {
    this.onAbort = handler
  }

  setAddActiveFileHandler(handler) {
    this.onAddActiveFile = handler
  }

  setContextFilesChangeHandler(handler) {
    this.onContextFilesChange = handler
  }

  getMode() {
    return this.mode
  }

  setMode(mode) {
    this.mode = mode === 'code' ? 'code' : 'ask'
    this._syncModeUi()
  }

  setSessionState({ mode = this.mode, chatFiles = [], repoMap = '' } = {}) {
    this.setMode(mode)
    this.setContextFiles(chatFiles)
    this.setRepoMap(repoMap)
  }

  setActiveFile(path) {
    this.activeFile = path || ''
    this._renderContextFiles()
  }

  setContextFiles(paths) {
    this.chatFiles = Array.from(new Set((paths || []).filter(Boolean)))
    this._renderContextFiles()
    this.onContextFilesChange?.([...this.chatFiles])
  }

  setRepoMap(text) {
    this.repoMapText = text || '尚未生成 repo-map。'
    this.repoMapContent.textContent = this.repoMapText
  }

  setModels(models, selectedModelKey = '') {
    this.models = Array.isArray(models) ? models : []
    if (!this.modelSelect) return

    const currentKey = selectedModelKey || this.modelSelect.value || ''
    const defaultModel = this.models.find((item) => item.is_default) || this.models[0]
    const nextKey = this.models.some((item) => item.model_key === currentKey)
      ? currentKey
      : defaultModel?.model_key || ''

    if (!this.models.length) {
      this.modelSelect.innerHTML = '<option value="">无可用模型</option>'
      this.modelSelect.disabled = true
      return
    }

    this.modelSelect.disabled = false
    this.modelSelect.innerHTML = this.models.map((item) => {
      const label = item.display_name || item.model_key
      const suffix = item.is_default ? ' 默认' : ''
      return `<option value="${this._escapeHtml(item.model_key)}">${this._escapeHtml(label + suffix)}</option>`
    }).join('')
    this.modelSelect.value = nextKey
  }

  getSelectedModelKey() {
    return this.modelSelect?.value || ''
  }

  setSettingsMeta(text) {
    this.settingsMeta.textContent = text || ''
  }

  appendHistory(messages) {
    this.messagesEl.innerHTML = ''
    for (const item of messages || []) {
      this._appendHistoryMessage(item)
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
    this.inputEl.style.height = 'auto'
    this.appendHistory([])
  }

  addAssistantMessage(text) {
    return this._addMessage('assistant', text)
  }

  addLocalSystemMessage(payload) {
    let text = ''
    if (typeof payload === 'string') {
      text = payload
    } else if (payload && typeof payload === 'object') {
      const lines = []
      if (payload.title) lines.push(`**${payload.title}**`)
      if (payload.body) lines.push('', String(payload.body))
      if (Array.isArray(payload.paths) && payload.paths.length) {
        lines.push('', ...payload.paths.map((item) => `- ${item}`))
      }
      text = lines.join('\n').trim()
    }
    return this._addMessage('assistant', text || '本地操作完成。', { system: true })
  }

  addUserMessage(text) {
    return this._addMessage('user', text)
  }

  beginAssistantStream({ mode = this.mode } = {}) {
    const messageEl = this._createMessageShell('assistant')
    const state = {
      mode,
      steps: [],
      responseText: '',
      isRunning: true,
      stats: null,
      nextActions: [],
      preview: null,
      summaryOpen: true,
      reasoningText: '',
      reasoningOpen: false,
      cancelMessage: '',
      errorMessage: '',
    }
    messageEl._renderState = state
    this._renderMessageState(messageEl)

    this._setRunningState(true)

    const finishWithResult = (result, options = {}) => {
      this._setRunningState(false)
      state.isRunning = false
      state.errorMessage = ''
      state.mode = result?.mode || state.mode
      if (typeof result?.response === 'string') {
        state.responseText = result.response
      }
      state.stats = result?.stats || null
      state.nextActions = Array.isArray(result?.next_actions) ? result.next_actions : []
      if (state.steps.length === 0 && Array.isArray(result?.execution_summary?.steps)) {
        state.steps = result.execution_summary.steps
      }
      if (typeof result?.reasoning?.content === 'string') {
        state.reasoningText = result.reasoning.content
      }

      const preview = options.preview || result?.preview || null
      if (preview) {
        state.preview = {
          ...preview,
          state: preview.state || 'pending',
          busy: Boolean(preview.busy),
          applyMessage: preview.applyMessage || '',
          applyError: preview.applyError || '',
          cancelMessage: preview.cancelMessage || '',
        }
      }

      state.summaryOpen = false
      this._renderMessageState(messageEl)
    }

    return {
      addActivity: (step) => {
        if (!step) return
        state.steps.push({
          phase: step.phase || '',
          title: step.title || '处理中',
          detail: step.detail || '',
          status: step.status || 'running',
        })
        state.summaryOpen = true
        this._renderMessageState(messageEl)
      },
      activity: (step) => {
        if (!step) return
        state.steps.push({
          phase: step?.phase || '',
          title: step?.title || '处理中',
          detail: step?.detail || '',
          status: step?.status || 'running',
        })
        state.summaryOpen = true
        this._renderMessageState(messageEl)
      },
      setPartial: (text) => {
        state.responseText = text || ''
        this._renderMessageState(messageEl)
      },
      partial: (text) => {
        state.responseText = text || ''
        this._renderMessageState(messageEl)
      },
      reasoning: (text) => {
        state.reasoningText = text || ''
        this._renderMessageState(messageEl)
      },
      finish: finishWithResult,
      cancel: (message = '已停止生成。') => {
        this._setRunningState(false)
        state.isRunning = false
        state.cancelMessage = message
        state.summaryOpen = false
        this._renderMessageState(messageEl)
      },
      error: (message) => {
        this._setRunningState(false)
        state.isRunning = false
        state.errorMessage = message || '请求失败'
        state.summaryOpen = true
        this._renderMessageState(messageEl)
      },
    }
  }

  cancelRunning(message = '已停止生成。') {
    this._setRunningState(false)
    this.messagesEl.querySelectorAll('.message').forEach((messageEl) => {
      const state = messageEl._renderState
      if (!state?.isRunning) return
      state.isRunning = false
      state.cancelMessage = message
      state.summaryOpen = false
      this._renderMessageState(messageEl)
    })
  }

  _setRunningState(isRunning) {
    this.isRunning = isRunning
    if (isRunning) {
      this.sendBtn.classList.add('running')
      this.sendBtn.innerHTML = '<i class="codicon codicon-debug-stop"></i>'
    } else {
      this.sendBtn.classList.remove('running')
      this.sendBtn.innerHTML = '<i class="codicon codicon-send"></i>'
    }
  }

  _handleSend() {
    if (this.isRunning) {
      this.onAbort?.()
      return
    }
    const question = this.inputEl.value.trim()
    if (!question) return
    this.inputEl.value = ''
    this.inputEl.style.height = 'auto'
    this.addUserMessage(question)
    this.onSend?.({ question, mode: this.mode })
  }

  _appendHistoryMessage(item) {
    if (!item) return
    if (item.role === 'user') {
      this._addMessage('user', item.content || '')
      return
    }

    const metadata = item.metadata || {}
    const messageEl = this._createMessageShell('assistant')
    messageEl._renderState = {
      mode: metadata.mode || 'ask',
      steps: Array.isArray(metadata.execution_summary?.steps) ? metadata.execution_summary.steps : [],
      responseText: item.content || '',
      isRunning: false,
      stats: null,
      nextActions: Array.isArray(metadata.next_actions) ? metadata.next_actions : [],
      reasoningText: typeof metadata.reasoning?.content === 'string' ? metadata.reasoning.content : '',
      reasoningOpen: false,
      cancelMessage: '',
      preview: metadata.edit_plan_status === 'ready'
        ? {
            historic: true,
            files: [],
            summaryText: Array.isArray(metadata.edit_paths) && metadata.edit_paths.length
              ? `历史消息曾生成 ${metadata.edit_paths.length} 个文件的修改草案`
              : '历史消息曾生成修改草案',
            note: Array.isArray(metadata.edit_paths) && metadata.edit_paths.length
              ? `涉及文件：${metadata.edit_paths.join(', ')}`
              : '历史消息不恢复可应用 patch 按钮。',
            diffText: '',
          }
        : null,
      summaryOpen: false,
      errorMessage: '',
    }
    this._renderMessageState(messageEl)
  }

  _createMessageShell(role, opts = {}) {
    const welcome = this.messagesEl.querySelector('.chat-welcome')
    if (welcome) welcome.remove()

    const el = document.createElement('div')
    el.className = `message ${role}`
    if (opts.system) {
      el.classList.add('system')
    }
    this.messagesEl.appendChild(el)
    this._scrollToBottom()
    return el
  }

  _addMessage(role, content, opts = {}) {
    const el = this._createMessageShell(role, opts)
    if (role === 'user') {
      el.textContent = content
    } else {
      el.innerHTML = this._renderMarkdown(content)
    }
    this._scrollToBottom()
    return el
  }

  _renderMessageState(messageEl) {
    const state = messageEl._renderState || {}
    const html = []

    if (state.steps?.length) {
      html.push(this._renderSummaryBlock(state.steps, state.isRunning, state.summaryOpen))
    }

    if (state.errorMessage) {
      html.push(`<p>❌ ${this._escapeHtml(state.errorMessage)}</p>`)
    } else if (state.responseText) {
      html.push(this._renderMarkdown(state.responseText))
    } else if (state.isRunning && !state.steps?.length) {
      html.push('<div class="running-text">正在处理...</div>')
    }

    if (state.reasoningText) {
      html.push(this._renderReasoningBlock(state.reasoningText, state.reasoningOpen))
    }

    if (state.nextActions?.length) {
      html.push(this._renderNextActions(state.nextActions))
    }

    if (state.preview) {
      html.push(this._renderPreviewCard(state.preview))
    }

    if (state.stats && !state.errorMessage) {
      html.push(this._renderStats(state.stats))
    }

    if (state.cancelMessage && !state.errorMessage) {
      html.push(`<div class="message-stats">${this._escapeHtml(state.cancelMessage)}</div>`)
    }

    if (state.isRunning) {
      html.push('<span class="streaming-cursor"></span>')
    }

    messageEl.innerHTML = html.join('')
    this._bindSummaryToggle(messageEl)
    this._bindReasoningToggle(messageEl)
    this._bindPreviewActions(messageEl)
    this._scrollToBottom()
  }

  _renderSummaryBlock(steps, isRunning, isOpen = false) {
    const latestTitle = steps[steps.length - 1]?.title || ''
    const headerLabel = isRunning
      ? `工作链 (${steps.length} 步) · ${latestTitle}`
      : `工作链 (${steps.length} 步)`

    const stepsHtml = steps.map((step) => {
      const statusClass = step.status === 'done'
        ? 'done'
        : step.status === 'error'
          ? 'error'
          : 'running'
      const statusLabel = step.status === 'done'
        ? '完成'
        : step.status === 'error'
          ? '失败'
          : '进行中'
      return `
        <div class="summary-step">
          <span class="summary-step-status ${statusClass}">${statusLabel}</span>
          <div class="summary-step-body">
            <div class="summary-step-title">
              <span class="summary-step-phase">${this._escapeHtml(step.phase || '')}</span>
              <span>${this._escapeHtml(step.title || '')}</span>
            </div>
            ${step.detail ? `<div class="summary-step-detail">${this._escapeHtml(step.detail)}</div>` : ''}
          </div>
        </div>`
    }).join('')

    return `
      <details class="summary-block" data-toggle="summary"${isOpen ? ' open' : ''}>
        <summary class="summary-header">
          <span>${headerLabel}</span>
        </summary>
        <div class="summary-body">
          ${stepsHtml}
        </div>
      </details>`
  }

  _renderReasoningBlock(text, isOpen = false) {
    return `
      <details class="reasoning-block" data-toggle="reasoning"${isOpen ? ' open' : ''}>
        <summary class="reasoning-header">思考过程</summary>
        <div class="reasoning-body">${this._escapeHtml(text)}</div>
      </details>`
  }

  _renderNextActions(actions) {
    const items = actions.map((action) => {
      const label = this._escapeHtml(action.label || action.type || '下一步')
      return `<span class="next-action-chip">${label}</span>`
    }).join('')
    return `
      <div class="next-actions">
        <div class="next-actions-label">下一步动作</div>
        <div class="next-actions-list">${items}</div>
      </div>`
  }

  _renderPreviewCard(preview) {
    const files = Array.isArray(preview.files) ? preview.files : []
    const readyCount = files.filter((item) => item.status === 'ready').length
    const errorCount = files.filter((item) => item.status === 'error').length
    const summaryText = preview.summaryText || `可应用 ${readyCount} 个文件，失败 ${errorCount} 个`
    const note = preview.applyError || preview.applyMessage || preview.cancelMessage || preview.note || ''

    const fileList = files.length
      ? `
        <ul class="preview-file-list">
          ${files.map((file) => {
            const stateClass = file.status === 'ready' ? 'ready' : file.status === 'error' ? 'error' : 'unchanged'
            const stateLabel = file.status === 'ready'
              ? '可应用'
              : file.status === 'error'
                ? '失败'
                : '无变化'
            return `
              <li class="preview-file ${stateClass}">
                <span class="preview-file-path">${this._escapeHtml(file.path || '')}</span>
                <span class="preview-file-status">${this._escapeHtml(file.error || stateLabel)}</span>
              </li>`
          }).join('')}
        </ul>`
      : ''

    const diffText = preview.diffText
      ? `<pre class="preview-diff"><code>${this._renderDiff(preview.diffText)}</code></pre>`
      : ''

    const noteClass = preview.applyError
      ? 'failed'
      : preview.applyMessage
        ? 'applied'
        : ''

    const canApply = !preview.historic && preview.canApply && preview.state !== 'applied' && preview.state !== 'cancelled'
    const canCancel = !preview.historic && preview.state !== 'applied' && preview.state !== 'cancelled'
    const canUndo = !preview.historic && preview.canUndo && preview.state === 'applied'

    return `
      <div class="preview-card">
        <div class="preview-card-header">
          <div class="preview-title">本地补丁预览</div>
          <div class="preview-meta">${this._escapeHtml(summaryText)}</div>
        </div>
        ${fileList}
        ${diffText}
        ${note ? `<div class="preview-note ${noteClass}">${this._escapeHtml(note)}</div>` : ''}
        ${preview.historic ? '<div class="preview-note">历史消息不恢复可应用 patch 按钮。</div>' : ''}
        ${(canApply || canCancel || canUndo) ? `
          <div class="preview-actions">
            ${canCancel ? '<button class="mini-btn" data-preview-action="cancel" type="button">取消</button>' : ''}
            ${canApply ? `<button class="mini-btn active" data-preview-action="apply" type="button">${preview.busy ? '应用中...' : '应用修改'}</button>` : ''}
            ${canUndo ? `<button class="mini-btn" data-preview-action="undo" type="button">${preview.busy ? '撤销中...' : '撤销本次修改'}</button>` : ''}
          </div>` : ''}
      </div>`
  }

  _renderStats(stats) {
    const items = []
    if (stats.input_tokens) items.push(`上下文 ${stats.input_tokens} tok`)
    if (stats.generated_tokens) items.push(`生成 ${stats.generated_tokens} tok`)
    if (stats.search_count) items.push(`搜索 ${stats.search_count} 次`)
    if (stats.read_count) items.push(`读取 ${stats.read_count} 次`)
    if (stats.snippet_count) items.push(`片段 ${stats.snippet_count}`)
    if (stats.elapsed) items.push(`耗时 ${stats.elapsed.toFixed(2)}s`)
    if (!items.length) return ''
    return `<div class="message-stats">${this._escapeHtml(items.join(' · '))}</div>`
  }

  _bindSummaryToggle(container) {
    container.querySelectorAll('[data-toggle="summary"]').forEach((details) => {
      if (details._bound) return
      details._bound = true
      details.addEventListener('toggle', () => {
        const msgEl = details.closest('.message')
        if (msgEl?._renderState) {
          msgEl._renderState.summaryOpen = details.open
        }
      })
    })
  }

  _bindReasoningToggle(container) {
    container.querySelectorAll('[data-toggle="reasoning"]').forEach((details) => {
      if (details._bound) return
      details._bound = true
      details.addEventListener('toggle', () => {
        const msgEl = details.closest('.message')
        if (msgEl?._renderState) {
          msgEl._renderState.reasoningOpen = details.open
        }
      })
    })
  }

  _bindPreviewActions(container) {
    container.querySelectorAll('[data-preview-action]').forEach((button) => {
      if (button._bound) return
      button._bound = true
      button.addEventListener('click', async () => {
        const messageEl = button.closest('.message')
        const preview = messageEl?._renderState?.preview
        if (!preview) return

        try {
          if (button.dataset.previewAction === 'apply' && typeof preview.onApply === 'function') {
            preview.busy = true
            preview.applyError = ''
            this._renderMessageState(messageEl)
            const result = await preview.onApply(preview)
            preview.busy = false
            preview.state = 'applied'
            preview.applyMessage = result || '已应用修改。'
            this._renderMessageState(messageEl)
            return
          }

          if (button.dataset.previewAction === 'cancel' && typeof preview.onCancel === 'function') {
            preview.busy = false
            const result = await preview.onCancel(preview)
            preview.state = 'cancelled'
            preview.cancelMessage = result || '已取消应用，本地文件未变化。'
            this._renderMessageState(messageEl)
            return
          }

          if (button.dataset.previewAction === 'undo' && typeof preview.onUndo === 'function') {
            preview.busy = true
            preview.applyError = ''
            this._renderMessageState(messageEl)
            const result = await preview.onUndo(preview)
            preview.busy = false
            preview.state = 'undone'
            preview.canUndo = false
            preview.cancelMessage = ''
            preview.applyMessage = result || '已撤销本次修改。'
            this._renderMessageState(messageEl)
          }
        } catch (err) {
          preview.busy = false
          preview.applyError = err?.message || '应用修改失败'
          this._renderMessageState(messageEl)
        }
      })
    })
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
        this.onContextFilesChange?.([...this.chatFiles])
      })
    })
    const activeIncluded = this.activeFile && this.chatFiles.includes(this.activeFile)
    this.addActiveFileBtn.classList.toggle('active', Boolean(activeIncluded))
  }

  _syncModeUi() {
    this.modeAskBtn?.classList.toggle('active', this.mode === 'ask')
    this.modeCodeBtn?.classList.toggle('active', this.mode === 'code')
    this.inputEl.placeholder = this.mode === 'code'
      ? '输入修改需求，例如：把当前接口的超时处理改成显式错误提示...'
      : '输入问题，例如：分析这个项目的核心架构...'
  }

  _renderMarkdown(text) {
    try {
      return marked.parse(text)
    } catch {
      return `<p>${this._escapeHtml(text)}</p>`
    }
  }

  _renderDiff(text) {
    if (!text) return ''
    return text.split('\n').map((line) => {
      if (line.startsWith('+') && !line.startsWith('+++')) {
        return `<span class="diff-add">${this._escapeHtml(line)}</span>`
      }
      if (line.startsWith('-') && !line.startsWith('---')) {
        return `<span class="diff-remove">${this._escapeHtml(line)}</span>`
      }
      if (line.startsWith('@@') || line.startsWith('---') || line.startsWith('+++')) {
        return `<span class="diff-meta">${this._escapeHtml(line)}</span>`
      }
      return this._escapeHtml(line)
    }).join('\n')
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
