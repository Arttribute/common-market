import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { encodeDeployData, getAddress, isAddress, isAddressEqual } from 'viem'
import { storefrontsFor } from '@common-market/core/town-map.js'
import { normalizeInterests } from '@common-market/core/interests.js'
import { withMarketLock } from './automation.mjs'
import { invitationRules } from './invitations.mjs'

const digest = value => createHash('sha256').update(value).digest('hex')
const lower = value => value?.toLowerCase()
const publicId = room => room._id.split(':').at(-1)
const since = () => new Date()
const channels = ['discussion', 'partners']
const searchTerm = value => typeof value === 'string' ? value.trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : ''
export const isCollectiveId = value => typeof value === 'string' && /^(?:[a-f0-9-]{36}|0x[a-f0-9]{40})$/.test(value)

const releasePlot = { storefrontKey: 1, storefrontGate: 1, storefrontArea: 1 }

export function createCommunities({ group, store, connection, markets, organizations, publish, fail, regions, catalog = () => [] }) {
  const roomKey = id => group + ':' + id
  const memberKey = (room, wallet) => room._id + ':' + lower(wallet)
  const organizationKey = (room, organization) => room._id + ':organization:' + organization
  const signIn = wallet => { if (!wallet) fail('Sign in with your wallet to continue.', 401); return lower(wallet) }
  const announce = (room, type = 'community') => room.visibility === 'public'
    ? publish(type === 'land' ? 'neighborhood' : 'c-' + publicId(room), type) : undefined
  function text(value, label, min, max) {
    const trimmed = typeof value === 'string' ? value.trim() : ''
    if (trimmed.length < min || trimmed.length > max) fail(label + ' needs ' + min + ' to ' + max + ' characters.', 400)
    return trimmed
  }
  async function welcomeList(input) {
    function selected(key, pattern) {
      const items = input?.[key] ?? []
      if (!Array.isArray(items) || items.length > 12 || items.some(id => typeof id !== 'string' || !pattern.test(id))) {
        fail('Choose up to 12 entries from each welcome list.', 400)
      }
      return [...new Set(items)]
    }
    const products = selected('products', /^[a-z-]{2,30}$/)
    const providers = selected('organizations', /^[a-f0-9-]{36}$/)
    const services = selected('services', /^[a-f0-9-]{36}$/)
    const matchingProducts = catalog().filter(item => products.includes(item.id)).map(({ id, name }) => ({ id, name }))
    const published = providers.length || services.length ? await store.organizations.find({ group, 'services.published': true,
      $or: [{ _id: { $in: providers } }, { 'services.id': { $in: services } }] }, { name: 1, services: 1 }).lean() : []
    const matchingProviders = published.filter(org => providers.includes(org._id)).map(org => ({ id: org._id, name: org.name }))
    const matchingServices = published.flatMap(org => org.services.filter(service => service.published && services.includes(service.id))
      .map(service => ({ id: service.id, name: service.name, organization: org._id, supplier: org.name })))
    if (matchingProducts.length !== products.length || matchingProviders.length !== providers.length || matchingServices.length !== services.length) {
      fail('A selected organization or service is no longer listed. Refresh the directory to update your choices.', 409)
    }
    return { products: matchingProducts, organizations: matchingProviders, services: matchingServices }
  }

  function acceptsPartner(room, profile, invitation) {
    if (!room.organizations || !inviteAllowed(room, invitation, 'organization')) return false
    if (room.partnerPolicy !== 'selected' || invitation?.audience === 'organization') return true
    return Boolean(profile && (room.welcome?.organizations?.some(org => org.id === profile._id)
      || room.welcome?.services?.some(service => service.organization === profile._id
        && profile.services.some(item => item.id === service.id && item.published))))
  }

  async function policy(input, current) {
    if (!['public', 'private'].includes(input.visibility) || !['open', 'approval', 'invite'].includes(input.joinPolicy)) {
      fail('Choose a visibility and a joining rule.', 400)
    }
    if (input.visibility === 'private' && input.joinPolicy === 'open') fail('Private collectives use approval or invitations.', 400)
    if (!['west', 'east'].includes(input.area) && !(current?.area && input.area === current.area) &&
      !(regions && (await regions()).some(region => region.id === input.area))) fail('Choose an open district for the collective hall.', 400)
    const partnerPolicy = input.partnerPolicy ?? current?.partnerPolicy ?? 'open'
    if (!['open', 'selected'].includes(partnerPolicy)) fail('Choose an organization application rule.', 400)
    const welcome = Object.hasOwn(input, 'welcome') ? await welcomeList(input.welcome) : current?.welcome
    return { title: text(input.title, 'Collective name', 3, 64), about: text(input.about, 'Description', 0, 500),
      rules: text(input.rules, 'Charter', 12, 3000), area: input.area, visibility: input.visibility,
      joinPolicy: input.joinPolicy, organizations: input.organizations === true, partnerPolicy, ...(welcome && { welcome }),
      agentReads: typeof input.agentReads === 'boolean' ? input.agentReads : current?.agentReads !== false,
      agentWrites: typeof input.agentWrites === 'boolean' ? input.agentWrites : current?.agentWrites !== false }
  }
  async function get(id) {
    if (!isCollectiveId(id)) fail('Collective unavailable.', 404)
    const room = await store.communities.findById(roomKey(id)).lean()
    if (!room) fail('Collective unavailable.', 404)
    return room
  }
  async function byMarket(address) {
    return store.communities.findOne({ group, market: lower(address) }).lean()
  }
  async function identity(room, wallet, organization) {
    if (organization) {
      const profile = await organizations.owned(organization, wallet)
      const member = await store.memberships.findById(organizationKey(room, organization)).lean()
      return { member, role: member?.status === 'active' ? 'organization' : null, staff: false, profile }
    }
    if (!wallet) return { role: null, member: null, staff: false }
    const actor = lower(wallet)
    const member = await store.memberships.findById(memberKey(room, actor)).lean()
    const role = actor === room.owner ? 'owner' : member?.status === 'active'
      ? room.moderators.includes(actor) ? 'moderator' : member.kind === 'organization' ? 'organization' : 'member' : null
    return { member, role, staff: role === 'owner' || role === 'moderator' }
  }
  async function active(room, wallet, channel, organization) {
    const viewer = await identity(room, signIn(wallet), organization)
    if (!viewer.role || (viewer.role === 'organization' && channel === 'discussion')) fail('This conversation is available to eligible members.', 403)
    return viewer
  }
  async function staff(room, wallet) {
    const viewer = await active(room, wallet)
    if (!viewer.staff) fail('A collective moderator must approve this change.', 403)
  }
  async function meeting(id, wallet) {
    const room = await get(id)
    const viewer = await identity(room, wallet)
    if (!['owner', 'moderator', 'member'].includes(viewer.role)) fail('Join this collective to take part.', 403)
    const members = await store.memberships.find({ communityId: room._id, kind: 'person', status: 'active' },
      { wallet: 1, name: 1, rulesVersion: 1 }).lean()
    const current = viewer.staff && viewer.role === 'owner' || viewer.member?.rulesVersion === room.rulesVersion
    return { room, viewer, current, members: [{ wallet: room.owner, rulesVersion: room.rulesVersion },
      ...members.filter(member => member.wallet !== room.owner)] }
  }

  async function adoptCharter(id, wallet, rules, version) {
    const room = await get(id)
    if (room.owner !== signIn(wallet)) fail('The collective owner applies approved charter changes.', 403)
    const result = await store.communities.updateOne({ _id: room._id, rulesVersion: version },
      { $set: { rules: text(rules, 'Charter', 12, 3000) }, $inc: { rulesVersion: 1 } })
    if (!result.matchedCount) fail('The charter has changed since this vote opened.', 409)
    await announce(room)
  }
  async function inviteAccess(room, token, wallet) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(token)) return null
    const record = await store.communityInvites.findOne({ _id: digest(token), communityId: room._id, revoked: false,
      expires: { $gt: since() } }).lean()
    return record && (!record.wallet || record.wallet === lower(wallet)) ? record : null
  }
  const summary = room => ({ id: publicId(room), title: room.title, about: room.about, area: room.area,
    visibility: room.visibility, joinPolicy: room.joinPolicy, organizations: room.organizations,
    partnerPolicy: room.partnerPolicy ?? 'open', welcome: room.welcome ?? { products: [], organizations: [], services: [] },
    agentReads: room.agentReads !== false, agentWrites: room.agentWrites !== false, market: room.market ?? null })
  const participant = record => ({ wallet: record.wallet, kind: record.kind, name: record.name,
    note: record.note, benefit: record.benefit, status: record.status, organization: record.organization })

  async function seedMarket(entry) {
    if (await byMarket(entry.address)) return
    const owner = lower(await markets.binding(entry).read('coordinator'))
    await store.communities.updateOne({ _id: roomKey(lower(entry.address)) }, { $setOnInsert: {
      group, market: lower(entry.address), title: entry.title, owner, area: 'east', visibility: 'public', joinPolicy: 'open',
      organizations: true, about: 'Coordinate demand for ' + entry.pack.toLowerCase() + 's and review supplier terms together.',
      rules: 'Use this space to coordinate demand and evaluate offers. Confirm commitments and approved payments through escrow.',
      createdAt: entry.createdAt || since()
    } }, { upsert: true })
  }

  async function directory(wallet) {
    const [publicRooms, memberships, mine] = await Promise.all([
      store.communities.find({ group, visibility: 'public' }).sort({ createdAt: 1, _id: 1 }).limit(80).lean(),
      wallet ? store.memberships.find({ communityId: { $regex: '^' + group.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ':' },
        wallet: lower(wallet), organization: { $exists: false }, status: { $in: ['active', 'pending'] } },
      { communityId: 1, status: 1, kind: 1, name: 1, note: 1, benefit: 1, storefrontGate: 1, rulesVersion: 1 }).limit(80).lean() : [],
      wallet ? store.communities.find({ group, owner: lower(wallet) }).limit(80).lean() : []
    ])
    const owned = new Set(mine.map(item => item._id))
    const others = memberships.length ? await store.communities.find({ group, _id: { $in: memberships.map(item => item.communityId) } }).lean() : []
    const status = new Map(memberships.map(item => [item.communityId, item]))
    const joined = [...mine, ...others.filter(item => !owned.has(item._id))]
      .map(room => {
        const viewer = status.get(room._id)
        return { ...summary(room), membership: owned.has(room._id) ? 'active' : viewer?.status,
          canInvite: owned.has(room._id) || (viewer?.status === 'active' && room.moderators.includes(lower(wallet))),
          ...(viewer?.kind === 'organization' && { organization: { name: viewer.name, services: viewer.note,
            benefit: viewer.benefit, storefront: viewer.storefrontGate ?? null, acceptsRules: room.rulesVersion === viewer.rulesVersion } }) }
      })
    const partners = publicRooms.length ? await store.memberships.find({ communityId: { $in: publicRooms.map(room => room._id) },
      status: 'active', kind: 'organization', storefrontOptIn: { $ne: false } },
    { communityId: 1, name: 1, storefrontGate: 1, storefrontArea: 1, rulesVersion: 1 }).sort({ createdAt: 1, _id: 1 }).limit(80).lean() : []
    const starts = new Map(publicRooms.map(room => [room._id, room]))
    return { public: publicRooms.map(summary), joined, partners: partners.flatMap(item => {
      const room = starts.get(item.communityId)
      if (item.storefrontGate && (item.storefrontArea !== room.area || item.rulesVersion !== room.rulesVersion)) return []
      return [{ id: item._id, name: item.name, community: publicId(room), area: room.area, gate: item.storefrontGate }]
    }) }
  }

  async function recentPublic() {
    const rooms = await store.communities.find({ group, visibility: 'public',
      createdAt: { $gt: new Date(Date.now() - 7 * 86400000) } }, { title: 1, area: 1, about: 1, createdAt: 1 })
      .sort({ createdAt: -1 }).limit(4).lean()
    return rooms.map(room => ({ id: publicId(room), title: room.title, area: room.area, about: room.about, at: room.createdAt }))
  }

  async function detail(id, wallet, token, organization) {
    const room = await get(id)
    const [viewer, invitation] = await Promise.all([identity(room, wallet, organization), inviteAccess(room, token, wallet)])
    if (room.visibility === 'private' && !viewer.role && !invitation && viewer.member?.status !== 'pending') fail('Collective unavailable.', 404)
    const canJoin = !viewer.role && !['removed', 'declined', 'pending'].includes(viewer.member?.status)
    const permitted = inviteAllowed(room, invitation, 'person')
    const members = viewer.role ? await store.memberships.find({ communityId: room._id,
      status: viewer.staff ? { $in: ['active', 'pending', 'declined', 'removed'] } : 'active',
      ...(viewer.role === 'organization' ? { kind: 'organization' } : {}) }).sort({ updatedAt: -1, _id: 1 }).limit(100).lean() : []
    const invites = viewer.staff ? await store.communityInvites.find({ communityId: room._id, revoked: false,
      expires: { $gt: since() } }, { audience: 1, expires: 1, wallet: 1, label: 1 }).sort({ createdAt: -1 }).limit(20).lean() : []
    const leadership = room.visibility === 'public' || viewer.role
      ? [{ role: 'owner', wallet: room.owner }, ...room.moderators.filter(wallet => wallet !== room.owner).map(wallet => ({ role: 'moderator', wallet }))]
      : undefined
    return { ...summary(room), rules: room.rules, rulesVersion: room.rulesVersion, owner: viewer.role ? room.owner : undefined,
      leadership,
      viewer: { role: viewer.role, status: viewer.member?.status ?? null, staff: viewer.staff,
        acceptsRules: viewer.staff || viewer.member?.rulesVersion === room.rulesVersion,
        canJoin: !organization && canJoin && permitted, canApply: canJoin && acceptsPartner(room, viewer.profile, invitation),
        organization: viewer.profile ? { id: viewer.profile._id, name: viewer.profile.name, about: viewer.profile.about } : null,
        storefront: viewer.role === 'organization' && viewer.member.storefrontArea === room.area ? viewer.member.storefrontGate : null },
      market: viewer.role || room.visibility === 'public' ? room.market ?? null : null,
      people: members.filter(member => member.status === 'active').map(member => ({ ...participant(member),
        role: room.moderators.includes(member.wallet) ? 'moderator' : member.kind === 'person' ? 'member' : 'organization' })),
      requests: viewer.staff ? members.filter(member => member.status !== 'active').map(participant) : [], invites }
  }

  async function agentDirectory(wallet, { query, before } = {}) {
    if (before && (typeof before !== 'string' || !/^(?:[a-f0-9-]{36}|0x[a-f0-9]{40})$/.test(before))) {
      fail('Choose a valid directory cursor.', 400)
    }
    const orgs = wallet && organizations ? await store.organizations.distinct('_id', { group, owners: lower(wallet) }) : []
    const joined = wallet ? await store.memberships.find({
      $or: [{ wallet: lower(wallet), organization: { $exists: false } }, { organization: { $in: orgs } }],
      status: { $in: ['active', 'pending'] }
    }, { communityId: 1, organization: 1 }).lean() : []
    const term = searchTerm(query)
    const visible = [{ visibility: 'public' }]
    if (wallet) visible.push({ visibility: 'private', agentReads: { $ne: false }, $or: [
      { owner: lower(wallet) }, { _id: { $in: joined.map(member => member.communityId) } }
    ] })
    const rooms = await store.communities.find({ group, ...(before && { _id: { $gt: roomKey(before) } }),
      $and: [{ $or: visible }, ...(term ? [{ $or: ['title', 'about'].map(key => ({ [key]: { $regex: term, $options: 'i' } })) }] : [])]
    }).sort({ _id: 1 }).limit(13).lean()
    return { rooms: rooms.slice(0, 12).map(room => {
      const representation = joined.find(member => member.communityId === room._id && member.organization)?.organization
      return { ...summary(room), ...(representation && { organization: representation }) }
    }), ...(rooms.length > 12 && { before: publicId(rooms[11]) }) }
  }

  function inviteAllowed(room, invite, kind) {
    const required = room.visibility === 'private' || (kind === 'person' && room.joinPolicy === 'invite')
    return required ? invite?.audience === kind : !invite || invite.audience === kind
  }

  async function create(wallet, body, id = randomUUID()) {
    const actor = signIn(wallet)
    return withMarketLock(store, 'community:new:' + group + ':' + actor, 'Your collective is being created.', async () => {
      const existing = await store.communities.findOne({ _id: roomKey(id), group, owner: actor }).lean()
      if (existing) return summary(existing)
      const settings = await policy(body)
      if (await store.communities.countDocuments({ group, owner: actor }) >= 8) fail('This wallet already manages eight collectives.', 409)
      const room = await store.communities.create({ _id: roomKey(id), group, owner: actor, ...settings })
      await announce(room, 'land')
      return summary(room)
    })
  }

  async function settings(id, wallet, body) {
    const room = await get(id)
    if (room.owner !== signIn(wallet)) fail('The collective owner manages its charter and access.', 403)
    const update = await policy(body, room)
    if (update.visibility !== room.visibility) fail('Choose the visibility when creating a collective.', 409)
    const result = await store.communities.updateOne({ _id: room._id, rulesVersion: room.rulesVersion }, {
      $set: update, ...(update.rules === room.rules ? {} : { $inc: { rulesVersion: 1 } })
    })
    if (!result.matchedCount) fail('The charter has changed. Review the latest version.', 409)
    if (update.area !== room.area) await store.memberships.updateMany({ communityId: room._id, storefrontArea: room.area },
      { $unset: releasePlot, $set: { storefrontOptIn: false } })
    await announce(room, 'land')
    return detail(id, wallet)
  }

  async function join(id, wallet, body, kind) {
    const actor = signIn(wallet)
    const room = await get(id)
    const organization = kind === 'organization' ? body.organization || null : null
    const { member, role, profile } = await identity(room, actor, organization)
    if (role && member?.kind !== kind && role !== 'owner') fail('You already have a role in this collective.', 409)
    if (body.rulesVersion !== room.rulesVersion) fail('Review and accept the current charter.', 409)
    if (role === 'owner') return detail(id, wallet)
    if (role) {
      await store.memberships.updateOne({ _id: member._id, status: 'active' }, { $set: { rulesVersion: room.rulesVersion } })
      return detail(id, wallet, undefined, organization)
    }
    const invitation = await inviteAccess(room, body.invite, actor)
    if (!inviteAllowed(room, invitation, kind)) fail('A valid invitation for this role is needed.', 403)
    if (member && member.status !== 'left') {
      if (member.kind === kind && member.status === 'pending') return detail(id, wallet, body.invite, organization)
      fail('A moderator already has a decision or request for this wallet.', 409)
    }
    if (kind === 'organization' && !acceptsPartner(room, profile, invitation)) {
      fail(room.organizations ? 'This collective welcomes selected organizations and published services. Ask the founder for an invitation.'
        : 'Organization applications are closed.', 403)
    }
    const status = kind === 'organization' || room.joinPolicy === 'approval' ? 'pending' : 'active'
    const form = kind === 'organization' ? { name: profile?.name ?? text(body.name, 'Organization name', 2, 64),
      note: text(body.note, 'Services', 12, 450), benefit: text(body.benefit, 'Benefit for this collective', 12, 450) }
      : { name: text(body.name, 'Display name', 1, 40), note: text(body.note, 'Joining note', 0, 300) }
    const membership = { kind, status, rulesVersion: room.rulesVersion, updatedAt: since(), ...form,
      ...(kind === 'organization' && { storefrontOptIn: false }) }
    try {
      if (member) {
        const result = await store.memberships.updateOne({ _id: member._id, status: 'left' }, { $set: membership })
        if (!result.matchedCount) fail('This wallet already has a membership or request.', 409)
      } else await store.memberships.create({ _id: organization ? organizationKey(room, organization) : memberKey(room, actor),
        communityId: room._id, wallet: actor, ...(organization && { organization }), ...membership })
    } catch (error) {
      if (error.code !== 11000) throw error
      fail('This wallet already has a membership or request.', 409)
    }
    await announce(room)
    return detail(id, wallet, body.invite, organization)
  }

  async function issue(id, wallet, body) {
    const room = await get(id)
    await staff(room, wallet)
    if (!['person', 'organization'].includes(body.audience)) fail('Choose who this invitation is for.', 400)
    if (body.audience === 'organization' && !room.organizations) fail('Open organization applications first.', 409)
    const rules = invitationRules(body, fail)
    if (await store.communityInvites.countDocuments({ communityId: room._id, revoked: false, expires: { $gt: since() } }) >= 20) {
      fail('Revoke an unused invitation to create another.', 409)
    }
    const token = randomBytes(24).toString('base64url')
    await store.communityInvites.create({ _id: digest(token), communityId: room._id, issuedBy: lower(wallet),
      audience: body.audience, ...rules })
    return { token, expires: rules.expires }
  }

  async function revokeInvite(id, wallet, key) {
    const room = await get(id)
    await staff(room, wallet)
    await store.communityInvites.updateOne({ communityId: room._id, _id: key }, { $set: { revoked: true } })
    return { revoked: true }
  }

  async function decide(id, wallet, subject, decision, organization, { pendingOnly = false } = {}) {
    const room = await get(id)
    await staff(room, wallet)
    const target = lower(subject)
    if (target === room.owner || (room.moderators.includes(target) && lower(wallet) !== room.owner)) {
      fail('The collective owner manages moderator access.', 403)
    }
    if (['moderator', 'member'].includes(decision)) {
      if (room.owner !== lower(wallet)) fail('Only the owner assigns moderators.', 403)
      const member = await store.memberships.exists({ _id: memberKey(room, target), kind: 'person', status: 'active' })
      if (!member) fail('Choose an active personal member.', 404)
      await store.communities.updateOne({ _id: room._id }, decision === 'moderator'
        ? { $addToSet: { moderators: target } } : { $pull: { moderators: target } })
    } else {
      if (!['approve', 'decline', 'remove'].includes(decision)) fail('Choose an approval or moderation decision.', 400)
      const status = decision === 'remove' ? 'active' : pendingOnly ? 'pending' : { $in: ['pending', 'declined', 'removed'] }
      const result = await store.memberships.updateOne({ _id: organization ? organizationKey(room, organization) : memberKey(room, target),
        ...(organization && { kind: 'organization', organization }), status },
      { $set: { status: { approve: 'active', decline: 'declined', remove: 'removed' }[decision], updatedAt: since() },
        ...(decision !== 'approve' && { $unset: releasePlot }) })
      if (!result.matchedCount) fail('This request or membership has changed.', 409)
      if (decision === 'remove' && !organization) await store.communities.updateOne({ _id: room._id }, { $pull: { moderators: target } })
    }
    await announce(room)
    await announce(room, 'land')
    return detail(id, wallet)
  }

  async function leave(id, wallet, organization) {
    const room = await get(id)
    const actor = signIn(wallet)
    if (organization) await organizations.owned(organization, actor)
    else if (actor === room.owner) fail('The owner manages this collective.', 403)
    await store.memberships.updateOne({ _id: organization ? organizationKey(room, organization) : memberKey(room, actor),
      status: { $in: ['active', 'pending'] } },
      { $set: { status: 'left', updatedAt: since() }, $unset: releasePlot })
    if (!organization) await store.communities.updateOne({ _id: room._id }, { $pull: { moderators: actor } })
    await announce(room)
    await announce(room, 'land')
    return { left: true }
  }

  async function storefront(id, wallet, input, organization) {
    const room = await get(id)
    const viewer = await active(room, wallet, 'partners', organization)
    if (viewer.role !== 'organization' || room.visibility !== 'public') fail('An approved organization in a public collective is required.', 403)
    if (typeof input.publish !== 'boolean') fail('Choose whether to publish your storefront.', 400)
    const filter = { _id: viewer.member._id, status: 'active' }
    if (!input.publish) {
      await store.memberships.updateOne(filter, { $unset: releasePlot, $set: { storefrontOptIn: false } })
      await announce(room, 'land')
      return { storefront: null }
    }
    if (!viewer.member || viewer.member.rulesVersion !== room.rulesVersion) fail('Accept the latest collective charter first.', 403)
    if (viewer.member.storefrontArea === room.area && viewer.member.storefrontGate) return { storefront: viewer.member.storefrontGate }
    for (const place of storefrontsFor(room.area)) {
      try {
        const result = await store.memberships.updateOne({ ...filter, rulesVersion: room.rulesVersion, storefrontKey: { $exists: false } },
          { $set: { storefrontOptIn: true, storefrontKey: group + ':' + room.area + ':' + place.gate,
            storefrontGate: place.gate, storefrontArea: room.area } })
        if (!result.matchedCount) {
          const current = await store.memberships.findOne(filter).lean()
          if (current?.storefrontArea === room.area && current.storefrontGate) return { storefront: current.storefrontGate }
          fail('This organization’s permission changed. Reopen the partner desk.', 409)
        }
        if (!await store.communities.exists({ _id: room._id, area: room.area, rulesVersion: room.rulesVersion })) {
          await store.memberships.updateOne({ ...filter, storefrontKey: group + ':' + room.area + ':' + place.gate },
            { $unset: releasePlot, $set: { storefrontOptIn: false } })
          fail('The collective’s district or charter changed. Reopen the partner desk.', 409)
        }
        await announce(room, 'land')
        return { storefront: place.gate }
      } catch (error) {
        if (error.code !== 11000) throw error
      }
    }
    fail('All designated storefront plots in this district are occupied.', 409)
  }

  function channelName(name) {
    if (!channels.includes(name)) fail('Choose a collective conversation.', 400)
    return name
  }
  async function conversation(id, wallet, channel, after, organization) {
    const room = await get(id)
    await active(room, wallet, channelName(channel), organization)
    if (after && !/^[a-f0-9]{24}$/.test(after)) fail('Invalid conversation cursor.', 400)
    const posts = await store.messages.find({ communityId: room._id, channel, ...(after ? { _id: { $gt: after } } : {}) },
      { wallet: 1, name: 1, role: 1, text: 1, offerTopic: 1, agentName: 1, replyTo: 1, createdAt: 1 }).sort({ _id: after ? 1 : -1 }).limit(60).lean()
    return { posts: after ? posts : posts.reverse() }
  }
  async function agentMessages(id, wallet, channel, { before, query, organization } = {}) {
    const room = await get(id)
    await active(room, wallet, channelName(channel), organization)
    if (room.agentReads === false) fail('This collective has paused agent access to its discussions.', 403)
    if (before && !/^[a-f0-9]{24}$/.test(before)) fail('Invalid conversation cursor.', 400)
    const term = searchTerm(query)
    const posts = await store.messages.find({ communityId: room._id, channel, ...(before && { _id: { $lt: before } }),
      ...(term && { text: { $regex: term, $options: 'i' } }) },
    { name: 1, role: 1, text: 1, createdAt: 1 }).sort({ _id: -1 }).limit(17).lean()
    return { title: room.title, posts: posts.slice(0, 16).reverse().map(post => ({
      name: post.name, role: post.role, text: post.text, at: post.createdAt
    })), ...(posts.length > 16 && { before: String(posts[15]._id) }) }
  }
  async function readableRooms(wallet) {
    const actor = signIn(wallet)
    const owned = organizations ? await store.organizations.distinct('_id', { group, owners: actor }) : []
    const memberships = await store.memberships.find({ status: 'active', $or: [
      { wallet: actor, organization: { $exists: false } }, { organization: { $in: owned } }
    ] }, { communityId: 1, organization: 1, kind: 1 }).lean()
    const rooms = await store.communities.find({ group, agentReads: { $ne: false }, $or: [
      { owner: actor }, { _id: { $in: memberships.map(item => item.communityId) } }
    ] }, { title: 1, owner: 1, rulesVersion: 1, market: 1, visibility: 1 }).lean()
    return { rooms, memberships, actor }
  }

  async function agentEscrows(wallet) {
    const [published, member] = await Promise.all([
      store.communities.find({ group, visibility: 'public', market: { $type: 'string' } },
        { title: 1, market: 1, visibility: 1 }).lean(),
      wallet ? readableRooms(wallet) : null
    ])
    if (!member) return published
    const joined = new Set(member.memberships.filter(item => !item.organization).map(item => item.communityId))
    return published.concat(member.rooms.filter(room => room.visibility === 'private' && room.market
      && (room.owner === member.actor || joined.has(room._id))))
  }

  async function recentPosts(wallet, query, after) {
    const { rooms, memberships, actor } = await readableRooms(wallet)
    const access = new Map(rooms.map(room => {
      const member = memberships.find(item => item.communityId === room._id && item.kind === 'person')
        ?? memberships.find(item => item.communityId === room._id)
      return [room._id, { title: room.title, personal: room.owner === actor || member?.kind === 'person', organization: member?.organization }]
    }))
    if (!access.size) return []
    const personalRooms = [...access.keys()].filter(id => access.get(id).personal)
    const term = searchTerm(query)
    const posts = await store.messages.find({ $or: [{ communityId: { $in: [...access.keys()] }, channel: 'partners' },
      { communityId: { $in: personalRooms }, channel: 'discussion' }], ...(term && { text: { $regex: term, $options: 'i' } }),
      ...(after && { createdAt: { $gt: after }, wallet: { $ne: actor }, replyDepth: { $nin: [2, 3] } }) },
    { name: 1, text: 1, createdAt: 1, communityId: 1, channel: 1, replyDepth: 1, replyRoot: 1 }).sort({ _id: -1 }).limit(after ? 24 : 8).lean()
    return posts.map(post => {
      const room = access.get(post.communityId)
      return { id: String(post._id), room: publicId({ _id: post.communityId }), channel: post.channel, title: room.title,
        name: post.name, text: post.text, at: post.createdAt, organization: room.personal ? undefined : room.organization,
        ...(after && { depth: post.replyDepth ?? 0, root: post.replyRoot ?? String(post._id) }) }
    })
  }

  async function offers(wallet, topics = []) {
    const { rooms, memberships } = await readableRooms(wallet)
    const eligible = new Map(rooms.map(room => [room._id, room]))
    const records = await store.messages.find({ communityId: { $in: [...eligible.keys()] },
      channel: 'partners', offerTopic: topics.length ? { $in: topics } : { $type: 'string' },
      createdAt: { $gt: new Date(Date.now() - 7 * 86400000) } },
    { communityId: 1, name: 1, text: 1, offerTopic: 1, createdAt: 1, wallet: 1, organization: 1 }).sort({ createdAt: -1 }).limit(32).lean()
    const keys = records.map(row => row.organization ? row.communityId + ':organization:' + row.organization : row.communityId + ':' + row.wallet)
    const publishers = new Map((await store.memberships.find({ _id: { $in: keys }, kind: 'organization', status: 'active' },
      { rulesVersion: 1 }).lean()).map(row => [row._id, row.rulesVersion]))
    return records.flatMap((row, index) => {
      const room = eligible.get(row.communityId)
      if (publishers.get(keys[index]) !== room.rulesVersion) return []
      return [{ id: String(row._id), collective: row.communityId.split(':').at(-1), room: room.title,
        organization: memberships.find(item => item.communityId === row.communityId)?.organization,
        supplier: row.name, text: row.text, topic: row.offerTopic, at: row.createdAt }]
    }).slice(0, 16)
  }

  async function post(id, wallet, channel, value, organization, topic, actionId, agentReply, humanApproved = false) {
    const room = await get(id)
    const viewer = await active(room, wallet, channelName(channel), organization)
    if (agentReply && !humanApproved && room.agentWrites === false) fail('This collective requires human-approved posts.', 403)
    if (!viewer.staff && viewer.member.rulesVersion !== room.rulesVersion) fail('Accept the latest charter to post.', 403)
    if (actionId && await store.messages.exists({ actionId, communityId: room._id, wallet: lower(wallet) })) return { posted: true }
    const content = text(value, 'Message', 1, 1500)
    let offerTopic
    if (topic !== undefined) {
      if (viewer.role !== 'organization' || channel !== 'partners') fail('Only approved partners can publish an offer.', 403)
      try { [offerTopic] = normalizeInterests([topic]) } catch (error) { fail(error.message, 400) }
    }
    try {
      await store.messages.create({ communityId: room._id, channel, wallet: lower(wallet), role: viewer.role,
        name: viewer.profile?.name ?? viewer.member?.name ?? 'Collective owner', text: content, bucket: Math.floor(Date.now() / 3000),
        ...(offerTopic && { offerTopic }), ...(organization && { organization }), ...(actionId && { actionId }), ...(agentReply ?? {}) })
    } catch (error) {
      if (error.code !== 11000) throw error
      fail('Give the conversation a moment before posting again.', 429)
    }
    await announce(room)
    if (actionId) return { posted: true }
    return conversation(id, wallet, channel, undefined, organization)
  }
  async function removePost(id, wallet, postId, organization) {
    const room = await get(id)
    const viewer = await active(room, wallet, undefined, organization)
    if (!/^[a-f0-9]{24}$/.test(postId)) fail('Invalid message.', 400)
    await store.messages.deleteOne({ communityId: room._id, _id: postId, ...(viewer.staff ? {} : { wallet: lower(wallet) }) })
    await announce(room)
    return { removed: true }
  }

  async function deployment(id, wallet, treasurer) {
    const room = await get(id)
    if (room.owner !== signIn(wallet)) fail('The collective owner deploys its escrow.', 403)
    if (room.market) fail('This collective already has an escrow.', 409)
    if (typeof treasurer !== 'string' || !isAddress(treasurer) || isAddressEqual(treasurer, wallet) || /^0x0{40}$/i.test(treasurer)) {
      fail('Choose a separate treasurer wallet.', 400)
    }
    const { abi, bytecode } = connection.artifact
    const buyer = getAddress(wallet)
    return { data: encodeDeployData({ abi, bytecode: bytecode.object, args: [buyer, buyer, getAddress(treasurer), buyer, 0] }), value: '0x0' }
  }
  async function attach(id, wallet, body) {
    const request = await deployment(id, wallet, body.treasurer)
    if (!/^0x[0-9a-f]{64}$/i.test(body.hash ?? '')) fail('Supply the confirmed escrow deployment hash.', 400)
    const [receipt, transaction] = await Promise.all([
      connection.client.getTransactionReceipt({ hash: body.hash }), connection.client.getTransaction({ hash: body.hash })
    ])
    if (!receipt.contractAddress || receipt.status !== 'success' || transaction.to || !isAddressEqual(transaction.from, wallet)
      || transaction.input.toLowerCase() !== request.data.toLowerCase()) fail('Confirm this collective’s escrow deployment first.', 400)
    const room = await get(id)
    const contract = lower(receipt.contractAddress)
    const linked = await byMarket(contract)
    if (linked && linked._id !== room._id) fail('This escrow is linked to another collective.', 409)
    await markets.register({ address: contract, title: room.visibility === 'private' ? 'Community escrow' : room.title,
      pack: text(body.pack, 'Purchasing unit', 2, 48), deployedBlock: receipt.blockNumber, listed: false })
    try {
      const result = await store.communities.updateOne({ _id: room._id, market: { $exists: false } }, { $set: { market: contract } })
      if (!result.matchedCount) fail('An escrow is already linked to this collective.', 409)
    } catch (error) {
      if (error.code !== 11000) throw error
      fail('This escrow is linked to another collective.', 409)
    }
    await announce(room, 'land')
    return detail(id, wallet)
  }

  return { seedMarket, directory, recentPublic, create, validateCreation: policy, get, byMarket, detail, meeting, adoptCharter, settings, join, issue, revokeInvite, decide, leave,
    conversation, agentDirectory, agentMessages, agentEscrows, recentPosts, offers, post, removePost, deployment, attach, identity, storefront }
}
