import { drawBuilding, illustration, landscapes } from './buildings.js'
import { buildings } from './town-map.js'

export const styles = {
  architecture: { cottage: 'Victorian cottage', tower: 'Art deco tower', forum: 'Jade roof hall', bazaar: 'Domed bazaar',
    vault: 'Classical hall', stonehouse: 'Carved sandstone', glasshouse: 'Glass storefront' },
  palette: { original: 'Original', rosewood: 'Rosewood', dusk: 'Indigo', moss: 'Moss', sandstone: 'Sandstone' },
  accent: { brass: 'Honey', jade: 'Jade', berry: 'Berry', blue: 'River blue', ink: 'Charcoal', coral: 'Coral', lilac: 'Lilac' },
  ornament: { garden: 'Window garden', lanterns: 'Lanterns', banner: 'Banner', plain: 'Standard trim' },
  lighting: { amber: 'Warm amber', honey: 'Candlelight', pearl: 'Soft white' },
  body: { pebble: 'Pebble', bell: 'Bell', capsule: 'Capsule', seed: 'Seed', acorn: 'Acorn', petal: 'Petal' },
  face: { bright: 'Bright eyes', calm: 'Calm', curious: 'Curious', visor: 'Visor' },
  accessory: { none: 'None', glasses: 'Glasses', cap: 'Cap', antenna: 'Antenna', leaf: 'Leaf', scarf: 'Scarf', earmuffs: 'Earmuffs' }
}
export const roles = {
  personal: 'Personal', bargaining: 'Bargaining', treasurer: 'Treasurer', supplier: 'Supplier', inference: 'Inference'
}

const schema = 'common-market.asset'
const presets = {
  pebble: { body: 'pebble', accent: 'berry', face: 'bright', accessory: 'scarf' },
  bell: { body: 'bell', accent: 'brass', face: 'calm', accessory: 'earmuffs' },
  capsule: { body: 'capsule', accent: 'blue', face: 'visor', accessory: 'antenna' },
  seed: { body: 'seed', accent: 'jade', face: 'bright', accessory: 'leaf' },
  acorn: { body: 'acorn', accent: 'coral', face: 'curious', accessory: 'cap' },
  petal: { body: 'petal', accent: 'lilac', face: 'curious', accessory: 'glasses' }
}
const defaults = { personal: 'pebble', bargaining: 'capsule', treasurer: 'petal', supplier: 'seed', inference: 'bell' }

export const avatarPresets = Object.entries(presets).map(([name, design]) => ({
  name: styles.body[name], design: { schema, version: 2, type: 'avatar', ...design }
}))

export function newAsset(type, role = 'personal') {
  if (type === 'avatar') return { schema, version: 2, type, ...presets[Object.hasOwn(defaults, role) ? defaults[role] : 'pebble'] }
  return { schema, version: 2, type, architecture: 'cottage', palette: 'original', ornament: 'plain', accent: 'brass', lighting: 'amber' }
}

const legacyBodies = { jacket: 'pebble', apron: 'seed', cloak: 'bell', waistcoat: 'capsule' }
const legacyAccessories = { short: 'none', swept: 'scarf', curls: 'earmuffs', cap: 'cap' }
const legacySkinTones = ['warm', 'ochre', 'deep', 'light']

export function parseAsset(value, type) {
  if (value?.schema !== schema || value.type !== type || !['building', 'avatar'].includes(type)) {
    throw new Error('Choose a Common Market ' + type + ' design file.')
  }
  const asset = newAsset(type)
  if (type === 'avatar' && value.version === 1) {
    if (typeof value.outfit !== 'string' || !Object.hasOwn(legacyBodies, value.outfit)
      || typeof value.hair !== 'string' || !Object.hasOwn(legacyAccessories, value.hair)
      || !legacySkinTones.includes(value.skin)) throw new Error('The legacy avatar has an unsupported design.')
    return parseAsset({
      ...asset, body: legacyBodies[value.outfit], accent: value.accent, accessory: legacyAccessories[value.hair]
    }, type)
  }
  if (type === 'building' && value.version === 1) return parseAsset({ ...value, version: 2, lighting: 'amber' }, type)
  if (value.version !== asset.version) throw new Error('This asset format version is unsupported.')
  for (const key of Object.keys(asset).slice(3)) {
    if (typeof value[key] !== 'string' || !Object.hasOwn(styles[key], value[key])) throw new Error('The design has an unsupported ' + key + '.')
    asset[key] = value[key]
  }
  return asset
}

