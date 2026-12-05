import { isAddress } from 'viem'
import { buildings, pond, roads, storefrontsFor } from '@common-market/core/town-map.js'
import { areaFor, areaForPlot } from '@common-market/core/areas.js'
import { residenceFor } from '@common-market/core/neighborhood.js'
import { jsonSafe } from './chain.mjs'
import { isCollectiveId } from './communities.mjs'
import { buyingProgress, buyingRef } from './collective-bargaining.mjs'

const string = { type: 'string' }
const tool = (name, description, properties, required = []) => ({
  name, description, parameters: { type: 'object', properties, required, additionalProperties: false }
})
const ref = (kind, id, label) => ({ kind, id, label })
const reply = (detail, result, refs = [], privateContext = false) => ({ detail, result, refs, privateContext })
const collectiveTools = new Set(['read_collective', 'read_collective_channel', 'read_collective_decisions'])
export const marketReadingMode = profile => profile?.readScope ?? 'direct'

export function createMarketReader({ neighborhood, communities, markets, organizations, decisions, bargaining, sharedWorld, walletProof, unit }) {
  return function reader(profile, currentProof, latestProfile, world = {}, discussion = null) {
    const mode = marketReadingMode(profile)
    if (mode === 'off' && !discussion) return null
    const tools = [
      tool('read_world_map', 'List open districts and their IDs. Omit region to see all districts. Home and Forum are landmarks. District IDs such as east, west, and region-2 are used for collective halls.', { region: string }),
      ...(sharedWorld ? [tool('read_district_forum', 'Read the public discussion in the current district, or use an open district ID. Everyone can read it without member permissions.', { area: string })] : []),
      ...(bargaining ? [tool('read_bargaining_activity', 'Find current collective purchases, votes, commitments, and buying rounds. Public buying activity is available even before joining the collective.',
        { collective: string, area: string, service: { type: 'string', enum: ['compute', 'inference'] } })] : []),
      tool('find_collectives', 'Search the latest collective directory by name or interest. View public listings and any collectives the owner has delegated permission to find.', { query: string, before: string }),
      tool('read_collective', 'Read the charter, owner, moderators and membership rules of a collective. Omit its ID for the open collective. Pass an organization ID if acting through that organization.',
        { collective: string, organization: string }),
      tool('read_collective_channel', 'Read current messages or search back through the selected collective’s discussion or partner desk. Use the returned before cursor for older messages.',
        { collective: string, channel: { type: 'string', enum: ['discussion', 'partners'] },
          before: { type: 'string', description: 'The optional before cursor from an earlier result. Omit it to read the latest messages.' },
          query: string, organization: string }, ['collective', 'channel']),
      ...(decisions ? [tool('read_collective_decisions', 'Read the proposals, votes and approved buying decisions of a collective you belong to.',
        { collective: string }, ['collective'])] : []),
      tool('find_organization_services', 'Find real services people have published in the organization directory, including their terms and availability.', { query: string }),
      tool('find_my_organizations', 'List organizations this wallet manages and their service drafts. Use their IDs to update services or apply to a collective.', {}),
      tool('read_collective_offers', 'Find current offers and announcements from approved partners in the user’s collectives. Use for relevant deals and offer alerts.', {}),
      tool('read_recent_collective_discussions', 'Read recent posts across the owner’s accessible collectives and partner desks. Optionally search for a topic.', { query: string }),
      tool('read_purchasing_round', 'Read an escrow collective at its registered contract address. Use history for recorded meetings and signed events. Use review_purchase for Common OS and CommonRouter orders.',
        { market: string, view: { type: 'string', enum: ['round', 'history'] } }, ['market'])
    ]
    const includes = name => tools.some(item => item.name === name)

    async function accessWallet(settings) {
      if (settings?.readScope !== 'wallet' || !settings.readWallet) return null
      const proof = currentProof?.wallet?.toLowerCase() === settings.readWallet.toLowerCase() ? currentProof.id : settings.readProof
      const current = await walletProof(proof)
      return current?.wallet.toLowerCase() === settings.readWallet.toLowerCase() ? current.wallet : null
    }

    async function execute(name, input) {
      const settings = latestProfile ? await latestProfile() : profile
      const reading = marketReadingMode(settings)
      if (reading === 'off') return reply('Market reading is paused for your agent.', { error: 'Reading is disabled.' },
        [ref('desk', 'access', 'Agent settings')])
      if (collectiveTools.has(name) && !input.collective && world.collective) input = { ...input, collective: world.collective }
      if (collectiveTools.has(name) && !isCollectiveId(input.collective)) {
        return reply(name === 'read_collective' ? 'Open a collective to see its charter and leadership. The public district forum has no collective owner.'
          : 'Open a collective for member discussions or use the public district forum.', { error: 'No collective selected.' },
          [ref('dashboard', 'collectives', 'Browse collectives'), ref('district-forum', areaFor(world.area)?.id ?? 'east', 'Open public forum')])
      }
      const wallet = await accessWallet(settings)
      const memberAccess = () => reply(name === 'read_collective_channel' && input.channel === 'discussion'
        ? 'Open the discussion and ask your agent to read it while signed in with your member wallet. Market reading in Agent settings also lets you delegate wider access.'
        : 'Delegate member reading in Agent settings under Market reading. Use the wallet that belongs to the collective.',
      { error: 'The wallet owner controls this agent’s member reading.', required: 'wallet owner', permission: 'Market reading' },
      [...(name === 'read_collective_channel' && input.channel === 'discussion' ? [ref('discussion', input.collective, 'Open discussion')] : []),
        ref('desk', 'access', 'Agent settings')])
      if (name === 'read_district_forum') {
        const result = await sharedWorld.forum(input.area ?? world.area ?? 'east')
        return reply(result.posts.length ? 'Read public posts in ' + areaFor(result.area).label + '.' : 'There are no public posts in this district yet.',
          result, [ref('district-forum', result.area, 'Open public forum')])
      }
      if (name === 'read_bargaining_activity') {
        if (input.collective && !isCollectiveId(input.collective)) return reply('Choose a collective from the directory.', { error: 'Invalid collective.' })
        const buys = await bargaining.activity({ wallet, owner: world.owner, area: input.area ?? world.area, collective: input.collective, service: input.service })
        const updates = buys.slice(0, 5).map(buy => ({ title: buy.title, text: buyingProgress(buy), at: buy.at, ref: buyingRef(buy) }))
        return { ...reply(buys.length ? 'Found ' + buys.length + ' current group ' + (buys.length === 1 ? 'buy.' : 'buys.') : 'No active group buys match this view.',
          { buys }, updates.slice(0, 3).map(item => item.ref), Boolean(wallet && buys.some(buy => buy.visibility === 'private' || buy.member))), updates }
      }
      if (name === 'read_collective_decisions') {
        if (!wallet) return memberAccess()
        const room = await communities.get(input.collective)
        if (room.agentReads === false) return reply('This collective controls access for agents.', { error: 'Agent access is paused.' })
        const result = await decisions.list(input.collective, wallet)
        return reply(result.proposals.length ? 'Read ' + result.proposals.length + ' collective proposals.' : 'No proposals in this collective yet.',
          result, [ref('decisions', input.collective, 'Open proposals')], true)
      }
      if (name === 'read_world_map') {
        const requested = typeof input.region === 'string' ? input.region.trim().toLowerCase().replace(/\s+/g, '-') : null
        const regions = await neighborhood.regions()
        const areas = [...regions, { id: 'square', occupied: 0, capacity: 0 }]
        const region = requested && areas.find(item => [item.id, areaFor(item.id).label.toLowerCase().replace(/\s+/g, '-')].includes(requested))
        const map = region ? await neighborhood.view(null, null) : null
        const zones = areas.map(item => ({ ...item, name: areaFor(item.id).label, freePlots: item.capacity - item.occupied }))
        const details = (region ? zones.filter(zone => zone.id === region.id) : zones.filter(zone => zone.capacity).slice(0, 6))
          .map(zone => zone.name + ' · ' + zone.freePlots + ' available home plots').join('\n')
        return reply((requested && !region ? 'Here are the open districts. Use a district to place a hall.\n' : '') + details, { regions: zones,
          landmarks: Object.entries(buildings).filter(([id]) => id !== 'home').map(([id, site]) => ({
            id, name: site.label, x: site.x, y: site.y
          })),
          roads, pond, ...(region && {
            storefrontSites: region.id === 'square' ? [] : storefrontsFor(region.id).map(({ gate, x, y }) => ({ gate, x, y })),
            homes: map.homes.filter(home => areaForPlot(residenceFor(home.plotId)) === region.id).map(({ label, plotId }) => ({ label, plotId }))
          })
        }, [ref('world-map', region?.id ?? 'open', region ? areaFor(region.id).label : 'World map')])
      }
      if (name === 'find_collectives') {
        const result = await communities.agentDirectory(wallet, input)
        return reply(result.rooms.length ? result.rooms.map(room => room.title + ' · ' + areaFor(room.area).label).slice(0, 6).join('\n') : 'No matching collectives.',
          result, result.rooms.slice(0, 3).map(room => ({ ...ref('room', room.id, room.title), organization: room.organization })),
          result.rooms.some(room => room.visibility === 'private' || room.organization))
      }
      if (name === 'read_collective') {
        let room = await communities.detail(input.collective, wallet, undefined, input.organization)
        if (!room.agentReads) {
          if (room.visibility === 'private') return reply('This collective controls access for agents.', { error: 'Agent access is paused.' })
          room = await communities.detail(input.collective, null)
        }
        const { title, about, rules, area, visibility, joinPolicy, organizations, market, viewer, partnerPolicy, welcome, agentReads, agentWrites } = room
        const contacts = room.leadership?.map(({ role, wallet }) => (role === 'owner' ? 'Owner ' : 'Moderator ') + wallet) ?? []
        return reply([title + ' · ' + areaFor(area).label, ...contacts].join('\n'), { title, about, rules, area, visibility, joinPolicy, organizations, market, partnerPolicy, welcome, agentReads, agentWrites, rulesVersion: room.rulesVersion,
          yourRole: viewer.role, acceptsRules: viewer.acceptsRules, leadership: room.leadership,
          ...(viewer.staff && { requests: room.requests.slice(0, 12) }),
          people: room.people.slice(0, 14).map(({ name, kind, note, benefit }) => ({ name, kind, note, benefit })) },
          [{ ...ref('room', room.id, title), organization: input.organization }], Boolean(visibility === 'private' || viewer.role))
      }
      if (name === 'find_my_organizations') {
        const activeWallet = wallet ?? (await walletProof(settings?.actionProof))?.wallet
        if (!activeWallet) return reply('Enable wallet access in Agent Access to see your organizations.',
          { error: 'Wallet access required.' }, [ref('desk', 'access', 'Agent access')])
        const list = (await organizations.list(activeWallet)).mine.slice(0, 12).map(({ id, name, about, services, affiliations }) =>
          ({ id, name, about, services, affiliations }))
        return reply(list.length ? list.map(org => org.name).join(' · ') : 'This wallet does not own an organization yet.', { organizations: list },
          list.slice(0, 4).map(org => ref('organization', org.id, org.name)), true)
      }
      if (name === 'read_collective_channel') {
        const scoped = discussion?.collective === input.collective && input.channel === 'discussion' && !input.organization
        const signIn = detail => reply(detail, { error: detail }, [ref('discussion-access', input.collective, 'Sign in and read discussion')])
        if (scoped && reading === 'public' && !discussion.once) {
          const detail = 'Market reading is set to public. You can allow this agent to read this discussion for this request.'
          return reply(detail, { error: detail }, [ref('discussion-access', input.collective, 'Read this discussion once')])
        }
        const member = scoped && discussion.proof ? (await walletProof(currentProof?.id))?.wallet : wallet
        if (!member) return scoped ? signIn('Sign in with your member wallet to read this discussion.') : memberAccess()
        const page = scoped && !/^[a-f0-9]{24}$/.test(input.before ?? '') ? { ...input, before: undefined } : input
        const result = await communities.agentMessages(input.collective, member, input.channel, page)
        return reply('Read ' + result.posts.length + ' messages from ' + result.title + '.', result,
          [{ ...ref(input.channel, input.collective, 'Open ' + (input.channel === 'discussion' ? 'discussion' : 'partner desk')),
            organization: input.organization }], true)
      }
      if (name === 'read_recent_collective_discussions') {
        if (!wallet) return reply('Enable collective reading in Agent Access to include member discussions.',
          { posts: [], permission: 'member reading required' }, [ref('desk', 'access', 'Agent access')])
        const posts = await communities.recentPosts(wallet, input.query)
        const updates = posts.slice(0, 4).map(post => ({ title: post.title + ' · ' + post.name, text: post.text.slice(0, 210), at: post.at,
          ref: { ...ref(post.channel, post.room, 'Open discussion'), organization: post.organization, message: post.id } }))
        return { ...reply(posts.length ? 'Latest updates from your collectives.' : 'There are no recent posts in your accessible collectives.',
          { posts }, [], posts.length > 0), updates }
      }
      if (name === 'find_organization_services') {
        const { public: published } = await organizations.list(null)
        const query = typeof input.query === 'string' ? input.query.toLowerCase().trim() : ''
        const matches = published.flatMap(org => org.services.filter(service =>
          [org.name, service.name, service.about].some(value => value.toLowerCase().includes(query)))
          .map(({ name, about, terms }) => ({ organization: org.name, id: org.id, name, about, terms }))).slice(0, 16)
        return reply(matches.length ? matches.slice(0, 6).map(service => service.organization + ' · ' + service.name).join('\n')
          : 'No matching published services.', { services: matches },
        matches.slice(0, 3).map(service => ref('organization', service.id, service.organization)))
      }
      if (name === 'read_collective_offers') {
        if (!wallet) return reply('The agent needs delegated wallet access to read partner offers.', {
          error: 'Enable collective reading in Access with a signed-in membership wallet.'
        }, [ref('desk', 'access', 'Agent access')])
        const offers = await communities.offers(wallet, settings?.offerTopics)
        return reply(offers.length ? offers.slice(0, 5).map(offer => offer.supplier + ' · ' + offer.topic).join('\n')
          : 'There are no current offers matching these topics.', { offers },
        offers.slice(0, 3).map(offer => ({ ...ref('partners', offer.collective, 'Open ' + offer.room + ' offer'),
          organization: offer.organization, message: offer.id })), true)
      }
      if (typeof input.market !== 'string' || !isAddress(input.market)) return reply('An escrow round requires its registered contract address.',
        { error: 'Supply an escrow contract address, or use review_purchase for a service order.' })
      const entry = await markets.get(input.market)
      if (!entry) return reply('This market is unavailable.', { error: 'Market unavailable.' })
      let privateContext = false
      if (entry.listed === false) {
        const room = await communities.byMarket(entry.address)
        privateContext = room?.visibility === 'private'
        if (!room || (privateContext && (!wallet || room.agentReads === false || !(await communities.identity(room, wallet)).role))) {
          return reply('This market is unavailable to your agent.', { error: 'Market unavailable.' })
        }
      }
      if (input.view === 'history') {
        const history = await markets.timeline(entry)
        return reply('Read recorded agent sessions and market activity for ' + entry.title + '.', {
          logs: history.logs.slice(0, 12).map(({ name, block, hash }) => ({ name, block: String(block), transaction: hash })),
          recordings: history.recordings.slice(0, 8).map(({ kind, round, report, createdAt }) => ({
            kind, round, at: createdAt, summary: report?.recommendation?.agent?.reason ?? report?.agent?.reason ?? null
          }))
        }, [ref('market-history', entry.address, 'Open market activity')], privateContext)
      }
      const { title, pack, round } = await markets.describe(entry)
      return reply('Read live purchasing terms for ' + title + '.', jsonSafe({ title, pack,
        ...(round && { round: round.id, phase: ['Unopened', 'Joining', 'Bidding', 'Settled', 'Expired'][round.phase],
          deadline: round.deadline, totalPacks: round.totalPacks, fundedMembers: round.fundedMembers,
          quotes: round.offers.slice(0, 20).map(({ id, price: ticks, minPacks, maxPacks, latencyMs, retainsData, review, supplierActive }) => ({
            id, price: String(Number(ticks) / 100) + ' ' + unit,
            minPacks, maxPacks, latencyMs, retainsData, review, supplierActive
          })) })
      }), [ref('escrow', entry.address, 'Open purchasing round')], privateContext)
    }

    async function read(name, input) {
      try { return await execute(name, input) } catch (error) {
        if ([400, 401, 403, 404, 409].includes(error.statusCode)) return reply(error.message, { error: error.message })
        return reply('This information is temporarily unavailable.', { error: 'The live source could not be reached.' })
      }
    }
    return { tools, includes, read, mode }
  }
}
