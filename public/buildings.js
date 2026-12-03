export const landscapes = {
  day: {
    grass: '#8cc65a', hill: '#7eb94f', meadow: '#9bcb66', brush: '#5f9b3d',
    road: '#ecd8a4', edge: '#c9a467', soil: '#8f854836', stone: '#bdb6a6',
    bank: '#a59a68', shore: '#d2c593', water: '#4fb3e3', ripple: '#b2e3f7',
    tree: '#3f8f45', leaf: '#69b850', deepLeaf: '#2c6b33', shade: '#28321438'
  },
  night: {
    grass: '#1d3626', hill: '#18301f', meadow: '#25402b', brush: '#2d5537',
    road: '#4a4434', edge: '#36321f', soil: '#111e175e', stone: '#5d5b52',
    bank: '#36473a', shore: '#575e44', water: '#163d5c', ripple: '#2f6a90',
    tree: '#1a4a2b', leaf: '#2a6a3b', deepLeaf: '#0f301b', shade: '#00000073'
  }
}

export const accents = {
  brass: '#d5a54f', jade: '#478776', berry: '#bb5d84', blue: '#507fa5',
  ink: '#526070', coral: '#c66f54', lilac: '#8a74a7'
}

const sun = {
  ink: '#3b2a1e', wall: '#f2deb6', brick: '#b85a40', sand: '#ecd5a6', stone: '#d9d3c6',
  trim: '#fbf0d4', tile: '#5f6f7e', frame: '#9b7853', wood: '#8e5937', darkWood: '#603d2b',
  glass: '#8cc3e3', deepGlass: '#5e98c0', metal: '#d5d9de', step: '#bda88b', shadow: '#28321438'
}
const moon = {
  ink: '#101011', wall: '#a7967a', brick: '#7a3d2d', sand: '#9b8869', stone: '#8c887f',
  trim: '#c9b695', tile: '#485465', frame: '#65523c', wood: '#62402e', darkWood: '#3a2520',
  glass: '#24465f', deepGlass: '#17324a', metal: '#6d737b', step: '#756957', shadow: '#00000073'
}
const materialPairs = {
  rosewood: ['#bb7956', '#e5ba98', '#825240', '#9b7461'],
  dusk: ['#667689', '#dce0df', '#435064', '#8b9196'],
  moss: ['#50826c', '#ecdbac', '#355f52', '#9c8f65'],
  sandstone: ['#cfaa68', '#f3ddac', '#9a7c4d', '#a38c62']
}
const windowLights = {
  amber: ['#fff0ad', '#ffcf5c', '#e68a30', '#ffc35e'],
  honey: ['#ffebbd', '#f4ae55', '#c57538', '#f6aa52'],
  pearl: ['#fff8d7', '#f1deb1', '#c7a76d', '#ffe3a6']
}

const paths = new Map()
export function illustration(ctx) {
  function fillAndStroke(path, fill, stroke, weight) {
    if (fill) {
      ctx.fillStyle = fill
      ctx.fill(path)
    }
    if (stroke) {
      ctx.lineWidth = weight
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.strokeStyle = stroke
      ctx.stroke(path)
    }
  }

  function shape(data, fill, stroke, weight = 1.6) {
    let path = paths.get(data)
    if (!path) {
      path = new Path2D(data)
      // Terrain and movement markers can supply unique paths, so bound the cache.
      if (paths.size < 1400) paths.set(data, path)
    }
    fillAndStroke(path, fill, stroke, weight)
  }

  function box(x, y, width, height, radius, fill, stroke, weight = 1.4) {
    const path = new Path2D()
    path.roundRect(x, y, width, height, radius)
    fillAndStroke(path, fill, stroke, weight)
  }

  function oval(x, y, width, height, fill, stroke, weight = 1.4) {
    const path = new Path2D()
    path.ellipse(x, y, width, height, 0, 0, Math.PI * 2)
    fillAndStroke(path, fill, stroke, weight)
  }

  function polygon(points, fill, stroke, weight = 2) {
    const path = new Path2D()
    path.moveTo(...points[0])
    for (const point of points.slice(1)) path.lineTo(...point)
    path.closePath()
    fillAndStroke(path, fill, stroke, weight)
  }

  return { box, oval, polygon, shape }
}

