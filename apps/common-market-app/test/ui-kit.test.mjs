import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import test from 'node:test'
import { icons } from '../public/icons.js'

const assets = new URL('../public/', import.meta.url)
const pages = new URL('../app/', import.meta.url)

async function sources() {
  const browser = (await readdir(assets)).filter(name => name.endsWith('.js') && name !== 'icons.js')
  const markup = (await readdir(pages, { recursive: true })).filter(name => name.endsWith('.jsx'))
  return Promise.all([...browser.map(name => [assets, name]), ...markup.map(name => [pages, name])]
    .map(async ([root, name]) => ({ name, text: await readFile(new URL(name, root), 'utf8') })))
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
    for (const icon of iconNames(text, name.endsWith('.jsx'))) if (!icons[icon]) missing.push(name + ': ' + icon)
  }
  assert.deepEqual(missing, [], 'Run pnpm build:assets or fix the icon name')
})

test('the interface source loads no inline styles or offsite assets', async () => {
  for (const { name, text } of await sources()) {
    if (!name.endsWith('.jsx')) continue
    assert.doesNotMatch(text, /\sstyle=/)
    assert.doesNotMatch(text, /<script(?![^>]*\ssrc=)[^>]*>/i)
    assert.doesNotMatch(text, /(?:\bsrc="|<link[^>]+\bhref=")https?:/)
  }
  const css = await readFile(new URL('market.css', assets), 'utf8')
  assert.doesNotMatch(css, /url\((?!["']?\/)/, 'Styles may only load files from this site')
})
