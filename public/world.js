import { drawAvatar, drawBuilding, loadAtlas, newAsset } from './assets.js'
import {
  WIDTH, HEIGHT, buildings, districts, supplierPlots, roads, plaza, bridge, pond, lampSites,
  gatePoint, routeBetween, positionAlong
} from './town-map.js'

const landscapes = {
  day: {
    grass: '#96c369', hill: '#7cab51', meadow: '#bfdb8d', brush: '#54833f',
    road: '#eddaaa', edge: '#c2a269', soil: '#69794042', stone: '#b9a88c',
    bank: '#9da978', shore: '#b8c292', water: '#67b6d9', ripple: '#d3f2f2',
    tree: '#4b8547', leaf: '#7eb85c', shade: '#29472e52'
  },
  night: {
    grass: '#263f2e', hill: '#1d352a', meadow: '#466746', brush: '#78945d',
    road: '#7a6850', edge: '#504632', soil: '#111e175e', stone: '#6e695b',
    bank: '#314c43', shore: '#495b44', water: '#28536a', ripple: '#84b2b9',
    tree: '#2b6044', leaf: '#548655', shade: '#091f1890'
  }
}

function seeded(seed) {
  return () => {
    seed = (1664525 * seed + 1013904223) >>> 0
    return seed / 2 ** 32
  }
}

