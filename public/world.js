import { drawAvatar, newAsset } from './assets.js'
import { buildingSize, drawBuilding, glow, illustration, landscapes } from './buildings.js'
import {
  WIDTH, HEIGHT, buildings, roads, roadEdge, plaza, pond, lampSites,
  canPlant, gatePoint, routeBetween, positionAlong
} from './town-map.js'

function seeded(seed) {
  return () => {
    seed = (1664525 * seed + 1013904223) >>> 0
    return seed / 2 ** 32
  }
}

function sceneGeometry(ctx) {
  const ink = '#3b2a1e'
  const { box, oval, polygon, shape } = illustration(ctx)

  function tree(x, y, scale, colors) {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(scale, scale)
    oval(8, 1, 24, 8, colors.shade)
    box(-4, -21, 8, 23, 2, '#896444', ink)
    oval(0, -25, 19, 18.5, colors.tree, '#263c2b', 2)
    oval(5, -21, 10.5, 9.5, colors.deepLeaf)
    oval(-5, -31, 8.5, 8, colors.leaf)
    oval(-8, -35, 3.4, 2, '#e4f2bf47')
    ctx.restore()
  }

  function lamp(x, y, night) {
    oval(x + 3, y, 8, 3, '#1e352939')
    box(x - 1.7, y - 25, 3.4, 25, 1.6, '#4b4b36')
    box(x - 5, y - 1, 10, 3, 1.2, '#4b4b36')
    polygon([[x - 6, y - 33], [x + 6, y - 33], [x + 4, y - 23], [x - 4, y - 23]], night ? '#ffe5a0' : '#f3ce78', '#504639')
    polygon([[x - 8, y - 34], [x, y - 40], [x + 8, y - 34]], '#59503c', '#44382b')
    oval(x, y - 41, 1.8, 2, '#b68946')
  }

  function terrain(night) {
    const colors = night ? landscapes.night : landscapes.day
    box(0, 0, WIDTH, HEIGHT, 0, colors.grass)
    const random = seeded(11)
    for (let i = 0; i < 53; i++) {
      const x = random() * WIDTH
      const y = random() * HEIGHT
      oval(x, y, 65 + random() * 128, 23 + random() * 53, i % 5 === 0 ? colors.meadow : colors.hill)
    }

    oval(pond.x + 3, pond.y + 4, pond.rx + 5, pond.ry + 4, colors.soil)
    oval(pond.x, pond.y, pond.rx, pond.ry, colors.shore, colors.bank, 3)
    oval(pond.x, pond.y - 2, pond.rx - 8, pond.ry - 8, colors.water)
    shape('M224 784 Q266 763 319 769 M342 770 Q382 775 402 780 M258 801 Q297 812 330 808 M355 805 Q384 801 393 793',
      null, colors.ripple + 'ba', 2.5)

    const paths = roads.map(({ from, to, width }) => {
      const path = new Path2D()
      path.moveTo(...from)
      path.lineTo(...to)
      return { path, width }
    })
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    const { x, y, rx, ry } = plaza
    for (const [extension, color] of [[9, colors.soil], [roadEdge * 2, colors.edge], [0, colors.road]]) {
      ctx.strokeStyle = color
      for (const { path, width } of paths) {
        ctx.lineWidth = width + extension
        ctx.stroke(path)
      }
      oval(x, y, rx + extension / 2, ry + extension / 2, color)
    }

    for (let i = 0; i < 43; i++) {
      const angle = random() * Math.PI * 2
      const spread = .19 + random() * .75
      oval(x + Math.cos(angle) * rx * spread, y + Math.sin(angle) * ry * spread,
        3.2 + random() * 4, 2 + random() * 2, colors.stone + 'be')
    }
    for (const { from: [x1, y1], to: [x2, y2], width } of roads) {
      if (y1 !== y2) continue
      for (let x = x1 + 24; x < x2 - 10; x += 47 + random() * 22) {
        const y = y1 + (random() > .5 ? -1 : 1) * (width / 2 - 2 - random() * 2)
        oval(x, y, 2 + random() * 6, 1.3 + random() * 1.5, colors.stone + 'a0')
      }
    }

    for (let i = 0; i < 600; i++) {
      const x = Math.round(random() * WIDTH)
      const y = Math.round(random() * HEIGHT)
      if (!canPlant(x, y, 3)) continue
      if (i % 6 === 0) oval(x, y, 2.5, 2.1, ['#e7b6c2', '#e4ca85', '#e9e3ca'][i % 3], colors.brush)
      else shape('M' + (x - 3) + ' ' + y + ' l2 -5 l2 4 l2 -4', null, colors.brush, 1.15)
    }

    const trees = []
    for (let i = 0; i < 1000 && trees.length < 132; i++) {
      const x = Math.round(random() * WIDTH)
      const y = Math.round(random() * HEIGHT)
      const size = .55 + random() * .69
      if (!canPlant(x, y, 23 * size) || trees.some(other => Math.hypot(x - other.x, y - other.y) < 43)
        || lampSites.some(([lx, ly]) => Math.hypot(x - lx, y - ly) < 32)) continue
      trees.push({ x, y, size })
    }
    trees.sort((a, b) => a.y - b.y).forEach(({ x, y, size }) => tree(x, y, size, colors))
    for (const [lx, ly] of lampSites) lamp(lx, ly, night)
  }

  function actionMarker(x, y) {
    oval(x, y, 10, 3, '#251f294f')
    polygon([[x, y - 23], [x + 9, y - 14], [x, y - 5], [x - 9, y - 14]], '#f4c768', ink)
    shape('M' + (x - 3) + ' ' + (y - 14) + ' l2 2 l4 -5', null, '#704924', 1.6)
  }

  return { terrain, box, actionMarker }
}

