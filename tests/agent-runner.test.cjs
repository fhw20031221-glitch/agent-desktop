const test = require('node:test')
const assert = require('node:assert/strict')

test('agent loop 使用搜索和读取工具回答接口列表', async () => {
  const { runAgentLoop } = await import('../src/workspace/agent-runner.js')
  const activities = []
  const turnPayloads = []
  const toolCalls = [
    {
      id: 'call_search',
      type: 'function',
      function: {
        name: 'workspace_search',
        arguments: { query: 'api image routes' },
        arguments_json: '{"query":"api image routes"}',
      },
    },
    {
      id: 'call_read',
      type: 'function',
      function: {
        name: 'workspace_read_file',
        arguments: { path: 'app/main.py' },
        arguments_json: '{"path":"app/main.py"}',
      },
    },
  ]

  const outcome = await runAgentLoop({
    question: '这个项目有哪些接口？',
    mode: 'ask',
    sessionId: 'session-1',
    projectName: 'google-ai-proxy',
    activeFile: '',
    chatFiles: [],
    repoMapText: '- app/main.py',
    listTools: async () => ({
      tools: [
        { name: 'workspace_search', description: '搜索', inputSchema: { type: 'object' } },
        { name: 'workspace_read_file', description: '读取', inputSchema: { type: 'object' } },
      ],
    }),
    callTool: async (name) => ({
      content: [],
      structuredContent: name === 'workspace_search'
        ? { hits: [{ path: 'app/main.py' }] }
        : { path: 'app/main.py', content: '/health\n/api/image/generate\n/api/image/edit\n/api/image/compose' },
    }),
    startTurn: async (payload) => {
      turnPayloads.push(payload)
      if (turnPayloads.length === 1) {
        return { mode: 'ask', response: '', tool_calls: toolCalls, execution_summary: { steps: [] } }
      }
      return {
        mode: 'ask',
        response: '接口包括 /health、/api/image/generate、/api/image/edit、/api/image/compose。',
        tool_calls: [],
        execution_summary: { steps: [] },
      }
    },
    onActivity: (item) => activities.push(item),
  })

  assert.equal(turnPayloads[0].persist_user_message, true)
  assert.equal(turnPayloads[1].persist_user_message, false)
  assert.equal(outcome.result.response, '接口包括 /health、/api/image/generate、/api/image/edit、/api/image/compose。')
  assert.ok(outcome.messages.some((item) => item.role === 'tool' && item.name === 'workspace_read_file'))
  assert.ok(activities.some((item) => item.title === '完成 workspace_read_file'))
})

test('agent loop 带入当前会话历史消息', async () => {
  const { runAgentLoop } = await import('../src/workspace/agent-runner.js')
  const turnPayloads = []
  const activities = []
  const question = '我的前几句话是什么？'

  const outcome = await runAgentLoop({
    question,
    mode: 'ask',
    sessionId: 'session-1',
    projectName: 'test',
    activeFile: '',
    chatFiles: [],
    repoMapText: '- README.md',
    conversationHistory: [
      { role: 'user', content: '第一句：帮我用 Java 写 HelloWorld' },
      { role: 'assistant', content: '已生成编辑预览。' },
      { role: 'user', content: '第二句：检查服务健康值' },
      { role: 'user', content: question },
    ],
    listTools: async () => ({ tools: [] }),
    callTool: async () => ({ content: [], structuredContent: {} }),
    startTurn: async (payload) => {
      turnPayloads.push(payload)
      return {
        mode: 'ask',
        response: '你的前几句话包括 HelloWorld 和检查服务健康值。',
        tool_calls: [],
        execution_summary: { steps: [] },
      }
    },
    onActivity: (item) => activities.push(item),
  })

  assert.equal(outcome.result.response, '你的前几句话包括 HelloWorld 和检查服务健康值。')
  assert.equal(turnPayloads.length, 1)
  assert.deepEqual(
    turnPayloads[0].messages.slice(1).map((item) => [item.role, item.content]),
    [
      ['user', '第一句：帮我用 Java 写 HelloWorld'],
      ['assistant', '已生成编辑预览。'],
      ['user', '第二句：检查服务健康值'],
      ['user', question],
    ],
  )
  assert.equal(turnPayloads[0].messages.filter((item) => item.role === 'user' && item.content === question).length, 1)
  assert.ok(activities.some((item) => item.title === '载入会话上下文'))
})

test('agent system prompt 允许无激活文件时创建项目文件', async () => {
  const { agentRunnerInternals } = await import('../src/workspace/agent-runner.js')
  const prompt = agentRunnerInternals.buildAgentSystemPrompt({
    mode: 'code',
    projectName: 'test',
    activeFile: '',
    chatFiles: [],
    repoMapText: '项目结构:\n(空项目，暂无文件。可以根据用户需求创建新文件。)',
  })

  assert.match(prompt, /当前激活文件: 无/)
  assert.match(prompt, /不代表没有打开项目/)
  assert.match(prompt, /空 search/)
  assert.match(prompt, /创建新文件/)
})

