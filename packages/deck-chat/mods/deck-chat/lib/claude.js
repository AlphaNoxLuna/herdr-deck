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
  /** Control requests sent to the CLI and waiting for its answer, by request id. */
  const waiting = new Map()
  /** The last message still waiting on a switch of model or effort, so messages keep their order. */
  let switching = null
  let sent = 0
  let asked = 0
  let stderr = ''
  /** The CLI's commands as `initialize` lists them, for the / menu. */
  let commands = null
  /** Commands only the CLI's terminal UI runs (init's `terminal_slash_commands`): not for the menu. */
  let tuiOnly = new Set(['doctor', 'send-to-project', 'color', 'focus', 'reload-plugins'])
  let toldCommands = ''
  /** A turn is running (from a message sent until its result). */
  let busy = false
  /** The person stopped the running turn; its result is the interruption, not a failure. */
  let stopping = false

  const tellSession = (fields) => {
    const changed = Object.fromEntries(Object.entries(fields).filter(([k, v]) => v !== undefined && session[k] !== v))
    if (!Object.keys(changed).length) return
    Object.assign(session, changed)
    io.emit({ type: 'session', ...changed })
  }

  const tellCommands = () => {
    if (!commands) return
    const list = commands
      .filter((c) => c?.name && !c.name.startsWith('__') && !tuiOnly.has(c.name))
      .map((c) => ({ name: c.name, about: c.description ?? '', hint: c.argumentHint ?? '' }))
    const said = JSON.stringify(list)
    if (said === toldCommands) return
    toldCommands = said
    io.emit({ type: 'session', commands: list })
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

  /** Hands a message (its content: words, or blocks with pictures) to the CLI, under a line saying
   * which model and effort answer it. */
  function deliver(content) {
    if (session.model) io.emit({ type: 'meta', model: session.model, effort: session.effort ?? null })
    io.write({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: '' })
  }

  function streamed(m) {
    const e = m.event ?? {}
    const key = `${m.api_message_id}:${e.index}`
    if (e.type === 'content_block_start') {
      const kind = e.content_block?.type
      blocks.set(key, kind)
      if (kind === 'text') io.emit({ type: 'text_start', id: key })
    } else if (e.type === 'content_block_delta') {
      if (e.delta?.type === 'text_delta' && blocks.get(key) === 'text') io.emit({ type: 'text_delta', id: key, text: e.delta.text })
    } else if (e.type === 'content_block_stop') {
      if (blocks.get(key) === 'text') io.emit({ type: 'text_end', id: key })
      blocks.delete(key)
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
    const interrupted = stopping && !ok
    busy = false
    stopping = false
    io.emit({
      type: 'turn_end',
      ok,
      ...(interrupted ? { interrupted: true } : ok ? {} : { error: m.result || (m.errors ?? []).join('\n') || m.subtype }),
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
      tellSession({ kind: 'claude', app: CLAUDE_APP, cwd: opts.cwd, sessionId: opts.resume ?? opts.sessionId, images: true })
      io.status('idle')
      listModels()
      readSettings()
      // The reply also names the account: only the commands are kept.
      control({ subtype: 'initialize' }).then((r) => {
        commands = Array.isArray(r?.commands) ? r.commands : []
        tellCommands()
      }, (e) => io.log(`no command list: ${e.message}`))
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
      if (m.type === 'system' && m.subtype === 'init') {
        if (Array.isArray(m.terminal_slash_commands)) {
          tuiOnly = new Set(m.terminal_slash_commands)
          tellCommands()
        }
        return tellSession({ sessionId: m.session_id, model: m.model, permissionMode: m.permissionMode })
      }
      if (m.type === 'user' && m.isReplay) return echoed(m)
      if (m.type === 'result') return finished(m)
      if (m.type === 'conversation_reset') return io.emit({ type: 'boundary', kind: 'clear' })
      if (m.type === 'control_request') return requested(m)
      if (m.type === 'control_response') return answered(m.response)
    },

    stderr(text) {
      stderr = (stderr + text).slice(-STDERR_KEEP)
    },

    command(cmd) {
      if (cmd.type === 'send') {
        const id = `you-${++sent}`
        const images = cmd.images ?? []
        unechoed.push(id)
        // Pictures go as image blocks ahead of the words; plain words as a string.
        const content = images.length
          ? [...images.map((x) => ({ type: 'image', source: { type: 'base64', media_type: x.mediaType, data: x.data } })), ...(cmd.text ? [{ type: 'text', text: cmd.text }] : [])]
          : cmd.text
        busy = true
        io.emit({ type: 'turn_start' })
        io.emit({ type: 'user', id, text: cmd.text, ...(images.length ? { images: images.map(({ mediaType, ref }) => ({ mediaType, ref })) } : {}) })
        io.status('working')
        const staged = Boolean(cmd.model || cmd.effort)
        if (!staged && !switching) return deliver(content)
        const mine = (switching ?? Promise.resolve())
          .then(() => staged && apply(cmd))
          .then(() => deliver(content))
          .finally(() => { if (switching === mine) switching = null })
        switching = mine
      } else if (cmd.type === 'clear') {
        // The CLI starts a new session for /clear and doesn't echo it back.
        if (busy) return
        busy = true
        io.write({ type: 'user', message: { role: 'user', content: '/clear' }, parent_tool_use_id: null, session_id: '' })
        io.emit({ type: 'turn_start' })
        io.status('working')
      } else if (cmd.type === 'interrupt') {
        // Harmless when nothing runs; only a running turn ends as interrupted.
        if (busy) stopping = true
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
