const test = require('node:test')
const assert = require('node:assert/strict')

test('extractContextRequest normalizes model context request fields', async () => {
  const { extractContextRequest } = await import('../src/workspace/context-request.js')

  const request = extractContextRequest({
    explanation: '需要认证上下文',
    context_queries: [' auth service ', 'auth service', ''],
    context_paths: ['\\src\\auth.js', 'src/auth.js', ''],
  })

  assert.deepEqual(request, {
    reason: '需要认证上下文',
    queries: ['auth service'],
    paths: ['src/auth.js'],
  })
})

test('collectContextRequestSnippets reads requested and searched files without duplicates', async () => {
  const { collectContextRequestSnippets, mergeSnippets } = await import('../src/workspace/context-request.js')

  const files = new Map([
    ['src/auth.js', { path: 'src/auth.js', language: 'javascript', content: 'export const login = () => true\n', note: '' }],
    ['src/session.js', { path: 'src/session.js', language: 'javascript', content: 'export const save = () => true\n', note: '' }],
  ])
  const existing = [
    { path: 'src/main.js', language: 'javascript', content: 'main()\n', note: '' },
  ]

  const result = await collectContextRequestSnippets({
    editPlan: {
      explanation: '需要读取认证实现',
      context_queries: ['login session'],
      context_paths: ['src/auth.js'],
    },
    question: '修复登录',
    existingSnippets: existing,
    searchFn: async () => [{ path: 'src/session.js' }, { path: 'src/main.js' }],
    readFileFn: async (projectPath) => files.get(projectPath),
  })

  assert.deepEqual(result.candidatePaths, ['src/auth.js', 'src/session.js'])
  assert.deepEqual(result.snippets.map((item) => item.path), ['src/auth.js', 'src/session.js'])

  const merged = mergeSnippets(existing, result.snippets)
  assert.deepEqual(merged.map((item) => item.path), ['src/main.js', 'src/auth.js', 'src/session.js'])
})