const buildingPalettes = {
  cottage: ['original', 'rosewood', 'sandstone'],
  tower: ['original', 'dusk', 'moss'],
  forum: ['original', 'moss', 'dusk'],
  bazaar: ['original', 'moss', 'sandstone'],
  vault: ['original', 'sandstone', 'dusk'],
  stonehouse: ['original', 'sandstone', 'rosewood'],
  glasshouse: ['original', 'dusk', 'rosewood']
}

export function generateAsset(type, role) {
  const asset = newAsset(type, role)
  const keys = Object.keys(asset).slice(3)
  const random = crypto.getRandomValues(new Uint16Array(keys.length))
  keys.forEach((key, index) => {
    const collection = key === 'palette' ? buildingPalettes[asset.architecture] : Object.keys(styles[key])
    asset[key] = collection[random[index] % collection.length]
  })
  return asset
}

const silhouettes = {
  pebble: ['M-24 -29 C-25 -43 -15 -52 1 -51 C16 -52 25 -44 24 -31 C24 -20 15 -14 0 -14 C-15 -14 -23 -20 -24 -29Z',
    'M-19 -25 Q-16 -19 -9 -17 M13 -17 Q20 -21 21 -27'],
  bell: ['M-24 -21 C-25 -27 -19 -34 -16 -42 Q-12 -54 0 -54 Q12 -54 16 -42 C19 -34 25 -27 24 -21 Q21 -13 0 -15 Q-21 -13 -24 -21Z',
    'M-21 -21 Q0 -15 21 -21 M-14 -42 Q-11 -48 -6 -50'],
  capsule: ['M-22 -33 C-22 -47 -12 -53 0 -53 C12 -53 22 -47 22 -33 V-26 Q22 -14 0 -14 Q-22 -14 -22 -26Z',
    'M-18 -35 V-27 Q-18 -20 -12 -18 M17 -38 Q19 -34 19 -30'],
  seed: ['M-23 -29 C-22 -42 -8 -50 7 -53 Q14 -55 19 -46 C27 -38 24 -26 16 -19 C4 -10 -23 -16 -23 -29Z',
    'M3 -48 Q8 -50 12 -49 M12 -19 Q19 -24 21 -28'],
  acorn: ['M-24 -35 C-24 -46 -13 -52 0 -52 C13 -52 24 -46 24 -35 Q24 -23 12 -17 Q3 -14 0 -12 Q-3 -14 -12 -17 Q-24 -23 -24 -35Z',
    'M-21 -38 Q-16 -48 0 -49 Q16 -48 21 -38'],
  petal: ['M-19 -39 Q-21 -51 -12 -52 Q-5 -55 0 -48 Q8 -55 15 -50 Q22 -46 21 -38 C31 -34 26 -25 20 -23 Q19 -14 8 -15 Q0 -11 -8 -15 Q-19 -14 -20 -23 C-28 -25 -31 -34 -19 -39Z',
    'M-20 -29 Q-23 -32 -19 -35 M16 -18 Q20 -20 20 -25']
}

