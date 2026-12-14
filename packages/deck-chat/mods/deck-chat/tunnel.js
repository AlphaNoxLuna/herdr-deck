// The chat pane's way to a bridge on another machine: an `ssh -N -L` tunnel from a free port here to
// the bridge's port there (the bridge listens on 127.0.0.1 only), made the way the browser tab makes
// its own (lib/browser.js). Its ssh log is named after the chat, so the chat's other tunnels can be
// found by name: one an earlier copy of the pane left (a reload, a restart, a split Herdr dropped
// while its tunnel was still opening) is stopped once a new one is up.
import { exec, hc } from 'herdr'
import { tr } from './ui.js'
import { parseSshTarget, buildTunnelScript, parseTunnelOutput, buildSweepScript, buildDetachScript } from './lib/browser.js'

/** Stops tunnel t ({ pid, port, log }), only while that pid still forwards its port. */
const stop = (t) => exec('sh', ['-c', 'ps -o command= -p "$1" 2>/dev/null | grep -qF -- "-L 127.0.0.1:$3:" && kill "$1" 2>/dev/null; [ -z "$2" ] || rm -f "$2"; true', 'deck-chat', String(t.pid), t.log ?? '', String(t.port)]).catch(() => {})

/** Stops the tunnels of chat tag $1 other than pid $2. */
const STRAYS = 'ps -ww -A -o pid= -o args= 2>/dev/null | grep -E -- "[s]sh .*-E [^ ]*herdr-deck-ssh\\.$1\\." | while read -r p _; do [ "$p" = "$2" ] || kill "$p" 2>/dev/null; done; true'

export class Tunnel {
  constructor(id, machine) {
    this.machine = machine
    /** Names this chat's ssh logs (buildTunnelScript), so its tunnels are found by name. */
    this.tag = String(id).replace(/[^A-Za-z0-9_-]/g, '')
    /** The tunnel open now, or null. */
    this.t = null
  }

  /** Opens a tunnel to `rport` on the machine and resolves with its port here; rejects with ssh's words. */
  async open(rport) {
    await this.close()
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
    this.t = info
    await exec('sh', ['-c', STRAYS, 'deck-chat', this.tag, String(info.pid)]).catch(() => {})
    return info.port
  }

  /** Stops the tunnel open now, if any. */
  close() {
    const t = this.t
    this.t = null
    return t ? stop(t) : Promise.resolve()
  }

  /** The chat is gone for good: also stops, by name, its other tunnels and one still being made. */
  sweep() {
    this.close()
    exec('sh', ['-c', buildDetachScript(), 'deck-detach', buildSweepScript(), 'deck-sweep', this.tag]).catch(() => {})
  }
}