function mix(a, b, amount) {
  return '#' + [1, 3, 5].map(i => {
    const start = parseInt(a.slice(i, i + 2), 16)
    const end = parseInt(b.slice(i, i + 2), 16)
    return Math.round(start + (end - start) * amount).toString(16).padStart(2, '0')
  }).join('')
}

const opacity = (color, alpha) => color + Math.round(alpha * 255).toString(16).padStart(2, '0')

export function glow(ctx, x, y, radius, color, strength, flatten = 1) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(1, flatten)
  const light = ctx.createRadialGradient(0, 0, 0, 0, 0, radius)
  light.addColorStop(0, opacity(color, strength))
  light.addColorStop(.4, opacity(color, strength * .34))
  light.addColorStop(1, color + '00')
  ctx.fillStyle = light
  ctx.fillRect(-radius, -radius, radius * 2, radius * 2)
  ctx.restore()
}

function finishKit(ctx, art, p, night, lamps, lights) {
  const { box, oval, shape } = art

  function masonry(x, y, width, height, course = 9, block = 15) {
    for (let row = 1; row * course < height; row++) {
      const top = y + row * course
      shape('M' + x + ' ' + top + ' h' + width, null, opacity(p.ink, .23), .85)
      shape('M' + x + ' ' + (top + 1) + ' h' + width, null, opacity(p.trim, .31), .7)
      for (let i = x + (row % 2 ? block * .55 : block); i < x + width - 2; i += block) {
        shape('M' + i + ' ' + (top - course + 1) + ' v' + (course - 1), null, opacity(p.ink, .23), .75)
      }
    }
  }

  function floor(width) {
    oval(4, 0, width * .51, 6, p.shadow)
    box(-width / 2, -5, width, 6, 2, p.step, p.ink)
    shape('M' + (-width / 2 + 3) + ' -5 h' + (width - 6), null, p.trim, 1)
  }

  function window(x, y, w, h, { arched = false, rail = true, lit = true, sill = true } = {}) {
    const r = arched ? [w / 2, w / 2, 1, 1] : 2
    const glass = ctx.createLinearGradient(0, y, 0, y + h)
    glass.addColorStop(0, night && lit ? lamps[2] : p.glass)
    glass.addColorStop(.58, night && lit ? lamps[1] : p.glass)
    glass.addColorStop(1, night && lit ? lamps[0] : p.deepGlass)
    box(x - 2, y - 2, w + 4, h + 4, r, p.trim, p.ink, 1.5)
    box(x, y, w, h, r, glass, p.frame, .9)
    shape('M' + (x + w / 2) + ' ' + (y + 1) + ' v' + (h - 2), null, p.wood, 1)
    if (rail) shape('M' + (x + 1) + ' ' + (y + h * .58) + ' h' + (w - 2), null, p.wood, .9)
    if (sill) box(x - 3, y + h, w + 6, 3, 1, p.step, p.ink, .8)
    if (night && lit) lights.push([x + w / 2, y + h * .62, Math.max(12, h * .86), .26])
  }

  function door(x, y, w, h, arched = true) {
    const r = arched ? [w / 2, w / 2, 1, 1] : 2
    box(x - 2, y - 2, w + 4, h + 2, r, p.frame, p.ink, 1.9)
    box(x, y, w, h, r, p.wood, p.darkWood)
    for (const fraction of [.24, .48, .74]) {
      shape('M' + (x + w * fraction) + ' ' + (y + 10) + ' v' + (h - 13), null, p.darkWood, .85)
    }
    oval(x + w * .76, y + h * .64, 1.6, 1.6, p.brass, p.darkWood, .7)
    box(x - 4, -4, w + 8, 5, 1, p.step, p.ink, 1)
    shape('M' + (x - 3) + ' -2 h' + (w + 6), null, p.trim, .9)
  }

  function lantern(x, y) {
    shape('M' + (x - 3) + ' ' + (y - 9) + ' h5 v5', null, p.ink, 1.4)
    box(x - 4, y - 5, 8, 11, [3, 3, 2, 2], night ? lamps[1] : p.brass, p.ink, 1.2)
    shape('M' + x + ' ' + (y - 3) + ' v7', null, night ? lamps[0] : p.frame, .8)
    box(x - 4, y + 5, 8, 2, 1, p.darkWood)
    if (night) lights.push([x, y + 1, 24, .46])
  }

  return { ...art, masonry, floor, window, door, lantern }
}

