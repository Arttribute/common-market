import { buildings, districts, homePlots, storefrontsFor, supplierPlots } from './town-map.js'
import { collectiveInterests } from './interests.js'
import { rankNeighbors, rankPlots, residenceFor, worldRegions } from './neighborhood.js'
import { areaForPlot, areaFor, regionNumber } from './areas.js'

const phases = ['Awaiting a round', 'Accepting commitments', 'Bidding', 'Settled', 'Expired']

function address(value) {
  return /^0x[0-9a-f]{40}$/i.test(value) && !/^0x0{40}$/i.test(value) ? value.toLowerCase() : null
}

const flags = ['#cb7456', '#a687ce', '#589f89', '#d2a446', '#6798c6', '#c76d93']
const hallLots = {
  west: [districts[1], homePlots[0], districts[2], districts[3]],
  east: [districts[0], homePlots[1], districts[4]], square: []
}

function flag(key) {
  const value = Array.from(key).reduce((sum, digit) => sum + digit.charCodeAt(0), 0)
  return flags[value % flags.length]
}

export function projectWorld({ entries, selected, market, wallet, homeLabel, affiliations = [], follows = [],
  interests = [], peopleFollowed = [], land = {}, previewPlot, invitePreview, invitePlot, seed = '', recommendations = [],
  district, communities, partners = [], communityId, room, serviceProducts = [] }) {
  const current = address(selected)
  const viewer = address(wallet)
  const selectedMarket = current && address(market?.address) === current ? market : null
  const round = selectedMarket?.round
  const account = viewer && address(selectedMarket?.account?.wallet) === viewer ? selectedMarket.account : null
  const deadlineReached = Boolean(round && Number(round.deadline) <= Number(round.timestamp) && round.phase < 3)
  const memberships = new Map(viewer ? affiliations.map(item => [address(item.address), item]) : [])
  if (account && round) {
    if (Number(account.mandate?.deposit) > 0) {
      memberships.set(current, { status: 'funded', delegated: [1, 2].includes(round.phase)
        && !deadlineReached && Boolean(address(account.mandate.delegate)) })
    } else if (Number(account.lastAllocation) > 0) memberships.set(current, { status: 'settled', delegated: false })
    else memberships.delete(current)
  }

  const suspended = round?.phase === 2 && round.strikeActive
  const collectives = []
  const seen = new Set()
  const recommendedBy = (kind, key) => recommendations.find(item => item.kind === kind && address(item.target) === key)?.source.title
  for (const entry of entries) {
    const key = address(entry.address)
    if (!key || seen.has(key)) continue
    seen.add(key)
    const membership = memberships.get(key)
    const topics = collectiveInterests(entry, interests)
    const sponsor = recommendedBy('collective', key)
    const standing = membership?.status || (follows.includes(key) ? 'following' : sponsor ? 'recommended' : topics.length ? 'related' : null)
    const status = standing === 'funded' ? 'Your funded commitment'
      : standing === 'settled' ? 'Your past purchase' : standing === 'following' ? 'Following'
      : standing === 'recommended' ? 'Recommended by ' + sponsor
      : standing === 'related' ? topics.join(' · ')
      : key === current ? deadlineReached ? 'Deadline reached' : phases[round?.phase ?? 0] : null
    collectives.push({
      key, label: entry.title, topics, tab: 'collectives', sign: 'glass', status, standing,
      selected: key === current, color: standing ? flag(key) : null
    })
  }

  const rank = { funded: 0, settled: 1, following: 2, recommended: 3, related: 4 }
  const neighborhood = collectives.filter(item => item.standing)
    .sort((a, b) => rank[a.standing] - rank[b.standing] || b.topics.length - a.topics.length)
  const parcels = land.homes ?? []
  const hostWallet = address(land.invitation?.wallet)
  const signedHost = hostWallet && hostWallet !== viewer ? parcels.find(record => address(record.wallet) === hostWallet) : null
  const previewHost = !signedHost && invitePreview && (parcels.some(record => record.plotId === invitePreview.plotId)
    ? rankPlots(parcels, [], { invitation: invitePreview })[0] : residenceFor(invitePreview.plotId))
  const invitation = signedHost || previewHost
  const relationships = {
    wallet, interests, follows: peopleFollowed, invitedBy: land.invitedBy, visiting: signedHost?.wallet,
    recommended: recommendations.filter(item => item.kind === 'person'),
    members: memberships.has(current) ? (round?.members ?? []).filter(member =>
      Number(member.deposit) > 0 || Number(member.allocatedPacks) > 0).map(member => member.owner) : []
  }
  const publicRooms = communities ?? entries.map(entry => ({ id: entry.address.toLowerCase(), market: entry.address,
    title: entry.title, area: 'east', visibility: 'public' }))
  const privateRoom = room?.visibility === 'private' && room.viewer?.role ? room : null
  const regions = land.regions ?? worldRegions(parcels, publicRooms.map(room => room.area))
  const roomLots = regions.flatMap(({ id }) => {
    const plots = hallLots[id] ?? [...districts, ...homePlots]
    const halls = publicRooms.filter(room => room.visibility === 'public' && room.area === id)
    if (privateRoom?.area === id) halls.push(privateRoom)
    return halls
      .slice(0, plots.length).map((room, index) => ({ ...plots[index], room, ...(regionNumber(id) > 1 && { region: id }) }))
  })
  const regionHalls = neighborhood.flatMap(item => roomLots.filter(lot => address(lot.room.market) === item.key)
    .map(lot => ({ ...lot, standing: item.standing })))
  const rankedPlots = rankPlots(parcels, rankNeighbors(parcels, relationships), { home: land.owned, invitation, landmarks: regionHalls, seed, regions })
  const inviterPlot = signedHost ? residenceFor(signedHost.plotId) : previewHost || null
  const area = district === 'square' || regions.some(region => region.id === district) ? district : null
  const localOptions = inviterPlot || area ? rankedPlots.filter(plot => areaForPlot(plot) === (inviterPlot ? areaForPlot(inviterPlot) : area)) : []
  const plotOptions = localOptions.length ? localOptions : rankedPlots
  const publicHome = parcels.find(record => address(record.wallet) === viewer)
  const selectedPlot = plotOptions.find(plot => plot.plotId === (invitation ? invitePlot : previewPlot))
  const owned = residenceFor(publicHome?.plotId ?? (land.wallet && address(land.wallet) !== viewer ? null : land.owned))
  const home = selectedPlot ?? (invitation || (area && areaForPlot(owned) !== area) ? plotOptions[0] : owned ?? plotOptions[0])
  const agentHome = { ...(owned ?? home ?? buildings.home), label: publicHome?.label || homeLabel || buildings.home.label, claimed: Boolean(owned) }
  const focus = areaFor(inviterPlot && localOptions.length ? areaForPlot(inviterPlot) : area ?? areaForPlot(home)) ?? areaFor('square')
  const people = rankNeighbors(parcels, { ...relationships, around: home })
  const residentLots = parcels.flatMap(record => {
    const plot = residenceFor(record.plotId)
    if (!plot || areaForPlot(plot) !== focus.id) return []
    const wallet = address(record.wallet)
    const mine = wallet === viewer && home?.plotId === record.plotId
    const person = people.find(item => address(item.wallet) === wallet) ?? { ...record, plot, reason: 'District resident' }
    return [{ ...plot, key: mine ? 'home' : 'neighbor/' + wallet, tab: mine ? 'home' : 'neighbor', person,
      resident: true, label: record.label || record.name || record.wallet.slice(0, 6) + '…' + record.wallet.slice(-4),
      status: mine ? 'Published home' : null, design: record.design, inviter: wallet === hostWallet }]
  })
  const halls = roomLots.filter(lot => lot.room.area === focus.id).map(({ room, ...plot }, index) => ({
    ...plot, key: 'community/' + room.id, communityId: room.id, marketAddress: address(room.market), tab: 'community',
    label: room.title, kind: index % 2 ? 'tilehouse' : 'tower', status: 'Collective hall', sign: 'glass',
    selected: communityId === room.id || (current && current === address(room.market)), color: flag(room.id)
  }))
  const commerceSites = { inference: supplierPlots[2], compute: supplierPlots[3] }
  const serviceLandmarks = serviceProducts.flatMap(product => {
    const plot = commerceSites[product.id]
    return plot ? [{ ...plot, key: product.id, label: product.name,
      tab: 'market', status: product.unit, service: product.id, kind: product.id === 'compute' ? 'tilehouse' : 'glasshouse',
      sign: 'glass', color: flag(product.id) }] : []
  })
  const services = serviceLandmarks.filter(place => focus.id === 'east' || regionNumber(focus.id) > 1)
  const partnerSites = focus.id === 'square' ? [] : storefrontsFor(focus.id)
  const reserved = new Set(partners.filter(partner => partner.area === focus.id && partner.gate).map(partner => partner.gate))
  const available = partnerSites.filter(place => !reserved.has(place.gate))
  const shops = partners.filter(partner => partner.area === focus.id).flatMap(partner => {
    const site = partner.gate ? partnerSites.find(place => place.gate === partner.gate) : available.shift()
    return site ? [{ ...site, key: 'partner/' + partner.id, label: partner.name, status: 'Collective partner',
      tab: 'community', communityId: partner.community, kind: site.kind || 'glasshouse', sign: 'glass' }] : []
  })
  const preview = home?.plotId !== owned?.plotId
  const homePreview = preview && home && areaForPlot(home) === focus.id && { ...home, key: 'home', tab: 'home', preview,
    label: homeLabel || publicHome?.label || buildings.home.label, status: 'Home preview' }
  return {
    context: [current, round?.id, viewer, home?.gate, focus.id].join('/'),
    neighborhood, people, home, agentHome, plotOptions, inviterPlot, focus, area: focus, preview, serviceLandmarks, regions,
    delegated: collectives.some(item => memberships.get(item.key)?.delegated),
    landmarks: [
      { ...buildings.vault, key: 'vault', tab: 'collectives' },
      { ...buildings.forum, key: 'forum', tab: 'forum' },
      { ...buildings.market, key: 'market', tab: 'market' },
      ...halls, ...services, ...shops, ...residentLots,
      ...(homePreview ? [homePreview] : []),
      ...(previewHost && areaForPlot(previewHost) === focus.id ? [{ ...previewHost, key: 'inviter-preview', tab: 'inviter-preview', inviter: true,
        label: invitePreview.label || 'Your inviter', status: 'Invited you · Home preview' }] : [])
    ],
    caption: suspended ? 'Renewal payments to the incumbent are suspended.'
      : inviterPlot ? 'Visiting your inviter in the ' + focus.label + '.'
      : focus.label + ' · Homes and halls are shared by everyone here.'
  }
}