function sceneGeometry(ctx) {
  const ink = '#46372e'
  function box(x, y, width, height, radius, color, outline, weight = 1.4) {
    ctx.beginPath()
    ctx.roundRect(x, y, width, height, radius)
    ctx.fillStyle = color
    ctx.fill()
    if (outline) {
      ctx.lineWidth = weight
      ctx.strokeStyle = outline
      ctx.stroke()
    }
  }

  function oval(x, y, radiusX, radiusY, color, outline, weight = 1) {
    ctx.beginPath()
    ctx.ellipse(x, y, radiusX, radiusY, 0, 0, Math.PI * 2)
    ctx.fillStyle = color
    ctx.fill()
    if (outline) {
      ctx.lineWidth = weight
      ctx.strokeStyle = outline
      ctx.stroke()
    }
  }

  function polygon(points, color, outline) {
    ctx.beginPath()
    points.forEach(([x, y], i) => i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y))
    ctx.closePath()
    ctx.fillStyle = color
    ctx.fill()
    if (outline) {
      ctx.strokeStyle = outline
      ctx.lineWidth = 2
      ctx.lineJoin = 'round'
      ctx.stroke()
    }
  }

  function shape(data, color, outline, weight = 1.6) {
    const path = new Path2D(data)
    if (color) {
      ctx.fillStyle = color
      ctx.fill(path)
    }
    if (outline) {
      ctx.strokeStyle = outline
      ctx.lineWidth = weight
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.stroke(path)
    }
  }

  function tree(x, y, scale, colors, variant) {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(scale, scale)
    oval(8, 1, 24, 8, colors.shade)
    box(-4, -23, 8, 25, 3, '#896444', '#44392a')
    oval(0, -25, 19, 18, colors.tree, '#2d4c32', 1.8)
    oval(variant ? 12 : -8, -24, 12, 10, colors.tree, '#2d4c32')
    oval(-4, -33, 12, 9, colors.leaf)
    oval(-8, -37, 5, 3.1, '#e4f2bf47')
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

  function roadPath({ curves }) {
    const path = new Path2D()
    path.moveTo(...curves[0][0])
    for (const [, a, b, end] of curves) path.bezierCurveTo(...a, ...b, ...end)
    return path
  }

  function terrain(night) {
    const colors = night ? landscapes.night : landscapes.day
    box(0, 0, WIDTH, HEIGHT, 0, colors.grass)
    const random = seeded(232)
    for (let i = 0; i < 46; i++) {
      const x = random() * WIDTH
      const y = random() * HEIGHT
      oval(x, y, 35 + random() * 123, 18 + random() * 47, i % 5 === 0 ? colors.meadow : colors.hill)
    }
    for (let i = 0; i < 520; i++) {
      const x = Math.round(random() * WIDTH)
      const y = Math.round(random() * HEIGHT)
      if (i % 8 === 0) {
        oval(x, y, 2.5, 2.1, ['#f0d292', '#e6c7d9', '#f5edde'][i % 3], colors.brush)
      } else {
        shape('M' + x + ' ' + y + ' l-1.3 -3 m1.3 3 l2 -4', null, colors.brush, .8)
      }
    }

    const water = 'M911 -50 C866 116 960 225 936 355 S922 480 906 571 S904 720 952 965'
    for (const [width, tint] of [[133, colors.bank], [121, colors.shore], [108, colors.water]]) {
      shape(water, null, tint, width)
    }
    for (const [x, y] of [[917, 110], [932, 173], [945, 286], [919, 374], [911, 540], [892, 671], [924, 802]]) {
      shape('M' + (x - 22) + ' ' + y + ' q17 -7 34 -2 m-21 11 q13 -4 23 -2', null, colors.ripple + '79', 2)
    }
    oval(pond.x, pond.y + 3, pond.rx + 8, pond.ry + 6, colors.soil)
    oval(pond.x, pond.y, pond.rx, pond.ry, colors.shore, colors.bank, 3)
    oval(pond.x, pond.y - 2, pond.rx - 7, pond.ry - 7, colors.water)
    shape('M320 739 q33 -19 65 -12 M348 755 q22 5 46 -4', null, colors.ripple, 2)

    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    const paths = roads.map(road => ({ width: road.width, path: roadPath(road) }))
    for (const { path, width } of paths) {
      ctx.strokeStyle = colors.soil
      ctx.lineWidth = width + 9
      ctx.stroke(path)
    }
    for (const { path, width } of paths) {
      ctx.strokeStyle = colors.edge
      ctx.lineWidth = width + 4
      ctx.stroke(path)
    }
    for (const { path, width } of paths) {
      ctx.strokeStyle = colors.road
      ctx.lineWidth = width
      ctx.stroke(path)
    }

    oval(plaza.x, plaza.y + 3, plaza.rx + 5, plaza.ry + 3, colors.soil)
    oval(plaza.x, plaza.y, plaza.rx, plaza.ry, colors.road, colors.edge, 3)
    for (let i = 0; i < 45; i++) {
      const angle = random() * Math.PI * 2
      const spread = .21 + random() * .69
      oval(plaza.x + Math.cos(angle) * plaza.rx * spread, plaza.y + Math.sin(angle) * plaza.ry * spread,
        2.8 + random() * 5, 2 + random() * 2, colors.stone)
    }
    for (const [x, y, width] of [[274, 435, 16], [392, 455, 24], [472, 448, 42], [769, 461, 44],
      [658, 333, 32], [475, 638, 30], [741, 646, 26], [1077, 463, 42], [1307, 445, 31]]) {
      for (let i = 0; i < 6; i++) oval(x + random() * width, y + random() * 9, 2 + random() * 2, 1.7, colors.stone)
    }

    const { x, y, width } = bridge
    const middle = x + width / 2
    const right = x + width
    shape('M' + x + ' ' + (y + 12) + ' Q' + middle + ' ' + (y - 12) + ' ' + right + ' ' + (y + 12)
      + ' L' + right + ' ' + (y + 24) + ' Q' + middle + ' ' + (y + 7) + ' ' + x + ' ' + (y + 24) + 'Z',
      '#93714e', '#5d4d3b', 2)
    const deck = 'M' + (x - 5) + ' ' + (y - 16) + ' Q' + middle + ' ' + (y - 32) + ' ' + (right + 5) + ' ' + (y - 16)
      + ' L' + (right + 5) + ' ' + (y + 14) + ' Q' + middle + ' ' + (y + 5) + ' ' + (x - 5) + ' ' + (y + 14) + 'Z'
    shape(deck, night ? '#9b7955' : '#d9b884', '#6f533b', 2)
    for (let i = 0; i <= 12; i++) {
      const offset = 9 + i * 10
      const bend = Math.sin(i / 12 * Math.PI) * 5
      shape('M' + (x + offset) + ' ' + (y - 16 - bend) + ' v27', null, '#79563b9e', 1)
    }
    shape('M' + (x - 5) + ' ' + (y - 17) + ' Q' + middle + ' ' + (y - 33) + ' ' + (right + 5) + ' ' + (y - 17), null, '#e6c998', 3)
    for (const post of [x, x + 42, right - 42, right]) {
      box(post - 3, y - 22, 6, 11, 2, '#816242', '#614936')
      box(post - 3, y + 8, 6, 11, 2, '#816242', '#614936')
    }

    const river = new Path2D(water)
    ctx.lineWidth = 140
    for (const [tx, ty, size] of [[386, 239, 1.04], [424, 219, .72], [472, 167, 1], [535, 116, .81],
      [577, 179, .58], [649, 124, 1.16], [692, 148, .66], [727, 108, .91], [902, 156, .71], [996, 257, .62],
      [1079, 154, 1], [1034, 183, .86], [1298, 186, 1.19], [1331, 204, .73], [1363, 229, .92],
      [350, 386, .94], [384, 470, .78], [354, 597, 1.15], [319, 627, .76], [481, 719, .87],
      [519, 753, .9], [545, 705, .68], [566, 741, .62], [612, 735, .73], [659, 723, .65],
      [491, 487, .63], [715, 492, .81], [760, 508, .64], [853, 574, .77], [873, 534, .65],
      [985, 523, .68], [1003, 550, .52], [1053, 533, .65], [1147, 535, .85], [1199, 516, .68],
      [1303, 643, .74], [1352, 608, 1.16], [1356, 688, .72], [1084, 732, 1.24], [1031, 760, .83]]) {
      if (ctx.isPointInStroke(river, tx, ty)) continue
      tree(tx, ty, size, colors, Math.round(tx) % 2)
    }
    for (const [lx, ly] of lampSites) lamp(lx, ly, night)
  }

  function window(x, y, width, height, night, arched = false) {
    box(x - 2, y - 2, width + 4, height + 4, arched ? [7, 7, 2, 2] : 2, '#f5e7c1', ink)
    box(x, y, width, height, arched ? [5, 5, 1, 1] : 1, night ? '#edbc64' : '#94bad3')
    box(x + width / 2 - .7, y + 1, 1.4, height - 2, 0, '#f5ead5')
    box(x + 1, y + height * .51, width - 2, 1.4, 0, '#f5ead5')
    box(x - 3, y + height, width + 6, 3, 1, '#bd9f77', ink, 1)
  }

  function buildingFloor(width, tone) {
    oval(8, 2, width * .57, 9.5, '#2037283e')
    box(-width / 2 - 4, -1, width + 8, 6, 2, tone, ink)
  }

  function cottage(night, roof = '#bd8157', wall = '#edcf9a') {
    buildingFloor(118, '#b7a17d')
    box(-57, -60, 114, 61, 4, wall, ink, 2.3)
    box(-56, -12, 112, 11, [0, 0, 3, 3], '#c79872')
    box(34, -106, 14, 42, 1, '#9f5d48', ink, 2)
    box(31, -107, 19, 7, 2, '#bc7659', ink)
    polygon([[-67, -56], [-42, -101], [36, -101], [67, -56]], roof, ink)
    for (let i = -3; i < 4; i++) shape('M' + (i * 11) + ' -97 L' + (i * 15) + ' -59', null, '#563b3c60', 1.4)
    box(-65, -59, 130, 6, 2, '#f2dbad', ink)
    polygon([[-24, -57], [0, -87], [24, -57]], '#eed7a7', ink)
    window(-5, -71, 10, 12, night, true)
    window(-39, -43, 17, 20, night, true)
    window(25, -43, 17, 20, night, true)
    box(-11, -35, 22, 36, [7, 7, 2, 2], '#9c604c', ink, 2)
    box(-8, -31, 16, 10, [4, 4, 1, 1], night ? '#fad280' : '#afaaa1', ink)
    oval(5, -14, 1.6, 1.6, '#f0c674')
  }

  function tower(night) {
    buildingFloor(91, '#a2a598')
    polygon([[43, -157], [60, -164], [60, -9], [44, 0]], '#537981', ink)
    box(-43, -157, 87, 156, 3, '#92bcc6', ink, 2.3)
    box(-47, -160, 94, 9, 2, '#e4dfcb', ink, 2)
    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 4; col++) {
        const color = night && (row * 3 + col) % 7 < 3 ? '#f8d581' : '#80aabd'
        box(-38 + col * 19, -145 + row * 17, 15, 13, 1, color, '#577d8f', .9)
      }
    }
    polygon([[-38, -147], [-27, -147], [26, -41], [13, -41]], '#edfbeb4d')
    box(-48, -22, 97, 20, 3, '#dfd6ba', ink, 1.8)
    box(-14, -19, 28, 20, [3, 3, 0, 0], '#5c8d9b', ink)
    shape('M0 -18 v17', null, '#c3dbd9', 1.8)
    shape('M-23 -164 V-180 Q-11 -175 -4 -181', null, '#58453a', 2.7)
  }

  function vault(night) {
    buildingFloor(111, '#b7ad93')
    box(-52, -57, 104, 57, 3, '#c9c3ad', ink, 2)
    polygon([[-59, -55], [0, -101], [59, -55]], '#78848b', ink)
    polygon([[-44, -58], [0, -91], [44, -58]], '#d2cdb8', ink)
    oval(0, -72, 8, 8, '#d9ac5c', '#6b563e', 2)
    shape('M0 -77 v10 m-3 -5 h6', null, '#7d6545', 1.5)
    box(-61, -59, 122, 8, 2, '#dad1b7', ink)
    for (const x of [-42, -25, 25, 42]) {
      box(x - 4, -49, 9, 49, 2, '#f0e1bf', '#736650', 1)
      box(x - 5, -51, 11, 4, 1, '#d3c7ab', ink, 1)
    }
    box(-12, -40, 24, 42, [11, 11, 0, 0], night ? '#ebbf65' : '#b08951', ink, 2)
    shape('M0 -38 v36', null, '#8d6544')
    oval(5, -17, 2, 2, '#fff0a5', '#9c7547')
    box(-56, 0, 112, 4, 2, '#ddd0b3', ink)
  }

  function forum(night) {
    oval(2, -15, 74, 24, '#2035236b')
    oval(0, -24, 69, 39, '#d5c9ad', ink, 2.5)
    for (const [rw, rh, light] of [[58, 33, '#b29f85'], [45, 26, '#c3b296'], [32, 19, '#dfd1ae']]) {
      const arc = 'M-' + rw + ' -20 A' + rw + ' ' + rh + ' 0 0 1 ' + rw + ' -20'
      shape(arc, null, ink, 9)
      shape(arc, null, light, 6)
    }
    for (const x of [-58, 58]) {
      box(x - 3, -64, 8, 43, 2, '#ede1c4', ink)
      box(x - 6, -66, 14, 5, 2, '#e5d5b6', ink)
    }
    box(-12, -14, 24, 14, 3, night ? '#e7ae62' : '#a97551', ink)
    box(-4, -20, 8, 5, 1, '#f1e2bc', ink, 1)
  }

  function bazaar(night) {
    buildingFloor(117, '#ba9d7b')
    box(-55, -55, 110, 56, 3, '#e5c395', ink, 2)
    shape('M-36 -55 Q-34 -79 -9 -89 Q-1 -93 0 -101 Q3 -91 12 -88 Q34 -77 36 -55Z',
      '#5e9187', ink, 2.5)
    shape('M-14 -57 Q-11 -77 0 -97 Q14 -77 17 -57Z', '#8bb3a0', null)
    box(-58, -58, 116, 10, 2, '#e0ab66', ink)
    for (const dx of [-35, 0, 35]) {
      shape('M' + (dx - 10) + ' -2 v-26 q0 -9 10 -15 q10 7 10 15 v26Z',
        night ? '#dfab64' : '#8b7756', ink, 1.65)
      if (dx) shape('M' + dx + ' -39 v35', null, '#ddc998', 1.5)
    }
    for (let i = -44; i <= 43; i += 12) oval(i, -53, 2.3, 2.2, '#668598')
    for (const x of [-21, 21]) oval(x, -35, 3, 4.2, '#f0bc6e', '#8b653d')
  }

  function clock() {
    buildingFloor(31, '#ab9172')
    box(-14, -87, 28, 89, 2, '#a8654b', ink, 2)
    box(-14, -74, 28, 22, 1, '#f0d8aa', ink)
    oval(0, -63, 8, 8, '#fff0c8', ink, 1.5)
    shape('M0 -68 v5 l4 2', null, '#5e4b3e', 1.2)
    polygon([[-19, -87], [0, -112], [19, -87]], '#6d8190', ink)
    oval(0, -111, 2.1, 2, '#c49b62', ink)
    box(-5, -17, 10, 18, [4, 4, 1, 1], '#7e5545', ink)
  }

  return { terrain, cottage, tower, vault, forum, bazaar, clock, box }
}

