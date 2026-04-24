import { dedupePaths } from './indexer.js'
import { buildSnippets } from './search.js'

function normalizeList(items) {
  return Array.from(new Set((items || []).map((item) => String(item || '').trim()).filter(Boolean)))
}

export function extractContextRequest(editPlan = {}) {
  return {
    reason: String(editPlan.explanation || '').trim(),
    queries: normalizeList(editPlan.context_queries),
    paths: dedupePaths(editPlan.context_paths || []),
  }
}

export function mergeSnippets(existing = [], additions = []) {
  const merged = new Map()
  for (const item of [...existing, ...additions]) {
    const path = String(item?.path || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    if (!path) continue
    merged.set(path, {
      path,
      language: item.language || 'plaintext',
      content: item.content || '',
      note: item.note || '',
    })
  }
  return [...merged.values()]
}

export async function collectContextRequestSnippets({
  editPlan,
  question,
  existingSnippets = [],
  searchFn,
  readFileFn,
  searchLimit = 6,
  maxQueries = 4,
  maxSnippets = 8,
} = {}) {
  const request = extractContextRequest(editPlan)
  const existingPaths = new Set((existingSnippets || []).map((item) => String(item?.path || '').replace(/\\/g, '/')))
  const queries = request.queries.length ? request.queries : [question].filter(Boolean)
  const searchPaths = []

  for (const query of queries.slice(0, maxQueries)) {
    const hits = searchFn ? await searchFn(query, searchLimit).catch(() => []) : []
    for (const hit of hits || []) {
      if (hit?.path) searchPaths.push(hit.path)
    }
  }

  const candidatePaths = dedupePaths([...request.paths, ...searchPaths])
    .filter((path) => !existingPaths.has(path))
    .slice(0, maxSnippets)
  const snippets = await buildSnippets(candidatePaths, readFileFn)

  return {
    request,
    candidatePaths,
    snippets,
  }
}
