import { buildings, districts, homePlots, storefrontPlots, supplierPlots } from './town-map.js'
import { collectiveInterests } from './interests.js'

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

export function projectWorld({ entries, selected, market, wallet, homeLabel, affiliations = [], follows = [], interests = [] }) {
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
  for (const entry of entries) {
    const key = address(entry.address)
    if (!key || seen.has(key)) continue
    seen.add(key)
    const membership = memberships.get(key)
    const topics = collectiveInterests(entry, interests)
    const standing = membership?.status || (follows.includes(key) ? 'following' : topics.length ? 'related' : null)
    const status = standing === 'funded' ? 'Your funded commitment'
      : standing === 'settled' ? 'Your past purchase' : standing === 'following' ? 'Following'
      : standing === 'related' ? topics.join(' · ')
      : key === current ? deadlineReached ? 'Deadline reached' : phases[round?.phase ?? 0] : null
    collectives.push({
      key, label: entry.title, topics, tab: 'collectives', sign: 'glass', status, standing,
      selected: key === current, color: standing ? flag(key) : null
    })
  }

  const rank = { funded: 0, settled: 1, following: 2, related: 3 }
  const neighborhood = collectives.filter(item => item.standing)
    .sort((a, b) => rank[a.standing] - rank[b.standing] || b.topics.length - a.topics.length)
  const neighbors = neighborhood.slice(0, homePlots.length).map((item, index) => ({ ...homePlots[index], ...item, kind: index ? 'stonehouse' : 'tilehouse', sign: 'wood' }))
  const nearbyKeys = new Set(neighbors.map(item => item.key))
  const activeCollectives = place(collectives.filter(item => !nearbyKeys.has(item.key)), districts, current).map((item, index) => ({
    ...item, kind: index === 0 ? 'tower' : index % 2 ? 'tilehouse' : 'tower'
  }))
  const hall = [...neighbors, ...activeCollectives].find(item => item.key === current) ?? buildings.market
  const storefronts = storefrontsFor(selectedMarket, round, hall)
  const occupied = new Set(storefronts.map(item => item.gate))
  const hiddenCollectives = collectives.length - activeCollectives.length - neighbors.length
  return {
    context: [current, round?.id, viewer].join('/'),
    neighborhood,
    delegated: collectives.some(item => memberships.get(item.key)?.delegated),
    landmarks: [
      { ...buildings.home, key: 'home', tab: 'home', label: homeLabel || buildings.home.label, color: neighbors[0]?.color },
      { ...buildings.vault, key: 'vault', tab: 'collectives' },
      { ...buildings.forum, key: 'forum', tab: 'forum' },
      { ...buildings.market, key: 'market', tab: 'market' },
      ...neighbors,
      ...activeCollectives,
      ...storefronts
    ],
    neighboringBuildings: homePlots.slice(neighbors.length),
    emptyPlots: [...districts.slice(activeCollectives.length), ...supplierPlots.filter(plot => !occupied.has(plot.gate))],
    caption: suspended ? 'Renewal payments to the incumbent are suspended.'
      : hiddenCollectives ? 'Open Collectives or Market to see every listing.'
      : neighbors.length ? 'Your collectives and interests shape this neighborhood.'
      : selectedMarket?.title && round ? 'Storefronts appear near a collective when its members approve them.'
      : 'Choose a collective to see its supplier plots.'
  }
}