const decorativeBuildings = [
  { x: 410, y: 403, kind: 'cottage', size: .53, roof: '#9b755f', wall: '#debb91' },
  { x: 486, y: 412, kind: 'cottage', size: .62, roof: '#788d93', wall: '#eddfab' },
  { x: 513, y: 527, kind: 'cottage', size: .49, roof: '#b78168', wall: '#dfb48c' },
  { x: 728, y: 420, kind: 'clock', size: .93 },
  { x: 1053, y: 337, kind: 'cottage', size: .51, roof: '#6d8586', wall: '#e8ce9b' },
  { x: 1232, y: 355, kind: 'cottage', size: .57, roof: '#86a095', wall: '#e3c794' },
  { x: 1295, y: 560, kind: 'cottage', size: .51, roof: '#bb8c59', wall: '#e1d39c' },
  { x: 504, y: 807, kind: 'cottage', size: .63, roof: '#b88462', wall: '#e8cda3' }
]

const windows = {
  cottage: [[-31, -34], [32, -34], [0, -21]],
  tower: [[-19, -119], [18, -103], [-18, -69], [8, -16]],
  vault: [[0, -18]],
  bazaar: [[-24, -28], [25, -27]],
  forum: [[0, -5]]
}

export function createWorld({ stage, canvas, layer, select }) {
  const ctx = canvas.getContext('2d')
  const drawing = sceneGeometry(ctx)
  const ground = Object.assign(document.createElement('canvas'), { width: WIDTH, height: HEIGHT })
  const groundCtx = ground.getContext('2d')
  const groundDrawing = sceneGeometry(groundCtx)
  let atlas
  let night = false
  let motion = true
  let homeDesign
  let avatarDesigns = {}
  let scene = []
  let view = { zoom: 1, x: 0, y: 0 }
  let size = { width: 1, height: 1 }
  let current
  let pointer
  let journey
  let frame = 0
  let hasOwner = false
  let activity
  const prefersReduced = matchMedia('(prefers-reduced-motion: reduce)')
  const pins = new Map()

  function light(target, x, y, radius, strength) {
    const glow = target.createRadialGradient(x, y, 0, x, y, radius)
    glow.addColorStop(0, 'rgba(255,192,89,' + strength + ')')
    glow.addColorStop(.55, 'rgba(255,181,84,' + (strength * .3) + ')')
    glow.addColorStop(1, 'rgba(255,181,84,0)')
    target.fillStyle = glow
    target.fillRect(x - radius, y - radius, radius * 2, radius * 2)
  }

  function paintGround() {
    groundDrawing.terrain(night)
    if (night) for (const [x, y] of lampSites) light(groundCtx, x, y - 23, 40, .62)
  }

  function drawLandmark(place) {
    const { x, y, kind, size = 1 } = place
    const decorated = place.key === 'home' && homeDesign && drawBuilding(ctx, atlas, homeDesign, x, y, { night, size })
    if (!decorated) {
      ctx.save()
      ctx.translate(x, y)
      ctx.scale(size, size)
      if (night) ctx.filter = 'brightness(.77) saturate(.85)'
      drawing[kind](night, place.roof, place.wall)
      ctx.restore()
    }
    if (night) {
      const fixture = windows[decorated ? homeDesign.architecture : kind] ?? []
      for (const [dx, dy] of fixture) light(ctx, x + dx * size, y + dy * size, 22 * size, .5)
    }
    if (place.blocked) {
      drawing.box(x - 33, y + 10, 66, 8, 2, '#aa5c4a', '#6d3b37')
      for (let dx = -28; dx < 29; dx += 16) drawing.box(x + dx, y + 11, 6, 6, 1, '#f2d5a2')
    }
  }

  function loadHomeAtlas() {
    if (!homeDesign || atlas) return
    loadAtlas().then(loaded => { atlas = loaded; repaint() })
      .catch(() => { /* The native town drawing is still available. */ })
  }

  function scale() {
    const available = size.width <= 760 ? size.width : size.width - 392
    return Math.max(.33, Math.min(available / 985, size.height / 750)) * view.zoom
  }

  function origin() {
    const height = size.width <= 760 ? Math.max(180, size.height - Math.min(innerHeight * .55, 470)) : size.height
    const x = size.width <= 760 ? size.width / 2 : (size.width + 392) / 2
    return [x - scale() * 807 + view.x, height / 2 - scale() * 425 + view.y]
  }

  function character(person) {
    const { x, y, role, step, facing } = person
    drawAvatar(ctx, avatarDesigns[role] || newAsset('avatar', role), x, y, { size: .68, step, facing, shade: night })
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
    const drawingOrder = [...decorativeBuildings, ...scene]
    if (hasOwner && activity?.role !== 'personal') {
      const [x, y] = gatePoint('home')
      drawingOrder.push({ x: x + 25, y, role: 'personal' })
    }
    if (moving) {
      const progress = Math.max(0, (time - journey.start) / (journey.until - journey.start))
      const position = positionAlong(journey.path, progress)
      const step = Math.floor(progress * journey.path.length / 17) % 2
      drawingOrder.push({ ...position, step, role: activity.role })
    } else if (activity) drawingOrder.push(activity)

    for (const item of drawingOrder.sort((a, b) => a.y - b.y)) {
      if (item.role) character(item)
      else drawLandmark(item)
    }
    for (const place of scene) {
      const element = pins.get(place.key)
      if (!element) continue
      const x = left + place.x * factor
      const mobileOffset = size.width <= 760 && place.gate === 'vault' ? -18 : 0
      const y = top + (place.y + (place.kind === 'forum' ? 21 : 16)) * factor + mobileOffset
      element.style.left = x + 'px'
      element.style.top = y + 'px'
      element.hidden = x < (size.width <= 760 ? 25 : 393) || x > size.width - 25 || y < 35 || y > size.height - 25
      element.classList.toggle('selected', current === place.key)
    }
    frame = moving ? requestAnimationFrame(render) : 0
  }

  function repaint() {
    if (!frame) render()
  }

  function center() {
    view = { zoom: 1, x: 0, y: 0 }
    repaint()
  }

  function resize() {
    const bounds = stage.getBoundingClientRect()
    size = { width: bounds.width, height: bounds.height }
    canvas.width = Math.floor(bounds.width * Math.min(devicePixelRatio || 1, 2))
    canvas.height = Math.floor(bounds.height * Math.min(devicePixelRatio || 1, 2))
    repaint()
  }

  function update({ entries, selected, offers, owner, suspended, homeLabel }) {
    current = selected
    hasOwner = Boolean(owner)
    const collectivePlaces = entries.slice(0, districts.length).map((entry, index) => ({
      ...districts[index], kind: index % 2 ? 'cottage' : 'tower', key: entry.address,
      label: entry.title, tab: 'collectives'
    }))
    const supplierPlaces = [...new Map(offers.map(offer => [offer.supplier, offer])).values()]
      .slice(0, supplierPlots.length).map((offer, index) => ({
        ...supplierPlots[index], kind: index % 2 ? 'tower' : 'bazaar',
        key: offer.supplier, label: offer.label, tab: 'market', blocked: offer.supplier === suspended
      }))
    scene = [
      { ...buildings.home, key: 'home', tab: 'home', label: homeLabel || buildings.home.label },
      { ...buildings.vault, key: 'vault', tab: 'collectives' },
      { ...buildings.forum, key: 'forum', tab: 'forum' },
      { ...buildings.market, key: 'market', tab: 'market' },
      ...(collectivePlaces.length ? collectivePlaces : [{ ...buildings.collectives, key: 'collectives', tab: 'collectives' }]),
      ...supplierPlaces
    ]
    for (const place of scene) {
      let pin = pins.get(place.key)
      if (!pin) {
        pin = document.createElement('button')
        pin.className = 'landmark'
        pin.type = 'button'
        pin.addEventListener('click', () => {
          const latest = scene.find(item => item.key === place.key)
          if (latest) select(latest)
        })
        pins.set(place.key, pin)
        layer.append(pin)
      }
      pin.textContent = place.label
      pin.title = place.label
      pin.classList.toggle('suspended', Boolean(place.blocked))
    }
    for (const [key, pin] of pins) {
      if (scene.some(place => place.key === key)) continue
      pin.remove()
      pins.delete(key)
    }
    repaint()
  }

  function runJourney({ from = 'home', to = 'forum', role = 'personal' }) {
    const start = scene.find(place => place.key === from) || buildings[from] || (from.startsWith('0x') ? buildings.market : buildings.home)
    const end = scene.find(place => place.key === to) || buildings[to] || (to.startsWith('0x') ? buildings.market : buildings.forum)
    const [x, y] = gatePoint(end.gate)
    activity = { x, y, role }
    journey = null
    const path = routeBetween(start.gate, end.gate)
    if (path?.length && motion && !prefersReduced.matches) {
      const now = performance.now()
      journey = { path, start: now, until: now + Math.min(1320, Math.max(600, path.length * 2)) }
    }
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
    loadHomeAtlas()
    repaint()
  }

  return { update, journey: runJourney, center, appearance }
}
