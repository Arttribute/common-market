import { drawAvatar, drawBuilding, loadAtlas, newAsset } from './assets.js'
import {
  WIDTH, HEIGHT, buildings, townBuildings, roads, roadEdge, plaza, pond, lampSites,
  canPlant, gatePoint, routeBetween, positionAlong
} from './town-map.js'

const landscapes = {
  day: {
    grass: '#8fc45f', hill: '#80b451', meadow: '#9dcb6b', brush: '#689947',
    road: '#eddaa9', edge: '#bf9c62', soil: '#69794037', stone: '#a9a28c',
    bank: '#9f985b', shore: '#c3b782', water: '#68adc7', ripple: '#dbf5f2',
    tree: '#427e43', leaf: '#79b859', deepLeaf: '#2f6740', shade: '#2c492d55'
  },
  night: {
    grass: '#1d3629', hill: '#182e23', meadow: '#25432e', brush: '#466643',
    road: '#59513e', edge: '#403925', soil: '#111e175e', stone: '#7c7461',
    bank: '#384d3e', shore: '#586047', water: '#2b4d61', ripple: '#78a8b0',
    tree: '#24523a', leaf: '#467c49', deepLeaf: '#183e2e', shade: '#102819a0'
  }
}

function seeded(seed) {
  return () => {
    seed = (1664525 * seed + 1013904223) >>> 0
    return seed / 2 ** 32
  }
}

const nightColors = new Map()

function dimColor(color) {
  if (!nightColors.has(color)) {
    const channels = [1, 3, 5].map((offset, i) => Math.round(parseInt(color.slice(offset, offset + 2), 16) * [.75, .77, .83][i])
      .toString(16).padStart(2, '0')).join('')
    nightColors.set(color, '#' + channels + color.slice(7))
  }
  return nightColors.get(color)
}

