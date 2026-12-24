import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, existsSync, statSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync, crc32 } from 'node:zlib'
import { randomBytes } from 'node:crypto'
import * as fs from 'node:fs/promises'
import { IMAGE_SH, IMAGE_MAX, imageType, isImagePath, MAC_PASTE } from '../mods/deck-chat/lib/images.js'
import { cachePreview, jpegPreview } from '../mods/deck-chat/lib/previews.js'
import { userEcho } from '../mods/deck-chat/lib/adapterkit.js'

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

test('on macOS a picture on the clipboard is read with one osascript call', () => {
  const s = sandbox({
    uname: 'echo Darwin',
    osascript: 'echo read >> "$CLIP.log"; case "$*" in *furl*) exit 1 ;; *) for a; do last=$a; done; cat "$CLIP" > "$last" ;; esac',
  })
  const r = s.run('-')
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(readFileSync(r.stdout.trim()), PNG)
  assert.equal(readFileSync(join(s.root, 'clip.png.log'), 'utf8'), 'read\n')
  assert.match(r.stdout, /img-1\.png\n$/)
})

test('on macOS a picture file copied in Finder is taken as that file', () => {
  const s = sandbox({ uname: 'echo Darwin', osascript: 'echo "$PHOTO"' })
  const photo = join(s.root, 'photo.jpg')
  writeFileSync(photo, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]))
  const r = spawnSync('sh', ['-c', IMAGE_SH, 'deck', '-', join(s.root, 'out', 'img-1'), String(IMAGE_MAX)], {
    encoding: 'utf8', env: { PATH: `${join(s.root, 'bin')}:${process.env.PATH}`, PHOTO: photo },
  })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout.trim(), join(s.root, 'out', 'img-1.jpg'))
})

test('AppKit picks a Finder image ahead of PNG and falls back for non-image files without probing image bytes twice', { skip: process.platform !== 'darwin' }, () => {
  const { root } = sandbox()
  const file = join(root, 'clip.png')
  const out = join(root, 'paste.png')
  const read = (path) => execFileSync('osascript', ['-l', 'JavaScript', '-e', `
    ${MAC_PASTE}
    function run([path, file, dest]) {
      const reads = []
      const board = {
        availableTypeFromArray: (types) => $(types.find(t => t === "public.png" || t === "public.file-url" && path)),
        stringForType: t => $.NSURL.fileURLWithPath(path).absoluteString,
        dataForType: t => { reads.push(t); return $.NSData.dataWithContentsOfFile(file) },
      }
      return JSON.stringify([picture(board, dest), reads])
    }
  `, path, file, out], { encoding: 'utf8' })
  assert.deepEqual(JSON.parse(read(file)), [file, []])
  assert.deepEqual(JSON.parse(read('')), ['', ['public.png']])
  assert.deepEqual(readFileSync(out), PNG)
  assert.deepEqual(JSON.parse(read(join(root, 'notes.txt'))), ['', ['public.png']])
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

test('two distinct picture previews replay on a new peer, in order, without source paths or JPEG metadata', { skip: !shrinks }, async () => {
  const pictures = [200, 350].map((width) => {
    const { root, run } = sandbox()
    const file = join(root, 'source.png')
    writeFileSync(file, png(width, 200))
    assert.equal(run(file).status, 0)
    const jpeg = readFileSync(join(root, 'out', 'img-1-thumb.jpg'))
    const tag = Buffer.from([0xff, 0xe1, 0, 5, 71, 80, 83])
    const tagged = Buffer.concat([jpeg.subarray(0, 2), tag, jpeg.subarray(2)])
    const preview = jpegPreview(tagged)
    assert.ok(preview && !Buffer.from(preview, 'base64').includes(tag))
    return { mediaType: 'image/png', ref: file, data: readFileSync(file).toString('base64'), preview }
  })
  const event = userEcho('you-1', { text: '两张图', images: pictures })
  assert.deepEqual(event.images, pictures.map(({ mediaType, preview }) => ({ mediaType, preview })))
  assert.notEqual(event.images[0].preview, event.images[1].preview)
  const peer = sandbox().root
  for (const p of JSON.parse(JSON.stringify(event)).images) {
    const ref = await cachePreview(p, 'c-test', peer, fs)
    assert.match(ref, /^data\/deck-chat\/images\/c-test\/[^/]+\.jpg$/)
    assert.deepEqual(readFileSync(join(peer, ref)), Buffer.from(p.preview, 'base64'))
    assert.equal(await cachePreview(p, 'c-test', peer, fs), ref)
    if (process.platform === 'darwin') {
      const size = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', join(peer, ref)], { encoding: 'utf8' })
      assert.match(size, /pixelWidth: 144\b/)
    }
  }
  const forged = Buffer.from(event.images[0].preview, 'base64')
  const frame = forged.indexOf(Buffer.from([0xff, 0xc0]))
  forged.writeUInt16BE(30000, frame + 5)
  assert.equal(jpegPreview(forged), undefined)
  assert.equal(await cachePreview(event.images[0], '../outside', peer, fs), null)
})

test('an older chat can show its own cached pictures, never a path outside its cache', async () => {
  const home = sandbox().root
  const local = { ...fs, exists: existsSync }
  const ref = 'data/deck-chat/images/c-test/photo.png'
  mkdirSync(join(home, 'data/deck-chat/images/c-test'), { recursive: true })
  writeFileSync(join(home, ref), PNG)
  assert.equal(await cachePreview({ ref }, 'c-test', home, local), ref)
  for (const invalid of [ref, '/private/a.png', '../../photo.png', ref.replace('photo', '../photo'), '']) {
    assert.equal(await cachePreview({ ref: invalid }, 'c-other', home, local), null)
  }
  assert.equal(await cachePreview({ ref: ref.replace('photo', 'gone') }, 'c-test', home, local), null)
})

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
  const preview = readFileSync(join(s.root, 'out', 'img-1-thumb.jpg'))
  assert.equal(imageType(preview), 'image/jpeg')
  assert.ok(preview.byteLength < 32 * 1024)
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
