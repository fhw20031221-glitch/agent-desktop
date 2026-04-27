const MAX_TOOL_RESULT_CHARS = 12000
const MAX_HISTORY_MESSAGES = 20
const MAX_HISTORY_TOTAL_CHARS = 24000
const MAX_HISTORY_MESSAGE_CHARS = 3000

function safeJsonStringify(value) {
  try {
    return JSON.stringify(value ?? {}, null, 2)
  } catch {
    return String(value ?? '')
  }
}

function normalizeToolArguments(functionPayload = {}) {
  const raw = functionPayload.arguments
  if (raw && typeof raw === 'object') return raw
  const jsonText = String(functionPayload.arguments_json || raw || '').trim()
  if (!jsonText) return {}
  try {
    return JSON.parse(jsonText)
  } catch {
    return {}
  }
}

function toOpenAiTools(mcpTools = []) {
  return (mcpTools || []).map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description || '',
      parameters: tool.inputSchema || { type: 'object' },
    },
  }))
}

function toAssistantToolCall(rawCall, fallbackId) {
  const functionPayload = rawCall?.function || {}
  const name = String(functionPayload.name || '')
  // 兼容不同上游返回格式（object / JSON string / 非法字符串），始终回传合法 JSON。
  // 否则在下一轮提交给模型时，可能触发 "function.arguments must be JSON" 的 400 错误。
  const argumentsJson = safeJsonStringify(normalizeToolArguments({
    arguments: functionPayload.arguments,
    arguments_json: functionPayload.arguments_json,
  }))
  return {
    id: String(rawCall?.id || fallbackId),
    type: 'function',
    function: {
      name,
      arguments: argumentsJson,
    },
  }
}

function stringifyToolResult(result) {
  const payload = {
    isError: Boolean(result?.isError),
    structuredContent: result?.structuredContent ?? null,
    content: result?.content ?? [],
  }
  const text = safeJsonStringify(payload)
  return text.length > MAX_TOOL_RESULT_CHARS ? `${text.slice(0, MAX_TOOL_RESULT_CHARS)}...` : text
}

function truncateHistoryText(text, maxChars = MAX_HISTORY_MESSAGE_CHARS) {
  const normalized = String(text || '').trim()
  if (normalized.length <= maxChars) return normalized
  return `${normalized.slice(0, maxChars)}\n...(历史消息已截断)`
}

function extractRenderStateText(renderState) {
  if (!renderState || typeof renderState !== 'object') return ''
  const responseSegments = Array.isArray(renderState.responseSegments)
    ? renderState.responseSegments
        .map((segment) => String(segment?.text || '').trim())
        .filter(Boolean)
    : []
  if (responseSegments.length) return responseSegments.join('\n\n')
  return String(renderState.responseText || renderState.errorMessage || renderState.cancelMessage || '').trim()
}

function extractHistoryContent(item) {
  if (typeof item === 'string') return item
  if (!item || typeof item !== 'object') return ''
  if (typeof item.content === 'string' && item.content.trim()) return item.content
  const renderText = extractRenderStateText(item.renderState)
  if (renderText) return renderText
  const metadata = item.metadata && typeof item.metadata === 'object' ? item.metadata : null
  if (metadata?.response && typeof metadata.response === 'string') return metadata.response
  return ''
}

function normalizeConversationHistory(history = [], currentQuestion = '') {
  const normalized = []
  for (const item of Array.isArray(history) ? history : []) {
    const role = item?.role === 'assistant' ? 'assistant' : item?.role === 'user' ? 'user' : ''
    if (!role) continue
    const content = truncateHistoryText(extractHistoryContent(item))
    if (!content) continue
    normalized.push({ role, content })
  }

  const current = String(currentQuestion || '').trim()
  while (normalized.length) {
    const last = normalized[normalized.length - 1]
    if (last.role !== 'user' || last.content.trim() !== current) break
    normalized.pop()
  }

  const selected = []
  let totalChars = 0
  for (let index = normalized.length - 1; index >= 0; index -= 1) {
    const item = normalized[index]
    const nextTotal = totalChars + item.content.length
    if (selected.length >= MAX_HISTORY_MESSAGES) break
    if (selected.length > 0 && nextTotal > MAX_HISTORY_TOTAL_CHARS) break
    selected.push(item)
    totalChars = nextTotal
  }
  return selected.reverse()
}

function summarizeToolResult(name, result) {
  if (result?.isError) {
    return result?.structuredContent?.error || '工具调用失败'
  }
  const data = result?.structuredContent || {}
  if (name === 'workspace_search') {
    return `找到 ${(data.hits || []).length} 个结果`
  }
  if (name === 'workspace_retrieve_context') {
    return `检索到 ${(data.snippets || []).length} 个上下文片段`
  }
  if (name === 'workspace_read_file') {
    return `读取 ${data.path || '文件'} ${data.start_line || 1}-${data.end_line || data.total_lines || 1} 行`
  }
  if (name === 'workspace_list_files') {
    return `列出 ${(data.files || []).length} 个文件`
  }
  if (name === 'workspace_propose_edit') {
    const preview = data.preview || {}
    return `生成 ${preview.readyCount || 0} 个可应用预览${preview.errorCount ? `，${preview.errorCount} 个失败` : ''}`
  }
  return '工具调用完成'
}

function hasPreviewError(result) {
  const preview = result?.structuredContent?.preview
  return Boolean(preview && Number(preview.errorCount || 0) > 0)
}

