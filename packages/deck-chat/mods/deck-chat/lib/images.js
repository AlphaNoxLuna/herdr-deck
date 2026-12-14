// Pictures for the agent: pasted from the clipboard, dropped on the chat, or picked with the paperclip.
// IMAGE_SH runs on this computer (where the window and its clipboard are) and copies the picture under
// Herdr's folder, where `image()` can draw it as a thumbnail; the pane then reads it and sends it as
// an image block, so a remote agent needs no copy of its own. POSIX sh for macOS and Linux:
//
//   sh -c IMAGE_SH deck <file | -> <dest> <max bytes>
//
// `-` reads the clipboard: on macOS a picture file copied in Finder, else the clipboard's picture
// as PNG (osascript); on Linux wl-paste, or xclip without Wayland. The copy is `<dest>.<kind>`;
// a picture over `max` bytes, or in a kind the API doesn't take (HEIC, TIFF, BMP), is redrawn as
// JPEG at most 2000 px a side with sips or ImageMagick when there is one. Prints the copy's path.
// Exit 3: no picture on the clipboard; 4: the file couldn't be copied.

/** The API takes a picture up to 5 MB of base64, which this many bytes become. */
export const IMAGE_MAX = 3_750_000

export const IMAGE_SH = `
src=$1 dest=$2 max=$3
mkdir -p "$(dirname "$dest")" || exit 4
pick() { case "$1" in *.[pP][nN][gG]|*.[jJ][pP][gG]|*.[jJ][pP][eE][gG]|*.[gG][iI][fF]|*.[wW][eE][bB][pP]|*.[hH][eE][iI][cC]|*.[hH][eE][iI][fF]|*.[tT][iI][fF]|*.[tT][iI][fF][fF]|*.[bB][mM][pP]) return 0 ;; esac; return 1; }
if [ "$src" = - ]; then
  out="$dest.png"
  if [ "$(uname -s)" = Darwin ]; then
    f=$(osascript -e 'POSIX path of (the clipboard as «class furl»)' 2>/dev/null)
    if [ -n "$f" ] && [ -f "$f" ] && pick "$f"; then
      src=$f
    else
      osascript -e 'on run argv' -e 'set f to open for access (POSIX file (item 1 of argv)) with write permission' \\
        -e 'try' -e 'write (the clipboard as «class PNGf») to f' -e 'on error m' -e 'close access f' -e 'error m' -e 'end try' \\
        -e 'close access f' -e 'end run' "$out" >/dev/null 2>&1
    fi
  else
    { wl-paste --no-newline --type image/png 2>/dev/null || xclip -selection clipboard -t image/png -o 2>/dev/null; } > "$out"
  fi
fi
if [ "$src" != - ]; then
  ext=$(printf %s "\${src##*.}" | tr 'A-Z' 'a-z')
  out="$dest.$ext"
  cp "$src" "$out" 2>/dev/null || exit 4
fi
if [ ! -s "$out" ]; then
  rm -f "$out"
  exit 3
fi
case "$out" in *.png|*.jpg|*.jpeg|*.gif|*.webp) [ "$(wc -c < "$out")" -gt "$max" ] && redo=1 ;; *) redo=1 ;; esac
if [ -n "$redo" ]; then
  small="$dest-small.jpg"
  if command -v sips >/dev/null 2>&1; then
    # -Z also enlarges, so only a picture over 2000 px gets it.
    side=$(sips -g pixelWidth -g pixelHeight "$out" 2>/dev/null | awk '/pixel(Width|Height)/ { if ($2 > m) m = $2 } END { print m + 0 }')
    fit=
    [ "$side" -gt 2000 ] && fit='-Z 2000'
    sips -s format jpeg -s formatOptions 80 $fit "$out" --out "$small" >/dev/null 2>&1
  elif command -v magick >/dev/null 2>&1; then
    magick "$out" -resize '2000x2000>' -quality 80 "$small" 2>/dev/null
  elif command -v convert >/dev/null 2>&1; then
    convert "$out" -resize '2000x2000>' -quality 80 "$small" 2>/dev/null
  fi
  if [ -s "$small" ]; then
    rm -f "$out"
    out=$small
  fi
fi
printf '%s\\n' "$out"
`

/** The picture's media type from its first bytes, for the kinds the API takes; null for others. */
export function imageType(bytes) {
  const b = (i) => bytes[i]
  const text = (i, s) => [...s].every((c, k) => b(i + k) === c.charCodeAt(0))
  if (b(0) === 0x89 && text(1, 'PNG')) return 'image/png'
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return 'image/jpeg'
  if (text(0, 'GIF8')) return 'image/gif'
  if (text(0, 'RIFF') && text(8, 'WEBP')) return 'image/webp'
  return null
}

/** Whether a file's name says it's a picture IMAGE_SH takes. */
export const isImagePath = (path) => /\.(png|jpe?g|gif|webp|heic|heif|tiff?|bmp)$/i.test(path)
