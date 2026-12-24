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
// JPEG at most 2000 px a side with sips or ImageMagick when there is one. The same tools make
// <dest>-thumb.jpg for other panes. Prints the copy's path.
// Exit 3: no picture on the clipboard; 4: the file couldn't be copied.

/** The API takes a picture up to 5 MB of base64, which this many bytes become. */
export const IMAGE_MAX = 3_750_000

const IMAGE_NAME = /\.(png|jpe?g|gif|webp|heic|heif|tiff?|bmp)$/i
export const isImagePath = (path) => IMAGE_NAME.test(path)

/** AppKit can ask which types are available without fetching the image. Prefer a Finder file
 * over its icon. Fetch the chosen representation once and write PNG data directly to disk. */
export const MAC_PASTE = `
ObjC.import("AppKit")
function picture(board, dest) {
  const types = ["public.png", "public.tiff", "public.jpeg"]
  let kind = ObjC.unwrap(board.availableTypeFromArray(["public.file-url", ...types]))
  if (kind === "public.file-url") {
    const url = $.NSURL.URLWithString(board.stringForType(kind))
    const path = url.isFileURL && ObjC.unwrap(url.path)
    if (path && ${IMAGE_NAME}.test(path) && $.NSFileManager.defaultManager.fileExistsAtPath(path)) return path
    kind = ObjC.unwrap(board.availableTypeFromArray(types))
  }
  if (kind) {
    const data = board.dataForType(kind)
    const png = kind === "public.png" ? data
      : $.NSBitmapImageRep.imageRepWithData(data).representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $.NSDictionary.dictionary)
    png.writeToFileAtomically(dest, true)
  }
  return ""
}
`

export const IMAGE_SH = `
src=$1 dest=$2 max=$3
umask 077
mkdir -p "$(dirname "$dest")" || exit 4
if [ "$src" = - ]; then
  out="$dest.png"
  if [ "$(uname -s)" = Darwin ]; then
    f=$(osascript -l JavaScript -e '${MAC_PASTE}
      function run(argv) { return picture($.NSPasteboard.generalPasteboard, argv[0]) }' "$out" 2>/dev/null)
    if [ -n "$f" ] && [ -f "$f" ]; then src=$f; fi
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
thumb="$dest-thumb.jpg"
if command -v sips >/dev/null 2>&1; then
  sips -s format jpeg -s formatOptions 65 -Z 144 "$out" --out "$thumb" >/dev/null 2>&1
elif command -v magick >/dev/null 2>&1; then
  magick "$out[0]" -auto-orient -thumbnail '144x144>' -strip -interlace none -quality 65 "$thumb" 2>/dev/null
elif command -v convert >/dev/null 2>&1; then
  convert "$out[0]" -auto-orient -thumbnail '144x144>' -strip -interlace none -quality 65 "$thumb" 2>/dev/null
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
