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
import { SUBTASK_TOOLS, subtaskCard, subtaskDone } from './subtasks.js'
import { PLAN_OPTIONS } from './protocol.js'

export const CLAUDE_APP = 'claude-code'

/** stderr kept for the exit event: the CLI's last words, not its whole life. */
const STDERR_KEEP = 2000

/**
 * The card a `can_use_tool` request becomes (lib/protocol.js `approval` or `question`). "Always allow"
 * offers only the request's own rules, and only for this session: sent back as suggested they would
 * be written to the project's settings, and its mode suggestion would switch the whole session to
 * accepting edits. A file edit has no rule to offer, only that mode, so for edits that is "always".
 */
function cardFor(id, r) {
  const input = r.input ?? {}
  const toolUseId = r.tool_use_id
  if (r.tool_name === 'AskUserQuestion') {
    const questions = (input.questions ?? []).map((q) => ({
      text: q.question,
      ...(q.header ? { header: q.header } : {}),
      options: (q.options ?? []).map((o) => (o.description ? { label: o.label, about: o.description } : { label: o.label })),
      ...(q.multiSelect ? { multi: true } : {}),
    }))
    return { type: 'question', id, questions, toolUseId }
  }
  if (r.tool_name === 'ExitPlanMode') return { type: 'question', id, kind: 'plan', plan: input.plan ?? '', toolUseId }
  const rules = alwaysRules(r)
  const detail = input.command ?? input.file_path ?? input.notebook_path ?? input.url ?? input.pattern ?? input.query ?? r.description ?? JSON.stringify(input)
  const about = input.command && r.description ? r.description : undefined
  return {
    type: 'approval', id, tool: r.display_name ?? r.tool_name, detail: String(detail),
    ...(about ? { about } : {}),
    ...(rules ? { always: rules.map((x) => x.ruleContent ?? x.toolName).join(', ') } : { alwaysEdits: true }),
    toolUseId,
  }
}

/** What the CLI hears for an approval card's choice ('once' | 'always' | 'deny'), or null. */
function approvalAnswer(r, choice) {
  const input = r.input ?? {}
  if (choice === 'once') return { behavior: 'allow', updatedInput: input }
  if (choice === 'always') {
    const rules = alwaysRules(r)
    const updatedPermissions = rules
      ? [{ type: 'addRules', rules, behavior: 'allow', destination: 'session' }]
      : [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]
    return { behavior: 'allow', updatedInput: input, updatedPermissions }
  }
  // Interrupting ends the turn, so the agent waits for the person instead of trying another way.
  if (choice === 'deny') return { behavior: 'deny', message: 'The user denied this.', interrupt: true }
  return null
}

/**
 * What the CLI hears for a question card's answers, one per question: { picks: option indexes,
 * other?: the person's own words }. AskUserQuestion takes each answer as text under the question's
 * own words, several picks joined with commas.
 */
function questionAnswer(r, answers) {
  const input = r.input ?? {}
  if (r.tool_name === 'ExitPlanMode') return planAnswer(input, answers?.[0])
  const questions = input.questions ?? []
  if (!Array.isArray(answers) || answers.length !== questions.length) return null
  const text = (q, a) => [...(a.picks ?? []).map((i) => q.options?.[i]?.label).filter(Boolean), a.other?.trim()].filter(Boolean).join(', ')
  return { behavior: 'allow', updatedInput: { ...input, answers: Object.fromEntries(questions.map((q, i) => [q.question, text(q, answers[i])])) } }
}

/** What the CLI hears for a plan card's answer: start (accepting edits or asking before them), keep
 * planning and wait for the person, or keep planning with what the person wrote. */
function planAnswer(input, a) {
  if (!a) return null
  const other = a.other?.trim()
  if (other) return { behavior: 'deny', message: `The user wants changes to the plan before you start: ${other}` }
  const pick = PLAN_OPTIONS[a.picks?.[0]]
  if (pick === 'edit') return { behavior: 'allow', updatedInput: input, updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] }
  if (pick === 'ask') return { behavior: 'allow', updatedInput: input }
  if (pick === 'keep') return { behavior: 'deny', message: 'The user wants to keep planning.', interrupt: true }
  return null
}