const materials = {
  brass: ['#f9df99', '#dcb258', '#a76c38', '#61422c'],
  jade: ['#c6e9aa', '#7cb08d', '#418273', '#2b5249'],
  berry: ['#f6bacf', '#cb6794', '#9c3c74', '#612b53'],
  blue: ['#c9e3f5', '#80afd5', '#4d77a9', '#30476e'],
  ink: ['#cbd4dd', '#8492a4', '#515d76', '#363b53'],
  coral: ['#f6cfad', '#d98d6e', '#a85a55', '#663f47'],
  lilac: ['#eedafb', '#ab8fcf', '#775f9c', '#4c406f']
}

const outlines = new Map()

function pathFill(ctx, shape, fill, stroke, width = 1.4) {
  let path = outlines.get(shape)
  if (!path) {
    path = new Path2D(shape)
    outlines.set(shape, path)
  }
  if (fill) {
    ctx.fillStyle = fill
    ctx.fill(path)
  }
  if (stroke) {
    ctx.strokeStyle = stroke
    ctx.lineWidth = width
    ctx.stroke(path)
  }
}

function oval(ctx, x, y, rx, ry, color, stroke, width = 1.3) {
  ctx.beginPath()
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2)
  ctx.fillStyle = color
  ctx.fill()
  if (stroke) {
    ctx.strokeStyle = stroke
    ctx.lineWidth = width
    ctx.stroke()
  }
}

function avatarFace(ctx, face, shade) {
  const ink = '#302a38'
  if (face === 'visor') {
    const gradient = ctx.createLinearGradient(0, -39, 0, -20)
    gradient.addColorStop(0, '#496174')
    gradient.addColorStop(1, '#212b3c')
    pathFill(ctx, 'M-12 -37 Q0 -40 12 -37 Q16 -36 16 -32 V-25 Q16 -20 11 -20 Q0 -18 -11 -20 Q-16 -20 -16 -25 V-32 Q-16 -36 -12 -37Z',
      gradient, ink, 1.7)
    pathFill(ctx, 'M-12 -34 Q-5 -37 5 -35 L0 -33 Q-7 -34 -12 -31Z', '#aecadd85')
    for (const x of [-6.4, 6.4]) {
      if (shade) oval(ctx, x, -29.3, 3.8, 4, '#a2d3d33d')
      oval(ctx, x, -29.3, 2.3, 2.75, '#c6f0e1')
    }
    pathFill(ctx, 'M-2 -26 Q0 -24.5 2 -26 Q1.5 -22.4 0 -22.4 Q-1.5 -22.4 -2 -26Z', '#b7edda')
    return
  }
  for (const x of [-7.2, 7.2]) {
    ctx.save()
    ctx.translate(x, 0)
    if (face === 'calm') {
      pathFill(ctx, 'M-3.5 -29 Q0 -25 3.5 -29 Q2 -24.2 0 -24.5 Q-2 -24.2 -3.5 -29Z', ink)
    } else {
      const height = face === 'curious' && x < 0 ? 4.8 : 4
      oval(ctx, 0, -30, 3.5, height, ink)
      oval(ctx, -.9, -31.5, 1.2, 1.25, '#fff4eb')
      oval(ctx, 1.25, -28.2, .6, .65, '#ae9eba')
    }
    oval(ctx, x < 0 ? -5.2 : 5.2, -23.6, 3.15, 1.6, '#f49a99a8')
    ctx.restore()
  }
  if (face === 'curious') {
    pathFill(ctx, 'M-11 -36 Q-8 -39 -5 -36 Q-8 -37 -11 -35Z', ink)
    oval(ctx, .4, -21.7, 1.6, 1.9, ink)
  } else {
    pathFill(ctx, 'M-3 -23 Q0 -21.2 3 -23 Q2.2 -19.4 0 -19.4 Q-2.2 -19.4 -3 -23Z', ink)
  }
}

