// A Handoff Packet in a message the person sent: another agent's work handed to this one, as Deck's
// "Continue in another agent" and a switch to another family (lib/switch.js) write it. The chat shows
// such a message as a line saying where the work came from, and the person's own words. Pure, and
// without imports: lib/items.js and lib/history.js both read messages with it.

// Greedy to the last close tag, as lib/sessionlog.js reads one: the history may quote the tag itself.
const PACKET = /<herdr-handoff\b([^>]*)>[\s\S]*<\/herdr-handoff>/

/** A message that is a Handoff Packet → { from, program, model, message } (message: the person's own
 * words after it), or null for any other message. */
export function packetParts(text) {
  const s = String(text ?? '')
  const m = PACKET.exec(s)
  if (!m) return null
  const attrs = {}
  for (const a of m[1].matchAll(/(\w+)="([^"]*)"/g)) attrs[a[1]] = a[2]
  const message = s.slice(m.index + m[0].length).replace(/^\s*User message:\s*/i, '').trim()
  return { from: attrs.from ?? '', program: attrs.program ?? '', model: attrs.model ?? '', message }
}

/** A user item (lib/items.js) that is a Handoff Packet as its handoff line and the person's own words; others as they are. */
export function packetItems(x) {
  const packet = x.t === 'user' ? packetParts(x.text) : null
  if (!packet) return [x]
  const { text: _t, t: _k, ...rest } = x
  const line = { ...rest, t: 'divider', id: `${x.id}.h`, kind: 'handoff', from: packet.program || packet.from, model: packet.model }
  delete line.images
  return packet.message || x.images?.length ? [line, { ...x, text: packet.message }] : [line]
}
