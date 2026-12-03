// A small vanilla port of the shadcn/ui recipes used across Agent Commons apps.
// Styles live in styles/market.css; icons come from Lucide through icons.js.
import { icons } from './icons.js'

const SVG = 'http://www.w3.org/2000/svg'

export const cx = (...parts) => parts.flat().filter(Boolean).join(' ')

function append(element, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false || child === true) continue
    element.append(child instanceof Node ? child : String(child))
  }
}

export function h(tag, attrs = {}, ...children) {
  const element = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === undefined || value === null || value === false) continue
    if (key === 'class') element.className = value
    else if (key === 'dataset') Object.assign(element.dataset, value)
    else if (key.startsWith('on') && typeof value === 'function') element.addEventListener(key.slice(2), value)
    else if (value === true) element.setAttribute(key, '')
    else element.setAttribute(key, value)
  }
  append(element, children)
  return element
}

export function icon(name, { size = 16, class: extra = '', stroke = 1.75 } = {}) {
  const svg = document.createElementNS(SVG, 'svg')
  const attrs = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': stroke, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
    class: cx('lucide lucide-' + name + ' shrink-0', extra) }
  for (const [key, value] of Object.entries(attrs)) svg.setAttribute(key, value)
  for (const [tag, values] of icons[name] ?? []) {
    const child = document.createElementNS(SVG, tag)
    for (const [key, value] of Object.entries(values)) child.setAttribute(key, value)
    svg.append(child)
  }
  return svg
}

/** Replaces `<i data-icon="name" data-size="16">` placeholders in static markup with Lucide icons. */
export function hydrateIcons(root = document) {
  for (const placeholder of root.querySelectorAll('i[data-icon]')) {
    placeholder.replaceWith(icon(placeholder.dataset.icon, { size: Number(placeholder.dataset.size) || 17 }))
  }
}

const variants = { primary: 'btn-primary', outline: 'btn-outline', ghost: 'btn-ghost', danger: 'btn-danger', link: 'btn-link', soft: 'btn-soft' }

/** Button with an optional leading icon. `onClick` may return a promise. */
export function Button({ label, icon: name, variant = 'outline', size = 'md', onClick, disabled, type = 'button',
  block, class: extra, tooltip, trailing, attrs = {} } = {}) {
  const element = h('button', { type, class: cx('btn', variants[variant], size === 'sm' && 'btn-sm', size === 'lg' && 'btn-lg',
    block && 'w-full', extra), disabled, 'data-tooltip': tooltip, ...attrs, onclick: onClick },
  name && icon(name, { size: size === 'sm' ? 14 : 16 }), label && h('span', { class: 'truncate' }, label),
  trailing && icon(trailing, { size: size === 'sm' ? 14 : 16, class: 'opacity-60' }))
  return element
}

/** Square icon-only button. The label is the tooltip and the accessible name. */
export function IconButton({ label, icon: name, onClick, variant = 'ghost', size = 'md', active, badge, dot, disabled,
  side = 'bottom', class: extra, attrs = {} } = {}) {
  const element = h('button', { type: 'button', class: cx('btn btn-icon', variants[variant], size === 'sm' && 'btn-sm',
    active && 'is-active', extra), 'aria-label': label, 'data-tooltip': label, 'data-tooltip-side': side,
  'aria-pressed': active === undefined ? undefined : String(Boolean(active)), disabled, ...attrs, onclick: onClick },
  icon(name, { size: size === 'sm' ? 15 : 17 }),
  badge ? h('span', { class: 'btn-count' }, String(badge)) : dot ? h('span', { class: 'btn-dot' }) : null)
  return element
}

const tones = { green: 'success', amber: 'warning', red: 'danger', blue: 'info', '': 'neutral' }
export function Badge(label, tone = 'neutral', { dot = true, icon: name } = {}) {
  const resolved = tones[tone] ?? tone
  return h('span', { class: cx('badge', 'badge-' + resolved, dot && !name && 'badge-dot') }, name && icon(name, { size: 12 }), label)
}

export function Kbd(text) { return h('kbd', { class: 'kbd' }, text) }

/**
 * Tabs. `items` are { value, label, icon, count, dot }. Segmented tabs follow
 * shadcn's TabsList; underline tabs follow the Common Business section tabs.
 */
