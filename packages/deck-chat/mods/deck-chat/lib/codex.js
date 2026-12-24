// The Codex adapter: drives `codex app-server` (JSON-RPC over stdio, one JSON object per line and no
// "jsonrpc" field, as `codex app-server generate-json-schema` defines it) and turns what it says into
// the chat events of lib/protocol.js. Same shape as lib/claude.js: no I/O of its own, the bridge gives
// it `io` and feeds it the server's lines, so tests replay recorded sessions through it.
//
// A chat is one thread: thread/start (or thread/resume, to take a session over), then one turn/start
// per message, carrying the model, effort and permission preset each time (a resumed thread forgets
// the last two). turn/interrupt stops a turn, once Codex has said it started. The server's requests
// (approvals, questions) become cards the person answers. A Subtask's subagent runs in a thread of its
// own, whose notifications come on the same line; they go to its card.
import {
  codexCards, codexSubtask, codexActivity, activityStatus, codexAgentsDone, userText, reasoningText, codexQuestions, codexAnswers,
  codexModels, codexMode, codexPolicy, codexTodos, shellCommand, SANDBOX_MODE,
} from './codextools.js'
import { sessionTeller, waitList, lastWords, userEcho } from './adapterkit.js'

export const CODEX_APP = 'codex'

/** Notifications the chat has no use for; Codex leaves them out when told so at initialize. Its
 * warnings are on its stderr too, which the bridge logs. */
const QUIET = [
  'mcpServer/startupStatus/updated', 'hook/started', 'hook/completed', 'turn/moderationMetadata',
  'account/rateLimits/updated', 'thread/readState/changed', 'remoteControl/status/changed', 'skills/changed',
  'thread/goal/cleared', 'thread/status/changed', 'turn/diff/updated', 'item/commandExecution/outputDelta',
  'item/fileChange/outputDelta', 'item/fileChange/patchUpdated', 'thread/started', 'warning', 'configWarning',
]
/** The commands the / menu offers besides Deck's own and the skills: the app-server runs them itself.
 * Codex says nothing of what they do, so the pane words that (composer.js). */
const COMMANDS = [{ name: 'compact', about: '', hint: '' }]
/** Notifications of a thread not yet known to be a Subtask's, kept until its card names it. */
const ORPHANS_KEEP = 500

/** What a card's choice tells Codex. "Always" approves the same thing again for this session only. */
const DECISIONS = { once: 'accept', always: 'acceptForSession', deny: 'cancel' }

/**
 * opts: { cwd, model?, resume? (the thread to take over) }. A new thread's id is Codex's to give, so
 * the session id comes once it has started.
 */
