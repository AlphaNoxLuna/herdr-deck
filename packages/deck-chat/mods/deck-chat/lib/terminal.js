// What the bridge prints in its host terminal: the OSC 7501 status report that makes Herdr show the
// terminal as an agent (state dot, Needs you, program icon), and its plain log lines.

/**
 * `ESC ] 7501 ; state=…:app=…[:kind=…] BEL`. Pairs are joined by colons; herdr-core drops the whole
 * report if any key is one it doesn't know, so only state, app and kind are ever sent.
 * state: idle | working | blocked; kind (blocked only): permission | question.
 */
export const osc7501 = ({ state, app, kind }) => `\x1b]7501;state=${state}:app=${app}${kind ? `:kind=${kind}` : ''}\x07`

const two = (n) => String(n).padStart(2, '0')

/** One log line, its local time dimmed. */
export const logLine = (text, now = new Date()) => `\x1b[2m${two(now.getHours())}:${two(now.getMinutes())}:${two(now.getSeconds())}\x1b[0m ${text}\n`
