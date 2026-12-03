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

export function drawBuilding(ctx, atlas, asset, x, y, { night = false, size = 1 } = {}) {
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
  pebble: 'M-21 -24 C-23 -38 -14 -49 1 -49 C15 -50 24 -43 23 -28 C23 -13 13 -7 -1 -7 C-14 -7 -21 -13 -21 -24Z',
  bell: 'M-25 -14 C-28 -20 -22 -27 -17 -38 Q-12 -50 0 -51 Q12 -50 17 -38 C22 -27 28 -20 25 -14 C20 -6 -21 -6 -25 -14Z',
  capsule: 'M-19 -30 C-19 -44 -12 -52 0 -52 C12 -52 19 -44 19 -30 L19 -22 Q19 -8 0 -8 Q-19 -8 -19 -22Z',
  seed: 'M-22 -27 C-22 -38 -9 -50 7 -50 Q14 -50 18 -44 C26 -34 23 -17 15 -11 C1 -3 -22 -10 -22 -27Z',
  acorn: 'M-24 -32 C-24 -44 -13 -49 0 -49 C13 -49 24 -44 24 -32 C23 -20 15 -8 0 -7 C-13 -8 -23 -20 -24 -32Z',
  petal: 'M-20 -36 Q-21 -49 -8 -49 Q-2 -49 2 -43 Q11 -52 19 -44 Q26 -38 21 -28 C30 -17 11 -8 0 -7 C-14 -6 -28 -13 -23 -26Z'
}

const materials = {
  brass: ['#fff3ac', '#f0b952', '#cb793b'],
  jade: ['#d2f5aa', '#80bd78', '#3e8367'],
  berry: ['#ffd1e5', '#d976a7', '#9c4977'],
  blue: ['#d4efff', '#7daee4', '#4e6eb3'],
  ink: ['#acbac6', '#71828f', '#3c4c60'],
  coral: ['#ffdfb4', '#ea9672', '#bd5b58'],
  lilac: ['#ece0ff', '#af98e2', '#7565af']
}

const outlines = new Map()

function pathFill(ctx, shape, fill, stroke, width = 1.2) {
  const path = outlines.get(shape) ?? new Path2D(shape)
  outlines.set(shape, path)
  ctx.fillStyle = fill
  ctx.fill(path)
  if (stroke) {
    ctx.lineWidth = width
    ctx.strokeStyle = stroke
    ctx.stroke(path)
  }
}

function oval(ctx, x, y, rx, ry, color) {
  ctx.beginPath()
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2)
  ctx.fillStyle = color
  ctx.fill()
}

function avatarFace(ctx, face) {
  const ink = '#283047'
  if (face === 'visor') {
    pathFill(ctx, 'M-13 -36 Q0 -39 13 -36 Q16 -35 15 -23 Q15 -20 12 -20 L-12 -20 Q-16 -20 -16 -24 L-16 -32 Q-16 -35 -13 -36Z',
      '#344563', '#262e48')
    pathFill(ctx, 'M-9 -33 L2 -34 L-3 -32 L-10 -31Z', '#6c8aab')
    oval(ctx, -6, -28, 2, 2, '#b0f4df')
    oval(ctx, 6, -28, 2, 2, '#b0f4df')
    pathFill(ctx, 'M-2 -25 Q0 -23 2 -25 L2 -24 Q0 -22 -2 -24Z', '#b0f4df')
    return
  }
  for (const x of [-7, 7]) {
    if (face === 'calm') {
      pathFill(ctx, 'M' + (x - 3) + ' -29 q3 4 6 0 q-3 7 -6 0Z', ink)
    } else {
      const height = face === 'curious' && x < 0 ? 4.3 : 3.4
      oval(ctx, x, -28, 2.6, height, ink)
      oval(ctx, x - .6, -29.6, .8, 1, '#fff5ea')
    }
    oval(ctx, x * 1.75, -23.5, 2.9, 1.5, '#ffd2b9bf')
  }
  pathFill(ctx, 'M-2.5 -23 Q0 -21.5 2.5 -23 Q2 -19.7 0 -20 Q-2 -20 -2.5 -23Z', ink)
}

