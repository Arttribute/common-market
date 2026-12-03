import { drawAvatar, drawBuilding, drawSprite, loadAtlas, newAsset } from './assets.js'

const WIDTH = 1320
const HEIGHT = 820

const buildings = {
  home: { x: 478, y: 360, kind: 'cottage', label: 'Your home' },
  collectives: { x: 687, y: 367, kind: 'tower', label: 'Collective district' },
  vault: { x: 684, y: 591, kind: 'vault', label: 'Escrow vault' },
  forum: { x: 468, y: 596, kind: 'forum', label: 'Forum' },
  market: { x: 1034, y: 445, kind: 'bazaar', label: 'Supplier quarter' }
}
const districts = [
  { x: 687, y: 367 }, { x: 573, y: 259 }, { x: 752, y: 256 },
  { x: 570, y: 482 }, { x: 774, y: 477 }
]
const supplierPlots = [
  { x: 1017, y: 328 }, { x: 1169, y: 395 }, { x: 1160, y: 535 }, { x: 1012, y: 559 }
]

function sceneGeometry(ctx, paintTree) {
  const rect = (x, y, w, h, color) => {
    ctx.fillStyle = color
    ctx.fillRect(Math.round(x), Math.round(y), w, h)
  }
  const poly = (points, color) => {
    ctx.beginPath()
    points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y))
    ctx.closePath()
    ctx.fillStyle = color
    ctx.fill()
  }
  const road = (points, width, color) => {
    ctx.lineCap = 'square'
    ctx.lineJoin = 'bevel'
    ctx.lineWidth = width
    ctx.strokeStyle = color
    ctx.beginPath()
    points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y))
    ctx.stroke()
  }

  function tree(x, y, size = 1) {
    if (paintTree?.(x, y, size)) return
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(size, size)
    poly([[-20, 1], [16, 1], [37, 12], [1, 14]], '#223b3270')
    rect(-4, -22, 8, 28, '#7e6d4a')
    poly([[-23, -4], [-30, -18], [-25, -39], [-14, -54], [5, -62], [25, -55], [34, -39], [30, -19], [18, -5]], '#376040')
    poly([[-26, -21], [-20, -42], [0, -55], [20, -48], [24, -34], [2, -29], [-6, -17]], '#649452')
    rect(-15, -43, 12, 5, '#93bb6b')
    rect(13, -50, 8, 4, '#84ad67')
    rect(11, -19, 12, 5, '#284d39')
    ctx.restore()
  }

  function lamp(x, y) {
    rect(x - 2, y - 22, 4, 23, '#58704e')
    rect(x - 7, y - 30, 14, 10, '#6d6545')
    rect(x - 4, y - 28, 8, 6, '#f8db85')
    rect(x - 9, y - 32, 18, 3, '#4e6a4b')
  }

  function base(x, y, w, depth = 19) {
    poly([[x - w / 2 - 12, y + 3], [x + w / 2 - 8, y + 3], [x + w / 2 + depth, y + 15], [x - w / 2 + depth, y + 15]], '#24382c61')
    rect(x - w / 2 - 5, y - 2, w + 10, 7, '#b6a381')
    rect(x - w / 2 - 7, y + 4, w + 14, 5, '#e7d5a8')
  }

  function window(x, y, w, h, frame = '#627468', glass = '#a3c7bc') {
    rect(x - 2, y - 2, w + 4, h + 4, frame)
    rect(x, y, w, h, glass)
    rect(x, y, w, 2, '#eff3ca')
    rect(x + Math.floor(w / 2), y, 2, h, frame)
  }

  function cottage(x, y) {
    base(x, y, 106)
    rect(x - 51, y - 55, 102, 56, '#f1d9aa')
    poly([[x + 51, y - 55], [x + 70, y - 68], [x + 70, y - 11], [x + 51, y]], '#c2a180')
    rect(x - 51, y - 12, 102, 10, '#ceab7f')
    poly([[x - 60, y - 52], [x - 4, y - 111], [x + 59, y - 52]], '#854f47')
    poly([[x - 4, y - 111], [x + 18, y - 117], [x + 78, y - 64], [x + 59, y - 52]], '#a46155')
    poly([[x - 44, y - 51], [x - 4, y - 94], [x + 37, y - 51]], '#efcf9a')
    rect(x + 35, y - 101, 12, 34, '#a46c53')
    rect(x + 32, y - 103, 18, 6, '#d1a177')
    window(x - 12, y - 73, 15, 14)
    window(x - 38, y - 39, 16, 18)
    window(x + 22, y - 39, 16, 18)
    rect(x - 12, y - 37, 24, 38, '#50634d')
    rect(x - 9, y - 34, 17, 14, '#b9c7a0')
    rect(x + 4, y - 14, 3, 4, '#e6b968')
    tree(x - 67, y + 6, .48)
  }

  function tower(x, y) {
    base(x, y, 99, 32)
    rect(x - 48, y - 130, 96, 130, '#c9dfcc')
    poly([[x + 48, y - 131], [x + 74, y - 147], [x + 74, y - 15], [x + 48, y]], '#5b8a82')
    poly([[x - 48, y - 131], [x - 23, y - 147], [x + 74, y - 147], [x + 48, y - 131]], '#e5eee2')
    for (let row = 0; row < 6; row++) {
      for (let col = 0; col < 4; col++) {
        const light = (row + col) % 5 === 1
        rect(x - 42 + 21 * col, y - 123 + 17 * row, 16, 12, light ? '#e1cd88' : '#76a9a5')
        rect(x - 42 + 21 * col, y - 123 + 17 * row, 16, 2, '#abd0bd')
      }
      poly([[x + 53, y - 123 + 17 * row], [x + 68, y - 132 + 17 * row],
        [x + 68, y - 120 + 17 * row], [x + 53, y - 111 + 17 * row]], '#3e736e')
    }
    rect(x - 32, y - 19, 64, 20, '#355e58')
    rect(x - 14, y - 17, 28, 18, '#82b9ad')
    rect(x - 1, y - 17, 2, 18, '#385f5a')
    rect(x + 12, y - 175, 3, 28, '#42675e')
    rect(x + 12, y - 175, 17, 8, '#e5ac6c')
  }

  function vault(x, y) {
    base(x, y, 128)
    rect(x - 60, y - 68, 120, 68, '#e2d4b2')
    poly([[x + 60, y - 66], [x + 81, y - 79], [x + 81, y - 13], [x + 60, y]], '#b0a381')
    poly([[x - 72, y - 63], [x, y - 114], [x + 73, y - 63]], '#6b7f60')
    poly([[x - 56, y - 66], [x, y - 102], [x + 56, y - 66]], '#babe91')
    rect(x - 68, y - 66, 136, 7, '#e9debb')
    rect(x - 41, y - 54, 82, 50, '#ada482')
    rect(x - 15, y - 45, 30, 43, '#5c6d58')
    rect(x - 10, y - 40, 20, 34, '#727d60')
    rect(x + 3, y - 25, 4, 4, '#e9bf6d')
    for (const dx of [-53, -30, 30, 53]) {
      rect(x + dx - 4, y - 59, 9, 58, '#f8e8bf')
      rect(x + dx + 3, y - 59, 4, 58, '#c2af87')
    }
    rect(x - 9, y - 89, 18, 15, '#edcb7f')
    rect(x - 2, y - 87, 4, 11, '#ac8245')
    rect(x - 62, y + 3, 124, 5, '#b9ad88')
  }

  function forum(x, y) {
    base(x, y, 115)
    rect(x - 52, y - 59, 104, 60, '#e6be91')
    rect(x - 52, y - 57, 104, 13, '#c88a61')
    rect(x - 25, y - 39, 50, 40, '#8c5042')
    rect(x - 20, y - 32, 40, 32, '#574f3d')
    rect(x - 2, y - 32, 4, 32, '#ac7454')
    for (const dx of [-43, 33]) window(x + dx, y - 34, 11, 18)
    for (const offset of [0, -31]) {
      poly([[x - 70, y - 53 + offset], [x - 53, y - 65 + offset], [x - 40, y - 78 + offset],
        [x + 41, y - 78 + offset], [x + 53, y - 65 + offset], [x + 71, y - 53 + offset],
        [x + 55, y - 56 + offset], [x - 55, y - 56 + offset]], '#396b62')
      poly([[x - 55, y - 59 + offset], [x - 40, y - 77 + offset], [x + 40, y - 77 + offset], [x + 55, y - 59 + offset]], '#679984')
      rect(x - 49, y - 60 + offset, 98, 4, '#dca46c')
    }
    for (const dx of [-53, 53]) {
      rect(x + dx - 5, y - 48, 10, 13, '#b65e4e')
      rect(x + dx - 3, y - 48, 6, 10, '#e88765')
    }
  }

  function bazaar(x, y) {
    base(x, y, 113)
    rect(x - 54, y - 58, 108, 60, '#eccd9e')
    poly([[x + 54, y - 57], [x + 73, y - 68], [x + 73, y - 12], [x + 54, y]], '#c59a72')
    poly([[x - 33, y - 59], [x - 28, y - 82], [x - 16, y - 95], [x, y - 109],
      [x + 16, y - 95], [x + 28, y - 82], [x + 33, y - 59]], '#548d7e')
    poly([[x - 16, y - 59], [x - 14, y - 82], [x, y - 109], [x + 3, y - 81], [x + 12, y - 59]], '#83b49b')
    rect(x - 2, y - 115, 4, 8, '#bd914b')
    for (const dx of [-37, 0, 37]) {
      poly([[x + dx - 12, y], [x + dx - 12, y - 29], [x + dx, y - 42],
        [x + dx + 12, y - 29], [x + dx + 12, y]], '#826745')
      poly([[x + dx - 9, y], [x + dx - 9, y - 27], [x + dx, y - 36],
        [x + dx + 9, y - 27], [x + dx + 9, y]], '#4f5d50')
    }
    rect(x - 53, y - 51, 107, 7, '#7ca394')
    for (let index = 0; index < 13; index++) rect(x - 49 + index * 8, y - 50, 4, 4, '#e6d5a8')
  }

  function terrain() {
    rect(-1000, -1000, WIDTH + 2000, HEIGHT + 2000, '#9bb66a')
    poly([[-100, 380], [173, 262], [340, 287], [456, 383], [415, 838], [-100, 890]], '#7fa059')
    poly([[811, -60], [990, -60], [945, 125], [906, 268], [944, 446], [917, 571], [991, 838],
      [864, 910], [807, 715], [829, 553], [859, 413], [826, 275], [853, 95]], '#547c63')
    poly([[837, -100], [976, -100], [933, 130], [883, 273], [925, 443], [895, 578], [962, 877],
      [897, 891], [835, 727], [851, 550], [883, 414], [847, 272], [868, 94]], '#3c7185')
    poly([[853, -100], [962, -100], [919, 130], [875, 272], [913, 442], [886, 579], [948, 877],
      [909, 879], [847, 728], [865, 553], [896, 415], [859, 270], [883, 90]], '#61a9bf')
    for (const [x, y] of [[903, 92], [887, 181], [887, 360], [904, 469], [883, 578], [882, 714], [912, 786]]) {
      rect(x, y, 22, 3, '#ade2dc80')
      rect(x - 8, y + 13, 11, 2, '#d0eaddbd')
    }

    let seed = 782
    const dice = () => {
      seed = (1664525 * seed + 1013904223) >>> 0
      return seed / 2 ** 32
    }
    for (let i = 0; i < 680; i++) {
      const x = dice() * WIDTH
      const y = dice() * HEIGHT
      if (x > 817 && x < 986) continue
      const palette = ['#527a484c', '#d6d6919a', '#81a05d', '#62864e']
      rect(x, y, 3 + Math.floor(dice() * 10), 2 + Math.floor(dice() * 3), palette[Math.floor(dice() * 4)])
      if (i % 12 === 0) rect(x + 5, y - 3, 3, 3, '#f7e6ad')
    }

    const routes = [
      [[205, 430], [533, 430], [592, 445], [831, 445], [943, 445], [1057, 445], [1211, 483], [1360, 483]],
      [[481, 22], [481, 234], [438, 310], [432, 586], [504, 665], [538, 862]],
      [[660, 18], [660, 239], [697, 319], [697, 598], [640, 667], [504, 665]],
      [[1064, 445], [1064, 337], [1127, 292], [1127, 134]],
      [[1064, 445], [1025, 535], [1025, 686], [1115, 766]]
    ]
    for (const line of routes) {
      road(line, 30, '#876543')
      road(line, 24, '#d8bd87')
      road(line, 4, '#ead4a2')
    }
    poly([[516, 399], [571, 387], [648, 398], [676, 437], [649, 474], [540, 479], [506, 455]], '#796447')
    poly([[521, 404], [572, 392], [646, 402], [670, 439], [646, 468], [542, 474], [512, 454]], '#c4b285')
    for (let y = 408; y < 466; y += 11) {
      for (let x = 530 + (y % 2) * 6; x < 654; x += 15) {
        if ((x > 642 && (y < 420 || y > 452)) || (x < 544 && y > 454)) continue
        rect(x, y, 13, 9, (x + y) % 3 === 0 ? '#d9c79a' : '#d1ba8c')
      }
    }
    for (let x = 373; x < 792; x += 43) {
      rect(x, 448 + ((x % 3) * 2), 7, 4, '#876546')
      rect(x + 8, 459, 8, 4, '#8cab64')
    }
    rect(846, 422, 92, 46, '#9c8059')
    rect(846, 428, 92, 34, '#c2a474')
    for (let x = 848; x < 940; x += 9) rect(x, 430, 2, 30, '#a5845d')
    rect(843, 420, 98, 5, '#e9d1a4')
    rect(843, 463, 98, 5, '#e9d1a4')
    for (const x of [848, 930]) {
      rect(x, 416, 7, 13, '#7d694e')
      rect(x, 462, 7, 12, '#7d694e')
    }

    for (const [x, y, scale] of [
      [367, 263, .8], [398, 315, .6], [292, 383, .9], [356, 565, 1], [395, 629, .8],
      [553, 147, .66], [721, 147, .77], [792, 225, .8], [583, 578, .65], [752, 615, .76],
      [797, 702, .86], [555, 728, .71], [427, 761, 1], [322, 695, .8], [996, 240, .72],
      [1181, 221, .8], [1230, 281, 1], [1114, 621, .72], [1218, 601, .78], [1190, 704, .88],
      [1297, 558, 1.1], [487, 90, .9], [944, 642, .6], [1011, 738, .88],
      [444, 230, .75], [398, 198, 1.05], [545, 214, .62], [788, 170, .73],
      [766, 581, .55], [406, 696, .75], [618, 769, .9], [706, 766, .96],
      [1135, 163, .72], [1247, 205, .72], [1220, 658, .95], [1156, 756, .7]
    ]) tree(x, y, scale)
    for (const [x, y] of [[424, 430], [604, 445], [748, 445], [947, 447], [1119, 461], [468, 645], [677, 635], [1024, 493]]) lamp(x, y)
  }

  return { rect, poly, terrain, cottage, tower, vault, forum, bazaar }
}