function sceneGeometry(ctx) {
  const ink = '#46372e'
  let buildingShade = false
  const paint = color => buildingShade ? dimColor(color) : color
  const shadeBuildings = on => { buildingShade = on }

  function box(x, y, width, height, radius, color, outline, weight = 1.4) {
    ctx.beginPath()
    ctx.roundRect(x, y, width, height, radius)
    ctx.fillStyle = paint(color)
    ctx.fill()
    if (outline) {
      ctx.lineWidth = weight
      ctx.strokeStyle = paint(outline)
      ctx.stroke()
    }
  }

  function oval(x, y, radiusX, radiusY, color, outline, weight = 1) {
    ctx.beginPath()
    ctx.ellipse(x, y, radiusX, radiusY, 0, 0, Math.PI * 2)
    ctx.fillStyle = paint(color)
    ctx.fill()
    if (outline) {
      ctx.lineWidth = weight
      ctx.strokeStyle = paint(outline)
      ctx.stroke()
    }
  }

  function polygon(points, color, outline) {
    ctx.beginPath()
    points.forEach(([x, y], i) => i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y))
    ctx.closePath()
    ctx.fillStyle = paint(color)
    ctx.fill()
    if (outline) {
      ctx.strokeStyle = paint(outline)
      ctx.lineWidth = 2
      ctx.lineJoin = 'round'
      ctx.stroke()
    }
  }

  function shape(data, color, outline, weight = 1.6) {
    const path = new Path2D(data)
    if (color) {
      ctx.fillStyle = paint(color)
      ctx.fill(path)
    }
    if (outline) {
      ctx.strokeStyle = paint(outline)
      ctx.lineWidth = weight
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.stroke(path)
    }
  }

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

  function cottage(night, roof = '#d7b564') {
    buildingFloor(116, '#b7a17d')
    box(-56, -55, 112, 55, 2, '#eed6a2', ink, 2.3)
    box(-56, -47, 6, 46, 0, '#ad8051')
    box(50, -47, 6, 46, 0, '#ad8051')
    box(30, -122, 16, 33, 1, '#a25c46', ink, 2)
    box(28, -123, 20, 6, 2, '#bd775a', ink)
    box(-66, -105, 132, 57, 6, roof, ink, 2.5)
    for (let x = -55; x <= 60; x += 8) shape('M' + x + ' -99 l-3 42', null, '#6d513a72', 1.1)
    box(-65, -58, 130, 8, 2, '#92703f8f', ink, 1.6)
    for (let x = -61; x <= 54; x += 8) shape('M' + x + ' -50 q4 6 8 0Z', '#faeccf', ink, .9)
    polygon([[-44, -53], [-14, -83], [16, -53]], roof, ink)
    shape('M-35 -55 l21 -23 l22 23', null, '#f5dfac', 1.6)
    window(-18, -68, 8, 13, night, true)
    window(-39, -38, 13, 16, night, true)
    window(27, -38, 13, 16, night, true)
    box(-11, -32, 22, 32, [10, 10, 0, 0], '#875639', ink, 2)
    shape('M-4 -26 v23 M2 -28 v24', null, '#653f30', .9)
    oval(5, -13, 1.5, 1.5, '#f0c674')
    box(-15, -1, 30, 4, 1, '#c4ae89', ink)
  }

  function tilehouse(night, roof = '#4c6d67') {
    buildingFloor(114, '#a78d6c')
    box(-56, -48, 112, 48, 2, '#c27856', ink, 2)
    box(-55, -47, 8, 46, 0, '#9d5040')
    box(47, -47, 8, 46, 0, '#9d5040')
    window(-39, -30, 17, 15, night)
    window(22, -30, 17, 15, night)
    box(-13, -31, 26, 31, 2, '#623c30', ink, 2)
    shape('M0 -29 v27', null, '#9a614b')
    for (const x of [-6, 6]) for (const y of [-21, -14, -7]) oval(x, y, 1.3, 1.5, '#eabc6d')
    shape('M-70 -53 Q-60 -51 -52 -92 H52 Q60 -51 70 -53 Q64 -40 48 -42 H-48 Q-64 -40 -70 -53Z', roof, ink, 2.6)
    for (let x = -47; x <= 47; x += 9.4) shape('M' + x + ' -89 l' + x * .13 + ' 42', null, '#263b38a9', 1.5)
    box(-55, -95, 110, 6, 2, '#334440', ink, 1.6)
    shape('M-54 -92 q-8 -1 -10 -10 M54 -92 q8 -1 10 -10 M-67 -54 q-8 -4 -7 -10 M67 -54 q8 -4 7 -10', null, '#e1b963', 2.8)
    for (const x of [-49, 49]) {
      shape('M' + x + ' -46 v10', null, ink, 1.7)
      oval(x, -30, 5.8, 7.5, night ? '#f4b14c' : '#d77c4c', ink, 1.4)
      box(x - 3, -23, 6, 2, 1, '#cf9b55')
    }
  }

  function stonehouse(night) {
    buildingFloor(112, '#aa9c71')
    box(-54, -79, 108, 79, 2, '#d9bf83', ink, 2.3)
    box(-57, -82, 114, 22, 2, '#e5cf96', ink, 2)
    for (let x = -54; x < 54; x += 15) box(x, -89, 8, 10, 1, '#dbc393', ink, 1.45)
    box(-55, -61, 110, 12, 0, '#47877c', ink, 1.3)
    for (let x = -54; x < 50; x += 10) shape('M' + x + ' -51 l5 -8 5 8', null, '#f4e3b8', 1.1)
    window(-40, -39, 14, 18, night, true)
    window(26, -39, 14, 18, night, true)
    box(-15, -42, 30, 42, [14, 14, 1, 1], '#398477', ink, 1.6)
    box(-11, -37, 22, 37, [10, 10, 0, 0], '#875b3e', ink, 1.4)
    box(-18, -5, 36, 6, 2, '#cdb287', ink)
  }

  function glasshouse(night, roof, awning) {
    buildingFloor(120, '#a2a598')
    box(-57, -79, 114, 79, 2, '#e2dbc3', ink, 2.2)
    box(-63, -87, 126, 29, 3, '#a8aea6', ink, 2.1)
    box(-58, -82, 116, 18, 2, '#cbd1bb', ink, 1.2)
    for (const x of [-36, 0, 36]) oval(x, -73, 10, 6, '#6e9b5b', '#49664a', 1.5)
    box(-49, -49, 98, 34, 2, night ? '#caa269' : '#8fbcca', ink, 1.7)
    for (const x of [-30, -9, 12, 34]) shape('M' + x + ' -47 v29', null, '#d5e4d8', 1.35)
    box(-12, -32, 24, 32, 2, '#527e85', ink, 1.7)
    if (awning) box(-61, -58, 122, 7, 2, roof ?? '#be8e59', ink, 1.45)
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

  function kiosk(night, color = '#b98350') {
    buildingFloor(40, '#b9a080')
    box(-20, -40, 40, 41, 2, '#e7cd9a', ink, 2)
    box(-14, -35, 28, 24, 3, night ? '#e7b55d' : '#99bbbf', ink, 1.4)
    box(-20, -13, 40, 6, 2, '#b18b59', ink, 1.4)
    polygon([[-25, -34], [-18, -54], [18, -54], [25, -34]], color, ink)
    for (const x of [-11, 0, 11]) shape('M' + x + ' -53 l' + x / 6 + ' 18', null, '#f2dfad86', 2)
  }

  function emptyPlot({ x, y, width, depth }, night) {
    const colors = night ? landscapes.night : landscapes.day
    const left = x - width * .38
    const right = x + width * .38
    box(left, y - depth, right - left, depth - 3, 5, colors.soil)
    for (const row of [y - depth + 4, y - 7]) {
      box(left, row, right - left, 4, 1, night ? '#6d5940' : '#977d4e')
      for (let xx = left + 6; xx < right; xx += 16) box(xx, row - 4, 3, 11, 1, night ? '#89754f' : '#b49763')
    }
    for (const offset of [-28, -13, 19, 35]) {
      oval(x + offset, y - depth / 2, 9, 4, colors.deepLeaf)
      oval(x + offset - 2, y - depth / 2 - 3, 6, 4, colors.tree)
    }
  }

  function actionMarker(x, y) {
    oval(x, y, 10, 3, '#251f294f')
    polygon([[x, y - 23], [x + 9, y - 14], [x, y - 5], [x - 9, y - 14]], '#f4c768', ink)
    shape('M' + (x - 3) + ' ' + (y - 14) + ' l2 2 l4 -5', null, '#704924', 1.6)
  }

  return { terrain, shadeBuildings, cottage, tilehouse, stonehouse, glasshouse, tower, vault, forum, bazaar, clock, kiosk, box, emptyPlot, actionMarker }
}

