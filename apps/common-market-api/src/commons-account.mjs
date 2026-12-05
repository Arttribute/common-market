import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { withMarketLock } from './automation.mjs'
import { normalizeInterests } from '@common-market/core/interests.js'

const maxAge = 7 * 86400
const scopes = 'openid profile email offline_access agents:read agents:run agents:write'
const stateCookie = 'cm_commons_state'
const sessionCookie = 'cm_commons_account'
const hash = token => createHash('sha256').update(token).digest('base64url')
const random = () => randomBytes(32).toString('base64url')
const cookie = (name, value, age, path = '/api') => [name + '=' + value, 'Path=' + path,
  'HttpOnly', 'Secure', 'SameSite=Lax', 'Max-Age=' + age].join('; ')
const cookieValue = (request, name) => (request.headers.cookie ?? '').match(new RegExp('(?:^|;\\s*)' + name + '=([A-Za-z0-9_-]{43})(?=;|$)'))?.[1]

export function createCommonsAccount({ env, store, group, fail, fetcher = fetch }) {
  const issuer = (env.COMMONS_IDENTITY_ISSUER || 'https://auth.agentcommons.io/api/auth').replace(/\/$/, '')
  const origin = new URL(env.COMMON_MARKET_ORIGIN || 'https://common-market.vercel.app').origin
  const client = env.COMMONS_IDENTITY_CLIENT_ID
  const secret = env.COMMONS_IDENTITY_CLIENT_SECRET
  const configured = Boolean(client && secret && env.COMMONS_ACCOUNT_SECRET?.length >= 32)
  const key = configured ? createHash('sha256').update(env.COMMONS_ACCOUNT_SECRET).digest() : null
  const callback = origin + '/api/commons/callback'
  const statePath = '/api/commons/callback'

  function seal(value) {
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, nonce)
    const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
    return Buffer.concat([nonce, cipher.getAuthTag(), data]).toString('base64url')
  }

  function unseal(value) {
    const data = Buffer.from(value, 'base64url')
    const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
    cipher.setAuthTag(data.subarray(12, 28))
    return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8'))
  }

  async function exchange(parameters) {
    const response = await fetcher(issuer + '/oauth2/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...parameters, client_id: client, client_secret: secret, resource: 'commons-platform' }),
      redirect: 'error', signal: AbortSignal.timeout(10000)
    })
    if (!response.ok) fail('Agent Commons sign-in is unavailable or expired.', 401)
    const result = await response.json()
    if (typeof result.access_token !== 'string' || !Number.isFinite(Number(result.expires_in))) fail('Agent Commons returned an invalid sign-in.', 502)
    return result
  }

  async function start(returnTo) {
    if (!configured) fail('Agent Commons account linking is being configured.', 503)
    const next = new URL(typeof returnTo === 'string' ? returnTo : '/', origin)
    const returnPath = next.origin === origin && next.pathname === '/' ? '/' + next.search : '/'
    const state = random()
    const verifier = random()
    await store.commonsLinks.create({ _id: hash(state), group, kind: 'state',
      payload: seal({ verifier, returnPath }), expires: new Date(Date.now() + 600000) })
    const url = new URL(issuer + '/oauth2/authorize')
    url.search = new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: callback,
      scope: scopes, resource: 'commons-platform', state, code_challenge: hash(verifier), code_challenge_method: 'S256' })
    return { url: url.href, cookie: cookie(stateCookie, state, 600, statePath) }
  }

  async function finish(request) {
    const expiredState = cookie(stateCookie, '', 0, statePath)
    if (!configured) return { url: origin + '/?agent=error', cookies: [expiredState] }
    const state = cookieValue(request, stateCookie)
    if (!state || request.query.state !== state) return { url: origin + '/?agent=error', cookies: [expiredState] }
    const record = await store.commonsLinks.findOneAndDelete({ _id: hash(state), group, kind: 'state', expires: { $gt: new Date() } }).lean()
    if (!record) return { url: origin + '/?agent=error', cookies: [expiredState] }
    const { verifier, returnPath } = unseal(record.payload)
    const next = new URL(returnPath, origin)
    try {
      if (request.query.error || typeof request.query.code !== 'string') throw new Error('Account sign-in was cancelled.')
      const token = await exchange({ grant_type: 'authorization_code', code: request.query.code, redirect_uri: callback, code_verifier: verifier })
      const response = await fetcher(issuer + '/oauth2/userinfo', { headers: { authorization: 'Bearer ' + token.access_token },
        redirect: 'error', signal: AbortSignal.timeout(10000) })
      if (!response.ok) throw new Error('Agent Commons could not verify the account.')
      const user = await response.json()
      if (typeof user.sub !== 'string' || !user.sub) throw new Error('No verified Agent Commons account was returned.')
      const verified = user.email_verified === true
      const profile = verified && store.priorProfile ? await store.priorProfile(user.sub).catch(() => null) : null
      let previous
      if (profile) {
        let interests = []
        try { interests = normalizeInterests(profile.interests ?? []) } catch { /* The prior editor accepted longer labels. */ }
        previous = { agent: typeof profile.commons?.agentId === 'string' ? profile.commons.agentId : null, interests }
      }
      const existing = cookieValue(request, sessionCookie)
      const session = random()
      await store.commonsLinks.create({ _id: hash(session), group, kind: 'account', expires: new Date(Date.now() + maxAge * 1000),
        payload: seal({ id: user.sub, name: user.name || 'Agent Commons account', verified, ...(previous && { previous }),
          token: token.access_token, refresh: token.refresh_token, tokenExpires: Date.now() + Number(token.expires_in) * 1000 }) })
      if (existing) await store.commonsLinks.deleteOne({ _id: hash(existing), group, kind: 'account' })
      next.searchParams.set('agent', 'connected')
      return { url: next.href, cookies: [expiredState, cookie(sessionCookie, session, maxAge)] }
    } catch {
      next.searchParams.set('agent', 'error')
      return { url: next.href, cookies: [expiredState] }
    }
  }

  async function current(request) {
    const token = cookieValue(request, sessionCookie)
    if (!configured || !token) return null
    const record = await store.commonsLinks.findOne({ _id: hash(token), group, kind: 'account', expires: { $gt: new Date() } }).lean()
    if (!record) return null
    try { return { record, account: unseal(record.payload) } } catch { return null }
  }

  async function profile(request) {
    const source = await current(request)
    return source ? { id: source.account.id, name: source.account.name, verified: source.account.verified, agent: source.record.agent ?? null,
      ...(source.account.previous && { previous: source.account.previous }) } : null
  }

  async function authorization(request) {
    const source = await current(request)
    if (!source) fail('Connect your Agent Commons account.', 401)
    return authorizationFor(source.record._id)
  }

  async function authorizationFor(id) {
    async function load() {
      const record = await store.commonsLinks.findOne({ _id: id, group, kind: 'account', expires: { $gt: new Date() } }).lean()
      if (!record) fail('Reconnect your Agent Commons account.', 401)
      return { record, account: unseal(record.payload) }
    }
    let source = await load()
    if (source.account.tokenExpires > Date.now() + 60000) return 'Bearer ' + source.account.token
    return withMarketLock(store, 'commons-account:' + id, 'This account is refreshing. Try again shortly.', async () => {
      source = await load()
      if (source.account.tokenExpires > Date.now() + 60000) return 'Bearer ' + source.account.token
      if (!source.account.refresh) fail('Reconnect your Agent Commons account.', 401)
      const next = await exchange({ grant_type: 'refresh_token', refresh_token: source.account.refresh })
      await store.commonsLinks.updateOne({ _id: id, group }, { $set: { payload: seal({ ...source.account,
        token: next.access_token, refresh: next.refresh_token ?? source.account.refresh,
        tokenExpires: Date.now() + Number(next.expires_in) * 1000 }) } })
      return 'Bearer ' + next.access_token
    })
  }

  async function delegate(request) {
    const source = await current(request)
    if (!source?.account.verified) fail('Connect a verified Agent Commons account.', 401)
    return { id: source.account.id, name: source.account.name, agent: source.record.agent, link: source.record._id }
  }

  async function select(request, agent) {
    const source = await current(request)
    if (!source) fail('Connect your Agent Commons account.', 401)
    await store.commonsLinks.updateOne({ _id: source.record._id, group }, { $set: { agent } })
  }

  async function disconnect(request) {
    const token = cookieValue(request, sessionCookie)
    if (token) await store.commonsLinks.deleteOne({ _id: hash(token), group, kind: 'account' })
    return cookie(sessionCookie, '', 0)
  }

  return { configured, start, finish, profile, authorization, authorizationFor, delegate, select, disconnect }
}