test('agent loop 提取 workspace_propose_edit 预览结果', async () => {
  const { runAgentLoop } = await import('../src/workspace/agent-runner.js')
  const previews = []
  const outcome = await runAgentLoop({
    question: '把无效 aspectRatio 的错误提示改得更清楚。',
    mode: 'code',
    sessionId: 'session-1',
    projectName: 'google-ai-proxy',
    activeFile: 'app/main.py',
    chatFiles: [],
    repoMapText: '- app/main.py',
    listTools: async () => ({
      tools: [{ name: 'workspace_propose_edit', description: '编辑预览', inputSchema: { type: 'object' } }],
    }),
    callTool: async () => ({
      content: [],
      structuredContent: {
        summary: '优化错误提示',
        edits: [{ path: 'app/main.py', search: 'Invalid aspectRatio.', replace: 'Invalid aspectRatio. Please use allowed values.' }],
        preview: { files: [{ path: 'app/main.py', status: 'ready', diffText: '+Please use allowed values.' }], readyCount: 1, errorCount: 0 },
      },
    }),
    startTurn: async (payload) => {
      if (!payload.messages.some((item) => item.role === 'tool')) {
        return {
          mode: 'code',
          response: '',
          tool_calls: [
            {
              id: 'call_edit',
              type: 'function',
              function: {
                name: 'workspace_propose_edit',
                arguments: { edits: [{ path: 'app/main.py', search: 'Invalid aspectRatio.', replace: 'Invalid aspectRatio. Please use allowed values.' }] },
                arguments_json: '{"edits":[{"path":"app/main.py","search":"Invalid aspectRatio.","replace":"Invalid aspectRatio. Please use allowed values."}]}',
              },
            },
          ],
          execution_summary: { steps: [] },
        }
      }
      return { mode: 'code', response: '已生成编辑预览。', tool_calls: [], execution_summary: { steps: [] } }
    },
    onProposedEdit: (proposedEdit) => previews.push(proposedEdit),
  })

  assert.equal(outcome.proposedEdit.summary, '优化错误提示')
  assert.equal(outcome.proposedEdit.preview.readyCount, 1)
  assert.equal(previews.length, 1)
  assert.equal(previews[0].summary, '优化错误提示')
  assert.equal(outcome.result.response, '已生成编辑预览。')
})

test('agent loop 将编辑预览失败作为工具错误回灌并允许重试', async () => {
  const { runAgentLoop } = await import('../src/workspace/agent-runner.js')
  const turnPayloads = []
  const toolResults = []

  const outcome = await runAgentLoop({
    question: '给主入口加注释',
    mode: 'code',
    sessionId: 'session-1',
    projectName: 'google-ai-proxy',
    activeFile: 'app/main.py',
    chatFiles: [],
    repoMapText: '- app/main.py',
    listTools: async () => ({
      tools: [{ name: 'workspace_propose_edit', description: '编辑预览', inputSchema: { type: 'object' } }],
    }),
    callTool: async (_name, args) => {
      toolResults.push(args)
      if (toolResults.length === 1) {
        return {
          content: [],
          structuredContent: {
            summary: '失败编辑',
            edits: args.edits,
            preview: {
              files: [{ path: 'app/main.py', status: 'error', error: '第 1 个编辑块失败：SEARCH 未命中文件原文。' }],
              readyCount: 0,
              errorCount: 1,
            },
          },
        }
      }
      return {
        content: [],
        structuredContent: {
          summary: '修复后的编辑',
          edits: args.edits,
          preview: {
            files: [{ path: 'app/main.py', status: 'ready', diffText: '+# comment' }],
            readyCount: 1,
            errorCount: 0,
          },
        },
      }
    },
    startTurn: async (payload) => {
      turnPayloads.push(payload)
      if (turnPayloads.length === 1) {
        return {
          mode: 'code',
          response: '先尝试编辑。',
          tool_calls: [{
            id: 'call_bad_edit',
            type: 'function',
            function: {
              name: 'workspace_propose_edit',
              arguments: { edits: [{ path: 'app/main.py', search: 'invented', replace: 'fixed' }] },
              arguments_json: '{"edits":[{"path":"app/main.py","search":"invented","replace":"fixed"}]}',
            },
          }],
          execution_summary: { steps: [] },
        }
      }
      if (turnPayloads.length === 2) {
        const failedToolMessage = payload.messages.find((item) => item.role === 'tool')
        assert.match(failedToolMessage.content, /"isError": true/)
        return {
          mode: 'code',
          response: '根据失败原因重新生成。',
          tool_calls: [{
            id: 'call_fixed_edit',
            type: 'function',
            function: {
              name: 'workspace_propose_edit',
              arguments: { edits: [{ path: 'app/main.py', search: 'alpha', replace: '# comment\nalpha' }] },
              arguments_json: '{"edits":[{"path":"app/main.py","search":"alpha","replace":"# comment\\nalpha"}]}',
            },
          }],
          execution_summary: { steps: [] },
        }
      }
      return { mode: 'code', response: '已生成修复后的编辑预览。', tool_calls: [], execution_summary: { steps: [] } }
    },
  })

  assert.equal(toolResults.length, 2)
  assert.equal(outcome.proposedEdit.summary, '修复后的编辑')
  assert.equal(outcome.proposedEdit.preview.readyCount, 1)
  assert.equal(outcome.result.response, '已生成修复后的编辑预览。')
})

test('agent loop 达到工具调用上限后停止', async () => {
  const { runAgentLoop } = await import('../src/workspace/agent-runner.js')
  const outcome = await runAgentLoop({
    question: '反复搜索',
    mode: 'ask',
    sessionId: 'session-1',
    listTools: async () => ({ tools: [{ name: 'workspace_search', inputSchema: { type: 'object' } }] }),
    callTool: async () => ({ content: [], structuredContent: { hits: [] } }),
    startTurn: async () => ({
      mode: 'ask',
      response: '',
      tool_calls: [
        {
          id: `call_${Date.now()}`,
          type: 'function',
          function: { name: 'workspace_search', arguments: { query: 'loop' }, arguments_json: '{"query":"loop"}' },
        },
      ],
      execution_summary: { steps: [] },
    }),
    maxToolRounds: 2,
  })

  assert.equal(outcome.reachedLimit, true)
  assert.match(outcome.result.response, /工具调用上限/)
})
