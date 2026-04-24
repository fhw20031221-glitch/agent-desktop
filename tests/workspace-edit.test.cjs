const test = require('node:test')
const assert = require('node:assert/strict')

const {
  applyBlocksToContent,
  createUnifiedDiff,
  decodeUtf8Strict,
  groupEditsByPath,
} = require('../electron/workspace-edit.cjs')

test('decodeUtf8Strict accepts normal UTF-8 text', () => {
  const text = decodeUtf8Strict(Buffer.from('你好，Agent Desktop', 'utf8'))
  assert.equal(text, '你好，Agent Desktop')
})

test('decodeUtf8Strict rejects binary-looking content', () => {
  assert.throws(
    () => decodeUtf8Strict(Buffer.from([0x41, 0x00, 0x42])),
    /二进制内容/,
  )
})

test('groupEditsByPath normalizes and groups edits by path', () => {
  const grouped = groupEditsByPath([
    { path: '\\src\\main.py', search: 'old', replace: 'new' },
    { path: 'src/main.py', search: 'foo', replace: 'bar' },
    { path: 'src/util.py', search: 'x', replace: 'y' },
  ])

  assert.deepEqual([...grouped.keys()], ['src/main.py', 'src/util.py'])
  assert.equal(grouped.get('src/main.py').length, 2)
  assert.equal(grouped.get('src/util.py').length, 1)
})

test('applyBlocksToContent applies a single block and preserves CRLF', () => {
  const original = 'def check_flag():\r\n    return False\r\n'
  const result = applyBlocksToContent(original, [
    {
      path: 'sample.py',
      search: 'def check_flag():\n    return False',
      replace: 'def check_flag():\n    return True',
    },
  ])

  assert.equal(result.ok, true)
  assert.equal(result.after, 'def check_flag():\r\n    return True\r\n')
})

test('applyBlocksToContent rejects ambiguous replacements', () => {
  const original = 'value = old\nvalue = old\n'
  const result = applyBlocksToContent(original, [
    {
      path: 'sample.py',
      search: 'value = old',
      replace: 'value = new',
    },
  ])

  assert.equal(result.ok, false)
  assert.match(result.error, /命中多处/)
})

test('applyBlocksToContent supports creating a new file with empty SEARCH', () => {
  const result = applyBlocksToContent('', [
    {
      path: 'docs/new_file.md',
      search: '',
      replace: '# New File\nhello\n',
    },
  ], { fileExists: false })

  assert.equal(result.ok, true)
  assert.equal(result.before, '')
  assert.equal(result.after, '# New File\nhello\n')
})

test('applyBlocksToContent rejects empty SEARCH for existing files', () => {
  const result = applyBlocksToContent('hello\n', [
    {
      path: 'sample.py',
      search: '',
      replace: 'world\n',
    },
  ], { fileExists: true })

  assert.equal(result.ok, false)
  assert.match(result.error, /空 SEARCH 仅允许用于新建文件/)
})

test('createUnifiedDiff outputs standard headers and line changes', () => {
  const diff = createUnifiedDiff(
    'sample.py',
    'def check_flag():\n    return False\n',
    'def check_flag():\n    return True\n',
  )

  assert.match(diff, /--- a\/sample\.py/)
  assert.match(diff, /\+\+\+ b\/sample\.py/)
  assert.match(diff, /-    return False/)
  assert.match(diff, /\+    return True/)
})