export function createWorld({ stage, canvas, layer, select }) {
  const ctx = canvas.getContext('2d')
  const drawing = sceneGeometry(ctx)
  const ground = document.createElement('canvas')
  const groundCtx = ground.getContext('2d')
  ground.width = WIDTH
  ground.height = HEIGHT
  let sprites
  let night = false
  let motion = true
  let homeDesign = newAsset('building')
  let avatarDesigns = {}
  let scene = []
  let view = { zoom: 1, x: 0, y: 0 }
  let size = { width: 1, height: 1 }
  let current
  let pointer
  let route
  let frame = 0
  let agents = []
  let activity
  const prefersReduced = matchMedia('(prefers-reduced-motion: reduce)')
  const pins = new Map()

  const spriteSizes = { cottage: 148, tower: 139, vault: 156, forum: 156, bazaar: 149, tree: 78 }
  const lampSites = [[424, 430], [604, 445], [748, 445], [947, 447], [1119, 461], [468, 645], [677, 635], [1024, 493]]

  function light(target, x, y, radius, hue = '239,188,108', strength = .66) {
    const glow = target.createRadialGradient(x, y, 0, x, y, radius)
    glow.addColorStop(0, 'rgba(' + hue + ',' + strength + ')')
    glow.addColorStop(.55, 'rgba(' + hue + ',' + (strength * .25) + ')')
    glow.addColorStop(1, 'rgba(' + hue + ',0)')
    target.fillStyle = glow
    target.fillRect(x - radius, y - radius, radius * 2, radius * 2)
  }

  function paintGround() {
    groundCtx.clearRect(0, 0, WIDTH, HEIGHT)
    groundCtx.imageSmoothingEnabled = false
    sceneGeometry(groundCtx, (x, y, size) => drawSprite(groundCtx, sprites, 'tree', x, y, size)).terrain()
    if (night) {
      groundCtx.globalCompositeOperation = 'multiply'
      groundCtx.fillStyle = '#567c91'
      groundCtx.fillRect(0, 0, WIDTH, HEIGHT)
      groundCtx.globalCompositeOperation = 'source-over'
      groundCtx.fillStyle = '#1325414a'
      groundCtx.fillRect(0, 0, WIDTH, HEIGHT)
      for (const [x, y] of lampSites) light(groundCtx, x, y - 12, 36, '255,182,76', .7)
    }
  }

  function drawLandmark(place) {
    const { x, y, kind } = place
    ctx.save()
    ctx.fillStyle = night ? '#11212690' : '#37472f65'
    ctx.beginPath()
    ctx.ellipse(x + 12, y + 2, spriteSizes[kind] * .43, 12, .08, 0, Math.PI * 2)
    ctx.fill()
    const customHome = place.key === 'home' && drawBuilding(ctx, sprites, homeDesign, x, y, { night })
    if (!customHome) {
      if (night) ctx.filter = 'brightness(.62) saturate(.86) hue-rotate(3deg)'
      if (!drawSprite(ctx, sprites, kind, x, y)) drawing[kind](x, y)
    }
    ctx.restore()
    if (night) {
      const glows = kind === 'tower'
        ? [[-22, -108], [18, -75], [-22, -50], [8, -26]]
        : kind === 'forum' ? [[-42, -29], [43, -29], [0, -12]]
          : kind === 'bazaar' ? [[-34, -15], [33, -15]] : [[-25, -25], [22, -24]]
      for (const [dx, dy] of glows) light(ctx, x + dx, y + dy, kind === 'tower' ? 21 : 27, '255,184,84', .62)
      light(ctx, x + 10, y + 7, 44, '252,183,91', .31)
    }
  }

  loadAtlas().then(atlas => {
    sprites = atlas
    paintGround()
    repaint()
  }).catch(() => { /* The map retains its built-in drawing while the atlas is unavailable. */ })
  paintGround()

  function scale() {
    const available = size.width <= 760 ? size.width : size.width - 392
    return Math.max(.38, Math.min(available / 920, size.height / 740)) * view.zoom
  }

  function origin() {
    const height = size.width <= 760 ? Math.min(size.height * .55, size.height - 230) : size.height
    const x = size.width <= 760 ? size.width / 2 : (size.width + 392) / 2
    return [x - scale() * 790 + view.x, height / 2 - scale() * 413 + view.y]
  }

  function character(x, y, role, step = 0, facing = 1) {
    drawAvatar(ctx, avatarDesigns[role] || newAsset('avatar', role), x, y, { step, facing, shade: night })
  }

  function render(time = performance.now()) {
    const dpr = Math.min(devicePixelRatio || 1, 2)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = night ? '#344c4b' : '#9bb66a'
    ctx.fillRect(0, 0, size.width, size.height)
    const [left, top] = origin()
    const factor = scale()
    ctx.translate(left, top)
    ctx.scale(factor, factor)
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(ground, 0, 0)
    for (const place of [...scene].sort((a, b) => a.y - b.y)) {
      drawLandmark(place)
      if (place.blocked) {
        drawing.rect(place.x - 39, place.y + 20, 78, 8, '#ad6d50')
        for (let dx = -31; dx < 35; dx += 17) drawing.rect(place.x + dx, place.y + 20, 7, 8, '#f1d6a2')
      }
    }
    for (const agent of agents) character(agent.x, agent.y, agent.role)
    const moving = Boolean(route && time < route.until)
    if (moving) {
      const progress = (time - route.start) / (route.until - route.start)
      const [a, b, c] = route.points
      const from = progress < .5 ? a : b
      const to = progress < .5 ? b : c
      const t = progress < .5 ? progress * 2 : (progress - .5) * 2
      character(from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t,
        route.role, Math.floor(progress * 14) % 2 ? 2 : 0, to[0] < from[0] ? -1 : 1)
    } else if (activity) {
      character(activity.x, activity.y + 19, activity.role)
    }
    for (const place of scene) {
      const element = pins.get(place.key)
      if (!element) continue
      const x = left + place.x * factor
      const y = top + (place.y + 20) * factor
      element.style.left = x + 'px'
      element.style.top = y + 'px'
      element.hidden = x < (size.width <= 760 ? 20 : 400) || x > size.width - 20 || y < 40 || y > size.height - 32
      element.classList.toggle('selected', current === place.key)
    }
    if (moving) frame = requestAnimationFrame(render)
    else frame = 0
  }

  function repaint() {
    if (!frame) render()
  }

  function center() {
    view = { zoom: 1, x: 0, y: 0 }
    repaint()
  }

  function resize() {
    const rect = stage.getBoundingClientRect()
    size = { width: rect.width, height: rect.height }
    canvas.width = Math.floor(rect.width * Math.min(devicePixelRatio || 1, 2))
    canvas.height = Math.floor(rect.height * Math.min(devicePixelRatio || 1, 2))
    repaint()
  }

  function update({ entries, selected, offers, owner, suspended, homeLabel }) {
    current = selected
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
    agents = owner ? [{ x: buildings.home.x + 39, y: buildings.home.y + 3, role: 'personal' }] : []
    for (const place of scene) {
      let pin = pins.get(place.key)
      if (!pin) {
        pin = document.createElement('button')
        pin.className = 'landmark'
        pin.type = 'button'
        pin.addEventListener('click', () => select(place))
        pins.set(place.key, pin)
        layer.append(pin)
      }
      pin.textContent = place.label
      pin.classList.toggle('suspended', Boolean(place.blocked))
    }
    for (const [key, node] of pins) {
      if (scene.some(place => place.key === key)) continue
      node.remove()
      pins.delete(key)
    }
    repaint()
  }

  function journey({ from = 'home', to = 'forum', role = 'personal' }) {
    const start = scene.find(place => place.key === from) || buildings[from] || (from.startsWith('0x') ? buildings.market : buildings.home)
    const end = scene.find(place => place.key === to) || buildings[to] || (to.startsWith('0x') ? buildings.market : buildings.forum)
    activity = { x: end.x, y: end.y, role }
    route = null
    if (motion && !prefersReduced.matches) {
      const bridge = (start.x < 850) !== (end.x < 850)
      const midpoint = bridge ? [895, 445] : [(start.x + end.x) / 2, (start.y + end.y) / 2 + 40]
      const now = performance.now()
      route = { points: [[start.x, start.y + 17], midpoint, [end.x, end.y + 19]], start: now, until: now + 1250, role }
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
  resize()
  function appearance({ dark, animate, building, avatars }) {
    homeDesign = building
    avatarDesigns = avatars
    motion = animate
    if (night !== dark) {
      night = dark
      paintGround()
    }
    repaint()
  }

  return { update, journey, center, appearance }
}