function buildAgentSystemPrompt({ mode, projectName, activeFile, chatFiles, repoMapText }) {
  const intent = mode === 'code'
    ? '用户当前处于 Code 模式。工作区修改由 workspace_propose_edit 生成结构化编辑预览。'
    : '用户当前处于 Ask 模式。回答代码事实前优先使用搜索、检索或读取工具确认。'
  return [
    '你是集成在桌面 IDE 里的 agentic 代码助手，始终使用简体中文。',
    intent,
    '你可以自主调用工作区工具来定位上下文。不要编造未读取到的代码事实。',
    'workspace_propose_edit 只会生成预览，不会写入文件；最终应用由用户确认。',
    '当前激活文件为“无”不代表没有打开项目；如果用户要求创建项目、创建文件或初始化代码，请直接在当前项目根目录下生成所需文件。',
    '新建文件时调用 workspace_propose_edit，并对新文件使用空 search 与完整文件内容 replace；修改已有文件时 search 必须严格匹配当前文件原文。',
    '进行 workspace_propose_edit 时，建议优先按函数或代码块拆分为多个小编辑逐步提交，避免一次性整文件替换导致定位失败；这是建议而非强制。',
    '',
    `项目名: ${projectName || '未命名项目'}`,
    `当前激活文件: ${activeFile || '无'}`,
    `当前 in-chat files: ${(chatFiles || []).length ? chatFiles.join(', ') : '无'}`,
    '',
    'Repo Map / 项目概览:',
    String(repoMapText || '').slice(0, 12000) || '暂无 repo map。',
  ].join('\n')
}

export async function runAgentLoop({
  question,
  mode,
  sessionId,
  modelKey,
  projectName,
  activeFile,
  chatFiles,
  repoMapText,
  conversationHistory,
  listTools,
  callTool,
  startTurn,
  onActivity,
  onPartial,
  onReasoning,
  onProposedEdit,
  onModelTurnStart,
  maxToolRounds = 8,
} = {}) {
  const listed = await listTools()
  const mcpTools = listed?.tools || []
  const tools = toOpenAiTools(mcpTools)
  const historyMessages = normalizeConversationHistory(conversationHistory, question)
  const messages = [
    {
      role: 'system',
      content: buildAgentSystemPrompt({ mode, projectName, activeFile, chatFiles, repoMapText }),
    },
    ...historyMessages,
    { role: 'user', content: question },
  ]
  const toolResults = []
  let proposedEdit = null
  let result = null

  onActivity?.({
    phase: 'mcp',
    title: '加载工作区工具',
    detail: `已加载 ${tools.length} 个 MCP 工具`,
    status: 'done',
  })
  if (historyMessages.length > 0) {
    onActivity?.({
      phase: 'context',
      title: '载入会话上下文',
      detail: `已带入最近 ${historyMessages.length} 条历史消息`,
      status: 'done',
    })
  }

  for (let round = 0; round < maxToolRounds; round += 1) {
    onModelTurnStart?.({ round, messageCount: messages.length })
    result = await startTurn({
      session_id: sessionId,
      mode,
      model_key: modelKey || undefined,
      question,
      messages,
      tools,
      persist_user_message: round === 0,
    }, {
      round,
      onActivity,
      onPartial,
      onReasoning,
    })

    const calls = Array.isArray(result?.tool_calls) ? result.tool_calls : []
    if (!calls.length) {
      return { result, messages, toolResults, proposedEdit, reachedLimit: false }
    }

    const assistantCalls = calls.map((call, index) => toAssistantToolCall(call, `call_${round}_${index}`))
    messages.push({
      role: 'assistant',
      content: result?.response || null,
      tool_calls: assistantCalls,
    })

    for (const call of assistantCalls) {
      const toolName = call.function.name
      const args = normalizeToolArguments({ arguments_json: call.function.arguments })
      onActivity?.({
        phase: 'tool',
        title: `执行 ${toolName}`,
        detail: safeJsonStringify(args).slice(0, 240),
        status: 'running',
      })
      let toolResult = await callTool(toolName, args)
      if (toolName === 'workspace_propose_edit' && hasPreviewError(toolResult) && !toolResult?.isError) {
        toolResult = {
          ...toolResult,
          isError: true,
          structuredContent: {
            ...(toolResult?.structuredContent || {}),
            error: toolResult?.structuredContent?.error || '编辑预览失败，请根据失败文件重新生成编辑。',
            retryable: true,
          },
        }
      }
      toolResults.push({ call, result: toolResult })
      if (toolName === 'workspace_propose_edit' && toolResult?.structuredContent?.preview) {
        proposedEdit = toolResult.structuredContent
      }
      onActivity?.({
        phase: 'tool',
        title: `完成 ${toolName}`,
        detail: summarizeToolResult(toolName, toolResult),
        status: toolResult?.isError || hasPreviewError(toolResult) ? 'error' : 'done',
      })
      if (toolName === 'workspace_propose_edit' && toolResult?.structuredContent?.preview) {
        onProposedEdit?.(toolResult.structuredContent)
      }
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        name: toolName,
        content: stringifyToolResult(toolResult),
      })
    }
  }

  return {
    result: {
      mode,
      response: '已达到工具调用上限，已停止继续调用工具。请缩小问题范围或重试。',
      tool_calls: [],
      execution_summary: { headline: '达到工具调用上限', steps: [] },
      next_actions: [],
      stats: { tool_call_count: toolResults.length },
    },
    messages,
    toolResults,
    proposedEdit,
    reachedLimit: true,
  }
}

export const agentRunnerInternals = {
  buildAgentSystemPrompt,
  normalizeConversationHistory,
  summarizeToolResult,
  toOpenAiTools,
}
