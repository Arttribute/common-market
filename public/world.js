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

const easeOut = t => 1 - (1 - t) ** 3

export function createWorld({ stage, canvas, layer, speechLayer, select, describe, openAgent, openNeighbor, onArrival }) {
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
  let visibleSites = []
  let suppliers = []
  const revealedSites = new Set()
  let view = { zoom: 1, x: 0, y: 0 }
  let size = { width: 1, height: 1 }
  let viewport = { left: 0, right: 1, top: 0, bottom: 1 }
  let context
  let pointer
  let journey
  let frame = 0
  let delegated = false
  let home = buildings.home
  let agentHome = buildings.home
  let neighborhoodFocus = buildings.home
  let visiting = false
  let activity
  let activityTimer
  let personal
  let personalTrip
  let personalSpeech
  let avatarPin
  let following = false
  let steps = []
  const marketJourneys = new Map()
  const neighbors = new Map()
  let neighborScope
  const prefersReduced = matchMedia('(prefers-reduced-motion: reduce)')
  const pins = new Map()
  let hovered = null
  let inspected = null
  let camera = null
  let ringColor = '#5b5bd6'
  const card = document.createElement('div')
  card.className = 'place-card'
  card.hidden = true
  card.setAttribute('role', 'dialog')
  card.addEventListener('pointerdown', event => event.stopPropagation())
  card.addEventListener('wheel', event => event.stopPropagation())
  layer.append(card)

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

  function architectureOf(place) {
    const custom = place.preview ? homeDesign ?? place.design : place.design
    return custom?.architecture ?? (place.kind === 'forum' ? 'amphitheater' : place.kind)
  }

  function bounds(place) {
    let width = place.width ?? 100
    let height = place.height ?? 100
    try { ({ width, height } = buildingSize(architectureOf(place), structureOptions(place))) } catch { /* Use the plot's own size. */ }
    return { left: place.x - width / 2 - 6, right: place.x + width / 2 + 6, top: place.y - height - 6, bottom: place.y + 14, width, height }
  }

  function toWorld(clientX, clientY) {
    const rect = stage.getBoundingClientRect()
    const [left, top] = origin()
    const factor = scale()
    return [(clientX - rect.left - left) / factor, (clientY - rect.top - top) / factor]
  }

  function placeAt(clientX, clientY) {
    const [x, y] = toWorld(clientX, clientY)
    return [...scene].sort((a, b) => b.y - a.y).find(place => {
      const box = bounds(place)
      return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
    }) ?? null
  }

  // A soft ground ring under the hovered place and a marching ring under the inspected one.
  function drawHighlight(place, time, selected) {
    const { width } = bounds(place)
    const rx = Math.max(38, width / 2 + 16)
    const ry = Math.max(13, rx * .3)
    ctx.save()
    ctx.beginPath()
    ctx.ellipse(place.x, place.y + 3, rx, ry, 0, 0, Math.PI * 2)
    ctx.fillStyle = selected ? ringColor + '2e' : night ? '#ffffff1c' : '#ffffff4d'
    ctx.fill()
    if (selected) {
      ctx.lineWidth = 3
      ctx.setLineDash([11, 8])
      ctx.lineDashOffset = motion && !prefersReduced.matches ? -time / 45 : 0
      ctx.strokeStyle = ringColor
      ctx.stroke()
    }
    ctx.restore()
  }

  function drawLandmark(place) {
    const { x, y, width } = place
    const custom = place.preview ? homeDesign ?? place.design : place.design
    const lifted = hovered === place.key || inspected === place.key
    if (lifted) {
      ctx.save()
      ctx.filter = night ? 'brightness(1.18)' : 'brightness(1.07) saturate(1.08)'
    }
    if (custom) drawBuilding(ctx, custom, x, y, { ...structureOptions(place), awning: true })
    else drawStructure(ctx, place)
    if (lifted) ctx.restore()
    if (place.color && place.kind !== 'kiosk') {
      const mast = x - width * .36
      const top = y - (place.key === 'home' ? 92 : 70)
      drawing.box(mast, top, 2, y - top, 1, '#5a4634')
      drawing.box(mast - 1, top + 2, 17, 15, [2, 4, 4, 2], place.color, '#544139')
      drawing.box(mast + 1, top + 5, 13, 2, 1, '#fff0c492')
    }
  }

  function insets(previousScale = scale()) {
    const bounds = stage.getBoundingClientRect()
    viewport = { left: 0, right: size.width, top: 0, bottom: size.height }
    for (const card of [document.querySelector('.panel'), document.querySelector('#agent-desk-panel')]) {
      const rect = card?.getBoundingClientRect()
      if (!rect?.width || !rect.height) continue
      if (size.width <= 760) viewport.bottom = Math.min(viewport.bottom, rect.top - bounds.top)
      else if (card.classList.contains('panel')) viewport.left = rect.right - bounds.left
      else viewport.right = rect.left - bounds.left
    }
    const ratio = scale() / previousScale
    view.x *= ratio
    view.y *= ratio
    repaint()
  }

  function scale() {
    const factor = size.width <= 760
      ? Math.min(size.width / 905, (viewport.bottom - viewport.top) / 635)
      : Math.min(size.width / 1820, size.height / 1150)
    return Math.max(.22, factor) * view.zoom
  }

  function origin() {
    const x = (viewport.left + viewport.right) / 2
    const y = (viewport.top + viewport.bottom) / 2
    return [x - scale() * neighborhoodFocus.x + view.x, y - scale() * neighborhoodFocus.y + view.y]
  }

  function character({ x, y, role, step, facing, avatar }) {
    if (role === 'event') drawing.actionMarker(x, y)
    else drawAvatar(ctx, avatar || avatarDesigns[role] || newAsset('avatar', role), x, y, { size: .77, step, facing, shade: night })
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
    if (camera) {
      const progress = Math.min(1, (time - camera.start) / camera.duration)
      const eased = easeOut(progress)
      view = { zoom: camera.from.zoom + (camera.to.zoom - camera.from.zoom) * eased,
        x: camera.from.x + (camera.to.x - camera.from.x) * eased, y: camera.from.y + (camera.to.y - camera.from.y) * eased }
      if (progress >= 1) camera = null
    }
    advancePersonal(time)
    const avatar = personal ? personalPosition(time) : null
    if (avatar && following && personalTrip) {
      const factor = scale()
      view.x += ((neighborhoodFocus.x - avatar.x) * factor - view.x) * .13
      view.y += ((neighborhoodFocus.y - avatar.y) * factor - view.y) * .13
    }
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
    const hoveredPlace = hovered && hovered !== inspected && scene.find(place => place.key === hovered)
    const inspectedPlace = inspected && scene.find(place => place.key === inspected)
    if (hoveredPlace) drawHighlight(hoveredPlace, time, false)
    if (inspectedPlace) drawHighlight(inspectedPlace, time, true)

    const moving = Boolean(journey && time < journey.until)
    const drawingOrder = [...scene]
    if (avatar) drawingOrder.push(avatar)
    else if (delegated && scene.some(place => place.key === 'home') && activity?.role !== 'personal') {
      const [x, y] = gatePoint(home.gate)
      drawingOrder.push({ x: x + 25, y: y + 12, role: 'personal' })
    }
    if (moving) {
      const progress = Math.max(0, (time - journey.start) / (journey.until - journey.start))
      const position = positionAlong(journey.path, progress)
      const step = Math.sin(progress * journey.path.length * Math.PI / 15)
      drawingOrder.push({ ...position, step, role: activity.role })
    } else if (activity) drawingOrder.push(activity)
    const bubbles = []
    if (personalSpeech && avatar) bubbles.push([personalSpeech.element, avatar])
    let neighborMotion = false
    for (const neighbor of neighbors.values()) {
      const progress = neighbor.trip ? Math.min(1, (time - neighbor.trip.start) / 1600) : 1
      const spot = progress < 1 ? positionAlong(neighbor.trip.path, Math.max(0, progress)) : neighbor.end
      if (progress >= 1) neighbor.trip = null
      else neighborMotion = true
      const x = left + spot.x * factor
      const y = top + spot.y * factor
      neighbor.pin.hidden = x < viewport.left + 15 || x > viewport.right - 15 || y < 30 || y > viewport.bottom
      neighbor.pin.style.left = x + 'px'
      neighbor.pin.style.top = y + 'px'
      drawingOrder.push({ ...spot, role: 'personal', avatar: neighbor.agent.avatar, step: progress < 1 ? Math.sin(progress * 30) : 0 })
      if (neighbor.bubble) bubbles.push([neighbor.bubble, spot])
    }
    for (const [id, trip] of marketJourneys) {
      if (time < trip.start) continue
      if (time >= trip.depart) { trip.bubble.remove(); marketJourneys.delete(id); continue }
      const progress = trip.path ? Math.max(0, Math.min(1, (time - trip.start) / 2100)) : 1
      const position = trip.path ? positionAlong(trip.path, progress) : trip.end
      drawingOrder.push({ ...position, role: trip.role,
        step: progress < 1 ? Math.sin(progress * trip.path.length * Math.PI / 15) : 0 })
      bubbles.push([trip.bubble, position])
    }

    for (const item of drawingOrder.sort((a, b) => a.y - b.y)) {
      if (item.role) character(item)
      else drawLandmark(item)
    }
    const compact = size.width <= 760
    if (avatarPin && avatar) {
      const x = left + avatar.x * factor
      const y = top + avatar.y * factor
      avatarPin.hidden = x < viewport.left + 18 || x > viewport.right - 18 || y < 35 || y > viewport.bottom
      avatarPin.style.left = x + 'px'
      avatarPin.style.top = y + 'px'
      avatarPin.dataset.location = personal.location
      avatarPin.dataset.walking = String(Boolean(personalTrip))
    }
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
      element.hidden = x < viewport.left + 29 || x > viewport.right - 26 || y < 28 || y > viewport.bottom - 11
      element.classList.toggle('selected', inspected ? place.key === inspected : Boolean(place.selected))
      element.classList.toggle('hovered', place.key === hovered)
      if (place.key === inspected) placeCard(element, x, y)
    }
    if (inspected && !inspectedPlace) {
      inspected = null
      card.hidden = true
    }
    const placed = []
    for (const [bubble, point] of bubbles) {
      const x = left + point.x * factor
      const y = top + point.y * factor
      bubble.hidden = x < viewport.left + 12 || x > viewport.right - 12 || y < 25 || y > viewport.bottom - 4
      if (bubble.hidden) continue
      const width = Math.min(196, Math.max(90, (viewport.right - viewport.left) * .53))
      const cx = Math.max(viewport.left + width / 2 + 6, Math.min(x, viewport.right - width / 2 - 6))
      let cy = y - 29
      while (cy > 96 && placed.some(item => Math.abs(item.x - cx) < width && Math.abs(item.y - cy) < 60)) cy -= 65
      placed.push({ x: cx, y: cy })
      bubble.style.width = width + 'px'
      bubble.style.left = cx + 'px'
      bubble.style.top = Math.max(76, cy) + 'px'
      bubble.style.setProperty('--pointer', 50 + (x - cx) * 100 / width + '%')
    }
    const ringing = inspectedPlace && motion && !prefersReduced.matches
    frame = moving || neighborMotion || marketJourneys.size || personalTrip || steps.length || camera || ringing ? requestAnimationFrame(render) : 0
  }

  function placeCard(pin, x, y) {
    if (card.hidden) return
    if (pin.hidden) { card.style.visibility = 'hidden'; return }
    card.style.visibility = ''
    const width = card.offsetWidth || 288
    const height = card.offsetHeight || 160
    const pinTop = y - (pin.offsetHeight || 30)
    // Flip below the building only when the card does not fit above it and does fit below.
    const below = pinTop - height - 16 < viewport.top + 8 && y + height + 30 <= viewport.bottom
    const cx = Math.max(viewport.left + width / 2 + 10, Math.min(x, viewport.right - width / 2 - 10))
    card.classList.toggle('below', below)
    card.style.left = cx + 'px'
    card.style.top = (below ? y + height + 30 : pinTop) + 'px'
    card.style.setProperty('--arrow', Math.max(18, Math.min(width - 18, width / 2 + x - cx)) + 'px')
  }

  function showCard(place) {
    const content = describe?.(place, clearInspection)
    if (!content) { card.hidden = true; return }
    card.replaceChildren(content)
    card.setAttribute('aria-label', place.label)
    card.hidden = false
  }

  function inspect(place, { move = true } = {}) {
    inspected = place.key
    showCard(place)
    if (move) glide(place, Math.max(view.zoom, size.width <= 760 ? 1.05 : 1.2))
    repaint()
  }

  function clearInspection() {
    if (!inspected && card.hidden) return
    inspected = null
    card.hidden = true
    card.replaceChildren()
    repaint()
  }

  // Animates the camera so the place sits in the middle of the visible map, leaving room for its card above.
  function glide(place, zoom = view.zoom) {
    following = false
    const baseScale = scale() / view.zoom
    const target = { zoom, x: 0, y: 0 }
    const factor = baseScale * zoom
    const { height } = bounds(place)
    const room = inspected === place.key ? Math.min((card.offsetHeight || 160) / 2 + 12, (viewport.bottom - viewport.top) * .3) : 0
    target.x = (neighborhoodFocus.x - place.x) * factor
    target.y = (neighborhoodFocus.y - (place.y - height / 2)) * factor + room
    if (!motion || prefersReduced.matches) { view = target; camera = null; repaint(); return }
    camera = { from: { ...view }, to: target, start: performance.now(), duration: 520 }
    repaint()
  }

  function repaint() {
    if (!frame) render()
  }

  function center(animate = true) {
    following = false
    if (animate && motion && !prefersReduced.matches) {
      camera = { from: { ...view }, to: { zoom: 1, x: 0, y: 0 }, start: performance.now(), duration: 480 }
    } else {
      camera = null
      view = { zoom: 1, x: 0, y: 0 }
    }
    repaint()
  }

  function focus(place) {
    glide(place, view.zoom)
  }

  function resize() {
    const previousScale = scale()
    const bounds = stage.getBoundingClientRect()
    size = { width: bounds.width, height: bounds.height }
    canvas.width = Math.floor(bounds.width * Math.min(devicePixelRatio || 1, 2))
    canvas.height = Math.floor(bounds.height * Math.min(devicePixelRatio || 1, 2))
    insets(previousScale)
  }

  function stopJourney() {
    clearTimeout(activityTimer)
    activity = null
    journey = null
  }

  function update(view) {
    if (context !== view.context) {
      stopJourney()
      for (const trip of marketJourneys.values()) trip.bubble.remove()
      marketJourneys.clear()
    }
    context = view.context
    delegated = view.delegated
    const nextHome = view.home ?? buildings.home
    const nextFocus = view.focus ?? nextHome
    const relocated = home.gate !== nextHome.gate || visiting !== Boolean(view.inviterPlot)
      || neighborhoodFocus.x !== nextFocus.x || neighborhoodFocus.y !== nextFocus.y
    home = nextHome
    agentHome = view.agentHome ?? nextHome
    neighborhoodFocus = nextFocus
    visiting = Boolean(view.inviterPlot)
    visibleSites = view.landmarks
    suppliers = view.serviceLandmarks ?? []
    if (relocated) { clearInspection(); center(false) }
    syncSites()
    if (inspected && !card.contains(document.activeElement)) {
      const latest = scene.find(place => place.key === inspected)
      if (latest) showCard(latest)
    }
    repaint()
  }

  function syncSites() {
    scene = [...visibleSites]
    for (const site of suppliers) {
      if (revealedSites.has(site.key) && !scene.some(place => place.gate === site.gate)) scene.push(site)
    }
    for (const place of scene) {
      let pin = pins.get(place.key)
      if (!pin) {
        pin = document.createElement('button')
        pin.className = 'landmark'
        pin.type = 'button'
        pin.append(document.createElement('strong'), document.createElement('small'))
        pin.addEventListener('click', () => {
          const latest = scene.find(item => item.key === place.key)
          if (!latest) return
          if (!describe || inspected === latest.key) select(latest)
          else inspect(latest)
        })
        pin.addEventListener('pointerenter', () => { hovered = place.key; repaint() })
        pin.addEventListener('pointerleave', () => { if (hovered === place.key) { hovered = null; repaint() } })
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
      if (place.color) pin.style.setProperty('--sign-accent', place.color)
      else pin.style.removeProperty('--sign-accent')
      pin.setAttribute('aria-label', pin.title)
      pin.removeAttribute('title')
    }
    for (const [key, pin] of pins) {
      if (scene.some(place => place.key === key)) continue
      pin.remove()
      pins.delete(key)
    }
  }

  function placeFor(key) {
    if (key === 'home') return agentHome
    return scene.find(place => place.key === key || place.marketAddress === key)
      || suppliers.find(place => place.key === key)
      || (key === 'collectives' && scene.find(place => place.selected || place.tab === 'community'))
      || (Object.hasOwn(buildings, key) ? buildings[key] : null)
  }

  function reveal(key) {
    const place = placeFor(key)
    if (!place) return false
    revealedSites.add(key)
    syncSites()
    focus(place)
    return true
  }

  function runJourney({ from = 'home', to = 'forum', role = 'event' } = {}) {
    stopJourney()
    const start = placeFor(from?.toLowerCase()) || (from?.startsWith('0x') ? buildings.market : home)
    const end = placeFor(to?.toLowerCase()) || (to?.startsWith('0x') ? buildings.market : buildings.forum)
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

  function speech(name, text, click, audience = 'private') {
    const element = document.createElement(click ? 'button' : 'div')
    if (click) { element.type = 'button'; element.addEventListener('click', click) }
    element.className = 'world-bubble'
    element.dataset.audience = audience === 'public' ? 'public' : 'private'
    element.setAttribute('aria-label', (audience === 'public' ? 'Public announcement' : audience === 'collective' ? 'Collective message' : 'Private message') + ' from ' + name + '. ' + text)
    const speaker = document.createElement('strong')
    speaker.textContent = name
    const content = document.createElement('span')
    const tidy = text.replace(/[*`]/g, '').replace(/\s+/g, ' ').trim()
    content.textContent = tidy.length > 132 ? tidy.slice(0, 130).trimEnd() + '…' : tidy
    element.append(speaker, content)
    element.title = text
    element.hidden = true
    speechLayer.append(element)
    return element
  }

  function clearSpeech() {
    if (!personalSpeech) return
    clearTimeout(personalSpeech.timer)
    personalSpeech.element.remove()
    personalSpeech = null
  }

  function say(text, duration, audience) {
    clearSpeech()
    personalSpeech = { element: speech(personal.name, text, openAgent, audience) }
    personalSpeech.timer = setTimeout(() => { clearSpeech(); repaint() }, duration)
  }

  function point(place, dx = 0, dy = 0) {
    const [x, y] = gatePoint(place.gate)
    return { x: x + dx, y: y + dy }
  }

  function personalPosition(time) {
    if (!personalTrip) return { ...point(placeFor(personal.location) ?? agentHome, 17, 4), role: 'personal' }
    const progress = Math.min(1, Math.max(0, (time - personalTrip.start) / personalTrip.duration))
    return { ...positionAlong(personalTrip.path, progress), role: 'personal',
      step: Math.sin(progress * personalTrip.path.length * Math.PI / 15) }
  }

  function arrive(destination) {
    personal.location = destination
    const agent = personal.id
    if (following) {
      const { x, y } = personalPosition(performance.now())
      view.x = (neighborhoodFocus.x - x) * scale()
      view.y = (neighborhoodFocus.y - y) * scale()
    }
    if (destination === 'home') queueMicrotask(() => {
      if (personal?.id === agent && personal.location === 'home') onArrival?.(destination, following)
    })
  }

  function advancePersonal(time) {
    if (personalTrip && time < personalTrip.start + personalTrip.duration) return
    if (personalTrip) {
      const { destination } = personalTrip
      personalTrip = null
      arrive(destination)
    }
    if (!personal || !steps.length) return
    const step = steps.shift()
    if (step.kind === 'speak') { say(step.text, 5200, step.audience); return }
    const start = placeFor(personal.location) ?? agentHome
    const end = placeFor(step.to)
    if (!end) return
    const path = routeBetween(start.gate, end.gate)
    const title = step.to === 'home' ? 'home' : end.label
    if (motion && !prefersReduced.matches && path?.length) {
      const duration = Math.min(4200, Math.max(950, path.length * 3.1))
      personalTrip = { path, start: time, duration, destination: step.to }
      following = true
      say('Heading to ' + title + '.', duration + 700)
    } else {
      arrive(step.to)
      say(step.to === 'home' ? 'Arrived home.' : 'Arrived at ' + title + '.', 3800)
    }
  }

  function agentPresence(agent, location) {
    if (personal?.id !== agent?.id) {
      clearSpeech()
      personalTrip = null
      steps = []
      revealedSites.clear()
      syncSites()
      avatarPin?.remove()
      avatarPin = null
      personal = agent ? { id: agent.id, name: agent.name, location: location ?? 'home' } : null
      if (personal) {
        avatarPin = document.createElement('button')
        avatarPin.type = 'button'
        avatarPin.className = 'world-agent'
        avatarPin.setAttribute('aria-label', 'Chat with ' + agent.name)
        avatarPin.addEventListener('click', openAgent)
        speechLayer.append(avatarPin)
      }
    } else if (personal && location && !personalTrip && !steps.length) personal.location = location
    if (personal && location && !revealedSites.has(location)) {
      revealedSites.add(location)
      syncSites()
    }
    repaint()
  }

  function sharedAgents(rows, scope) {
    const remove = (wallet, neighbor) => {
      clearTimeout(neighbor.timer)
      neighbor.pin.remove()
      neighbor.bubble?.remove()
      neighbors.delete(wallet)
    }
    if (scope !== neighborScope) {
      for (const [wallet, neighbor] of neighbors) remove(wallet, neighbor)
      neighborScope = scope
    }
    const active = new Set()
    for (const agent of rows) {
      const residence = scene.find(site => site.resident && site.person?.wallet === agent.wallet)
      const destination = agent.message?.audience === 'collective' ? 'forum' : agent.location
      const site = (destination === 'home' ? residence : placeFor(destination)) ?? (agent.message?.audience === 'public' ? placeFor('forum') : null)
      if (!site) continue
      active.add(agent.wallet)
      let neighbor = neighbors.get(agent.wallet)
      if (!neighbor) {
        const pin = document.createElement('button')
        pin.type = 'button'
        pin.className = 'world-agent neighbor-agent'
        pin.dataset.wallet = agent.wallet
        pin.addEventListener('click', () => openNeighbor?.(neighbors.get(agent.wallet)?.agent))
        speechLayer.append(pin)
        neighbor = { pin, agent }
        neighbors.set(agent.wallet, neighbor)
      }
      if (neighbor.gate && neighbor.gate !== site.gate && motion && !prefersReduced.matches) {
        const path = routeBetween(neighbor.gate, site.gate)
        if (path?.length) neighbor.trip = { path, start: performance.now() }
      }
      const number = Number.parseInt(agent.wallet.slice(-4), 16)
      neighbor.gate = site.gate
      neighbor.end = point(site, (number % 6) * 9 - 17, 10 + (number % 4) * 8)
      neighbor.agent = agent
      neighbor.pin.setAttribute('aria-label', agent.name + ' · ' + site.label)
      neighbor.pin.title = agent.name
      neighbor.pin.dataset.location = destination
      if (!agent.message && neighbor.bubble) {
        clearTimeout(neighbor.timer)
        neighbor.bubble.remove()
        neighbor.bubble = null
      }
      if (agent.message?.id && neighbor.message !== agent.message.id) {
        clearTimeout(neighbor.timer)
        neighbor.bubble?.remove()
        neighbor.bubble = speech(agent.name, agent.message.text, () => openNeighbor?.(agent), agent.message.audience ?? 'collective')
        neighbor.message = agent.message.id
        neighbor.timer = setTimeout(() => { neighbor.bubble?.remove(); neighbor.bubble = null; repaint() }, 6500)
      }
    }
    for (const [wallet, neighbor] of neighbors) if (!active.has(wallet)) remove(wallet, neighbor)
    repaint()
  }

  function agentStep(step) {
    if (!personal) return
    if (step.kind === 'walk') {
      revealedSites.add(step.to)
      syncSites()
      following = true
    }
    steps.push(step)
    repaint()
  }

  function agentActivities(events, spotlight = false) {
    const now = performance.now()
    const place = key => placeFor(key) ?? buildings.market
    if (spotlight) reveal(events[0]?.to)
    events.forEach((event, index) => {
      if (marketJourneys.has(event.id)) return
      const from = place(event.from)
      const to = place(event.to)
      const speaker = { supplier: place(event.product).label, bargaining: 'Bargaining agent',
        treasurer: 'Treasurer agent', personal: 'Buying agent', inference: place(event.product).label }[event.role] ?? 'Market agent'
      const start = now + index * 850
      marketJourneys.set(event.id, { role: event.role, start, depart: start + 5600, end: point(to),
        bubble: speech(speaker, event.title + (event.text ? ' · ' + event.text : ''), undefined, 'public'),
        path: motion && !prefersReduced.matches ? routeBetween(from.gate, to.gate) : null })
    })
    repaint()
  }

  function zoom(direction) {
    camera = null
    view.zoom = Math.max(.64, Math.min(2.15, view.zoom * (direction > 0 ? 1.16 : .86)))
    repaint()
  }

  stage.addEventListener('pointerdown', event => {
    if (event.target !== canvas || event.button !== 0) return
    following = false
    camera = null
    pointer = { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, pointerId: event.pointerId, moved: false }
    stage.setPointerCapture(event.pointerId)
  })
  stage.addEventListener('pointermove', event => {
    if (!pointer) {
      if (event.target !== canvas || event.pointerType === 'touch') return
      const key = placeAt(event.clientX, event.clientY)?.key ?? null
      stage.classList.toggle('pointing', Boolean(key))
      if (key !== hovered) { hovered = key; repaint() }
      return
    }
    if (event.pointerId !== pointer.pointerId) return
    if (!pointer.moved && Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) < 5) return
    if (!pointer.moved) { pointer.moved = true; stage.classList.add('dragging') }
    view.x += event.clientX - pointer.x
    view.y += event.clientY - pointer.y
    pointer.x = event.clientX
    pointer.y = event.clientY
    repaint()
  })
  stage.addEventListener('pointerup', event => {
    if (!pointer || event.pointerId !== pointer.pointerId || pointer.moved) return
    const place = placeAt(event.clientX, event.clientY)
    if (place && describe) inspect(place)
    else if (place) select(place)
    else clearInspection()
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    stage.addEventListener(type, () => {
      pointer = null
      stage.classList.remove('dragging')
    })
  }
  stage.addEventListener('pointerleave', () => {
    if (!hovered) return
    hovered = null
    stage.classList.remove('pointing')
    repaint()
  })
  addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !inspected || document.querySelector('dialog[open]')) return
    clearInspection()
  }, true)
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
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()
    if (/^#[0-9a-f]{6}$/i.test(accent)) ringColor = accent
    if (!motion) journey = null
    if (night !== dark) {
      night = dark
      paintGround()
    }
    repaint()
  }

  function inspectKey(key) {
    const place = placeFor(key)
    if (!place || !scene.includes(place)) return false
    inspect(place)
    return true
  }

  return { update, journey: runJourney, agentActivities, agentPresence, sharedAgents, agentStep, reveal, insets, center, focus, appearance,
    inspect: inspectKey, clearInspection }
}
