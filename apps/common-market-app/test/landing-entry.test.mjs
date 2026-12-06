import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const origin = 'https://common-market.example'
const source = await readFile(new URL('../public/landing-entry.js', import.meta.url), 'utf8')

async function open(path, sessions = {}) {
  const requests = []
  const redirects = []
  runInNewContext(source, {
    URL,
    location: { href: origin + path, replace: url => redirects.push(url.href) },
    async fetch(api) {
      requests.push(api)
      return { ok: true, json: async () => sessions[api] }
    }
  })
  await setImmediate()
  return { requests, redirects }
}

test('existing invite and account callback links keep their query when entering the town', async () => {
  for (const search of ['?invite=neighbour', '?room=collective&access=signed%2Btoken', '?orgInvite=co-owner',
    '?near=residence-1&host=Neighbour', '?agent=connected&tab=collectives&room=collective']) {
    assert.deepEqual(await open('/' + search), { requests: [], redirects: [origin + '/town' + search] })
  }
})

test('either signed-in session opens the town from the home page', async () => {
  for (const session of [{ '/api/session': { wallet: 'signed-wallet' } },
    { '/api/commons/account': { account: { verified: true } } }]) {
    const result = await open('/', session)
    assert.deepEqual(result.redirects, [origin + '/town'])
  }
})

test('visitors can read the home page and follow its section links', async () => {
  assert.deepEqual((await open('/?utm_source=launch')).redirects, [])
  assert.deepEqual(await open('/#how-it-works', { '/api/session': { wallet: 'signed-wallet' } }),
    { requests: [], redirects: [] })
})
