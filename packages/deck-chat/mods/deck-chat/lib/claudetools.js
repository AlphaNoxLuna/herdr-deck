// Claude Code's tools as chat cards (lib/tools.js): which card a call shows as, from its name and
// input, and what the card shows once the result is in. The Claude adapter (lib/claude.js) uses it
// for the live stream; a session log's entries carry the same input and `toolUseResult`, so its
// history can use it too. Also the todo list, from TodoWrite or from TaskCreate/TaskUpdate.
import { tail, head, patchDiff, addedDiff, replaceDiff, editBody } from './tools.js'

/** Tools that are no card: the todo list and the plan card show them, questions are answered on
 * their own card, and ToolSearch only loads other tools. */
const ELSEWHERE = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'ExitPlanMode', 'AskUserQuestion', 'ToolSearch'])
const EDITS = new Set(['Edit', 'MultiEdit', 'Write'])

/** A plain `rg`/`grep` run, no pipes, lists or redirects: a search, as the card says. */
const SEARCH = /^\s*(rg|grep|egrep|fgrep|git\s+grep)\s/
const isSearch = (cmd) => SEARCH.test(cmd ?? '') && !/[|;&<>`\n]|\$\(/.test(cmd)

/** A tool result's text: its string, or its text blocks. Claude wraps some errors in a tag. */
export function resultText(block) {
  const c = block?.content
  const text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x?.type === 'text').map((x) => x.text).join('\n') : ''
  return text.replace(/^<tool_use_error>([\s\S]*)<\/tool_use_error>$/, '$1').trim()
}

/** What a call is about, in a line: the first of the fields tools usually lead with. */
function gist(input) {
  const pick = ['description', 'query', 'url', 'file_path', 'notebook_path', 'path', 'command', 'skill', 'pattern', 'prompt']
    .map((k) => input?.[k])
    .find((v) => typeof v === 'string' && v.trim())
    ?? Object.values(input ?? {}).find((v) => typeof v === 'string' && v.trim())
    ?? ''
  const line = pick.trim().split('\n')[0]
  return line.length > 200 ? `${line.slice(0, 199)}…` : line
}

/** An MCP tool's name as its server and tool: `mcp__github__get_issue` → `github · get_issue`. */
const toolName = (name) => (name.startsWith('mcp__') ? name.slice(5).split('__').join(' · ') : name)

/** The change an edit call means, before its result says where it landed. */
function plannedDiff(name, input) {
  if (name === 'Write') return addedDiff(input?.content)
  if (name === 'MultiEdit') return (input?.edits ?? []).map((e) => replaceDiff(e.old_string, e.new_string)).join('\n')
  return replaceDiff(input?.old_string, input?.new_string)
}

/** The card a call shows as while it runs; input may still be empty. null: no card. */
export function claudeCard(name, input = {}) {
  if (ELSEWHERE.has(name)) return null
  if (name === 'Bash') {
    const cmd = input.command ?? ''
    return isSearch(cmd) ? { kind: 'search', pattern: cmd, hits: '' } : { kind: 'command', cmd, output: '' }
  }
  if (name === 'Read') return { kind: 'read', path: input.file_path ?? '' }
  if (EDITS.has(name)) return editBody(input.file_path ?? '', plannedDiff(name, input))
  if (name === 'Grep' || name === 'Glob') return { kind: 'search', pattern: input.pattern ?? '', hits: '' }
  if (name === 'WebSearch') return { kind: 'search', pattern: input.query ?? '', hits: '' }
  return { kind: 'other', name: toolName(name), summary: gist(input), output: '' }
}

/** Search hits from a search tool's result. */
function hitsOf(name, extra, text) {
  if (name === 'WebSearch') {
    const links = (extra?.results ?? []).flatMap((r) => (Array.isArray(r?.content) ? r.content : []))
    return links.map((l) => `${l.title} — ${l.url}`).join('\n')
  }
  if (extra && typeof extra === 'object') {
    if (typeof extra.content === 'string' && extra.mode === 'content') return extra.content
    if (Array.isArray(extra.filenames)) return extra.filenames.join('\n')
  }
  return text
}

/**
 * The card once the call ended: { status: 'ok' | 'err', body }, or null for no card.
 * block: the `tool_result` block; extra: the message's `tool_use_result` (an object, or a string
 * when the tool failed).
 */
export function claudeDone(name, input = {}, block, extra) {
  const card = claudeCard(name, input)
  if (!card) return null
  const failed = Boolean(block?.is_error)
  const text = resultText(block)
  if (name === 'Bash') {
    // A failed run's text starts with its exit code; a run that finished says nothing of it.
    const m = failed ? text.match(/^Exit code (\d+)\n?/) : null
    const exit = m ? Number(m[1]) : failed || extra?.interrupted ? undefined : 0
    const said = m ? text.slice(m[0].length) : typeof extra === 'object' && extra && 'stdout' in extra
      ? [extra.stdout, extra.stderr].filter(Boolean).join('\n')
      : text
    if (card.kind === 'search') {
      // grep and rg exit 1 when nothing matched: no hits, not a failure.
      if (exit === 0 || (exit === 1 && !said.trim())) {
        const { text: hits, more } = head(exit === 0 ? said : '')
        return { status: 'ok', body: { ...card, hits, ...(more ? { more } : {}) } }
      }
      return { status: 'err', body: { ...card, error: said || text } }
    }
    const { text: output, earlier } = tail(said)
    return {
      status: exit === 0 ? 'ok' : 'err',
      body: { ...card, output, ...(exit !== undefined ? { exit } : {}), ...(earlier ? { earlier } : {}) },
    }
  }
  if (failed) {
    const { kind, ...rest } = card
    return { status: 'err', body: { kind, ...rest, ...(kind === 'other' ? { output: text } : { error: text }) } }
  }
  if (card.kind === 'read') {
    const n = extra?.file?.numLines
    return { status: 'ok', body: { ...card, ...(typeof n === 'number' ? { lines: n } : {}) } }
  }
  if (card.kind === 'edit') {
    const diff = extra?.structuredPatch?.length ? patchDiff(extra.structuredPatch)
      : extra?.type === 'create' ? addedDiff(extra.content)
        : plannedDiff(name, input)
    return { status: 'ok', body: editBody(card.path, diff) }
  }
  if (card.kind === 'search') {
    const { text: hits, more } = head(hitsOf(name, extra, text))
    return { status: 'ok', body: { ...card, hits, ...(more ? { more } : {}) } }
  }
  const { text: output, more } = head(text)
  return { status: 'ok', body: { ...card, output, ...(more ? { more } : {}) } }
}

/** AskUserQuestion's questions as a question card asks them (lib/protocol.js `question`). */
export function claudeQuestions(input) {
  return (input?.questions ?? []).map((q) => ({
    text: q.question,
    ...(q.header ? { header: q.header } : {}),
    options: (q.options ?? []).map((o) => (o.description ? { label: o.label, about: o.description } : { label: o.label })),
    ...(q.multiSelect ? { multi: true } : {}),
  }))
}

/** TodoWrite's list: pending, in progress and completed as todo, doing and done. */
export function claudeTodos(input) {
  const state = { completed: 'done', in_progress: 'doing' }
  return (input?.todos ?? []).map((t) => ({ text: t.content ?? '', state: state[t.status] ?? 'todo' }))
}

/**
 * The task list after a TaskCreate or TaskUpdate call ended, as [{ id, text, state }], or null when
 * the call changed nothing (another tool, or a failed call).
 */
export function nextTasks(tasks, name, input, block, extra) {
  if (block?.is_error || (name !== 'TaskCreate' && name !== 'TaskUpdate')) return null
  if (name === 'TaskCreate') {
    const id = extra?.task?.id ?? resultText(block).match(/Task #(\S+) created/)?.[1]
    if (!id) return null
    return [...tasks.filter((x) => x.id !== String(id)), { id: String(id), text: extra?.task?.subject ?? input?.subject ?? '', state: 'todo' }]
  }
  const id = String(input?.taskId ?? '')
  if (!tasks.some((x) => x.id === id)) return null
  if (input.status === 'deleted') return tasks.filter((x) => x.id !== id)
  const state = { completed: 'done', in_progress: 'doing', pending: 'todo' }[input.status]
  return tasks.map((x) => (x.id === id ? { ...x, ...(state ? { state } : {}), ...(input.subject ? { text: input.subject } : {}) } : x))
}
