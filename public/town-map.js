export const WIDTH = 1800
export const HEIGHT = 1340

// Keep the original mockup's four east–west streets and the two avenues through the square.
const upper = 300
const lane = 470
const main = 640
const forum = 920
const lower = 1240
const west = 780
const east = 1020

const street = (width, x, y, endX, endY) => ({ width, from: [x, y], to: [endX, endY] })
const streets = [
  street(38, 120, upper, 1700, upper),
  street(44, 120, main, 1700, main),
  street(34, 120, forum, 1700, forum),
  street(38, 120, lower, 1700, lower),
  street(24, 120, lane, west, lane),
  street(24, east, lane, 1700, lane),
  street(30, west, upper, west, lower),
  street(30, east, upper, east, lower)
]

export const plaza = { x: 900, y: main + 14, rx: 145, ry: 43 }
export const pond = { x: 320, y: 790, rx: 142, ry: 48 }
export const roadEdge = 4

export const buildings = {
  home: { x: 900, y: 600, road: main, width: 196, depth: 36, height: 190, size: 1.33, gate: 'home', kind: 'cottage', label: 'Your home' },
  vault: { x: 900, y: 268, road: upper, width: 169, depth: 36, height: 140, size: 1.13, gate: 'vault', kind: 'vault', label: 'Escrow vault' },
  forum: { x: 900, y: 884, road: forum, width: 190, depth: 90, height: 92, size: 1.3, gate: 'forum', kind: 'forum', label: 'Forum' },
  collectives: { x: 1120, y: 268, road: upper, width: 164, depth: 38, height: 222, size: 1.17, gate: 'collective', kind: 'tower', label: 'Collective district' },
  market: { x: 1160, y: 884, road: forum, width: 205, depth: 44, height: 142, size: 1.48, gate: 'market', kind: 'bazaar', label: 'Supplier quarter' }
}

export const districts = [
  buildings.collectives,
  { x: 650, y: 268, road: upper, width: 178, depth: 38, height: 180, size: 1.19, gate: 'collectiveWest' },
  { x: 648, y: 884, road: forum, width: 169, depth: 38, height: 212, size: 1.09, gate: 'collectiveSouth' },
  { x: 664, y: 1204, road: lower, width: 176, depth: 38, height: 180, size: 1.14, gate: 'collectiveMeadow' },
  { x: 1134, y: 1204, road: lower, width: 177, depth: 38, height: 212, size: 1.13, gate: 'collectivePark' }
]

export const supplierPlots = [
  { x: 1356, y: 268, road: upper, width: 173, depth: 38, height: 224, size: 1.18, gate: 'supplierNorth' },
  { x: 1560, y: 268, road: upper, width: 178, depth: 38, height: 224, size: 1.18, gate: 'supplierEast' },
  { x: 1382, y: 884, road: forum, width: 182, depth: 38, height: 142, size: 1.26, gate: 'supplierSouth' },
  { x: 1579, y: 884, road: forum, width: 172, depth: 38, height: 145, size: 1.11, gate: 'supplierGarden' }
]

export const storefrontPlots = [
  { x: 731, y: 607, road: main, width: 43, depth: 24, height: 54, size: .78, gate: 'storefrontWest', kind: 'kiosk' },
  { x: 1069, y: 437, road: lane, width: 44, depth: 24, height: 54, size: .79, gate: 'storefrontEast', kind: 'kiosk' },
  { x: 776, y: 268, road: upper, width: 51, depth: 24, height: 54, size: .85, gate: 'storefrontNorth', kind: 'kiosk' },
  { x: 530, y: 1204, road: lower, width: 51, depth: 24, height: 54, size: .83, gate: 'storefrontSouth', kind: 'kiosk' }
]

