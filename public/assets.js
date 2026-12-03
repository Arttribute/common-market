export const styles = {
  architecture: { cottage: 'Victorian cottage', tower: 'Art deco tower', forum: 'Jade roof hall', bazaar: 'Domed bazaar', vault: 'Classical hall' },
  palette: { original: 'Original', rosewood: 'Rosewood', dusk: 'Indigo', moss: 'Moss', sandstone: 'Sandstone' },
  accent: { brass: 'Honey', jade: 'Jade', berry: 'Berry', blue: 'River blue', ink: 'Charcoal', coral: 'Coral', lilac: 'Lilac' },
  ornament: { garden: 'Window garden', lanterns: 'Lanterns', banner: 'Banner', plain: 'Plain stone' },
  body: { pebble: 'Pebble', bell: 'Bell', capsule: 'Capsule', seed: 'Seed', acorn: 'Acorn', petal: 'Petal' },
  face: { bright: 'Bright eyes', calm: 'Calm', curious: 'Curious', visor: 'Visor' },
  accessory: { none: 'None', glasses: 'Glasses', cap: 'Cap', antenna: 'Antenna', leaf: 'Leaf', scarf: 'Scarf', earmuffs: 'Earmuffs' }
}
export const roles = {
  personal: 'Personal', bargaining: 'Bargaining', treasurer: 'Treasurer', supplier: 'Supplier', inference: 'Inference'
}

const schema = 'common-market.asset'
const palette = { original: 0, rosewood: -25, dusk: 137, moss: 45, sandstone: 11 }
const accent = { brass: '#e3ad64', jade: '#65a28c', berry: '#ba6a88', blue: '#739dc0', ink: '#3e5659', coral: '#d98466', lilac: '#a789c6' }
const spriteWidths = { cottage: 148, tower: 139, vault: 156, forum: 156, bazaar: 149, tree: 78 }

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
  return { schema, version: 1, type, architecture: 'cottage', palette: 'original', ornament: 'plain', accent: 'brass' }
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
  if (value.version !== asset.version) throw new Error('This asset format version is unsupported.')
  for (const key of Object.keys(asset).slice(3)) {
    if (typeof value[key] !== 'string' || !Object.hasOwn(styles[key], value[key])) throw new Error('The design has an unsupported ' + key + '.')
    asset[key] = value[key]
  }
  return asset
}

export function generateAsset(type, role) {
  const asset = newAsset(type, role)
  const random = crypto.getRandomValues(new Uint16Array(4))
  Object.keys(asset).slice(3).forEach((key, index) => {
    const collection = Object.keys(styles[key])
    asset[key] = collection[random[index] % collection.length]
  })
  return asset
}

let atlasPromise
export function loadAtlas() {
  atlasPromise ??= new Promise((resolve, reject) => {
    const image = new Image()
    image.addEventListener('error', () => reject(new Error('The town sprite atlas could not load.')), { once: true })
    image.addEventListener('load', () => {
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const pixels = canvas.getContext('2d', { willReadFrequently: true })
      pixels.drawImage(image, 0, 0)
      const names = ['cottage', 'tower', 'vault', 'forum', 'bazaar', 'tree']
      const atlas = Object.fromEntries(names.map((name, index) => {
        const width = Math.floor(canvas.width / 3)
        const height = Math.floor(canvas.height / 2)
        const x = index % 3 * width
        const y = Math.floor(index / 3) * height
        const { data } = pixels.getImageData(x, y, width, height)
        let left = width
        let right = 0
        let top = height
        let bottom = 0
        for (let row = 0; row < height; row++) {
          for (let column = 0; column < width; column++) {
            if (data[(row * width + column) * 4 + 3] < 32) continue
            left = Math.min(left, column)
            right = Math.max(right, column)
            top = Math.min(top, row)
            bottom = Math.max(bottom, row)
          }
        }
        return [name, { image, x: x + left, y: y + top, width: right - left + 1, height: bottom - top + 1 }]
      }))
      resolve(atlas)
    }, { once: true })
    image.src = '/market-atlas.webp'
  })
  return atlasPromise
}

export function drawSprite(ctx, atlas, kind, x, y, size = 1) {
  const frame = atlas?.[kind]
  if (!frame || frame.width < 1 || frame.height < 1) return false
  const width = spriteWidths[kind] * size
  const height = width * frame.height / frame.width
  ctx.drawImage(frame.image, frame.x, frame.y, frame.width, frame.height,
    Math.round(x - width / 2), Math.round(y - height), width, height)
  return true
}

