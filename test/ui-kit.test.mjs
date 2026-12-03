import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import test from 'node:test'
import { icons } from '../public/icons.js'

const root = new URL('../public/', import.meta.url)

async function sources() {
  const names = (await readdir(root)).filter(name => /\.(js|html)$/.test(name) && name !== 'icons.js')
  return Promise.all(names.map(async name => ({ name, text: await readFile(new URL(name, root), 'utf8') })))
}

// Every quoted name inside an icon expression, such as icon('x'), icon: a ? 'x' : 'y' or data-icon="x".
function iconNames(text, markup) {
  const found = new Set()
  // Quoted names compared with === or !== are conditions, not icons.
  const quoted = expression => [...expression.matchAll(/(?<![!=]==\s*)'([a-z0-9-]+)'/g)].map(match => match[1])
  for (const match of text.matchAll(/\bicon\(([^,)]+)/g)) quoted(match[1]).forEach(name => found.add(name))
  for (const match of text.matchAll(/\bicon:\s*([^,}\n]+)/g)) quoted(match[1]).forEach(name => found.add(name))
  for (const match of text.matchAll(/\b(?:iconButton|lead)\([^,()]+,\s*([^,)]+)/g)) quoted(match[1]).forEach(name => found.add(name))
  if (markup) for (const match of text.matchAll(/data-icon="([a-z0-9-]+)"/g)) found.add(match[1])
  return found
}

test('every icon the interface draws is bundled', async () => {
  const missing = []
  for (const { name, text } of await sources()) {
    for (const icon of iconNames(text, name.endsWith('.html'))) if (!icons[icon]) missing.push(name + ': ' + icon)
  }
  assert.deepEqual(missing, [], 'Run npm run build:ui, or fix the icon name')
})

test('the page loads no inline styles or remote assets the content policy would block', async () => {
  const page = await readFile(new URL('index.html', root), 'utf8')
  assert.doesNotMatch(page, /\sstyle="/)
  assert.doesNotMatch(page, /<script(?![^>]*\ssrc=)[^>]*>/)
  assert.doesNotMatch(page, /(?:src|href)="https?:/)
  const css = await readFile(new URL('market.css', root), 'utf8')
  assert.doesNotMatch(css, /url\((?!["']?\/)/, 'Styles may only load files from this site')
})
