// The files the input box's `@` menu offers: those under the agent's folder on the agent's machine.
// FILES_SH runs there (`exec('sh', ['-c', FILES_SH, 'deck', folder, max], { on: machine })`), POSIX sh
// for macOS and Linux: in a git repository what git knows (tracked, and new files not ignored),
// elsewhere a walk of the folder that skips hidden and dependency folders. One path per line,
// relative to the folder, at most `max` of them; nothing when the folder is gone.

/** At most this many files: enough for a big repository, small enough to travel and filter fast. */
export const FILES_MAX = 20000

export const FILES_SH = `
cd "$1" 2>/dev/null || exit 0
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  git -c core.quotePath=false ls-files -co --exclude-standard 2>/dev/null | head -n "$2"
else
  find . -mindepth 1 \\( -type d \\( -name '.*' -o -name node_modules -o -name __pycache__ -o -name target -o -name venv \\) \\) -prune \\
    -o -type f -print 2>/dev/null | sed 's|^\\./||' | head -n "$2"
fi
`

/** FILES_SH's output as a list, each path once. */
export function parseFiles(stdout) {
  return [...new Set(stdout.split('\n').filter(Boolean))]
}
