import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, existsSync, statSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync, crc32 } from 'node:zlib'
import { randomBytes } from 'node:crypto'
import { IMAGE_SH, IMAGE_MAX, imageType, isImagePath } from '../mods/deck-chat/lib/images.js'

/** A real PNG of w×h pixels, noisy so it doesn't compress away. */
function png(w, h) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), data])))
    return Buffer.concat([len, Buffer.from(type), data, crc])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head[8] = 8
  head[9] = 2
  const rows = randomBytes((w * 3 + 1) * h)
  for (let i = 0; i < rows.length; i += w * 3 + 1) rows[i] = 0
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}
const PNG = png(4, 4)

/** A sandbox with stand-ins for the clipboard tools (and `uname`) first on PATH. */
function sandbox(tools = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'deck-chat-img-')))
  const bin = join(root, 'bin')
  mkdirSync(bin)
  for (const [name, body] of Object.entries(tools)) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  writeFileSync(join(root, 'clip.png'), PNG)
  const run = (src, max = IMAGE_MAX) => spawnSync('sh', ['-c', IMAGE_SH, 'deck', src, join(root, 'out', 'img-1'), String(max)], {
    encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}`, CLIP: join(root, 'clip.png') },
  })
  return { root, run }
}

test('a picked or dropped picture is copied beside the chat, keeping its kind; the script prints where', () => {
  const s = sandbox()
  writeFileSync(join(s.root, 'Shot.PNG'), PNG)
  const r = s.run(join(s.root, 'Shot.PNG'))
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout.trim(), join(s.root, 'out', 'img-1.png'))
  assert.deepEqual(readFileSync(r.stdout.trim()), PNG)
})

test('on macOS a picture on the clipboard is read with osascript', () => {
  const s = sandbox({
    uname: 'echo Darwin',
    osascript: 'case "$*" in *furl*) exit 1 ;; *PNGf*) for a; do last=$a; done; cat "$CLIP" > "$last" ;; esac',
  })
  const r = s.run('-')
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(readFileSync(r.stdout.trim()), PNG)
  assert.match(r.stdout, /img-1\.png\n$/)
})

test('on macOS a picture file copied in Finder is taken as that file', () => {
  const s = sandbox({ uname: 'echo Darwin', osascript: 'case "$*" in *furl*) echo "$PHOTO" ;; *) exit 1 ;; esac' })
  const photo = join(s.root, 'photo.jpg')
  writeFileSync(photo, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]))
  const r = spawnSync('sh', ['-c', IMAGE_SH, 'deck', '-', join(s.root, 'out', 'img-1'), String(IMAGE_MAX)], {
    encoding: 'utf8', env: { PATH: `${join(s.root, 'bin')}:${process.env.PATH}`, PHOTO: photo },
  })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout.trim(), join(s.root, 'out', 'img-1.jpg'))
})

test('on Linux the clipboard is read with wl-paste, or xclip without Wayland', () => {
  const wayland = sandbox({ uname: 'echo Linux', 'wl-paste': 'cat "$CLIP"' })
  assert.deepEqual(readFileSync(wayland.run('-').stdout.trim()), PNG)
  const x11 = sandbox({ uname: 'echo Linux', 'wl-paste': 'exit 1', xclip: 'cat "$CLIP"' })
  assert.deepEqual(readFileSync(x11.run('-').stdout.trim()), PNG)
})

test('no picture on the clipboard: exit 3 and nothing left behind', () => {
  const mac = sandbox({ uname: 'echo Darwin', osascript: 'exit 1' })
  const r = mac.run('-')
  assert.equal(r.status, 3)
  assert.ok(!existsSync(join(mac.root, 'out', 'img-1.png')))
  const linux = sandbox({ uname: 'echo Linux', 'wl-paste': 'exit 1', xclip: 'exit 1' })
  assert.equal(linux.run('-').status, 3)
})

const shrinks = ['sips', 'magick', 'convert'].some((t) => spawnSync('sh', ['-c', `command -v ${t}`]).status === 0)

test('a picture over the size limit comes back smaller, as JPEG', { skip: !shrinks && 'no sips or ImageMagick here' }, () => {
  const s = sandbox()
  writeFileSync(join(s.root, 'big.png'), png(1200, 1200))
  assert.ok(statSync(join(s.root, 'big.png')).size > IMAGE_MAX)
  const r = s.run(join(s.root, 'big.png'))
  assert.equal(r.status, 0, r.stderr)
  const out = r.stdout.trim()
  assert.match(out, /\.jpg$/)
  assert.ok(statSync(out).size < IMAGE_MAX, String(statSync(out).size))
  assert.equal(imageType(readFileSync(out)), 'image/jpeg')
  assert.ok(!existsSync(join(s.root, 'out', 'img-1.png')))
})

test('the kind of picture is read from its first bytes', () => {
  assert.equal(imageType(PNG), 'image/png')
  assert.equal(imageType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe1])), 'image/jpeg')
  assert.equal(imageType(new TextEncoder().encode('GIF89a....')), 'image/gif')
  assert.equal(imageType(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp')
  assert.equal(imageType(new TextEncoder().encode('<svg xmlns=')), null)
})

test('pictures are told from other files by their names', () => {
  assert.ok(isImagePath('/a/b/Shot 1.PNG'))
  assert.ok(isImagePath('/a/IMG_0001.heic'))
  assert.ok(!isImagePath('/a/notes.md'))
  assert.ok(!isImagePath('/a/png'))
})