function cottage(a, p) {
  a.floor(130)
  a.box(-58, -63, 116, 58, 2, p.wall, p.ink, 2.1)
  a.masonry(-57, -48, 114, 42, 8, 16)
  a.box(-58, -62, 116, 12, 0, opacity(p.darkWood, .23))
  for (const x of [-56, 50]) a.box(x, -53, 6, 48, 1, p.frame, p.ink, .8)
  a.box(33, -123, 14, 29, 1, p.brick, p.ink)
  a.masonry(34, -119, 12, 16, 4, 7)
  a.box(30, -124, 20, 6, 2, p.brick, p.ink)
  a.shape('M-66 -60 L-50 -105 H50 L66 -60 Z', p.roof, p.ink, 2.4)
  for (let x = -46; x <= 49; x += 7.5) {
    const flare = x * .24
    a.shape('M' + x + ' -102 l' + (flare - 1) + ' 37', null, opacity(p.ink, .32), .95)
    a.shape('M' + (x + 2) + ' -100 l' + flare + ' 34', null, opacity(p.trim, .37), .7)
  }
  a.box(-51, -107, 102, 5, 2, p.roof, p.ink, 1.2)
  a.box(-67, -62, 134, 7, 2, p.frame, p.ink)
  for (let x = -62; x < 59; x += 9) a.shape('M' + x + ' -56 q4.5 6 9 0Z', p.trim, p.ink, .84)
  a.polygon([[-39, -59], [-13, -89], [13, -59]], p.roof, p.ink, 2)
  a.shape('M-33 -59 l20 -24 20 24', null, p.trim, 2.1)
  a.window(-18, -75, 10, 13, { arched: true, rail: false })
  a.window(-40, -43, 15, 23, { arched: true })
  a.window(25, -43, 15, 23, { arched: true })
  a.door(-11, -35, 22, 32)
  a.box(-7, -20, 14, 13, 1, null, p.frame, .9)
}

function eave(a, p, half, y, height) {
  const tip = half + 17
  a.shape('M' + -tip + ' ' + (y - 9) + ' Q' + (-half - 8) + ' ' + (y - 6) + ' ' + -half + ' ' + (y - height)
    + ' H' + half + ' Q' + (half + 8) + ' ' + (y - 6) + ' ' + tip + ' ' + (y - 9) + ' Q'
    + (half + 10) + ' ' + (y + 1) + ' ' + (half - 5) + ' ' + y + ' H' + (5 - half)
    + ' Q' + (-half - 10) + ' ' + (y + 1) + ' ' + -tip + ' ' + (y - 9) + 'Z', p.roof, p.ink, 2.5)
  for (let x = -half + 5; x < half; x += 8) {
    a.shape('M' + x + ' ' + (y - height + 4) + ' l' + x * .14 + ' ' + (height - 8), null, opacity(p.ink, .57), 1.25)
    a.oval(x * 1.12, y - 2, 2.2, 1.5, p.trim, p.ink, .7)
  }
  a.box(-half - 2, y - height - 3, half * 2 + 4, 6, 2, p.roof, p.ink)
  a.shape('M' + (-half - 3) + ' ' + (y - height) + ' q-7 -1 -8 -8 M' + (half + 3) + ' ' + (y - height)
    + ' q7 -1 8 -8', null, p.brass, 2.3)
}

function tilehouse(a, p, double = false) {
  a.floor(128)
  a.box(-55, -57, 110, 52, 1, p.brick, p.ink, 2.3)
  a.masonry(-54, -49, 108, 42, 9, 18)
  a.box(-56, -50, 112, 6, 1, p.darkWood, p.ink)
  for (const x of [-54, -22, 20, 47]) {
    a.box(x, -47, 6, 41, 1, p.wood, p.ink)
    a.shape('M' + (x + 1) + ' -46 v37', null, p.brass, .8)
    a.box(x - 1, -11, 8, 6, 1, p.step, p.ink, .75)
  }
  a.window(-43, -34, 15, 22)
  a.window(26, -34, 15, 22)
  a.door(-13, -39, 26, 36, false)
  a.oval(0, -28, 6, 5, null, p.brass, 1)
  a.shape('M0 -33 v10 M-6 -28 h12', null, p.brass, .9)
  eave(a, p, 53, -48, 34)
  if (double) {
    a.box(-31, -111, 62, 41, 2, p.brick, p.ink)
    for (const x of [-25, 9]) a.window(x, -104, 16, 14, { sill: false })
    a.box(-31, -87, 62, 7, 1, p.darkWood, p.ink)
    for (let x = -27; x <= 27; x += 6) a.box(x, -86, 2, 4, .5, p.brass)
    eave(a, p, 32, -108, 23)
  } else {
    a.lantern(-51, -36)
    a.lantern(51, -36)
  }
}

