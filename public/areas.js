export const areas = {
  west: { id: 'west', label: 'West district', x: 456, y: 558 },
  east: { id: 'east', label: 'East district', x: 1344, y: 558 },
  square: { id: 'square', label: 'Town square', x: 900, y: 558 }
}

export function regionNumber(id) {
  const match = /^region-([2-9]|[1-9][0-9]{1,5})$/.exec(id ?? '')
  return match ? Number(match[1]) : 1
}

export function areaFor(id) {
  if (Object.hasOwn(areas, id)) return areas[id]
  const number = regionNumber(id)
  return number > 1 ? { id, label: 'Region ' + number, x: 900, y: 607 } : null
}

export function areaForPlot(plot) {
  if (!plot || plot.plotId === 'square') return 'square'
  if (plot.region) return plot.region
  return plot.x < 900 ? 'west' : 'east'
}
