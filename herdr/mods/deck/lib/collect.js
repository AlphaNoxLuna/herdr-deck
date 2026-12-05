// Shell run on the machine that holds an agent's logs (`exec("sh", ["-c", SCRIPT, "deck", ...args], { on })`),
// so only a summary travels. POSIX sh, sed, grep and awk: macOS and Linux alike.
import { parseHeartbeat } from './usage.js'

/**
 * args: kind (claude | codex), cwd, pid (the agent's process, may be ""), size last read ("" for none), awk program.
 * Claude first prints `C\t<config folder>`: CLAUDE_CONFIG_DIR from the agent's process or a descendant
 * (a wrapper's child: only that variable is read), else ~/.claude.
 * Then `F\t<size>\t<session name>\t<file>`, and `SAME` when the file is the size given, else the awk output;
 * or `N` for a session too fresh to have a transcript.
 * Claude: the process's <config>/sessions/<pid>.json, else the newest one for the folder, names the transcript;
 * else the folder's newest transcript. Codex: the newest rollout whose session started in the folder.
 */
export const USAGE_SH = String.raw`kind=$1 cwd=$2 pid=$3 last=$4 prog=$5
f= name=
envof() {
  { if [ -r "/proc/$1/environ" ]; then tr '\0' '\n' < "/proc/$1/environ"; else ps -wwE -p "$1" -o command= 2>/dev/null | tr ' ' '\n'; fi; } | grep "^$2=" | head -n 1 | sed "s/^$2=//"
}
if [ "$kind" = claude ]; then
  cfg= cpid=
  q=$pid i=0
  while [ -n "$q" ] && [ -z "$cfg" ] && [ "$i" -lt 5 ]; do
    next=
    for p in $q; do
      v=$(envof "$p" CLAUDE_CONFIG_DIR)
      if [ -n "$v" ]; then cfg=$v cpid=$p; break; fi
      next="$next $(pgrep -P "$p" 2>/dev/null | tr '\n' ' ')"
    done
    q=$(printf %s "$next" | tr -s ' ')
    [ "$q" = " " ] && q=
    i=$((i+1))
  done
  [ -n "$cfg" ] || cfg="$HOME/.claude"
  printf 'C\t%s\n' "$cfg"
  meta=
  for p in $cpid $pid; do
    [ -z "$meta" ] && [ -f "$cfg/sessions/$p.json" ] && meta="$cfg/sessions/$p.json"
  done
  if [ -z "$meta" ]; then
    meta=$(ls -t "$cfg"/sessions/*.json 2>/dev/null | while IFS= read -r m; do
      grep -qF "\"cwd\":\"$cwd\"" "$m" && { printf %s "$m"; break; }
    done)
  fi
  sid=
  if [ -n "$meta" ]; then
    sid=$(sed -n 's/.*"sessionId":"\([^"]*\)".*/\1/p' "$meta" | head -n 1)
    name=$(sed -n 's/.*"name":"\([^"]*\)".*/\1/p' "$meta" | head -n 1)
    mc=$(sed -n 's/.*"cwd":"\([^"]*\)".*/\1/p' "$meta" | head -n 1)
    [ -n "$mc" ] && cwd=$mc
  fi
  dir="$cfg/projects/$(printf %s "$cwd" | sed 's/[^A-Za-z0-9]/-/g')"
  if [ -n "$sid" ]; then
    # Claude writes the transcript with the first message: none yet is a fresh session.
    [ -f "$dir/$sid.jsonl" ] || { echo N; exit 0; }
    f="$dir/$sid.jsonl"
  else
    f=$(ls -t "$dir"/*.jsonl 2>/dev/null | head -n 1)
    # No registry (older Claude Code): a transcript last written before the process started isn't its.
    age=$(ps -o etime= -p "$pid" 2>/dev/null | awk -F'[-:]' '{ n = NF; s = $n + $(n-1) * 60; if (n >= 3) s += $(n-2) * 3600; if (n >= 4) s += $(n-3) * 86400; print s }')
    if [ -n "$f" ] && [ -n "$age" ]; then
      m=$(stat -f %m "$f" 2>/dev/null || stat -c %Y "$f" 2>/dev/null)
      [ -n "$m" ] && [ $(( $(date +%s) - m )) -gt $(( age + 5 )) ] && { echo N; exit 0; }
    fi
  fi
else
  f=$(ls -t "$HOME"/.codex/sessions/*/*/*/rollout-*.jsonl 2>/dev/null | head -n 80 | while IFS= read -r g; do
    head -c 20000 "$g" | head -n 1 | grep -qF "\"cwd\":\"$cwd\"" && { printf %s "$g"; break; }
  done)
fi
[ -n "$f" ] || exit 0
size=$(wc -c < "$f" | tr -d ' ')
printf 'F\t%s\t%s\t%s\n' "$size" "$name" "$f"
[ "$size" = "$last" ] && { echo SAME; exit 0; }
awk "$prog" "$f"`