function avatarAccessory(ctx, accessory, shade) {
  const rim = '#34354b'
  if (accessory === 'glasses') {
    pathFill(ctx, 'M-14 -30 C-14 -38 -2 -38 -2 -30 C-2 -20 -14 -20 -14 -30Z M2 -30 C2 -38 14 -38 14 -30 C14 -20 2 -20 2 -30Z',
      '#f6efe42f', rim)
    pathFill(ctx, 'M-2 -30 Q0 -33 2 -30 L2 -29 Q0 -32 -2 -29Z', rim)
  } else if (accessory === 'cap') {
    pathFill(ctx, 'M-19 -42 Q-11 -58 4 -55 Q17 -55 20 -43 Q7 -37 -19 -42Z', shade, rim)
    pathFill(ctx, 'M-16 -43 Q0 -48 20 -44 L17 -39 Q2 -36 -17 -40Z', '#fdebd4', rim)
    oval(ctx, -5, -54, 3.5, 3, '#ffddab')
  } else if (accessory === 'antenna') {
    pathFill(ctx, 'M2 -47 Q4 -54 11 -57 Q14 -58 16 -56 L15 -54 Q8 -56 5 -47Z', rim)
    oval(ctx, 15, -57, 3.6, 3, '#ffdb8a')
    oval(ctx, 14, -58, 1.25, .8, '#ffefc0')
  } else if (accessory === 'leaf') {
    pathFill(ctx, 'M-1 -46 Q-2 -57 7 -61 Q4 -52 1 -46 M0 -49 Q-12 -50 -13 -59 Q-1 -58 0 -49Z', '#93c57d', '#3b6755')
  } else if (accessory === 'scarf') {
    pathFill(ctx, 'M-17 -15 Q1 -10 19 -16 L19 -11 Q10 -6 -11 -8 L-20 -7 L-18 -10 L-22 -13Z', '#ffdec0', '#903f54')
    pathFill(ctx, 'M-14 -11 L-9 -10 L-11 -4 L-16 -5Z', '#e99889', '#903f54')
  } else if (accessory === 'earmuffs') {
    pathFill(ctx, 'M-20 -30 C-25 -58 25 -58 20 -30 L17 -30 C20 -53 -20 -53 -17 -30Z', '#42516b', rim)
    oval(ctx, -19, -28, 4.4, 6, rim)
    oval(ctx, 19, -28, 4.4, 6, rim)
    oval(ctx, -19.6, -28.5, 2.4, 3.5, '#eef0cf')
    oval(ctx, 19.6, -28.5, 2.4, 3.5, '#eef0cf')
  }
}

export function drawAvatar(ctx, asset, x, y, { size = 1, step = 0, facing = 1, shade = false } = {}) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size * facing, size)
  const colors = materials[asset.accent]
  const rim = '#42364c'
  if (shade) ctx.filter = 'brightness(.86) saturate(.94)'
  oval(ctx, 0, -1, 19, 3.5, '#182f3a46')
  for (const direction of [-1, 1]) {
    const offset = 9 * direction + 2 * step * direction
    oval(ctx, offset, -4, 5.7, 4.2, rim)
    oval(ctx, offset - .5, -4.8, 4.6, 3.4, colors[2])
    oval(ctx, offset - .7, -6.2, 2.3, .9, colors[1])
  }
  ctx.translate(0, step ? -1.5 : 0)
  oval(ctx, -20, -20, 5, 6.5, colors[2])
  oval(ctx, 20, -20, 5, 6.5, colors[2])
  const gradient = ctx.createLinearGradient(-20, -51, 15, -6)
  colors.forEach((color, i) => gradient.addColorStop(i / 2, color))
  pathFill(ctx, silhouettes[asset.body], gradient, rim, 1.55)
  pathFill(ctx, 'M-14 -38 Q-9 -45 1 -44 Q-3 -42 -6 -39 Q-9 -36 -14 -38Z', '#fff8e580')
  avatarFace(ctx, asset.face)
  avatarAccessory(ctx, asset.accessory, colors[2])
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
