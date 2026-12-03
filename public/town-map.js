export const WIDTH = 1460
export const HEIGHT = 900

export const buildings = {
  home: { x: 613, y: 406, gate: 'home', kind: 'cottage', label: 'Your home' },
  collectives: { x: 778, y: 303, gate: 'collective', kind: 'tower', label: 'Collective district' },
  vault: { x: 641, y: 278, gate: 'vault', kind: 'vault', label: 'Escrow vault' },
  forum: { x: 615, y: 615, gate: 'forum', kind: 'forum', label: 'Forum' },
  market: { x: 1065, y: 417, gate: 'market', kind: 'bazaar', label: 'Supplier quarter' }
}
export const districts = [
  buildings.collectives,
  { x: 470, y: 286, gate: 'collectiveWest' },
  { x: 798, y: 570, gate: 'collectiveSouth' },
  { x: 456, y: 562, gate: 'collectiveMeadow' },
  { x: 726, y: 768, gate: 'collectivePark' }
]
export const supplierPlots = [
  { x: 1113, y: 263, gate: 'supplierNorth' },
  { x: 1290, y: 384, gate: 'supplierEast' },
  { x: 1231, y: 589, gate: 'supplierSouth' },
  { x: 1048, y: 609, gate: 'supplierGarden' }
]

const points = {
  west: [256, 444], westJunction: [438, 442], square: [613, 466], bridgeJunction: [784, 454],
  bridgeWest: [855, 451], bridgeEast: [1002, 451], eastJunction: [1127, 465], east: [1388, 443],
  lowerWest: [436, 655], lowerSquare: [615, 654], lowerEast: [788, 640],
  northWest: [435, 328], upperSquare: [643, 330], northEast: [805, 345], northernEnd: [794, 57],
  southernEnd: [823, 886], eastNorth: [1147, 306], northEastEnd: [1195, 68],
  eastSouth: [1146, 648], southEastEnd: [1223, 854],
  home: [613, 428], collective: [778, 325], vault: [641, 300], forum: [615, 637], market: [1065, 439],
  collectiveWest: [470, 308], collectiveSouth: [798, 592], collectiveMeadow: [456, 584], collectivePark: [726, 790],
  supplierNorth: [1113, 285], supplierEast: [1290, 406], supplierSouth: [1231, 611], supplierGarden: [1048, 631]
}

const streets = [
  { width: 40, stops: ['west', 'westJunction', 'square', 'bridgeJunction', 'bridgeWest', 'bridgeEast', 'eastJunction', 'east'] },
  { width: 32, stops: ['northWest', 'upperSquare', 'northEast'] },
  { width: 29, stops: ['northWest', 'westJunction', 'lowerWest', 'lowerSquare', 'lowerEast'] },
  { width: 29, stops: ['northernEnd', 'northEast', 'bridgeJunction', 'lowerEast', 'southernEnd'] },
  { width: 26, stops: ['northEastEnd', 'eastNorth', 'eastJunction', 'eastSouth', 'southEastEnd'] },
  { width: 17, stops: ['square', 'home'] },
  { width: 16, stops: ['upperSquare', 'vault'] },
  { width: 17, stops: ['northEast', 'collective'] },
  { width: 17, stops: ['lowerSquare', 'forum'] },
  { width: 17, stops: ['eastJunction', 'market'] },
  { width: 15, stops: ['northWest', 'collectiveWest'] },
  { width: 15, stops: ['lowerEast', 'collectiveSouth'] },
  { width: 15, stops: ['lowerWest', 'collectiveMeadow'] },
  { width: 16, stops: ['southernEnd', 'collectivePark'] },
  { width: 16, stops: ['eastNorth', 'supplierNorth'] },
  { width: 16, stops: ['east', 'supplierEast'] },
  { width: 16, stops: ['eastSouth', 'supplierSouth'] },
  { width: 16, stops: ['eastSouth', 'supplierGarden'] }
]

export const plaza = { x: 613, y: 464, rx: 104, ry: 48 }
export const bridge = { x: 855, y: 451, width: 147 }
export const pond = { x: 371, y: 741, rx: 78, ry: 42 }
export const lampSites = [[548, 412], [701, 473], [806, 420], [1017, 478], [1155, 425], [536, 667], [709, 654], [670, 345]]

function roadCurve(before, start, end, after, straight) {
  if (straight) return [start, start, end, end]
  const tangent = (tip, a, b) => tip.map((point, index) => point + (a[index] - b[index]) / 7)
  return [start, tangent(start, end, before), tangent(end, start, after), end]
}

function curvePoint(curve, t) {
  const [a, b, c, d] = curve
  const r = 1 - t
  return a.map((v, i) => r ** 3 * v + 3 * r ** 2 * t * b[i] + 3 * r * t ** 2 * c[i] + t ** 3 * d[i])
}

const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1])

const links = new Map(Object.keys(points).map(name => [name, []]))
export const roads = streets.map(({ width, stops }) => {
  const curves = stops.slice(0, -1).map((name, i) => {
    const next = stops[i + 1]
    const curve = roadCurve(points[stops[i - 1] ?? name], points[name], points[next],
      points[stops[i + 2] ?? next], name === 'bridgeWest' && next === 'bridgeEast')
    const samples = Array.from({ length: 13 }, (_, k) => curvePoint(curve, k / 12))
    const length = samples.slice(1).reduce((total, point, j) => total + distance(samples[j], point), 0)
    links.get(name).push({ to: next, samples, length })
    links.get(next).push({ to: name, samples: [...samples].reverse(), length })
    return curve
  })
  return { width, curves }
})

export function gatePoint(gate) {
  return points[gate]
}

export function routeBetween(from, to) {
  if (!links.has(from) || !links.has(to)) return null
  const pending = new Set(links.keys())
  const costs = new Map([[from, 0]])
  const previous = new Map()

  while (pending.size) {
    const next = [...pending].filter(node => costs.has(node)).sort((a, b) => costs.get(a) - costs.get(b))[0]
    if (!next || next === to) break
    pending.delete(next)
    for (const edge of links.get(next)) {
      if (!pending.has(edge.to)) continue
      const cost = costs.get(next) + edge.length
      if (cost >= (costs.get(edge.to) ?? Infinity)) continue
      costs.set(edge.to, cost)
      previous.set(edge.to, { ...edge, from: next })
    }
  }
  if (!costs.has(to)) return null

  const segments = []
  for (let cursor = to; cursor !== from;) {
    const edge = previous.get(cursor)
    segments.push(edge.samples.slice(1))
    cursor = edge.from
  }
  let length = 0
  const samples = [points[from], ...segments.reverse().flat()]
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