export function Tabs({ items, value, onChange, label = 'Sections', variant = 'segmented', class: extra }) {
  const list = h('div', { role: 'tablist', 'aria-label': label, class: cx(variant === 'underline' ? 'tabs-underline' : 'tabs-list', extra) })
  for (const item of items.filter(Boolean)) {
    const selected = item.value === value
    list.append(h('button', { type: 'button', role: 'tab', class: 'tabs-trigger', 'aria-selected': String(selected),
      'data-state': selected ? 'active' : 'inactive', 'data-value': item.value, tabindex: selected ? '0' : '-1',
      onclick: () => onChange?.(item.value) },
    item.icon && icon(item.icon, { size: 15 }), h('span', { class: 'truncate' }, item.label),
    item.count !== undefined && item.count !== null && h('span', { class: 'tabs-count' }, String(item.count)),
    item.dot && h('span', { class: 'tabs-dot', 'aria-label': item.dot === true ? undefined : item.dot })))
  }
  list.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const tabs = [...list.querySelectorAll('[role=tab]')]
    const index = tabs.indexOf(document.activeElement)
    if (index < 0) return
    event.preventDefault()
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
      : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
    tabs[next].focus()
    tabs[next].click()
  })
  return list
}

/* ---------- Tooltips: one shared element for every [data-tooltip] ---------- */
let tip
let tipTimer
let tipTarget
function placeFloating(element, anchor, side = 'bottom', align = 'center', gap = 6) {
  const rect = anchor.getBoundingClientRect()
  const box = element.getBoundingClientRect()
  const width = innerWidth
  const height = innerHeight
  let top
  let left
  if (side === 'top' || side === 'bottom') {
    top = side === 'top' ? rect.top - box.height - gap : rect.bottom + gap
    if (side === 'bottom' && top + box.height > height - 8) top = rect.top - box.height - gap
    if (side === 'top' && top < 8) top = rect.bottom + gap
    left = align === 'start' ? rect.left : align === 'end' ? rect.right - box.width : rect.left + rect.width / 2 - box.width / 2
  } else {
    left = side === 'left' ? rect.left - box.width - gap : rect.right + gap
    if (side === 'right' && left + box.width > width - 8) left = rect.left - box.width - gap
    if (side === 'left' && left < 8) left = rect.right + gap
    top = rect.top + rect.height / 2 - box.height / 2
  }
  element.style.left = Math.round(Math.max(8, Math.min(left, width - box.width - 8))) + 'px'
  element.style.top = Math.round(Math.max(8, Math.min(top, height - box.height - 8))) + 'px'
}

function hideTip() {
  clearTimeout(tipTimer)
  tipTarget = null
  if (tip) tip.hidden = true
}

export function initTooltips() {
  tip = h('div', { class: 'tooltip', role: 'tooltip', hidden: true })
  document.body.append(tip)
  const show = target => {
    clearTimeout(tipTimer)
    tipTarget = target
    tipTimer = setTimeout(() => {
      if (tipTarget !== target || !target.isConnected) return
      const text = target.getAttribute('data-tooltip')
      if (!text) return
      tip.textContent = text
      tip.hidden = false
      placeFloating(tip, target, target.getAttribute('data-tooltip-side') || 'bottom')
    }, tip.hidden ? 280 : 0)
  }
  document.addEventListener('pointerover', event => {
    if (event.pointerType === 'touch') return
    const target = event.target.closest?.('[data-tooltip]')
    if (target && target !== tipTarget) show(target)
    else if (!target && tipTarget) hideTip()
  })
  document.addEventListener('focusin', event => {
    const target = event.target.closest?.('[data-tooltip]')
    if (target && target.matches(':focus-visible')) show(target)
    else hideTip()
  })
  for (const type of ['pointerdown', 'scroll', 'focusout']) document.addEventListener(type, hideTip, true)
  document.addEventListener('keydown', event => { if (event.key === 'Escape') hideTip() })
}

/* ---------- Dropdown menus ---------- */
let openMenu = null
export function closeMenus() {
  if (!openMenu) return
  const { element, trigger, cleanup } = openMenu
  openMenu = null
  cleanup()
  element.remove()
  trigger.setAttribute('aria-expanded', 'false')
}

/**
 * Opens a menu under `trigger`. `items` are { label, icon, onSelect, danger, disabled, hint } or 'separator'
 * or { heading }. Falsy items are skipped, so callers can list conditional actions inline.
 */
