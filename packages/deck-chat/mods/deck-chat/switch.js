// The Handoff Packet a chat hands to an agent of another family, as lib/switch.js makes it: the session
// log and the Workspace Snapshot are read on the agent's machine when the message is sent, and the
// Handoff Archive is written there when the packet points to one, as Deck's continue.js does. The
// message the new agent starts with waits there too, for its bridge.
import { exec } from 'herdr'
import { tr } from './ui.js'
import { LOG_SH, SNAPSHOT_SH, LOG_TAIL, LOG_HEAD, parseLogRead, parseSnapshot, needsHead, chatPacket, firstMessage, writeSteps } from './lib/switch.js'
import { PRUNE_ARCHIVE_SH, HANDOFF_ARCHIVE_DIR } from './lib/handoff.js'
import { firstText } from './lib/protocol.js'

/** How long Handoff Archives are kept, as continue.js keeps them. */
const ARCHIVE_TTL_HOURS = 72

/** How much of a first message one exec writes: it is ASCII (lib/protocol.js `firstText`), and Linux
 * caps one argument at 128 KiB. */
const FIRST_PIECE = 64_000

/** Writes `text` to `file` in the Handoff Archives' folder on the machine; false when it couldn't. */
async function writeThere(file, text, on, size) {
  const run = (script, args) => exec('sh', ['-c', script, 'deck-chat', ...args], { on, timeout: 10_000 }).then((r) => r.code === 0, () => false)
  if (!(await run(PRUNE_ARCHIVE_SH, [HANDOFF_ARCHIVE_DIR, String(ARCHIVE_TTL_HOURS)]))) return false
  for (const [script, args] of writeSteps(file, text, size)) if (!(await run(script, args))) return false
  return true
}

/**
 * Writes the message the new agent starts with ({ text, effort?, images? }) on its machine (`on`), for
 * its bridge's `--first`, which sends it and deletes the file: resolves with the file's path. Throws
 * when it can't be written.
 */
export async function writeFirst(first, on) {
  const file = `${HANDOFF_ARCHIVE_DIR}/handoff-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.first.json`
  if (!(await writeThere(file, firstText(first), on, FIRST_PIECE))) throw new Error(tr('Couldn’t write the first message on {machine}.', { machine: on ?? tr('this computer') }))
  return file
}

/**
 * The message the new agent starts with (lib/protocol.js `firstText` takes it): the Handoff Packet of the
 * chat's session, with the person's message as its first instruction. from: what the old agent was,
 * { kind, session, cfg?, on, cwd, terminal, program, model }; msg: { text, images }; to: { kind, effort? }.
 * What can't be read leaves its part out: the message always goes.
 */
export async function handoffMessage(from, msg, to) {
  const { kind, session, cfg, on, cwd } = from
  const sh = (script, args, timeout) => exec('sh', ['-c', script, 'deck-chat', ...args], { on, timeout }).catch(() => null)
  const [logRead, snapRead] = await Promise.all([
    session ? sh(LOG_SH, [kind, session, cfg ?? '', String(LOG_TAIL)], 20_000) : null,
    cwd ? sh(SNAPSHOT_SH, [cwd], 10_000) : null,
  ])
  const log = logRead?.code === 0 ? parseLogRead(logRead.stdout) : null
  const { branch, snapshot } = snapRead?.code === 0 ? parseSnapshot(snapRead.stdout) : { branch: '', snapshot: '' }
  let head = ''
  if (log && needsHead(kind, log.text, log.size)) {
    const h = await exec('head', ['-c', String(LOG_HEAD), log.file], { on, timeout: 10_000 }).catch(() => null)
    if (h?.code === 0) head = h.stdout
  }
  const packet = chatPacket({
    kind, tail: log?.text ?? '', head, file: log?.file ?? '',
    from: from.terminal, program: from.program, model: from.model, folder: cwd, branch, gitSnapshot: snapshot,
    message: msg.text, id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
  })
  let text = packet.launchText
  if (packet.needsArchive && !(await writeThere(packet.archivePath, packet.archiveText, on))) text = packet.fallbackText
  return firstMessage(to.kind, text, { effort: to.effort, images: msg.images })
}
