import { Buffer } from 'buffer'
import { createHash } from 'crypto'

const MAX_BYTES = 24 * 1024

/** The converters produce baseline JPEG. Keep one bounded frame, its tables and the scan.
 * Drop comments and all APP segments, including EXIF, embedded pictures and GPS coordinates. */
export function jpegPreview(bytes) {
  if (!bytes || bytes[0] !== 0xff || bytes[1] !== 0xd8) return
  const word = (i) => bytes[i] * 256 + bytes[i + 1]
  const clean = [0xff, 0xd8]
  let frame = false
  for (let i = 2; i + 4 <= bytes.length;) {
    if (bytes[i] !== 0xff) return
    const marker = bytes[i + 1]
    const end = i + 2 + word(i + 2)
    if (end < i + 4 || end > bytes.length) return
    if (marker === 0xfe || (marker >= 0xe0 && marker <= 0xef)) {
      i = end
      continue
    }
    if (marker === 0xc0) {
      if (frame || end < i + 11 || ![word(i + 5), word(i + 7)].every((n) => n > 0 && n <= 144)) return
      frame = true
    } else if (marker === 0xda) {
      if (!frame || clean.length + bytes.length - i > MAX_BYTES || word(bytes.length - 2) !== 0xffd9) return
      for (let j = end; j < bytes.length - 2; j++) {
        if (bytes[j] !== 0xff) continue
        const next = bytes[++j]
        if (next !== 0 && (next < 0xd0 || next > 0xd7)) return
      }
      for (; i < bytes.length; i++) clean.push(bytes[i])
      return Buffer.from(clean).toString('base64')
    } else if (![0xc4, 0xdb, 0xdd].includes(marker)) return
    if (clean.length + end - i > MAX_BYTES) return
    for (; i < end; i++) clean.push(bytes[i])
  }
}

/** Only canonical, metadata-free thumbnails are allowed across the wire. */
export function previewBytes(preview) {
  if (typeof preview !== 'string' || !preview || preview.length > MAX_BYTES * 4 / 3) return null
  try {
    const bytes = Buffer.from(preview, 'base64')
    if (jpegPreview(bytes) === preview) return bytes
  } catch {}
  return null
}

/** The peer supplies pixels, never a write path. Older bridges can only name an existing file
 * inside this chat's picture folder. */
export async function cachePreview({ ref, preview }, chat, home, fs) {
  if (typeof chat !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(chat)) return null
  const dir = `data/deck-chat/images/${chat}/`
  const bytes = previewBytes(preview)
  if (!bytes) {
    if (typeof ref !== 'string' || !ref.startsWith(dir) || !/^[\w-]+\.(png|jpe?g|gif|webp)$/i.test(ref.slice(dir.length))) return null
    return await fs.exists(`${home}/${ref}`) ? ref : null
  }
  const path = dir + createHash('sha256').update(bytes).digest('hex') + '.jpg'
  await fs.mkdir(home + '/' + dir, { recursive: true })
  await fs.writeFile(home + '/' + path, bytes)
  return path
}