function avatarAccessory(ctx, accessory, colors, shade) {
  const rim = '#342a3a'
  if (accessory === 'glasses') {
    const lens = ctx.createLinearGradient(0, -37, 0, -24)
    lens.addColorStop(0, '#fff6d460')
    lens.addColorStop(1, '#65698138')
    oval(ctx, -7.5, -30, 6.5, 6.6, lens, rim, 1.65)
    oval(ctx, 7.5, -30, 6.5, 6.6, lens, rim, 1.65)
    pathFill(ctx, 'M-2 -31 Q0 -34 2 -31 L2 -29.4 Q0 -32 -2 -29.4Z', rim)
  } else if (accessory === 'cap') {
    pathFill(ctx, 'M-20 -45 Q-12 -60 4 -57 Q17 -57 20 -45 Q7 -39 -20 -45Z', colors[2], rim, 1.5)
    pathFill(ctx, 'M-13 -51 Q-8 -56 1 -55 Q-4 -53 -9 -50Z', colors[1])
    pathFill(ctx, 'M-20 -45 Q0 -50 20 -45 L17 -42 Q2 -38 -18 -42Z', '#f5d5a1', rim)
  } else if (accessory === 'antenna') {
    pathFill(ctx, 'M2 -50 Q4 -59 11 -61 Q14 -62 16 -60 L15 -58 Q8 -59 5 -50Z', rim)
    if (shade) oval(ctx, 15, -60, 6, 5.7, '#f9cf701f')
    oval(ctx, 15, -60, 3.8, 3.4, shade ? '#ffe09a' : '#f7c66a', rim)
    oval(ctx, 13.9, -61.1, 1.25, .9, '#fff0bf')
  } else if (accessory === 'leaf') {
    pathFill(ctx, 'M-1 -49 Q-2 -60 8 -64 Q4 -54 1 -48 M0 -50 Q-12 -51 -13 -59 Q-2 -59 0 -50Z', '#a4cc83', '#37594d')
    pathFill(ctx, 'M1 -52 L6 -61 L4 -54Z M-9 -56 L-2 -52 L-6 -56Z', '#e5efae')
  } else if (accessory === 'scarf') {
    pathFill(ctx, 'M-17 -16 Q1 -10 18 -17 L18 -12 Q7 -6 -10 -10 L-18 -8 L-22 -11Z', '#f5deaa', rim)
    pathFill(ctx, 'M-15 -11 L-10 -9 L-13 -4 L-19 -6Z', '#ca825b', rim)
    pathFill(ctx, 'M-7 -13 Q4 -9 14 -14 L13 -12 Q3 -8 -7 -11Z', '#df9b67')
    oval(ctx, -13, -13, 2.7, 2.1, '#ffd9a2', rim, 1)
  } else if (accessory === 'earmuffs') {
    pathFill(ctx, 'M-20 -30 C-26 -63 26 -63 20 -30 L17 -30 C20 -58 -20 -58 -17 -30Z', '#526680', rim)
    for (const x of [-20, 20]) {
      oval(ctx, x, -31, 4.9, 6.1, '#445670', rim, 1.6)
      oval(ctx, x - .5, -32, 2.6, 3.7, '#e9dcb6')
    }
  }
}