export function showMenu(trigger, items, { label = 'Actions', align = 'end', onError } = {}) {
  if (openMenu?.trigger === trigger) { closeMenus(); return }
  closeMenus()
  hideTip()
  const visible = items.filter(Boolean)
  const element = h('div', { class: 'menu', role: 'menu', 'aria-label': label })
  for (const item of visible) {
    if (item === 'separator') { element.append(h('div', { class: 'menu-separator', role: 'separator' })); continue }
    if (item.heading) { element.append(h('div', { class: 'menu-heading' }, item.heading)); continue }
    element.append(h('button', { type: 'button', role: 'menuitem', class: cx('menu-item', item.danger && 'is-danger'),
      disabled: item.disabled, tabindex: '-1', onclick: async () => {
        closeMenus()
        try { await item.onSelect?.() } catch (error) { onError?.(error) }
      } }, item.icon ? icon(item.icon, { size: 15 }) : h('span', { class: 'w-[15px]' }),
    h('span', { class: 'flex-1 truncate' }, item.label), item.hint && h('span', { class: 'menu-hint' }, item.hint)))
  }
  document.body.append(element)
  placeFloating(element, trigger, 'bottom', align, 6)
  const entries = () => [...element.querySelectorAll('[role=menuitem]:not(:disabled)')]
  entries()[0]?.focus({ preventScroll: true })
  const onKey = keyEvent => {
    const list = entries()
    const index = list.indexOf(document.activeElement)
    if (keyEvent.key === 'Escape') { keyEvent.preventDefault(); keyEvent.stopPropagation(); closeMenus(); trigger.focus() }
    else if (keyEvent.key === 'ArrowDown') { keyEvent.preventDefault(); list[(index + 1) % list.length]?.focus() }
    else if (keyEvent.key === 'ArrowUp') { keyEvent.preventDefault(); list[(index - 1 + list.length) % list.length]?.focus() }
    else if (keyEvent.key === 'Tab') closeMenus()
  }
  const onOutside = pointer => { if (!element.contains(pointer.target) && !trigger.contains(pointer.target)) closeMenus() }
  const onMove = () => closeMenus()
  document.addEventListener('keydown', onKey, true)
  document.addEventListener('pointerdown', onOutside, true)
  addEventListener('resize', onMove)
  openMenu = { element, trigger, cleanup() {
    document.removeEventListener('keydown', onKey, true)
    document.removeEventListener('pointerdown', onOutside, true)
    removeEventListener('resize', onMove)
  } }
  trigger.setAttribute('aria-expanded', 'true')
}

/** An icon button that opens a menu. A menu without any actions hides its trigger. */
export function Menu({ items, label = 'More actions', icon: name = 'ellipsis', variant = 'ghost', size = 'md', align = 'end',
  trigger, onError } = {}) {
  const button = trigger ?? IconButton({ label, icon: name, variant, size })
  button.setAttribute('aria-haspopup', 'menu')
  button.setAttribute('aria-expanded', 'false')
  if (!items.filter(Boolean).some(item => item.onSelect)) { button.hidden = true; return button }
  button.addEventListener('click', event => {
    event.stopPropagation()
    showMenu(button, items, { label, align, onError })
  })
  return button
}

/* ---------- Popover panels (activity inbox, wallet) ---------- */
export function popover(anchor, content, { align = 'end', label, class: extra } = {}) {
  closeMenus()
  const element = h('div', { class: cx('popover', extra), role: 'dialog', 'aria-label': label })
  element.append(content)
  document.body.append(element)
  placeFloating(element, anchor, 'bottom', align, 8)
  const close = () => {
    element.remove()
    document.removeEventListener('pointerdown', outside, true)
    document.removeEventListener('keydown', key, true)
    anchor.setAttribute('aria-expanded', 'false')
  }
  const outside = event => { if (!element.contains(event.target) && !anchor.contains(event.target)) close() }
  const key = event => { if (event.key === 'Escape') { close(); anchor.focus() } }
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('keydown', key, true)
  anchor.setAttribute('aria-expanded', 'true')
  return { element, close }
}

export function Switch({ checked, label, onChange, disabled }) {
  const element = h('button', { type: 'button', role: 'switch', class: 'switch', 'aria-checked': String(Boolean(checked)),
    'aria-label': label, disabled, onclick: async () => {
      element.disabled = true
      try { await onChange?.(!checked) } finally { element.disabled = false }
    } }, h('span', { class: 'switch-thumb' }))
  return element
}

export function initials(text = '') {
  const words = String(text).trim().split(/\s+/).filter(Boolean)
  return ((words[0]?.[0] ?? '?') + (words.length > 1 ? words.at(-1)[0] : words[0]?.[1] ?? '')).toUpperCase()
}

/** A rounded tile with an icon or initials, coloured by a stable hash of its key. */
const tileColors = ['#5b5bd6', '#9b5de5', '#1d9bb3', '#2f9e5b', '#e07a24', '#c2410c', '#be185d', '#0f766e']
export function tileColor(key = '') {
  return tileColors[Array.from(String(key)).reduce((sum, char) => sum + char.charCodeAt(0), 0) % tileColors.length]
}
export function Tile({ icon: name, label, color, size = 36, class: extra }) {
  const element = h('span', { class: cx('tile', extra), 'aria-hidden': 'true' },
    name ? icon(name, { size: Math.round(size * .47), stroke: 2 }) : h('span', {}, initials(label)))
  element.style.setProperty('--tile', color ?? tileColor(label ?? name))
  element.style.width = element.style.height = size + 'px'
  return element
}