function stonehouse(a, p) {
  a.floor(130)
  a.box(-55, -80, 110, 75, 2, p.wall, p.ink, 2.1)
  a.masonry(-54, -75, 108, 68, 9, 17)
  a.box(-58, -80, 116, 20, 2, p.sand, p.ink)
  for (let x = -58; x < 51; x += 16) a.box(x, -88, 10, 10, 1, p.trim, p.ink)
  a.box(-56, -61, 112, 10, 1, p.accent, p.ink, 1.15)
  for (let x = -53; x <= 49; x += 10) a.shape('M' + x + ' -52 l5 -7 5 7', null, p.trim, 1)
  a.window(-43, -39, 14, 20, { arched: true })
  a.window(29, -39, 14, 20, { arched: true })
  a.box(-19, -44, 38, 38, [19, 19, 2, 2], p.accent, p.ink)
  a.door(-12, -39, 24, 37)
}

function glasshouse(a, p, awning) {
  a.floor(128)
  a.box(-56, -83, 112, 78, 2, p.wall, p.ink, 2.1)
  a.box(-64, -89, 128, 31, 3, p.metal, p.ink, 2)
  a.box(-59, -85, 118, 21, 3, p.trim, p.frame, 1)
  for (const x of [-37, 0, 37]) {
    a.oval(x, -74, 10, 6, p.accent, p.ink, 1)
    a.shape('M' + (x - 4) + ' -75 l3 -2', null, p.trim, 1)
  }
  for (const x of [-48, -12, 24]) a.window(x, -50, 25, 33, { rail: false, sill: false })
  a.door(-10, -31, 20, 29, false)
  if (awning) {
    a.polygon([[-57, -58], [57, -58], [62, -50], [-62, -50]], p.roof, p.ink)
    for (let x = -56; x < 56; x += 10) a.shape('M' + x + ' -52 q4 6 9 0Z', p.trim, p.ink, .75)
  }
}

function tower(a, p) {
  a.floor(116)
  a.polygon([[37, -162], [58, -155], [58, -11], [37, -5]], p.deepGlass, p.ink)
  a.box(-41, -159, 82, 154, 2, p.deepGlass, p.ink, 2)
  a.box(-46, -162, 92, 8, 1, p.metal, p.ink)
  for (let col = 0; col < 4; col++) {
    const x = -35 + col * 18
    for (let row = 0; row < 6; row++) {
      const pane = row * 4 + col
      a.window(x, -147 + row * 18, 12, 11, { rail: false, sill: false, lit: (pane * 7 + col) % 11 < 5 })
    }
  }
  a.polygon([[-37, -147], [-28, -147], [23, -51], [16, -51]], opacity(p.trim, .17))
  for (const x of [-44, -25, 22, 40]) a.box(x, -151, 4, 132, 0, p.metal, p.frame, .85)
  a.box(-50, -34, 100, 29, 1, p.metal, p.ink)
  a.box(-38, -37, 76, 7, 2, p.accent, p.ink)
  a.window(-15, -29, 30, 24, { rail: false, sill: false })
  for (const x of [-39, 39]) a.box(x - 3, -26, 6, 13, 1, p.brass, p.ink)
  a.shape('M-20 -163 v-19', null, p.ink, 2.2)
  a.shape('M-20 -180 q11 4 20 -1 l-3 9 q-8 5 -17 2Z', p.accent, p.ink, 1.4)
}

function vault(a, p) {
  a.floor(126)
  a.box(-54, -64, 108, 59, 2, p.stone, p.ink, 2.1)
  a.masonry(-53, -58, 106, 50, 9, 17)
  a.polygon([[-64, -57], [0, -109], [64, -57]], p.roof, p.ink, 2.3)
  a.polygon([[-51, -58], [0, -99], [51, -58]], p.stone, p.frame, 1.4)
  a.oval(0, -76, 11, 11, p.brass, p.ink, 1.5)
  a.oval(0, -76, 7.2, 7.2, null, p.trim, 1)
  a.shape('M-4 -76 h8 M0 -80 v8', null, p.darkWood, 1.4)
  a.window(-14, -51, 28, 10, { arched: true, rail: false, sill: false })
  a.door(-15, -38, 30, 37, false)
  for (const x of [-47, -30, 30, 47]) {
    a.box(x - 4, -56, 8, 50, 1, p.trim, p.frame, .9)
    a.shape('M' + (x + 2) + ' -53 v44', null, p.step, 1)
    a.box(x - 6, -56, 12, 4, 1, p.stone, p.ink, .8)
    a.box(x - 6, -10, 12, 5, 1, p.stone, p.ink, .8)
  }
  a.box(-63, -60, 126, 6, 1, p.trim, p.ink, 1.7)
  for (const y of [-6, -2]) a.box(-36 - y / 2, y, 72 + y, 4, 1, p.step, p.ink, .85)
}

