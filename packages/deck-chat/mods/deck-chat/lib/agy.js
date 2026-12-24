// The Antigravity adapter: drives `agy acp`, the Agent Client Protocol (JSON-RPC 2.0, one message a
// line) on its stdin and stdout, and turns what it says into the chat events of lib/protocol.js. It
// has the shape lib/claude.js describes, and like it writes nothing itself: the bridge gives it `io`
// and feeds it agy's lines. What it reads itself: the conversation's transcript, for the model the
// conversation last ran on, and agy's settings.json, for the model a new session starts on and whether
// agy asks at all: agy opens a session on its default model, whatever its settings name.
//
// What `agy acp` 1.5.30 does (notes/codex-agy-remote.md, section 2):
//   - a session is a conversation, its id the one under ~/.gemini/antigravity-cli/brain/, and agy
//     still writes the transcript there, which the chat's history reads (lib/history.js);
//   - session/resume opens one without replaying it (session/load replays it all first); either way
//     it comes back on the default model, so the adapter switches back;
//   - the model picker's models are configOptions' `model`, efforts its `thought_level`;
//   - the person's permission modes are the session's own (`modes`);
//   - a question comes as an elicitation (the client declares `elicitation.form`), an approval as
//     session/request_permission, the todo list as the tool update_steps;
//   - a subagent's call (invoke_subagent) only says it started it: the subagent's report is read
//     from the transcript when the turn ends (lib/agytools.js agyReports).
import { openSync, readSync, fstatSync, closeSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { agyLive, agyTodos, SUBAGENT, agySubtaskLive, agyReports } from './agytools.js'
import { sessionTeller, waitList, lastWords, userEcho } from './adapterkit.js'

export const AGY_APP = 'antigravity'

/** How much of a transcript's end is read for the model it last ran on. */
const TAIL_BYTES = 1 << 20
/** Commands agy lists that a chat leaves out: logout would sign every Antigravity chat here out. */
const WITHHELD = new Set(['logout'])

/** The model a transcript's last reply came from (agy's id, as `gemini-4-carbon-low`), or null. */
export function lastModel(transcript) {
  const rows = String(transcript ?? '').split('\n')
  for (let i = rows.length - 1; i >= 0; i--) {
    if (!rows[i].includes('"PLANNER_RESPONSE"') || !rows[i].includes('"model"')) continue
    try {
      const d = JSON.parse(rows[i])
      if (d.type === 'PLANNER_RESPONSE' && typeof d.model === 'string' && d.model) return d.model
    } catch {}
  }
  return null
}

/**
 * agy's own settings under home `home` (~/.gemini/antigravity-cli/settings.json), the ones its terminal
 * UI starts with: { model?, toolPermission? }; {} when there are none. model: a model's id or the name
 * agy shows for it, as "Gemini 4 Neon (XHigh)"; toolPermission 'always-proceed': agy never asks.
 */
export function agySettings(home) {
  try {
    const s = JSON.parse(readFileSync(join(home, '.gemini', 'antigravity-cli', 'settings.json'), 'utf8'))
    if (!s || typeof s !== 'object' || Array.isArray(s)) return {}
    const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
    return { model: text(s.model), toolPermission: text(s.toolPermission) }
  } catch {
    return {}
  }
}

/** A conversation's transcript, under home `home`. */
const transcriptOf = (home, id) => join(home, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs', 'transcript.jsonl')

/** The last `bytes` of a file, from its first whole line; '' when it can't be read. */
function readTail(path, bytes = TAIL_BYTES) {
  let fd
  try {
    fd = openSync(path, 'r')
    const size = fstatSync(fd).size
    const from = Math.max(0, size - bytes)
    const buf = Buffer.alloc(size - from)
    readSync(fd, buf, 0, buf.length, from)
    const s = buf.toString('utf8')
    return from ? s.slice(s.indexOf('\n') + 1) : s
  } catch {
    return ''
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/** The session's config option of `category` ('model', 'thought_level', 'mode'), or null. */
const optionOf = (config, category) => (config ?? []).find((o) => o?.category === category || o?.id === category) ?? null

/** Thinking levels in the order the effort picker lists them, when the session doesn't say. */
const LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/**
 * The pickers' models (lib/models.js) from a session's configOptions and availableModels: each family
 * of `model`, with the thinking levels agy lists a `<family>-<level>` model for. A model with no
 * levels has no `thought_level` option while it is in use, so the levels come from the ids.
 */
export function agyModels(config, available) {
  const ids = new Set((available ?? []).map((m) => m?.modelId))
  const listed = (optionOf(config, 'thought_level')?.options ?? []).map((o) => o.value)
  const order = [...listed, ...LEVELS.filter((l) => !listed.includes(l))]
  const families = optionOf(config, 'model')?.options
  if (!families) return (available ?? []).map((m) => ({ id: m.modelId, name: m.name ?? m.modelId, efforts: [] }))
  return families.map((o) => ({ id: o.value, name: o.name ?? o.value, efforts: order.filter((l) => ids.has(`${o.value}-${l}`)) }))
}

/** A JSON-RPC error's words: its message, and its data when that says more. */
function words(err) {
  const data = err?.data
  const more = typeof data === 'string' ? data : data && typeof data === 'object' ? (data.message ?? data.details ?? JSON.stringify(data)) : ''
  return [err?.message, more && more !== err?.message ? more : ''].filter(Boolean).join(': ') || String(err)
}

/** The fields of an ACP update that it has, so a later one doesn't blank what an earlier one said. */
const defined = (o) => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined && v !== null))

/**
 * A question form's questions (`elicitation/create` in form mode): one per property of its schema,
 * except `<key>_other`, the person's own words for `<key>`. → [{ key, other?, text, options: [{ label, value }], multi }]
 */
export function formQuestions(schema) {
  const props = schema?.properties ?? {}
  return Object.entries(props).filter(([k]) => !(k.endsWith('_other') && props[k.slice(0, -6)])).map(([key, p]) => {
    const multi = p?.type === 'array'
    const choices = (multi ? (p.items?.oneOf ?? p.items?.anyOf ?? p.items?.enum) : (p?.oneOf ?? p?.anyOf ?? p?.enum)) ?? []
    const options = choices.map((c) => (typeof c === 'object' ? { label: String(c.title ?? c.const), value: c.const } : { label: String(c), value: c }))
    return { key, ...(props[`${key}_other`] ? { other: `${key}_other` } : {}), text: String(p?.title ?? p?.description ?? key), options, multi }
  })
}

/** What a question card's answers ([{ picks, other? }], one per question) fill the form with. */
export function formContent(questions, answers) {
  const content = {}
  questions.forEach((q, i) => {
    const a = answers?.[i] ?? { picks: [] }
    const values = (a.picks ?? []).map((n) => q.options[n]?.value).filter((v) => v !== undefined)
    const own = a.other?.trim()
    if (q.multi && values.length) content[q.key] = values
    else if (values.length) content[q.key] = values[0]
    if (own) {
      if (q.other) content[q.other] = own
      else if (!values.length) content[q.key] = q.multi ? [own] : own
    }
  })
  return content
}

/** The approval card's words for a call agy asks to make: { tool, detail, about? }. */
function approvalOf(call, options) {
  const args = call.args ?? call.rawInput ?? {}
  const detail = args.CommandLine ?? args.command ?? args.Path ?? args.TargetFile ?? args.AbsolutePath ?? call.locations?.[0]?.path ?? args.Url ?? args.query ?? call.title ?? JSON.stringify(args)
  const warning = options.map((o) => o?._meta?.['agy.security.warning']).find((w) => w?.message || w?.title)
  const about = warning ? (warning.message || warning.title) : typeof args.toolSummary === 'string' && args.toolSummary.trim() ? args.toolSummary : undefined
  return { tool: call.name || call.title || call.kind || 'tool', detail: String(detail), ...(about ? { about } : {}) }
}

/** opts: { cwd, resume? (a conversation to go on with), model? (agy's model id), home? (where ~ is) }. */
export function createAgy(opts, io) {
  /** What the pane was last told about the session, so an unchanged update says nothing. */
  const { session, tell: tellSession } = sessionTeller(io)
  /** Our requests waiting for agy's answer, by id. */
  const waiting = waitList()
  /** agy's requests waiting for the person, by card id: { rpc: its id, form?, options?, card }. */
  const pending = new Map()
  /** Tool calls as reported so far, by tool call id, and the card last shown for each. */
  const calls = new Map()
  const shown = new Map()
  /** Subagents started and not yet reported, by the id of the call that started them: their task. */
  const subagents = new Map()
  /** The text or thinking block streaming now: { kind, key, id }. */
  let block = null
  let blocks = 0
  let asked = 0
  let sent = 0
  let stderr = ''
  /** agy's settings, as its terminal UI starts with them. */
  const own = agySettings(opts.home ?? homedir())
  /** The open session's id, its configOptions and the models agy lists. */
  let sid = null
  let config = []
  let available = []
  /** Why the session didn't open, for every message that then can't go. */
  let failed = null
  /** Do not run the next message under the previous permissions after a refused pick. */
  let modeError = null
  let unsent = null
  /** Resolves once the session is open (or failed to), and the end of the last turn handed over. */
  let ready = Promise.resolve()
  let chain = Promise.resolve()
  /** A turn is running (from a message sent until its answer), and when it started. */
  let busy = false
  let since = 0
  /** The person stopped the running turn; its end is the interruption, not a failure. */
  let stopping = false
  let toldCommands = ''
  let toldTodos = ''
  /** agy has exited: a turn it left unanswered ends with it, not on its own. */
  let gone = false
  /** What the person allowed for the rest of the session where agy offers no "always" of its own:
   * every edit ('edit'), or one call (`<tool>\n<detail>`). */
  let allowed = new Set()

  function request(method, params) {
    const id = ++asked
    io.write({ jsonrpc: '2.0', id, method, params })
    return waiting.wait(id)
  }
  const notify = (method, params) => io.write({ jsonrpc: '2.0', method, params })
  const reply = (id, result) => io.write({ jsonrpc: '2.0', id, result })

  function answered(m) {
    waiting.settle(m.id, m.error ? Object.assign(new Error(m.error.message ?? 'error'), { code: m.error.code, data: m.error.data }) : null, m.result ?? null)
  }

  /** The model in use and its effort (null: the model takes none), as configOptions say now. */
  function modelNow() {
    const model = optionOf(config, 'model')?.currentValue
    const level = optionOf(config, 'thought_level')?.currentValue
    const efforts = agyModels(config, available).find((m) => m.id === model)?.efforts ?? []
    return { model, effort: level && efforts.includes(level) ? level : null }
  }

  const initialMode = (r) => r?.modes?.currentModeId ?? optionOf(r?.configOptions ?? [], 'mode')?.currentValue

  /** A session agy opened (session/new, /resume or /load answered): tell the pane all about it. */
  function opened(r, id, mode = initialMode(r)) {
    sid = r?.sessionId ?? id
    config = r?.configOptions ?? []
    available = r?.models?.availableModels ?? []
    const modes = r?.modes?.availableModes ?? optionOf(config, 'mode')?.options?.map((o) => ({ id: o.value, name: o.name, description: o.description })) ?? []
    tellSession({
      sessionId: sid,
      models: agyModels(config, available),
      unresolvedModel: null,
      ...modelNow(),
      permissionMode: mode,
      modes: modes.map((m) => ({ id: m.id, name: m.name ?? m.id, about: m.description ?? '' })),
      // agy's default mode asks "per your permission settings": with always-proceed it never does.
      ...(own.toolPermission === 'always-proceed' ? { alwaysProceed: true } : {}),
    })
    io.log(`session ${sid}`)
  }

  /** Verify the effective family and level, even when the provider accepted the RPC. */
  async function switchTo({ model = session.model, effort }, want = [model, effort].filter(Boolean).join('-')) {
    const set = async (category, value) => {
      const o = optionOf(config, category)
      if (!o || o.currentValue === value) return
      const r = await request('session/set_config_option', { sessionId: sid, configId: o.id, value })
      if (Array.isArray(r?.configOptions)) config = r.configOptions
    }
    let accepted = false
    try {
      if (model) await set('model', model)
      if (effort && modelNow().model === model) await set('thought_level', effort)
      const actual = modelNow()
      accepted = actual.model === model && (!effort || actual.effort === effort)
      io.log(accepted ? `switched to ${want}` : `model ${want} was not applied`)
    } catch (err) {
      io.log(`couldn't switch to ${want}: ${words(err)}`)
    }
    tellSession({ ...modelNow(), unresolvedModel: accepted ? null : want })
  }

  /** agy's own model id (a family, or `<family>-<level>`) as the picker's model and effort. */
  function pickOf(id) {
    let best = null
    for (const m of agyModels(config, available)) {
      if (id === m.id) return { model: m.id }
      const level = id.startsWith(`${m.id}-`) ? id.slice(m.id.length + 1) : null
      if (level && m.efforts.includes(level) && (!best || m.id.length > best.model.length)) best = { model: m.id, effort: level }
    }
    return best
  }

  function listed(want) {
    const exact = pickOf(want)
    if (exact) return exact
    const named = available.filter((m) => m.name === want)
    if (named.length) return named.length === 1 ? pickOf(named[0].modelId) : null
    const alias = /^([a-z0-9]+(?:[ -][a-z0-9]+)*) \(([a-z]+)\)$/i.exec(want)
    if (!alias) return null
    const id = `${alias[1]}-${alias[2]}`.toLowerCase().replace(/ /g, '-')
    const matches = available.filter((m) => m.modelId === id)
    return matches.length === 1 ? pickOf(matches[0].modelId) : null
  }

  /**
   * Opens the chat's session: the conversation it goes on with, on the model it last used; or a new
   * one, on the model picked for it, else the one agy's settings name (with the effort in its name).
   */
  async function open() {
    try {
      const init = await request('initialize', {
        protocolVersion: 1,
        // A question comes as a form only to a client that takes forms.
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, elicitation: { form: {} } },
        clientInfo: { name: 'herdr-deck-chat', version: '1' },
      })
      const caps = init?.agentCapabilities ?? {}
      tellSession({ images: caps.promptCapabilities?.image === true })
      const params = { cwd: opts.cwd, mcpServers: [] }
      if (opts.resume) {
        // Updates for a session not yet open are dropped, so load's replay of it all goes unshown.
        const how = caps.sessionCapabilities?.resume ? 'session/resume' : 'session/load'
        opened(await request(how, { ...params, sessionId: opts.resume }), opts.resume)
      } else {
        const r = await request('session/new', params)
        // The pane sends the handoff packet only once the requested mode is in effect.
        if (opts.mode && opts.mode !== initialMode(r)) await request('session/set_mode', { sessionId: r.sessionId, modeId: opts.mode })
        opened(r, undefined, opts.mode)
      }
      const want = opts.resume
        ? lastModel(readTail(transcriptOf(opts.home ?? homedir(), opts.resume)))
        : opts.model ?? own.model
      const pick = want ? listed(want) : null
      if (pick) await switchTo(pick, want)
      else if (want) {
        io.log(`model ${want} isn't listed: awaiting a choice`)
        tellSession({ unresolvedModel: want })
      }
      tellSession({ modelPending: false })
    } catch (err) {
      failed = words(err)
      io.log(`couldn't open the session: ${failed}`)
      io.emit({ type: 'turn_end', ok: false, error: failed })
    }
  }

  /** The block streaming now is complete. */
  function close() {
    if (!block) return
    io.emit({ type: `${block.kind}_end`, id: block.id })
    block = null
  }

  /** A chunk of the answer or of thinking; a new message id (or the other kind) is a block of its own. */
  function chunk(kind, u) {
    const said = u.content?.type === 'text' ? u.content.text : ''
    if (!said) return
    const key = `${kind}:${u.messageId ?? ''}`
    if (block?.key !== key) {
      close()
      block = { kind, key, id: `${kind === 'text' ? 'a' : 't'}${++blocks}` }
      io.emit({ type: `${kind}_start`, id: block.id })
    }
    io.emit({ type: `${kind}_delta`, id: block.id, text: said })
  }

  function todos(list) {
    const said = JSON.stringify(list)
    if (said === toldTodos) return
    toldTodos = said
    io.emit({ type: 'todo', todos: list })
  }

  /** A tool call began or moved on: its card, or the todo list update_steps keeps. */
  function tooled(u) {
    const id = u.toolCallId
    if (!id) return
    close()
    const call = { ...calls.get(id), ...defined(u) }
    calls.set(id, call)
    if (call.name === SUBAGENT) return subagent(id, call)
    if (call.name === 'update_steps') {
      if (call.status !== 'failed') todos(agyTodos(call.args ?? call.rawInput))
      return
    }
    const card = agyLive(call)
    if (!card) return
    const said = JSON.stringify(card)
    if (shown.get(id) === said) return
    shown.set(id, said)
    io.emit({ type: 'tool', id, ...card })
  }

  /** A subagent's call began or moved on: its Subtask card, running until its report comes (reported). */
  function subagent(id, call) {
    const card = agySubtaskLive(call)
    const said = JSON.stringify(card)
    if (shown.get(id) === said) return
    shown.set(id, said)
    if (card.status === 'running') subagents.set(id, card.title)
    else subagents.delete(id)
    io.emit({ type: 'subtask', id, ...card })
  }

  /** At a turn's end: the reports the transcript holds now, for the subagents still running. */
  function reported() {
    if (!subagents.size || !sid) return
    const live = [...subagents].map(([id, title]) => ({ id, title }))
    for (const { id, result } of agyReports(live, readTail(transcriptOf(opts.home ?? homedir(), sid)))) {
      subagents.delete(id)
      io.emit({ type: 'subtask', id, status: 'ok', result })
    }
  }

  function tellCommands(list) {
    const out = (list ?? []).filter((c) => c?.name && !WITHHELD.has(c.name))
      .map((c) => ({ name: c.name, about: c.description ?? '', hint: c.input?.hint ?? '' }))
    const said = JSON.stringify(out)
    if (said === toldCommands) return
    toldCommands = said
    io.emit({ type: 'session', commands: out })
  }

  function updated(params) {
    // Another session's (load's replay, or the one before a /clear) is no part of this chat.
    if (!sid || params?.sessionId !== sid) return
    const u = params.update ?? {}
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': return chunk('text', u)
      case 'agent_thought_chunk': return chunk('thinking', u)
      case 'tool_call':
      case 'tool_call_update': return tooled(u)
      case 'plan': {
        close()
        const state = { completed: 'done', in_progress: 'doing' }
        return todos((u.entries ?? []).map((e) => ({ text: String(e?.content ?? ''), state: state[e?.status] ?? 'todo' })))
      }
      case 'available_commands_update': return tellCommands(u.availableCommands)
      case 'config_option_update':
        if (Array.isArray(u.configOptions)) config = u.configOptions
        return tellSession(modelNow())
      case 'current_mode_update': return tellSession({ permissionMode: u.currentModeId })
    }
  }

  /** Blocked while any card waits, on the newest one; working again once none does. */
  function stillWaiting() {
    const last = [...pending.values()].at(-1)
    if (last) io.status('blocked', last.card.type === 'approval' ? 'permission' : 'question')
    else if (busy) io.status('working')
  }

  function ask(rpc, card, more) {
    close()
    pending.set(card.id, { rpc, card, ...more })
    io.emit(card)
    io.status('blocked', card.type === 'approval' ? 'permission' : 'question')
  }

  /** agy asks the person: to allow a tool call, or a question. Anything else it may ask, a chat can't do. */
  function requested(m) {
    const p = m.params ?? {}
    if (m.method === 'session/request_permission') {
      if (p.sessionId !== sid) return reply(m.id, { outcome: { outcome: 'cancelled' } })
      const tc = p.toolCall ?? {}
      const call = { ...calls.get(tc.toolCallId), ...defined(tc) }
      const options = Array.isArray(p.options) ? p.options : []
      const card = approvalOf(call, options)
      // agy's strict setting offers only Allow and Deny: then "always" is the chat's to keep.
      const own = options.some((o) => o.kind === 'allow_always')
      const edit = call.kind === 'edit'
      const key = own ? null : edit ? 'edit' : `${card.tool}\n${card.detail}`
      const once = options.find((o) => o.kind === 'allow_once')
      if (key && once && allowed.has(key)) {
        io.log(`allowed for this session: ${card.tool} ${card.detail}`)
        return reply(m.id, { outcome: { outcome: 'selected', optionId: once.optionId } })
      }
      const always = own ? {} : edit ? { alwaysEdits: true } : { always: card.detail }
      return ask(m.id, { type: 'approval', id: `acp-${m.id}`, ...card, ...always, ...(tc.toolCallId ? { toolUseId: tc.toolCallId } : {}) }, { options, key })
    }
    if (m.method === 'elicitation/create') {
      const form = p.mode === 'form' || !p.mode ? formQuestions(p.requestedSchema) : []
      if ((p.sessionId && p.sessionId !== sid) || !form.length) return reply(m.id, { action: 'cancel' })
      const questions = form.map((q) => ({ text: q.text, options: q.options.map(({ label }) => ({ label })), ...(q.multi ? { multi: true } : {}) }))
      return ask(m.id, { type: 'question', id: `acp-${m.id}`, questions, ...(p.toolCallId ? { toolUseId: p.toolCallId } : {}) }, { form })
    }
    io.write({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } })
  }

  /** The person answered a card (lib/protocol.js `answer`): tell agy, record it, work on. */
  function answer(cmd) {
    const p = pending.get(cmd.id)
    if (!p) return
    if (p.form) {
      if (!Array.isArray(cmd.answers) || cmd.answers.length !== p.form.length) return
      reply(p.rpc, { action: 'accept', content: formContent(p.form, cmd.answers) })
    } else {
      const want = { once: ['allow_once'], always: ['allow_always', 'allow_once'], deny: ['reject_once', 'reject_always'] }[cmd.choice]
      const option = want?.map((k) => p.options.find((o) => o.kind === k)).find(Boolean)
      if (!option) return
      reply(p.rpc, { outcome: { outcome: 'selected', optionId: option.optionId } })
      if (cmd.choice === 'always' && p.key) allowed.add(p.key)
    }
    pending.delete(cmd.id)
    io.emit({ type: 'answered', id: cmd.id, ...(p.form ? { answers: cmd.answers } : { choice: cmd.choice }) })
    // A denial stops the turn, so the agent waits for the person instead of trying another way.
    if (cmd.choice === 'deny' && sid) notify('session/cancel', { sessionId: sid })
    stillWaiting()
  }

  /** Withdraws every card still waiting; `tell`: agy is still there to hear it. */
  function withdrawAll(tell) {
    for (const [id, p] of [...pending]) {
      pending.delete(id)
      if (tell) reply(p.rpc, p.form ? { action: 'cancel' } : { outcome: { outcome: 'cancelled' } })
      io.emit({ type: 'answered', id, cancelled: true })
    }
  }

  /** A turn ended: with agy's answer to session/prompt `r`, or with an error. */
  function finished(r, err) {
    if (gone) return
    close()
    withdrawAll(true)
    const stop = r?.stopReason
    const interrupted = stop === 'cancelled' || (stopping && Boolean(err))
    const ok = !err && !session.unresolvedModel && (stop === 'end_turn' || !stop)
    busy = false
    stopping = false
    calls.clear()
    shown.clear()
    reported()
    io.emit({
      type: 'turn_end',
      ok,
      ...(interrupted ? { interrupted: true } : ok ? {} : { error: err ? words(err) : stop }),
      ...(r?.usage ? { usage: r.usage } : {}),
      ms: Date.now() - since,
    })
    io.status('idle')
  }

  /** One message, once the session is open and the turn before it ended. */
  async function turn(cmd, id) {
    if (!sid) return finished(null, new Error(failed ?? 'no session'))
    if (modeError) return finished(null, modeError)
    if (cmd.model || (cmd.effort && !session.unresolvedModel)) await switchTo(cmd)
    if (session.unresolvedModel) {
      unsent = { id, cmd }
      tellSession({ unsentModelMessage: id })
      return finished(null)
    }
    if (stopping) return finished({ stopReason: 'cancelled' })
    if (session.model) io.emit({ type: 'meta', model: session.model, effort: session.effort ?? null })
    const prompt = [
      ...(cmd.text ? [{ type: 'text', text: cmd.text }] : []),
      ...(cmd.images ?? []).map((x) => ({ type: 'image', mimeType: x.mediaType, data: x.data })),
    ]
    try {
      finished(await request('session/prompt', { sessionId: sid, prompt }))
    } catch (err) {
      finished(null, err)
    }
  }

  /** /clear: a new session in the same chat, on the model, effort and mode the old one had. */
  async function cleared() {
    const keep = { model: session.model, effort: session.effort, mode: session.permissionMode }
    try {
      const r = await request('session/new', { cwd: opts.cwd, mcpServers: [] })
      io.emit({ type: 'boundary', kind: 'clear' })
      toldTodos = ''
      allowed = new Set()
      opened(r)
      await switchTo(keep)
      if (keep.mode && keep.mode !== session.permissionMode) await setMode(keep.mode)
      finished(null)
    } catch (err) {
      finished(null, err)
    }
  }

  function setMode(mode) {
    return request('session/set_mode', { sessionId: sid, modeId: mode }).then(
      () => {
        modeError = null
        tellSession({ permissionMode: mode })
      },
      (err) => {
        modeError = err
        io.log(`permission mode ${mode} refused: ${words(err)}`)
      },
    )
  }

  /** A turn of its own: the pane hears it start now, agy gets it once the turns before it ended. */
  function begin(work) {
    busy = true
    since = Date.now()
    io.emit({ type: 'turn_start' })
    io.status('working')
    chain = chain.then(() => ready).then(work)
  }

  return {
    spawn: { command: 'agy', args: ['acp'] },

    start() {
      tellSession({ kind: 'antigravity', app: AGY_APP, cwd: opts.cwd, modelPending: true })
      io.status('idle')
      ready = open()
    },

    line(text) {
      let m
      try {
        m = JSON.parse(text)
      } catch {
        io.log(`agy: ${text}`)
        return
      }
      if (m.method && m.id !== undefined && m.id !== null) return requested(m)
      if (m.method === 'session/update') return updated(m.params)
      if (!m.method && m.id !== undefined) return answered(m)
    },

    stderr(text) {
      stderr = lastWords(stderr, text)
    },

    command(cmd) {
      if (cmd.type === 'send') {
        if (unsent) return
        const id = `you-${++sent}`
        begin(() => turn(cmd, id))
        io.emit(userEcho(id, cmd))
      } else if (cmd.type === 'resolve_model') {
        if (!unsent || cmd.id !== unsent.id || busy || (!cmd.discard && !cmd.model)) return
        const held = unsent
        unsent = null
        if (!cmd.discard) begin(() => turn({ ...held.cmd, model: cmd.model, effort: cmd.effort }, held.id))
        tellSession({ unsentModelMessage: null })
      } else if (cmd.type === 'clear') {
        if (!busy && !unsent) begin(cleared)
      } else if (cmd.type === 'interrupt') {
        // Harmless when nothing runs; only a running turn ends as interrupted.
        if (!busy) return
        stopping = true
        withdrawAll(true)
        if (sid) notify('session/cancel', { sessionId: sid })
      } else if (cmd.type === 'answer') {
        answer(cmd)
      } else if (cmd.type === 'mode') {
        ready = ready.then(() => sid && setMode(cmd.mode))
      }
    },

    exit(code, signal) {
      gone = true
      waiting.failAll(new Error('agy exited'))
      close()
      withdrawAll(false)
      io.emit({ type: 'exit', code, signal, stderr: stderr.trim() })
      io.status('idle')
    },
  }
}