function pixel(ctx, x, y, width, height, color) {
  ctx.fillStyle = color
  ctx.fillRect(Math.round(x), Math.round(y), width, height)
}

export function drawBuilding(ctx, atlas, asset, x, y, { night = false, size = 1, maxWidth = Infinity, maxHeight = Infinity } = {}) {
  const frame = atlas?.[asset.architecture]
  if (!frame) return false
  const width = spriteWidths[asset.architecture]
  size = Math.min(size, maxWidth / width, maxHeight / (width * frame.height / frame.width))
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size, size)
  ctx.imageSmoothingEnabled = false
  ctx.filter = 'hue-rotate(' + palette[asset.palette] + 'deg)' + (night ? ' brightness(.68) saturate(.87)' : '')
  const rendered = drawSprite(ctx, atlas, asset.architecture, 0, 0, 1)
  ctx.restore()
  if (!rendered) return false

  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size, size)
  const color = accent[asset.accent]
  if (asset.ornament === 'garden') {
    for (const dx of [-48, 42]) {
      pixel(ctx, dx - 7, -13, 14, 7, '#486b4b')
      pixel(ctx, dx - 5, -15, 9, 3, '#82a064')
      pixel(ctx, dx - 2, -17, 5, 5, color)
      pixel(ctx, dx - 8, -7, 16, 5, '#a36649')
    }
  }
  if (asset.ornament === 'lanterns') {
    for (const dx of [-47, 47]) {
      pixel(ctx, dx, -34, 2, 7, '#463736')
      pixel(ctx, dx - 4, -28, 10, 12, color)
      pixel(ctx, dx - 2, -26, 6, 8, '#f9d795')
      pixel(ctx, dx - 5, -17, 12, 2, '#53413d')
    }
  }
  if (asset.ornament === 'banner') {
    pixel(ctx, 29, -49, 23, 3, '#5e4940')
    pixel(ctx, 34, -46, 14, 20, color)
    pixel(ctx, 35, -46, 2, 18, '#f0d69a')
    pixel(ctx, 42, -39, 3, 6, '#f0d69a')
    pixel(ctx, 38, -26, 7, 3, color)
  }
  ctx.restore()
  return true
}

const silhouettes = {
  pebble: 'M-21 -31 C-21 -44 -11 -50 1 -50 C13 -50 23 -43 23 -32 C23 -20 14 -15 0 -15 C-14 -15 -22 -20 -21 -31Z',
  bell: 'M-24 -21 C-25 -27 -19 -33 -16 -41 Q-12 -52 0 -52 Q12 -52 16 -41 C19 -33 25 -27 24 -21 Q21 -14 0 -15 Q-21 -14 -24 -21Z',
  capsule: 'M-20 -32 C-20 -45 -12 -54 0 -54 C12 -54 20 -45 20 -32 V-28 Q20 -15 0 -15 Q-20 -15 -20 -28Z',
  seed: 'M-21 -28 C-21 -42 -7 -50 6 -52 Q13 -54 17 -47 C24 -39 23 -25 15 -19 C2 -10 -21 -17 -21 -28Z',
  acorn: 'M-23 -35 C-23 -44 -12 -50 0 -50 C11 -50 23 -44 23 -35 Q23 -21 5 -15 Q0 -12 -5 -15 Q-23 -21 -23 -35Z',
  petal: 'M-20 -35 Q-23 -49 -11 -51 Q-4 -53 0 -47 Q6 -53 13 -51 Q23 -48 21 -36 C31 -29 17 -14 0 -15 C-15 -14 -29 -24 -20 -35Z'
}

const materials = {
  brass: ['#fff2b2', '#f2bf5c', '#ca813d'],
  jade: ['#e0f7b3', '#84c58f', '#428278'],
  berry: ['#ffdeef', '#db88ab', '#a04e7d'],
  blue: ['#d6eeff', '#7faee8', '#506cab'],
  ink: ['#ccd6e1', '#8e9dac', '#4f5d75'],
  coral: ['#ffdfb8', '#ee9d78', '#b85e59'],
  lilac: ['#f2e8ff', '#af97df', '#775fa6']
}

const outlines = new Map()

