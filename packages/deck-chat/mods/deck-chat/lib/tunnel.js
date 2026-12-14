// What tunnel.js runs here to stop a chat's ssh tunnels (lib/browser.js makes them): POSIX sh, run
// with `exec('sh', ['-c', SCRIPT, 'deck-chat', ...args])`. Pure.

/** args: pid, ssh log ('' for none), port here. Stops the tunnel at that pid, only while it still
 * forwards that port (a pid may be reused), and removes its log either way. */
export const STOP_TUNNEL_SH = 'ps -o command= -p "$1" 2>/dev/null | grep -qF -- "-L 127.0.0.1:$3:" && kill "$1" 2>/dev/null; [ -z "$2" ] || rm -f "$2"; true'

/** args: chat tag, pid. Stops the chat's tunnels, found by the name of their ssh log, other than that pid. */
export const STRAY_TUNNELS_SH = 'ps -ww -A -o pid= -o args= 2>/dev/null | grep -E -- "[s]sh .*-E [^ ]*herdr-deck-ssh\\.$1\\." | while read -r p _; do [ "$p" = "$2" ] || kill "$p" 2>/dev/null; done; true'
