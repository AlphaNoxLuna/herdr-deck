// Before a chat takes a session over (`claude --resume <id>`): is the session's file here, how far
// does it go (history shows the lines before that, lib/history.js), which folder did it last work
// in, and does some other process have it open? Two programs writing one session would garble it,
// so a session in use is refused, naming the terminal that has it. TAKEOVER_SH runs on the agent's
// machine; the rest is pure.
import { SESSION_FILE_SH } from './history.js'

/** A file written this many seconds ago or less may be in use by a program the check can't see. */
export const RECENT_SEC = 10

/**
 * args: kind (claude | codex | antigravity), session id, Claude config folder ("" = ~/.claude).
 * Prints, when the session has a file here, `F\t<whole lines>\t<seconds since written>\t<file>` and
 * `D\t"cwd":"<folder>"` (the last folder it worked in, as the log writes it); then
 * `P\t<pid>\t<how>` for every live process that has it open (how: argv, registry, lock or open), and
 * for each of them `A\t<holder pid>\t<pid>\t<ppid>\t<args>`, the holder and every process above it.
 * Claude: a process whose arguments name the id (`--resume <id>`, `--session-id <id>`, a chat
 * bridge), or Claude's own record of a process (<config>/sessions/<pid>.json). Codex: whoever holds
 * the thread's writer lock, or names it. Antigravity: whoever has the conversation's database or
 * presence lock open for writing (`agy acp` takes no presence lock), or names it.
 */
export const TAKEOVER_SH = String.raw`kind=$1 id=$2 cfg=$3
[ -n "$cfg" ] || cfg=$HOME/.claude
case $id in ''|*[!A-Za-z0-9_-]*) exit 0 ;; esac
` + SESSION_FILE_SH + String.raw`
if [ -n "$f" ]; then
  n=$(wc -l < "$f" | tr -d ' ')
  m=$(stat -c %Y "$f" 2>/dev/null || stat -f %m "$f" 2>/dev/null)
  age=
  [ -n "$m" ] && age=$(( $(date +%s) - m ))
  printf 'F\t%s\t%s\t%s\n' "$n" "$age" "$f"
  d=
  case $kind in
    claude) d=$(tail -n 400 "$f" | grep -o '"cwd":"[^"\\]*\(\\.[^"\\]*\)*"' | tail -n 1) ;;
    codex)
      # Its last turn's folder, else the one it started in.
      d=$(tail -n 400 "$f" | grep '"type":"turn_context"' | grep -o '"cwd":"[^"\\]*\(\\.[^"\\]*\)*"' | tail -n 1)
      [ -n "$d" ] || d=$(head -n 1 "$f" | grep -o '"cwd":"[^"\\]*\(\\.[^"\\]*\)*"' | head -n 1) ;;
    antigravity)
      # The transcript names no folder: Deck's statusLine heartbeat does, else agy's last conversation
      # per folder, else agy's own record of the conversation (a file:// URL).
      ag="$HOME/.gemini/antigravity-cli"
      [ -f "$ag/deck-heartbeats/$id.json" ] && d=$(grep -o '"cwd":"[^"\\]*\(\\.[^"\\]*\)*"' "$ag/deck-heartbeats/$id.json" | head -n 1)
      [ -z "$d" ] && [ -f "$ag/cache/last_conversations.json" ] && d=$(awk -v id="$id" '
        $0 ~ ("\"" id "\",?[ \t]*$") && match($0, /"([^"\\]|\\.)*"[ \t]*:/) {
          k = substr($0, RSTART, RLENGTH); sub(/[ \t]*:$/, "", k); print "\"cwd\":" k; exit }' "$ag/cache/last_conversations.json")
      [ -z "$d" ] && [ -f "$ag/cache/conversation_metadata.json" ] && d=$(LC_ALL=C awk -v id="$id" '
        function hex(c) { return index("0123456789abcdef", tolower(c)) - 1 }
        index($0, "\"ID\"") { mine = index($0, "\"" id "\"") > 0; next }
        mine && match($0, /"file:\/\/[^"]*"/) {
          p = substr($0, RSTART + 8, RLENGTH - 9); u = ""
          while (match(p, /%[0-9A-Fa-f][0-9A-Fa-f]/)) { u = u substr(p, 1, RSTART - 1) sprintf("%c", hex(substr(p, RSTART + 1, 1)) * 16 + hex(substr(p, RSTART + 2, 1))); p = substr(p, RSTART + 3) }
          p = u p
          gsub(/\\/, "\\\\", p); gsub(/"/, "\\\"", p)
          print "\"cwd\":\"" p "\""; exit }' "$ag/cache/conversation_metadata.json")
      ;;
  esac
  [ -n "$d" ] && printf 'D\t%s\n' "$d"
fi
byargv() {   # processes whose arguments name the id as a word of its own, not this check's own sh, ps or awk
  ps -ww -A -o pid= -o args= 2>/dev/null | awk -v id="$id" -v me="$$" -v want="$1" '
    $1 == me { next }
    { hit = 0; prog = 0
      for (i = 2; i <= NF; i++) {
        if ($i ~ want) prog = 1
        if ($i == id || $i == "--resume=" id || $i == "--session-id=" id || $i == "--conversation=" id) hit = 1
      }
      if (hit && prog && $2 !~ /(^|\/)(awk|sh|zsh|bash|dash|ps|grep)$/) printf "P\t%s\targv\n", $1 }'
}
holders() {  # processes that have a file open
  if command -v lsof >/dev/null 2>&1; then lsof -t -- "$1" 2>/dev/null
  else for q in /proc/[0-9]*; do ls -l "$q/fd" 2>/dev/null | grep -qF -- " -> $1" && basename "$q"; done; fi
}
writers() {  # processes that have a file open for writing; Linux keeps the access mode in fdinfo's flags (octal)
  if command -v lsof >/dev/null 2>&1; then lsof -F pa -- "$1" 2>/dev/null | awk '/^p/ { p = substr($0, 2) } /^a[wu]/ { print p }' | sort -u
  else for q in /proc/[0-9]*; do
    for fd in "$q"/fd/*; do
      [ "$(readlink "$fd" 2>/dev/null)" = "$1" ] || continue
      case $(sed -n 's/^flags:[[:space:]]*//p' "$q/fdinfo/$(basename "$fd")" 2>/dev/null) in *[123567]) basename "$q"; break ;; esac
    done
  done; fi
}
found=$(
  if [ "$kind" = claude ]; then
    byargv claude
    for r in "$cfg"/sessions/*.json; do
      [ -f "$r" ] || continue
      grep -qF "\"sessionId\":\"$id\"" "$r" || continue
      p=$(basename "$r" .json)
      kill -0 "$p" 2>/dev/null && printf 'P\t%s\tregistry\n' "$p"
    done
  elif [ "$kind" = codex ]; then
    cx=$CODEX_HOME
    [ -n "$cx" ] || cx=$HOME/.codex
    lock="$cx/thread-writer-locks/$id.lock"
    [ -e "$lock" ] && holders "$lock" | while IFS= read -r p; do printf 'P\t%s\tlock\n' "$p"; done
    byargv codex
  else
    # Antigravity's desktop app has every CLI conversation's database open, but only to read it.
    ag="$HOME/.gemini/antigravity-cli"
    for g in "$ag/conversations/$id.db" "$ag/presence/$id.lock"; do
      [ -e "$g" ] && writers "$g" | while IFS= read -r p; do printf 'P\t%s\topen\n' "$p"; done
    done
    byargv agy
  fi
)
[ -n "$found" ] || exit 0
printf '%s\n' "$found"
printf '%s\n' "$found" | awk -F'\t' 'NF >= 2 && !seen[$2]++ { print $2 }' | while IFS= read -r h; do
  q=$h i=0
  while [ -n "$q" ] && [ "$q" -gt 1 ] 2>/dev/null && [ "$i" -lt 40 ]; do
    row=$(ps -ww -o pid= -o ppid= -o args= -p "$q" 2>/dev/null | sed 's/^ *//')
    [ -n "$row" ] || break
    printf '%s\n' "$row" | awk -v h="$h" '{ a = $0; sub(/^[0-9]+ +[0-9]+ */, "", a); printf "A\t%s\t%s\t%s\t%s\n", h, $1, $2, substr(a, 1, 300) }'
    q=$(printf '%s\n' "$row" | awk '{ print $2 }')
    i=$((i+1))
  done
done
exit 0`

