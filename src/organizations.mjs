import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { withMarketLock } from './automation.mjs'
import { invitationRules } from './invitations.mjs'

const idPattern = /^[a-f0-9-]{36}$/
const digest = token => createHash('sha256').update(token).digest('hex')

export function createOrganizations({ group, store, fail }) {
  const signIn = wallet => {
    if (!wallet) fail('Sign in with your wallet to continue.', 401)
    return wallet.toLowerCase()
  }
  function text(value, label, min, max) {
    const clean = typeof value === 'string' ? value.trim() : ''
    if (clean.length < min || clean.length > max) fail(label + ' needs ' + min + ' to ' + max + ' characters.', 400)
    return clean
  }
  const view = org => ({ id: org._id, name: org.name, about: org.about, owners: org.owners, services: org.services })
  async function owned(id, wallet) {
    const owner = signIn(wallet)
    if (typeof id !== 'string' || !idPattern.test(id)) fail('Organization unavailable.', 404)
    const org = await store.organizations.findOne({ _id: id, group, owners: owner }).lean()
    if (!org) fail('Organization unavailable for this wallet.', 404)
    return org
  }
  async function list(wallet) {
    const [mine, listed] = await Promise.all([
      wallet ? store.organizations.find({ group, owners: wallet.toLowerCase() }).sort({ createdAt: -1 }).lean() : [],
      store.organizations.find({ group, 'services.published': true }, { name: 1, about: 1, services: 1 })
        .sort({ createdAt: -1 }).limit(60).lean()
    ])
    const affiliations = mine.length ? await store.memberships.find({ organization: { $in: mine.map(org => org._id) },
      status: { $in: ['pending', 'active'] } }, { organization: 1, communityId: 1, status: 1, storefrontGate: 1 }).lean() : []
    const rooms = affiliations.length ? await store.communities.find({ group, _id: { $in: affiliations.map(item => item.communityId) } },
      { title: 1, area: 1 }).lean() : []
    const communities = new Map(rooms.map(room => [room._id, room]))
    return {
      mine: mine.map(org => ({ ...view(org), affiliations: affiliations.filter(item => item.organization === org._id).flatMap(item => {
        const room = communities.get(item.communityId)
        return room ? [{ id: room._id.split(':').at(-1), title: room.title, area: room.area,
          status: item.status, storefront: item.storefrontGate ?? null }] : []
      }) })),
      public: listed.map(org => ({ id: org._id, name: org.name, about: org.about, services: org.services.filter(service => service.published) }))
    }
  }
  async function create(wallet, input, id = randomUUID()) {
    const owner = signIn(wallet)
    const name = text(input.name, 'Organization name', 2, 64)
    const about = text(input.about, 'Organization description', 12, 650)
    return withMarketLock(store, 'organization:new:' + group + ':' + owner, 'Your organization is being created.', async () => {
      const existing = await store.organizations.findOne({ _id: id, group, owners: owner }).lean()
      if (existing) return view(existing)
      if (await store.organizations.countDocuments({ group, owners: owner }) >= 12) fail('This wallet already manages 12 organizations.', 409)
      return view(await store.organizations.create({ _id: id, group, name, about, owners: [owner] }))
    })
  }
  async function service(id, wallet, input, newId = randomUUID()) {
    const owner = signIn(wallet)
    await owned(id, owner)
    return withMarketLock(store, 'organization:' + id, 'This service catalog is being updated.', async () => {
      const org = await owned(id, owner)
      const existing = !input.id && org.services.find(row => row.id === newId)
      if (existing) return existing
      const name = text(input.name, 'Service name', 2, 60)
      const about = text(input.about, 'Service description', 12, 500)
      const terms = text(input.terms, 'Pricing and availability', 0, 250)
      if (input.id && !org.services.some(row => row.id === input.id)) fail('This service is unavailable.', 404)
      if (!input.id && org.services.length >= 20) fail('This organization already lists 20 services.', 409)
      const updated = { id: input.id || newId, name, about, terms, published: input.published === true }
      const services = input.id ? org.services.map(row => row.id === input.id ? updated : row) : [...org.services, updated]
      const newlyListed = updated.published && !org.services.some(row => row.id === updated.id && row.published)
      await store.organizations.updateOne({ _id: id, group, owners: owner }, { $set: { services, ...(newlyListed && { listedAt: new Date() }) } })
      return updated
    })
  }
  async function recentListings(after) {
    return store.organizations.find({ group, listedAt: { $gt: after }, 'services.published': true },
      { name: 1, about: 1, services: 1, listedAt: 1 }).sort({ listedAt: -1 }).limit(25).lean()
  }
  async function invite(id, wallet, input = {}) {
    const owner = signIn(wallet)
    await owned(id, owner)
    const rules = invitationRules(input, fail)
    if (await store.organizationInvites.countDocuments({ group, organization: id, claimedBy: { $exists: false },
      revoked: { $ne: true }, expires: { $gt: new Date() } }) >= 20) fail('Revoke an unused invitation to issue another.', 409)
    const code = randomBytes(24).toString('base64url')
    await store.organizationInvites.create({ _id: digest(code), group, organization: id, issuer: owner, ...rules })
    return { code, expires: rules.expires }
  }
  async function invitations(id, wallet) {
    await owned(id, wallet)
    return store.organizationInvites.find({ group, organization: id, expires: { $gt: new Date() }, revoked: { $ne: true } },
      { label: 1, wallet: 1, expires: 1, claimedBy: 1 }).sort({ createdAt: -1 }).limit(20).lean()
  }
  async function revokeInvitation(id, wallet, key) {
    await owned(id, wallet)
    if (!/^[a-f0-9]{64}$/.test(key ?? '')) fail('Choose a valid invitation.', 400)
    const changed = await store.organizationInvites.updateOne({ _id: key, group, organization: id, claimedBy: { $exists: false } },
      { $set: { revoked: true } })
    if (!changed.matchedCount) fail('The invitation has already been used or removed.', 409)
    return { revoked: true }
  }
  async function accept(wallet, code) {
    const owner = signIn(wallet)
    if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(code)) fail('This invitation is invalid.', 400)
    const filter = { _id: digest(code), group, expires: { $gt: new Date() }, revoked: { $ne: true },
      $and: [{ $or: [{ wallet: null }, { wallet: owner }] }, { $or: [{ claimedBy: { $exists: false } }, { claimedBy: owner }] }] }
    const invite = await store.organizationInvites.findOneAndUpdate(filter, { $set: { claimedBy: owner } }, { returnDocument: 'after' }).lean()
    if (!invite) fail('This invitation has expired or already been used.', 404)
    const org = await store.organizations.findOneAndUpdate({ _id: invite.organization, group, owners: invite.issuer },
      { $addToSet: { owners: owner } }, { returnDocument: 'after' }).lean()
    if (!org) fail('This organization invitation is no longer valid.', 404)
    return view(org)
  }
  return { owned, list, create, service, recentListings, invite, invitations, revokeInvitation, accept }
}