/** → { cfg, file, size, name, same, fresh, body }; file null when the agent has no log there (yet: fresh). */
export function parseUsageOutput(out) {
  let text = String(out)
  let cfg = null
  if (text.startsWith('C\t')) {
    const nl = text.indexOf('\n')
    cfg = text.slice(2, nl < 0 ? undefined : nl)
    text = nl < 0 ? '' : text.slice(nl + 1)
  }
  const nl = text.indexOf('\n')
  const first = nl < 0 ? text : text.slice(0, nl)
  if (!first.startsWith('F\t')) return { cfg, file: null, size: 0, name: null, same: false, fresh: first === 'N', body: '' }
  const [, size, name, ...file] = first.split('\t')
  const body = nl < 0 ? '' : text.slice(nl + 1)
  const same = body.trim() === 'SAME'
  return { cfg, file: file.join('\t'), size: Number(size) || 0, name: name || null, same, fresh: false, body: same ? '' : body }
}

/**
 * Who is signed in on a machine, and the limits Claude Code last reported there (claude-hud's
 * heartbeat). args: Claude config folders ("" for the default ~/.claude). Reads named fields
 * only: tokens and keys never leave their files.
 */
export const ACCOUNT_SH = String.raw`for d in "$@"; do
  if [ -z "$d" ] || [ "$d" = "$HOME/.claude" ]; then dir="$HOME/.claude" c="$HOME/.claude.json"; else dir=$d c="$d/.claude.json"; fi
  printf 'D\t%s\n' "$d"
  if [ -f "$c" ]; then
    printf 'J\n'
    for k in accountUuid emailAddress planDisplayName organizationName billingType; do
      v=$(grep -o "\"$k\": *\"[^\"]*\"" "$c" | head -n 1 | sed 's/^[^:]*: *"\(.*\)"$/\1/')
      [ -n "$v" ] && printf 'C\t%s\t%s\n' "$k" "$v"
    done
  fi
  h="$dir/plugins/claude-hud/heartbeat.json"
  [ -f "$h" ] && printf 'H\t%s\n' "$(tr -d '\n' < "$h")"
done
a="$HOME/.codex/auth.json"
if [ -f "$a" ]; then
  m=$(grep -o '"auth_mode": *"[^"]*"' "$a" | head -n 1 | sed 's/^[^:]*: *"\(.*\)"$/\1/')
  i=$(grep -o '"account_id": *"[^"]*"' "$a" | head -n 1 | sed 's/^[^:]*: *"\(.*\)"$/\1/')
  printf 'X\t%s\t%s\n' "$m" "$i"
fi
exit 0`

/** → { claude: { [config folder]: { account, heartbeat, apiKey } }, codex }. */
export function parseAccountOutput(out) {
  const claude = {}
  let cur = null
  let codex = null
  for (const line of String(out).split('\n')) {
    const tab = line.indexOf('\t')
    const kind = tab < 0 ? line : line.slice(0, tab)
    const rest = line.slice(tab + 1)
    if (kind === 'D') cur = claude[rest] = { account: null, heartbeat: null, apiKey: false, config: false }
    else if (kind === 'J' && cur) cur.config = true
    else if (kind === 'C' && cur) {
      const [k, ...v] = rest.split('\t')
      cur.account = { ...cur.account, [k]: v.join('\t') }
    } else if (kind === 'H' && cur) cur.heartbeat = parseHeartbeat(rest)
    else if (kind === 'X') {
      const [authMode, accountId] = rest.split('\t')
      codex = { authMode: authMode || null, accountId: accountId || null }
    }
  }
  // A config without a subscription login signs in with an API key (or a gateway token).
  for (const c of Object.values(claude)) {
    c.apiKey = c.config && !c.account?.accountUuid
    delete c.config
  }
  return { claude, codex }
}
