import { residences, routeBetween } from './town-map.js'
import { areaForPlot, regionNumber } from './areas.js'

const addresses = value => value?.toLowerCase() ?? ''
const byId = new Map(residences.map(plot => [plot.plotId, plot]))
const buildable = residences.filter(plot => plot.plotId !== 'square')

export function worldRegions(records, pinned = []) {
  const occupied = new Map()
  let population = 0
  let highest = 1
  for (const item of records) {
    const plot = residenceFor(item.plotId)
    if (!plot || plot.plotId === 'square') continue
    const district = areaForPlot(plot)
    highest = Math.max(highest, regionNumber(district))
    occupied.set(district, (occupied.get(district) ?? 0) + 1)
    population++
  }
  const frontier = Math.max(highest, ...pinned.map(regionNumber), 1 + Math.floor(population / (buildable.length - 3)))
  const districts = ['west', 'east', ...Array.from({ length: frontier - 1 }, (_, index) => 'region-' + (index + 2))]
  return districts.map(id => {
    const capacity = regionNumber(id) > 1 ? buildable.length : buildable.filter(plot => areaForPlot(plot) === id).length
    return { id, occupied: occupied.get(id) ?? 0, capacity }
  })
}

function regionalPlot(region, plot) {
  return { ...plot, region, plotId: region + '/' + plot.plotId }
}

export function neighborhoodMessage({ action, chain, wallet, signedAt, plot, invite, design, label }) {
  return ['Common Market neighborhood', 'Action ' + action, 'Chain ' + chain, 'Wallet ' + addresses(wallet),
    'Signed at ' + signedAt, 'Plot ' + (plot || 'none'), 'Invitation ' + (invite || 'none'),
    'Name ' + JSON.stringify(label || ''), 'Building ' + JSON.stringify(design ?? null)].join('\n')
}

export function rankNeighbors(records, { wallet, interests = [], follows = [], members = [], invitedBy, visiting,
  recommended = [], around }) {
  const viewer = addresses(wallet)
  const sharedMembers = new Set(members.map(addresses))
  const peopleFollowed = new Set(follows.map(addresses))
  return records.flatMap(record => {
    const person = addresses(record.wallet)
    const plot = residenceFor(record.plotId)
    if (!person || person === viewer || !plot) return []
    const topics = (record.interests ?? []).filter(interest => interests.includes(interest))
    const union = new Set([...interests, ...(record.interests ?? [])]).size
    const host = person === addresses(visiting)
    const invitation = person === addresses(invitedBy) || Boolean(record.invited)
    const following = peopleFollowed.has(person)
    const mutual = sharedMembers.has(person)
    const sponsor = recommended.find(item => addresses(item.target) === person)?.source.title
    const nearby = around && walkingDistance(around, plot) <= 260
    const score = (host ? 100 : 0) + (invitation ? 40 : 0) + (following ? 24 : 0) + (sponsor ? 20 : 0) + (mutual ? 16 : 0)
      + (union ? 12 * topics.length / union : 0)
    if (!score && !nearby) return []
    return [{ ...record, topics, score, plot, host,
      reason: host ? 'Your inviter' : invitation ? 'Invitation' : following ? 'Following' : sponsor ? 'Recommended by ' + sponsor
        : mutual ? 'Shared collective' : topics.join(' · ') || 'Nearby resident' }]
  }).sort((a, b) => b.score - a.score || addresses(a.wallet).localeCompare(addresses(b.wallet)))
}

const travel = new Map()

function walkingDistance(from, to) {
  if ((from.region ?? '') !== (to.region ?? '')) return 4000 + Math.abs(regionNumber(from.region) - regionNumber(to.region)) * 400
  const key = [from.gate, to.gate].sort().join('/')
  if (!travel.has(key)) travel.set(key, routeBetween(from.gate, to.gate)?.length ?? Infinity)
  return travel.get(key)
}

function startingPlot(seed) {
  let hash = 2166136261
  for (const digit of seed) hash = Math.imul(hash ^ digit.charCodeAt(0), 16777619)
  return residences[1 + (hash >>> 0) % (residences.length - 1)]
}

export function rankPlots(records, ranked, { home, invitation, landmarks = [], seed = '', regions = worldRegions(records) } = {}) {
  const occupied = new Set(records.map(record => record.plotId))
  const host = invitation && residenceFor(invitation.plotId)
  const localHalls = landmarks.filter(item => item.standing).slice(0, 4)
  const people = ranked.slice(0, 4)
  const targets = host ? [{ plot: host, weight: 1 }] : [
    ...people.map(item => ({ plot: item.plot, weight: item.score })),
    ...localHalls.map(item => ({ plot: item, weight: item.standing === 'funded' ? 16
      : item.standing === 'following' ? 10 : item.standing === 'recommended' ? 8 : 6 }))
  ]
  if (!targets.length) targets.push({ plot: startingPlot(seed), weight: 1 })
  const total = targets.reduce((sum, target) => sum + target.weight, 0)
  const available = [...residences, ...regions.filter(region => regionNumber(region.id) > 1)
    .flatMap(region => buildable.map(plot => regionalPlot(region.id, plot)))]
  return available.filter(plot => plot.plotId !== host?.plotId && (plot.plotId === home || (plot.plotId !== 'square' && !occupied.has(plot.plotId))))
    .map(plot => ({
    ...plot, distance: targets.reduce((sum, { plot: target, weight }) => sum + walkingDistance(plot, target) * weight, 0) / total
  })).sort((a, b) => a.distance - b.distance || a.plotId.localeCompare(b.plotId))
}

export function residenceFor(id) {
  if (byId.has(id)) return byId.get(id)
  const match = /^(region-[0-9]+)\/(residence-[0-9]+)$/.exec(id ?? '')
  const plot = match && byId.get(match[2])
  return plot && regionNumber(match[1]) > 1 ? regionalPlot(match[1], plot) : undefined
}

export function previewInvitation(url) {
  const plotId = url.searchParams.get('near')
  if (!residenceFor(plotId) || plotId === 'square') return null
  return { plotId, label: (url.searchParams.get('host') ?? '').trim().slice(0, 24) }
}