/** The rules "always allow" adds: the request's own, or one for the whole tool when it suggests
 * nothing; none (null) when the only suggestion is to accept edits. */
function alwaysRules(r) {
  const suggested = r.permission_suggestions ?? []
  const rules = suggested.filter((s) => s.type === 'addRules').flatMap((s) => s.rules ?? [])
  if (rules.length) return rules
  if (suggested.some((s) => s.type === 'setMode' && s.mode === 'acceptEdits')) return null
  return [{ toolName: r.tool_name }]
}

/**
 * opts: { cwd, sessionId (a new session's id) | resume (an existing one's), model? }.
 */
export function createClaude(opts, io) {
  const args = [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--include-partial-messages', '--replay-user-messages', '--permission-prompt-tool', 'stdio',
    // Without it thinking blocks stream empty (`-p` defaults to "updates"). Not in --help, works on 2.1.345+.
    '--thinking-display', 'summarized',
    // Without it the CLI refuses to switch to bypassPermissions later; it bypasses nothing by itself.
    '--allow-dangerously-skip-permissions',
    // A Subtask's own words and thinking, which the CLI otherwise keeps to its tool calls.
    '--forward-subagent-text',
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
  /** Tool calls waiting for their result, by tool use id: { name, input, parent? }. */
  const calls = new Map()
  /** Subtasks not yet finished, by the id of the call that started them: { parent, background, prompt,
   * echoed }. prompt: what its subagent was told, shown from the call's input (a Subtask in the
   * background never gets it forwarded); echoed: the forwarded copy came, and was left out. */
  const subtasks = new Map()
  /** The task list TaskCreate and TaskUpdate keep: [{ id, text, state }]. */
  let tasks = []
  /** Control requests sent to the CLI and waiting for its answer, by request id. */
  const waiting = new Map()
  /** The CLI's requests waiting for the person, by request id: { r: the request, card: its event }. */
  const pending = new Map()
  /** The last message still waiting on a switch of model or effort, so messages keep their order. */
  let switching = null
  let sent = 0
  /** Messages a subagent was told that came without an id of their own. */
  let told = 0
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

  /** A request from the CLI. Asking to use a tool becomes a card the person answers (`answer`). */
  function requested(m) {
    const r = m.request ?? {}
    if (r.subtype === 'can_use_tool') {
      const card = cardFor(m.request_id, r)
      pending.set(m.request_id, { r, card })
      io.emit(card)
      io.status('blocked', card.type === 'approval' ? 'permission' : 'question')
      return
    }
    io.write({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: `Unsupported control request subtype: ${r.subtype}` } })
  }

  /** The person answered a card (lib/protocol.js `answer`): tell the CLI, record it, work on. */
  function answer(cmd) {
    const p = pending.get(cmd.id)
    if (!p) return
    const response = p.card.type === 'approval' ? approvalAnswer(p.r, cmd.choice) : questionAnswer(p.r, cmd.answers)
    if (!response) return
    pending.delete(cmd.id)
    io.write({ type: 'control_response', response: { subtype: 'success', request_id: cmd.id, response } })
    io.emit({ type: 'answered', id: cmd.id, ...(p.card.type === 'approval' ? { choice: cmd.choice } : { answers: cmd.answers }) })
    stillWaiting()
  }

  /** Cards the person can no longer answer (the CLI withdrew them, or stopped) are withdrawn. */
  function withdraw(id) {
    if (!pending.delete(id)) return false
    io.emit({ type: 'answered', id, cancelled: true })
    return true
  }

  /** Blocked while any card waits, on the newest one; working again once none does. */
  function stillWaiting() {
    const last = [...pending.values()].at(-1)
    if (last) io.status('blocked', last.card.type === 'approval' ? 'permission' : 'question')
    else io.status('working')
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
    // A subagent doesn't stream; its whole messages come as they are (said).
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

  /**
   * A tool call began (input still empty) or its whole input arrived: the card, list or plan it makes.
   * parent: the Subtask whose subagent made the call (null: the main conversation's).
   */
  function called(id, name, input, parent = null) {
    calls.set(id, { name, input, parent })
    const under = parent ? { parent } : {}
    if (SUBTASK_TOOLS.has(name)) {
      let s = subtasks.get(id)
      if (!s) subtasks.set(id, (s = { parent, background: false, prompt: null, echoed: false }))
      io.emit({ type: 'subtask', id, ...under, status: 'running', ...subtaskCard(input) })
      if (!s.prompt && typeof input.prompt === 'string' && input.prompt.trim()) {
        s.prompt = input.prompt
        io.emit({ type: 'user', id: `${id}:prompt`, parent: id, text: input.prompt })
      }
      return
    }
    if (name === 'TodoWrite') {
      if (input.todos) io.emit({ type: 'todo', ...under, todos: claudeTodos(input) })
      return
    }
    if (name === 'ExitPlanMode') {
      if (typeof input.plan === 'string' && input.plan.trim()) io.emit({ type: 'plan', id, ...under, md: input.plan })
      return
    }
    const body = claudeCard(name, input)
    if (body) io.emit({ type: 'tool', id, ...under, status: 'running', body })
  }

  /** A whole assistant message: the complete input of each tool call it holds. The main
   * conversation's text and thinking came streamed already; a subagent's come only here, whole. */
  function said(m) {
    const parent = m.parent_tool_use_id ?? null
    const content = m.message?.content ?? []
    content.forEach((c, i) => {
      if (c.type === 'tool_use') return called(c.id, c.name, c.input ?? {}, parent)
      if (!parent) return
      // Each line holds one block; the line's own id keeps blocks of one message apart.
      const id = `${m.uuid ?? m.message?.id}:${i}`
      if (c.type === 'text' && c.text?.trim()) {
        io.emit({ type: 'text_start', id, parent })
        io.emit({ type: 'text_delta', id, parent, text: c.text })
        io.emit({ type: 'text_end', id, parent })
      } else if (c.type === 'thinking' && c.thinking?.trim()) {
        io.emit({ type: 'thinking_start', id, parent })
        io.emit({ type: 'thinking_delta', id, parent, text: c.thinking })
        io.emit({ type: 'thinking_end', id, parent })
      }
    })
  }

  /** Tool results, which come back as a user message; in a Subtask, also what its subagent was told. */
  function resulted(m) {
    const parent = m.parent_tool_use_id ?? null
    const content = m.message?.content
    if (parent) {
      const text = typeof content === 'string' ? content : Array.isArray(content) ? content.filter((c) => c.type === 'text').map((c) => c.text).join('\n') : ''
      const s = subtasks.get(parent)
      if (s && !s.echoed && text === s.prompt) s.echoed = true
      else if (text.trim()) io.emit({ type: 'user', id: m.uuid ?? `${parent}:told-${++told}`, parent, text })
    }
    if (!Array.isArray(content)) return
    for (const block of content) {
      if (block.type !== 'tool_result') continue
      const call = calls.get(block.tool_use_id)
      if (!call) continue
      calls.delete(block.tool_use_id)
      const under = call.parent ? { parent: call.parent } : {}
      if (SUBTASK_TOOLS.has(call.name)) {
        subtaskEnded(block.tool_use_id, subtaskDone(block, m.tool_use_result), m.tool_use_result?.agentId)
        continue
      }
      // The task list is the main conversation's; a subagent keeps its own to itself.
      const next = call.parent ? null : nextTasks(tasks, call.name, call.input, block, m.tool_use_result)
      if (next) {
        tasks = next
        io.emit({ type: 'todo', todos: tasks.map(({ text, state }) => ({ text, state })) })
      }
      const done = claudeDone(call.name, call.input, block, m.tool_use_result)
      if (done) io.emit({ type: 'tool', id: block.tool_use_id, ...under, ...done })
    }
  }

  /** A Subtask's call returned: with how it ended, or (done null) having started it in the background. */
  function subtaskEnded(id, done, agent) {
    const s = subtasks.get(id)
    const under = s?.parent ? { parent: s.parent } : {}
    if (done) {
      subtasks.delete(id)
      io.emit({ type: 'subtask', id, ...under, ...done })
    } else if (s && !s.background) {
      s.background = true
      io.emit({ type: 'subtask', id, ...under, background: true, ...(agent ? { agent } : {}) })
    }
  }

  /** The CLI's word on a Subtask: its agent once started; the end of one that ran in the background. */
  function tasked(m) {
    const s = subtasks.get(m.tool_use_id)
    if (!s || (m.subtype === 'task_started' && m.task_type !== 'local_agent')) return
    const under = s.parent ? { parent: s.parent } : {}
    if (m.subtype === 'task_started') {
      if (m.is_backgrounded) s.background = true
      io.emit({ type: 'subtask', id: m.tool_use_id, ...under, agent: m.task_id, ...(m.is_backgrounded ? { background: true } : {}) })
    } else if (m.subtype === 'task_notification' && s.background) {
      // A Subtask in the foreground ends with its call's result, which comes right after this.
      subtasks.delete(m.tool_use_id)
      const steps = m.usage?.tool_uses
      io.emit({ type: 'subtask', id: m.tool_use_id, ...under, status: m.status === 'completed' ? 'ok' : 'err', result: m.summary ?? '', ...(typeof steps === 'number' ? { steps } : {}) })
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
    for (const id of [...pending.keys()]) withdraw(id)
    // A turn stopped (the stop button, or a denial, which interrupts it) ends as `aborted_…`: not a
    // failure. Only the person's stop leaves the interrupted mark.
    const aborted = /^aborted/.test(m.terminal_reason ?? '')
    const ok = !m.is_error || aborted
    const interrupted = stopping && (aborted || Boolean(m.is_error))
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
      // The mode it begins in (the person's settings may name one) is known before the first message,
      // and so are the commands for the / menu. The reply also names the account: nothing else is kept.
      control({ subtype: 'initialize' }).then((r) => {
        tellSession({ permissionMode: r?.current_permission_mode })
        if (Array.isArray(r?.commands)) {
          commands = r.commands
          tellCommands()
        }
      }, (err) => io.log(`initialize failed: ${err.message}`))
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
      if (m.type === 'system' && m.subtype === 'status' && m.permissionMode) return tellSession({ permissionMode: m.permissionMode })
      if (m.type === 'system' && (m.subtype === 'task_started' || m.subtype === 'task_notification')) return tasked(m)
      if (m.type === 'user' && m.isReplay) return echoed(m)
      if (m.type === 'user') return resulted(m)
      if (m.type === 'assistant') return said(m)
      if (m.type === 'result') return finished(m)
      if (m.type === 'conversation_reset') return io.emit({ type: 'boundary', kind: 'clear' })
      if (m.type === 'control_request') return requested(m)
      if (m.type === 'control_response') return answered(m.response)
      if (m.type === 'control_cancel_request' && withdraw(m.request_id)) return stillWaiting()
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
      } else if (cmd.type === 'answer') {
        answer(cmd)
      } else if (cmd.type === 'mode') {
        control({ subtype: 'set_permission_mode', mode: cmd.mode }).then(
          (r) => tellSession({ permissionMode: r?.mode ?? cmd.mode }),
          (err) => io.log(`permission mode ${cmd.mode} refused: ${err.message}`),
        )
      }
    },

    exit(code, signal) {
      for (const w of waiting.values()) w.reject(new Error('claude exited'))
      waiting.clear()
      for (const id of [...pending.keys()]) withdraw(id)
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
