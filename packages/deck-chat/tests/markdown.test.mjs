import { test } from 'node:test'
import assert from 'node:assert/strict'
import { splitMarkdown, fenceLang, plainHtml } from '../mods/deck-chat/lib/markdown.js'

test('an answer splits into its prose and its fenced code blocks', () => {
  const md = 'Fixed it:\n\n```js\n  return exp * 1000 <= clock.now()\n```\n\nThat is all.'
  assert.deepEqual(splitMarkdown(md), [
    { t: 'md', text: 'Fixed it:' },
    { t: 'code', lang: 'js', code: '  return exp * 1000 <= clock.now()', closed: true },
    { t: 'md', text: 'That is all.' },
  ])
})

test('a code block still streaming is open, and holds what came so far', () => {
  assert.deepEqual(splitMarkdown('Here:\n```py\nprint(1)\npri'), [
    { t: 'md', text: 'Here:' },
    { t: 'code', lang: 'py', code: 'print(1)\npri', closed: false },
  ])
  assert.deepEqual(splitMarkdown('```'), [{ t: 'code', lang: '', code: '', closed: false }])
})

test('tildes fence too, a fence closes only with its own kind and length, and inner fences stay code', () => {
  const md = '~~~~md\n```js\nx\n```\n~~~~'
  assert.deepEqual(splitMarkdown(md), [{ t: 'code', lang: 'md', code: '```js\nx\n```', closed: true }])
})

test('a fence in a list item drops the item’s indent from its lines; deeper ones stay in the Markdown', () => {
  assert.deepEqual(splitMarkdown('1. Run:\n   ```sh\n   npm test\n   ```\n2. Done'), [
    { t: 'md', text: '1. Run:' },
    { t: 'code', lang: 'sh', code: 'npm test', closed: true },
    { t: 'md', text: '2. Done' },
  ])
  const deep = '- a\n    ```\n    x\n    ```'
  assert.deepEqual(splitMarkdown(deep), [{ t: 'md', text: deep }])
})

test('text with no fences is one Markdown part; empty text is none', () => {
  assert.deepEqual(splitMarkdown('Just `inline` code.'), [{ t: 'md', text: 'Just `inline` code.' }])
  assert.deepEqual(splitMarkdown(''), [])
})

test('a fence’s language names the editor’s', () => {
  assert.equal(fenceLang('js'), 'js')
  assert.equal(fenceLang('typescript'), 'js')
  assert.equal(fenceLang('tsx title="a.tsx"'), 'js')
  assert.equal(fenceLang('Python'), 'python')
  assert.equal(fenceLang('shell'), 'bash')
  assert.equal(fenceLang('console'), 'bash')
  assert.equal(fenceLang('json'), 'json')
  assert.equal(fenceLang('yml'), 'yaml')
  assert.equal(fenceLang('rust'), 'rust')
  assert.equal(fenceLang(''), 'txt')
})

test('plain text shows as written in a TextView: markup escaped, lines and runs of spaces kept', () => {
  assert.equal(plainHtml('a < b && <i>x</i>'), 'a &lt; b &amp;&amp; &lt;i&gt;x&lt;/i&gt;')
  assert.equal(plainHtml('one\ntwo\n\nthree'), 'one<br>two<br><br>three')
  assert.equal(plainHtml('a   b'), 'a &nbsp;&nbsp;b')
  // Output keeps its columns: spaces at a line's start, and tabs, don't collapse.
  assert.equal(plainHtml('  ✓ a\n\tb'), '&nbsp;&nbsp;✓ a<br>&nbsp;&nbsp;&nbsp;&nbsp;b')
  assert.equal(plainHtml('"q" \'s\''), '&quot;q&quot; &#39;s&#39;')
  assert.equal(plainHtml(''), '')
})