export function createCodex(opts, io) {
  /** What the pane was last told about the session, so an unchanged report says nothing. */
  const { session, tell: tellSession } = sessionTeller(io)
  /** Requests sent to the server and waiting for its answer, by id. */
  const waiting = waitList()
  let asked = 0
  /** The server's requests waiting for the person, by card id: { rpc, method, params, card }. */
  const pending = new Map()
  /** The chat's thread, once started; the turn running in it, once Codex said it started. */
  let thread = null
  let turn = null
  /** A turn is running: from a message sent (or a turn Codex started itself) until it completes. */
  let busy = false
  /** The person stopped the running turn; stop: send turn/interrupt as soon as the turn has an id. */
  let stopping = false
  let stop = false
  /** Why the thread couldn't be opened; then every message fails with it. */
  let broken = null
  /** Starting up (initialize, then the thread), which every message waits for. */
  let ready = Promise.resolve()
  /** The models model/list gave, as codexModels makes them. */
  let models = []
  /** The SKILL.md of each skill skills/list gave for the chat's folder, by name. */
  let skills = new Map()
  /** The approval policy and sandbox policy each turn carries: what Codex reported, or the preset picked. */
  let policy = null
  /** The turn's latest token counts, for its turn_end. */
  let usage = null
  /** Subtasks by the thread their subagent runs in; and what each subagent said last. */
  const subtasks = new Map()
  const said = new Map()
  /** Notifications of threads not (yet) known, by thread: a Subtask's may come before its card names it. */
  const orphans = new Map()
  /** Answer and thinking items streaming, by item id: { under } (whose they are), and for thinking
   * `part`, the summary part it is on. */
  const texts = new Map()
  const thoughts = new Map()
  /** File changes seen, by item id, for the approval card that asks about them. */
  const changes = new Map()
  const commands = new Map()
  let sent = 0
  let stderr = ''

  const modelOf = (id) => models.find((m) => m.id === id)
  /** Whether the model in use takes pictures (one Codex doesn't list is given the benefit of the doubt). */
  const tellModel = (model, effort) => tellSession({ model, effort, images: modelOf(model)?.images ?? true })

  function request(method, params) {
    const id = ++asked
    io.write({ id, method, ...(params !== undefined ? { params } : {}) })
    return waiting.wait(id)
  }
  const notify = (method, params) => io.write({ method, ...(params !== undefined ? { params } : {}) })
  const respond = (id, result) => io.write({ id, result })
  const refuse = (id, message) => io.write({ id, error: { code: -32601, message } })

  /** A thread Codex opened: its id is the session's, and its settings what the chat starts from. */
  function adopt(r, { keep = false } = {}) {
    thread = r.thread.id
    policy = { approvalPolicy: r.approvalPolicy, sandboxPolicy: r.sandbox }
    tellSession({ sessionId: thread, permissionMode: codexMode(r.approvalPolicy, r.sandbox) })
    if (!keep) tellModel(r.model, r.reasoningEffort ?? null)
  }

  async function listModels() {
    try {
      const all = []
      let cursor = null
      do {
        const r = await request('model/list', { limit: 100, ...(cursor ? { cursor } : {}) })
        all.push(...(r?.data ?? []))
        cursor = r?.nextCursor ?? null
      } while (cursor && all.length < 1000)
      models = codexModels(all)
      tellSession({ models: models.map(({ id, name, efforts }) => ({ id, name, efforts })) })
      if (session.model) tellSession({ images: modelOf(session.model)?.images ?? true })
    } catch (err) {
      io.log(`couldn't list models: ${err.message}`)
    }
  }

  /** The skills Codex finds for the chat's folder join the / menu. */
  async function listSkills() {
    try {
      const r = await request('skills/list', { cwds: [opts.cwd] })
      const found = new Map()
      const rows = []
      for (const x of (r?.data ?? []).flatMap((e) => e.skills ?? [])) {
        // A name Codex finds in more than one folder is the first it lists.
        if (!x?.enabled || !x.name || !x.path || found.has(x.name)) continue
        found.set(x.name, x.path)
        rows.push({ name: x.name, about: x.interface?.shortDescription || x.shortDescription || x.description || '', hint: '' })
      }
      skills = found
      tellSession({ commands: [...COMMANDS, ...rows] })
    } catch (err) {
      io.log(`couldn't list skills: ${err.message}`)
    }
  }

  /** The effort to run `model` at: `want` when it takes it, else its own default (null: it takes none). */
  function fit(model, want) {
    const m = modelOf(model)
    if (!m) return want ?? null
    if (!m.efforts.length) return null
    return m.efforts.includes(want) ? want : m.effort
  }

  /** Ends the turn the chat started, before Codex took it on: it failed with `error`. */
  function failTurn(error) {
    busy = false
    stopping = false
    stop = false
    io.emit({ type: 'turn_end', ok: false, error })
    io.status('idle')
  }

  /** Hands a message to Codex as a new turn, on the model and effort staged for it (or in use). */
  async function deliver(cmd) {
    if (broken) return failTurn(broken)
    const model = cmd.model ?? session.model
    const effort = cmd.effort ?? fit(model, session.effort)
    // A message starting with a skill's /name hands Codex that skill, named `$name` in the words as
    // Codex's own input box names it.
    const skill = /^\/(\S+)/.exec(cmd.text ?? '')?.[1]
    const path = skill ? skills.get(skill) : null
    const text = path ? `$${cmd.text.slice(1)}` : cmd.text
    const input = [
      ...(cmd.images ?? []).map((x) => ({ type: 'image', url: `data:${x.mediaType};base64,${x.data}` })),
      ...(path ? [{ type: 'skill', name: skill, path }] : []),
      ...(text ? [{ type: 'text', text }] : []),
    ]
    if (model) io.emit({ type: 'meta', model, effort: effort ?? null })
    // The reply names the turn too, but the chat takes its id from turn/started: Codex refuses to stop
    // a turn before that.
    try {
      await request('turn/start', {
        threadId: thread, input,
        ...(model ? { model } : {}),
        // With an effort, thinking comes with its summary, as Claude's does.
        ...(effort ? { effort, summary: 'auto' } : {}),
        // A resumed thread starts from the config's policy, not the chat's: every turn says it again.
        ...(policy ? { approvalPolicy: policy.approvalPolicy, sandboxPolicy: policy.sandboxPolicy } : {}),
        approvalsReviewer: 'user',
      })
    } catch (err) {
      failTurn(err.message)
    }
  }

  /** The chat's turn has its id: a stop pressed before it had one goes now. */
  function started(id) {
    turn = id
    if (stop) {
      stop = false
      interrupt()
    }
  }

  function interrupt() {
    request('turn/interrupt', { threadId: thread, turnId: turn }).catch((e) => io.log(`interrupt: ${e.message}`))
  }

  /** Unified exec can outlive turn/interrupt. Only stop a terminal Codex still associates with
   * the exact item this turn started. Never target a PID or clean the thread's other terminals. */
  async function stopCommands(threadId, turnId) {
    const live = (id) => commands.get(id)?.turnId === turnId
    try {
      const targets = new Map()
      let cursor = null
      do {
        const page = await request('thread/backgroundTerminals/list', { threadId, ...(cursor ? { cursor } : {}) })
        for (const { itemId, processId } of page.data) {
          if (!live(itemId) || !processId) continue
          const { item } = commands.get(itemId)
          if (!item.processId || item.processId === processId) targets.set(itemId, processId)
        }
        cursor = page.nextCursor
      } while (cursor)
      await Promise.all([...targets].map(async ([id, processId]) => {
        if (!live(id)) return
        try {
          const { terminated } = await request('thread/backgroundTerminals/terminate', { threadId, processId })
          // An item/completed notification, including one during this request, wins over the stop.
          if (terminated && live(id)) {
            const [card] = codexCards(commands.get(id).item)
            io.emit({ type: 'tool', ...card, status: 'stopped' })
          }
        } catch (e) {
          io.log(`couldn't confirm command stop: ${e.message}`)
        }
      }))
    } catch (e) {
      io.log(`couldn't list background terminals: ${e.message}`)
    } finally {
      for (const id of commands.keys()) if (live(id)) commands.delete(id)
    }
  }

  // ---- cards the person answers

  const blocked = (card) => io.status('blocked', card.type === 'approval' ? 'permission' : 'question')

  /** Blocked while any card waits, on the newest one; working again once none does. */
  function stillWaiting() {
    const last = [...pending.values()].at(-1)
    if (last) blocked(last.card)
    else if (busy) io.status('working')
  }

  function withdraw(id) {
    if (!pending.delete(id)) return false
    io.emit({ type: 'answered', id, cancelled: true })
    return true
  }

  /** The card a request becomes, or null for one the chat answers itself. */
  function cardFor(id, method, p) {
    if (method === 'item/commandExecution/requestApproval') {
      const cmd = shellCommand(p.command ?? (p.commandActions ?? []).map((a) => a.command).join(' && '))
      return { type: 'approval', id, tool: 'shell', detail: cmd, ...(p.reason ? { about: p.reason } : {}), always: cmd, toolUseId: p.itemId }
    }
    if (method === 'item/fileChange/requestApproval') {
      const files = (changes.get(p.itemId)?.changes ?? []).map((c) => c.path).join(', ')
      const detail = files || p.grantRoot || p.itemId
      return { type: 'approval', id, tool: 'apply_patch', detail, ...(p.reason ? { about: p.reason } : {}), always: p.grantRoot || detail, toolUseId: p.itemId }
    }
    if (method === 'item/tool/requestUserInput') return { type: 'question', id, questions: codexQuestions(p), toolUseId: p.itemId }
    return null
  }

  /** A request from the server: an approval or question waits for the person; the rest are answered here. */
  function requested(m) {
    const p = m.params ?? {}
    const id = `ask-${m.id}`
    const card = cardFor(id, m.method, p)
    if (card) {
      pending.set(id, { rpc: m.id, method: m.method, params: p, card })
      io.emit(card)
      return blocked(card)
    }
    // Asked for more than its sandbox gives, or for a form an MCP server wants filled: the chat has no
    // card for these, so they are turned down and the log says so.
    if (m.method === 'item/permissions/requestApproval') {
      io.log('codex asked for more permissions; turned down (the chat has no card for it)')
      return respond(m.id, { permissions: {}, scope: 'turn', strictAutoReview: true })
    }
    if (m.method === 'mcpServer/elicitation/request') {
      io.log(`an MCP server (${p.serverName ?? '?'}) asked for input; turned down (the chat has no card for it)`)
      return respond(m.id, { action: 'decline', content: null })
    }
    if (m.method === 'applyPatchApproval' || m.method === 'execCommandApproval') return respond(m.id, { decision: 'denied' })
    refuse(m.id, `Unsupported request: ${m.method}`)
  }

  function answer(cmd) {
    const p = pending.get(cmd.id)
    if (!p) return
    const result = p.card.type === 'approval'
      ? (DECISIONS[cmd.choice] ? { decision: DECISIONS[cmd.choice] } : null)
      : codexAnswers(p.params, cmd.answers)
    if (!result) return
    pending.delete(cmd.id)
    respond(p.rpc, result)
    io.emit({ type: 'answered', id: cmd.id, ...(p.card.type === 'approval' ? { choice: cmd.choice } : { answers: cmd.answers }) })
    stillWaiting()
  }

  // ---- what Codex says about its items

  /** under: { parent } for a Subtask's own items, {} for the chat's. */
  function itemStarted(item, under) {
    if (item.type === 'agentMessage') {
      texts.set(item.id, { under })
      return io.emit({ type: 'text_start', id: item.id, ...under })
    }
    if (item.type === 'reasoning') return
    if (item.type === 'fileChange') changes.set(item.id, item)
    if (item.type === 'collabAgentToolCall') return collab(item, under)
    if (item.type === 'subAgentActivity') return activity(item, under)
    for (const c of codexCards(item)) io.emit({ type: 'tool', id: c.id, ...under, status: c.status, body: c.body })
  }

  function itemCompleted(item, under, threadId) {
    if (item.type === 'agentMessage') {
      if (texts.delete(item.id)) io.emit({ type: 'text_end', id: item.id, ...under })
      else if (item.text) {
        io.emit({ type: 'text_start', id: item.id, ...under })
        io.emit({ type: 'text_delta', id: item.id, ...under, text: item.text })
        io.emit({ type: 'text_end', id: item.id, ...under })
      }
      if (under.parent && item.text) said.set(threadId, item.text)
      return
    }
    if (item.type === 'reasoning') {
      if (thoughts.delete(item.id)) return io.emit({ type: 'thinking_end', id: item.id, ...under })
      const text = reasoningText(item)
      if (text) {
        io.emit({ type: 'thinking_start', id: item.id, ...under })
        io.emit({ type: 'thinking_delta', id: item.id, ...under, text })
        io.emit({ type: 'thinking_end', id: item.id, ...under })
      }
      return
    }
    if (item.type === 'userMessage') {
      // The chat's own messages were shown when sent; a subagent's are what it was told.
      const text = userText(item)
      if (under.parent && text) io.emit({ type: 'user', id: item.id, ...under, text })
      return
    }
    if (item.type === 'contextCompaction') return io.emit({ type: 'boundary', kind: 'compact', ...under })
    if (item.type === 'plan') return item.text?.trim() && io.emit({ type: 'plan', id: item.id, ...under, md: item.text })
    if (item.type === 'collabAgentToolCall') return collab(item, under)
    if (item.type === 'subAgentActivity') return activity(item, under)
    changes.delete(item.id)
    for (const c of codexCards(item)) io.emit({ type: 'tool', id: c.id, ...under, status: c.status, body: c.body })
  }

  /** A collaboration call: spawnAgent starts a Subtask; any call may say how Subtasks ended. */
  function collab(item, under) {
    if (item.tool === 'spawnAgent') {
      const child = item.receiverThreadIds?.[0]
      const failed = item.status === 'failed'
      // Its subagent runs in a thread of its own, which may go on past this turn.
      io.emit({ type: 'subtask', id: item.id, ...under, ...codexSubtask(item), status: failed ? 'err' : 'running', background: true, ...(child ? { agent: child } : {}) })
      if (child && !subtasks.has(child)) {
        subtasks.set(child, item.id)
        for (const m of orphans.get(child) ?? []) notified(m)
        orphans.delete(child)
      }
    }
    for (const d of codexAgentsDone(item)) {
      const id = subtasks.get(d.thread)
      if (id) io.emit({ type: 'subtask', id, status: d.status, ...(d.result ? { result: d.result } : {}) })
    }
  }

  /** Codex's newer multi-agent tools say what a subagent does in subAgentActivity items: the first
   * one starts its Subtask, the others say how it goes. */
  function activity(item, under) {
    const child = item.agentThreadId
    const id = subtasks.get(child)
    const status = activityStatus(item.kind)
    if (id) {
      const result = status === 'ok' ? said.get(child) : undefined
      if (status) io.emit({ type: 'subtask', id, status, ...(result ? { result } : {}) })
      return
    }
    if (item.kind !== 'started' || !child) return
    io.emit({ type: 'subtask', id: item.id, ...under, ...codexActivity(item), status: 'running', background: true, agent: child })
    subtasks.set(child, item.id)
    for (const m of orphans.get(child) ?? []) notified(m)
    orphans.delete(child)
  }

  function delta(p, under, text) {
    if (p.itemId && !texts.has(p.itemId)) {
      texts.set(p.itemId, { under })
      io.emit({ type: 'text_start', id: p.itemId, ...under })
    }
    io.emit({ type: 'text_delta', id: p.itemId, ...under, text })
  }

  /** A piece of thinking's summary (or raw text): each new part of it starts a paragraph. */
  function thought(p, under, part) {
    const at = thoughts.get(p.itemId)
    if (!at) io.emit({ type: 'thinking_start', id: p.itemId, ...under })
    else if (part !== at.part) io.emit({ type: 'thinking_delta', id: p.itemId, ...under, text: '\n\n' })
    thoughts.set(p.itemId, { under, part })
    io.emit({ type: 'thinking_delta', id: p.itemId, ...under, text: p.delta })
  }

  /** The chat's turn ended, however: what still streams stops, cards still open are withdrawn. */
  function turnCompleted(t) {
    if (turn && t?.id && t.id !== turn) return
    for (const id of [...pending.keys()]) withdraw(id)
    // A Subtask's thread may run on past the turn; only the chat's own stop here.
    for (const [id, x] of texts) if (!x.under.parent && texts.delete(id)) io.emit({ type: 'text_end', id })
    for (const [id, x] of thoughts) if (!x.under.parent && thoughts.delete(id)) io.emit({ type: 'thinking_end', id })
    const status = t?.status
    const ok = status === 'completed'
    const interrupted = status === 'interrupted'
    if (turn && stopping && interrupted && [...commands.values()].some((c) => c.turnId === turn)) stopCommands(thread, turn)
    else for (const [id, c] of commands) if (c.turnId === turn) commands.delete(id)
    const error = t?.error ? [t.error.message, t.error.additionalDetails].filter(Boolean).join('\n') : ''
    busy = false
    stopping = false
    stop = false
    turn = null
    io.emit({
      type: 'turn_end', ok,
      ...(interrupted ? { interrupted: true } : ok || !error ? {} : { error }),
      ...(usage ? { usage } : {}),
      ...(typeof t?.durationMs === 'number' ? { ms: t.durationMs } : {}),
    })
    usage = null
    io.status('idle')
  }

  /** A notification from the server, for the chat's thread or a Subtask's. */
  function notified(m) {
    const p = m.params ?? {}
    const tid = p.threadId ?? p.thread?.id ?? null
    if (m.method === 'serverRequest/resolved') {
      // Answered elsewhere, or no longer wanted (the turn was stopped), in any thread.
      if (withdraw(`ask-${p.requestId}`)) stillWaiting()
      return
    }
    if (tid && thread && tid !== thread) {
      const parent = subtasks.get(tid)
      if (!parent) {
        // A thread of a Subtask whose card hasn't named it yet.
        const kept = orphans.get(tid) ?? []
        if (kept.length < ORPHANS_KEEP) orphans.set(tid, [...kept, m])
        return
      }
      return inSubtask(m, p, tid, parent)
    }
    const main = {}
    switch (m.method) {
      case 'turn/started':
        if (!busy) {
          // A turn Codex started by itself (compacting, or going on after a Subtask): the chat follows it.
          busy = true
          io.emit({ type: 'turn_start' })
          io.status('working')
        }
        return started(p.turn?.id ?? null)
      case 'turn/completed':
        return turnCompleted(p.turn)
      case 'item/started':
        if (p.item?.type === 'commandExecution' && p.item.id && turn && p.turnId === turn &&
            p.item.source !== 'unifiedExecInteraction' && p.item.source !== 'userShell') {
          commands.set(p.item.id, { turnId: turn, item: p.item })
        }
        return itemStarted(p.item ?? {}, main)
      case 'item/completed':
        commands.delete(p.item?.id)
        return itemCompleted(p.item ?? {}, main, tid)
      case 'item/agentMessage/delta':
        return delta(p, main, p.delta)
      case 'item/reasoning/summaryTextDelta':
        return thought(p, main, p.summaryIndex ?? 0)
      case 'item/reasoning/textDelta':
        return thought(p, main, `raw-${p.contentIndex ?? 0}`)
      case 'turn/plan/updated':
        return io.emit({ type: 'todo', todos: codexTodos(p.plan) })
      case 'thread/settings/updated': {
        const s = p.threadSettings ?? {}
        policy = { approvalPolicy: s.approvalPolicy, sandboxPolicy: s.sandboxPolicy }
        tellSession({ permissionMode: codexMode(s.approvalPolicy, s.sandboxPolicy) })
        return tellModel(s.model, s.effort ?? null)
      }
      case 'thread/tokenUsage/updated':
        usage = p.tokenUsage ?? null
        return
      case 'error':
        return io.log(`codex: ${p.error?.message ?? 'error'}${p.willRetry ? ' (retrying)' : ''}`)
      case 'model/rerouted':
        return io.log(`codex rerouted the turn from ${p.fromModel ?? '?'} to ${p.toModel ?? '?'}`)
      default:
    }
  }

  /** A Subtask's thread: its conversation goes to its card, and its turns say whether it runs. */
  function inSubtask(m, p, tid, parent) {
    const under = { parent }
    switch (m.method) {
      case 'turn/started':
        return io.emit({ type: 'subtask', id: parent, status: 'running' })
      case 'turn/completed': {
        const ok = p.turn?.status === 'completed'
        const result = said.get(tid) ?? p.turn?.error?.message ?? ''
        return io.emit({ type: 'subtask', id: parent, status: ok ? 'ok' : 'err', ...(result ? { result } : {}) })
      }
      case 'item/started':
        return itemStarted(p.item ?? {}, under)
      case 'item/completed':
        return itemCompleted(p.item ?? {}, under, tid)
      case 'item/agentMessage/delta':
        return delta(p, under, p.delta)
      case 'item/reasoning/summaryTextDelta':
        return thought(p, under, p.summaryIndex ?? 0)
      case 'turn/plan/updated':
        return io.emit({ type: 'todo', ...under, todos: codexTodos(p.plan) })
      default:
    }
  }

  /** What thread/start carries for preset `mode` (a chat handed over starts in it); {} for none. */
  function startPolicy(mode) {
    const p = mode ? codexPolicy(mode, null) : null
    if (mode && !p) io.log(`no permission preset ${mode}`)
    return p ? { approvalPolicy: p.approvalPolicy, sandbox: SANDBOX_MODE[p.sandboxPolicy.type] } : {}
  }

  /** Opens the chat's thread: a new one, or the session taken over. */
  async function open() {
    try {
      await request('initialize', {
        clientInfo: { name: 'deck_chat', title: 'Deck Chat', version: '1' },
        capabilities: { experimentalApi: true, optOutNotificationMethods: QUIET },
      })
      notify('initialized')
      listModels()
      listSkills()
      const r = opts.resume
        ? await request('thread/resume', { threadId: opts.resume, excludeTurns: true, cwd: opts.cwd, ...(opts.model ? { model: opts.model } : {}) })
        : await request('thread/start', { cwd: opts.cwd, ...(opts.model ? { model: opts.model } : {}), ...startPolicy(opts.mode) })
      adopt(r)
    } catch (err) {
      // "thread … already has an active writer": another Codex has the session open.
      broken = err.message
      io.log(`couldn't open the ${opts.resume ? 'session' : 'thread'}: ${err.message}`)
      io.emit({ type: 'turn_end', ok: false, error: err.message })
    }
  }

  /** /clear: a new thread in the same chat, as a turn of its own; the model, effort and preset stay. */
  async function clear() {
    const old = thread
    try {
      const r = await request('thread/start', {
        cwd: opts.cwd, ...(session.model ? { model: session.model } : {}),
        ...(policy ? { approvalPolicy: policy.approvalPolicy, sandbox: SANDBOX_MODE[policy.sandboxPolicy?.type] } : {}),
      })
      io.emit({ type: 'boundary', kind: 'clear' })
      adopt(r, { keep: true })
      if (old) request('thread/unsubscribe', { threadId: old }).catch(() => {})
      busy = false
      io.emit({ type: 'turn_end', ok: true })
      io.status('idle')
    } catch (err) {
      failTurn(err.message)
    }
  }

  return {
    spawn: { command: 'codex', args: ['app-server'] },

    start() {
      tellSession({ kind: 'codex', app: CODEX_APP, cwd: opts.cwd, ...(opts.resume ? { sessionId: opts.resume } : {}), images: false, commands: COMMANDS })
      io.status('idle')
      ready = open()
    },

    line(text) {
      let m
      try {
        m = JSON.parse(text)
      } catch {
        io.log(`codex: ${text}`)
        return
      }
      if (m.method && m.id !== undefined) return requested(m)
      if (m.method) return notified(m)
      waiting.settle(m.id, m.error ? new Error(m.error.message ?? 'error') : null, m.result ?? null)
    },

    stderr(text) {
      stderr = lastWords(stderr, text)
    },

    command(cmd) {
      if (cmd.type === 'send') {
        const id = `you-${++sent}`
        const images = cmd.images ?? []
        busy = true
        io.emit({ type: 'turn_start' })
        io.emit(userEcho(id, cmd))
        io.status('working')
        // /compact is Codex's own: it compacts the thread as a turn of its own.
        if (cmd.text?.trim() === '/compact' && !images.length) {
          return ready.then(() => (broken ? failTurn(broken) : request('thread/compact/start', { threadId: thread }).catch((e) => failTurn(e.message))))
        }
        ready.then(() => deliver(cmd))
      } else if (cmd.type === 'clear') {
        if (busy) return
        busy = true
        io.emit({ type: 'turn_start' })
        io.status('working')
        ready.then(() => (broken ? failTurn(broken) : clear()))
      } else if (cmd.type === 'interrupt') {
        // Codex takes a stop only once the turn has started; one pressed before goes then.
        if (!busy) return
        stopping = true
        if (turn) interrupt()
        else stop = true
      } else if (cmd.type === 'answer') {
        answer(cmd)
      } else if (cmd.type === 'mode') {
        // The next turn carries it.
        const next = codexPolicy(cmd.mode, policy)
        if (!next) return io.log(`no permission preset ${cmd.mode}`)
        policy = next
        tellSession({ permissionMode: cmd.mode })
      }
    },

    exit(code, signal) {
      waiting.failAll(new Error('codex exited'))
      for (const id of [...pending.keys()]) withdraw(id)
      io.emit({ type: 'exit', code, signal, stderr: stderr.trim() })
      io.status('idle')
    },
  }
}
