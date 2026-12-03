import { buildings, districts, homePlots, storefrontPlots, supplierPlots } from './town-map.js'
import { collectiveInterests } from './interests.js'
import { rankNeighbors, rankPlots, residenceFor } from './neighborhood.js'

const phases = ['Awaiting a round', 'Accepting commitments', 'Bidding', 'Settled', 'Expired']

function address(value) {
  return /^0x[0-9a-f]{40}$/i.test(value) && !/^0x0{40}$/i.test(value) ? value.toLowerCase() : null
}

function place(items, plots, priority) {
  const visible = items.slice(0, plots.length)
  const needed = items.find(item => item.key === priority)
  if (needed && !visible.includes(needed)) visible[visible.length - 1] = needed
  return visible.map((item, index) => ({ ...plots[index], ...item }))
}

function storefrontsFor(market, round, hall) {
  if (!round) return []
  const byDistance = (a, b) => Math.hypot(a.x - hall.x, a.y - hall.y) - Math.hypot(b.x - hall.x, b.y - hall.y)
  const plots = [...storefrontPlots, ...supplierPlots].sort(byDistance)
  const applications = (market.storefronts ?? []).filter(item => item.status === 'approved')
    .sort((a, b) => b.yes - a.yes || a.no - b.no)
  return applications.slice(0, 4).map((item, index) => ({
    ...plots[index], kind: plots[index].kind ?? (index ? 'glasshouse' : 'tilehouse'),
    key: address(item.supplier), label: item.name, offerId: item.bid, tab: 'market',
    status: 'Collective-approved', sign: 'glass', color: flag(address(item.supplier))
  }))
}

const flags = ['#cb7456', '#a687ce', '#589f89', '#d2a446', '#6798c6', '#c76d93']

function flag(key) {
  const value = Array.from(key).reduce((sum, digit) => sum + digit.charCodeAt(0), 0)
  return flags[value % flags.length]
}

export function projectWorld({ entries, selected, market, wallet, homeLabel, affiliations = [], follows = [],
  interests = [], peopleFollowed = [], land = {}, previewPlot, invitePreview, invitePlot, seed = '', recommendations = [] }) {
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
  const regionHalls = place(collectives, districts, current).filter(item => item.standing)
  const plotOptions = rankPlots(parcels, rankNeighbors(parcels, relationships), { home: land.owned, invitation, landmarks: regionHalls, seed })
  const publicHome = parcels.find(record => address(record.wallet) === viewer)
  const selectedPlot = plotOptions.find(plot => plot.plotId === (invitation ? invitePlot : previewPlot))
  const home = selectedPlot ?? (invitation ? plotOptions[0] : residenceFor(land.owned) ?? plotOptions[0])
  const inviterPlot = signedHost ? residenceFor(signedHost.plotId) : previewHost || null
  const people = rankNeighbors(parcels, { ...relationships, around: home })
  const distanceToHome = plot => home ? Math.hypot(plot.x - home.x, plot.y - home.y) : 0
  const nearestHalls = [...homePlots].sort((a, b) => distanceToHome(a) - distanceToHome(b))
  const neighbors = neighborhood.slice(0, nearestHalls.length).map((item, index) => ({
    ...nearestHalls[index], ...item, kind: index ? 'stonehouse' : 'tilehouse', sign: 'wood'
  }))
  const nearbyKeys = new Set(neighbors.map(item => item.key))
  const activeCollectives = place(collectives.filter(item => !nearbyKeys.has(item.key) && (item.standing || item.selected)), districts, current)
    .map((item, index) => ({ ...item, kind: index === 0 ? 'tower' : index % 2 ? 'tilehouse' : 'tower' }))
  const hall = [...neighbors, ...activeCollectives].find(item => item.key === current) ?? buildings.market
  const storefronts = storefrontsFor(selectedMarket, round, hall)
  const namedPeople = people.slice(0, 6).map(person => ({
    ...person.plot, key: 'neighbor/' + person.wallet.toLowerCase(), tab: 'neighbor', person,
    label: person.label || person.wallet.slice(0, 6) + '…' + person.wallet.slice(-4), status: person.reason,
    design: person.design, inviter: person.host
  }))
  const focus = inviterPlot && home ? { x: (inviterPlot.x + home.x) / 2, y: (inviterPlot.y + home.y) / 2 }
    : home && { x: home.x < 780 ? 456 : home.x > 1020 ? 1344 : 900, y: home.road - 62 }
  return {
    context: [current, round?.id, viewer, home?.gate].join('/'),
    neighborhood, people, home, plotOptions, inviterPlot, focus, preview: home?.plotId !== land.owned,
    delegated: collectives.some(item => memberships.get(item.key)?.delegated),
    landmarks: [
      ...(home ? [{ ...home, key: 'home', tab: 'home', label: homeLabel || publicHome?.label || buildings.home.label,
        status: home.plotId === land.owned ? 'Published home' : 'Home preview', design: publicHome?.design, color: neighbors[0]?.color }] : []),
      { ...buildings.vault, key: 'vault', tab: 'collectives' },
      { ...buildings.forum, key: 'forum', tab: 'forum' },
      { ...buildings.market, key: 'market', tab: 'market' },
      ...neighbors,
      ...activeCollectives,
      ...storefronts,
      ...namedPeople,
      ...(previewHost ? [{ ...previewHost, key: 'inviter-preview', tab: 'inviter-preview', inviter: true,
        label: invitePreview.label || 'Your inviter', status: 'Invited you · Home preview' }] : [])
    ],
    caption: suspended ? 'Renewal payments to the incumbent are suspended.'
      : inviterPlot ? 'You’re visiting your inviter’s neighborhood.'
      : neighbors.length || people.length ? 'Your follows, collectives and interests shape this neighborhood.'
      : 'Visit a collective or choose interests to explore your neighborhood.'
  }
}