const roofStyles = ['cottage', 'tilehouse', 'stonehouse', 'glasshouse', 'cottage']
const roofs = ['#bf8c59', '#6a7e91', '#d7b968', '#8e9a89', '#b87c54']
const blocks = [170, 290, 410, 530, 650, 1150, 1270, 1390, 1510, 1630]
const houses = [lane, main].flatMap((road, row) => blocks.map((x, i) => {
  const style = (i * 3 + row) % roofStyles.length
  return { x, y: road - 33, road, width: 109, depth: 28, height: 86, size: .72,
    kind: roofStyles[style], roof: roofs[style], awning: (i + row) % 2 === 0 }
}))

export const homePlots = [650, 1150].map((x, i) => ({
  ...houses.find(house => house.road === main && house.x === x), gate: i ? 'homeEast' : 'homeWest'
}))

export const townBuildings = [
  ...houses.filter(house => !homePlots.some(plot => house.x === plot.x && house.y === plot.y)),
  { x: 1067, y: 603, width: 42, depth: 28, height: 120, size: .74, kind: 'clock' },
  { x: 469, y: 268, road: upper, width: 148, depth: 37, height: 148, size: 1.01, kind: 'tilehouse' },
  { x: 420, y: 884, road: forum, width: 146, depth: 38, height: 85, size: .95, kind: 'glasshouse', awning: true },
  { x: 1355, y: 1204, road: lower, width: 148, depth: 36, height: 132, size: 1, kind: 'tilehouse' },
  { x: 1540, y: 1204, road: lower, width: 152, depth: 36, height: 130, size: 1.02, kind: 'stonehouse' }
]

const allLots = [...Object.values(buildings), ...districts.slice(1), ...supplierPlots, ...homePlots, ...storefrontPlots, ...townBuildings]

const footprint = ({ x, y, width, depth }) => ({
  left: x - width / 2, right: x + width / 2, top: y - depth, bottom: y + 5
})

function intersects(a, b, gap = 0) {
  return a.left < b.right + gap && a.right > b.left - gap && a.top < b.bottom + gap && a.bottom > b.top - gap
}

function crossesWaterOrSquare(box) {
  return [pond, plaza].some(({ x, y, rx, ry }) => {
    const dx = (x - Math.max(box.left, Math.min(x, box.right))) / (rx + 4)
    const dy = (y - Math.max(box.top, Math.min(y, box.bottom))) / (ry + 4)
    return dx ** 2 + dy ** 2 <= 1
  })
}

function blocksStreet(box, { from: [x, y], to: [endX, endY], width }) {
  const edge = width / 2 + roadEdge + 2
  return intersects(box, { left: x - edge, right: endX + edge, top: y - edge, bottom: endY + edge })
}

export function canPlaceBuilding(plot, occupied = []) {
  if (![plot.x, plot.y, plot.width, plot.depth].every(Number.isFinite) || plot.width <= 0 || plot.depth <= 0) return false
  const box = footprint(plot)
  return box.left >= 0 && box.right <= WIDTH && box.top >= 0 && box.bottom <= HEIGHT
    && !crossesWaterOrSquare(box) && !streets.some(road => blocksStreet(box, road))
    && !occupied.some(other => {
      const existing = footprint(other)
      return intersects(box, existing, 4) || (other.road && blocksStreet(box, driveway(other)))
        || (plot.road && blocksStreet(existing, driveway(plot)))
    })
}

function driveway({ x, y, road, gate }) {
  return street(gate ? 14 : 11, x, y + 9, x, road)
}

const ways = allLots.filter(plot => plot.road).map(driveway)
export const roads = [...streets, ...ways]

export function canPlant(x, y, radius) {
  const plot = { x, y, width: radius * 2, depth: radius * 1.95 }
  const box = footprint(plot)
  return canPlaceBuilding(plot) && !ways.some(road => blocksStreet(box, road))
    && !allLots.some(lot => intersects(box, footprint({ ...lot, depth: lot.height }), 5))
}

for (const [index, lot] of allLots.entries()) {
  if (!canPlaceBuilding(lot, allLots.slice(0, index))) throw new Error('Invalid town plot at ' + [lot.x, lot.y].join(', '))
}

