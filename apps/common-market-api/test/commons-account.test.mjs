import assert from 'node:assert/strict'
import test from 'node:test'
import { createCommonsAccount } from '../src/commons-account.mjs'

test('Commons account linking consumes the PKCE request once and keeps the credential off the browser', async () => {
  const records = new Map()
  const matches = query => {
    const item = records.get(query._id)
    return item?.group === query.group && item.kind === query.kind ? item : null
  }
  const store = { priorProfile: async subject => {
    assert.equal(subject, 'account-1')
    return { commons: { agentId: 'previous-agent', sealed: 'previous-credential' }, interests: ['Compute', 'AI'], cash: 250 }
  }, commonsLinks: {
    create: async item => records.set(item._id, item),
    findOne: query => ({ lean: async () => matches(query) }),
    findOneAndDelete: query => ({ lean: async () => {
      const item = matches(query)
      if (item) records.delete(query._id)
      return item
    } }),
    updateOne: async (query, update) => Object.assign(records.get(query._id), update.$set),
    deleteOne: async query => { if (matches(query)) records.delete(query._id) }
  } }
  const fetcher = async (input, options) => {
    if (input.endsWith('/token')) {
      assert.equal(options.body.get('grant_type'), 'authorization_code')
      assert.equal(options.body.get('resource'), 'commons-platform')
      assert.match(options.body.get('code_verifier'), /^[A-Za-z0-9_-]{43}$/)
      return Response.json({ access_token: 'example.jwt.token', refresh_token: 'refresh-token', expires_in: 900 })
    }
    assert.equal(options.headers.authorization, 'Bearer example.jwt.token')
    return Response.json({ sub: 'account-1', name: 'Account owner', email_verified: true })
  }
  const link = createCommonsAccount({ group: 'test', store, fetcher,
    env: { COMMONS_IDENTITY_CLIENT_ID: 'client', COMMONS_IDENTITY_CLIENT_SECRET: 'secret', COMMONS_ACCOUNT_SECRET: 'x'.repeat(32) },
    fail: (message, statusCode) => { throw Object.assign(new Error(message), { statusCode }) } })
  const start = await link.start('/?tab=home')
  const auth = new URL(start.url)
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256')
  const request = { headers: { cookie: start.cookie.split(';')[0] }, query: { state: auth.searchParams.get('state'), code: 'test-code' } }
  const completed = await link.finish(request)
  assert.match(completed.url, /tab=home&agent=connected$/)
  assert.ok(completed.cookies.every(value => value.includes('HttpOnly') && !value.includes('example.jwt.token')))
  const session = { headers: { cookie: completed.cookies[1].split(';')[0] } }
  assert.equal((await link.profile(session)).id, 'account-1')
  assert.deepEqual((await link.profile(session)).previous, { agent: 'previous-agent', interests: ['ai', 'compute'] })
  assert.equal((await link.profile(session)).agent, null)
  await link.select(session, 'agent-1')
  assert.equal((await link.profile(session)).agent, 'agent-1')
  assert.equal(await link.authorization(session), 'Bearer example.jwt.token')
  assert.match((await link.finish(request)).url, /agent=error$/)
  await link.disconnect(session)
  assert.equal(await link.profile(session), null)
})
