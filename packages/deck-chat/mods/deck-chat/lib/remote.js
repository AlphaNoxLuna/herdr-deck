// Running a chat's bridge on another machine: what Herdr's `exec(…, { on })` runs there to find node
// and the person's login shell, and to keep a copy of the bridge per version, so a version already
// there isn't sent again. The scripts are POSIX sh for macOS and Linux; the mod passes their
// arguments after argv0 `deck-chat`.
import { SH_LIKE } from './host.js'

/** Where bridge copies live on a machine, from its home: `<CACHE>/<version>/bridge.mjs`. */
export const CACHE = '.cache/herdr-deck/chat'

/**
 * Says where home is, which login shell runs the bridge (lib/host.js `hostArgv`), the node that
 * shell finds and its version, and whether bridge version $2 is already in folder $1 (from home).
 * herdr-core runs commands with the non-interactive login PATH, where node from nvm and the CLIs
 * people add in their rc file are missing, so node is looked up in an interactive login shell, as
 * the bridge runs. That shell may print its own chatter: only the marked lines count.
 * Prints KEY=value lines: HOME, SHELL, NODE, VERSION, and HAVE=1 when the copy is there.
 */
export function probeScript() {
  return [
    `case "\${SHELL##*/}" in ${[...SH_LIKE].join('|')}) SH="$SHELL" ;; *) SH=/bin/sh ;; esac`,
    'printf "HOME=%s\\nSHELL=%s\\n" "$HOME" "$SH"',
    '[ -n "$2" ] && [ -f "$HOME/$1/$2/bridge.mjs" ] && echo HAVE=1',
    `"$SH" -lic 'printf "\\n@@NODE=%s\\n@@VERSION=%s\\n" "$(command -v node 2>/dev/null)" "$(node --version 2>/dev/null)"' </dev/null 2>/dev/null | sed -n 's/^@@//p'`,
    'true',
  ].join('\n')
}

/** The probe's output as { home, shell, node, version, have }; '' for what it didn't find. */
export function parseProbe(stdout) {
  const kv = {}
  for (const line of String(stdout ?? '').split('\n')) {
    const i = line.indexOf('=')
    if (i > 0) kv[line.slice(0, i)] = line.slice(i + 1).trim()
  }
  return { home: kv.HOME ?? '', shell: kv.SHELL ?? '', node: kv.NODE ?? '', version: kv.VERSION ?? '', have: kv.HAVE === '1' }
}

/** The oldest Node the bridge runs on. */
export const NODE_MAJOR = 22

/** Whether the probe found a node the bridge can run on: started by path, version 22 or newer. */
export function nodeReady({ node, version }) {
  const major = Number(/^v(\d+)\./.exec(version ?? '')?.[1] ?? 0)
  return String(node ?? '').startsWith('/') && major >= NODE_MAJOR
}

/**
 * Packs the bridge in mod folder $1 on this machine: bridge.mjs and every lib/*.js (the adapters it
 * loads included), with no macOS metadata. Prints `VERSION=v-<crc>-<size>`, named after the files'
 * names and contents, then the tar's gzip as one line of base64.
 */
export function packScript() {
  return [
    'cd "$1" || exit 1',
    'F=$(printf "%s\\n" bridge.mjs; find lib -type f -name "*.js" | LC_ALL=C sort)',
    'printf "VERSION=%s\\n" "$(for f in $F; do printf "%s\\n" "$f"; cat "$f"; done | cksum | awk \'{ print "v-" $1 "-" $2 }\')"',
    'COPYFILE_DISABLE=1 tar --no-xattrs -cf - $F | gzip -c | base64 | tr -d "\\n"',
  ].join('\n')
}

/** The pack's output as { version, payload }, or null if it failed. */
export function parsePack(stdout) {
  const m = /^VERSION=(v-\d+-\d+)\n([A-Za-z0-9+/=]+)\s*$/.exec(String(stdout ?? ''))
  return m ? { version: m[1], payload: m[2] } : null
}

/** Appends piece $2 to file $1 (from home). */
const APPEND = 'mkdir -p "$(dirname "$HOME/$1")" && printf %s "$2" >> "$HOME/$1"'

/**
 * Puts version $2 into folder $1 (from home) from the pieces in file $3 (from home; '' for none)
 * followed by piece $4: unpacked into a new folder that is renamed into place whole, so a bridge
 * never starts from half a copy, with a package.json that makes its .js files ES modules on any
 * Node 22. Keeps the three newest versions. Prints INSTALLED, or HAD when that version was there.
 */
const INSTALL = [
  'set -e',
  'D="$HOME/$1"',
  'mkdir -p "$D"',
  'if [ -f "$D/$2/bridge.mjs" ]; then [ -z "$3" ] || rm -f "$HOME/$3"; echo HAD; exit 0; fi',
  'T=$(mktemp -d "$D/.new.XXXXXX")',
  'trap \'rm -rf "$T"\' EXIT',
  '{ if [ -n "$3" ]; then cat "$HOME/$3"; rm -f "$HOME/$3"; fi; printf %s "$4"; } | base64 -d | gzip -dc | tar -xf - -C "$T"',
  'printf \'{"type":"module"}\\n\' > "$T/package.json"',
  '[ -f "$T/bridge.mjs" ]',
  'if [ -d "$D/$2" ]; then echo HAD; else mv "$T" "$D/$2"; echo INSTALLED; fi',
  'ls -1dt "$D"/v-* 2>/dev/null | tail -n +4 | while IFS= read -r old; do rm -rf "$old"; done',
].join('\n')

/** The most of the payload one argument carries: Linux caps a single argument at 128 KiB. */
export const PIECE = 64_000

/** `text` cut in pieces of at most `size` characters for exec's arguments: one at least ('' for
 * none), and none ending between the two halves of a character outside the BMP (an emoji). */
export function pieces(text, size) {
  const s = String(text ?? '')
  const out = []
  for (let i = 0; i < s.length || !out.length;) {
    let end = Math.min(i + size, s.length)
    if (end < s.length && end - i > 1 && /[\uD800-\uDBFF]/.test(s[end - 1])) end--
    out.push(s.slice(i, end))
    i = end
  }
  return out
}

/**
 * The scripts to run on the machine, in order, to put a packed version there: [script, args] for
 * `exec('sh', ['-c', script, 'deck-chat', ...args], { on })`. `tag` keeps two uploads' pieces apart.
 */
export function uploadSteps(version, payload, tag, size = PIECE) {
  const all = pieces(payload, size)
  const last = all.pop()
  const file = all.length ? `${CACHE}/.up-${version}-${tag}` : ''
  return [...all.map((piece) => [APPEND, [file, piece]]), [INSTALL, [CACHE, version, file, last]]]
}

/** The bridge of `version` on a machine whose home is `home`. */
export const bridgeAt = (home, version) => `${home}/${CACHE}/${version}/bridge.mjs`

/** Where a chat's bridge on a machine writes its port and token (lib/protocol.js). */
export const handAt = (home, id) => `${home}/${CACHE}/hand/${id}.json`
