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
    this.mode = 'code'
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

  captureHistoryState() {
    const snapshots = []
    this.messagesEl.querySelectorAll('.message').forEach((messageEl) => {
      if (messageEl.classList.contains('user')) {
        snapshots.push({
          role: 'user',
          content: messageEl.textContent || '',
        })
        return
      }
      if (messageEl._renderState && typeof messageEl._renderState === 'object') {
        snapshots.push({
          role: 'assistant',
          renderState: messageEl._renderState,
        })
        return
      }
      snapshots.push({
        role: 'assistant',
        content: messageEl.textContent || '',
      })
    })
    return snapshots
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
      responseSegments: [],
      activeResponseSegment: -1,
      pendingResponseLabel: '模型输出',
      isRunning: true,
      stats: null,
      nextActions: [],
      preview: null,
      timeline: [],
      summaryOpen: true,
      reasoningText: '',
      reasoningSegments: [],
      activeReasoningSegment: -1,
      pendingReasoningLabel: '思考输出',
      reasoningOpen: false,
      thinkingStartTime: Date.now(),
      thinkingDuration: 0,
      cancelMessage: '',
      errorMessage: '',
    }
    messageEl._renderState = state
    this._renderMessageState(messageEl)

    this._setRunningState(true)

    const nextTimelineId = (type) => `${type}-${Date.now()}-${Math.random().toString(16).slice(2)}`

    const ensureResponseSegment = (label = '') => {
      if (state.activeResponseSegment >= 0 && state.responseSegments[state.activeResponseSegment]) {
        return state.responseSegments[state.activeResponseSegment]
      }
      const segment = { label: label || state.pendingResponseLabel || '模型输出', text: '', timelineId: nextTimelineId('response') }
      state.responseSegments.push(segment)
      state.activeResponseSegment = state.responseSegments.length - 1
      state.timeline.push({ id: segment.timelineId, type: 'response', segmentIndex: state.activeResponseSegment })
      return state.responseSegments[state.activeResponseSegment]
    }

    const ensureReasoningSegment = (label = '') => {
      if (state.activeReasoningSegment >= 0 && state.reasoningSegments[state.activeReasoningSegment]) {
        return state.reasoningSegments[state.activeReasoningSegment]
      }
      const segment = {
        label: label || state.pendingReasoningLabel || '思考输出',
        text: '',
        open: false,
        duration: 0,
        timelineId: nextTimelineId('reasoning'),
      }
      state.reasoningSegments.push(segment)
      state.activeReasoningSegment = state.reasoningSegments.length - 1
      state.timeline.push({ id: segment.timelineId, type: 'reasoning', segmentIndex: state.activeReasoningSegment })
      return state.reasoningSegments[state.activeReasoningSegment]
    }

    const startResponseSegment = ({ label = '' } = {}) => {
      const current = state.responseSegments[state.activeResponseSegment]
      const nextLabel = label || `模型输出 ${state.responseSegments.length + 1}`
      if (current && !String(current.text || '').trim()) {
        current.label = nextLabel
      } else {
        state.pendingResponseLabel = nextLabel
        state.activeResponseSegment = -1
      }
      const reasoningLabel = nextLabel.replace('模型输出', '思考输出')
      const currentReasoning = state.reasoningSegments[state.activeReasoningSegment]
      if (currentReasoning && !String(currentReasoning.text || '').trim()) {
        currentReasoning.label = reasoningLabel
      } else {
        state.pendingReasoningLabel = reasoningLabel
        state.activeReasoningSegment = -1
      }
      this._renderMessageState(messageEl)
    }

    const finishWithResult = (result, options = {}) => {
      this._setRunningState(false)
      state.isRunning = false
      state.errorMessage = ''
      state.mode = result?.mode || state.mode
      if (typeof result?.response === 'string') {
        if (state.responseSegments.length > 0) {
          ensureResponseSegment().text = result.response
        } else {
          state.responseText = result.response
        }
      }
      state.stats = result?.stats || null
      state.nextActions = Array.isArray(result?.next_actions) ? result.next_actions : []
      if (state.steps.length === 0 && Array.isArray(result?.execution_summary?.steps)) {
        state.steps = result.execution_summary.steps
      }
      if (typeof result?.reasoning?.content === 'string') {
        const segment = ensureReasoningSegment()
        segment.text = result.reasoning.content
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

      if (state.thinkingDuration === 0) {
        state.thinkingDuration = (Date.now() - state.thinkingStartTime) / 1000
      }

      state.summaryOpen = false
      this._renderMessageState(messageEl)
    }

    return {
      startResponseSegment,
      addActivity: (step) => {
        if (!step) return
        state.steps.push({
          phase: step.phase || '',
          title: step.title || '处理中',
          detail: step.detail || '',
          status: step.status || 'running',
        })
        state.timeline.push({
          id: nextTimelineId('activity'),
          type: 'activity',
          step: state.steps[state.steps.length - 1],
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
        state.timeline.push({
          id: nextTimelineId('activity'),
          type: 'activity',
          step: state.steps[state.steps.length - 1],
        })
        state.summaryOpen = true
        this._renderMessageState(messageEl)
      },
      setPartial: (text) => {
        if (state.thinkingDuration === 0) {
          state.thinkingDuration = (Date.now() - state.thinkingStartTime) / 1000
        }
        ensureResponseSegment().text = text || ''
        this._renderMessageState(messageEl)
      },
      partial: (text) => {
        ensureResponseSegment().text = text || ''
        this._renderMessageState(messageEl)
      },
      reasoning: (text) => {
        const segment = ensureReasoningSegment()
        segment.text = text || ''
        if (!segment.duration && state.thinkingDuration > 0) {
          segment.duration = state.thinkingDuration
        }
        this._renderMessageState(messageEl)
      },
      preview: (preview) => {
        if (!preview) return
        const normalized = {
          ...preview,
          id: preview.id || nextTimelineId('preview'),
          state: preview.state || 'pending',
          busy: Boolean(preview.busy),
          applyMessage: preview.applyMessage || '',
          applyError: preview.applyError || '',
          cancelMessage: preview.cancelMessage || '',
        }
        state.timeline.push({
          id: normalized.id,
          type: 'preview',
          preview: normalized,
        })
        state.preview = normalized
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

  _nextHistoryTimelineId(type, index = 0) {
    return `history-${type}-${Date.now()}-${index}-${Math.random().toString(16).slice(2)}`
  }

  _normalizeHistorySteps(rawSteps) {
    if (!Array.isArray(rawSteps)) return []
    return rawSteps.map((step) => ({
      phase: String(step?.phase || ''),
      title: String(step?.title || '处理中'),
      detail: String(step?.detail || ''),
      status: String(step?.status || 'done'),
    }))
  }

  _normalizeHistoryResponseSegments(rawSegments) {
    if (!Array.isArray(rawSegments)) return []
    return rawSegments
      .map((segment, index) => {
        if (typeof segment === 'string') {
          return {
            label: `模型输出 ${index + 1}`,
            text: segment,
            timelineId: this._nextHistoryTimelineId('response', index),
          }
        }
        return {
          label: String(segment?.label || `模型输出 ${index + 1}`),
          text: String(segment?.text || ''),
          timelineId: String(segment?.timelineId || this._nextHistoryTimelineId('response', index)),
        }
      })
      .filter((segment) => segment.text.trim())
  }

  _normalizeHistoryReasoningSegments(rawSegments, fallbackReasoning = null) {
    if (Array.isArray(rawSegments)) {
      return rawSegments
        .map((segment, index) => ({
          label: String(segment?.label || `思考输出 ${index + 1}`),
          text: String(segment?.text || ''),
          open: Boolean(segment?.open),
          duration: Number(segment?.duration || 0),
          timelineId: String(segment?.timelineId || this._nextHistoryTimelineId('reasoning', index)),
        }))
        .filter((segment) => segment.text.trim())
    }
    if (typeof fallbackReasoning === 'string' && fallbackReasoning.trim()) {
      return [{
        label: '思考输出',
        text: fallbackReasoning,
        open: false,
        duration: 0,
        timelineId: this._nextHistoryTimelineId('reasoning', 0),
      }]
    }
    return []
  }

  _normalizeHistoryPreview(metadata, sourcePreview = null) {
    const rawPreview = sourcePreview
      || metadata?.preview
      || metadata?.edit_preview
      || metadata?.proposed_edit?.preview
      || metadata?.proposedEdit?.preview
      || metadata?.proposed_edit_preview
      || null

    if (rawPreview && typeof rawPreview === 'object') {
      const files = Array.isArray(rawPreview.files)
        ? rawPreview.files.map((file) => ({
            path: String(file?.path || ''),
            status: String(file?.status || 'unchanged'),
            error: file?.error ? String(file.error) : '',
          }))
        : []
      const hasActions = typeof rawPreview.onApply === 'function'
        || typeof rawPreview.onCancel === 'function'
        || typeof rawPreview.onUndo === 'function'
      const historic = rawPreview.historic != null ? Boolean(rawPreview.historic) : !hasActions
      return {
        ...rawPreview,
        id: rawPreview.id || this._nextHistoryTimelineId('preview', 0),
        files,
        summaryText: String(rawPreview.summaryText || rawPreview.summary || ''),
        note: String(rawPreview.note || rawPreview.error || ''),
        diffText: String(rawPreview.diffText || rawPreview.diff || rawPreview.unified_diff || ''),
        state: String(rawPreview.state || 'pending'),
        busy: Boolean(rawPreview.busy),
        applyMessage: String(rawPreview.applyMessage || ''),
        applyError: String(rawPreview.applyError || ''),
        cancelMessage: String(rawPreview.cancelMessage || ''),
        canApply: !historic && Boolean(rawPreview.canApply ?? rawPreview.can_apply),
        canUndo: !historic && Boolean(rawPreview.canUndo ?? rawPreview.can_undo),
        historic,
      }
    }

    if (metadata?.edit_plan_status === 'ready') {
      return {
        id: this._nextHistoryTimelineId('preview', 0),
        historic: true,
        files: [],
        summaryText: Array.isArray(metadata.edit_paths) && metadata.edit_paths.length
          ? `历史消息曾生成 ${metadata.edit_paths.length} 个文件的修改草案`
          : '历史消息曾生成修改草案',
        note: Array.isArray(metadata.edit_paths) && metadata.edit_paths.length
          ? `涉及文件：${metadata.edit_paths.join(', ')}`
          : '历史消息不恢复可应用 patch 按钮。',
        diffText: '',
        state: 'pending',
        busy: false,
        applyMessage: '',
        applyError: '',
        cancelMessage: '',
        canApply: false,
        canUndo: false,
      }
    }

    return null
  }

  _buildHistoryTimeline({ steps = [], reasoningSegments = [], responseSegments = [], preview = null }) {
    const timeline = []
    steps.forEach((step, index) => {
      timeline.push({
        id: this._nextHistoryTimelineId('activity', index),
        type: 'activity',
        step,
      })
    })
    reasoningSegments.forEach((segment, index) => {
      timeline.push({
        id: segment.timelineId || this._nextHistoryTimelineId('reasoning', index),
        type: 'reasoning',
        segmentIndex: index,
      })
    })
    responseSegments.forEach((segment, index) => {
      timeline.push({
        id: segment.timelineId || this._nextHistoryTimelineId('response', index),
        type: 'response',
        segmentIndex: index,
      })
    })
    if (preview) {
      timeline.push({
        id: preview.id || this._nextHistoryTimelineId('preview', 0),
        type: 'preview',
        preview,
      })
    }
    return timeline
  }

  _buildHistoryRenderState(item) {
    const sourceState = item?.renderState && typeof item.renderState === 'object' ? item.renderState : null
    const metadata = item?.metadata || {}

    let steps = this._normalizeHistorySteps(
      sourceState?.steps
      || metadata?.execution_summary?.steps
      || metadata?.executionSummary?.steps
      || metadata?.steps
      || metadata?.tool_chain?.steps,
    )
    let responseSegments = this._normalizeHistoryResponseSegments(
      sourceState?.responseSegments
      || metadata?.response_segments
      || metadata?.responseSegments,
    )
    let reasoningSegments = this._normalizeHistoryReasoningSegments(
      sourceState?.reasoningSegments
      || metadata?.reasoning_segments
      || metadata?.reasoningSegments,
      sourceState?.reasoningText
        || metadata?.reasoning?.content
        || metadata?.reasoningContent
        || '',
    )
    const preview = this._normalizeHistoryPreview(metadata, sourceState?.preview || null)

    if (!responseSegments.length) {
      const fallbackResponse = String(sourceState?.responseText || item?.content || '')
      if (fallbackResponse.trim()) {
        responseSegments = this._normalizeHistoryResponseSegments([{
          label: '模型输出',
          text: fallbackResponse,
          timelineId: this._nextHistoryTimelineId('response', 0),
        }])
      }
    }

    const timeline = Array.isArray(sourceState?.timeline) && sourceState.timeline.length
      ? sourceState.timeline
      : this._buildHistoryTimeline({
          steps,
          reasoningSegments,
          responseSegments,
          preview,
        })

    return {
      mode: String(sourceState?.mode || metadata?.mode || 'ask'),
      steps,
      responseText: responseSegments.length ? '' : String(item?.content || ''),
      responseSegments,
      activeResponseSegment: -1,
      pendingResponseLabel: String(sourceState?.pendingResponseLabel || '模型输出'),
      isRunning: false,
      stats: sourceState?.stats || metadata?.stats || null,
      nextActions: Array.isArray(sourceState?.nextActions)
        ? sourceState.nextActions
        : Array.isArray(metadata?.next_actions)
          ? metadata.next_actions
          : [],
      timeline,
      reasoningText: reasoningSegments.length ? '' : String(sourceState?.reasoningText || metadata?.reasoning?.content || ''),
      reasoningSegments,
      activeReasoningSegment: -1,
      pendingReasoningLabel: String(sourceState?.pendingReasoningLabel || '思考输出'),
      reasoningOpen: Boolean(sourceState?.reasoningOpen),
      thinkingDuration: Number(
        sourceState?.thinkingDuration
        || metadata?.reasoning?.elapsed
        || metadata?.stats?.elapsed
        || 0,
      ),
      cancelMessage: String(sourceState?.cancelMessage || ''),
      preview,
      summaryOpen: Boolean(sourceState?.summaryOpen),
      errorMessage: String(sourceState?.errorMessage || ''),
    }
  }

  _appendHistoryMessage(item) {
    if (!item) return
    if (item.role === 'user') {
      this._addMessage('user', item.content || '')
      return
    }

    const messageEl = this._createMessageShell('assistant')
    messageEl._renderState = this._buildHistoryRenderState(item)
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

    const hasTimeline = Array.isArray(state.timeline) && state.timeline.length > 0

    const hasResponseSegments = Array.isArray(state.responseSegments)
      && state.responseSegments.some((segment) => String(segment?.text || '').trim())
    const hasAnyResponse = hasResponseSegments || Boolean(state.responseText)
    const hasReasoningSegments = Array.isArray(state.reasoningSegments)
      && state.reasoningSegments.some((segment) => String(segment?.text || '').trim())

    if (hasTimeline) {
      html.push(this._renderTimeline(state))
    } else {
      if (state.steps?.length) {
        html.push(this._renderSummaryBlock(state.steps, state.isRunning, state.summaryOpen))
      }

      if (hasReasoningSegments) {
        const isThinking = state.isRunning && !hasAnyResponse
        html.push(this._renderReasoningSegments(state.reasoningSegments, isThinking, state.thinkingDuration))
      } else if (state.reasoningText) {
        const isThinking = state.isRunning && !hasAnyResponse
        html.push(this._renderReasoningBlock(state.reasoningText, state.reasoningOpen, isThinking, state.thinkingDuration))
      } else if (state.isRunning && !state.steps?.length && !hasAnyResponse) {
        html.push('<div class="running-text">正在处理...</div>')
      }

      if (state.errorMessage) {
        html.push(`<p>❌ ${this._escapeHtml(state.errorMessage)}</p>`)
      } else if (hasResponseSegments) {
        html.push(this._renderResponseSegments(state.responseSegments))
      } else if (state.responseText) {
        html.push(this._renderMarkdown(state.responseText))
      }

      if (state.preview) {
        html.push(this._renderPreviewCard(state.preview))
      }
    }

    if (hasTimeline && state.errorMessage) {
      html.push(`<p>❌ ${this._escapeHtml(state.errorMessage)}</p>`)
    }

    if (state.nextActions?.length) {
      html.push(this._renderNextActions(state.nextActions))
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

    setTimeout(() => {
      const diffContainers = messageEl.querySelectorAll('.preview-diff');
      diffContainers.forEach((container) => {
        if (!container._hasAutoScrolled) {
          const firstChange = container.querySelector('.diff-add, .diff-remove');
          if (firstChange) {
            container.scrollTop = Math.max(0, firstChange.offsetTop - container.offsetTop - 40);
            container._hasAutoScrolled = true;
          }
        }
      });
    }, 100);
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

  _renderTimeline(state) {
    const hasResponse = (state.responseSegments || []).some((segment) => String(segment?.text || '').trim()) || Boolean(state.responseText)

    let lastResponseIndex = -1;
    for (let i = (state.timeline || []).length - 1; i >= 0; i--) {
      if (state.timeline[i].type === 'response') {
        const segment = state.responseSegments?.[state.timeline[i].segmentIndex]
        if (String(segment?.text || '').trim()) {
          lastResponseIndex = i;
          break;
        }
      }
    }

    const activeReasoningIndex = [...(state.timeline || [])]
      .reverse()
      .find((entry) => entry.type === 'reasoning' && String(state.reasoningSegments?.[entry.segmentIndex]?.text || '').trim())
      ?.segmentIndex ?? -1;

    const foldedItemsHtml = [];
    const outsideItemsHtml = [];
    let hasFoldedItems = false;

    for (let i = 0; i < (state.timeline || []).length; i++) {
      const entry = state.timeline[i];
      let itemHtml = '';

      if (entry.type === 'activity') {
        itemHtml = this._renderTimelineActivity(entry.step || {});
        foldedItemsHtml.push(itemHtml);
        hasFoldedItems = true;
      } else if (entry.type === 'reasoning') {
        const segment = state.reasoningSegments?.[entry.segmentIndex]
        if (String(segment?.text || '').trim()) {
          itemHtml = this._renderTimelineReasoning(segment, entry.segmentIndex, state.isRunning && !hasResponse && entry.segmentIndex === activeReasoningIndex);
          foldedItemsHtml.push(itemHtml);
          hasFoldedItems = true;
        }
      } else if (entry.type === 'response') {
        const segment = state.responseSegments?.[entry.segmentIndex]
        if (String(segment?.text || '').trim()) {
          itemHtml = this._renderTimelineResponse(segment);
          if (i === lastResponseIndex) {
            outsideItemsHtml.push(itemHtml);
          } else {
            foldedItemsHtml.push(itemHtml);
            hasFoldedItems = true;
          }
        }
      } else if (entry.type === 'preview' && entry.preview) {
        itemHtml = `
          <div class="timeline-entry preview" data-preview-entry="${this._escapeHtml(entry.id)}">
            <div class="timeline-card" style="border:none; padding:0;">
              ${this._renderPreviewCard(entry.preview)}
            </div>
          </div>`;
        foldedItemsHtml.push(itemHtml);
        hasFoldedItems = true;
      }
    }

    const entries = [];

    if (hasFoldedItems || (state.isRunning && outsideItemsHtml.length === 0)) {
      let headerHtml = '动作'
      if (state.isRunning) {
        headerHtml = '<span class="thinking-wave">working...</span>'
      } else {
        const duration = state.stats?.elapsed || (state.thinkingDuration > 0 ? state.thinkingDuration : 0)
        headerHtml = duration > 0 ? `worked for ${duration.toFixed(1)}s` : 'worked'
      }

      entries.push(`
        <div class="timeline-entry activity-group">
          <details class="reasoning-block" data-toggle="summary"${state.summaryOpen ? ' open' : ''}>
            <summary class="reasoning-header">${headerHtml}</summary>
            <div class="reasoning-body" style="background: transparent; border: none; padding: 4px 0; white-space: normal;">
              ${foldedItemsHtml.join('')}
            </div>
          </details>
        </div>`)
    }

    entries.push(...outsideItemsHtml);

    if (!entries.length && state.isRunning) {
      return '<div class="running-text">working...</div>'
    }
    return `<div class="agent-timeline">${entries.join('')}</div>`
  }

  _renderTimelineActivity(step) {
    const statusClass = step.status === 'done' ? 'done' : step.status === 'error' ? 'error' : 'running'
    const statusLabel = step.status === 'done' ? '成功' : step.status === 'error' ? '失败' : '调用中'
    return `
      <div class="activity-item ${statusClass}">
        <span class="activity-title">${this._escapeHtml(step.title || '处理中')}</span>
        <span class="activity-status ${statusClass}">${statusLabel}</span>
      </div>`
  }

  _renderTimelineReasoning(segment, index, isCurrent) {
    const header = isCurrent
      ? '<span class="thinking-wave">Thinking...</span>'
      : this._escapeHtml(segment.label || `思考输出 ${index + 1}`)
    return `
      <div class="timeline-entry reasoning">
        <div class="timeline-card">
          <details class="reasoning-block" data-toggle="reasoning" data-reasoning-index="${index}"${segment.open ? ' open' : ''}>
            <summary class="reasoning-header">${header}</summary>
            <div class="reasoning-body">${this._escapeHtml(segment.text)}</div>
          </details>
        </div>
      </div>`
  }

  _renderTimelineResponse(segment) {
    return `
      <div class="timeline-entry response">
        <div class="timeline-card">
          <div class="timeline-response-label">${this._escapeHtml(segment.label || '模型输出')}</div>
          <div class="timeline-response-body">${this._renderMarkdown(segment.text || '')}</div>
        </div>
      </div>`
  }

  _renderReasoningBlock(text, isOpen = false, isThinking = false, duration = 0) {
    let headerHtml = '思考过程'
    if (isThinking) {
      headerHtml = '<span class="thinking-wave">Thinking...</span>'
    } else if (duration > 0) {
      headerHtml = `Thought for ${duration.toFixed(1)}s`
    }
    return `
      <details class="reasoning-block" data-toggle="reasoning"${isOpen ? ' open' : ''}>
        <summary class="reasoning-header">${headerHtml}</summary>
        <div class="reasoning-body">${this._escapeHtml(text)}</div>
      </details>`
  }

  _renderReasoningSegments(segments, isThinking = false, duration = 0) {
    const visibleSegments = (segments || [])
      .map((segment, index) => ({
        index,
        label: segment?.label || `思考输出 ${index + 1}`,
        text: String(segment?.text || ''),
        open: Boolean(segment?.open),
        duration: Number(segment?.duration || 0),
      }))
      .filter((segment) => segment.text.trim())

    if (visibleSegments.length === 0) return ''

    return `
      <div class="reasoning-segments">
        ${visibleSegments.map((segment, visibleIndex) => {
          const isCurrent = isThinking && visibleIndex === visibleSegments.length - 1
          let headerHtml = this._escapeHtml(segment.label)
          const displayDuration = segment.duration || (!isCurrent ? duration : 0)
          if (isCurrent) {
            headerHtml = '<span class="thinking-wave">Thinking...</span>'
          } else if (displayDuration > 0) {
            headerHtml = `${this._escapeHtml(segment.label)} · ${displayDuration.toFixed(1)}s`
          }
          return `
            <details class="reasoning-block${isCurrent ? ' current' : ''}" data-toggle="reasoning" data-reasoning-index="${segment.index}"${segment.open ? ' open' : ''}>
              <summary class="reasoning-header">${headerHtml}</summary>
              <div class="reasoning-body">${this._escapeHtml(segment.text)}</div>
            </details>`
        }).join('')}
      </div>`
  }

  _renderResponseSegments(segments) {
    const visibleSegments = (segments || [])
      .map((segment, index) => ({
        label: segment?.label || `模型输出 ${index + 1}`,
        text: String(segment?.text || ''),
      }))
      .filter((segment) => segment.text.trim())

    if (visibleSegments.length === 0) return ''
    if (visibleSegments.length === 1) {
      return this._renderMarkdown(visibleSegments[0].text)
    }

    return `
      <div class="response-segments">
        ${visibleSegments.map((segment, index) => {
          const label = index === visibleSegments.length - 1 ? '当前输出' : segment.label
          return `
            <section class="response-segment${index === visibleSegments.length - 1 ? ' current' : ''}">
              <div class="response-segment-label">${this._escapeHtml(label)}</div>
              <div class="response-segment-body">${this._renderMarkdown(segment.text)}</div>
            </section>`
        }).join('')}
      </div>`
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

  _renderPreviewCard(preview, isFolded = false) {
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
      <details class="preview-card" ${isFolded ? '' : 'open'}>
        <summary class="preview-card-header">
          <span class="preview-title">本地补丁预览</span>
          <span class="preview-meta">${this._escapeHtml(summaryText)}</span>
        </summary>
        <div class="preview-card-body">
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
        </div>
      </details>`
  }

  _renderStats(stats) {
    const items = []
    if (stats.input_tokens) items.push(`上下文 ${stats.input_tokens} tok`)
    if (stats.generated_tokens) items.push(`生成 ${stats.generated_tokens} tok`)
    if (stats.tool_call_count) items.push(`工具 ${stats.tool_call_count} 次`)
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

      const summary = details.querySelector('summary')
      if (summary) {
        summary.addEventListener('click', (e) => {
          e.preventDefault()
          const msgEl = details.closest('.message')
          if (msgEl?._renderState) {
            msgEl._renderState.summaryOpen = !details.open
            this._renderMessageState(msgEl)
          }
        })
      }
    })
  }

  _bindReasoningToggle(container) {
    container.querySelectorAll('[data-toggle="reasoning"]').forEach((details) => {
      if (details._bound) return
      details._bound = true

      const summary = details.querySelector('summary')
      if (summary) {
        summary.addEventListener('click', (e) => {
          e.preventDefault()
          const msgEl = details.closest('.message')
          if (msgEl?._renderState) {
            const segmentIndex = Number.parseInt(details.dataset.reasoningIndex || '', 10)
            if (Number.isInteger(segmentIndex) && msgEl._renderState.reasoningSegments?.[segmentIndex]) {
              msgEl._renderState.reasoningSegments[segmentIndex].open = !details.open
            } else {
              msgEl._renderState.reasoningOpen = !details.open
            }
            this._renderMessageState(msgEl)
          }
        })
      }
    })
  }

  _bindPreviewActions(container) {
    container.querySelectorAll('[data-preview-action]').forEach((button) => {
      if (button._bound) return
      button._bound = true
      button.addEventListener('click', async () => {
        const messageEl = button.closest('.message')
        const previewEntryId = button.closest('[data-preview-entry]')?.dataset.previewEntry || ''
        const preview = previewEntryId
          ? (messageEl?._renderState?.timeline || []).find((entry) => entry.id === previewEntryId)?.preview
          : messageEl?._renderState?.preview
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
    if (this.modeAskBtn) {
      const modeSwitch = this.modeAskBtn.closest('.mode-switch')
      if (modeSwitch) modeSwitch.dataset.mode = this.mode
    }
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
    const ext = this.activeFile?.split('.').pop() || ''
    const langMap = { js: 'javascript', py: 'python', java: 'java', json: 'json', sh: 'bash', html: 'html', css: 'css', xml: 'xml', ts: 'javascript' }
    const lang = langMap[ext]

    return text.split('\n').map((line) => {
      let codeClass = ''
      let prefix = ''
      let content = line

      if (line.startsWith('+') && !line.startsWith('+++')) {
        codeClass = 'diff-add'
        prefix = '+'
        content = line.substring(1)
      } else if (line.startsWith('-') && !line.startsWith('---')) {
        codeClass = 'diff-remove'
        prefix = '-'
        content = line.substring(1)
      } else if (line.startsWith('@@') || line.startsWith('---') || line.startsWith('+++')) {
        return `<span class="diff-meta">${this._escapeHtml(line)}</span>`
      } else if (line.startsWith(' ')) {
        prefix = ' '
        content = line.substring(1)
      }

      let innerHtml = this._escapeHtml(content)
      if (lang && hljs.getLanguage(lang) && content.trim()) {
        try {
          innerHtml = hljs.highlight(content, { language: lang }).value
        } catch {}
      }

      const finalHtml = prefix ? `<span class="diff-prefix">${prefix}</span>${innerHtml}` : innerHtml

      if (codeClass) {
        return `<span class="${codeClass}">${finalHtml}</span>`
      }
      return `<span class="diff-line">${finalHtml}</span>`
    }).join('')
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