/**
 * TAKEOVER_SH's output → { file, lines, age, cwd, holders: [{ pid, how: [...], chain: [{ pid, ppid, args }] }] }.
 * file null: no file here. chain starts at the holder and goes up to the first process.
 */
export function parseTakeover(out) {
  const t = { file: null, lines: 0, age: null, cwd: null, holders: [] }
  const byPid = new Map()
  const holder = (pid) => {
    if (!byPid.has(pid)) {
      byPid.set(pid, { pid, how: [], chain: [] })
      t.holders.push(byPid.get(pid))
    }
    return byPid.get(pid)
  }
  for (const row of String(out ?? '').split('\n')) {
    const [tag, ...rest] = row.split('\t')
    if (tag === 'F' && rest.length >= 3) {
      t.lines = Number(rest[0]) || 0
      t.age = rest[1] === '' ? null : Number(rest[1])
      t.file = rest.slice(2).join('\t')
    } else if (tag === 'D') {
      try {
        t.cwd = JSON.parse(`{${rest.join('\t')}}`).cwd ?? null
      } catch {}
    } else if (tag === 'P' && rest.length >= 2) {
      const h = holder(Number(rest[0]))
      if (!h.how.includes(rest[1])) h.how.push(rest[1])
    } else if (tag === 'A' && rest.length >= 3) {
      const h = byPid.get(Number(rest[0]))
      h?.chain.push({ pid: Number(rest[1]), ppid: Number(rest[2]), args: rest.slice(3).join('\t') })
    }
  }
  return t
}

/**
 * Why the session can't be taken over, or null when it can: { by: 'process', holders } when a
 * process has it open, { by: 'recent', age } when its file was written moments ago (`recent`
 * seconds; 0 when the one asking just ended the process that wrote it).
 */
export function occupied(t, { recent = RECENT_SEC } = {}) {
  if (t.holders.length) return { by: 'process', holders: t.holders }
  if (recent && t.age !== null && t.age < recent) return { by: 'recent', age: t.age }
  return null
}

/**
 * The terminal a holder runs in: going up its chain from the holder itself, the first terminal
 * whose foreground program (`fg`) or own process (`pid`, its shell) is that process. terms:
 * [{ address, pid, fg, ... }] as `hc get` describes them. null: it runs in none of them.
 */
export function holderTerminal(holder, terms) {
  for (const p of holder.chain ?? []) {
    const term = terms.find((x) => x.fg === p.pid || x.pid === p.pid)
    if (term) return term
  }
  return null
}
