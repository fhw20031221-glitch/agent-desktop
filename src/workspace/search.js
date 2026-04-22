import { dedupePaths } from './indexer.js'

export async function collectRelevantPaths({ question, activeFile, chatFiles, searchFn, limit = 6 }) {
  const base = dedupePaths([activeFile, ...(chatFiles || [])])
  const query = String(question || '').trim()
  if (!query) return base

  const searchHits = await searchFn(query, limit).catch(() => [])
  const hitPaths = (searchHits || []).map((item) => item.path)
  return dedupePaths([...base, ...hitPaths]).slice(0, limit)
}

export async function buildSnippets(paths, readFileFn) {
  const snippets = []
  for (const projectPath of paths || []) {
    const result = await readFileFn(projectPath).catch(() => null)
    if (!result) continue
    snippets.push({
      path: result.path,
      language: result.language,
      content: result.content,
      note: '',
    })
  }
  return snippets
}