export function drawAvatar(ctx, asset, x, y, { size = 1, step = 0, facing = 1, shade = false } = {}) {
  const [highlight, mid, shadow, edge] = materials[asset.accent]
  const [shell, detail] = silhouettes[asset.body]
  const rim = shade ? '#211d2c' : '#3b2c3a'

  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size, size)
  oval(ctx, 1, 0, 18.5, 3.3, shade ? '#0c111981' : '#27243250')

  ctx.save()
  ctx.scale(facing, 1)
  for (const direction of [-1, 1]) {
    ctx.save()
    ctx.translate(direction * 8.6 + step * 3, -Math.max(0, step * direction) * 3)
    pathFill(ctx, 'M-6 -5 Q-6 -10 0 -10 Q5 -10 6 -5 Q9 -1 4 0 H-3 Q-8 -1 -6 -5Z', edge, rim, 1.5)
    pathFill(ctx, 'M-4 -4 Q-2 -7 3 -6 L4 -4 Q0 -3 -4 -4Z', shadow)
    ctx.restore()
  }

  ctx.translate(0, -Math.abs(step) * 1.45)
  for (const direction of [-1, 1]) {
    const armX = direction * 16.4
    const armY = -15.5 + direction * step * 1.7
    oval(ctx, armX, armY, 5.1, 6.1, shadow, rim, 1.55)
    oval(ctx, armX - .9 * facing, armY - 1.7, 2.5, 2.4, mid)
  }
  const jacket = ctx.createLinearGradient(-11 * facing, -22, 11 * facing, -4)
  jacket.addColorStop(0, mid)
  jacket.addColorStop(1, edge)
  pathFill(ctx, 'M-13 -27 Q-17 -17 -13 -9 Q-9 -4 0 -4 Q9 -4 13 -9 Q17 -17 13 -27Z', jacket, rim, 1.65)
  pathFill(ctx, 'M-6 -15 Q0 -18 7 -15 Q8 -8 0 -7 Q-8 -8 -6 -15Z', shadow)
  oval(ctx, 0, -11, 2.2, 1.7, shade ? '#f7cb86' : '#f4d69c', edge, .9)

  const glaze = ctx.createRadialGradient(-10 * facing, -44, .5, 2 * facing, -30, 31)
  glaze.addColorStop(0, highlight)
  glaze.addColorStop(.50, mid)
  glaze.addColorStop(.87, shadow)
  glaze.addColorStop(1, edge)
  if (shade && size < 1) pathFill(ctx, shell, glaze, '#d7bb8499', 3.4)
  pathFill(ctx, shell, glaze, rim, 1.8)
  ctx.lineCap = 'round'
  pathFill(ctx, detail, null, edge + '90', 1.12)
  ctx.scale(facing, 1)
  pathFill(ctx, 'M-13 -42 Q-9 -47 -1 -46 Q-4 -43 -9 -41 Q-12 -40 -13 -42Z', '#fff6dc74')
  pathFill(ctx, 'M5 -16.5 Q14 -20 18 -24 Q16 -19 10 -16.5Z', shade ? '#e7c38b67' : '#f5d0ba6c')

  ctx.translate((facing < 0 ? -1 : 1) * Math.abs(step) * 1.1, 0)
  avatarFace(ctx, asset.face, shade)
  avatarAccessory(ctx, asset.accessory, [highlight, mid, shadow], shade)
  ctx.restore()
  ctx.restore()
}

function previewGround(ctx, width, height, baseline, night) {
  const colors = night ? landscapes.night : landscapes.day
  const { box, oval } = illustration(ctx)
  box(0, 0, width, height, 0, colors.grass)
  oval(width * .14, baseline - 30, width * .4, 42, colors.hill)
  oval(width * .85, baseline - 18, width * .23, 31, colors.hill)
  box(-12, baseline + 5, width + 24, height, 12, colors.edge)
  box(-12, baseline + 9, width + 24, height, 12, colors.road)
  for (const [place, spread] of [[.13, 3], [.21, 6], [.68, 3], [.78, 6], [.92, 4]]) {
    oval(width * place, baseline + 18 + spread, spread, 2.15, colors.stone)
  }
}

export function renderAsset(canvas, design, { night = false, preview = false, plot = buildings.home } = {}) {
  const { width, height } = canvas
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, width, height)
  const baseline = preview ? height * .88 : height * .91
  if (preview) previewGround(ctx, width, height, baseline, night)
  if (design.type === 'building') {
    const scale = Math.min(width / (plot.width + 36), height / (plot.height + 59))
    drawBuilding(ctx, design, width / 2, baseline, {
      night, size: plot.size * scale, maxWidth: plot.width * scale, maxHeight: plot.height * scale, awning: true
    })
  } else {
    drawAvatar(ctx, design, width / 2, baseline, { size: Math.min(width / 83, height / 83), shade: night })
  }
}
