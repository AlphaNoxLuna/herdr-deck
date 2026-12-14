// Switching a running agent between its terminal UI (CLI Mode) and a chat (Chat Mode) when Deck
// settings change: the process ends and the other mode resumes the same session (convert.js).

/**
 * Ends the agent's process $1 on its machine: TERM, then KILL if it is still there after $2 seconds
 * (default 6). Only that process: the shell around it stays, so its pane and tab do.
 */
export const KILL_SH = String.raw`pid=$1 wait=$2
[ -n "$wait" ] || wait=6
kill -TERM "$pid" 2>/dev/null || exit 0
i=0
while kill -0 "$pid" 2>/dev/null && [ "$i" -lt $((wait * 5)) ]; do sleep 0.2; i=$((i + 1)); done
kill -0 "$pid" 2>/dev/null && kill -KILL "$pid" 2>/dev/null
true`

/** Codex's shared app-server, which keeps the threads of every Codex terminal UI that uses it. */
const DAEMON = /(^|\/)codex app-server .*--managed-daemon/

/**
 * The holders of a session (lib/takeover.js) that keep it from being switched: not process `pid`
 * nor what runs under it, nor Codex's shared app-server (it lets the thread go once its terminal UI
 * has ended).
 */
export const othersHolding = (holders, pid) => (holders ?? []).filter((h) =>
  !(pid && (h.chain ?? []).some((p) => p.pid === pid)) && !DAEMON.test(h.chain?.[0]?.args ?? ''))