function pathFill(ctx, shape, fill, stroke, width = 1.4) {
  let path = outlines.get(shape)
  if (!path) {
    path = new Path2D(shape)
    outlines.set(shape, path)
  }
  ctx.fillStyle = fill
  ctx.fill(path)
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

function avatarFace(ctx, face) {
  const ink = '#28263c'
  if (face === 'visor') {
    const gradient = ctx.createLinearGradient(0, -39, 0, -20)
    gradient.addColorStop(0, '#485978')
    gradient.addColorStop(1, '#25253b')
    pathFill(ctx, 'M-12 -37 Q0 -40 12 -37 Q16 -36 16 -32 V-25 Q16 -20 11 -20 Q0 -18 -11 -20 Q-16 -20 -16 -25 V-32 Q-16 -36 -12 -37Z',
      gradient, ink, 1.7)
    pathFill(ctx, 'M-12 -34 Q-5 -37 5 -35 L0 -33 Q-7 -34 -12 -31Z', '#aecadd85')
    for (const x of [-6.4, 6.4]) oval(ctx, x, -29.3, 2.3, 2.6, '#aef6d6')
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

function avatarAccessory(ctx, accessory, colors) {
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
    oval(ctx, 15, -60, 3.8, 3.4, '#f7c66a', rim)
    oval(ctx, 13.9, -61.1, 1.25, .9, '#fff0bf')
  } else if (accessory === 'leaf') {
    pathFill(ctx, 'M-1 -49 Q-2 -60 8 -64 Q4 -54 1 -48 M0 -50 Q-12 -51 -13 -59 Q-2 -59 0 -50Z', '#a4cc83', '#37594d')
    pathFill(ctx, 'M1 -52 L6 -61 L4 -54Z M-9 -56 L-2 -52 L-6 -56Z', '#e5efae')
  } else if (accessory === 'scarf') {
    pathFill(ctx, 'M-17 -16 Q1 -10 18 -17 L18 -12 Q7 -6 -10 -10 L-18 -8 L-22 -11Z', '#f5deaa', rim)
    pathFill(ctx, 'M-15 -11 L-10 -9 L-13 -4 L-19 -6Z', '#e6a47a', rim)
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
  const colors = materials[asset.accent]
  const rim = shade ? '#1e2035' : '#3e2e42'

  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size, size)
  oval(ctx, 0, 0, 18.5, 3.4, shade ? '#101b25ac' : '#1e2e3854')

  ctx.save()
  ctx.scale(facing, 1)
  for (const direction of [-1, 1]) {
    const footX = direction * 8.5 + step * 2.8
    const footY = -4.2 - Math.max(0, step * direction) * 2.4
    oval(ctx, footX, footY, 6, 4, colors[2], rim, 1.65)
    oval(ctx, footX - 1.1, footY - 1.7, 2.6, 1.05, colors[1])
  }

  ctx.translate(0, -Math.abs(step) * 1.3)
  for (const direction of [-1, 1]) {
    oval(ctx, direction * 15.7, -15.6 + direction * step * 1.5, 5.3, 6.4, colors[2], rim)
  }
  pathFill(ctx, 'M-13 -26 C-18 -18 -15 -7 -8 -6 Q0 -4 8 -6 C15 -7 18 -18 13 -26Z', colors[2], rim, 1.65)
  pathFill(ctx, 'M-8 -15 Q0 -20 8 -15 Q9 -9 0 -8 Q-9 -9 -8 -15Z', colors[1])
  oval(ctx, 0, -12, 2.2, 1.5, '#f6e4b5')

  const glaze = ctx.createRadialGradient(-9 * facing, -42, .5, 2 * facing, -30, 30)
  glaze.addColorStop(0, colors[0])
  glaze.addColorStop(.52, colors[1])
  glaze.addColorStop(1, colors[2])
  if (shade && size < 1) pathFill(ctx, silhouettes[asset.body], glaze, '#d2d6c49f', 3.6)
  pathFill(ctx, silhouettes[asset.body], glaze, rim, 1.75)
  ctx.scale(facing, 1)
  pathFill(ctx, 'M-12 -40 Q-9 -46 1 -45 Q-2 -44 -6 -40 Q-9 -37 -12 -40Z', '#fff2db88')
  pathFill(ctx, 'M5 -17 Q13 -20 17 -24 Q15 -19 10 -17Z', shade ? '#c7d9ee65' : '#f7ccda72')

  avatarFace(ctx, asset.face)
  avatarAccessory(ctx, asset.accessory, colors)
  ctx.restore()
  ctx.restore()
}

export async function renderAsset(canvas, design, { night = false } = {}) {
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  if (design.type === 'building') {
    const atlas = await loadAtlas()
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    drawBuilding(ctx, atlas, design, canvas.width / 2, canvas.height - 17, {
      night, size: canvas.width / 218
    })
  } else {
    drawAvatar(ctx, design, canvas.width / 2, canvas.height - 17, { size: canvas.width / 82, shade: night })
  }
}
