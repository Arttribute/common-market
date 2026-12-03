export const areas = {
  west: { id: 'west', label: 'West district', x: 456, y: 558 },
  east: { id: 'east', label: 'East district', x: 1344, y: 558 },
  square: { id: 'square', label: 'Town square', x: 900, y: 558 }
}

export function areaForPlot(plot) {
  if (!plot || plot.plotId === 'square') return 'square'
  return plot.x < 900 ? 'west' : 'east'
}
