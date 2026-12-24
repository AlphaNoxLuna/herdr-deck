import { randomUUID } from 'crypto'

// A socket write takes less than 1 MiB. Each UTF-16 code unit takes at most three UTF-8
// bytes, provided a surrogate pair stays together. No second copy of the encoded frame.
const CHUNK = 256 * 1024
const RECEIPT_MS = 30_000

/** One writer per bridge socket. A new connection never inherits unfinished commands or receipts. */
export class BridgeWriter {
  constructor(sock) {
    this.sock = sock
    this.tail = Promise.resolve()
    this.receipts = false
    this.prefix = randomUUID()
    this.next = 0
    this.pending = new Map()
  }

  /** Serialize whole lines, including controls that arrive while a picture is going out. */
  write(cmd) {
    this.tail = this.tail.then(async () => {
      if (!this.sock) return false
      try {
        const line = JSON.stringify(cmd) + '\n'
        for (let start = 0, end; start < line.length; start = end) {
          end = start + CHUNK
          const last = line.charCodeAt(end - 1)
          if (last >= 0xd800 && last <= 0xdbff) end--
          await this.sock.write(line.slice(start, end))
        }
        return Boolean(this.sock)
      } catch {
        // A partly written line can't safely be retried on the same stream.
        this.close()
        return false
      }
    })
    return this.tail
  }

  /** A retry acknowledged as 'duplicate' already had its turn. On an older bridge the
   * only confirmation available is the last successful write. */
  deliver(cmd, cx) {
    if (!this.sock) return Promise.resolve(false)
    const id = cmd.requestId ?? `${this.prefix}-${++this.next}`
    if (this.pending.has(id)) return Promise.resolve(false)
    const receipts = this.receipts
    return new Promise((resolve) => {
      const timer = cx.timer.after(RECEIPT_MS, () => this.close())
      this.pending.set(id, (ok) => {
        timer.cancel()
        resolve(ok)
      })
      this.write(receipts ? { ...cmd, requestId: id } : cmd).then((ok) => {
        if (!ok || !receipts) this.received({ id, ok })
      })
    })
  }

  received({ id, ok, duplicate }) {
    this.pending.get(id)?.(ok === true && duplicate === true ? 'duplicate' : ok === true)
    this.pending.delete(id)
  }

  close() {
    for (const finish of this.pending.values()) finish(false)
    this.pending.clear()
    try { this.sock?.close() } catch {}
    this.sock = null
  }
}