function bazaar(a, p) {
  a.floor(132)
  a.box(-57, -62, 114, 57, 2, p.wall, p.ink, 2.15)
  a.masonry(-55, -51, 110, 44, 8, 17)
  a.shape('M-42 -62 Q-41 -87 -10 -99 Q-3 -104 0 -116 Q3 -104 10 -99 Q41 -87 42 -62Z', p.roof, p.ink, 2.2)
  for (const x of [-26, -12, 12, 26]) {
    a.shape('M0 -110 Q' + x + ' -89 ' + x + ' -64', null, opacity(p.trim, .54), 1.25)
  }
  a.oval(0, -115, 3.2, 3, p.brass, p.ink)
  a.box(-61, -64, 122, 12, 2, p.sand, p.ink)
  a.box(-58, -61, 116, 6, 1, p.accent, p.frame, .8)
  for (let x = -53; x <= 52; x += 9) {
    a.polygon([[x, -60], [x + 2, -58], [x, -56], [x - 2, -58]], p.trim)
  }
  a.window(-44, -43, 17, 31, { arched: true })
  a.window(27, -43, 17, 31, { arched: true })
  a.door(-14, -43, 28, 41)
  for (const x of [-21, 21]) a.lantern(x, -28)
}

function amphitheater(a, p) {
  a.oval(4, -20, 74, 37, p.shadow)
  a.oval(0, -24, 70, 38, p.stone, p.ink, 2.5)
  for (const [w, h] of [[60, 31], [47, 24], [34, 17]]) {
    const arc = 'M-' + w + ' -22 A' + w + ' ' + h + ' 0 0 1 ' + w + ' -22'
    a.shape(arc, null, p.ink, 8)
    a.shape(arc, null, p.step, 5.5)
  }
  for (const x of [-61, 61]) {
    a.box(x - 4, -64, 8, 46, 2, p.trim, p.ink)
    a.box(x - 7, -65, 14, 4, 1, p.stone, p.ink)
    a.lantern(x, -48)
  }
  a.box(-13, -15, 26, 12, 2, p.wood, p.ink)
  a.box(-7, -18, 14, 5, 1, p.trim, p.ink)
}

function clock(a, p) {
  a.floor(34)
  a.box(-14, -90, 28, 85, 2, p.brick, p.ink, 2)
  a.masonry(-12, -69, 24, 62, 8, 13)
  a.box(-16, -77, 32, 24, 1, p.stone, p.ink)
  a.oval(0, -65, 9, 9, p.trim, p.ink)
  a.shape('M0 -71 v6 l4 2', null, p.ink, 1.4)
  a.polygon([[-20, -89], [0, -117], [20, -89]], p.roof, p.ink)
  a.oval(0, -117, 2.6, 2.6, p.brass, p.ink)
  a.window(-5, -43, 10, 12, { arched: true, sill: false })
  a.door(-5, -22, 10, 19)
}

function kiosk(a, p) {
  a.floor(44)
  a.box(-20, -42, 40, 37, 2, p.wall, p.ink, 2)
  a.window(-14, -37, 28, 23, { rail: false })
  a.box(-21, -15, 42, 5, 2, p.wood, p.ink)
  a.polygon([[-25, -36], [-18, -56], [18, -56], [25, -36]], p.roof, p.ink)
  for (const x of [-10, 0, 10]) a.shape('M' + x + ' -54 l' + x / 6 + ' 17', null, p.trim, 1.5)
}

