import { residences, routeBetween } from './town-map.js'

const addresses = value => value?.toLowerCase() ?? ''
const byId = new Map(residences.map(plot => [plot.plotId, plot]))

export function neighborhoodMessage({ action, chain, wallet, signedAt, plot, invite, design, label }) {
  return ['Common Market neighborhood', 'Action ' + action, 'Chain ' + chain, 'Wallet ' + addresses(wallet),
    'Signed at ' + signedAt, 'Plot ' + (plot || 'none'), 'Invitation ' + (invite || 'none'),
    'Name ' + JSON.stringify(label || ''), 'Building ' + JSON.stringify(design ?? null)].join('\n')
}

export function rankNeighbors(records, { wallet, interests = [], follows = [], members = [], invitedBy, recommended = [] }) {
  const viewer = addresses(wallet)
  const sharedMembers = new Set(members.map(addresses))
  const peopleFollowed = new Set(follows.map(addresses))
  return records.flatMap(record => {
    const person = addresses(record.wallet)
    if (!person || person === viewer || !byId.has(record.plotId)) return []
    const topics = (record.interests ?? []).filter(interest => interests.includes(interest))
    const union = new Set([...interests, ...(record.interests ?? [])]).size
    const invitation = person === addresses(invitedBy) || Boolean(record.invited)
    const following = peopleFollowed.has(person)
    const mutual = sharedMembers.has(person)
    const sponsor = recommended.find(item => addresses(item.target) === person)?.source.title
    const score = (invitation ? 40 : 0) + (following ? 24 : 0) + (sponsor ? 20 : 0) + (mutual ? 16 : 0)
      + (union ? 12 * topics.length / union : 0)
    if (!score) return []
    return [{ ...record, topics, score, plot: byId.get(record.plotId),
      reason: invitation ? 'Invitation' : following ? 'Following' : sponsor ? 'Recommended by ' + sponsor
        : mutual ? 'Shared collective' : topics.join(' · ') }]
  }).sort((a, b) => b.score - a.score || addresses(a.wallet).localeCompare(addresses(b.wallet)))
}

const travel = new Map()

function walkingDistance(from, to) {
  const key = [from.gate, to.gate].sort().join('/')
  if (!travel.has(key)) travel.set(key, routeBetween(from.gate, to.gate)?.length ?? Infinity)
  return travel.get(key)
}

export function rankPlots(records, ranked, { home, invitation, landmarks = [] } = {}) {
  const occupied = new Set(records.map(record => record.plotId))
  const host = invitation && byId.get(invitation.plotId)
  const localHalls = landmarks.filter(item => item.standing).slice(0, 4)
  const people = ranked.slice(0, 4)
  const targets = host ? [{ plot: host, weight: 1 }] : [
    ...people.map(item => ({ plot: item.plot, weight: item.score })),
    ...localHalls.map(item => ({ plot: item, weight: item.standing === 'funded' ? 16
      : item.standing === 'following' ? 10 : item.standing === 'recommended' ? 8 : 6 }))
  ]
  if (!targets.length) targets.push({ plot: residences[0], weight: 1 })
  const total = targets.reduce((sum, target) => sum + target.weight, 0)
  return residences.filter(plot => !occupied.has(plot.plotId) || plot.plotId === home).map(plot => ({
    ...plot, distance: targets.reduce((sum, { plot: target, weight }) => sum + walkingDistance(plot, target) * weight, 0) / total
  })).sort((a, b) => a.distance - b.distance || a.plotId.localeCompare(b.plotId))
}

export function residenceFor(id) {
  return byId.get(id)
}