export function createWorld({ stage, canvas, layer, select }) {
  const ctx = canvas.getContext('2d')
  const drawing = sceneGeometry(ctx)
  const ground = Object.assign(document.createElement('canvas'), { width: WIDTH, height: HEIGHT })
  const groundCtx = ground.getContext('2d')
  const groundDrawing = sceneGeometry(groundCtx)
  let night = false
  let motion = true
  let homeDesign
  let avatarDesigns = {}
  let scene = []
  let view = { zoom: 1, x: 0, y: 0 }
  let size = { width: 1, height: 1 }
  let context
  let pointer
  let journey
  let frame = 0
  let delegated = false
  let home = buildings.home
  let neighborhoodFocus = buildings.home
  let visiting = false
  let activity
  let activityTimer
  const marketJourneys = new Map()
  const prefersReduced = matchMedia('(prefers-reduced-motion: reduce)')
  const pins = new Map()

  function paintGround() {
    groundDrawing.terrain(night)
    if (night) for (const [x, y] of lampSites) glow(groundCtx, x, y - 23, 54, '#ffd16c', .59)
  }

  function structureOptions(place) {
    return { night, size: place.size, maxWidth: place.width, maxHeight: place.height }
  }

  function drawStructure(target, place) {
    const architecture = place.kind === 'forum' ? 'amphitheater' : place.kind
    drawBuilding(target, { architecture }, place.x, place.y, {
      ...structureOptions(place), roof: place.roof ?? (place.kind === 'kiosk' ? place.color : undefined),
      awning: place.awning, accent: place.color
    })
  }

  function drawLandmark(place) {
    const { x, y, width } = place
    const custom = place.preview ? homeDesign ?? place.design : place.design
    if (custom) drawBuilding(ctx, custom, x, y, { ...structureOptions(place), awning: true })
    else drawStructure(ctx, place)
    if (place.color && place.kind !== 'kiosk') {
      const mast = x - width * .36
      const top = y - (place.key === 'home' ? 92 : 70)
      drawing.box(mast, top, 2, y - top, 1, '#5a4634')
      drawing.box(mast - 1, top + 2, 17, 15, [2, 4, 4, 2], place.color, '#544139')
      drawing.box(mast + 1, top + 5, 13, 2, 1, '#fff0c492')
    }
  }

  function mapHeight() {
    return size.width <= 760 ? Math.max(160, size.height - Math.min(innerHeight * .55, 470) - 8) : size.height
  }

  function scale() {
    const factor = size.width <= 760
      ? Math.min(size.width / 905, mapHeight() / 752)
      : Math.min(size.width / 1820, size.height / 1150)
    return Math.max(.22, factor) * view.zoom
  }

  function origin() {
    const compact = size.width <= 760
    const x = compact ? size.width / 2 : Math.max(size.width / 2, 388 + (size.width - 388) * .28)
    return [x - scale() * neighborhoodFocus.x + view.x,
      mapHeight() / 2 - scale() * neighborhoodFocus.y + view.y]
  }

  function character({ x, y, role, step, facing }) {
    if (role === 'event') drawing.actionMarker(x, y)
    else drawAvatar(ctx, avatarDesigns[role] || newAsset('avatar', role), x, y, { size: .77, step, facing, shade: night })
  }

  function pinY(place, compact) {
    if (place.kind === 'kiosk') return place.y + (compact ? 94 : 32)
    if (compact) return place.y + 16
    if (place.kind === 'tower') return place.y - 67
    if (place.standing && place.road === 640) return place.y - 78
    if (place.key === 'home' || place.resident) {
      const { height } = buildingSize((place.preview ? homeDesign?.architecture : null) ?? place.design?.architecture ?? place.kind, structureOptions(place))
      return place.y - height - 19
    }
    return place.y - ({ vault: 135, forum: 109, market: 158 }[place.key] ?? 109)
  }

  function render(time = performance.now()) {
    const dpr = Math.min(devicePixelRatio || 1, 2)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = night ? landscapes.night.grass : landscapes.day.grass
    ctx.fillRect(0, 0, size.width, size.height)
    const [left, top] = origin()
    const factor = scale()
    ctx.translate(left, top)
    ctx.scale(factor, factor)
    ctx.imageSmoothingEnabled = true
    ctx.drawImage(ground, 0, 0)

    const moving = Boolean(journey && time < journey.until)
    const drawingOrder = [...scene]
    if (delegated && scene.some(place => place.key === 'home') && activity?.role !== 'personal') {
      const [x, y] = gatePoint(home.gate)
      drawingOrder.push({ x: x + 25, y: y + 12, role: 'personal' })
    }
    if (moving) {
      const progress = Math.max(0, (time - journey.start) / (journey.until - journey.start))
      const position = positionAlong(journey.path, progress)
      const step = Math.sin(progress * journey.path.length * Math.PI / 15)
      drawingOrder.push({ ...position, step, role: activity.role })
    } else if (activity) drawingOrder.push(activity)
    for (const [id, trip] of marketJourneys) {
      if (time >= trip.depart) { marketJourneys.delete(id); continue }
      const progress = trip.path ? Math.max(0, Math.min(1, (time - trip.start) / 2100)) : 1
      const position = trip.path ? positionAlong(trip.path, progress) : trip.end
      drawingOrder.push({ ...position, role: trip.role,
        step: progress < 1 ? Math.sin(progress * trip.path.length * Math.PI / 15) : 0 })
    }

    for (const item of drawingOrder.sort((a, b) => a.y - b.y)) {
      if (item.role) character(item)
      else drawLandmark(item)
    }
    const compact = size.width <= 760
    const homeLabelY = top + pinY(scene.find(place => place.key === 'home') ?? home, compact) * factor
    const labelGap = compact ? 42 : 53
    for (const place of scene) {
      const element = pins.get(place.key)
      if (!element) continue
      const x = left + place.x * factor
      let y = top + pinY(place, compact) * factor
      if (place.inviter && Math.abs(place.x - home.x) * factor < (compact ? 116 : 183) && Math.abs(y - homeLabelY) < labelGap) {
        y = homeLabelY - labelGap >= 28 ? homeLabelY - labelGap : homeLabelY + labelGap
      }
      element.style.left = x + 'px'
      element.style.top = y + 'px'
      element.hidden = x < (compact ? 29 : 390) || x > size.width - 26 || y < 28 || y > mapHeight() - 11
      element.classList.toggle('selected', Boolean(place.selected))
    }
    frame = moving || marketJourneys.size ? requestAnimationFrame(render) : 0
  }

  function repaint() {
    if (!frame) render()
  }

  function center() {
    view = { zoom: 1, x: 0, y: 0 }
    repaint()
  }

  function focus(place) {
    view = { zoom: 1, x: 0, y: 0 }
    view.x = (neighborhoodFocus.x - place.x) * scale()
    view.y = (neighborhoodFocus.y - place.y) * scale()
    repaint()
  }

  function resize() {
    const bounds = stage.getBoundingClientRect()
    size = { width: bounds.width, height: bounds.height }
    canvas.width = Math.floor(bounds.width * Math.min(devicePixelRatio || 1, 2))
    canvas.height = Math.floor(bounds.height * Math.min(devicePixelRatio || 1, 2))
    repaint()
  }

  function stopJourney() {
    clearTimeout(activityTimer)
    activity = null
    journey = null
  }

  function update(view) {
    if (context !== view.context) { stopJourney(); marketJourneys.clear() }
    context = view.context
    delegated = view.delegated
    const nextHome = view.home ?? buildings.home
    const nextFocus = view.focus ?? nextHome
    const relocated = home.gate !== nextHome.gate || visiting !== Boolean(view.inviterPlot)
      || neighborhoodFocus.x !== nextFocus.x || neighborhoodFocus.y !== nextFocus.y
    home = nextHome
    neighborhoodFocus = nextFocus
    visiting = Boolean(view.inviterPlot)
    scene = view.landmarks
    if (relocated) center()
    for (const place of scene) {
      let pin = pins.get(place.key)
      if (!pin) {
        pin = document.createElement('button')
        pin.className = 'landmark'
        pin.type = 'button'
        pin.append(document.createElement('strong'), document.createElement('small'))
        pin.addEventListener('click', () => {
          const latest = scene.find(item => item.key === place.key)
          if (latest) select(latest)
        })
        pins.set(place.key, pin)
        layer.append(pin)
      }
      pin.firstChild.textContent = place.label
      pin.lastChild.hidden = !place.status
      pin.lastChild.textContent = place.status ?? ''
      pin.title = place.status ? place.label + ' · ' + place.status : place.label
      pin.dataset.sign = place.sign ?? 'wood'
      pin.dataset.standing = place.standing ?? ''
      pin.dataset.key = place.key
      pin.dataset.plot = place.plotId ?? ''
      pin.classList.toggle('inviter', Boolean(place.inviter))
    }
    for (const [key, pin] of pins) {
      if (scene.some(place => place.key === key)) continue
      pin.remove()
      pins.delete(key)
    }
    repaint()
  }

  function runJourney({ from = 'home', to = 'forum', role = 'event' } = {}) {
    stopJourney()
    const find = key => scene.find(place => place.key === key?.toLowerCase() || place.marketAddress === key?.toLowerCase())
      || (key === 'collectives' && scene.find(place => place.selected)) || (Object.hasOwn(buildings, key) ? buildings[key] : null)
    const start = find(from) || (from?.startsWith('0x') ? buildings.market : home)
    const end = find(to) || (to?.startsWith('0x') ? buildings.market : buildings.forum)
    const [x, y] = gatePoint(end.gate)
    activity = { x, y, role }
    const path = routeBetween(start.gate, end.gate)
    let duration = 0
    if (path?.length && motion && !prefersReduced.matches) {
      const now = performance.now()
      duration = Math.min(2350, Math.max(620, path.length * 2.5))
      journey = { path, start: now, until: now + duration }
    }
    activityTimer = setTimeout(() => { stopJourney(); repaint() }, duration + 1500)
    repaint()
    return duration
  }

  function agentActivities(events) {
    const now = performance.now()
    const place = key => scene.find(item => item.key === key) ?? buildings[key] ?? buildings.market
    events.forEach((event, index) => {
      const from = place(event.from)
      const to = place(event.to)
      const [x, y] = gatePoint(to.gate)
      const start = now + index * 390
      marketJourneys.set(event.id, { role: event.role, start, depart: start + 3400, end: { x, y },
        path: motion && !prefersReduced.matches ? routeBetween(from.gate, to.gate) : null })
    })
    repaint()
  }

  function zoom(direction) {
    view.zoom = Math.max(.64, Math.min(2.15, view.zoom * (direction > 0 ? 1.16 : .86)))
    repaint()
  }

  stage.addEventListener('pointerdown', event => {
    if (event.target !== canvas || event.button !== 0) return
    pointer = { x: event.clientX, y: event.clientY, pointerId: event.pointerId }
    stage.setPointerCapture(event.pointerId)
    stage.classList.add('dragging')
  })
  stage.addEventListener('pointermove', event => {
    if (!pointer || event.pointerId !== pointer.pointerId) return
    view.x += event.clientX - pointer.x
    view.y += event.clientY - pointer.y
    pointer.x = event.clientX
    pointer.y = event.clientY
    repaint()
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    stage.addEventListener(type, () => {
      pointer = null
      stage.classList.remove('dragging')
    })
  }
  stage.addEventListener('wheel', event => {
    event.preventDefault()
    zoom(event.deltaY < 0 ? 1 : -1)
  }, { passive: false })
  new ResizeObserver(resize).observe(stage)
  document.querySelector('#map-plus').addEventListener('click', () => zoom(1))
  document.querySelector('#map-minus').addEventListener('click', () => zoom(-1))
  document.querySelector('#map-home').addEventListener('click', center)
  paintGround()
  resize()
  function appearance({ dark, animate, building, avatars }) {
    homeDesign = building
    avatarDesigns = avatars
    motion = animate
    if (!motion) journey = null
    if (night !== dark) {
      night = dark
      paintGround()
    }
    repaint()
  }

  return { update, journey: runJourney, agentActivities, center, focus, appearance }
}
