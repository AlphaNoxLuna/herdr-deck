// Independent Claude Code statusLine collector and settings.json installer.
// Runs on local or remote machines: patches settings.json directly on disk so secrets
// inside settings.json never leave the machine or appear in process arguments.

/**
 * Deck's own Claude Code statusLine script: caches raw statusLine stdin JSON atomically to
 * <config>/deck-heartbeat.json (without letting empty initial payloads overwrite cached limits)
 * and transparently forwards stdin to any prior statusLine command.
 */
export const CLAUDE_STATUSLINE_SH = String.raw`#!/bin/sh
# Managed by Herdr Deck: records Claude Code statusLine JSON and forwards to any prior command.
umask 077
dir=$(CDPATH= cd -- "$(dirname -- "$0")" 2>/dev/null && pwd) || exit 0
tmp="$dir/.deck-heartbeat.tmp.$$"
pub="$dir/.deck-heartbeat.pub.$$"
trap 'rm -f "$tmp" "$pub"' EXIT HUP INT TERM
cat > "$tmp" || exit 0
if [ -s "$tmp" ]; then
  if [ ! -f "$dir/deck-heartbeat.json" ] || grep -Eq '"(five_hour|seven_day)"[[:space:]]*:[[:space:]]*[{][^}]*"used_percentage"[[:space:]]*:[[:space:]]*[0-9]' "$tmp" 2>/dev/null; then
    cp "$tmp" "$pub" 2>/dev/null && mv -f "$pub" "$dir/deck-heartbeat.json" 2>/dev/null
  fi
fi
if [ -f "$dir/deck-statusline-prev.sh" ]; then
  if command -v bash >/dev/null 2>&1; then
    bash "$dir/deck-statusline-prev.sh" < "$tmp"
  else
    sh "$dir/deck-statusline-prev.sh" < "$tmp"
  fi
fi
`

/**
 * Patches Claude Code's settings.json to register Deck's statusLine script without losing any
 * other settings or clobbering an existing statusLine command. Self-contained so it can run
 * identically inside Node on remote hosts as well as in unit tests.
 */
