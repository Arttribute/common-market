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

  return { terrain, actionMarker }
}

const easeOut = t => 1 - (1 - t) ** 3
const canvasPixelLimit = 8_000_000
const spritePixelLimit = 6_000_000
const avatarSize = .77
const avatarBounds = { left: -29, top: -53, width: 58, height: 60 }
const overlaps = (left, top, width, height, view) => left + width >= view.left && left <= view.right
  && top + height >= view.top && top <= view.bottom

export function createWorld({ stage, canvas, layer, speechLayer, select, describe, openAgent, openNeighbor, onArrival }) {
  const ctx = canvas.getContext('2d')
  const { actionMarker } = sceneGeometry(ctx)
  const ground = Object.assign(document.createElement('canvas'), { width: WIDTH, height: HEIGHT })
  ground.className = 'world-ground'
  ground.setAttribute('aria-hidden', 'true')
  stage.prepend(ground)
  const groundCtx = ground.getContext('2d')
  const groundDrawing = sceneGeometry(groundCtx)
  const sprites = new Map()
  let spritePixels = 0
  let groundDirty = true
  let night = false
  let motion = true
  let homeDesign
  let avatarDesigns = {}
  const defaultAvatars = new Map()
  let scene = []
  let sites = new Map()
  let hitSites = []
  let visibleSites = []
  let suppliers = []
  const revealedSites = new Set()
  let view = { zoom: 1, x: 0, y: 0 }
  let size = { width: 1, height: 1 }
  let pixelRatio = 1
  let spriteDensity = 1.5
  let viewport = { left: 0, right: 1, top: 0, bottom: 1 }
  let projection
  let layoutDirty = true
  let paintPending = true
  let context
  let pointer
  let hoverTarget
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
  let marketTimer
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
  let cardSize = { width: 288, height: 160, pinHeight: 30 }
  const cardObserver = new ResizeObserver(measureCard)

  function paintGround() {
    groundDrawing.terrain(night)
    if (night) for (const [x, y] of lampSites) glow(groundCtx, x, y - 23, 54, '#ffd16c', .59)
  }

  function clearSprites() {
    sprites.clear()
    spritePixels = 0
  }

  function sprite(key, { width, height }, paint) {
    const cached = sprites.get(key)
    if (cached) {
      sprites.delete(key)
      sprites.set(key, cached)
      return cached
    }
    const bitmap = document.createElement('canvas')
    bitmap.width = Math.ceil(width * spriteDensity)
    bitmap.height = Math.ceil(height * spriteDensity)
    const pixels = bitmap.width * bitmap.height
    const target = bitmap.getContext('2d')
    target.scale(bitmap.width / width, bitmap.height / height)
    paint(target)
    while (sprites.size && spritePixels + pixels > spritePixelLimit) {
      const [oldKey, old] = sprites.entries().next().value
      spritePixels -= old.width * old.height
      sprites.delete(oldKey)
    }
    if (pixels <= spritePixelLimit) {
      sprites.set(key, bitmap)
      spritePixels += pixels
    }
    return bitmap
  }

  function structureOptions({ size, width, height }) {
    return { size, maxWidth: width, maxHeight: height }
  }

  function structure(place) {
    const custom = place.preview ? homeDesign ?? place.design : place.design
    const asset = custom ?? { architecture: place.kind === 'forum' ? 'amphitheater' : place.kind }
    const options = { ...structureOptions(place), ...(custom ? { awning: true } : {
      roof: place.roof ?? (place.kind === 'kiosk' ? place.color : undefined), awning: place.awning, accent: place.color
    }) }
    return { asset, options }
  }

  function buildingDimensions(place, { asset, options } = structure(place)) {
    try { return buildingSize(asset.architecture, options) }
    catch { return { width: place.width ?? 100, height: place.height ?? 100, scale: 1 } }
  }

  function indexSites() {
    sites = new Map(scene.map(place => {
      const { x, y, color } = place
      const blueprint = structure(place)
      const { width, height, scale } = buildingDimensions(place, blueprint)
      const flag = color && place.kind !== 'kiosk' ? { x: -place.width * .36, height: place.key === 'home' ? 92 : 70, color } : null
      // Shadows, roof trim, and light spill can extend beyond the clickable building.
      const padding = Math.ceil(30 * scale + 4)
      const left = Math.floor(Math.min(-width / 2 - padding, (flag?.x ?? 0) - 3))
      const top = -Math.ceil(Math.max(height + padding, (flag?.height ?? 0) + 3))
      const image = { left, top, width: Math.ceil(width / 2 + padding) - left, height: padding - top }
      const hit = { left: x - width / 2 - 6, right: x + width / 2 + 6, top: y - height - 6, bottom: y + 14, width }
      const { asset: { architecture, palette, ornament, accent, lighting }, options } = blueprint
      const art = JSON.stringify([architecture, palette, ornament, accent, lighting, scale, options.roof, options.awning, options.accent, flag])
      return [place.key, { ...blueprint, y, place, hit, image, flag, art,
        labelY: pinY(place, false, height), compactLabelY: pinY(place, true, height) }]
    }))
    hitSites = [...sites.values()].sort((a, b) => b.y - a.y)
    layoutDirty = true
  }

  function placeAt(x, y, left, top, factor) {
    const worldX = (x - left) / factor
    const worldY = (y - top) / factor
    return hitSites.find(({ hit }) => worldX >= hit.left && worldX <= hit.right && worldY >= hit.top && worldY <= hit.bottom)?.place ?? null
  }

  function drawHighlight({ place, hit }, selected) {
    const rx = Math.max(38, hit.width / 2 + 16)
    const ry = Math.max(13, rx * .3)
    ctx.save()
    ctx.beginPath()
    ctx.ellipse(place.x, place.y + 3, rx, ry, 0, 0, Math.PI * 2)
    ctx.fillStyle = selected ? ringColor + '2e' : night ? '#ffffff1c' : '#ffffff4d'
    ctx.fill()
    if (selected) {
      ctx.lineWidth = 3
      ctx.setLineDash([11, 8])
      ctx.strokeStyle = ringColor
      ctx.stroke()
    }
    ctx.restore()
  }

  function drawLandmark({ place, asset, options, flag, art, image }) {
    const base = sprite('building:' + art, image, target => {
      target.translate(-image.left, -image.top)
      drawBuilding(target, asset, 0, 0, { ...options, night })
      if (!flag) return
      const { box } = illustration(target)
      box(flag.x, -flag.height, 2, flag.height, 1, '#5a4634')
      box(flag.x - 1, 2 - flag.height, 17, 15, [2, 4, 4, 2], flag.color, '#544139')
      box(flag.x + 1, 5 - flag.height, 13, 2, 1, '#fff0c492')
    })
    const lifted = hovered === place.key || inspected === place.key
    const bitmap = lifted ? sprite('highlight:' + art, image, target => {
      target.filter = night ? 'brightness(1.18)' : 'brightness(1.07) saturate(1.08)'
      target.drawImage(base, 0, 0, image.width, image.height)
    }) : base
    ctx.drawImage(bitmap, place.x + image.left, place.y + image.top, image.width, image.height)
  }

  function insets(previousScale = scale(), bounds = stage.getBoundingClientRect()) {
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
    layoutDirty = true
    repaint()
  }

  function scale() {
    const factor = size.width <= 760
      ? Math.min(size.width / 905, (viewport.bottom - viewport.top) / 635)
      : Math.min(size.width / 1820, size.height / 1150)
    return Math.max(.22, factor) * view.zoom
  }

  function origin(factor = scale()) {
    const x = (viewport.left + viewport.right) / 2
    const y = (viewport.top + viewport.bottom) / 2
    return [x - factor * neighborhoodFocus.x + view.x, y - factor * neighborhoodFocus.y + view.y]
  }

  function character({ x, y, role, step = 0, facing = 1, avatar }, view) {
    if (!overlaps(x + avatarBounds.left, y + avatarBounds.top, avatarBounds.width, avatarBounds.height, view)) return
    if (role === 'event') { actionMarker(x, y); return }
    let design = avatar || avatarDesigns[role] || defaultAvatars.get(role)
    if (!design) {
      design = newAsset('avatar', role)
      defaultAvatars.set(role, design)
    }
    // The pose changes by a few pixels. Cache those poses while the route stays continuous.
    const pose = Math.round(step * 6)
    const { body, accent, face, accessory } = design
    const image = sprite(['avatar', body, accent, face, accessory, pose, facing].join('/'), avatarBounds,
      target => drawAvatar(target, design, -avatarBounds.left, -avatarBounds.top, { size: avatarSize, step: pose / 6, facing, shade: night }))
    ctx.drawImage(image, x + avatarBounds.left, y + avatarBounds.top, avatarBounds.width, avatarBounds.height)
  }

  function pinY(place, compact, height) {
    if (place.kind === 'kiosk') return place.y + (compact ? 94 : 32)
    const residence = place.key === 'home' || place.resident
    if (compact) return residence ? place.y - height - 8 : place.y + 16
    if (place.kind === 'tower') return place.y - 67
    if (place.standing && place.road === 640) return place.y - 78
    if (residence) return place.y - height - 19
    return place.y - ({ vault: 135, forum: 109, market: 158 }[place.key] ?? 109)
  }

  function moveOverlay(element, x, y, hidden) {
    if (element.hidden !== hidden) element.hidden = hidden
    if (hidden) return
    const transform = 'translate(' + Math.round(x * 4) / 4 + 'px, ' + Math.round(y * 4) / 4 + 'px)'
    if (element.style.transform !== transform) element.style.transform = transform
  }

  function layoutSites(left, top, factor) {
    const compact = size.width <= 760
    const homeSite = sites.get('home')
    const homeY = compact ? homeSite?.compactLabelY : homeSite?.labelY
    const homeLabelY = top + (homeY ?? pinY(home, compact, buildingDimensions(home).height)) * factor
    const labelGap = compact ? 42 : 53
    for (const [key, { place, labelY, compactLabelY }] of sites) {
      const pin = pins.get(key)
      const x = left + place.x * factor
      let y = top + (compact ? compactLabelY : labelY) * factor
      if (place.inviter && Math.abs(place.x - home.x) * factor < (compact ? 116 : 183) && Math.abs(y - homeLabelY) < labelGap) {
        y = homeLabelY - labelGap >= 28 ? homeLabelY - labelGap : homeLabelY + labelGap
      }
      moveOverlay(pin, x, y, x < viewport.left + 29 || x > viewport.right - 26 || y < 28 || y > viewport.bottom - 11)
      pin.classList.toggle('selected', inspected ? key === inspected : Boolean(place.selected))
      if (key === inspected) placeCard(pin, x, y)
    }
    layoutDirty = false
  }

  function applyHover(left, top, factor) {
    const candidate = typeof hoverTarget === 'string' ? hoverTarget
      : hoverTarget && placeAt(hoverTarget.x, hoverTarget.y, left, top, factor)?.key
    const key = candidate && sites.has(candidate) ? candidate : null
    if (key === hovered) return false
    if (hovered) pins.get(hovered)?.classList.remove('hovered')
    hovered = key
    if (key) pins.get(key)?.classList.add('hovered')
    stage.classList.toggle('pointing', Boolean(key))
    return true
  }

  function render(time) {
    frame = 0
    const shouldPaint = paintPending
    paintPending = false
    if (camera) {
      const progress = Math.max(0, Math.min(1, (time - camera.start) / camera.duration))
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
    const factor = scale()
    const [left, top] = origin(factor)
    const hoverChanged = applyHover(left, top, factor)
    if (!shouldPaint && !hoverChanged) return
    if (groundDirty) {
      paintGround()
      groundDirty = false
    }
    const viewChanged = !projection || projection.left !== left || projection.top !== top || projection.factor !== factor
    if (viewChanged) {
      ground.style.transform = 'translate3d(' + left + 'px, ' + top + 'px, 0) scale(' + factor + ')'
      projection = { left, top, factor }
    }
    if (inspected && !sites.has(inspected)) clearInspection()
    if (viewChanged || layoutDirty) layoutSites(left, top, factor)
    ctx.resetTransform()
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.setTransform(factor * pixelRatio, 0, 0, factor * pixelRatio, left * pixelRatio, top * pixelRatio)
    const hoveredPlace = hovered !== inspected && sites.get(hovered)
    const inspectedPlace = sites.get(inspected)
    if (hoveredPlace) drawHighlight(hoveredPlace, false)
    if (inspectedPlace) drawHighlight(inspectedPlace, true)

    const moving = Boolean(journey && time < journey.until)
    const worldView = { left: -left / factor, right: (size.width - left) / factor, top: -top / factor, bottom: (size.height - top) / factor }
    const drawingOrder = []
    for (const site of sites.values()) {
      const { place, image } = site
      if (overlaps(place.x + image.left, place.y + image.top, image.width, image.height, worldView)) drawingOrder.push(site)
    }
    if (avatar) drawingOrder.push(avatar)
    else if (delegated && sites.has('home') && activity?.role !== 'personal') {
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
      moveOverlay(neighbor.pin, x, y, x < viewport.left + 15 || x > viewport.right - 15 || y < 30 || y > viewport.bottom)
      drawingOrder.push({ ...spot, role: 'personal', avatar: neighbor.agent.avatar, step: progress < 1 ? Math.sin(progress * 30) : 0 })
      if (neighbor.bubble) bubbles.push([neighbor.bubble, spot])
    }
    let marketMotion = false
    let nextMarketEvent = Infinity
    for (const [id, trip] of marketJourneys) {
      if (time < trip.start) { nextMarketEvent = Math.min(nextMarketEvent, trip.start); continue }
      if (time >= trip.depart) { trip.bubble.remove(); marketJourneys.delete(id); continue }
      const progress = trip.path ? Math.max(0, Math.min(1, (time - trip.start) / 2100)) : 1
      const position = trip.path ? positionAlong(trip.path, progress) : trip.end
      if (progress < 1) marketMotion = true
      nextMarketEvent = Math.min(nextMarketEvent, trip.depart)
      drawingOrder.push({ ...position, role: trip.role,
        step: progress < 1 ? Math.sin(progress * trip.path.length * Math.PI / 15) : 0 })
      bubbles.push([trip.bubble, position])
    }

    for (const item of drawingOrder.sort((a, b) => a.y - b.y)) {
      if (item.role) character(item, worldView)
      else drawLandmark(item)
    }
    if (avatarPin && avatar) {
      const x = left + avatar.x * factor
      const y = top + avatar.y * factor
      moveOverlay(avatarPin, x, y, x < viewport.left + 18 || x > viewport.right - 18 || y < 35 || y > viewport.bottom)
      if (avatarPin.dataset.location !== personal.location) avatarPin.dataset.location = personal.location
      const walking = String(Boolean(personalTrip))
      if (avatarPin.dataset.walking !== walking) avatarPin.dataset.walking = walking
    }
    const placed = []
    const width = Math.min(196, Math.max(90, (viewport.right - viewport.left) * .53))
    for (const [bubble, point] of bubbles) {
      const x = left + point.x * factor
      const y = top + point.y * factor
      if (x < viewport.left + 12 || x > viewport.right - 12 || y < 25 || y > viewport.bottom - 4) {
        if (!bubble.hidden) bubble.hidden = true
        continue
      }
      const cx = Math.max(viewport.left + width / 2 + 6, Math.min(x, viewport.right - width / 2 - 6))
      let cy = y - 29
      while (cy > 96 && placed.some(item => Math.abs(item.x - cx) < width && Math.abs(item.y - cy) < 60)) cy -= 65
      placed.push({ x: cx, y: cy })
      const bubbleWidth = width + 'px'
      if (bubble.style.width !== bubbleWidth) bubble.style.width = bubbleWidth
      moveOverlay(bubble, cx, Math.max(76, cy), false)
      const arrow = Math.round(500 + (x - cx) * 1000 / width) / 10 + '%'
      if (bubble.style.getPropertyValue('--pointer') !== arrow) bubble.style.setProperty('--pointer', arrow)
    }
    clearTimeout(marketTimer)
    if (moving || neighborMotion || marketMotion || personalTrip || steps.length || camera) repaint()
    else if (Number.isFinite(nextMarketEvent)) marketTimer = setTimeout(repaint, Math.max(0, nextMarketEvent - performance.now()))
  }

  function placeCard(pin, x, y) {
    if (card.hidden) return
    if (pin.hidden) { card.style.visibility = 'hidden'; return }
    card.style.visibility = ''
    const { width, height, pinHeight } = cardSize
    const pinTop = y - pinHeight
    // Flip below the building only when the card does not fit above it and does fit below.
    const below = pinTop - height - 16 < viewport.top + 8 && y + height + 30 <= viewport.bottom
    const cx = Math.max(viewport.left + width / 2 + 10, Math.min(x, viewport.right - width / 2 - 10))
    card.classList.toggle('below', below)
    card.style.left = cx + 'px'
    card.style.top = (below ? y + height + 30 : pinTop) + 'px'
    card.style.setProperty('--arrow', Math.max(18, Math.min(width - 18, width / 2 + x - cx)) + 'px')
  }

  function measureCard() {
    if (card.hidden) return
    const width = card.offsetWidth || 288
    const height = card.offsetHeight || 160
    const pinHeight = pins.get(inspected)?.offsetHeight || 30
    if (width === cardSize.width && height === cardSize.height && pinHeight === cardSize.pinHeight) return
    cardSize = { width, height, pinHeight }
    layoutDirty = true
    repaint()
  }

  function showCard(place) {
    cardObserver.disconnect()
    const content = describe?.(place, clearInspection)
    if (!content) { card.hidden = true; return }
    card.replaceChildren(content)
    card.setAttribute('aria-label', place.label)
    card.hidden = false
    cardObserver.observe(card)
    const pin = pins.get(place.key)
    if (pin) cardObserver.observe(pin)
    measureCard()
  }

  function inspect(place, { move = true } = {}) {
    inspected = place.key
    layoutDirty = true
    showCard(place)
    if (move) glide(place, Math.max(view.zoom, size.width <= 760 ? 1.05 : 1.2))
    repaint()
  }

  function clearInspection() {
    if (!inspected && card.hidden) return
    inspected = null
    card.hidden = true
    cardObserver.disconnect()
    card.replaceChildren()
    layoutDirty = true
    repaint()
  }

  // Animates the camera so the place sits in the middle of the visible map, leaving room for its card above.
  function glide(place, zoom = view.zoom) {
    following = false
    const baseScale = scale() / view.zoom
    const target = { zoom, x: 0, y: 0 }
    const factor = baseScale * zoom
    const { height } = buildingDimensions(place)
    const room = inspected === place.key ? Math.min(cardSize.height / 2 + 12, (viewport.bottom - viewport.top) * .3) : 0
    target.x = (neighborhoodFocus.x - place.x) * factor
    target.y = (neighborhoodFocus.y - (place.y - height / 2)) * factor + room
    if (!motion || prefersReduced.matches) { view = target; camera = null; repaint(); return }
    camera = { from: { ...view }, to: target, start: performance.now(), duration: 520 }
    repaint()
  }

  function scheduleFrame() {
    if (!frame && !document.hidden) frame = requestAnimationFrame(render)
  }

  function repaint() {
    paintPending = true
    scheduleFrame()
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
    const bounds = stage.getBoundingClientRect()
    const area = Math.max(1, bounds.width * bounds.height)
    const ratio = Math.min(devicePixelRatio || 1, 2, Math.sqrt(canvasPixelLimit / area))
    if (ratio === pixelRatio && bounds.width === size.width && bounds.height === size.height) return
    const previousScale = scale()
    const density = ratio > 1.5 ? 2 : 1.5
    if (density !== spriteDensity) clearSprites()
    spriteDensity = density
    pixelRatio = ratio
    size = { width: bounds.width, height: bounds.height }
    canvas.width = Math.max(1, Math.floor(bounds.width * pixelRatio))
    canvas.height = Math.max(1, Math.floor(bounds.height * pixelRatio))
    insets(previousScale, bounds)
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
      const latest = sites.get(inspected)?.place
      if (latest) showCard(latest)
    }
    repaint()
  }

  function syncSites() {
    scene = [...visibleSites]
    for (const site of suppliers) {
      if (revealedSites.has(site.key) && !scene.some(place => place.gate === site.gate)) scene.push(site)
    }
    indexSites()
    for (const place of scene) {
      let pin = pins.get(place.key)
      if (!pin) {
        pin = document.createElement('button')
        pin.className = 'landmark'
        pin.type = 'button'
        pin.append(document.createElement('strong'), document.createElement('small'))
        pin.dataset.key = place.key
        pin.addEventListener('click', () => {
          const latest = sites.get(place.key)?.place
          if (!latest) return
          if (!describe || inspected === latest.key) select(latest)
          else inspect(latest)
        })
        pins.set(place.key, pin)
        layer.append(pin)
      }
      const status = place.status ?? ''
      if (pin.firstChild.textContent !== place.label) pin.firstChild.textContent = place.label
      if (pin.lastChild.hidden !== !status) pin.lastChild.hidden = !status
      if (pin.lastChild.textContent !== status) pin.lastChild.textContent = status
      const label = status ? place.label + ' · ' + status : place.label
      if (pin.getAttribute('aria-label') !== label) pin.setAttribute('aria-label', label)
      if (pin.dataset.sign !== (place.sign ?? 'wood')) pin.dataset.sign = place.sign ?? 'wood'
      if (pin.dataset.standing !== (place.standing ?? '')) pin.dataset.standing = place.standing ?? ''
      if (pin.dataset.plot !== (place.plotId ?? '')) pin.dataset.plot = place.plotId ?? ''
      pin.classList.toggle('inviter', Boolean(place.inviter))
      if (pin.style.getPropertyValue('--sign-accent') !== (place.color ?? '')) pin.style.setProperty('--sign-accent', place.color ?? '')
    }
    for (const [key, pin] of pins) {
      if (sites.has(key)) continue
      pin.remove()
      pins.delete(key)
    }
  }

  function placeFor(key) {
    if (key === 'home') return agentHome
    return sites.get(key)?.place || scene.find(place => place.marketAddress === key)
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

  function agentActivities(events, spotlight = false, { replay = false } = {}) {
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
      marketJourneys.set(event.id, { role: event.role, replay, start, depart: start + 5600, end: point(to),
        bubble: speech(speaker, event.title + (event.text ? ' · ' + event.text : ''), undefined, event.audience ?? 'public'),
        path: motion && !prefersReduced.matches ? routeBetween(from.gate, to.gate) : null })
    })
    repaint()
  }

  function clearReplay() {
    let changed = false
    for (const [id, trip] of marketJourneys) {
      if (!trip.replay) continue
      trip.bubble.remove()
      marketJourneys.delete(id)
      changed = true
    }
    if (changed) repaint()
  }

  function zoomBy(factor) {
    const next = Math.max(.64, Math.min(2.15, view.zoom * factor))
    if (next === view.zoom) return
    camera = null
    view.zoom = next
    repaint()
  }

  function zoom(direction) {
    zoomBy(direction > 0 ? 1.16 : .86)
  }

  function trackHover(event) {
    if (pointer || event.pointerType === 'touch') return
    const target = event.target === canvas ? { x: event.offsetX, y: event.offsetY }
      : event.target.closest?.('.landmark')?.dataset.key
    if (target === hoverTarget) return
    hoverTarget = target
    scheduleFrame()
  }

  // Two fingers on a touch screen pinch to zoom; one finger pans.
  const touches = new Map()
  let pinch = null
  const spread = () => { const [a, b] = [...touches.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1 }
  stage.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch') {
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (touches.size === 2) {
        pinch = { distance: spread(), zoom: view.zoom }
        pointer = null
        stage.classList.remove('dragging')
        return
      }
    }
    if (pinch || pointer || event.target !== canvas || event.button !== 0) return
    following = false
    camera = null
    pointer = { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, pointerId: event.pointerId, moved: false }
    stage.setPointerCapture(event.pointerId)
  })
  stage.addEventListener('pointerover', trackHover)
  stage.addEventListener('pointermove', event => {
    if (touches.has(event.pointerId)) touches.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pinch && touches.size === 2) { zoomBy(pinch.zoom * spread() / pinch.distance / view.zoom); return }
    if (!pointer) { trackHover(event); return }
    if (event.pointerId !== pointer.pointerId) return
    if (!pointer.moved && Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) < 5) return
    if (!pointer.moved) {
      pointer.moved = true
      hoverTarget = undefined
      stage.classList.add('dragging')
    }
    view.x += event.clientX - pointer.x
    view.y += event.clientY - pointer.y
    pointer.x = event.clientX
    pointer.y = event.clientY
    repaint()
  })
  stage.addEventListener('pointerup', event => {
    if (!pointer || event.pointerId !== pointer.pointerId || pointer.moved) return
    const rect = stage.getBoundingClientRect()
    const factor = scale()
    const [left, top] = origin(factor)
    const place = placeAt(event.clientX - rect.left, event.clientY - rect.top, left, top, factor)
    if (place && describe) inspect(place)
    else if (place) select(place)
    else clearInspection()
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    stage.addEventListener(type, event => {
      touches.delete(event.pointerId)
      if (touches.size < 2) pinch = null
      if (!pointer || event.pointerId !== pointer.pointerId) return
      pointer = null
      stage.classList.remove('dragging')
    })
  }
  stage.addEventListener('pointerleave', () => {
    hoverTarget = undefined
    if (hovered) scheduleFrame()
  })
  document.addEventListener('visibilitychange', () => { if (!document.hidden) repaint() })
  addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !inspected || document.querySelector('dialog[open]')) return
    clearInspection()
  }, true)
  // A mouse wheel moves in large steps and a trackpad pinch (ctrlKey) in small ones, so zoom follows the distance moved.
  stage.addEventListener('wheel', event => {
    event.preventDefault()
    const lines = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1
    const delta = Math.max(-120, Math.min(120, event.deltaY * lines))
    zoomBy(Math.exp(-delta * (event.ctrlKey ? .01 : .0025)))
  }, { passive: false })
  addEventListener('keydown', event => {
    if (event.metaKey || event.ctrlKey || event.altKey || document.querySelector('dialog[open]')) return
    if (event.target.closest?.('input, textarea, select, [contenteditable]')) return
    if (event.key === '+' || event.key === '=') zoom(1)
    else if (event.key === '-' || event.key === '_') zoom(-1)
  })
  new ResizeObserver(resize).observe(stage)
  document.querySelector('#map-home').addEventListener('click', center)
  resize()
  function appearance({ dark, animate, building, avatars }) {
    const designChanged = homeDesign !== building
    homeDesign = building
    avatarDesigns = avatars ?? {}
    motion = animate
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()
    if (/^#[0-9a-f]{6}$/i.test(accent)) ringColor = accent
    if (!motion) journey = null
    if (night !== dark) {
      night = dark
      groundDirty = true
      clearSprites()
    }
    if (designChanged) indexSites()
    repaint()
  }

  function inspectKey(key) {
    const place = sites.get(key)?.place ?? placeFor(key)
    if (!place || !scene.includes(place)) return false
    inspect(place)
    return true
  }

  return { update, journey: runJourney, agentActivities, clearReplay, agentPresence, sharedAgents, agentStep, reveal, insets, center, focus, appearance,
    inspect: inspectKey, clearInspection }
}
