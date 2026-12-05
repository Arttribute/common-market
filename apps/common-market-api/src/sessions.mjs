import { createHash, randomBytes } from 'node:crypto'
import { sessionMessage } from '@common-market/core/session.js'

const cookieName = 'cm_session'
const lifetime = 12 * 60 * 60
const digest = value => createHash('sha256').update(value).digest('hex')

export function createSessions({ store, group, chain, verify, fail }) {
  const tokenFrom = request => (request.headers.cookie || '').match(/(?:^|;\s*)cm_session=([A-Za-z0-9_-]{43})(?=;|$)/)?.[1]
  const cookie = (token, age) => [cookieName + '=' + token, 'Path=/api', 'HttpOnly', 'Secure', 'SameSite=Strict', 'Max-Age=' + age].join('; ')

  async function walletProof(id) {
    if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) return null
    const session = await store.sessions.findOne({ _id: id, group, expires: { $gt: new Date() } }, { wallet: 1 }).lean()
    return session?.wallet ? { id, wallet: session.wallet } : null
  }

  async function proof(request) {
    const token = tokenFrom(request)
    return token ? walletProof(digest(token)) : null
  }

  async function current(request) {
    return (await proof(request))?.wallet ?? null
  }

  async function signIn(wallet, { signedAt, nonce, signature }) {
    if (typeof nonce !== 'string' || !/^[A-Za-z0-9-]{32,64}$/.test(nonce)) fail('Generate a fresh sign-in request.', 400)
    const message = sessionMessage({ wallet, chain, scope: group, signedAt, nonce })
    await verify(wallet, signature, signedAt, message)
    const token = randomBytes(32).toString('base64url')
    try {
      await store.sessions.create({ _id: digest(token), group, wallet, nonce, expires: new Date(Date.now() + lifetime * 1000) })
    } catch (error) {
      if (error.code !== 11000) throw error
      fail('This sign-in was already used. Sign a fresh request.', 409)
    }
    return cookie(token, lifetime)
  }

  async function logout(request) {
    const token = tokenFrom(request)
    // Keep the nonce until expiry so signing out cannot make a signature reusable.
    if (token) await store.sessions.updateOne({ _id: digest(token), group }, { $unset: { wallet: 1 } })
    return cookie('', 0)
  }

  return { current, proof, walletProof, signIn, logout }
}