export function patchClaudeSettings(raw, scriptPath) {
  let obj = {}
  const text = String(raw ?? '').trim()
  if (text) {
    try {
      obj = JSON.parse(text)
    } catch {
      return { error: 'invalid_json', settingsJson: null, prevCommand: null, prevMode: 'keep', alreadyInstalled: false }
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return { error: 'invalid_json', settingsJson: null, prevCommand: null, prevMode: 'keep', alreadyInstalled: false }
    }
  }
  const existing = obj.statusLine && typeof obj.statusLine === 'object' && !Array.isArray(obj.statusLine) ? obj.statusLine : null
  const existingCmd = typeof existing?.command === 'string' ? existing.command.trim() : ''
  const command = /^[A-Za-z0-9_./:-]+$/.test(scriptPath) ? scriptPath : `'${scriptPath.replace(/'/g, "'\\''")}'`
  const alreadyInstalled = existingCmd === command || existingCmd === scriptPath || /(^|[/\\])deck-statusline\.sh(['"\s]|$)/.test(existingCmd)
  const prevCommand = !alreadyInstalled && existingCmd ? existingCmd : null
  const prevMode = alreadyInstalled ? 'keep' : prevCommand ? 'set' : 'clear'
  const next = {
    ...obj,
    statusLine: {
      ...(existing ?? {}),
      type: 'command',
      command,
    },
  }
  return {
    error: null,
    settingsJson: JSON.stringify(next, null, 2) + '\n',
    prevCommand,
    prevMode,
    alreadyInstalled,
  }
}

const NODE_INSTALLER = `
const fs = require('fs')
const path = require('path')
${patchClaudeSettings.toString()}
const [dir, scriptContent] = process.argv.slice(1)
const settingsPath = path.join(dir, 'settings.json')
const scriptPath = path.join(dir, 'deck-statusline.sh')
const prevPath = path.join(dir, 'deck-statusline-prev.sh')
let raw = ''
let mode = 0o600
if (fs.existsSync(settingsPath)) {
  raw = fs.readFileSync(settingsPath, 'utf8')
  mode = fs.statSync(settingsPath).mode & 0o777
}
const p = patchClaudeSettings(raw, scriptPath)
if (p.error) {
  process.stderr.write('ERR:' + p.error + '\\n')
  process.exit(2)
}
fs.mkdirSync(dir, { recursive: true })
const writeAtomic = (dest, data, m) => {
  const tmp = path.join(dir, '.deck-install-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.tmp')
  try {
    fs.writeFileSync(tmp, data, { mode: m })
    fs.chmodSync(tmp, m)
    fs.renameSync(tmp, dest)
  } catch (e) {
    try { fs.unlinkSync(tmp) } catch {}
    throw e
  }
}
writeAtomic(scriptPath, scriptContent, 0o700)
if (p.prevMode === 'set') writeAtomic(prevPath, '#!/bin/sh\\n' + p.prevCommand + '\\n', 0o700)
else if (p.prevMode === 'clear') { try { fs.unlinkSync(prevPath) } catch {} }
writeAtomic(settingsPath, p.settingsJson, mode)
`

const PYTHON_INSTALLER = String.raw`
import json, os, re, sys, tempfile
dir_path, script_content = sys.argv[1], sys.argv[2]
settings_path = os.path.join(dir_path, 'settings.json')
script_path = os.path.join(dir_path, 'deck-statusline.sh')
prev_path = os.path.join(dir_path, 'deck-statusline-prev.sh')
obj = {}
mode = 0o600
if os.path.exists(settings_path):
    with open(settings_path, 'r', encoding='utf-8') as f:
        raw = f.read().strip()
    mode = os.stat(settings_path).st_mode & 0o777
    if raw:
        try:
            obj = json.loads(raw)
        except Exception:
            sys.stderr.write('ERR:invalid_json\n')
            sys.exit(2)
        if not isinstance(obj, dict):
            sys.stderr.write('ERR:invalid_json\n')
            sys.exit(2)
existing = obj.get('statusLine') if isinstance(obj.get('statusLine'), dict) else None
existing_cmd = existing.get('command', '').strip() if (existing and isinstance(existing.get('command'), str)) else ''
command = script_path if re.match(r'^[A-Za-z0-9_./:-]+$', script_path) else "'" + script_path.replace("'", "'\\''") + "'"
already_installed = (
    existing_cmd == command
    or existing_cmd == script_path
    or bool(re.search(r'(^|[/\\])deck-statusline\.sh([\'"\s]|$)', existing_cmd))
)
prev_cmd = existing_cmd if (not already_installed and existing_cmd) else None
prev_mode = 'keep' if already_installed else ('set' if prev_cmd else 'clear')
sl = dict(existing) if existing else {}
sl['type'] = 'command'
sl['command'] = command
obj['statusLine'] = sl
os.makedirs(dir_path, exist_ok=True)
def write_atomic(dest, data, m):
    fd, tmp = tempfile.mkstemp(prefix='.deck-install-', dir=dir_path)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            f.write(data)
        os.chmod(tmp, m)
        os.replace(tmp, dest)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
write_atomic(script_path, script_content, 0o700)
if prev_mode == 'set':
    write_atomic(prev_path, '#!/bin/sh\n' + prev_cmd + '\n', 0o700)
elif prev_mode == 'clear':
    try:
        os.unlink(prev_path)
    except FileNotFoundError:
        pass
write_atomic(settings_path, json.dumps(obj, indent=2, ensure_ascii=False) + '\n', mode)
`

/**
 * Installs deck-statusline.sh and updates <config>/settings.json directly on the target machine
 * so settings.json never leaves disk. args: cfg ("" for ~/.claude), scriptContent.
 */
export const INSTALL_CLAUDE_STATUSLINE_SH = String.raw`umask 077
d=$1 script=$2
if [ -z "$d" ] || [ "$d" = "$HOME/.claude" ]; then dir="$HOME/.claude"; else dir=$d; fi
if command -v node >/dev/null 2>&1; then
  node -e "$3" "$dir" "$script"
elif command -v python3 >/dev/null 2>&1; then
  python3 -c "$4" "$dir" "$script"
else
  printf 'ERR:no_runtime\n' >&2
  exit 3
fi`

/** Arguments to pass to `exec('sh', ['-c', INSTALL_CLAUDE_STATUSLINE_SH, 'deck', ...claudeInstallArgs(cfg)])`. */
export const claudeInstallArgs = (cfg = '') => [cfg ?? '', CLAUDE_STATUSLINE_SH, NODE_INSTALLER, PYTHON_INSTALLER]
