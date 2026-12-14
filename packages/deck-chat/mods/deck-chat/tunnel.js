// The chat pane's way to a bridge on another machine: an `ssh -N -L` tunnel from a free port here to
// the bridge's port there (the bridge listens on 127.0.0.1 only), made the way the browser tab makes
// its own (lib/browser.js). Each one is recorded under `deck.chat.tunnels`, so a reloaded mod or a
// restarted Herdr stops the one its chat had before making another.
import { exec, hc, shared, setShared } from 'herdr'
import { tr } from './ui.js'
import { parseSshTarget, buildTunnelScript, parseTunnelOutput, buildSweepScript, buildDetachScript } from './lib/browser.js'

/** { [chat id]: { pid, port, log } }: each chat's tunnel. */
const TUNNELS = 'deck.chat.tunnels'

function record(id, t) {
  const all = { ...(shared(TUNNELS) ?? {}) }
  if (t) all[id] = t
  else delete all[id]
  setShared(TUNNELS, all)
}

/** Stops tunnel t ({ pid, port, log }), only while that pid still forwards its port. */
const stop = (t) => exec('sh', ['-c', 'ps -o command= -p "$1" 2>/dev/null | grep -qF -- "-L 127.0.0.1:$3:" && kill "$1" 2>/dev/null; [ -z "$2" ] || rm -f "$2"; true', 'deck-chat', String(t.pid), t.log ?? '', String(t.port)]).catch(() => {})

export class Tunnel {
  constructor(id, machine) {
    this.id = id
    this.machine = machine
    /** Names this chat's ssh log, so a sweep finds its tunnels by name. */
    this.tag = String(id).replace(/[^A-Za-z0-9_-]/g, '')
    /** The tunnel open now, or null. */
    this.t = null
    /** Counts close() calls, so a tunnel that opens after its pane gave up on it is stopped at once. */
    this.closes = 0
    /** The tunnel an earlier copy of this pane left (a reload, a restart): stopped before the first. */
    this.left = shared(TUNNELS)?.[id] ?? null
  }

  /** Opens a tunnel to `rport` on the machine and resolves with its port here; rejects with ssh's words. */
  async open(rport) {
    await this.close()
    const closes = this.closes
    if (this.left) {
      await stop(this.left)
      this.left = null
    }
    const ml = await hc(['machine', 'ls', '--json'])
    if (ml.code !== 0) throw new Error(ml.stderr.trim() || tr('Couldn’t read the machine list.'))
    const parsed = JSON.parse(ml.stdout || '[]')
    const entry = (Array.isArray(parsed) ? parsed : (parsed.machines ?? [])).find((m) => m.name === this.machine)
    if (!entry) throw new Error(tr('{machine} isn’t in the machine list.', { machine: this.machine }))
    const ssh = parseSshTarget(entry.target, Boolean(entry.via))
    if (!ssh.ok) throw new Error(ssh.error)
    const r = await exec('sh', ['-c', buildTunnelScript(), `deck-tunnel:${this.tag}`, this.tag, String(rport), ...ssh.sshArgs], { timeout: 30_000 })
    const info = parseTunnelOutput(r.stdout)
    if (r.code !== 0 || !info) throw new Error(r.stderr.trim() || r.stdout.trim() || tr('The SSH tunnel didn’t open.'))
    if (closes !== this.closes) {
      await stop(info)
      throw new Error(tr('The SSH tunnel didn’t open.'))
    }
    this.t = { pid: info.pid, port: info.port, log: info.log }
    record(this.id, this.t)
    return info.port
  }

  /** Stops the tunnel open now, if any. */
  close() {
    this.closes++
    const t = this.t
    if (!t) return Promise.resolve()
    this.t = null
    if (shared(TUNNELS)?.[this.id]?.pid === t.pid) record(this.id, null)
    return stop(t)
  }

  /** The chat is gone for good: also stops, by name, a tunnel of it still being made. */
  sweep() {
    this.close()
    exec('sh', ['-c', buildDetachScript(), 'deck-detach', buildSweepScript(), 'deck-sweep', this.tag]).catch(() => {})
  }
}