const windows = {
  cottage: [[-33, -30], [33, -30], [-14, -61]],
  tilehouse: [[-30, -23], [30, -23], [-49, -30], [49, -30]],
  stonehouse: [[-34, -32], [34, -32]],
  glasshouse: [[0, -35]],
  kiosk: [[0, -24]],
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
  let context
  let pointer
  let journey
  let frame = 0
  let delegated = false
  let emptyPlots = []
  let neighboringBuildings = []
  let activity
  let activityTimer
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
    for (const house of townBuildings) drawStructure(groundCtx, groundDrawing, house)
    if (night) for (const [x, y] of lampSites) light(groundCtx, x, y - 23, 54, .61)
  }

  function drawStructure(target, geometry, place) {
    const { x, y, kind, size = 1 } = place
    target.save()
    target.translate(x, y)
    target.scale(size, size)
    geometry.shadeBuildings(night)
    geometry[kind](night, place.roof || (kind === 'kiosk' ? place.color : undefined), place.awning)
    geometry.shadeBuildings(false)
    target.restore()
    if (night) {
      for (const [dx, dy] of windows[kind] ?? []) light(target, x + dx * size, y + dy * size, 21 * size, .38)
    }
  }

  function drawLandmark(place) {
    const { x, y, size = 1, width, height } = place
    const decorated = place.key === 'home' && homeDesign && drawBuilding(ctx, atlas, homeDesign, x, y,
      { night, size, maxWidth: width, maxHeight: height })
    if (!decorated) drawStructure(ctx, drawing, place)
    if (place.color && place.kind !== 'kiosk') {
      const mast = x - width * .36
      const top = y - (place.key === 'home' ? 92 : 70)
      drawing.box(mast, top, 2, y - top, 1, '#5a4634')
      drawing.box(mast - 1, top + 2, 17, 15, [2, 4, 4, 2], place.color, '#544139')
      drawing.box(mast + 1, top + 5, 13, 2, 1, '#fff0c492')
    }

  }

  function loadHomeAtlas() {
    if (!homeDesign || atlas) return
    loadAtlas().then(loaded => { atlas = loaded; repaint() })
      .catch(() => { /* The native town drawing is still available. */ })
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
    return [x - scale() * (compact ? 947 : 900) + view.x,
      mapHeight() / 2 - scale() * (compact ? 578 : 645) + view.y]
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
    if (place.key === 'home' && homeDesign) return place.y + 17
    return place.y - ({ home: 185, vault: 135, forum: 109, market: 158 }[place.key] ?? 109)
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
    for (const plot of emptyPlots) drawing.emptyPlot(plot, night)
    for (const house of neighboringBuildings) drawStructure(ctx, drawing, house)
    const drawingOrder = [...scene]
    if (delegated && activity?.role !== 'personal') {
      const [x, y] = gatePoint('home')
      drawingOrder.push({ x: x + 25, y: y + 12, role: 'personal' })
    }
    if (moving) {
      const progress = Math.max(0, (time - journey.start) / (journey.until - journey.start))
      const position = positionAlong(journey.path, progress)
      const step = Math.sin(progress * journey.path.length * Math.PI / 15)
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
      const compact = size.width <= 760
      const y = top + pinY(place, compact) * factor
      element.style.left = x + 'px'
      element.style.top = y + 'px'
      element.hidden = x < (compact ? 29 : 390) || x > size.width - 26 || y < 28 || y > mapHeight() - 11
      element.classList.toggle('selected', Boolean(place.selected))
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

  function stopJourney() {
    clearTimeout(activityTimer)
    activity = null
    journey = null
  }

  function update(view) {
    if (context !== view.context) stopJourney()
    context = view.context
    delegated = view.delegated
    emptyPlots = view.emptyPlots
    neighboringBuildings = view.neighboringBuildings
    scene = view.landmarks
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
    const find = key => scene.find(place => place.key === key?.toLowerCase())
      || (key === 'collectives' && scene.find(place => place.selected)) || (Object.hasOwn(buildings, key) ? buildings[key] : null)
    const start = find(from) || (from?.startsWith('0x') ? buildings.market : buildings.home)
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