const gates = new Map(allLots.filter(lot => lot.gate).map(({ x, y, gate }) => [gate, [x, y + 9]]))
export const lampSites = [[700, 271], [1250, 334], [744, 608], [1078, 665], [1308, 673],
  [752, 889], [1055, 889], [1284, 947], [1080, 1210], [1656, 443], [601, 677]]

const pointKey = point => point.join(',')
const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1])
const links = new Map()

function connect(a, b) {
  const length = distance(a, b)
  for (const [from, to] of [[a, b], [b, a]]) {
    const key = pointKey(from)
    if (!links.has(key)) links.set(key, [])
    links.get(key).push({ to: pointKey(to), point: from, length })
  }
}

for (const road of roads) {
  const axis = road.from[0] === road.to[0] ? 1 : 0
  const crossAxis = 1 - axis
  const [start, end, level] = [road.from[axis], road.to[axis], road.from[crossAxis]]
  const stops = new Set([start, end])
  for (const cross of roads) {
    if (cross.from[axis] !== cross.to[axis]) continue
    const at = cross.from[axis]
    if (at >= start && at <= end && level >= cross.from[crossAxis] && level <= cross.to[crossAxis]) stops.add(at)
  }
  const points = [...stops].sort((a, b) => a - b).map(at => axis ? [level, at] : [at, level])
  for (let i = 1; i < points.length; i++) connect(points[i - 1], points[i])
}

export function gatePoint(gate) {
  return gates.get(gate)
}

function softenTurns(points) {
  const samples = points.slice(0, 1)
  for (let i = 1; i < points.length - 1; i++) {
    const [before, corner, after] = points.slice(i - 1, i + 2)
    if (before[0] === after[0] || before[1] === after[1]) continue
    const radius = Math.min(9, distance(before, corner) / 2, distance(corner, after) / 2)
    const inset = end => corner.map((value, k) => value + Math.sign(end[k] - value) * radius)
    const start = inset(before)
    const end = inset(after)
    samples.push(start)
    for (const t of [.25, .5, .75, 1]) {
      samples.push(corner.map((value, k) => (1 - t) ** 2 * start[k] + 2 * t * (1 - t) * value + t ** 2 * end[k]))
    }
  }
  if (points.length > 1) samples.push(points.at(-1))
  return samples
}

export function routeBetween(from, to) {
  if (!gates.has(from) || !gates.has(to)) return null
  const start = pointKey(gates.get(from))
  const end = pointKey(gates.get(to))
  const pending = new Set(links.keys())
  const costs = new Map([[start, 0]])
  const previous = new Map()
  while (pending.size) {
    const next = [...pending].filter(node => costs.has(node)).sort((a, b) => costs.get(a) - costs.get(b))[0]
    if (!next || next === end) break
    pending.delete(next)
    for (const edge of links.get(next)) {
      if (!pending.has(edge.to)) continue
      const cost = costs.get(next) + edge.length
      if (cost >= (costs.get(edge.to) ?? Infinity)) continue
      costs.set(edge.to, cost)
      previous.set(edge.to, { from: next, point: edge.point })
    }
  }
  if (!costs.has(end)) return null

  const points = [gates.get(to)]
  for (let cursor = end; cursor !== start;) {
    const edge = previous.get(cursor)
    points.push(edge.point)
    cursor = edge.from
  }
  const samples = softenTurns(points.reverse())
  let length = 0
  const steps = samples.map((point, i) => {
    if (i) length += distance(samples[i - 1], point)
    return { point, length }
  })
  return { length, steps }
}

export function positionAlong(route, progress) {
  const length = route.length * Math.min(1, Math.max(0, progress))
  const index = route.steps.findIndex(step => step.length >= length)
  const end = route.steps[Math.max(1, index)] ?? route.steps[0]
  const start = route.steps[Math.max(0, index - 1)]
  const t = end.length === start.length ? 0 : (length - start.length) / (end.length - start.length)
  return {
    x: start.point[0] + t * (end.point[0] - start.point[0]),
    y: start.point[1] + t * (end.point[1] - start.point[1]),
    facing: end.point[0] < start.point[0] ? -1 : 1
  }
}
