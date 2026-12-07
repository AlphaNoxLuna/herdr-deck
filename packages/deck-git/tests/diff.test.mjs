import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseDiff, pairRows } from '../mods/deck-git/lib/diff.js'

const DIFF = `diff --git a/src/a.ts b/src/a.ts
index 1..2 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -10,3 +10,4 @@ function x() {
 keep
-old
+new
+added
 tail
`

test('parses files, hunks and line numbers', () => {
  const [f] = parseDiff(DIFF)
  assert.equal(f.to, 'src/a.ts')
  assert.equal(f.hunks.length, 1)
  const lines = f.hunks[0].lines
  assert.deepEqual(lines.map((l) => l.t), ['ctx', 'del', 'add', 'add', 'ctx'])
  assert.deepEqual(lines.map((l) => [l.o ?? null, l.n ?? null]), [[10, 10], [11, null], [null, 11], [null, 12], [12, 13]])
  assert.equal(f.add, 2)
  assert.equal(f.del, 1)
})

test('pairs deletions with additions for the split view', () => {
  const [f] = parseDiff(DIFF)
  const rows = pairRows(f.hunks[0])
  assert.equal(rows.length, 4)
  assert.equal(rows[1][0].s, 'old')
  assert.equal(rows[1][1].s, 'new')
  assert.equal(rows[2][0], null)
  assert.equal(rows[2][1].s, 'added')
})

test('marks binary and new files', () => {
  const [f] = parseDiff('diff --git a/x.png b/x.png\nnew file mode 100644\nBinary files /dev/null and b/x.png differ\n')
  assert.equal(f.binary, true)
  assert.deepEqual(f.note, ['new file mode 100644'])
})

test('empty input gives no files', () => {
  assert.deepEqual(parseDiff(''), [])
})
