// Copying a file or folder from another machine to this computer's Downloads, through
// `hc exec --on` (it prints exactly what the program wrote, bytes included).

/**
 * sh -c DOWNLOAD_SH deck <machine> <path> <1: folder, 0: file> <downloads folder>
 * Prints where it landed: the name, or "name (1).ext" and so on when that's taken.
 * A failed copy leaves nothing behind and exits non-zero with the reason on stderr.
 */
export const DOWNLOAD_SH = [
  'm=$1 src=$2 isdir=$3 dest=$4',
  'name=$(basename "$src")',
  'mkdir -p "$dest" || exit 1',
  'stem=$name ext=',
  'if [ "$isdir" != 1 ]; then',
  '  case $name in',
  '    ?*.*) stem=${name%.*} ext=.${name##*.} ;;',
  '  esac',
  'fi',
  'target=$dest/$name n=1',
  'while [ -e "$target" ]; do target="$dest/$stem ($n)$ext"; n=$((n+1)); done',
  'tmp=$(mktemp "$dest/.deck-download.XXXXXX") || exit 1',
  "trap 'rm -f \"$tmp\"' EXIT",
  'if [ "$isdir" = 1 ]; then',
  '  hc exec --on "$m" --timeout 600 -- tar -C "$src" -cf - . > "$tmp" || exit 1',
  '  mkdir "$target" && tar -C "$target" -xf "$tmp" || { rm -rf "$target"; exit 1; }',
  'else',
  '  hc exec --on "$m" --timeout 600 -- cat "$src" > "$tmp" || exit 1',
  '  mv "$tmp" "$target" || exit 1',
  'fi',
  "printf '%s\\n' \"$target\"",
].join('\n')
