export const styles = {
  architecture: { cottage: 'Victorian cottage', tower: 'Art deco tower', forum: 'Jade roof hall', bazaar: 'Domed bazaar', vault: 'Classical hall' },
  palette: { original: 'Original', rosewood: 'Rosewood', dusk: 'Indigo', moss: 'Moss', sandstone: 'Sandstone' },
  accent: { brass: 'Brass', jade: 'Jade', berry: 'Berry', blue: 'River blue', ink: 'Charcoal' },
  ornament: { garden: 'Window garden', lanterns: 'Lanterns', banner: 'Banner', plain: 'Plain stone' },
  outfit: { jacket: 'Jacket', apron: 'Apron', cloak: 'Cloak', waistcoat: 'Waistcoat' },
  hair: { short: 'Short hair', swept: 'Swept hair', curls: 'Curls', cap: 'Cap' },
  skin: { warm: 'Warm', ochre: 'Ochre', deep: 'Deep', light: 'Light' }
}
export const roles = {
  personal: 'Personal', bargaining: 'Bargaining', treasurer: 'Treasurer', supplier: 'Supplier', inference: 'Inference'
}

const schema = 'common-market.asset'
const palette = { original: 0, rosewood: -25, dusk: 137, moss: 45, sandstone: 11 }
const accent = { brass: '#e3ad64', jade: '#65a28c', berry: '#ba6a88', blue: '#739dc0', ink: '#3e5659' }
const skin = { warm: '#d69974', ochre: '#bb7f54', deep: '#825747', light: '#f2cba2' }
const spriteWidths = { cottage: 148, tower: 139, vault: 156, forum: 156, bazaar: 149, tree: 78 }
const defaults = {
  personal: { outfit: 'jacket', accent: 'berry', hair: 'swept', skin: 'warm' },
  bargaining: { outfit: 'waistcoat', accent: 'brass', hair: 'short', skin: 'deep' },
  treasurer: { outfit: 'cloak', accent: 'blue', hair: 'curls', skin: 'ochre' },
  supplier: { outfit: 'apron', accent: 'jade', hair: 'cap', skin: 'light' },
  inference: { outfit: 'waistcoat', accent: 'jade', hair: 'short', skin: 'warm' }
}

export function newAsset(type, role = 'personal') {
  const values = type === 'building' ? { architecture: 'cottage', palette: 'original', ornament: 'plain', accent: 'brass' }
    : defaults[role] || defaults.personal
  return { schema, version: 1, type, ...values }
}

export function parseAsset(value, type) {
  if (value?.schema !== schema || value.version !== 1 || value.type !== type || !['building', 'avatar'].includes(type)) {
    throw new Error('Choose a Common Market ' + type + ' design file.')
  }
  const asset = newAsset(type)
  for (const key of Object.keys(asset).slice(3)) {
    if (!Object.hasOwn(styles[key], value[key])) throw new Error('The design has an unsupported ' + key + '.')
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

export function drawAvatar(ctx, asset, x, y, { size = 1, step = 0, facing = 1, shade = false } = {}) {
  ctx.save()
  ctx.translate(Math.round(x), Math.round(y))
  ctx.scale(size * facing, size)
  const top = shade ? '#343d4a' : '#39434d'
  const color = accent[asset.accent]
  const face = skin[asset.skin]
  const p = (x, y, w, h, color) => pixel(ctx, x, y, w, h, color)
  p(-7, -2, 14, 4, '#132b3355')
  p(-6, -9, 5, 7, top)
  p(1, -9, 5, 7, top)
  p(-6 - step, -3, 5, 3, '#28383b')
  p(1 + step, -3, 5, 3, '#253638')
  if (asset.outfit === 'cloak') p(-9, -19, 18, 12, top)
  p(-7, -20, 14, 12, color)
  p(-10, -18, 4, 8, color)
  p(6, -18, 4, 8, color)
  p(-9, -12, 3, 3, face)
  p(7, -12, 3, 3, face)
  p(-6, -17, 2, 5, '#f5e5cc74')
  p(4, -18, 3, 8, '#252f3f58')
  if (asset.outfit === 'apron') p(-5, -18, 10, 9, '#e6d5a5')
  if (asset.outfit === 'waistcoat') p(-2, -20, 4, 10, '#f2d9ab')
  p(-4, -21, 8, 9, top)
  p(-6, -31, 12, 11, face)
  p(-6, -26, 2, 6, '#354043')
  p(-3, -24, 2, 4, '#874d4d5e')
  p(0, -22, 5, 2, '#f4ccaa57')
  p(1, -26, 1, 2, '#263737')
  p(4, -25, 1, 2, '#263737')
  p(-5, -3, 4, 1, '#c0cec371')
  p(2, -3, 3, 1, '#c0cec371')
  p(5, -24, 2, 4, face)
  if (asset.hair === 'cap') {
    p(-7, -33, 13, 5, color)
    p(-7, -29, 16, 2, '#3e454c')
  } else {
    p(-6, -33, asset.hair === 'swept' ? 13 : 12, 4, '#433b43')
    p(-7, -31, 4, asset.hair === 'curls' ? 7 : 5, '#433b43')
    if (asset.hair === 'curls') p(5, -31, 3, 6, '#433b43')
  }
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
    drawAvatar(ctx, design, canvas.width / 2, canvas.height - 17, { size: canvas.width / 56, shade: night })
  }
}