const architecture = {
  cottage: { width: 146, height: 128, roof: ['#dcb965', '#b99550'], draw: cottage },
  tilehouse: { width: 151, height: 100, roof: ['#5f6f7e', '#485562'], draw: (a, p) => tilehouse(a, p) },
  forum: { width: 151, height: 147, roof: ['#34796a', '#24584e'], draw: (a, p) => tilehouse(a, p, true) },
  stonehouse: { width: 141, height: 92, roof: ['#ba9756', '#8d7147'], draw: stonehouse },
  glasshouse: { width: 140, height: 92, roof: ['#b8733f', '#854f37'], draw: glasshouse },
  tower: { width: 128, height: 185, roof: ['#5e98c0', '#24465f'], draw: tower },
  vault: { width: 138, height: 113, roof: ['#8d8f95', '#66696f'], draw: vault },
  bazaar: { width: 143, height: 120, roof: ['#388680', '#2d6967'], draw: bazaar },
  amphitheater: { width: 158, height: 68, roof: ['#d9d3c6', '#8c887f'], draw: amphitheater },
  clock: { width: 45, height: 121, roof: ['#5f6f7e', '#47545f'], draw: clock },
  kiosk: { width: 54, height: 59, roof: ['#b8733f', '#854f37'], draw: kiosk }
}

export function buildingSize(kind, { size = 1, maxWidth = Infinity, maxHeight = Infinity } = {}) {
  const { width, height } = architecture[kind]
  const scale = Math.min(size, maxWidth / width, maxHeight / height)
  return { scale, width: width * scale, height: height * scale }
}

function decorate(a, p, asset) {
  if (asset.ornament === 'garden') {
    for (const x of [-45, 45]) {
      a.box(x - 8, -9, 16, 7, 2, p.wood, p.ink)
      a.oval(x - 3, -10, 5, 3.7, p.foliage, p.ink, .8)
      a.oval(x + 3, -11, 4.5, 3.5, p.leaf)
      a.oval(x + 2, -12, 2, 1.65, p.accent)
    }
  }
  if (asset.ornament === 'lanterns') {
    const x = asset.architecture === 'bazaar' ? 53 : 46
    a.lantern(-x, -20)
    a.lantern(x, -20)
  }
  if (asset.ornament === 'banner') {
    a.box(45, -59, 14, 3, 1, p.wood, p.ink)
    a.shape('M46 -57 h11 v23 l-5.5 -4 -5.5 4Z', p.accent, p.ink, 1.3)
    a.polygon([[49, -48], [51.5, -52], [54, -48], [51.5, -44]], p.trim)
  }
}

export function drawBuilding(ctx, asset, x, y, options = {}) {
  const id = asset.architecture
  const { night = false, roof, awning, accent } = options
  const theme = night ? moon : sun
  const scheme = materialPairs[asset.palette]
  const order = night ? 2 : 0
  const kit = architecture[id]
  const { scale } = buildingSize(id, options)
  const tint = accent ?? accents[asset.accent]
  const surface = scheme?.[order + 1]
  const roofColor = roof ? (night ? mix(roof, theme.ink, .24) : roof) : scheme?.[order] ?? kit.roof[night ? 1 : 0]
  const p = {
    ...theme,
    foliage: landscapes[night ? 'night' : 'day'].tree, leaf: landscapes[night ? 'night' : 'day'].leaf,
    brass: night ? '#cf9d53' : '#e1b557',
    accent: tint ? (night ? mix(tint, theme.ink, .14) : tint) : night ? '#487b6c' : '#4d8b7f',
    roof: roofColor,
    wall: surface ?? (id === 'bazaar' || id === 'stonehouse' ? theme.sand : theme.wall),
    stone: surface ? mix(theme.stone, surface, .72) : theme.stone,
    brick: surface ? mix(theme.brick, surface, .5) : theme.brick,
    metal: surface ? mix(theme.metal, surface, .61) : theme.metal,
    glass: id === 'tower' && surface ? mix(theme.glass, roofColor, .6) : theme.glass,
    deepGlass: id === 'tower' && surface ? mix(theme.deepGlass, roofColor, .44) : theme.deepGlass
  }
  const lamps = windowLights[asset.lighting] ?? windowLights.amber
  const lights = []
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  const a = finishKit(ctx, illustration(ctx), p, night, lamps, lights)
  kit.draw(a, p, awning)
  decorate(a, p, asset)
  if (night) {
    for (const [lx, ly, radius, power] of lights) glow(ctx, lx, ly, radius, lamps[3], power)
    if (lights.length && id !== 'tower') glow(ctx, 0, 2, 37, lamps[3], .22, .38)
  }
  ctx.restore()
}
