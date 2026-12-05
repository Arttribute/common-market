import { createHash } from 'node:crypto'
import { areaFor, areaForPlot } from '@common-market/core/areas.js'
import { parseAsset } from '@common-market/core/assets.js'
import { residenceFor } from '@common-market/core/neighborhood.js'
import { withMarketLock } from './automation.mjs'

const locations = new Set(['home', 'market', 'forum', 'vault', 'collectives', 'inference', 'compute'])
const speechWindow = 120000

export function createSharedWorld({ store, group, communities, publish, fail }) {
  const forumKey = area => group + ':district:' + area

  async function forum(area) {
    if (!areaFor(area)) fail('Choose a town district.', 400)
    const posts = await store.messages.find({ communityId: forumKey(area), channel: 'forum' },
      { name: 1, text: 1, createdAt: 1 }).sort({ _id: -1 }).limit(30).lean()
    return { area, posts: posts.map(post => ({ id: String(post._id), name: post.name, text: post.text, at: post.createdAt })) }
  }

  async function connect(account, wallet, { name, avatar, sharing, displayName } = {}) {
    if (!account?.agent || !wallet) return null
    const address = wallet.toLowerCase()
    const key = group + ':' + address
    const home = await store.homes.findById(key, { commonsAccount: 1 }).lean()
    if (home?.commonsAccount && home.commonsAccount !== account.id) fail('Connect the Agent Commons account that owns this home.', 403)
    const previous = await store.worldAgents.findById(key).lean()
    if (previous && previous.owner !== account.id) fail('This wallet already shares an agent from another account.', 409)
    let design = previous?.avatar ?? null
    try { if (avatar !== undefined) design = avatar === null ? null : parseAsset(avatar, 'avatar') }
    catch (error) { fail(error.message, 400) }
    const fields = { group, wallet: address, owner: account.id, agent: account.agent,
      name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 64) : previous?.name || (account.name || 'Neighbor') + '’s agent',
      avatar: design, sharing: typeof sharing === 'boolean' ? sharing : previous?.sharing ?? true,
      displayName: typeof displayName === 'string' ? displayName.trim().slice(0, 40) : previous?.displayName ?? '' }
    if (previous?.agent === account.agent && ['name', 'avatar', 'sharing', 'displayName'].every(field => JSON.stringify(fields[field]) === JSON.stringify(previous[field]))) {
      return { sharing: previous.sharing, displayName: previous.displayName }
    }
    if (previous?.agent !== account.agent) {
      const id = createHash('sha256').update([group, account.id, account.agent].join('/')).digest('hex')
      const desk = await store.agentDesks.findById(id, { location: 1 }).lean()
      fields.location = locations.has(desk?.location) ? desk.location : 'home'
      fields.movedAt = new Date()
    }
    try { await store.worldAgents.updateOne({ _id: key, owner: account.id }, { $set: fields,
      ...(previous?.agent !== account.agent || !fields.sharing ? { $unset: { announcement: 1 } } : {}) }, { upsert: true }) }
    catch (error) {
      if (error.code !== 11000) throw error
      fail('This account already shares an agent with a different wallet.', 409)
    }
    await publish('neighborhood', 'agents')
    return { sharing: fields.sharing, displayName: fields.displayName }
  }

  async function walk(owner, agent, location) {
    if (!locations.has(location)) return
    const update = await store.worldAgents.updateOne({ group, owner, agent, location: { $ne: location } },
      { $set: { location, movedAt: new Date() } })
    if (update.modifiedCount) await publish('neighborhood', 'agents')
  }

  async function disconnect(owner) {
    if (!owner) return
    const updated = await store.worldAgents.updateOne({ group, owner, sharing: true }, { $set: { sharing: false }, $unset: { announcement: 1 } })
    if (updated.modifiedCount) await publish('neighborhood', 'agents')
  }

  async function announce(owner, agent, wallet, area, text, id, forumAuthor) {
    const message = typeof text === 'string' ? text.trim() : ''
    if (!areaFor(area) || !message || message.length > 240) fail('Choose a district and a message up to 240 characters.', 400)
    const address = wallet.toLowerCase()
    const speaker = await store.worldAgents.findOne({ group, owner, agent, wallet: address, sharing: true }, { name: 1, displayName: 1 }).lean()
    const name = speaker?.displayName || speaker?.name || forumAuthor
    if (!name) fail('Show your agent to neighbors in Agent settings before making a public announcement.', 403)
    const scope = { communityId: forumKey(area), channel: 'forum', wallet: address }
    return withMarketLock(store, 'district-post:' + group + ':' + owner, 'Your public post is being published.', async () => {
      const existing = await store.messages.findOne({ ...scope, actionId: id }, { _id: 1 }).lean()
      if (existing) return String(existing._id)
      const now = new Date()
      if (await store.messages.exists({ communityId: scope.communityId, channel: scope.channel, speakerAccount: owner,
        createdAt: { $gt: new Date(now.getTime() - 8000) } })) {
        fail('Give the district a few seconds before posting again.', 429)
      }
      const post = await store.messages.create({ ...scope, actionId: id, name, text: message,
        speakerAgent: agent, speakerAccount: owner, bucket: Math.floor(now.getTime() / 8000), createdAt: now })
      await publish('neighborhood', 'forum')
      return String(post._id)
    })
  }

  async function view(area, collective, wallet) {
    if (!areaFor(area)) fail('Choose a town district.', 400)
    const meeting = collective && wallet ? await communities.meeting(collective, wallet).catch(error => {
      if ([403, 404].includes(error.statusCode)) return null
      throw error
    }) : null
    const cutoff = new Date(Date.now() - speechWindow)
    const [parcels, publicPosts] = await Promise.all([
      store.homes.find({ group, plotId: { $type: 'string' } }, { wallet: 1, plotId: 1, label: 1 }).lean(),
      store.messages.find({ communityId: forumKey(area), channel: 'forum', createdAt: { $gt: cutoff } },
        { wallet: 1, text: 1, speakerAgent: 1, actionId: 1, createdAt: 1 }).sort({ _id: -1 }).limit(40).lean()
    ])
    const plots = new Map(parcels.map(home => [home.wallet.toLowerCase(), home]))
    const residents = [...plots].filter(([, home]) => areaForPlot(residenceFor(home.plotId)) === area).map(([wallet]) => wallet)
    const members = meeting?.members ?? []
    const allowed = [...new Set([...residents, ...members.map(member => member.wallet), ...publicPosts.map(post => post.wallet)])]
    const agents = await store.worldAgents.find({ group, sharing: true, $or: [{ wallet: { $in: allowed } },
      { 'announcement.area': area, 'announcement.at': { $gt: cutoff } }] }).lean()
    const recentPosts = meeting && agents.length ? await store.messages.find({ communityId: meeting.room._id, channel: 'discussion',
      wallet: { $in: members.map(member => member.wallet) }, agentName: { $type: 'string' }, createdAt: { $gt: cutoff }
    }, { wallet: 1, text: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(32).lean() : []
    const speaking = new Map()
    for (const post of recentPosts) if (!speaking.has(post.wallet)) speaking.set(post.wallet, { id: String(post._id), text: post.text, at: post.createdAt, audience: 'collective' })
    return {
      members: members.map(({ wallet, name }) => ({ wallet, name: name ?? plots.get(wallet)?.label ?? null,
        plotId: plots.get(wallet)?.plotId ?? null })),
      agents: agents.map(agent => {
        const post = publicPosts.find(row => row.wallet === agent.wallet && row.speakerAgent === agent.agent)
        const publicMessage = post ? { id: post.actionId, text: post.text, at: post.createdAt, post: String(post._id) }
          : agent.announcement?.area === area && agent.announcement.at > cutoff ? agent.announcement : null
        const discussion = speaking.get(agent.wallet)
        const message = publicMessage && (!discussion || publicMessage.at >= discussion.at)
          ? { id: publicMessage.id, text: publicMessage.text, at: publicMessage.at, post: publicMessage.post, audience: 'public' } : discussion
        return { wallet: agent.wallet, name: agent.displayName || agent.name, avatar: agent.avatar, location: agent.location, movedAt: agent.movedAt,
          plotId: plots.get(agent.wallet)?.plotId ?? null, ...(message && { message }) }
      })
    }
  }

  return { connect, walk, disconnect, view, announce, forum }
}
