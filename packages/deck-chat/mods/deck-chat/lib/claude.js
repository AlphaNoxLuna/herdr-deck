// The Claude Code adapter: drives `claude -p` over stream-json on its stdin and stdout, and turns
// what it prints into the chat events of lib/protocol.js. It does no I/O itself: the bridge gives it
// `io` and feeds it the CLI's lines, so tests can replay a recorded session through it.
//
// Every adapter has this shape (see lib/adapters.js):
//   spawn            { command, args } to start the CLI with (in the bridge's cwd)
//   start()          after the CLI started
//   line(text)       one line the CLI printed on stdout
//   stderr(text)     a chunk it printed on stderr
//   command(cmd)     one command from the pane (lib/protocol.js), other than hello and end
//   exit(code, sig)  the CLI ended
// and it answers through io: emit(event), write(object for the CLI's stdin), log(text), status(state, kind?).

import { claudeCard, claudeDone, claudeTodos, nextTasks } from './claudetools.js'

export const CLAUDE_APP = 'claude-code'

/** stderr kept for the exit event: the CLI's last words, not its whole life. */
const STDERR_KEEP = 2000

/**
 * opts: { cwd, sessionId (a new session's id) | resume (an existing one's), model? }.
 */
export function createClaude(opts, io) {
  const args = [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--include-partial-messages', '--replay-user-messages', '--permission-prompt-tool', 'stdio',
    // Without it thinking blocks stream empty (`-p` defaults to "updates"). Not in --help, works on 2.1.345+.
    '--thinking-display', 'summarized',
  ]
  if (opts.resume) args.push('--resume', opts.resume)
  else if (opts.sessionId) args.push('--session-id', opts.sessionId)
  if (opts.model) args.push('--model', opts.model)

  /** What the pane was last told about the session, so an unchanged init line says nothing. */
  const session = {}
  /** Messages sent and not yet echoed back by the CLI, oldest first. */
  const unechoed = []
  /** Content blocks being streamed, by `<message id>:<index>`, to their type. */
  const blocks = new Map()
  /** Tool calls waiting for their result, by tool use id: { name, input }. */
  const calls = new Map()
  /** The task list TaskCreate and TaskUpdate keep: [{ id, text, state }]. */
  let tasks = []
  /** Control requests sent to the CLI and waiting for its answer, by request id. */
  const waiting = new Map()
  /** The last message still waiting on a switch of model or effort, so messages keep their order. */
  let switching = null
  let sent = 0
  let asked = 0
  let stderr = ''

  const tellSession = (fields) => {
    const changed = Object.fromEntries(Object.entries(fields).filter(([k, v]) => v !== undefined && session[k] !== v))
    if (!Object.keys(changed).length) return
    Object.assign(session, changed)
    io.emit({ type: 'session', ...changed })
  }

  /** Sends a control request; resolves with the CLI's `response`, or rejects with its error. */
  function control(request) {
    const id = `deck-${++asked}`
    io.write({ type: 'control_request', request_id: id, request })
    return new Promise((resolve, reject) => waiting.set(id, { resolve, reject }))
  }

  function answered(response) {
    const w = waiting.get(response?.request_id)
    if (!w) return
    waiting.delete(response.request_id)
    if (response.subtype === 'error') w.reject(new Error(response.error ?? 'error'))
    else w.resolve(response.response ?? null)
  }

  /** A request from the CLI. Approvals are refused until the pane can ask the person (approval cards). */
  function requested(m) {
    const r = m.request ?? {}
    if (r.subtype === 'can_use_tool') {
      io.log(`refused ${r.tool_name}: this chat can't ask for approval yet`)
      io.write({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { behavior: 'deny', message: 'This chat cannot ask the person for approval yet, so the tool was not run.' } } })
      return
    }
    io.write({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: `Unsupported control request subtype: ${r.subtype}` } })
  }

  /** The models the CLI offers, for the model picker. */
  async function listModels() {
    try {
      tellSession({ models: claudeModels((await control({ subtype: 'list_models' }))?.models) })
    } catch (err) {
      io.log(`couldn't list models: ${err.message}`)
    }
  }

  /** The model and effort in use now, as the CLI applied them (it may lower an effort a model doesn't take). */
  async function readSettings() {
    try {
      const applied = (await control({ subtype: 'get_settings' }))?.applied ?? {}
      tellSession({ model: applied.model, effort: applied.effort })
    } catch (err) {
      io.log(`couldn't read settings: ${err.message}`)
    }
  }

  /** Switches to the model and effort the person staged for this message; what the CLI refuses goes to the log. */
  async function apply({ model, effort }) {
    try {
      if (model) await control({ subtype: 'set_model', model })
      if (effort) await control({ subtype: 'apply_flag_settings', settings: { effortLevel: effort } })
      io.log(`switched to ${[model, effort].filter(Boolean).join(' · ')}`)
    } catch (err) {
      io.log(`couldn't switch to ${[model, effort].filter(Boolean).join(' · ')}: ${err.message}`)
    }
    await readSettings()
  }

  /** Hands a message to the CLI, under a line saying which model and effort answer it. */
  function deliver(text) {
    if (session.model) io.emit({ type: 'meta', model: session.model, effort: session.effort ?? null })
    io.write({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, session_id: '' })
  }

  function streamed(m) {
    // A subagent's work is its Subtask's, not the main conversation's.
    if (m.parent_tool_use_id) return
    const e = m.event ?? {}
    const key = `${m.api_message_id}:${e.index}`
    if (e.type === 'content_block_start') {
      const block = e.content_block ?? {}
      const kind = block.type === 'redacted_thinking' ? 'thinking' : block.type
      blocks.set(key, kind)
      if (kind === 'text') io.emit({ type: 'text_start', id: key })
      else if (kind === 'thinking') io.emit({ type: 'thinking_start', id: key })
      else if (kind === 'tool_use') called(block.id, block.name, {})
    } else if (e.type === 'content_block_delta') {
      const d = e.delta ?? {}
      if (d.type === 'text_delta' && blocks.get(key) === 'text') io.emit({ type: 'text_delta', id: key, text: d.text })
      else if (d.type === 'thinking_delta' && d.thinking && blocks.get(key) === 'thinking') io.emit({ type: 'thinking_delta', id: key, text: d.thinking })
    } else if (e.type === 'content_block_stop') {
      if (blocks.get(key) === 'text') io.emit({ type: 'text_end', id: key })
      else if (blocks.get(key) === 'thinking') io.emit({ type: 'thinking_end', id: key })
      blocks.delete(key)
    }
  }

  /** A tool call began (input still empty) or its whole input arrived: the card, list or plan it makes. */
  function called(id, name, input) {
    calls.set(id, { name, input })
    if (name === 'TodoWrite') {
      if (input.todos) io.emit({ type: 'todo', todos: claudeTodos(input) })
      return
    }
    if (name === 'ExitPlanMode') {
      if (typeof input.plan === 'string' && input.plan.trim()) io.emit({ type: 'plan', id, md: input.plan })
      return
    }
    const body = claudeCard(name, input)
    if (body) io.emit({ type: 'tool', id, status: 'running', body })
  }

  /** A whole assistant message: the complete input of each tool call it holds. Its text and thinking
   * came streamed already. */
  function said(m) {
    if (m.parent_tool_use_id) return
    for (const c of m.message?.content ?? []) {
      if (c.type === 'tool_use') called(c.id, c.name, c.input ?? {})
    }
  }

  /** Tool results, which come back as a user message. */
  function resulted(m) {
    if (m.parent_tool_use_id) return
    const content = m.message?.content
    if (!Array.isArray(content)) return
    for (const block of content) {
      if (block.type !== 'tool_result') continue
      const call = calls.get(block.tool_use_id)
      if (!call) continue
      calls.delete(block.tool_use_id)
      const next = nextTasks(tasks, call.name, call.input, block, m.tool_use_result)
      if (next) {
        tasks = next
        io.emit({ type: 'todo', todos: tasks.map(({ text, state }) => ({ text, state })) })
      }
      const done = claudeDone(call.name, call.input, block, m.tool_use_result)
      if (done) io.emit({ type: 'tool', id: block.tool_use_id, ...done })
    }
  }

  function echoed(m) {
    if (m.local_command_run) return
    const content = m.message?.content
    const text = typeof content === 'string' ? content : (content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n')
    if (unechoed.length) {
      unechoed.shift()
      return
    }
    io.emit({ type: 'user', id: m.uuid ?? `echo-${sent}-${Date.now()}`, text })
  }

  function finished(m) {
    const ok = !m.is_error
    io.emit({
      type: 'turn_end',
      ok,
      ...(ok ? {} : { error: m.result || (m.errors ?? []).join('\n') || m.subtype }),
      ...(m.usage ? { usage: m.usage } : {}),
      ...(m.total_cost_usd !== undefined ? { costUsd: m.total_cost_usd } : {}),
      ...(m.duration_ms !== undefined ? { ms: m.duration_ms } : {}),
    })
    io.status('idle')
  }

  return {
    spawn: { command: 'claude', args },
    control,

    start() {
      tellSession({ kind: 'claude', app: CLAUDE_APP, cwd: opts.cwd, sessionId: opts.resume ?? opts.sessionId })
      io.status('idle')
      listModels()
      readSettings()
    },

    line(text) {
      let m
      try {
        m = JSON.parse(text)
      } catch {
        io.log(`claude: ${text}`)
        return
      }
      if (m.type === 'stream_event') return streamed(m)
      if (m.type === 'system' && m.subtype === 'init') return tellSession({ sessionId: m.session_id, model: m.model, permissionMode: m.permissionMode })
      if (m.type === 'user' && m.isReplay) return echoed(m)
      if (m.type === 'user') return resulted(m)
      if (m.type === 'assistant') return said(m)
      if (m.type === 'result') return finished(m)
      if (m.type === 'control_request') return requested(m)
      if (m.type === 'control_response') return answered(m.response)
    },

    stderr(text) {
      stderr = (stderr + text).slice(-STDERR_KEEP)
    },

    command(cmd) {
      if (cmd.type === 'send') {
        const id = `you-${++sent}`
        unechoed.push(id)
        io.emit({ type: 'turn_start' })
        io.emit({ type: 'user', id, text: cmd.text })
        io.status('working')
        const staged = Boolean(cmd.model || cmd.effort)
        if (!staged && !switching) return deliver(cmd.text)
        const mine = (switching ?? Promise.resolve())
          .then(() => staged && apply(cmd))
          .then(() => deliver(cmd.text))
          .finally(() => { if (switching === mine) switching = null })
        switching = mine
      } else if (cmd.type === 'interrupt') {
        control({ subtype: 'interrupt' }).catch((e) => io.log(`interrupt failed: ${e.message}`))
      }
    },

    exit(code, signal) {
      for (const w of waiting.values()) w.reject(new Error('claude exited'))
      waiting.clear()
      io.emit({ type: 'exit', code, signal, stderr: stderr.trim() })
      io.status('idle')
    },
  }
}

/**
 * Claude's `list_models` as the pickers' models (lib/models.js). A model goes by its full id, so the
 * `default` entry and the alias it stands for are one model, listed once under the alias's name.
 */
function claudeModels(list) {
  const out = []
  /** Ids listed so far only as `default`, whose entry takes the alias's name when it comes. */
  const unnamed = new Set()
  for (const m of list ?? []) {
    const model = { id: m.resolvedModel ?? m.value, name: m.displayName ?? m.value, efforts: m.supportsEffort ? (m.supportedEffortLevels ?? []) : [] }
    if (m.overflow) model.more = true
    const same = out.findIndex((x) => x.id === model.id)
    if (same < 0) {
      out.push(model)
      if (m.value === 'default') unnamed.add(model.id)
    } else if (unnamed.delete(model.id)) out[same] = model
  }
  return out
}
