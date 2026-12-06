import { createWorld } from './world.js'
import { neighborhoodMessage, previewInvitation, residenceFor, worldRegions } from './neighborhood.js'
import { projectWorld } from './world-view.js'
import { collectiveInterests, interestOptions, interestSignature, normalizeInterests, normalizeProfileName } from './interests.js'
import { presenceMessage } from './presence.js'
import { recommendationMessage } from './recommendations.js'
import { createLiveConnection } from './live.js'
import { createCommunityWorkspace } from './communities.js'
import { createDeskUI } from './agent-desk.js'
import { createPurchases } from './purchases.js'
import { createFunding } from './funding.js'
import { createOnboarding } from './onboarding.js'
import { areas, areaFor, areaForPlot } from './areas.js'
import { sessionMessage } from './session.js'
import { landscapes } from './buildings.js'
import { avatarPresets, drawAvatar, generateAsset, newAsset, parseAsset, renderAsset, roles, styles } from './assets.js'
import { Badge, Button, IconButton, Menu, Switch, Tabs, Tile, closeMenus, cx, h, hydrateIcons, icon, initTooltips, popover, showMenu, tileColor } from './ui.js'

hydrateIcons()
initTooltips()

const $ = selector => document.querySelector(selector)
const node = h
// The workspace tab bar is created on first render, which runs before the end of this module is evaluated.
let workspaceTabs
let launcherDesign
const activitySeen = { key: null }
const dialog = $('#dialog')
const panel = $('#content')
const provider = window.ethereum
const zeroAddress = '0x' + '0'.repeat(40)
const labels = ['Unopened', 'Joining', 'Bidding', 'Settled', 'Expired']
const tabs = ['home', 'discover', 'collectives', 'market', 'forum']
const arrival = new URL(location.href)
const initialTab = arrival.searchParams.has('orgInvite') ? 'market' : arrival.searchParams.get('tab')
const visitorInvitation = arrival.searchParams.has('invite') ? null : previewInvitation(arrival)
let guestSeed = crypto.randomUUID()
let firstTownVisit = true
try {
  const previousVisit = localStorage.getItem('common-market-guest')
  firstTownVisit = !previousVisit
  guestSeed = previousVisit || guestSeed
  localStorage.setItem('common-market-guest', guestSeed)
} catch { /* The current visit can use its own seed. */ }
const state = {
  config: null,
  selected: new URL(location.href).searchParams.get('collective'),
  district: arrival.searchParams.get('area'),
  escrow: arrival.searchParams.get('mode') === 'escrow'
    || (!arrival.searchParams.has('mode') && !arrival.searchParams.has('room') && initialTab === 'collectives' && arrival.searchParams.has('collective')),
  session: null,
  market: null,
  wallet: null,
  affiliations: null,
  land: {},
  invitation: arrival.searchParams.get('invite'),
  invitePreview: visitorInvitation,
  invitePlot: null,
  tab: (arrival.searchParams.has('invite') || visitorInvitation) ? 'home' : tabs.includes(initialTab) ? initialTab : 'home',
  marketMode: arrival.searchParams.has('orgInvite') ? 'organizations'
    : ['purchases', 'organizations'].includes(arrival.searchParams.get('market')) ? arrival.searchParams.get('market') : 'suppliers',
  history: null,
  live: false,
  busy: false
}
let refreshGeneration = 0
let readingMarket = false
let affiliationGeneration = 0
let landGeneration = 0
let historyGeneration = 0
let playback = 0
let personalAgent = null
let linkedAccount = null
let commonsAccountLoad
let commonsAgentRestore
let currentView
let externalAgent = null
let shared = { key: null, agents: [], members: [] }
let sharedRequest
let sharedRegistration
let agentSharing
let worldAgentName = ''
let serviceProducts = []
let commerceActivity = []
let districtForum = { area: null, posts: [] }
let districtForumRequest
let districtBuying = { key: null, buys: [] }
let districtBuyingRequest
let bargainFeed = { key: null, sessions: [] }
let bargainFeedRequest
let selectedBargain = /^[a-f0-9]{32}$/.test(arrival.searchParams.get('session') ?? '') ? arrival.searchParams.get('session') : null
let replayLine
let purchaseView = { data: null, drafts: [], loading: false, error: null }
let purchaseFocus
let organizationsState = { mine: [], public: [] }
let organizationsWallet
let organizationInvitation = arrival.searchParams.get('orgInvite')
const seenOffers = new Map()
const funding = createFunding({ api, node, button, field, select: choice, modal, inlineForm, notify, provider, switchChain,
  dialog, onConnect: connectPersonalAgent })
const purchases = createPurchases({ api, node, button, field, modal, actions, card, notify, formDialog, inlineForm, select: choice,
  iconButton, menu, callout, section, empty, badge, rows, lead,
  hasAccount: () => Boolean(linkedAccount?.verified), onConnect: connectPersonalAgent, connectExternal: connectExternalCommerce,
  onMotion: move => world.journey(move), closeDialog: () => dialog.close(), onBuying: openPurchases, onReference: openDeskReference, onFunding: openAgentFunding })
const agentDesk = createDeskUI({ api, node, button, iconButton, menu, field, actions, notify, formDialog, empty,
  currentAgent: () => personalAgent, hasAccount: () => Boolean(linkedAccount?.verified), onAccess: personalAgentAccess, onFunding: openAgentFunding,
  onTasks: personalAgentTasks, onCheckIn: checkInCard, proposalCard: purchases.proposalCard, inlineOrder: purchases.inlineOrder,
  onAutomation: (id, suggestion) => linkedAccount?.verified ? backgroundAgentCard(id, suggestion) : button('Connect your account', connectPersonalAgent),
  onBuyingPlan: configureCollectiveBuying,
  onSetup: agentSetupView, signWallet: signInToMarket,
  host: $('#agent-desk-panel'), toggles: [$('#agent-launcher')],
  avatar: () => avatarThumbnail(assetDesigns.avatars.personal ?? newAsset('avatar', 'personal')),
  onPresence: (agent, location) => world.agentPresence(agent, location),
  onStep: step => world.agentStep(step), onLayout: deskLayout, onReference: openDeskReference,
  onBuyingDraft(agent) {
    if (guide.buyingAgent !== agent) { saveGuide({ buyingAgent: agent }); render() }
  },
  worldContext() {
    const collective = activeWorldCollective()?.id
    const channel = collective && communityWorkspace.state.pane === 'conversation' ? communityWorkspace.state.channel
      : state.tab === 'forum' && state.forumPane === 'discussion' ? 'district' : undefined
    return { area: currentView?.area.id, collective, channel }
  },
  closeDialog: () => dialog.close() })
const directory = { mode: 'suggested', query: '', draft: '', key: null, people: [], loading: false, error: null }
let community = { key: null, items: [], loading: false }
const localTransactions = new Set()
const liveConnection = createLiveConnection({
  onConnection(connected) {
    state.live = connected
    showConnection()
    if (connected) queueSync('reconnect')
  },
  onEvent(room, type) {
    if (room === 'neighborhood' && type === 'land') queueSync('land')
    if (room === 'neighborhood' && type === 'agents') queueSync('agents')
    if (room === 'neighborhood' && type === 'bargains') queueSync('buying-activity')
    if (room === 'neighborhood' && type === 'forum') {
      queueSync('agents')
      if (state.tab === 'forum') queueSync('district-forum')
    }
    if (room === 'commerce' && type === 'agent') queueSync('commerce')
    if (same(room, state.selected) && ['market', 'chain'].includes(type)) queueSync(type)
    if (type === 'community' && !state.escrow && state.tab === 'collectives' && room === 'c-' + communityWorkspace.state.id) {
      void communityWorkspace.load()
      queueSync('agents')
    }
  }
})
try {
  const saved = JSON.parse(localStorage.getItem('common-market-external-agent') || 'null')
  if (saved && /^0x[0-9a-f]{40}$/i.test(saved.wallet)) externalAgent = saved
} catch { /* An external agent can be configured later. */ }
const commonsSite = 'https://www.agentcommons.io'
const guide = { hidden: false, practised: false, buyingAgent: null }
try {
  const saved = JSON.parse(localStorage.getItem('common-market-guide') || '{}')
  guide.hidden = saved.hidden === true
  guide.practised = saved.practised === true
  if (typeof saved.buyingAgent === 'string') guide.buyingAgent = saved.buyingAgent
} catch { /* A new visitor can start without storage. */ }
const catalog = $('#catalog')
const collectivePanel = $('#collective-panel')
const collectiveContent = $('#collective-panel-content')
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })
const price = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const units = () => state.config?.chain.unit || ''
const count = value => number.format(BigInt(value || 0))
const cost = ticks => price.format(Number(ticks) / 100) + ' ' + units()
const coins = wei => new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 }).format(Number(wei || 0) / 1e18) + ' ' + units()
const usdc = amount => new Intl.NumberFormat(undefined, { maximumFractionDigits: 6, minimumFractionDigits: 2 }).format(amount / 1e6) + ' USDC'
const short = value => value ? value.slice(0, 6) + '…' + value.slice(-4) : '—'
const same = (first, second) => Boolean(first && second && first.toLowerCase() === second.toLowerCase())
const positive = value => BigInt(value || 0) > 0n


// Older call sites pass a space separated tone; newer ones pass Button options.
function buttonOptions(tone) {
  if (typeof tone === 'object' && tone) return tone
  const tones = String(tone).split(/\s+/)
  const variant = tones.includes('primary') ? 'primary' : tones.includes('warn') ? 'danger'
    : tones.some(value => ['source-link', 'desk-reference', 'link'].includes(value)) ? 'link' : tones.includes('ghost') ? 'ghost'
      : tones.includes('soft') ? 'soft' : 'outline'
  return { variant, block: tones.includes('wide'), size: tones.includes('sm') || variant === 'link' ? 'sm' : 'md' }
}

/** A button whose action may be async: it stays disabled until the action settles. */
function button(label, action, tone = '', disabled = false) {
  const element = Button({ label, ...buttonOptions(tone), disabled, onClick: async () => {
    if (element.getAttribute('aria-busy') === 'true') return
    element.setAttribute('aria-busy', 'true')
    element.disabled = true
    try { await task(action) } finally {
      element.removeAttribute('aria-busy')
      element.disabled = disabled
    }
  } })
  return element
}

function iconButton(label, name, action, options = {}) {
  return IconButton({ label, icon: name, ...options, onClick: () => void task(action) })
}

/** A "more" menu. Items are { label, icon, onSelect, danger } with falsy entries skipped. */
function menu(items, options = {}) {
  return Menu({ items, onError: error => notify(error.message || 'The action could not be completed.', true), ...options })
}

function title(heading, caption, ...headActions) {
  const extras = headActions.flat().filter(Boolean)
  return node('header', { class: 'page-head' }, node('div', {}, node('h1', {}, heading), caption && node('p', {}, caption)),
    extras.length > 0 && node('div', { class: 'head-actions' }, extras))
}

function section(heading, caption, ...end) {
  const trailing = [caption instanceof Node ? caption : null, ...end].filter(Boolean)
  return node('div', { class: 'section-head' },
    node('h2', {}, heading, caption && !(caption instanceof Node) && node('small', {}, caption)), trailing)
}

function card(heading, copy, content, tone = '') {
  return node('section', { class: cx('card', tone === 'alert' && 'is-alert', tone) }, heading && node('h3', {}, heading),
    copy && node('p', {}, copy), content)
}

function callout(heading, copy, content, { icon: name = 'info', tone = '' } = {}) {
  return node('div', { class: cx('callout', tone === 'brand' && 'is-brand') }, icon(name, { size: 16 }),
    node('div', {}, heading && node('strong', {}, heading), copy && node('p', {}, copy), content))
}

function lead(label, name, key = label) {
  return Tile({ icon: name, label, color: tileColor(key), size: 32 })
}

function row(heading, sub, end, action, leading) {
  const tail = end === '↗' || end === undefined || end === null ? null : typeof end === 'string' ? node('span', {}, end) : end
  return node('button', { class: 'row', type: 'button', onclick: () => void task(action) }, leading,
    node('span', { class: 'row-main' }, node('strong', {}, heading), sub && node('small', {}, sub)),
    node('span', { class: 'row-end' }, tail, icon('chevron-right', { size: 16 })))
}

function rows(items, framed = true) {
  return node('div', { class: framed ? 'list' : 'rows' }, items)
}

function badge(label, color = '') {
  return Badge(label, color)
}

function actions(...children) {
  return node('div', { class: 'btn-group' }, children)
}

function metrics(values) {
  return node('div', { class: 'stat-grid' }, values.map(([label, value]) =>
    node('div', { class: 'stat' }, node('b', { title: String(value) }, value), node('span', {}, label))))
}

function list(values) {
  return node('dl', { class: 'dl' }, values.flatMap(([label, value]) => [node('dt', {}, label), node('dd', {}, value)]))
}

function backLink(label, action) {
  return node('button', { class: 'back-link', type: 'button', onclick: () => void task(action) }, icon('chevron-left', { size: 16 }), label)
}

function empty(message) {
  return node('p', { class: 'empty' }, message)
}

async function api(path, { body, token, signal } = {}) {
  const request = {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: 'Bearer ' + token } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal
  }
  for (let attempt = 0; ; attempt++) {
    const response = await fetch('/api' + path, request)
    const result = await response.json().catch(() => ({}))
    if (response.ok) return result
    // An edge throttle rejects the request before the market can process it.
    if (response.status === 429 && !result?.error && attempt < 2 && !signal?.aborted) {
      await sleep(500 * 2 ** attempt + Math.random() * 250)
      continue
    }
    throw Object.assign(new Error(result?.error || 'The market is temporarily unavailable.'), { status: response.status })
  }
}

function notify(message, error = false, { action, tone } = {}) {
  const region = $('#toasts')
  const kind = error ? 'error' : tone ?? 'success'
  const toast = node('div', { class: cx('toast', 'is-' + kind) },
    icon(error ? 'circle-alert' : kind === 'info' ? 'info' : 'circle-check', { size: 16 }), node('p', {}, message),
    action && Button({ label: action.label, variant: 'ghost', size: 'sm', onClick: () => { dismiss(); void task(action.onClick) } }),
    IconButton({ label: 'Dismiss', icon: 'x', size: 'sm', onClick: () => dismiss() }))
  const dismiss = () => { clearTimeout(toast.timer); toast.remove() }
  toast.timer = setTimeout(dismiss, error ? 8000 : 5600)
  toast.addEventListener('pointerenter', () => clearTimeout(toast.timer))
  toast.addEventListener('pointerleave', () => { toast.timer = setTimeout(dismiss, 2600) })
  for (const old of [...region.children].slice(0, -2)) old.remove()
  region.append(toast)
}

async function task(action) {
  try { return await action() } catch (error) { notify(error.message || 'The action could not be completed.', true) }
}

function marketPath() {
  if (!state.selected) throw new Error('Select a collective first.')
  return '/markets/' + state.selected
}

function rememberView() {
  const url = new URL(location.href)
  url.searchParams.set('tab', state.tab)
  if (state.selected) url.searchParams.set('collective', state.selected)
  if (state.district && areaFor(state.district)) url.searchParams.set('area', state.district)
  else if (state.tab === 'forum' && selectedBargain && currentView?.area.id) url.searchParams.set('area', currentView.area.id)
  else url.searchParams.delete('area')
  if (state.tab === 'market' && state.marketMode !== 'suppliers') url.searchParams.set('market', state.marketMode)
  else url.searchParams.delete('market')
  if (state.tab === 'forum' && selectedBargain) url.searchParams.set('session', selectedBargain)
  else url.searchParams.delete('session')
  if (state.escrow) url.searchParams.set('mode', 'escrow')
  else if (state.tab === 'collectives') url.searchParams.set('mode', 'communities')
  else url.searchParams.delete('mode')
  history.replaceState(null, '', url)
}

function showConnection() {
  if (!state.config) return
  const network = $('#network')
  network.querySelector('span').textContent = state.config.chain.name
  network.dataset.state = state.live ? 'live' : 'online'
  network.dataset.tooltip = (state.live ? 'Live updates on' : 'Connected') + (state.market ? ' · Escrow ' + short(state.market.address) : '')
}

function configureLive() {
  const room = communityWorkspace.state.room
  liveConnection.configure(document.hidden ? null : state.config?.live ?? null,
    state.market?.liveAllowed === false ? null : state.selected,
    !state.escrow && state.tab === 'collectives' && room?.visibility === 'public' ? room.id : null)
}

async function selectTab(tab) {
  if (tab !== 'forum') stopBargainReplay()
  setWorkspaceVisible(true)
  state.tab = tab
  rememberView()
  panel.scrollTop = 0
  if (tab !== 'market') catalog.hidden = true
  render()
  if (tab === 'collectives' && !state.escrow) await communityWorkspace.load()
  if (tab === 'discover') await loadPeople(true)
  if (['home', 'forum'].includes(tab)) void loadDistrictBuying()
  if (tab === 'forum') await Promise.all([loadBargainSessions(), loadDistrictForum(), state.market && loadHistory()])
  if (tab === 'market' && state.marketMode === 'purchases') await loadPurchases()
  if (tab === 'market' && state.marketMode === 'organizations') await Promise.all([communityWorkspace.loadDirectory(), loadOrganizations()])
}

async function selectMarket(address) {
  state.escrow = true
  if (!same(address, state.selected)) {
    state.selected = address
    state.market = null
    state.history = null
    render()
    await refresh(false)
  }
  await selectTab('collectives')
}

function deskLayout(mode) {
  $('.workspace').dataset.view = mode
  world.insets()
}

function setWorkspaceVisible(visible) {
  const workspace = $('.workspace')
  if (workspace.classList.contains('map-only') === !visible) return
  workspace.classList.toggle('map-only', !visible)
  $('#workspace-toggle').hidden = visible
  world.insets()
}

async function openPurchases(reference = null) {
  purchaseFocus = reference
  state.marketMode = 'purchases'
  dialog.close()
  deskLayout('workspace')
  await selectTab('market')
  if (reference?.id) {
    const target = panel.querySelector('[data-purchase="' + CSS.escape(reference.id) + '"]')
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'nearest' })
    if (!target && !purchaseView.error) notify('This item is outside your recent purchases.', true)
  }
}

async function openCollectiveBuy(proposal) {
  if (!linkedAccount || !personalAgent) await restoreCommonsAgentOnce()
  if (!linkedAccount?.verified || !personalAgent) return connectPersonalAgent()
  if (!await signInToMarket()) return
  const snapshot = await api('/commerce/desk')
  const product = snapshot.products.find(item => item.id === proposal.service)
  if (!product) throw new Error('This service is unavailable in the catalog.')
  return purchases.newPurchase(snapshot, product, proposal)
}

async function loadPurchases() {
  if (purchaseView.loading) return
  const agent = personalAgent
  purchaseView = { ...purchaseView, loading: true, error: null }
  try {
    const [data, drafts] = await Promise.all([
      linkedAccount?.verified ? api('/commerce/desk') : Promise.resolve({ products: serviceProducts, wallets: [], mandates: [], orders: [] }),
      agent ? api('/agents/' + encodeURIComponent(agent.agent.id) + '/desk/drafts', { token: agent.token }) : []
    ])
    if (agent !== personalAgent) { purchaseView = { data: null, drafts: [], loading: false, error: null }; return }
    purchaseView = { data, drafts, loading: false, error: null }
  } catch (error) { purchaseView = { data: null, drafts: [], loading: false, error: error.message } }
  if (state.tab === 'market' && state.marketMode === 'purchases' && !panel.contains(document.activeElement?.closest('.proposal details'))) render()
}

async function openDeskReference(reference) {
  if (reference.kind === 'desk' && reference.id === 'funding') return openAgentFunding()
  if (reference.kind === 'desk') return agentDesk.open(reference.id)
  if (reference.kind === 'bargain') {
    const room = await api('/communities/' + encodeURIComponent(reference.id))
    deskLayout('workspace')
    if (room.viewer.role && room.viewer.role !== 'organization') return communityWorkspace.openDecisions(reference.id, reference.proposal)
    return communityWorkspace.open(reference.id)
  }
  if (reference.kind === 'district-forum') {
    if (state.invitation || state.invitePreview) leaveNeighborhoodVisit()
    state.district = reference.id
    state.forumPane = 'discussion'
    deskLayout('workspace')
    await selectTab('forum')
    if (reference.post) {
      const post = panel.querySelector('[data-district-post="' + CSS.escape(reference.post) + '"]')
      post?.focus({ preventScroll: true })
      post?.scrollIntoView({ block: 'nearest' })
    }
    return
  }
  if (reference.area && areaFor(reference.area)) {
    state.district = reference.area
    queueSync('land')
  }
  if (reference.kind === 'decisions') {
    deskLayout('workspace')
    return communityWorkspace.openDecisions(reference.id, reference.proposal)
  }
  if (reference.kind === 'organization' || reference.id === 'organizations') {
    deskLayout('workspace')
    state.marketMode = 'organizations'
    await selectTab('market')
    const profile = document.getElementById('organization-' + reference.id)
    if (profile?.tagName === 'DETAILS') profile.open = true
    profile?.scrollIntoView({ block: 'nearest' })
    profile?.focus({ preventScroll: true })
    return
  }
  if (reference.kind === 'world-map') {
    if (reference.id === 'open') return switchDistrict()
    if (reference.id === 'square' || currentView?.regions.some(region => region.id === reference.id)) {
      if (state.invitation || state.invitePreview) leaveNeighborhoodVisit()
      state.district = reference.id
      rememberView()
      render()
      world.center()
    }
    return
  }
  if (['room', 'discussion', 'partners', 'escrow', 'market-history'].includes(reference.kind)) {
    deskLayout('workspace')
    if (reference.kind === 'room') return communityWorkspace.open(reference.id, null, reference.organization ?? null)
    if (['discussion', 'partners'].includes(reference.kind)) {
      await communityWorkspace.openConversation(reference.id, reference.kind, reference.organization)
      if (reference.message) {
        const post = collectiveContent.querySelector('[data-message-id="' + CSS.escape(reference.message) + '"]')
        post?.scrollIntoView({ block: 'nearest' })
        post?.focus({ preventScroll: true })
      }
      return
    }
    await selectMarket(reference.id)
    if (reference.kind === 'escrow' && reference.quote) {
      const round = state.market?.round
      const offer = round && (!reference.round || String(round.id) === reference.round) && round.offers.find(item => item.id === reference.quote)
      if (offer) showOffer(offer)
      else notify('This bid belongs to a previous round. Its confirmation is in Market activity.')
    }
    if (reference.kind === 'market-history') await selectTab('forum')
    return
  }
  if (['proposal', 'mandate', 'order'].includes(reference.kind) || reference.id === 'buying') {
    return openPurchases(reference.id === 'buying' ? null : reference)
  }
  if (reference.kind === 'supplier') {
    deskLayout('workspace')
    state.marketMode = 'suppliers'
    await selectTab('market')
    const offer = $('#market-service-' + reference.id)
    offer?.scrollIntoView({ block: 'nearest' })
    offer?.focus({ preventScroll: true })
    return
  }
  if (reference.kind === 'place') {
    if (!world.reveal(reference.id)) { notify('That location is unavailable.', true); return }
    if (reference.id === 'inference' || reference.id === 'compute') {
      state.marketMode = 'suppliers'
      await selectTab('market')
      const offer = $('#market-service-' + reference.id)
      offer?.scrollIntoView({ block: 'nearest' })
      offer?.classList.add('is-highlight')
      setTimeout(() => offer?.classList.remove('is-highlight'), 2400)
    }
    return
  }
  if (reference.kind === 'dashboard' && tabs.includes(reference.id)) {
    deskLayout('workspace')
    if (reference.id === 'market') state.marketMode = 'suppliers'
    await selectTab(reference.id)
    panel.focus({ preventScroll: true })
  }
}

const world = createWorld({
  stage: $('#stage'), canvas: $('#terrain'), layer: $('#landmarks'), speechLayer: $('#world-speech'),
  openAgent: () => void task(() => agentDesk.open('chat')),
  openNeighbor: agent => void task(() => {
    if (agent.message?.audience === 'public') return openDeskReference({ kind: 'district-forum', id: currentView.area.id, post: agent.message.post })
    if (agent.message?.audience === 'collective' && activeWorldCollective()) return openDeskReference({ kind: 'discussion',
      id: activeWorldCollective().id, message: agent.message.id })
    return showNeighbor({ wallet: agent.wallet, label: agent.name })
  }),
  onArrival(_destination, following) {
    const home = currentView?.agentHome
    if (!following || !home?.claimed) return
    const district = areaForPlot(home)
    if (currentView.area.id === district && currentView.home?.plotId === home.plotId) return
    state.district = district
    if (neighborhoodPreferences().previewPlot) {
      try { localStorage.setItem(preferencesKey(), JSON.stringify({ ...neighborhoodPreferences(), previewPlot: null })) }
      catch { /* The agent still arrives at the owned plot. */ }
    }
    if (state.invitation || state.invitePreview) leaveNeighborhoodVisit()
    else render()
    rememberView()
    world.focus(currentView.agentHome)
  },
  select: openPlace,
  describe: describePlace
})

async function openPlace(place) {
  world.clearInspection()
  if (matchMedia('(max-width: 1120px)').matches) deskLayout('workspace')
  await task(async () => {
    if (place.tab === 'neighbor') { showNeighbor(place.person); return }
    if (place.tab === 'inviter-preview') { meetInviter(); return }
    if (place.tab === 'community') {
      await (place.key.startsWith('partner/') ? communityWorkspace.openPartnerDesk(place.communityId) : communityWorkspace.open(place.communityId))
      return
    }
    if (place.service) { await openDeskReference({ kind: 'supplier', id: place.service }); return }
    if (place.key === 'vault' && state.selected) { await selectMarket(state.selected); return }
    if (place.tab === 'collectives' && place.key.startsWith('0x')) await selectMarket(place.key)
    else {
      if (place.tab === 'market') state.marketMode = 'suppliers'
      await selectTab(place.tab)
    }
    if (place.tab === 'market' && place.key.startsWith('0x')) {
      const offer = state.market?.round?.offers.find(item => item.id === place.offerId)
      if (offer) showOffer(offer)
    }
  })
}

const joinLabels = { open: 'Open to join', approval: 'Approval required', invite: 'Invite only' }

function placeInfo(place) {
  const round = state.market?.round
  if (place.key === 'home') {
    return { icon: 'house', kicker: place.status ?? 'Your home', action: 'Open home',
      text: 'Your agent sets out from here and comes back with what it finds.',
      facts: currentView?.home ? [['Plot', plotLabel(currentView.home)]] : [] }
  }
  if (place.key === 'vault') {
    return { icon: 'landmark', kicker: 'Escrow', action: 'View escrow', text: 'Holds funded commitments until a round settles or expires.',
      facts: round ? [['Collective', state.market.title], ['In escrow', coins(round.escrowed)], ['Funded wallets', count(round.fundedMembers)]] : [] }
  }
  if (place.key === 'forum') {
    return { icon: 'messages-square', kicker: 'Bargaining sessions', action: 'Open sessions',
      text: 'Watch the agents work or replay the offers, decisions and payments from an earlier buy.' }
  }
  if (place.key === 'market') {
    const lowest = round?.offers.length ? cost(Math.min(...round.offers.map(offer => Number(offer.price)))) : null
    return { icon: 'store', kicker: 'Supplier quarter', action: 'Browse suppliers',
      text: 'Suppliers publish services and signed bids that collectives can accept.',
      facts: [['Services', count(serviceProducts.length)], ...(round ? [['Signed bids', count(round.offers.length)]] : []),
        ...(lowest ? [['Lowest bid', lowest]] : [])] }
  }
  if (place.service) {
    const product = serviceProducts.find(item => item.id === place.service)
    return { icon: place.service === 'compute' ? 'cpu' : 'sparkles', kicker: 'Service · per ' + (product?.unit ?? place.status), action: 'View offer',
      text: product?.about ?? 'Buy directly or join a group buy through your agent.',
      facts: product ? [['List price', usdc(product.listPrice) + ' per ' + product.unit]] : [] }
  }
  if (place.tab === 'community' && place.key.startsWith('partner/')) {
    return { icon: 'store', kicker: 'Collective partner', action: 'Open partner desk', text: 'An approved partner with a storefront in this district.' }
  }
  if (place.tab === 'community') {
    const room = [...(communityWorkspace.state.directory?.joined ?? []), ...(communityWorkspace.state.directory?.public ?? [])]
      .find(item => item.id === place.communityId)
    return { icon: 'landmark', kicker: 'Collective hall', action: 'Open collective', text: room?.about,
      facts: room ? [['District', areaFor(room.area).label], ['Joining', joinLabels[room.joinPolicy] ?? 'Public']] : [] }
  }
  if (place.tab === 'neighbor') {
    const topics = place.person?.interests ?? place.person?.topics
    return { icon: 'house', kicker: place.person?.reason ?? 'Neighbor', action: 'View profile',
      facts: topics?.length ? [['Interests', topics.slice(0, 3).join(', ')]] : [] }
  }
  if (place.tab === 'inviter-preview') {
    return { icon: 'house-plus', kicker: place.status, action: 'Meet your inviter', text: 'The person who invited you lives here.' }
  }
  return { icon: 'map-pin', kicker: place.status, action: 'Open' }
}

function describePlace(place, close) {
  const info = placeInfo(place)
  return node('div', {},
    node('header', {}, Tile({ icon: info.icon, label: place.label, color: place.color ?? tileColor(place.key), size: 36 }),
      node('div', {}, node('h3', {}, place.label), info.kicker && node('small', {}, info.kicker)),
      IconButton({ label: 'Close', icon: 'x', size: 'sm', onClick: close })),
    info.text && node('p', { class: 'place-text' }, info.text),
    info.facts?.length > 0 && list(info.facts),
    node('div', { class: 'btn-group' },
      Button({ label: info.action, variant: 'primary', size: 'sm', trailing: 'arrow-right', onClick: () => void openPlace(place) })))
}

const communityWorkspace = createCommunityWorkspace({ node, title, section, card, row, rows, lead, actions, button, iconButton, menu, callout,
  badge, field, choice, formDialog, empty, Tabs, Tile, tileColor, icon, api, render, short, signIn: signInToMarket, viewEscrow: selectMarket, deployEscrow: deployCommunityEscrow, draftOrganizationOffer,
  onReference: openDeskReference, findPeople: () => task(openDiscovery),
  async enableSupplier(market, wallet) {
    await selectMarket(market)
    if (!same(state.wallet, state.market?.coordinator)) throw new Error('Connect the escrow coordinator wallet.')
    formDialog('Manage supplier access', [node('p', {}, 'Allow ' + short(wallet) + ' to submit a bid for this collective.'),
      field('Allow supplier bids', 'allowed', { type: 'checkbox', checked: true })], 'Sign supplier permission', data =>
      transact('setSupplier', { supplier: wallet, allowed: data.has('allowed') }))
  },
  visit(area) {
    if (currentView?.inviterPlot || state.invitation || state.invitePreview) leaveNeighborhoodVisit()
    state.district = area
    return selectTab('home')
  },
  async visitHome(member) {
    const home = state.land.homes?.find(record => same(record.wallet, member.wallet))
    if (!home) throw new Error('This home is no longer published.')
    if (state.invitation || state.invitePreview) leaveNeighborhoodVisit()
    state.district = areaForPlot(residenceFor(home.plotId))
    deskLayout('world')
    await selectTab('home')
    world.inspect(same(member.wallet, state.wallet ?? state.session) ? 'home' : 'neighbor/' + member.wallet)
  },
  sharedMembers: () => shared.key === sharedScope()?.key ? shared.members : [],
  joinBuy: proposal => openCollectiveBuy(proposal),
  shareInvitation: invitationDialog, invitationFields, invitationValues, notify, district: () => currentView?.area.id ?? 'east',
  homeDistrict: () => currentView?.agentHome.claimed ? areaForPlot(currentView.agentHome) : null,
  regionOptions: () => currentView?.regions ?? worldRegions([]), activate() {
    setWorkspaceVisible(true)
    state.escrow = false
    state.tab = 'collectives'
    panel.scrollTop = 0
    catalog.hidden = true
    rememberView()
    render()
  }
}, { id: arrival.searchParams.get('room'), access: arrival.searchParams.get('access'), organization: arrival.searchParams.get('organization'),
  pane: arrival.searchParams.get('pane'), channel: arrival.searchParams.get('channel') })

const onboarding = createOnboarding({
  node, button, choice, inlineForm, modal, api, commonsLink, beginAgentSignIn, organizationFields, serviceFields,
  createOrganization, saveService: saveOrganizationService,
  close: () => dialog.close(), isOpen: contents => dialog.open && dialog.contains(contents), refresh: render,
  context: () => ({
    wallet: state.session, walletConnected: Boolean(state.wallet), canSign: Boolean(provider), canConnectAgent: state.config?.commonsSignIn,
    interests: neighborhoodPreferences().interests, agent: personalAgent?.agent, account: linkedAccount,
    area: currentView?.area.id, memberships: communityWorkspace.state.directory?.joined ?? [],
    invitation: !communityWorkspace.state.organization && communityWorkspace.state.access && communityWorkspace.state.id
      ? { id: communityWorkspace.state.id, access: communityWorkspace.state.access } : null,
    organizations: organizationsWallet === state.session ? organizationsState.mine : null
  }),
  signIn: () => signInToMarket({ keepForm: true }),
  interestsFields, saveInterests,
  selectAgent: (agents, id) => usePersonalAgent(null, agents, id, { fromSetup: true }),
  directory: communityWorkspace.loadDirectory,
  joinFields: () => communityWorkspace.personalJoinFields(appearance.name),
  joinCollective: communityWorkspace.joinPersonal,
  browseCollectives: () => communityWorkspace.open(null),
  browseBuys: room => {
    if (room) state.district = room.area
    state.forumPane = 'bargaining'
    selectedBargain = null
    return selectTab('forum')
  },
  authorizeBuy: room => configureCollectiveBuying(encodeURIComponent(personalAgent.agent.id), { collective: room.id }),
  fundAgent: () => openAgentFunding(),
  organizations: loadOrganizations,
  openSupplier: async org => {
    state.marketMode = 'organizations'
    await selectTab('market')
    if (org) findPartnerCollective(organizationsState.mine.find(item => item.id === org.id) ?? org)
  }
})

function preferencesKey(wallet = state.wallet ?? state.session) {
  return 'common-market-neighborhood:' + (wallet?.toLowerCase() || 'visitor')
}

function neighborhoodPreferences(wallet = state.wallet ?? state.session) {
  try {
    const saved = JSON.parse(localStorage.getItem(preferencesKey(wallet)) || '{}')
    const follows = Array.isArray(saved.follows)
      ? saved.follows.filter(value => /^0x[0-9a-f]{40}$/.test(value)).slice(0, 20)
      : []
    const peopleFollowed = Array.isArray(saved.peopleFollowed)
      ? saved.peopleFollowed.filter(value => /^0x[0-9a-f]{40}$/.test(value)).slice(0, 32) : []
    return { follows, peopleFollowed, interests: normalizeInterests(saved.interests ?? []),
      previewPlot: typeof saved.previewPlot === 'string' ? saved.previewPlot : null }
  } catch {
    return { interests: [], follows: [], peopleFollowed: [], previewPlot: null }
  }
}

function saveNeighborhood(preferences) {
  localStorage.setItem(preferencesKey(), JSON.stringify(preferences))
  render()
  void loadCommunity()
  if (state.tab === 'discover') void loadPeople()
}

function followCollective(address) {
  const key = address.toLowerCase()
  const preferences = neighborhoodPreferences()
  preferences.follows = preferences.follows.includes(key)
    ? preferences.follows.filter(item => item !== key) : [...preferences.follows, key]
  saveNeighborhood(preferences)
}

function toggleNeighbor(wallet) {
  const preferences = neighborhoodPreferences()
  const address = wallet.toLowerCase()
  const known = preferences.peopleFollowed
  if (!known.includes(address) && known.length >= 32) throw new Error('You can follow up to 32 people. Unfollow someone to make room.')
  preferences.peopleFollowed = known.includes(address) ? known.filter(item => item !== address) : [...known, address]
  saveNeighborhood(preferences)
}

function showNeighbor(person) {
  const following = neighborhoodPreferences().peopleFollowed.includes(person.wallet.toLowerCase())
  const home = state.land.homes?.find(record => same(record.wallet, person.wallet))
  const topics = person.interests ?? person.topics
  const name = person.name || person.label || home?.label || short(person.wallet)
  const canNominate = person.published && !same(state.wallet, person.wallet) && state.market?.recommendations?.nominationKinds.includes('person')
  modal(name, node('div', { class: 'form' },
    node('div', { class: 'profile-card' }, Tile({ label: name, color: tileColor(person.wallet), size: 44 }),
      node('div', {}, node('strong', {}, name), node('small', {}, person.reason || short(person.wallet)))),
    list([['Wallet', short(person.wallet)], ...(topics?.length ? [['Public interests', topics.join(', ')]] : [])]),
    node('div', { class: 'btn-group' },
      button(following ? 'Following' : 'Follow', () => {
        toggleNeighbor(person.wallet)
        showNeighbor(person)
      }, { variant: following ? 'outline' : 'primary', icon: following ? 'check' : 'user-plus' }),
      person.plot && button('Find on map', () => { dialog.close(); world.focus(person.plot) }, { variant: 'outline', icon: 'map-pin' }),
      canNominate && menu([{ label: 'Nominate in ' + state.market.title, icon: 'award',
        onSelect: () => nominateRecommendation(state.market, 'person', person) }]))
  ))
}

function plotLabel(plot) {
  if (plot.plotId === 'square') return 'Town square'
  const area = plot.x < 900 ? 'West' : 'East'
  return area + (plot.y < 520 ? ' lane' : ' market road') + ' · Plot ' + plot.plotId.split('-').at(-1)
    + (plot.region ? ' · ' + areaFor(plot.region).label : '')
}

function switchDistrict() {
  function visit(id) {
    if (currentView?.inviterPlot || state.invitation || state.invitePreview) leaveNeighborhoodVisit()
    if (id !== currentView?.area.id) selectedBargain = null
    state.district = id
    dialog.close()
    rememberView()
    render()
    world.center()
  }
  const districts = currentView?.regions ?? worldRegions([])
  const items = new Map(districts.map(region => [region.id, region]))
  const regionTile = id => {
    const area = areaFor(id)
    const region = items.get(id)
    const remaining = region ? Math.max(0, region.capacity - region.occupied) : null
    return node('button', { class: 'region-tile', type: 'button', 'aria-current': currentView?.area.id === id ? 'location' : undefined,
      onclick: () => visit(id) }, Tile({ icon: id === 'square' ? 'landmark' : 'trees', label: area.label, color: tileColor(id), size: 32 }),
    node('span', {}, node('strong', {}, area.label),
      node('small', {}, remaining === null ? 'Market, forum and vault' : remaining + ' home plots available')))
  }
  modal('World map', node('div', { class: 'form' },
    node('p', {}, 'Each district has its own homes, collective halls and partner storefronts.'),
    node('div', { class: 'region-grid' }, regionTile('west'), regionTile('square'), regionTile('east'),
      districts.filter(region => !Object.hasOwn(areas, region.id)).map(region => regionTile(region.id))),
    button('Back to my neighborhood', () => visit(null), { variant: 'outline', icon: 'house', block: true })))
}

function meetInviter() {
  const record = currentView?.people.find(person => person.host)
  if (record) { showNeighbor(record); return }
  const place = currentView?.landmarks.find(item => item.key === 'inviter-preview')
  if (place) modal(place.label, node('div', { class: 'form' }, node('p', {}, 'Your inviter’s home preview · ' + plotLabel(place)),
    button('Find on map', () => { dialog.close(); world.focus(place) }, { variant: 'primary', icon: 'map-pin' })))
}

function leaveNeighborhoodVisit() {
  state.invitation = null
  state.invitePreview = null
  state.invitePlot = null
  landGeneration++
  state.land = { ...state.land, invitation: null }
  const url = new URL(location.href)
  for (const key of ['invite', 'near', 'host']) url.searchParams.delete(key)
  history.replaceState(null, '', url)
  render()
}

function choosePlot() {
  const options = currentView?.plotOptions ?? []
  if (!options.length) throw new Error('All open plots have been claimed.')
  const field = choice('Available plot', 'plot', options.map((plot, index) => [plot.plotId,
    plotLabel(plot) + (index === 0 && currentView.inviterPlot ? ' · Nearest by road' : '')]),
  currentView.home?.plotId ?? options[0].plotId)
  const selected = () => field.querySelector('select').value
  const description = currentView.inviterPlot
    ? 'The first plot is closest to your inviter by road.'
    : 'The first plot is closest to the people and collectives you’re connected to.'
  modal('Choose a home plot', node('div', { class: 'form' }, node('p', {}, description), field,
    node('div', { class: 'form-actions' }, button('Preview on map', () => {
      if (currentView.inviterPlot) { state.invitePlot = selected(); render() }
      else saveNeighborhood({ ...neighborhoodPreferences(), previewPlot: selected() })
      dialog.close()
      world.inspect('home')
    }, { variant: 'outline', icon: 'eye' }), button(state.land.owned ? 'Move and publish' : 'Claim this plot', async () => {
      const plot = selected()
      if (!state.wallet) await connectWallet()
      if (state.wallet) await publishHome(plot, Boolean(currentView.inviterPlot))
    }, 'primary'))
  ))
}

async function publishHome(plot, visit = false) {
  const wallet = state.wallet
  if (!wallet) throw new Error('Connect your wallet to publish a home.')
  const signedAt = Date.now()
  const currentHome = currentView?.landmarks.find(place => place.key === 'home')
  const label = plot ? appearance.name.trim().slice(0, 24) : ''
  const selectedDesign = assetDesigns.building ?? currentHome?.design
  const design = plot && selectedDesign ? parseAsset(selectedDesign, 'building') : null
  const invite = plot && visit && state.land.invitation ? state.invitation : null
  const request = { wallet, signedAt, plot, invite, label, design }
  const message = neighborhoodMessage({ ...request, action: 'place', chain: state.config.chain.id })
  const signature = await signMessage(wallet, message)
  const saved = await api('/world/neighborhood/home', { body: { ...request, signature } })
  if (!same(wallet, state.wallet)) { notify('Home updated for ' + short(wallet) + '.'); return }
  landGeneration++
  state.land = { ...saved, invitation: state.land.invitation }
  if (invite) leaveNeighborhoodVisit()
  if (state.invitePreview && visit) state.invitePlot = plot
  saveNeighborhood({ ...neighborhoodPreferences(), previewPlot: null })
  if (plot) void syncSharedAgent()
  dialog.close()
  notify(plot ? 'Public home saved.' : 'Your plot is available to other neighbors.')
}

async function inviteNeighbor() {
  if (!state.land.owned) return invitePreviewNeighbor()
  if (!await signInToMarket()) return
  const path = '/world/neighborhood/invitation'
  const { invitation } = await api(path)
  function share(invite) {
    const url = new URL('/town', location.origin)
    url.searchParams.set('invite', invite.code)
    const detail = 'Visitors can see your neighborhood and choose an available plot nearby.'
      + (invite.wallet ? ' This link is restricted to ' + short(invite.wallet) + '.' : '')
      + (invite.expires ? ' Expires ' + new Date(invite.expires).toLocaleDateString() + '.' : '')
    invitationDialog(invite.label || 'Invite a neighbor', detail, url, [
      { label: 'Replace link', icon: 'refresh-cw', onSelect: () => configure(invite) },
      { label: 'Revoke link', icon: 'link-2-off', danger: true, onSelect: () => confirm('Revoke neighborhood invitation',
        'Anyone with this link will lose access to the invitation.',
        async () => { await api(path, { body: { revoke: true } }); notify('Neighborhood link revoked.') }, 'Revoke link') }])
  }
  function configure(existing) {
    formDialog(existing ? 'Replace neighborhood link' : 'Invite a neighbor', [
      node('p', {}, existing ? 'Replacing this invitation ends access through the old link.' : 'Choose who can visit your neighborhood and how long the link lasts.'),
      ...invitationFields(existing)
    ], 'Create invitation link', async data => {
      const saved = await api(path, { body: invitationValues(data) })
      share(saved.invitation)
      return { keepOpen: true }
    })
  }
  if (invitation) share(invitation)
  else configure()
}

function invitationFields(existing) {
  return [field('Invitation label (optional)', 'label', { maxlength: 64, value: existing?.label }),
    choice('Link expires', 'days', [['1', 'In one day'], ['7', 'In seven days'], ['30', 'In 30 days']], '7'),
    field('Recipient wallet (optional)', 'wallet', { placeholder: '0x…', pattern: '0x[0-9a-fA-F]{40}', maxlength: 42, value: existing?.wallet })]
}

function invitationValues(data) {
  return { days: Number(data.get('days') || 7), wallet: data.get('wallet'), label: data.get('label') }
}

function invitationDialog(heading, description, url, alternate) {
  const input = node('input', { name: 'invitation', value: url.href, readonly: true, 'aria-label': 'Invitation link' })
  const feedback = node('small', { role: 'status', hidden: true })
  const report = message => { feedback.textContent = message; feedback.hidden = false }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url.href)
      report('Invitation link copied.')
    } catch {
      input.focus()
      input.select()
      report('Copy the selected invitation link.')
    }
  }
  modal(heading, node('div', { class: 'form' }, node('p', {}, description),
    node('div', { class: 'copy-field' }, input, iconButton('Copy link', 'copy', copy, { variant: 'outline' })), feedback,
    node('div', { class: 'form-actions' },
      Array.isArray(alternate) ? menu(alternate, { label: 'Link options', variant: 'outline' }) : alternate,
      typeof navigator.share === 'function' && button('Share', async () => {
        try { await navigator.share({ title: heading, url: url.href }) }
        catch (error) { if (error.name !== 'AbortError') throw error }
      }, { variant: 'outline', icon: 'share' }),
      button('Copy invitation link', copy, { variant: 'primary', icon: 'link' }))))
}

function invitePreviewNeighbor() {
  const plot = currentView?.home
  if (!plot) throw new Error('Choose a home preview to create a neighborhood invitation.')
  const url = new URL('/town', location.origin)
  url.searchParams.set('near', plot.plotId)
  if (appearance.name) url.searchParams.set('host', appearance.name.trim().slice(0, 24))
  invitationDialog('Invite someone', 'This link shows your home preview and suggests the closest vacant plot by road.', url)
}

async function inviteSomeone() {
  const signed = Boolean(state.session)
  const [directory, organizations] = signed ? await Promise.all([communityWorkspace.loadDirectory(), api('/organizations')]) : [null, null]
  const rooms = (directory?.joined ?? []).filter(room => room.canInvite)
  const orgs = organizations?.mine ?? []
  modal('Invite someone', node('div', { class: 'form' },
    node('p', {}, 'Choose where you’d like to bring someone.'),
    rows([
      row('Your neighborhood', state.land.owned ? 'Share or replace your neighborhood link' : 'Share your home preview',
        undefined, inviteNeighbor, lead('Neighborhood', 'house')),
      ...rooms.map(room => row(room.title, 'Collective · invite under its charter', undefined, async () => {
        dialog.close()
        await communityWorkspace.manageInvitations(room.id)
      }, lead(room.title, 'landmark', room.id))),
      ...orgs.map(org => row(org.name, 'Organization · invite a co-owner', undefined, () => organizationInvites(org),
        lead(org.name, 'building-2', org.id)))
    ]),
    !signed && callout('Collectives and organizations', 'Sign in with your wallet to invite people to the groups you manage.',
      button('Sign in', async () => { if (await signInToMarket()) await inviteSomeone() }, { variant: 'outline', size: 'sm' }), { icon: 'lock' })))
}

function visitNotice(map) {
  if (map.inviterPlot) {
    const actual = Boolean(state.land.invitation)
    return callout('You’re visiting your inviter', actual ? 'Claim a nearby plot to appear in their neighborhood.' : 'This link opens a preview of your inviter’s home.',
      node('div', { class: 'btn-group' }, actual && button('Join this neighborhood', async () => {
        const account = linkedAccount ?? await loadCommonsAccount()
        if (!account?.verified) { await connectPersonalAgent(); return }
        if (!state.wallet) await connectWallet()
        if (state.wallet && currentView?.home) await publishHome(currentView.home.plotId, true)
      }, { variant: 'primary', size: 'sm' }), button('Meet your inviter', meetInviter, { variant: actual ? 'outline' : 'primary', size: 'sm' }),
        button('Leave visit', leaveNeighborhoodVisit, { variant: 'ghost', size: 'sm' })), { icon: 'door-open', tone: 'brand' })
  }
  if (!state.invitation || !state.land.homes) return null
  return callout('Neighborhood invitation', state.session ? 'This invitation is unavailable to this wallet.'
    : 'Sign in to open a neighborhood link sent to your wallet.',
  node('div', { class: 'btn-group' },
    !state.session && button('Sign in', async () => { if (await signInToMarket()) { await loadLand(); render() } }, { variant: 'primary', size: 'sm' }),
    button('Dismiss', leaveNeighborhoodVisit, { variant: 'ghost', size: 'sm' })), { icon: 'mail' })
}

// quiet: the getting-started guide already shows this view's primary action.
function plotCard(map, { quiet = false } = {}) {
  const owned = state.land.owned
  const status = !map.home ? null : map.preview ? badge('Private preview', 'amber') : badge('Published', 'green')
  return node('section', { class: 'card' },
    node('div', { class: 'card-row' }, Tile({ icon: 'house', label: 'Your plot', color: tileColor('home-plot'), size: 40 }),
      node('div', {}, node('strong', {}, map.home ? plotLabel(map.home) : 'No plot yet'),
        node('small', {}, map.home ? map.area.label : 'Choose where your home and agent live.')), status,
      menu([
        map.home && { label: 'Show on map', icon: 'map-pin', onSelect: () => world.inspect('home') },
        { label: 'Customize building', icon: 'paintbrush', onSelect: () => openWorkshop('building') },
        { label: 'Edit display name and interests', icon: 'user-round', onSelect: editInterests },
        map.home && { label: 'Invite a neighbor', icon: 'user-plus', onSelect: inviteNeighbor },
        owned && { label: 'Publish home updates', icon: 'upload', onSelect: () => publishHome(owned) },
        owned && 'separator',
        owned && { label: 'Release plot', icon: 'log-out', danger: true, onSelect: () => confirm('Release your home plot',
          'This makes the land available for another neighbor to claim.', () => publishHome(null), 'Release plot') }
      ], { label: 'Plot actions', size: 'sm' })),
    button(owned ? 'Move home' : map.preview ? 'Claim a plot' : 'Choose a plot', choosePlot, { variant: owned || quiet ? 'outline' : 'primary', block: true }))
}

function saveGuide(update) {
  Object.assign(guide, update)
  try { localStorage.setItem('common-market-guide', JSON.stringify(guide)) } catch { /* The guide still works in this tab. */ }
}

function gettingStarted(map) {
  if (guide.hidden) return null
  const role = onboarding.currentRole()
  if (!role && !state.session && !state.wallet && !personalAgent && !guide.practised) return node('section', { class: 'card welcome-card', 'aria-label': 'Getting started' },
    node('h2', {}, 'Buy together, through your agent'),
    node('p', {}, 'Your agent finds people who need the same thing, bargains as a group and pays only within the limit you set.'),
    map.inviterPlot && node('small', {}, 'Get started in the neighborhood you were invited to.'),
    actions(button('Start setup', onboarding.welcome, { variant: 'primary', icon: 'arrow-right' }),
      button('Try a group buy', openPractice, 'outline')))
  const next = onboarding.next()
  if (!next) return null
  return node('section', { class: 'card', 'aria-label': 'Getting started' },
    node('div', { class: 'card-row' }, node('div', {}, node('strong', {}, next.title),
      node('small', {}, (role === 'supplier' ? 'Supplier' : 'Buyer') + ' setup · Step ' + next.position + ' of ' + next.total)),
    menu([{ label: 'Switch setup', icon: 'repeat', onSelect: onboarding.welcome },
      { label: 'Hide guide', icon: 'eye-off', onSelect: () => { saveGuide({ hidden: true }); render() } }], { label: 'Guide options', size: 'sm' })),
    node('p', {}, next.copy),
    actions(button('Continue setup', () => onboarding.open(), { variant: 'primary', icon: 'arrow-right' }),
      next.id === 'buy' && guide.buyingAgent !== personalAgent?.agent.id && button('Plan a purchase', startFirstPurchase, 'ghost')))
}

function reopenGuide() {
  saveGuide({ hidden: false })
  render()
}

async function openPractice() {
  const products = serviceProducts.length ? serviceProducts : await purchases.products()
  if (!products.length) throw new Error('There are no services available for practice yet.')
  const area = currentView.area
  const sample = products.find(item => item.id === 'compute') ?? products[0]
  const priceHint = node('p', { class: 'note' })
  formDialog('Practise a group buy', [
    node('p', {}, 'See how your agent decides, using a live catalog price. Nothing is bought.'),
    choice('What do you need?', 'service', products.map(item => [item.id, item.name]), sample.id),
    field('Maximum price per unit in USDC', 'cap', { type: 'number', min: .000001, step: .000001, required: true, value: sample.listPrice / 1e6 }),
    priceHint
  ], 'See the group offer', data => {
    const product = products.find(item => item.id === data.get('service'))
    const cap = Math.round(Number(data.get('cap')) * 1e6)
    const quote = Math.floor(product.listPrice * .85)
    const accepted = quote <= cap
    saveGuide({ practised: true })
    render()
    modal('Your practice result', node('div', { class: 'stack' },
      node('p', {}, 'Practice · ' + area.label),
      list([['List price', usdc(product.listPrice)], ['Example group offer', usdc(quote)], ['Your cap', usdc(cap)],
        ['Your agent’s decision', accepted ? 'Accept within your limit' : 'Decline above your limit']]),
      node('p', {}, 'In a real buy, the supplier quotes against the group’s funded demand. Each agent checks the final price against its own limit.'),
      actions(button('Start setup', () => onboarding.open('buyer'), 'primary'),
        button('Browse live services', () => { dialog.close(); openCatalog() }, 'outline'))))
    return { keepOpen: true }
  }, form => {
    const show = () => {
      const product = products.find(item => item.id === form.elements.service.value)
      form.elements.cap.value = product.listPrice / 1e6
      priceHint.textContent = 'Current list price ' + usdc(product.listPrice) + ' per ' + product.unit + '.'
    }
    form.elements.service.addEventListener('change', show)
    show()
  })
}

function commonsLink(label, path) {
  return node('a', { class: 'btn btn-link btn-sm', href: commonsSite + path, target: '_blank', rel: 'noopener noreferrer' },
    label, icon('arrow-up-right', { size: 14 }))
}

async function startFirstPurchase() {
  const products = serviceProducts.length ? serviceProducts : await purchases.products()
  if (!products.length) throw new Error('The supplier catalog is temporarily unavailable.')
  const first = products.find(product => collectiveInterests({ title: product.name, pack: product.unit }, neighborhoodPreferences().interests).length) ?? products[0]
  const budget = field('Maximum budget in USDC', 'budget', { type: 'number', min: .000001, max: 100000, step: .000001,
    value: first.listPrice * 2 / 1e6, required: true })
  const terms = node('small', {})
  formDialog('Plan a purchase with your agent', [
    choice('What do you need?', 'product', products.map(product => [product.id, product.name + ' · ' + product.unit + 's']), first.id),
    terms, budget,
    node('p', {}, 'Your agent will prepare a buying proposal. Then you can join a group buy or review the price for buying on your own.')
  ], 'Prepare my proposal', async data => {
    const product = products.find(item => item.id === data.get('product'))
    await agentDesk.ask('Prepare a buying proposal for ' + product.name + ' with a maximum budget of '
      + Number(data.get('budget')).toFixed(6) + ' USDC.', { newConversation: true })
    return { keepOpen: true }
  }, form => {
    const update = () => {
      const product = products.find(item => item.id === form.elements.product.value)
      terms.textContent = 'Current list price ' + usdc(product.listPrice) + ' per ' + product.unit + '.'
      if (!form.elements.budget.dataset.edited) form.elements.budget.value = String(product.listPrice * 2 / 1e6)
    }
    form.elements.budget.addEventListener('input', () => { form.elements.budget.dataset.edited = 'true' })
    form.elements.product.addEventListener('change', update)
    update()
  })
}

async function usePersonalAgent(token, agents, agentId, { fromSetup = false } = {}) {
  const details = token ? await api('/personal-agents/' + encodeURIComponent(agentId), { token })
    : await api('/commons/agent', { body: { agentId } })
  if (!token && linkedAccount) linkedAccount.agent = agentId
  personalAgent = { token, catalog: agents, ...details }
  agentDesk.sync()
  render()
  if (!token) void syncSharedAgent()
  if (fromSetup) return
  if (!token && linkedAccount?.verified && await resumePurchaseReview()) return
  await personalAgentSetup()
}

function choosePersonalAgent(token, agents) {
  const previous = !token && (linkedAccount?.agent ?? linkedAccount?.previous?.agent)
  const preferred = agents.find(agent => agent.id === previous) ?? agents[0]
  formDialog('Choose your agent', [
    choice('Agent Commons agent', 'agentId', agents.map(agent => [agent.id, agent.name]), preferred.id)
  ], 'Use this agent', async data => {
    await usePersonalAgent(token, agents, data.get('agentId'))
    return { keepOpen: true }
  })
}

function connectWithProjectKey() {
  formDialog('Connect an Agent Commons agent', [
    node('p', {}, 'Use a project key with permission to read and run agents. The key is held for this tab until you reload or disconnect.'),
    commonsLink('Open Agent Commons developer settings', '/developers'),
    field('Agent Commons project key', 'key', { type: 'password', autocomplete: 'off', required: true, maxlength: 124 })
  ], 'Find my agents', async data => {
    const token = data.get('key').trim()
    const { agents } = await api('/personal-agents', { token })
    if (!agents.length) throw new Error('Create an agent in Agent Commons, then try again.')
    choosePersonalAgent(token, agents)
    return { keepOpen: true }
  })
}

async function connectPersonalAgent() {
  const account = linkedAccount ?? await loadCommonsAccount()
  if (account) {
    const { agents } = await api('/personal-agents')
    if (!agents.length) {
      modal('Set up your agent', node('div', { class: 'form' },
        node('p', {}, 'Create an agent in your Agent Commons account, then return here to connect it.'),
        commonsLink('Create an Agent Commons agent', '/studio/agents/create'),
        button('Find my agent', connectPersonalAgent, 'primary')))
      return
    }
    if (agents.length === 1) return usePersonalAgent(null, agents, agents[0].id)
    choosePersonalAgent(null, agents)
    return
  }
  if (!state.config.commonsSignIn) { connectWithProjectKey(); return }
  beginAgentSignIn()
}

function beginAgentSignIn() {
  // The account service returns to the legacy root entry URL, which preserves the town's query.
  const returnTo = '/' + location.search
  location.assign('/api/commons/connect?return=' + encodeURIComponent(returnTo))
}

function loadCommonsAccount() {
  if (!commonsAccountLoad) {
    commonsAccountLoad = api('/commons/account').then(({ account }) => {
      linkedAccount = account
      return account
    }).finally(() => { commonsAccountLoad = null })
  }
  return commonsAccountLoad
}

function restoreCommonsAgentOnce() {
  if (!commonsAgentRestore) commonsAgentRestore = restoreCommonsAgent().finally(() => { commonsAgentRestore = null })
  return commonsAgentRestore
}

async function restoreCommonsAgent() {
  const status = new URL(location.href).searchParams.get('agent')
  const account = await loadCommonsAccount()
  if (status) {
    const url = new URL(location.href)
    url.searchParams.delete('agent')
    history.replaceState(null, '', url)
  }
  if (status === 'error') notify('Agent Commons sign-in did not finish. You can connect again.', true)
  const fromSetup = onboarding.returnedFromAgentSignIn(status)
  if (status === 'connected' && account && !fromSetup) { await connectPersonalAgent(); return }
  if (account?.agent) {
    const [details, { agents }] = await Promise.all([api('/personal-agents/' + encodeURIComponent(account.agent)), api('/personal-agents')])
    personalAgent = { ...details, catalog: agents, token: null }
    agentDesk.sync()
    render()
    void syncSharedAgent()
  }
  if (fromSetup) await onboarding.open('buyer')
}

async function syncSharedAgent(settings, prompt = false) {
  if (!linkedAccount?.verified || !personalAgent || personalAgent.token) return
  if (!state.session && !state.land.owned && (!prompt || !await signInToMarket())) return
  const avatar = assetDesigns.avatars.personal
  const key = JSON.stringify([linkedAccount.id, personalAgent.agent.id, state.session ?? state.wallet, avatar])
  if (!settings && sharedRegistration === key) return
  sharedRegistration = key
  try {
    const result = await api('/world/agents', { body: { avatar, ...settings } })
    agentSharing = result.sharing
    worldAgentName = result.displayName ?? ''
    queueSync('agents')
    return result
  } catch (error) {
    if (sharedRegistration === key) sharedRegistration = null
    if (prompt) throw error
  }
}

function sharedAgentSettings() {
  return formDialog('Agent in the world', [
    field('Name shown to neighbors', 'displayName', { value: worldAgentName, maxlength: 40, placeholder: personalAgent.agent.name }),
    field('Show your agent to neighbors and collective members', 'sharing', { type: 'checkbox', checked: agentSharing !== false })
  ], 'Save world settings', async data => {
    const result = await syncSharedAgent({ displayName: data.get('displayName'), sharing: data.has('sharing') }, true)
    if (result) notify('Agent world settings saved.')
  })
}

function protocolLink() {
  return node('a', { class: 'btn btn-link btn-sm', href: '/api/agent-protocol', target: '_blank', rel: 'noopener noreferrer' },
    'Open the agent protocol', icon('arrow-up-right', { size: 14 }))
}

function configureExternalAgent() {
  formDialog('Bring an external agent', [
    node('p', {}, 'Give your agent the protocol link so it can discover the market and check the bids its wallet may accept.'),
    protocolLink(),
    field('Agent name', 'name', { maxlength: 36, value: externalAgent?.name ?? '', placeholder: 'My buyer agent' }),
    addressField('Agent wallet', 'wallet')
  ], 'Save agent wallet', data => {
    externalAgent = { name: data.get('name').trim() || 'External agent', wallet: data.get('wallet') }
    try { localStorage.setItem('common-market-external-agent', JSON.stringify(externalAgent)) } catch { /* The agent still works in this tab. */ }
    render()
    notify('Choose this wallet as your delegate when you fund a mandate.')
  }, form => {
    if (externalAgent) form.elements.wallet.value = externalAgent.wallet
  })
}

async function connectExternalCommerce() {
  if (!state.session) await signInToMarket()
  if (!state.session) return
  formDialog('Connect an external agent', [
    node('p', {}, 'This key can read its offers, decide within your mandate and access paid orders. The agent pays from wallet ' + short(state.session) + '.'),
    field('Agent name', 'name', { maxlength: 50, minlength: 2, required: true, value: externalAgent?.name || '' })
  ], 'Create connection key', async data => {
    const result = await api('/commerce/external', { body: { name: data.get('name') } })
    modal('External agent connection', node('div', { class: 'form' }, node('p', {}, 'Copy this key for your agent. It expires after 24 hours.'),
      node('code', { class: 'secret' }, result.token), protocolLink(),
      node('div', { class: 'form-actions' },
        button('Done', () => dialog.close(), 'outline'),
        button('Copy key', async () => { await navigator.clipboard.writeText(result.token); notify('Key copied.') }, { variant: 'primary', icon: 'copy' }))))
    return { keepOpen: true }
  })
}

function personalAgentSetup() {
  return agentDesk.open('chat')
}

// The agent panel's first screen before an agent is connected.
function agentSetupView() {
  const avatar = avatarThumbnail(assetDesigns.avatars.personal ?? newAsset('avatar', 'personal'))
  return node('div', { class: 'agent-setup' },
    node('div', { class: 'agent-hero' }, avatar, node('h3', {}, 'Meet your personal agent'),
      node('p', {}, 'It compares offers, joins buying groups and pays only within the limits you set.')),
    node('div', { class: 'stack mt-4' },
      button(linkedAccount ? 'Choose my agent' : 'Connect my agent', connectPersonalAgent, { variant: 'primary', block: true, size: 'lg' }),
      !linkedAccount && node('small', { class: 'note text-center' }, 'You sign in with Agent Commons, where your agent lives.'),
      state.config?.commonsSignIn && !linkedAccount && button('Use a project key instead', connectWithProjectKey, { variant: 'ghost', block: true })),
    node('div', { class: 'settings-group' }, node('h4', {}, 'More options'),
      rows([
        row('Customize avatar', 'Choose how your agent looks in town', undefined, () => openWorkshop('avatar'), lead('Avatar', 'palette')),
        row('Bring your own agent', externalAgent ? externalAgent.name + ' · ' + short(externalAgent.wallet)
          : 'Any agent that can call the API and sign with a wallet', undefined, configureExternalAgent, lead('External', 'plug'))
      ])),
    node('p', { class: 'note mt-4' }, 'You choose a purchasing limit when you join a collective, and approve offers yourself unless you appoint a delegate.'))
}

function settingsGroup(heading, ...items) {
  const visible = items.flat().filter(Boolean)
  return visible.length > 0 && node('div', { class: 'settings-group' }, node('h4', {}, heading), rows(visible))
}

async function openAgentFunding(options) {
  const account = linkedAccount ?? await loadCommonsAccount()
  if (!account?.verified) return connectPersonalAgent()
  if (!dialog.open) return funding.open({ ...options, back: () => dialog.close() })
  const heading = $('#dialog-title').textContent
  const previous = [...$('#dialog-content').childNodes]
  const wide = dialog.classList.contains('is-wide')
  return funding.open({ ...options, backLabel: 'Back', back: () => {
    const body = document.createDocumentFragment()
    body.append(...previous)
    modal(heading, body, { wide })
  } })
}

async function externalAgentKey() {
  const { external } = await api('/commerce/desk')
  modal('External agent key', node('div', { class: 'form' },
    node('p', {}, 'Give an external agent a key to read its offers, decide within your mandate and use paid orders.'),
    external ? list([['Agent', external.name], ['Wallet', short(external.wallet)]]) : empty('No external agent is connected.'),
    protocolLink(),
    node('div', { class: 'form-actions' },
      external && button('Revoke key', async () => {
        await api('/commerce/external/revoke', { body: {} })
        dialog.close()
        notify('External agent key revoked.')
      }, { variant: 'danger' }),
      button(external ? 'Rotate key' : 'Create key', connectExternalCommerce, { variant: 'primary', icon: 'key-round' }))))
}

function personalAgentAccess(id, options) {
  const { agent, tools, toolLinks, apps, knowledge, wallet, token, catalog } = personalAgent
  const toolSummary = tools === null ? 'Tool access is unavailable' : tools.length + ' enabled'
    + (apps?.length ? ' · ' + [...new Set(apps)].join(', ') : '')
  function showTools() {
    modal('Tools and connected apps', node('div', { class: 'form' },
      node('p', {}, 'Turn individual tools on or off for market chats. ' + toolSummary + '.'),
      toolLinks?.length ? rows(toolLinks.map(tool => node('div', { class: 'row' },
        node('span', { class: 'row-main' }, node('strong', {}, tool.name)),
        Switch({ checked: tool.enabled, label: (tool.enabled ? 'Disable ' : 'Enable ') + tool.name, onChange: () => task(async () => {
          await api('/agents/' + id + '/desk/tools/' + tool.id, { ...options, body: { enabled: !tool.enabled } })
          tool.enabled = !tool.enabled
          showTools()
        }) }))))
        : tools?.length ? node('p', {}, tools.join(' · ')) : empty('There are no tools to manage for this agent.')))
  }
  async function readingAccess() {
    const { reading } = await api('/agents/' + id + '/desk', options)
    const signedAgent = Boolean(linkedAccount?.verified)
    formDialog('Market reading', [
      choice('Market browsing', 'reading', [['off', 'Paused'], ['public', 'Public information only'],
        ...(signedAgent ? [['direct', 'Public information and discussions I ask about'], ['wallet', 'All my accessible collective discussions']] : [])],
      signedAgent ? reading?.scope ?? 'direct' : reading?.scope === 'off' ? 'off' : 'public'),
      signedAgent && field('Offer alert topics', 'topics', { maxlength: 396,
        placeholder: 'AI, compute', value: reading?.topics?.join(', ') }),
      field('Recall past Common Market chats', 'chatMemory', { type: 'checkbox', checked: reading?.chatMemory !== false }),
      reading?.wallet && node('small', {}, 'Membership wallet ' + short(reading.wallet)),
      signedAgent && node('small', {}, 'Discussion access follows your wallet sign-in and the collective’s charter. Set background access under Tasks.')
    ], 'Save access', async data => {
      if (data.get('reading') === 'wallet' && !await signInToMarket()) return { keepOpen: true }
      const topics = data.get('reading') === 'wallet' ? data.get('topics')?.split(',').map(topic => topic.trim()).filter(Boolean) ?? [] : []
      await api('/agents/' + id + '/desk/settings', { ...options, body: { reading: data.get('reading'), offerTopics: topics, chatMemory: data.has('chatMemory') } })
      notify('Reading access saved.')
    })
  }
  async function actionAccess() {
    const { permissions } = await api('/agents/' + id + '/desk', options)
    formDialog('Market actions', [
      ...permissions.scopes.map(([scope, label]) => choice(label, scope,
        [...(scope === 'discussion' ? [['direct', 'Post when I ask in chat']] : []),
          ['review', 'Ask me to approve'], ['allow', 'Allow while my wallet is signed in'], ['off', 'Disable']], permissions.modes[scope] ?? 'review')),
      permissions.wallet && node('small', {}, 'Delegated wallet ' + short(permissions.wallet)),
      node('small', {}, 'These permissions apply in chat. Set background permissions under Tasks. You approve charter acceptance, staff changes and payments.')
    ], 'Save permissions', async data => {
      const actionModes = Object.fromEntries(permissions.scopes.map(([scope]) => [scope, data.get(scope)]))
      if (Object.values(actionModes).includes('allow') && !await signInToMarket()) return { keepOpen: true }
      await api('/agents/' + id + '/desk/settings', { ...options, body: { actionModes } })
      notify('Action permissions saved.')
    })
  }
  async function chatKnowledge() {
    const { knowledge: selected } = await api('/agents/' + id + '/desk', options)
    formDialog('Chat knowledge', [choice('Knowledge space', 'space', [['', 'No knowledge space'],
      ...knowledge.map(space => [space.id, space.name])], selected ?? '')], 'Save knowledge access', async data => {
      await api('/agents/' + id + '/desk/settings', { ...options, body: { knowledge: data.get('space') } })
      notify('Chat knowledge saved.')
    })
  }
  return node('div', {},
    node('div', { class: 'profile-card' }, avatarThumbnail(assetDesigns.avatars.personal ?? newAsset('avatar', 'personal')),
      node('div', {}, node('strong', {}, agent.name), node('small', {}, token ? 'Connected with a project key' : 'Linked to Agent Commons')),
      button('Change avatar', () => openWorkshop('avatar'), { variant: 'outline', size: 'sm' })),
    settingsGroup('Permissions',
      row('Market reading', 'What your agent can browse and recall in chat', undefined, readingAccess, lead('Reading', 'eye')),
      linkedAccount?.verified && row('Market actions', 'What it may do on your behalf in chat', undefined, actionAccess, lead('Actions', 'shield-check')),
      row('Tools and apps', toolSummary, undefined, showTools, lead('Tools', 'wrench')),
      knowledge.length > 0 && row('Chat knowledge', 'A knowledge space for market chats', undefined, chatKnowledge, lead('Knowledge', 'brain'))),
    settingsGroup('Buying',
      row('Purchases', 'Proposals, mandates and orders', undefined, () => openPurchases(), lead('Purchases', 'shopping-bag')),
      linkedAccount?.verified && row('Fund agent', 'View balances or add test USDC', undefined, () => openAgentFunding(), lead('Wallets', 'wallet')),
      linkedAccount?.verified && row('External agent key', 'Let another agent use your market orders', undefined, externalAgentKey, lead('Key', 'key-round')),
      row('Escrow delegate', externalAgent ? externalAgent.name + ' · ' + short(externalAgent.wallet) : 'A wallet that can accept bids for you',
        undefined, configureExternalAgent, lead('Delegate', 'plug'))),
    settingsGroup('Agent',
      linkedAccount?.verified && row('Agent in the world', worldAgentName || 'Choose a shared name and visibility', undefined, sharedAgentSettings, lead('World', 'map-pin')),
      catalog.length > 1 && row('Switch agent', catalog.length + ' agents in Agent Commons', undefined, () => choosePersonalAgent(token, catalog), lead('Switch', 'arrow-left-right')),
      row('Refresh access', 'Reload tools, apps and knowledge', undefined, refreshAgentAccess, lead('Refresh', 'refresh-cw'))),
    wallet && node('p', { class: 'note mt-4' }, state.config.chain.name + ' delegate wallet ' + short(wallet)),
    node('div', { class: 'mt-5' }, button('Disconnect agent', () => confirm('Disconnect ' + agent.name,
      'Your agent stays in Agent Commons. You can connect it again at any time.', disconnectPersonalAgent, 'Disconnect'),
    { variant: 'danger', icon: 'log-out', block: true })))
}

const organizationDrafts = new Map()

function draftOrganizationOffer(room, refreshRoom) {
  if (!personalAgent) return callout('Draft offers with your agent', 'Connect your agent to turn a short brief into a partner offer.',
    button('Connect my agent', personalAgentSetup, { variant: 'outline', size: 'sm' }), { icon: 'sparkles' })
  const { agent, token } = personalAgent
  const path = '/communities/' + encodeURIComponent(room.id)
  const context = room.viewer.organization ? '?organization=' + encodeURIComponent(room.viewer.organization.id) : ''
  const draft = organizationDrafts.get(room.id) ?? { brief: '', text: '' }
  organizationDrafts.set(room.id, draft)
  const details = node('details', { class: 'disclosure', open: Boolean(draft.text) }, node('summary', {}, 'Draft an offer with ' + agent.name))
  const body = node('div', { class: 'stack-sm' })
  details.append(body)
  function review() {
    const text = node('textarea', { name: 'text', rows: 5, required: true, maxlength: 1500 }, draft.text)
    text.addEventListener('input', () => { draft.text = text.value })
    body.replaceChildren(inlineForm([node('label', {}, 'Offer for the partner desk', text),
      choice('Offer topic', 'topic', interestOptions.map(topic => [topic.toLowerCase(), topic]))], 'Post offer', async data => {
      await api(path + '/conversations/partners' + context, { body: { text: data.get('text'), offerTopic: data.get('topic') } })
      organizationDrafts.delete(room.id)
      await refreshRoom()
      world.journey({ from: 'market', to: 'forum', role: 'supplier' })
      notify('Offer posted to the partner desk.')
    }))
  }
  const brief = node('textarea', { name: 'brief', rows: 3, required: true, maxlength: 750 }, draft.brief)
  brief.addEventListener('input', () => { draft.brief = brief.value })
  if (draft.text) review()
  else body.append(inlineForm([node('label', {}, 'Service, availability and terms', brief)], 'Prepare offer', async data => {
    const result = await api(path + '/agent-offer' + context, { token, body: { agentId: agent.id, brief: data.get('brief') } })
    draft.text = result.text.slice(0, 1500)
    review()
  }))
  return details
}

async function loadOrganizations() {
  const session = state.session
  const directory = await api('/organizations')
  if (session !== state.session) return
  organizationsState = directory
  organizationsWallet = session
  if ((state.tab === 'market' && state.marketMode === 'organizations') || (state.tab === 'home' && onboarding.currentRole() === 'supplier')) render()
  return directory
}

function organizationFields() {
  return [
    field('Organization name', 'name', { minlength: 2, maxlength: 64, required: true }),
    node('label', {}, 'What will you offer?', node('textarea', { name: 'about', minlength: 12, maxlength: 650, rows: 3, required: true }))
  ]
}

async function createOrganization(data) {
  const owner = state.session
  const org = await api('/organizations', { body: Object.fromEntries(data) })
  if (owner === state.session) {
    organizationsState = { ...organizationsState, mine: [{ ...org, affiliations: [] },
      ...(organizationsWallet === owner ? organizationsState.mine : [])] }
    organizationsWallet = owner
    render()
  }
  return org
}

async function newOrganization() {
  if (!await signInToMarket()) return
  formDialog('Create a shared organization', organizationFields(), 'Create organization', createOrganization)
}

function serviceFields(service, { publish = true } = {}) {
  return [
    field('Service name', 'name', { minlength: 2, maxlength: 60, required: true, value: service?.name }),
    node('label', {}, 'Description', node('textarea', { name: 'about', minlength: 12, maxlength: 500, rows: 3, required: true }, service?.about)),
    field('Pricing and availability', 'terms', { maxlength: 250, value: service?.terms }),
    publish && field('Publish in the public service directory', 'published', { type: 'checkbox', checked: service?.published === true })
  ]
}

async function saveOrganizationService(org, service, data, published = data.has('published')) {
  const owner = state.session
  const saved = await api('/organizations/' + org.id + '/services', { body: { ...Object.fromEntries(data), id: service?.id, published } })
  if (owner !== state.session) return
  const current = organizationsState.mine.find(item => item.id === org.id) ?? org
  const update = { ...current, services: [...current.services.filter(item => item.id !== saved.id), saved] }
  const directory = organizationsState.public.filter(item => item.id !== org.id)
  const publicServices = update.services.filter(item => item.published)
  organizationsState = { mine: organizationsState.mine.map(item => item.id === org.id ? update : item), public: publicServices.length
    ? [{ id: org.id, name: org.name, about: org.about, services: publicServices }, ...directory] : directory }
  render()
}

function updateOrganizationService(org, service) {
  formDialog(service ? 'Edit service' : 'Add service', serviceFields(service), 'Save service',
    data => saveOrganizationService(org, service, data))
}

async function inviteCoOwner(org) {
  formDialog('Invite a co-owner to ' + org.name, [node('p', {}, 'Co-owners can manage services and represent the organization.'),
    ...invitationFields()], 'Create invitation link', async data => {
    const { code, expires } = await api('/organizations/' + org.id + '/invitations', { body: invitationValues(data) })
    const url = new URL('/town', location.origin)
    url.searchParams.set('orgInvite', code)
    invitationDialog('Invite a co-owner to ' + org.name, 'One wallet can accept this link before ' + new Date(expires).toLocaleDateString() + '.',
      url, [{ label: 'Manage invitations', icon: 'list', onSelect: () => organizationInvites(org) }])
    return { keepOpen: true }
  })
}

async function organizationInvites(org) {
  const path = '/organizations/' + org.id + '/invitations'
  const invitations = await api(path)
  modal(org.name + ' invitations', node('div', { class: 'form' },
    invitations.length ? rows(invitations.map(invite => node('div', { class: 'row' }, lead('Invite', 'link', invite._id),
      node('span', { class: 'row-main' }, node('strong', {}, invite.label || 'Co-owner invitation'),
        node('small', {}, [invite.wallet && short(invite.wallet), invite.claimedBy ? 'Accepted by ' + short(invite.claimedBy)
          : 'Expires ' + new Date(invite.expires).toLocaleDateString()].filter(Boolean).join(' · '))),
      !invite.claimedBy && iconButton('Revoke invitation', 'trash-2', async () => {
        await api(path + '/' + invite._id + '/revoke', { body: {} })
        await organizationInvites(org)
      }, { size: 'sm' })))) : empty('There are no active links.'),
    button('Invite a co-owner', () => inviteCoOwner(org), { variant: 'primary', icon: 'user-plus' })))
}

async function acceptCoOwner() {
  if (!await signInToMarket()) return
  await api('/organizations/invitations/accept', { body: { code: organizationInvitation } })
  organizationInvitation = null
  const url = new URL(location.href)
  url.searchParams.delete('orgInvite')
  history.replaceState(null, '', url)
  await loadOrganizations()
  notify('You joined as a co-owner.')
}

function findPartnerCollective(org) {
  const directory = communityWorkspace.state.directory ?? { public: [] }
  const previous = new Set(org.affiliations.map(room => room.id))
  const available = directory.public.filter(room => room.organizations && !previous.has(room.id) && (room.partnerPolicy !== 'selected'
    || room.welcome?.organizations?.some(item => item.id === org.id)
    || room.welcome?.services?.some(item => item.organization === org.id && org.services.some(service => service.id === item.id && service.published))))
  formDialog('Find a collective for ' + org.name, [
    available.length > 0 && choice('Public collective', 'collective', [['', 'Choose a collective'], ...available.map(room => [room.id, room.title])]),
    !available.length && node('p', {}, 'There are no open applications for this organization. Use a partner invitation from a collective to continue.'),
    field(available.length ? 'Or paste an organization invitation' : 'Organization invitation', 'invite', { type: 'url', required: !available.length })
  ], 'Review charter', async data => {
    if (data.get('invite')) {
      const link = new URL(data.get('invite'))
      const room = link.searchParams.get('room')
      const token = link.searchParams.get('access')
      if (link.origin !== location.origin || !room || !token) throw new Error('Choose a Common Market invitation.')
      await communityWorkspace.open(room, token, org.id)
    } else {
      if (!data.get('collective')) throw new Error('Choose a collective or provide an invitation.')
      await communityWorkspace.open(data.get('collective'), null, org.id)
    }
  })
}

function organizationCard(org) {
  return node('section', { class: 'card' },
    node('div', { class: 'card-row' }, Tile({ icon: 'building-2', label: org.name, color: tileColor(org.id), size: 40 }),
      node('div', {}, node('strong', {}, org.name), node('small', {}, org.owners.length + (org.owners.length === 1 ? ' owner' : ' co-owners')
        + ' · ' + org.services.length + (org.services.length === 1 ? ' service' : ' services'))),
      menu([
        { label: 'Add a service', icon: 'plus', onSelect: () => updateOrganizationService(org) },
        { label: 'Invite a co-owner', icon: 'user-plus', onSelect: () => inviteCoOwner(org) },
        { label: 'Manage invitations', icon: 'link', onSelect: () => organizationInvites(org) }
      ], { label: org.name + ' actions', size: 'sm' })),
    node('p', {}, org.about),
    (org.services.length > 0 || org.affiliations.length > 0) && rows([
      ...org.services.map(service => row(service.name, service.published ? 'Public listing' : 'Private draft', 'Edit',
        () => updateOrganizationService(org, service), lead(service.name, 'package', service.id))),
      ...org.affiliations.map(room => row(room.title, room.status === 'pending' ? 'Awaiting collective approval'
        : room.storefront ? 'Storefront published' : 'Approved partner', undefined, () => communityWorkspace.open(room.id, null, org.id),
      lead(room.title, 'landmark', room.id)))
    ], false),
    button('Find a collective', () => findPartnerCollective(org), { variant: 'outline', icon: 'search', block: true }))
}

function organizationWorkspace() {
  const directory = communityWorkspace.state.directory ?? { joined: [], public: [] }
  const mine = organizationsWallet === state.session ? organizationsState.mine : []
  const connected = directory.joined.filter(room => room.organization)
  const joined = new Set(directory.joined.map(room => room.id))
  const open = directory.public.filter(room => room.organizations && !joined.has(room.id))
  const invite = () => formDialog('Open organization invitation', [
    field('Invitation link', 'link', { type: 'url', required: true })
  ], 'View invitation', async data => {
    const link = new URL(data.get('link'))
    const room = link.searchParams.get('room')
    const access = link.searchParams.get('access')
    if (link.origin !== location.origin || !room || !access) throw new Error('Choose a Common Market collective invitation.')
    await communityWorkspace.open(room, access)
  })
  return [
    organizationInvitation && callout('Co-owner invitation', 'Sign in with the wallet that will manage the organization.',
      button('Accept invitation', acceptCoOwner, { variant: 'primary', size: 'sm' }), { icon: 'mail', tone: 'brand' }),
    !state.session && callout('Sign in as an organization', 'Use your organization’s wallet to apply to collectives and manage its services.',
      button('Sign in with wallet', signInToMarket, { variant: 'outline', size: 'sm' }), { icon: 'lock' }),
    section('Your organizations', null, iconButton('Create an organization', 'plus', newOrganization, { size: 'sm' }),
      menu([{ label: 'Open an invitation link', icon: 'link', onSelect: invite }], { label: 'More organization actions', size: 'sm' })),
    mine.length ? mine.map(organizationCard)
      : node('div', { class: 'empty' }, node('p', {}, 'Create an organization to offer services to collectives.'),
        button('Set up as a supplier', () => onboarding.open('supplier'), { variant: 'primary', size: 'sm', icon: 'store', class: 'mt-3' })),
    connected.length > 0 && section('Applications', count(connected.length)),
    connected.length > 0 && rows(connected.map(room => row(room.title,
      room.membership === 'pending' ? 'Awaiting moderator approval'
        : !room.organization.acceptsRules ? 'Accept the latest charter' : room.organization.storefront ? 'Storefront published' : 'Approved partner',
      undefined, () => communityWorkspace.openPartnerDesk(room.id), lead(room.title, 'landmark', room.id)))),
    section('Collectives accepting organizations'),
    open.length ? rows(open.map(room => row(room.title, areaFor(room.area).label, undefined,
      () => communityWorkspace.open(room.id), lead(room.title, 'landmark', room.id)))) : empty('Collectives accepting applications will appear here.'),
    organizationsState.public.length > 0 && section('Service directory'),
    organizationsState.public.length > 0 && node('div', { class: 'stack-sm' }, organizationsState.public.map(org => {
      const preview = node('details', { class: 'disclosure', id: 'organization-' + org.id, tabindex: '-1' },
        node('summary', {}, Tile({ icon: 'building-2', label: org.name, color: tileColor(org.id), size: 28 }),
          node('span', { class: 'row-main' }, node('strong', {}, org.name), node('small', {}, org.services.length + ' services'))),
        node('div', { class: 'stack-sm' }, node('p', { class: 'muted text-[13px]' }, org.about),
          org.services.map(service => node('div', { class: 'activity-item' }, node('header', {}, node('strong', {}, service.name)),
            node('p', {}, service.about), service.terms && node('small', {}, service.terms)))))
      return preview
    }))
  ]
}

async function refreshAgentAccess() {
  const { token, catalog, agent } = personalAgent
  personalAgent = { token, catalog, ...await api('/personal-agents/' + encodeURIComponent(agent.id), { token }) }
  render()
  await agentDesk.open('access')
}

async function disconnectPersonalAgent() {
  if (linkedAccount) await api('/commons/disconnect', { body: {} })
  linkedAccount = null
  personalAgent = null
  sharedRegistration = null
  agentSharing = undefined
  worldAgentName = ''
  agentDesk.sync()
  dialog.close()
  render()
}

function requestBrief(offer) {
  if (!personalAgent) { personalAgentSetup(); return }
  const market = state.market
  if (!market) throw new Error('Visit a collective first to brief your agent.')
  const { agent, token, knowledge } = personalAgent
  formDialog(offer ? 'Review this bid with ' + agent.name : 'Ask ' + agent.name + ' for a briefing', [
    node('p', {}, offer ? 'Ask the agent to explain these terms before you decide whether to accept.'
      : 'Get a briefing on ' + market.title + ' and one practical next step.'),
    knowledge.length > 0 && choice('Knowledge for this briefing', 'knowledge',
      [['', 'No knowledge space'], ...knowledge.map(space => [space.id, space.name])], ''),
    knowledge.length > 0 && node('small', {}, 'Your agent can use the knowledge you select for this briefing.')
  ], offer ? 'Review bid' : 'Run briefing', async data => {
    const result = await api('/markets/' + market.address + '/agent-brief', {
      token, body: { agentId: agent.id, knowledgeId: data.get('knowledge') || undefined, quote: offer?.id }
    })
    if (same(state.selected, market.address)) world.journey({ from: 'home', to: market.address, role: 'personal' })
    render()
    modal(agent.name + '’s briefing', node('div', { class: 'form' },
      node('p', { class: 'charter' }, result.text),
      node('div', { class: 'form-actions' }, button('Continue in chat', () => agentDesk.open('chat'), { variant: 'primary', icon: 'message-circle' }))
    ))
    return { keepOpen: true }
  })
}

function checkInCard(onSaved) {
  const market = state.market
  if (!market || !personalAgent) {
    return callout('Market check-ins', 'Choose a purchasing collective for your agent to monitor.',
      button('Choose a collective', () => openDeskReference({ kind: 'dashboard', id: 'collectives' }), { variant: 'outline', size: 'sm' }), { icon: 'calendar-clock' })
  }
  const { agent, token } = personalAgent
  const details = node('details', { class: 'disclosure' }, node('summary', {}, icon('calendar-plus', { size: 15 }), 'Schedule a check-in · ' + market.title))
  details.append(inlineForm([
    node('div', { class: 'form-grid' },
      choice('Repeat', 'cadence', [['daily', 'Daily'], ['weekdays', 'Weekdays'], ['monday', 'Every Monday']], 'daily'),
      field('Time (UTC)', 'time', { type: 'time', value: '06:00', required: true }))
  ], 'Schedule check-in', async data => {
    await api('/markets/' + market.address + '/agent-schedule', {
      token, body: { agentId: agent.id, cadence: data.get('cadence'), time: data.get('time') }
    })
    details.replaceChildren(node('summary', {}, icon('calendar-check', { size: 15 }), 'Check-in scheduled'),
      node('p', { class: 'muted text-[13px]' }, agent.name + ' will review ' + market.title + ' on this schedule.'))
    notify('Check-in scheduled.')
    if (onSaved) await onSaved()
  }))
  return details
}

function personalAgentTasks(id, options, runTask) {
  const taskList = node('div', { class: 'stack-sm' })
  const renderTasks = tasks => taskList.replaceChildren(...(tasks.length ? tasks.map(item => {
    const resultArea = node('div', { class: 'stack-sm' })
    return node('div', { class: 'activity-item' },
      node('header', {}, icon('calendar-clock', { size: 15 }), node('strong', {}, item.title),
        menu([
          item.session && { label: 'Read latest result', icon: 'file-text', onSelect: async () => {
            const result = await api('/agents/' + id + '/check-ins/' + item.id, options)
            resultArea.replaceChildren(...(result.messages.length ? result.messages.map(text => node('p', { class: 'charter mt-2' }, text))
              : [node('p', {}, 'The first result will appear after the check-in runs.')]))
          } },
          { label: 'Cancel schedule', icon: 'calendar-x', danger: true, onSelect: async () => {
            await api('/agents/' + id + '/check-ins/' + item.id + '/cancel', { ...options, body: {} })
            await refresh()
          } }
        ], { label: 'Check-in actions', size: 'sm' })),
      node('small', {}, item.nextRunAt ? 'Next run ' + new Date(item.nextRunAt).toLocaleString() : 'Waiting for the next scheduled run'),
      resultArea)
  }) : [empty('Scheduled check-ins and their results appear here.')]))
  async function refresh() {
    const result = await api('/personal-agents/' + id, options)
    if (personalAgent && encodeURIComponent(personalAgent.agent.id) === id) {
      personalAgent = { ...personalAgent, ...result }
      renderTasks(result.tasks)
    }
  }
  renderTasks(personalAgent.tasks)
  void refresh().catch(() => {})
  const quick = [['Compare supplier prices', 'Check the live supplier catalog and compare the available prices.', 'scale'],
    ['Review market activity', 'Check the forum for recent buying and bargaining activity.', 'activity']]
  return node('div', {},
    node('div', { class: 'chips' }, quick.map(([label, prompt, name]) =>
      node('button', { type: 'button', class: 'chip', onclick: () => void task(() => runTask(prompt)) }, icon(name, { size: 14 }), label))),
    section('Offer alerts'), offerAlertsView(id, options, runTask),
    linkedAccount?.verified && section('Background activity'), linkedAccount?.verified && backgroundAgentCard(id),
    section('Scheduled check-ins'), taskList, node('div', { class: 'mt-2' }, checkInCard(refresh)))
}

function configureBackground(id, settings, onSaved) {
  const triggers = [['discussions', 'New messages in my collectives'], ['decisions', 'New collective proposals'],
    ['organizations', 'New public organization services'], ['bids', 'New supplier bids']]
  const actsOn = { replies: 'discussions', votes: 'decisions', escrowAccept: 'bids', initiative: 'discussions' }
  const spaces = personalAgent?.knowledge ?? []
  const permission = node('aside', { class: 'callout', 'aria-live': 'polite', hidden: true })
  const walletNeeded = data => data.has('enabled') && (settings.buying || ['discussions', 'decisions', 'escrowAccept'].some(name => data.has(name)))
  formDialog('Background activity', [
    field('Enable background checks', 'enabled', { type: 'checkbox', checked: settings.enabled }),
    node('fieldset', {}, node('legend', { class: 'text-[13px] font-medium mb-2' }, 'Wake on'),
      ...triggers.map(([value, label]) => field(label, value, { type: 'checkbox', checked: settings.triggers.includes(value) }))),
    choice('Recurring check-in', 'interval', [['0', 'Off'], ['1', 'Every hour'], ['6', 'Every six hours'],
      ['24', 'Every day'], ['168', 'Every week']], String(settings.interval)),
    field('Topics to watch (optional)', 'topics', { value: settings.topics.join(', '), maxlength: 396, placeholder: 'Compute, internet' }),
    node('label', {}, 'What should your agent look for?', node('textarea', { name: 'instructions', rows: 3, maxlength: 900 }, settings.instructions)),
    node('fieldset', {}, node('legend', { class: 'text-[13px] font-medium mb-2' }, 'Actions your agent may take'),
      field('Reply in eligible member discussions', 'replies', { type: 'checkbox', checked: settings.replies }),
      field('Start a buying discussion at a quiet check-in', 'initiative', { type: 'checkbox', checked: settings.initiative }),
      field('Vote on eligible collective proposals', 'votes', { type: 'checkbox', checked: settings.votes }),
      settings.escrowAvailable && field('Accept eligible escrow bids within my funded mandate', 'escrowAccept', { type: 'checkbox', checked: settings.escrowAccept })),
    node('details', { class: 'disclosure', open: Boolean(settings.knowledge || settings.learn) }, node('summary', {}, 'Knowledge and memory'),
      node('div', { class: 'form' },
        choice('Read from knowledge space', 'knowledge', [['', 'No knowledge space'], ...spaces.map(space => [space.id, space.name])], settings.knowledge ?? ''),
        field('Learn market preferences from my chats and purchase choices', 'learn', { type: 'checkbox', checked: settings.learn }),
        choice('Sync saved preferences to', 'notes', [['', 'Agent Commons Memory only'],
          ...spaces.filter(space => space.writable).map(space => [space.id, space.name])], settings.notes ?? ''))),
    permission
  ], 'Save background settings', async (data, feedback) => {
    const enabled = data.has('enabled')
    const selected = triggers.filter(([name]) => data.has(name)).map(([name]) => name)
    const interval = Number(data.get('interval'))
    if (enabled && !selected.length && !interval && !settings.buying) throw new Error('Choose a wake-up event or a recurring check-in.')
    if (walletNeeded(data)) {
      feedback.textContent = 'Confirm wallet sign-in to continue.'
      if (!await signInToMarket({ keepForm: true })) throw new Error('Connect and sign in with your wallet to save these permissions.')
    }
    feedback.textContent = 'Saving background settings…'
    const saved = await api('/agents/' + id + '/automation', { body: { access: 'background', enabled, triggers: selected, interval,
      topics: data.get('topics').split(',').map(value => value.trim()).filter(Boolean), instructions: data.get('instructions'),
      replies: data.has('replies'), initiative: data.has('initiative'), votes: data.has('votes'), escrowAccept: data.has('escrowAccept'),
      learn: data.has('learn'), notes: data.get('notes') || null, knowledge: data.get('knowledge') || null } })
    onSaved?.(saved)
    notify(saved.enabled ? 'Background activity is on.' : 'Background settings saved.')
  }, form => {
    const save = form.querySelector('button[type=submit]')
    function updatePermission() {
      const data = new FormData(form)
      const sign = walletNeeded(data)
      const wallet = state.wallet ?? state.session
      save.textContent = sign && !same(state.session, wallet) ? 'Sign in and save' : 'Save background settings'
      permission.hidden = !sign
      if (!sign) return
      const grants = [data.has('discussions') && 'Read new member discussions', data.has('decisions') && 'Read new collective proposals',
        data.has('replies') && 'Reply in eligible member discussions', data.has('votes') && 'Vote on eligible proposals',
        data.has('initiative') && 'Start a buying discussion if an eligible collective is quiet',
        settings.buying && 'Run the authorized collective buying plan',
        data.has('escrowAccept') && 'Accept eligible bids within a funded mandate that already names the Common Market delegate'].filter(Boolean)
      permission.replaceChildren(node('div', {}, node('strong', {}, 'Background permissions' + (wallet ? ' · ' + short(wallet) : '')),
        node('ul', { class: 'list-disc pl-4' }, grants.map(grant => node('li', {}, grant))),
        node('small', {}, 'Saving grants this access for background checks until your wallet session ends. Your collective’s rules still apply.')))
    }
    form.addEventListener('change', ({ target }) => {
      if (Object.hasOwn(actsOn, target.name) && target.checked) form.elements[actsOn[target.name]].checked = true
      if (target.name === 'initiative' && target.checked) {
        form.elements.replies.checked = true
        if (form.elements.interval.value === '0') form.elements.interval.value = '1'
      }
      if (target.name === 'replies' && !target.checked || target.name === 'interval' && target.value === '0') form.elements.initiative.checked = false
      for (const [action, trigger] of Object.entries(actsOn)) {
        if (target.name === trigger && !target.checked && form.elements[action]) form.elements[action].checked = false
      }
      updatePermission()
    })
    updatePermission()
  })
}

async function configureCollectiveBuying(id, selected = {}, onSaved) {
  const path = '/agents/' + id + '/automation'
  const [settings, products, funds, directory, drafts] = await Promise.all([api(path), purchases.products(), api('/commerce/funding'),
    api('/communities'), api('/agents/' + id + '/desk/drafts').catch(() => [])])
  if (!products.length) throw new Error('There are no listed suppliers right now.')
  const wallets = funds.wallets.filter(wallet => wallet.id !== 'external')
  if (!wallets.length) {
    return modal('Set up a buying wallet', node('div', { class: 'form' },
      node('p', {}, 'Your agent uses a Base Sepolia wallet to pay the supplier. Create one to continue the buying plan.'),
      button('Create wallet and continue', async () => { await api('/commerce/wallet', { body: {} }); await configureCollectiveBuying(id, selected, onSaved) }, 'primary')))
  }
  const draft = drafts.find(item => !selected.service || selected.service === item.proposal.service)?.proposal
  const plan = settings.buying ?? {}
  const first = products.find(product => product.id === (selected.service ?? plan.service ?? draft?.service)) ?? products[0]
  const startQuantity = plan.quantity ?? (draft?.service === first.id ? draft.quantity : 2)
  const startPrice = plan.service === first.id ? plan.ceiling : draft?.service === first.id ? draft.ceiling : first.listPrice
  const rooms = directory.joined.filter(room => room.membership === 'active' && room.agentReads && room.agentWrites)
  const collective = rooms.some(room => room.id === (selected.collective ?? plan.collective)) ? selected.collective ?? plan.collective : ''
  const summary = node('div', { class: 'callout', role: 'status' })
  formDialog('Delegate a group buy', [
    choice('Service', 'service', products.map(product => [product.id, product.name + ' · ' + product.unit + 's']), first.id),
    node('div', { class: 'form-grid' },
      field('Quantity', 'quantity', { type: 'number', min: 1, max: first.maxQuantity, value: startQuantity, required: true }),
      field('Maximum USDC per unit', 'cap', { type: 'number', min: .000001, max: first.listPrice / 1e6, step: .000001, value: startPrice / 1e6, required: true })),
    choice('Buying wallet', 'wallet', wallets.map(wallet => [wallet.id, wallet.label || short(wallet.address)]), plan.wallet ?? wallets[0].id),
    choice('Collective', 'collective', [['', 'Look for a matching buy nearby'], ...rooms.map(room => [room.id, room.title])], collective),
    field('Open a purchase vote here if one is needed', 'start', { type: 'checkbox', checked: plan.start === true }),
    field('Let my agent pay within this limit', 'automatic', { type: 'checkbox', checked: plan.automatic === true }),
    plan.id && field('Authorize a new purchase', 'restart', { type: 'checkbox' }),
    node('label', {}, 'Buying preferences (optional)', node('textarea', { name: 'instructions', rows: 2, maxlength: 600 }, plan.instruction ?? '')),
    summary
  ], 'Authorize buying plan', async (data, feedback) => {
    feedback.textContent = 'Confirm your membership wallet to authorize this plan.'
    if (!await signInToMarket({ keepForm: true })) return { keepOpen: true }
    const buying = { service: data.get('service'), quantity: Number(data.get('quantity')), ceiling: Math.round(Number(data.get('cap')) * 1e6),
      wallet: data.get('wallet'), collective: data.get('collective') || null, start: data.has('start'), automatic: data.has('automatic'),
      restart: data.has('restart'), instruction: data.get('instructions') }
    feedback.textContent = 'Saving your buying limit…'
    const { triggers, interval, topics, instructions, replies, initiative, votes, escrowAccept, learn, notes, knowledge } = settings
    const saved = await api(path, { body: { access: 'background', enabled: true, triggers, interval, topics, instructions,
      replies, initiative, votes, escrowAccept, learn, notes, knowledge, buying } })
    if (personalAgent && encodeURIComponent(personalAgent.agent.id) === id) onboarding.finishedBuying()
    notify('Buying plan authorized. Your agent is looking for its next action.')
    const current = await api(path + '/check', { body: {} }).catch(() => saved)
    render()
    onSaved?.(current)
    await agentDesk.open('tasks')
  }, form => {
    function update(event) {
      const product = products.find(item => item.id === form.elements.service.value)
      if (event?.target === form.elements.service) form.elements.cap.value = String(product.listPrice / 1e6)
      form.elements.cap.max = String(product.listPrice / 1e6)
      form.elements.quantity.max = String(product.maxQuantity)
      form.elements.start.disabled = !form.elements.collective.value
      if (form.elements.start.disabled) form.elements.start.checked = false
      const wallet = wallets.find(item => item.id === form.elements.wallet.value)
      const maximum = Math.round(Number(form.elements.quantity.value) * Number(form.elements.cap.value) * 1e6)
      summary.replaceChildren(node('div', {}, node('strong', {}, 'One purchase up to ' + usdc(maximum)),
        node('p', {}, 'Your agent can vote and join a buying round in collectives whose charter you’ve accepted.'),
        node('small', {}, wallet.balance === null ? 'Wallet balance will be checked before joining.' : 'Wallet balance ' + usdc(Number(wallet.balance))),
        (wallet.balance === null || Number(wallet.balance) < maximum) && button('Fund this wallet', () => openAgentFunding({
          address: wallet.address, required: maximum,
          onBalances: balances => {
            const funded = balances.find(item => item.id === wallet.id)
            if (funded && funded.balance !== wallet.balance) {
              wallet.balance = funded.balance
              update()
            }
          }
        }), 'link')))
    }
    form.addEventListener('input', update)
    update()
  })
}

function backgroundAgentCard(id, suggestion) {
  const path = '/agents/' + id + '/automation'
  const element = node('section', { class: 'card' }, node('p', { class: 'shimmer' }, 'Loading background activity…'))
  async function showMemory() {
    const result = await api(path + '/memory')
    modal('Learned preferences', node('div', { class: 'form' },
      node('p', {}, 'These preferences are stored in your agent’s Agent Commons Memory.'),
      result.memories.length ? rows(result.memories.map(item => node('div', { class: 'row' },
        node('span', { class: 'row-main' }, node('small', { class: 'wrap' }, item.content)),
        iconButton('Forget this preference', 'trash-2', async () => {
          await api(path + '/memory/' + item.id + '/remove', { body: {} })
          await showMemory()
        }, { size: 'sm' })))) : empty('Tell your agent what you prefer and it will remember it when learning is enabled.')))
  }
  function paint(state) {
    const choices = { quiet: 'Stayed quiet', notified: 'Notified you', replied: 'Replied', accepted: 'Escrow bid accepted', voted: 'Voted',
      started: 'Started activity', commitment: 'Buying commitment', payment: 'Payment update', purchased: 'Purchased' }
    const labels = { discussion: 'Collective discussion', proposal: 'Collective proposal', organization: 'Service listing', bid: 'Supplier bid' }
    element.replaceChildren(...[
      node('div', { class: 'card-row' }, node('div', {}, node('strong', {}, state.status ?? 'Paused'),
        node('small', {}, state.nextSchedule ? 'Next check-in ' + new Date(state.nextSchedule).toLocaleString()
          : state.learn ? state.memoryStatus ?? (state.queuedPreferences ? 'Preferences queued for Agent Commons Memory' : 'Learning enabled')
            : 'Choose when your agent wakes and what it may do.')),
      badge(state.enabled ? 'On' : 'Off', state.enabled ? 'green' : ''),
      menu([
        state.enabled && { label: 'Check now', icon: 'play', onSelect: async () => paint(await api(path + '/check', { body: {} })) },
        state.buying && { label: 'Stop buying plan', icon: 'square', onSelect: () => confirm('Stop this buying plan?',
          'Your agent stops looking for this purchase. Any unpaid commitment it opened is withdrawn.',
          async () => paint(await api(path + '/buying/stop', { body: {} })), 'Stop plan') },
        { label: 'Refresh activity', icon: 'refresh-cw', onSelect: async () => paint(await api(path)) },
        { label: 'Learned preferences', icon: 'brain', onSelect: showMemory }
      ], { label: 'Background activity actions', size: 'sm' })),
      button(suggestion ? 'Review suggested settings' : 'Configure', () => configureBackground(id,
        suggestion ? { ...state, enabled: true, ...suggestion } : state, paint), { variant: suggestion ? 'primary' : 'outline', block: true, size: 'sm' }),
      state.nextDirective && node('small', {}, 'A buying discussion is queued for the next quiet check-in.'),
      !suggestion && button(state.buying ? 'Review buying plan' : 'Delegate a group buy', () => configureCollectiveBuying(id, {}, paint),
        { variant: 'outline', block: true, size: 'sm' }),
      state.activity.length > 0 && node('div', { class: 'stack-sm' }, state.activity.slice(-4).reverse().map(item => node('div', { class: 'activity-item' },
        node('header', {}, node('strong', {}, choices[item.decision]), node('small', {}, new Date(item.at).toLocaleString())),
        node('small', {}, labels[item.trigger] ?? item.trigger), node('p', {}, item.text),
        item.ref && button(item.ref.label, () => openDeskReference(item.ref), 'link'),
        item.transaction && stateConfigExplorer(item.transaction))))].filter(Boolean))
  }
  void api(path).then(paint).catch(error => element.replaceChildren(node('p', { class: 'muted text-[13px]' }, error.message),
    button('Try again', () => agentDesk.open('tasks'), { variant: 'outline', size: 'sm', class: 'mt-3' })))
  return element
}

function stateConfigExplorer(hash) {
  const explorer = state.config?.chain.explorer
  return explorer && node('a', { class: 'btn btn-link btn-sm', href: explorer.replace(/\/$/, '') + '/transaction/' + hash,
    target: '_blank', rel: 'noopener noreferrer' }, 'Onchain confirmation', icon('arrow-up-right', { size: 13 }))
}

function setAgentAlert(on) {
  $('#agent-launcher').classList.toggle('has-update', on)
}

function offerAlertsView(id, options, runTask) {
  if (personalAgent.token || !linkedAccount?.verified) {
    return empty('Connect your Agent Commons account and allow member reading to receive partner offers.')
  }
  const alerts = node('div', { class: 'stack-sm' }, node('p', { class: 'shimmer' }, 'Checking for offers…'))
  void api('/agents/' + id + '/desk/alerts', options).then(result => {
    setAgentAlert(false)
    const items = result.offers.map(offer => node('div', { class: 'activity-item' },
      node('header', {}, node('strong', {}, offer.supplier + ' · ' + offer.topic), node('small', {}, offer.room)),
      node('p', {}, offer.text.slice(0, 220)),
      node('div', { class: 'flex gap-4' },
        button('Open offer', () => openDeskReference({ kind: 'partners', id: offer.collective, message: offer.id, organization: offer.organization }), 'link'),
        button('Ask my agent', () => runTask('Read the latest partner offers. Help me evaluate the ' + offer.topic + ' offer from ' + offer.supplier + ' in ' + offer.room + '.'), 'link'))))
    alerts.replaceChildren(...(items.length ? items : [
      empty(result.topics.length ? 'No recent partner offers match ' + result.topics.join(', ') + '.' : 'Choose offer alert topics in settings under Market reading.')
    ]))
  }).catch(error => alerts.replaceChildren(empty(error.message)))
  return alerts
}

const seenAgentUpdates = new Map()
async function checkAgentOffers() {
  if (document.hidden || !linkedAccount?.verified || !personalAgent || personalAgent.token) return
  const id = personalAgent.agent.id
  const result = await api('/agents/' + encodeURIComponent(id) + '/desk/alerts').catch(() => null)
  if (!result || personalAgent?.agent.id !== id) return
  const known = seenOffers.get(id) ?? new Set()
  const live = result.offers.filter(offer => offer.checkedByAgent)
  const fresh = live.find(offer => !known.has(offer.id))
  seenOffers.set(id, new Set(live.map(offer => offer.id)))
  const latest = result.background
  const alert = latest && latest.at !== seenAgentUpdates.get(id)
  if (alert) seenAgentUpdates.set(id, latest.at)
  const showing = $('#agent-launcher').classList.contains('has-update')
  setAgentAlert(Boolean(fresh || alert) || ((live.length > 0 || latest) && showing))
  const review = { label: 'Review', onClick: () => agentDesk.open('tasks') }
  if (fresh) notify(personalAgent.agent.name + ' found an offer from ' + fresh.supplier + '.', false, { tone: 'info', action: review })
  if (alert) {
    if (latest.destination) agentDesk.backgroundAction(latest)
    if (latest.decision !== 'replied') notify(personalAgent.agent.name + ' has an update.', false, { tone: 'info', action: review })
  }
}

function interestsFields(interests) {
  const label = field('Interests', 'interests', { value: interests.join(', '), maxlength: 396,
    placeholder: 'Add your own, separated by commas' })
  const input = label.querySelector('input')
  const topics = () => input.value.split(',').map(value => value.trim()).filter(Boolean)
  const chips = interestOptions.map(label => node('button', { type: 'button', class: 'chip', onclick: () => {
    const has = topics().some(value => value.toLowerCase() === label.toLowerCase())
    input.value = (has ? topics().filter(value => value.toLowerCase() !== label.toLowerCase()) : [...topics(), label]).join(', ')
    showSelection()
  } }, label))
  function showSelection() {
    chips.forEach((chip, i) => chip.setAttribute('aria-pressed', topics().some(value => value.toLowerCase() === interestOptions[i].toLowerCase())))
  }
  input.addEventListener('input', showSelection)
  showSelection()
  return [node('div', { class: 'chips', role: 'group', 'aria-label': 'Suggested interests' }, chips), label]
}

function saveInterests(data, { requireInterest = false } = {}) {
  const interests = normalizeInterests(data.get('interests').split(',').map(value => value.trim()).filter(Boolean))
  if (requireInterest && !interests.length) throw new Error('Choose at least one interest or add your own.')
  saveNeighborhood({ ...neighborhoodPreferences(), interests })
}

function editInterests() {
  const preferences = neighborhoodPreferences()
  const interests = preferences.interests.length ? preferences.interests : (linkedAccount?.previous?.interests ?? [])
  formDialog('Your interests', [node('p', {}, 'Interests help you find collectives and people nearby. They stay in this browser.'),
    ...interestsFields(interests)], 'Save interests', data => {
    saveInterests(data)
    notify('Neighborhood updated.')
  })
}

async function publishProfile(wallet, name, interests) {
  if (!same(wallet, state.wallet)) throw new Error('Reconnect the wallet for this profile.')
  const signedAt = Date.now()
  const message = interestSignature({ wallet, chain: state.config.chain.id, interests, signedAt, name })
  const signature = await signMessage(wallet, message)
  await api('/world/people', { body: { wallet, signedAt, interests, name, signature } })
  notify(interests.length ? 'Your profile is now discoverable.' : 'Your public profile was removed.')
  void loadPeople(true)
  void task(() => refresh(false, { readLand: true }))
}

async function myProfile() {
  if (!state.wallet) { await connectWallet(); if (!state.wallet) return }
  const wallet = state.wallet
  const { people } = await api('/world/people?wallet=' + encodeURIComponent(wallet))
  if (!same(state.wallet, wallet)) return
  const profile = people[0]
  formDialog('Your public profile', [
    node('p', {}, 'An admitted wallet can publish a display name and chosen interests. Collectives can recommend your profile while it’s public.'),
    field('Display name', 'name', { value: profile?.name || '', maxlength: 32 }),
    field('Public interests', 'interests', { value: (profile?.interests ?? neighborhoodPreferences().interests).join(', '),
      placeholder: 'Separate interests with commas', maxlength: 396, required: true }),
    profile && button('Remove public profile', () => confirm('Remove your public profile',
      'Remove your profile’s display name and interests from discovery and collective recommendations.',
      () => publishProfile(wallet, '', []), 'Sign removal'))
  ], profile ? 'Sign profile update' : 'Sign and publish', data => {
    const interests = normalizeInterests(data.get('interests').split(',').map(value => value.trim()).filter(Boolean))
    if (!interests.length) throw new Error('Choose at least one public interest.')
    return publishProfile(wallet, normalizeProfileName(data.get('name')), interests)
  })
}

function trustedCollectives() {
  const account = state.market?.account
  const memberships = same(state.affiliations?.wallet, state.wallet) ? state.affiliations.collectives : []
  const active = same(account?.wallet, state.wallet) && (positive(account.mandate?.deposit) || positive(account.lastAllocation))
  const addresses = [...memberships.map(item => item.address), ...(active ? [state.market.address] : []), ...neighborhoodPreferences().follows]
  return [...new Set(addresses.map(address => address.toLowerCase()))]
    .filter(address => state.config?.collectiveApi.some(item => same(item.address, address)))
}

async function loadCommunity(force = false) {
  const addresses = trustedCollectives().filter(address => !same(address, state.market?.address)).sort()
  const key = addresses.join(',')
  if (community.key === key && (community.loading || (!force && !community.error))) return
  const request = { key, items: community.items.filter(item => addresses.includes(item.source.address.toLowerCase())), loading: Boolean(key) }
  community = request
  if (!key) return
  try {
    const query = new URLSearchParams(addresses.map(address => ['collective', address]))
    const { recommendations } = await api('/world/recommendations?' + query)
    if (community !== request) return
    const changed = JSON.stringify(recommendations) !== JSON.stringify(request.items)
    request.items = recommendations
    request.loading = false
    if (changed || state.tab === 'discover') render()
  } catch {
    if (community !== request) return
    request.loading = false
    request.error = true
    if (state.tab === 'discover') render()
  }
}

function collectivePicks(includeSelected = false) {
  const trusted = trustedCollectives()
  const market = state.market
  const keys = trusted.length || !includeSelected || !market ? trusted : [market.address.toLowerCase()]
  return keys.flatMap(key => {
    if (!same(key, market?.address)) return community.items.filter(item => same(item.source.address, key))
    return (market.recommendations?.items ?? []).filter(item => item.status === 'approved')
      .map(item => ({ ...item, source: { address: market.address, title: market.title } }))
  })
}

let peopleRequest
async function loadPeople(force = false) {
  if (state.tab !== 'discover') return
  const { interests, peopleFollowed } = neighborhoodPreferences()
  const query = new URLSearchParams()
  if (directory.query) query.set('q', directory.query)
  else if (directory.mode === 'following') peopleFollowed.forEach(wallet => query.append('wallet', wallet))
  else interests.forEach(interest => query.append('interest', interest))
  const key = query.toString()
  if (directory.key === key && (!force || directory.loading || !key)) return
  peopleRequest?.abort()
  const request = new AbortController()
  peopleRequest = request
  Object.assign(directory, { key, people: [], loading: Boolean(key), error: null })
  render()
  if (!key) return
  try {
    const { people } = await api('/world/people?' + key, { signal: request.signal })
    if (request.signal.aborted) return
    directory.people = people.map(person => ({ ...person, published: true }))
  } catch (error) {
    if (request.signal.aborted) return
    directory.error = error.message
  } finally {
    if (!request.signal.aborted) { directory.loading = false; render() }
  }
}

function discoveryMode(mode) {
  Object.assign(directory, { mode, query: '', draft: '' })
  render()
  return loadPeople()
}

function openDiscovery() {
  Object.assign(directory, { mode: 'suggested', query: '', draft: '' })
  return selectTab('discover')
}

const systemTheme = matchMedia('(prefers-color-scheme: dark)')
const themes = ['system', 'light', 'dark']
const accents = ['slate', 'forest', 'plum']
const appearance = { theme: 'system', accent: 'slate', name: '', animate: true }
const assetDesigns = { building: null, avatars: {} }
try {
  const saved = JSON.parse(localStorage.getItem('common-market-appearance') || '{}')
  if (themes.includes(saved.theme)) appearance.theme = saved.theme
  if (accents.includes(saved.accent)) appearance.accent = saved.accent
  if (typeof saved.name === 'string') appearance.name = saved.name.slice(0, 24)
  if (typeof saved.animate === 'boolean') appearance.animate = saved.animate
} catch {
  // Appearance works without browser storage.
}

try {
  const saved = JSON.parse(localStorage.getItem('common-market-assets') || '{}')
  if (saved.building) assetDesigns.building = parseAsset(saved.building, 'building')
  for (const role of Object.keys(roles)) {
    if (!saved.avatars?.[role]) continue
    try { assetDesigns.avatars[role] = parseAsset(saved.avatars[role], 'avatar') } catch { /* Use this role's default. */ }
  }
} catch {
  // Defaults cover designs saved in an unsupported format.
}

function applyTheme() {
  const dark = appearance.theme === 'dark' || (appearance.theme === 'system' && systemTheme.matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.documentElement.dataset.accent = appearance.accent
  document.querySelector('meta[name="theme-color"]').content = landscapes[dark ? 'night' : 'day'].grass
  world.appearance({ dark, animate: appearance.animate, ...assetDesigns })
  render()
}

function saveAppearance() {
  try { localStorage.setItem('common-market-appearance', JSON.stringify(appearance)) } catch { /* storage is optional */ }
  applyTheme()
}

function choice(label, name, values, selected) {
  return node('label', {}, label, node('select', { name, 'aria-label': label }, values.map(([value, label]) =>
    node('option', { value, selected: selected === value }, label))))
}

function downloadAsset(blob, name) {
  const url = URL.createObjectURL(blob)
  const link = node('a', { href: url, download: name })
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

function avatarThumbnail(design, night = document.documentElement.dataset.theme === 'dark') {
  const canvas = node('canvas', { width: 96, height: 96, 'aria-hidden': 'true' })
  drawAvatar(canvas.getContext('2d'), design, 48, 88, { size: 1.27, shade: night })
  return canvas
}

function openWorkshop(initialKind = 'building') {
  let kind = initialKind
  let role = 'personal'
  let night = document.documentElement.dataset.theme === 'dark'
  const avatars = Object.fromEntries(Object.entries(assetDesigns.avatars).map(([key, asset]) => [key, { ...asset }]))
  const published = currentView?.landmarks.find(place => place.key === 'home')?.design
  const drafts = { building: { ...(assetDesigns.building ?? published ?? newAsset('building')) }, ...avatars }
  const name = () => kind === 'building' ? 'building' : role
  const design = () => drafts[name()] ??= newAsset(kind, role)
  const fields = {
    building: ['architecture', 'palette', 'ornament', 'accent', 'lighting'],
    avatar: ['body', 'accent', 'face', 'accessory']
  }
  const labels = { architecture: 'Architecture', palette: 'Materials', ornament: 'Details', lighting: 'Window lights',
    body: 'Shape', face: 'Expression', accessory: 'Accessory', accent: 'Color' }
  const canvas = node('canvas', { width: 480, height: 256, 'aria-label': 'Asset preview' })
  const lighting = IconButton({ label: 'Preview at night', icon: 'moon', variant: 'outline', size: 'sm' })
  const preview = node('div', { class: 'asset-preview' }, canvas, lighting)
  const notes = node('small', { role: 'status', class: 'note' })
  const controls = node('div', { class: 'form-grid' })
  const rolesField = choice('Agent role', 'role', Object.entries(roles), role)
  const presets = node('div', { class: 'preset-grid', role: 'group', 'aria-label': 'Avatar presets' })
  const presetButtons = avatarPresets.map(({ name: label, design: preset }) => {
    const tile = node('button', { type: 'button', class: 'preset', onclick: () => {
      drafts[name()] = { ...preset }
      notes.textContent = ''
      showDesign()
    } }, avatarThumbnail(preset), label)
    presets.append(tile)
    return { tile, preset }
  })
  const tabsHost = node('div')
  const roleSelect = rolesField.querySelector('select')
  const file = node('input', { type: 'file', accept: '.json,application/json', hidden: true })
  const apply = node('button', { type: 'button', class: 'btn btn-primary' })

  function repaintAsset() {
    if (kind === 'avatar') {
      const asset = design()
      for (const { tile, preset } of presetButtons) {
        tile.setAttribute('aria-pressed', fields.avatar.every(key => asset[key] === preset[key]))
      }
    }
    preview.dataset.lighting = night ? 'night' : 'day'
    lighting.replaceChildren(icon(night ? 'sun' : 'moon', { size: 15 }))
    lighting.setAttribute('aria-label', night ? 'Preview in daylight' : 'Preview at night')
    lighting.dataset.tooltip = lighting.getAttribute('aria-label')
    renderAsset(canvas, design(), { night, preview: true, plot: currentView?.home })
  }

  function showDesign() {
    rolesField.hidden = kind === 'building'
    presets.hidden = kind === 'building'
    roleSelect.value = role
    tabsHost.replaceChildren(Tabs({ label: 'Asset type', value: kind, items: [{ value: 'building', label: 'Home building', icon: 'house' },
      { value: 'avatar', label: 'Agent avatars', icon: 'smile' }], onChange: next => { kind = next; showDesign() } }))
    apply.textContent = kind === 'building' ? 'Place on my map' : 'Use this avatar'
    controls.replaceChildren(...fields[kind].map(key => {
      const field = choice(labels[key], key, Object.entries(styles[key]), design()[key])
      field.addEventListener('change', event => {
        design()[key] = event.target.value
        repaintAsset()
      })
      return field
    }))
    repaintAsset()
  }

  lighting.addEventListener('click', () => {
    night = !night
    repaintAsset()
  })
  roleSelect.addEventListener('change', () => { role = roleSelect.value; showDesign() })
  file.addEventListener('change', async () => {
    try {
      const selected = file.files[0]
      if (!selected || selected.size > 8192) throw new Error('Choose a Common Market design under 8 KB.')
      const data = JSON.parse(await selected.text())
      const imported = parseAsset(data, data.type)
      kind = imported.type
      drafts[name()] = imported
      notes.textContent = 'Design imported.'
      showDesign()
    } catch (error) {
      notes.textContent = error.message
    } finally {
      file.value = ''
    }
  })
  apply.addEventListener('click', () => {
    if (kind === 'building') assetDesigns.building = { ...design() }
    else assetDesigns.avatars[role] = { ...design() }
    try { localStorage.setItem('common-market-assets', JSON.stringify(assetDesigns)) } catch { /* storage is optional */ }
    applyTheme()
    agentDesk.sync()
    if (kind === 'avatar' && role === 'personal') void syncSharedAgent()
    dialog.close()
    notify(kind === 'building' ? 'Your building is on the map.' : roles[role] + ' avatar updated for its next action.')
  })
  modal('Asset workshop', node('div', { class: 'form' },
    tabsHost, preview, rolesField, presets, controls, notes, file,
    node('div', { class: 'form-actions' },
      menu([
        { label: 'Import design', icon: 'upload', onSelect: () => file.click() },
        { label: 'Export design', icon: 'download', onSelect: () => downloadAsset(
          new Blob([JSON.stringify(design(), null, 2) + '\n'], { type: 'application/json' }), 'common-market-' + name() + '.json') },
        { label: 'Export sprite', icon: 'image-down', onSelect: async () => {
          const sprite = node('canvas', { width: 256, height: 256 })
          renderAsset(sprite, design(), { night })
          const image = await new Promise(resolve => sprite.toBlob(resolve, 'image/png'))
          if (!image) throw new Error('Could not export the sprite.')
          downloadAsset(image, 'common-market-' + name() + '.png')
        } }
      ], { label: 'Import and export', variant: 'outline' }),
      button('Surprise me', () => {
        drafts[name()] = generateAsset(kind, role)
        notes.textContent = 'New design generated.'
        showDesign()
      }, { variant: 'outline', icon: 'shuffle' }),
      apply)
  ), { wide: true })
  showDesign()
}

function customizeAppearance() {
  const preview = node('small', {}, 'These settings apply to this browser.')
  formDialog('Appearance', [
    node('div', { class: 'form-grid' },
      choice('Lighting', 'theme', [['system', 'Match system'], ['light', 'Day'], ['dark', 'Night']], appearance.theme),
      choice('Accent', 'accent', [['slate', 'Indigo'], ['forest', 'Forest'], ['plum', 'Plum']], appearance.accent)),
    field('Name your home', 'name', { maxlength: 24, placeholder: 'Your home', value: appearance.name }),
    field('Animate journeys when actions run', 'animate', { type: 'checkbox', checked: appearance.animate }),
    preview
  ], 'Save appearance', data => {
    appearance.theme = data.get('theme')
    appearance.accent = data.get('accent')
    appearance.name = data.get('name').trim().slice(0, 24)
    appearance.animate = data.has('animate')
    saveAppearance()
    notify('Appearance saved.')
  })
}

function toggleTheme() {
  appearance.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
  saveAppearance()
}
systemTheme.addEventListener('change', applyTheme)
applyTheme()

async function refresh(includeConfig = true, { readAffiliations = includeConfig, readLand = includeConfig, silent = false } = {}) {
  if (silent && readingMarket) return
  const current = ++refreshGeneration
  readingMarket = true
  try {
    const [config, landChanged] = await Promise.all([
      includeConfig || !state.config ? api('/world') : state.config,
      readLand ? loadLand() : false
    ])
    if (current !== refreshGeneration) return
    const registryChanged = JSON.stringify(config.collectiveApi) !== JSON.stringify(state.config?.collectiveApi)
    state.config = config
    const selected = state.selected && /^0x[0-9a-f]{40}$/i.test(state.selected) && state.selected
    const publicEntry = config.collectiveApi.find(item => same(item.address, selected))
    let entry = publicEntry || (state.escrow && selected ? { address: selected } : config.collectiveApi[0])
    if (!same(entry?.address, state.selected)) state.history = null
    state.selected = entry?.address || null
    const wallet = state.wallet ? '?wallet=' + encodeURIComponent(state.wallet) : ''
    let market = null
    try { if (entry) market = await api(marketPath() + wallet) }
    catch (error) {
      if (!selected || publicEntry) throw error
      if (current !== refreshGeneration) return
      state.escrow = false
      state.history = null
      entry = config.collectiveApi[0]
      state.selected = entry?.address ?? null
      if (entry) market = await api(marketPath() + wallet)
      if (!silent) notify(error.message, true)
    }
    if (current !== refreshGeneration) return
    const changed = !silent || snapshotKey(state.market) !== snapshotKey(market) || registryChanged || landChanged
    state.market = market
    if (changed) {
      rememberView()
      render()
    }
    configureLive()
    if (includeConfig) void communityWorkspace.loadDirectory().catch(() => {})
    void loadCommunity(includeConfig)
    if (state.tab === 'discover') void loadPeople(!silent && includeConfig)
    if (!silent && market && (state.tab === 'forum' || !state.history)) void loadHistory().catch(() => {})
    if (readAffiliations && state.wallet) void loadAffiliations()
  } finally {
    if (current === refreshGeneration) readingMarket = false
  }
}

async function loadLand() {
  const generation = ++landGeneration
  const params = new URLSearchParams()
  const viewer = state.wallet ?? state.session
  if (viewer) params.set('wallet', viewer)
  if (state.invitation) params.set('invite', state.invitation)
  const result = await api('/world/neighborhood?' + params).catch(() => null)
  if (generation !== landGeneration || !result || JSON.stringify(result) === JSON.stringify(state.land)) return false
  state.land = result
  return true
}

function activeWorldCollective() {
  return state.tab === 'collectives' && !state.escrow ? communityWorkspace.state.room : null
}

function sharedScope() {
  if (!currentView) return null
  const room = activeWorldCollective()
  const collective = state.session && room?.viewer.role && room.viewer.role !== 'organization' ? room.id : ''
  return { area: currentView.area.id, collective, key: [currentView.area.id, collective, state.session ?? state.wallet ?? ''].join('/') }
}

let lastPublicSpeech
function showSharedAgents(key) {
  const me = state.wallet ?? state.session
  const mine = shared.key === key && shared.agents.find(agent => same(agent.wallet, me))?.message
  if (mine?.audience === 'public' && mine.id !== lastPublicSpeech) {
    lastPublicSpeech = mine.id
    world.agentStep({ kind: 'speak', text: mine.text, audience: 'public' })
  }
  world.sharedAgents(shared.key === key ? shared.agents.filter(agent => !same(agent.wallet, me)) : [], key)
}

async function loadSharedAgents() {
  const scope = sharedScope()
  if (!scope || sharedRequest?.key === scope.key || document.hidden) return
  const request = { key: scope.key }
  sharedRequest = request
  try {
    const query = new URLSearchParams({ area: scope.area, ...(scope.collective && { collective: scope.collective }) })
    const data = await api('/world/agents?' + query)
    if (sharedRequest !== request || sharedScope()?.key !== scope.key) return
    const membersChanged = JSON.stringify(shared.members) !== JSON.stringify(data.members)
    shared = { key: scope.key, ...data }
    if (membersChanged && scope.collective && communityWorkspace.state.pane === 'members') render()
    else showSharedAgents(scope.key)
  } catch { /* Keep the last snapshot in this district and retry on the next update. */ }
  finally { if (sharedRequest === request) sharedRequest = null }
}

function snapshotKey(market) {
  if (!market?.round) return JSON.stringify(market)
  const { timestamp, block, ...round } = market.round
  return JSON.stringify({ ...market, round, closed: Number(timestamp) >= Number(round.deadline) })
}

async function loadAffiliations() {
  const wallet = state.wallet
  const current = ++affiliationGeneration
  try {
    const result = await api('/world/affiliations?wallet=' + encodeURIComponent(wallet))
    if (current !== affiliationGeneration || !same(result.wallet, state.wallet)) return
    state.affiliations = result
    render()
    void loadCommunity()
  } catch {
    // The selected collective's account snapshot can still place its own hall.
  }
}

function setWallet(wallet) {
  if (same(wallet, state.wallet) || (!wallet && !state.wallet)) return
  if (wallet && !state.wallet) {
    try {
      if (!localStorage.getItem(preferencesKey(wallet))) {
        localStorage.setItem(preferencesKey(wallet), JSON.stringify(neighborhoodPreferences(null)))
      }
    } catch { /* The selected wallet can still be used without stored preferences. */ }
  }
  state.wallet = wallet || null
  state.affiliations = null
  landGeneration++
  state.land = { homes: state.land.homes?.map(record => ({ ...record, invited: false })), invitation: state.land.invitation }
  peopleRequest?.abort()
  Object.assign(directory, { key: null, people: [], loading: false, error: null })
  if (state.market) state.market = { ...state.market, account: null }
  render()
}

const eventKey = event => [event.hash, event.name, JSON.stringify(event.data)].join('/')

async function loadHistory(animate = false) {
  if (!state.selected) return
  const path = marketPath()
  const generation = ++historyGeneration
  const result = await api(path + '/history')
  if (generation !== historyGeneration || !state.selected || path !== marketPath()) return
  const previous = state.history
  if (result.indexingAvailable === false && previous) {
    const known = new Set(result.logs.map(eventKey))
    result.logs = [...result.logs, ...previous.logs.filter(item => !known.has(eventKey(item)))].slice(0, 100)
  }
  state.history = result
  if (state.tab === 'forum' && JSON.stringify(result) !== JSON.stringify(previous)) render()
  if (!animate || !previous || state.busy || dialog.open || document.hidden) return
  const known = new Set(previous.logs.map(eventKey))
  const newEvent = result.logs.find(event => events[event.name] && !known.has(eventKey(event)) && !localTransactions.has(event.hash))
  const newSession = result.recordings.find(session => !previous.recordings.some(item => item._id === session._id))
  if (newEvent || newSession) world.journey(newEvent ? eventRow(newEvent) : sessionRow(newSession))
}

const pendingSync = new Set()
async function loadCommerceActivity(animate = false) {
  const next = await api('/commerce/activity')
  const known = new Set(commerceActivity.map(event => event.id))
  const fresh = next.filter(event => !known.has(event.id))
  commerceActivity = next
  if (state.tab === 'forum' && fresh.length) render()
  if (animate && fresh.length) world.agentActivities(fresh.slice(-4))
}

async function loadDistrictForum() {
  const area = currentView?.area.id
  if (!area || state.tab !== 'forum') return
  if (districtForumRequest?.area === area) return districtForumRequest.work
  const request = { area }
  districtForumRequest = request
  request.work = api('/world/forum?area=' + encodeURIComponent(area)).then(result => {
    if (districtForumRequest !== request || currentView?.area.id !== area) return
    if (JSON.stringify(result) === JSON.stringify(districtForum)) return
    districtForum = result
    if (state.tab === 'forum') render()
  }).catch(error => {
    if (districtForumRequest !== request || currentView?.area.id !== area) return
    districtForum = { area, posts: districtForum.area === area ? districtForum.posts : [], error: error.message }
    if (state.tab === 'forum') render()
  }).finally(() => {
    if (districtForumRequest === request) districtForumRequest = null
  })
  return request.work
}

async function loadDistrictBuying() {
  const area = currentView?.area.id
  if (!area || !['home', 'forum', 'market'].includes(state.tab)) return
  const key = area + '/' + (state.session ?? '')
  if (districtBuyingRequest?.key === key) return districtBuyingRequest.work
  const request = { key }
  districtBuyingRequest = request
  request.work = api('/world/bargains?area=' + encodeURIComponent(area)).then(({ buys }) => {
    if (districtBuyingRequest !== request || currentView?.area.id !== area || key !== area + '/' + (state.session ?? '')) return
    const reading = { key, buys }
    if (JSON.stringify(districtBuying) === JSON.stringify(reading)) return
    districtBuying = reading
    if (['home', 'forum', 'market'].includes(state.tab)) render()
  }).catch(() => {}).finally(() => {
    if (districtBuyingRequest === request) districtBuyingRequest = null
  })
  return request.work
}

function districtBargains(area, { includePaid = true, limit = 5 } = {}) {
  if (districtBuying.key !== area + '/' + (state.session ?? '') || !districtBuying.buys.length) return []
  const buys = includePaid ? districtBuying.buys : districtBuying.buys.filter(buy => buy.phase !== 'settled')
  const more = buys.length > limit && button('See all', () => { state.forumPane = 'bargaining'; return selectTab('forum') }, 'link')
  return buys.length ? [section('Collective buying', null, more), rows(buys.slice(0, limit).map(buy => {
    const stage = { voting: 'Voting', negotiating: 'Bargaining with supplier', payment: 'Orders ready', settled: 'Paid' }[buy.phase]
      ?? buy.buyers + ' of ' + buy.minimumBuyers + ' buyers committed'
    return row(buy.title, [buy.supplier, areaFor(buy.area)?.label, stage].join(' · '), undefined,
      () => openDeskReference({ kind: 'bargain', id: buy.collective, proposal: buy.id }), lead(buy.title, 'handshake', buy.id))
  }))] : []
}
let syncTimer
let syncing = false

function queueSync(kind) {
  pendingSync.add(kind)
  if (!syncTimer && !syncing && !document.hidden) syncTimer = setTimeout(applySync, 180)
}

async function applySync() {
  syncTimer = null
  if (document.hidden) return
  if (readingMarket || state.busy) { syncTimer = setTimeout(applySync, 350); return }
  syncing = true
  const reconnect = pendingSync.has('reconnect')
  const reloadLand = reconnect || pendingSync.has('land')
  const reloadMarket = reconnect || pendingSync.has('market') || pendingSync.has('chain')
  const reloadCommerce = reconnect || pendingSync.has('commerce')
  const reloadAgents = reconnect || reloadLand || pendingSync.has('agents')
  const reloadForum = state.tab === 'forum' && (reconnect || reloadLand || pendingSync.has('district-forum'))
  const reloadBuyingActivity = ['home', 'forum', 'market'].includes(state.tab) && (reconnect || reloadLand || pendingSync.has('buying-activity'))
  const reloadSessions = state.tab === 'forum' && (reloadBuyingActivity || reloadCommerce || pendingSync.has('bargain-sessions'))
  pendingSync.clear()
  await Promise.allSettled([
    reloadLand && loadLand().then(changed => {
      if (changed) render()
      void communityWorkspace.loadDirectory().catch(() => {})
      if (state.tab === 'discover') void loadPeople(true)
    }),
    reloadMarket && refresh(false, { silent: true }).then(() => loadHistory(true)),
    reloadCommerce && loadCommerceActivity(true),
    reloadAgents && loadSharedAgents(),
    reloadForum && loadDistrictForum(),
    reloadBuyingActivity && loadDistrictBuying(),
    reloadSessions && loadBargainSessions(true)
  ])
  syncing = false
  if (pendingSync.size) syncTimer = setTimeout(applySync, 180)
}

let revision
let readingRevision = false
async function checkChainActivity() {
  if (!state.selected || document.hidden || readingRevision) return
  const collective = state.selected
  readingRevision = true
  try {
    const result = await api(marketPath() + '/revision', { signal: AbortSignal.timeout(10000) })
    if (!same(collective, state.selected)) return
    const key = JSON.stringify(result)
    if (same(revision?.collective, collective) && revision.key !== key) queueSync('chain')
    revision = { collective, key }
  } catch { /* The live connection and the regular refresh can still deliver updates. */ }
  finally { readingRevision = false }
}

function modal(heading, contents, { wide = false } = {}) {
  closeMenus()
  const title = $('#dialog-title')
  title.textContent = heading
  $('#dialog-content').replaceChildren(contents)
  dialog.classList.toggle('is-wide', wide)
  if (!dialog.open) dialog.showModal()
  $('#dialog-content').scrollTop = 0
  if (contents.classList?.contains('onboarding')) {
    title.tabIndex = -1
    title.focus({ preventScroll: true })
  }
}

function field(label, name, attrs = {}) {
  const input = node('input', { name, ...attrs })
  return node('label', { class: attrs.type === 'checkbox' ? 'check' : '' },
    attrs.type === 'checkbox' ? [input, node('span', {}, label)] : [label, input])
}

function formDialog(heading, fields, submitLabel, submit, configure) {
  const feedback = node('p', { role: 'status' })
  const submitButton = node('button', { type: 'submit', class: 'btn btn-primary' }, submitLabel)
  const form = node('form', { class: 'form' }, fields, feedback, node('div', { class: 'form-actions' },
    node('button', { type: 'button', class: 'btn btn-ghost', onclick: () => dialog.close() }, 'Cancel'), submitButton))
  form.addEventListener('submit', async event => {
    event.preventDefault()
    submitButton.disabled = true
    feedback.textContent = 'Working…'
    try {
      const result = await submit(new FormData(form), feedback)
      if (dialog.open && !result?.keepOpen) dialog.close()
    } catch (error) {
      feedback.textContent = error.message || 'The action could not be completed.'
    } finally {
      submitButton.disabled = false
    }
  })
  modal(heading, form)
  configure?.(form)
}

function inlineForm(fields, submitLabel, submit) {
  const feedback = node('small', { role: 'status' })
  const submitButton = node('button', { type: 'submit', class: 'btn btn-primary' }, submitLabel)
  const form = node('form', { class: 'form inline-form' }, fields, submitButton, feedback)
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (submitButton.disabled) return
    submitButton.disabled = true
    feedback.textContent = 'Working…'
    try {
      await submit(new FormData(form))
      feedback.textContent = ''
    } catch (error) {
      feedback.textContent = error.message || 'This action could not be completed.'
    } finally { submitButton.disabled = false }
  })
  return form
}

function amount(label, name, attrs = {}) {
  return field(label, name, { type: 'number', min: 1, step: 1, required: true, ...attrs })
}

function tokens(label, name = 'price') {
  return amount(label, name, { min: .01, step: .01 })
}

function ticks(value) {
  const parts = String(value).split('.')
  return Number(parts[0]) * 100 + Number((parts[1] || '').padEnd(2, '0'))
}

function addressField(label, name, required = true) {
  return field(label, name, { placeholder: '0x…', pattern: '0x[0-9a-fA-F]{40}', maxlength: 42, required, spellcheck: 'false' })
}

function tokenField() {
  return field('Operator token', 'token', { type: 'password', required: true, autocomplete: 'off' })
}

let walletConnection
let marketSignIn

function connectWallet() {
  if (!walletConnection) walletConnection = requestWallet().finally(() => { walletConnection = null })
  return walletConnection
}

async function requestWallet() {
  if (!provider) {
    modal('Connect an EVM wallet', node('div', { class: 'form' }, callout('A wallet is needed to sign',
      'Open Common Market in a browser with an EVM wallet such as MetaMask. Transactions here use testnet funds.', null, { icon: 'wallet' })))
    return
  }
  const wallets = await provider.request({ method: 'eth_requestAccounts' })
  setWallet(wallets[0])
  await refresh(false, { readAffiliations: true, readLand: true })
}

function signInToMarket({ keepForm = false } = {}) {
  if (!marketSignIn) marketSignIn = authenticateWallet(keepForm).finally(() => { marketSignIn = null })
  return marketSignIn
}

async function authenticateWallet(keepForm) {
  if (state.session && (!state.wallet || same(state.session, state.wallet))) {
    const session = await api('/session')
    state.session = session.wallet
    if (state.session) return state.session
    communityWorkspace.sessionChanged(null)
    queueSync('agents')
  }
  if (!state.wallet) {
    if (keepForm && !provider) throw new Error('Connect an EVM wallet in this browser to save these permissions.')
    await connectWallet()
  }
  if (!state.wallet) return null
  const wallet = state.wallet
  const signedAt = Date.now()
  const nonce = crypto.randomUUID()
  const signature = await signMessage(wallet, sessionMessage({ wallet, signedAt, nonce,
    chain: state.config.chain.id, scope: state.config.scope }))
  if (!same(wallet, state.wallet)) throw new Error('Sign in with the selected wallet.')
  const result = await api('/session', { body: { wallet, signedAt, nonce, signature } })
  state.session = result.wallet
  communityWorkspace.sessionChanged(state.session)
  void syncSharedAgent()
  render()
  queueSync('land')
  return state.session
}

async function deployCommunityEscrow(id, terms) {
  const actor = await signInToMarket()
  if (!actor || !same(actor, state.wallet)) throw new Error('Connect the collective owner’s wallet.')
  const path = '/communities/' + id + '/escrow'
  const pending = 'common-market-escrow:' + id + ':' + actor.toLowerCase()
  let recorded
  try { recorded = JSON.parse(localStorage.getItem(pending) || 'null') } catch { /* Allow recovery when storage is unavailable. */ }
  if (!recorded) {
    const { transaction } = await api(path + '/prepare', { body: terms })
    await switchChain()
    const hash = await provider.request({ method: 'eth_sendTransaction', params: [{ ...transaction, from: actor }] })
    recorded = { ...terms, hash }
    try { localStorage.setItem(pending, JSON.stringify(recorded)) } catch { /* The transaction can finish in this tab. */ }
  }
  for (let count = 0; count < 24; count++) {
    const receipt = await provider.request({ method: 'eth_getTransactionReceipt', params: [recorded.hash] })
    if (receipt) {
      if (receipt.status !== '0x1') {
        try { localStorage.removeItem(pending) } catch { /* A fresh deployment can use the current tab. */ }
        throw new Error('The network rejected the deployment.')
      }
      const room = await api(path, { body: recorded })
      try { localStorage.removeItem(pending) } catch { /* The confirmed escrow is already saved. */ }
      return room
    }
    await sleep(1250)
  }
  throw new Error('The deployment is pending. Reopen this form to check the existing transaction.')
}

async function switchChain(chain = state.config.chain) {
  const chainId = '0x' + chain.id.toString(16)
  const connected = async () => same(await provider.request({ method: 'eth_chainId' }), chainId)
  if (await connected()) return
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] })
  } catch (error) {
    if (error.code !== 4902 && error.data?.originalError?.code !== 4902) throw error
    await provider.request({ method: 'wallet_addEthereumChain', params: [{
      chainId, chainName: chain.name,
      nativeCurrency: { name: chain.unit, symbol: chain.unit, decimals: 18 },
      rpcUrls: [chain.rpcUrl],
      ...(chain.explorer ? { blockExplorerUrls: [chain.explorer] } : {})
    }] })
    if (!await connected()) await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] })
  }
  if (!await connected()) throw new Error('Switch your wallet to ' + chain.name + '.')
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function transact(action, input = {}, move = {}) {
  if (state.busy) throw new Error('A transaction is already in progress.')
  if (!provider || !state.wallet) throw new Error('Connect the wallet that has this permission first.')
  const path = marketPath()
  state.busy = true
  const context = [state.wallet, state.selected].join('/')
  try {
    await switchChain()
    const { transaction } = await api(path + '/prepare', {
      body: { wallet: state.wallet, action, input, round: state.market?.round?.id }
    })
    const hash = await provider.request({ method: 'eth_sendTransaction', params: [transaction] })
    notify('Submitted ' + short(hash) + '. Waiting for the network.')
    for (let attempt = 0; attempt < 14; attempt++) {
      const receipt = await provider.request({ method: 'eth_getTransactionReceipt', params: [hash] })
      if (receipt) {
        if (receipt.status !== '0x1') throw new Error('The network rejected the transaction ' + short(hash) + '.')
        localTransactions.add(hash)
        if (localTransactions.size > 40) localTransactions.delete(localTransactions.values().next().value)
        void api(path + '/transactions', { body: { hash } }).catch(() => {})
        await refresh(false, { readAffiliations: true, readLand: true })
        if ([state.wallet, state.selected].join('/') === context) world.journey(move)
        notify('Confirmed ' + short(hash) + '.')
        return hash
      }
      await sleep(1250)
    }
    notify('Transaction ' + short(hash) + ' is pending. Refresh after confirmation.')
    return hash
  } finally {
    state.busy = false
  }
}

function confirm(heading, explanation, action, label) {
  formDialog(heading, [node('p', {}, explanation)], label, action)
}

function join() {
  const market = state.market
  modal('Review the collective charter', node('div', { class: 'form' },
    node('p', {}, 'Fund a specific quantity of ' + market.pack.toLowerCase() + 's. Your exact spending and service limits are enforced by escrow.'),
    list([
      ['Membership', 'One admitted wallet per participant'],
      ['Bargaining fee', (market.feeBps / 100).toFixed(2) + '% of settled turnover'],
      ['Exit', 'Revoke before settlement and withdraw your escrow'],
      ['Renewal', 'A new commitment and owner vote are required for a strike']
    ]),
    node('div', { class: 'form-actions' }, button('Set my mandate', () => editMandate(), { variant: 'primary', trailing: 'arrow-right' }))))
}

function editMandate() {
  const estimate = node('div', { class: 'hero-figure' }, node('span', {}, 'Maximum escrow'), node('strong', { id: 'estimate' }, '—'))
  const delegates = [['owner', 'I approve each offer']]
  if (personalAgent?.wallet) delegates.push(['linked', 'Allow my agent’s wallet'])
  if (externalAgent?.wallet) delegates.push(['external', 'Allow my external agent’s wallet'])
  if (state.config.agentsCanSign?.personal) delegates.push(['managed', 'Allow the Common Market agent'])
  delegates.push(['manual', 'Use another delegate wallet'])
  const delegateField = addressField('Delegate wallet', 'delegate', false)
  delegateField.hidden = true
  formDialog('Set purchasing conditions', [
    node('div', { class: 'form-grid' }, amount('Packs', 'packs', { value: 1 }), tokens('Maximum price per pack')),
    choice('Who can accept matching offers?', 'approval', delegates, 'owner'),
    delegateField,
    node('details', { class: 'disclosure' }, node('summary', {}, 'Service and data limits'), node('div', { class: 'form' },
      amount('Maximum latency in ms', 'latency', { value: 1000 }),
      field('Allow supplier data retention', 'retention', { type: 'checkbox' }))),
    estimate
  ], 'Fund and join', data => {
    const delegates = { linked: personalAgent?.wallet, external: externalAgent?.wallet, managed: state.config.agentsCanSign?.personal, manual: data.get('delegate') }
    const address = delegates[data.get('approval')]
    if (data.get('approval') !== 'owner' && !address) throw new Error('Choose an active delegate wallet.')
    return transact('commit', {
      packs: Number(data.get('packs')), price: ticks(data.get('price')), latency: Number(data.get('latency')),
      delegate: address || '', retention: data.has('retention')
    }, { from: 'home', to: 'vault' })
  }, form => form.addEventListener('input', () => {
    const data = new FormData(form)
    delegateField.hidden = data.get('approval') !== 'manual'
    const escrow = Number(data.get('packs')) * ticks(data.get('price'))
    $('#estimate').textContent = Number.isFinite(escrow) && escrow > 0 ? cost(escrow) : '—'
  }))
}

function quoteForm() {
  formDialog('Publish a supplier bid', [
    node('p', {}, 'Specify the volume you can fulfil at this price. Publish an additional bid for a different volume tier.'),
    tokens('Price per pack'),
    node('div', { class: 'form-grid' }, amount('Minimum packs', 'min'), amount('Maximum packs', 'max')),
    amount('Latency in ms', 'latency'),
    field('Retain buyer data', 'retention', { type: 'checkbox' })
  ], 'Sign supplier bid', data => transact('submitQuote', {
    price: ticks(data.get('price')),
    minPacks: Number(data.get('min')), maxPacks: Number(data.get('max')),
    latency: Number(data.get('latency')), retention: data.has('retention'),
    revision: '0x' + Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')
  }, { from: 'market', to: 'forum' }))
}

function admitMember() {
  formDialog('Admit a verified participant', [
    node('p', {}, 'Review the participant’s identity and wallet ownership in your own enrollment process. Reuse the same opaque reference for the same person.'),
    addressField('Participant wallet', 'owner'),
    field('Verified participant reference', 'reference', { required: true, minlength: 12, maxlength: 96, pattern: '[A-Za-z0-9_-]{12,96}' }),
    !state.market.communityManaged && tokenField()
  ], 'Register participant', async data => {
    const { person } = await api(marketPath() + '/credential', {
      body: { reference: data.get('reference'), owner: data.get('owner') }, token: data.get('token')
    })
    await transact('admit', { owner: data.get('owner'), person }, { from: 'forum', to: 'home' })
  })
}

function managementItems() {
  const market = state.market
  const items = []
  if (same(state.wallet, market.registrar) && state.config.admissionEnabled) {
    items.push({ label: 'Admit a participant', icon: 'user-check', onSelect: admitMember })
    items.push({ label: 'Change eligibility', icon: 'user-cog', onSelect: () => formDialog('Change participant eligibility', [
      addressField('Participant wallet', 'owner'), field('Set participant active', 'active', { type: 'checkbox' })
    ], 'Sign eligibility change', data => transact('setMemberActive', { owner: data.get('owner'), active: data.has('active') })) })
  }
  if (same(state.wallet, market.coordinator)) {
    items.push({ label: 'Manage a supplier', icon: 'store', onSelect: () => formDialog('Change supplier permissions', [
      addressField('Supplier wallet', 'supplier'), field('Allow this supplier to bid', 'allow', { type: 'checkbox', checked: true })
    ], 'Sign supplier permission', data => transact('setSupplier', { supplier: data.get('supplier'), allowed: data.has('allow') })) })
  }
  return items.length ? ['separator', { heading: 'Administration' }, ...items] : []
}

// The coordinator's one next step for the round, if any.
function coordinatorAction(round) {
  if (!same(state.wallet, state.market.coordinator)) return null
  if (!round || [3, 4].includes(round.phase)) {
    return button(round?.phase === 3 ? 'Open renewal round' : 'Open a round', () => formDialog('Open a purchasing round', [
      node('div', { class: 'form-grid' }, amount('Hours before expiry', 'hours', { max: 168 }), amount('Minimum members', 'members', { max: 32 }))
    ], 'Open round', data => transact('openRound', {
      deadline: Math.floor(Date.now() / 1000) + Number(data.get('hours')) * 3600,
      minimumMembers: Number(data.get('members'))
    })), { variant: 'primary', block: true, icon: 'circle-play' })
  }
  if (round.phase === 1 && !closed(round)) {
    return button('Open bidding', () => confirm('Open bidding', 'New commitments close once suppliers can bid.',
      () => transact('beginBidding', {}, { from: state.selected, to: 'market' }), 'Open bidding'),
    { variant: 'outline', block: true, icon: 'gavel' }, round.fundedMembers < round.minimumMembers)
  }
  return null
}

function closed(round) {
  return round && BigInt(round.deadline) <= BigInt(round.timestamp)
}

function marketStage(round) {
  if (!round) return badge('Awaiting a round')
  if (round.strikeActive && round.phase === 2) return badge('Strike active', 'red')
  if (closed(round) && round.phase < 3) return badge('Deadline reached', 'amber')
  return badge(labels[round.phase], round.phase === 1 || round.phase === 3 ? 'green' : 'amber')
}

function shareDistrict() {
  const url = new URL('/town', location.origin)
  url.searchParams.set('area', currentView.area.id)
  invitationDialog('Share the ' + currentView.area.label, 'Visitors see the same published homes, halls and partner storefronts.', url)
}

function home(map) {
  const account = state.market?.account
  const mandate = account?.mandate
  const localRooms = (communityWorkspace.state.directory?.public ?? []).filter(room => room.area === map.area.id)
  const hasEscrow = account && (positive(mandate?.deposit) || positive(account.lastAllocation) || positive(account.withdrawable))
  const starter = gettingStarted(map)
  const neighbors = map.landmarks.filter(place => place.tab === 'neighbor').map(place => place.person)
  // While the guide is open, the plot waits in the menu so a newcomer sees one next step.
  const plotLater = Boolean(starter) && !state.land.owned
  return [
    title(appearance.name || 'Your home', map.inviterPlot ? 'You’re visiting your inviter’s neighborhood.'
      : starter ? null : 'Buy together with your neighbors. Your agent checks every offer against the limits you set.',
    iconButton('Invite someone', 'user-plus', inviteSomeone),
    menu([
      plotLater && { label: map.preview ? 'Claim a plot' : 'Choose a plot', icon: 'house', onSelect: choosePlot },
      { label: 'Edit display name and interests', icon: 'tags', onSelect: editInterests },
      personalAgent && linkedAccount?.verified && { label: 'Agent in the world', icon: 'map-pin', onSelect: sharedAgentSettings },
      { label: 'Share this district', icon: 'share-2', onSelect: shareDistrict },
      { label: 'Customize building', icon: 'paintbrush', onSelect: () => openWorkshop('building') },
      { label: 'Offer a service', icon: 'store', onSelect: () => onboarding.open('supplier') },
      guide.hidden && { label: 'Show getting started', icon: 'list-checks', onSelect: reopenGuide }
    ], { label: 'Home actions' })),
    visitNotice(map),
    starter,
    ...districtBargains(map.area.id, { limit: 3 }),
    !plotLater && plotCard(map, { quiet: Boolean(starter) }),
    hasEscrow && section('Your escrow', state.market.title),
    hasEscrow && metrics([['In escrow', coins(mandate?.deposit)], ['Last allocation', count(account.lastAllocation)],
      ['Withdrawable', coins(account.withdrawable)]]),
    positive(account?.withdrawable) && button('Withdraw available funds', () => transact('withdraw', {}, { from: 'vault', to: 'home' }),
      { variant: 'primary', block: true, icon: 'arrow-down-to-line' }),
    map.neighborhood.length > 0 && section('Your neighborhood', null, iconButton('Find people', 'user-search', openDiscovery, { size: 'sm' })),
    map.neighborhood.length > 0 && rows(map.neighborhood.map(item => row(item.label, item.status, undefined,
      () => communityWorkspace.open((communityWorkspace.state.directory?.public ?? []).find(room => same(room.market, item.key))?.id ?? item.key),
      lead(item.label, 'landmark', item.key)))),
    !starter && neighbors.length > 0 && section('Neighbors in this district', null,
      neighbors.length > 4 && button('Find people', openDiscovery, 'link')),
    !starter && neighbors.length > 0 && rows(neighbors.slice(0, 4).map(person => row(person.name || person.label || short(person.wallet), person.reason, undefined,
      () => showNeighbor(person), Tile({ label: person.label || person.wallet.slice(2), color: tileColor(person.wallet), size: 32 })))),
    section('Collectives in the ' + map.area.label, null, button('Browse all', () => communityWorkspace.open(null), 'link')),
    localRooms.length ? rows(localRooms.slice(0, 3).map(room => row(room.title, room.about, undefined, () => communityWorkspace.open(room.id),
      lead(room.title, 'landmark', room.id))))
      : empty('No collective halls here yet. Browse public collectives or start one.')
  ]
}

function socialResult(kind, listing, caption) {
  const person = kind === 'person'
  const address = person ? listing.wallet : listing.address
  const home = person && state.land.homes?.find(record => same(record.wallet, address))
  const label = person ? listing.name || home?.label || listing.label || short(address) : listing.title
  const preferences = neighborhoodPreferences()
  const following = (person ? preferences.peopleFollowed : preferences.follows).includes(address.toLowerCase())
  const follow = button(following ? 'Following' : 'Follow', () => person ? toggleNeighbor(address) : followCollective(address),
    { variant: following ? 'ghost' : 'outline', size: 'sm', icon: following ? 'check' : undefined })
  follow.setAttribute('aria-label', (following ? 'Unfollow ' : 'Follow ') + label)
  follow.setAttribute('aria-pressed', following)
  return node('div', { class: 'row social-row' },
    node('button', { class: 'social-open', type: 'button', onclick: () => void task(() => person
      ? showNeighbor({ ...listing, label }) : selectMarket(address)) },
    person ? Tile({ label, color: tileColor(address), size: 32 }) : lead(label, 'landmark', address.toLowerCase()),
    node('span', { class: 'row-main' }, node('strong', {}, label), node('small', {}, caption || (person
      ? [short(address), ...(listing.interests || [])].join(' · ') : listing.pack)))),
    !same(address, state.wallet) && follow)
}

function pickCard(item, market) {
  const listing = item.kind === 'person' ? { ...item.listing, published: true,
    reason: item.source ? 'Recommended by ' + item.source.title : 'Collective nomination' } : item.listing
  const label = item.kind === 'person' ? listing.name || short(item.target) : listing.title
  return node('article', { class: 'pick' }, socialResult(item.kind, listing),
    node('div', { class: 'pick-notes' },
      node('p', {}, item.reason),
      node('div', { class: 'pick-meta' },
        item.source ? button(item.source.title, () => selectMarket(item.source.address), 'link')
          : node('small', {}, item.yes + ' approve · ' + item.no + ' decline · ' + item.threshold + ' needed'),
        market && item.canVote && menu([
          { label: 'Approve', icon: 'thumbs-up', onSelect: () => voteRecommendation(market, item, label, true) },
          { label: 'Decline', icon: 'thumbs-down', onSelect: () => voteRecommendation(market, item, label, false) },
          { label: 'Withdraw my vote', icon: 'undo-2', onSelect: () => voteRecommendation(market, item, label, null) }
        ], { label: 'Vote on ' + label, icon: 'vote', size: 'sm' }))))
}

function communityRecommendations() {
  const picks = collectivePicks(true).filter(item => !same(item.target, state.wallet))
  const market = state.market
  const sources = trustedCollectives()
  const partners = market && (!sources.length || sources.some(source => same(source, market.address)))
    ? market.storefronts?.filter(store => store.status === 'approved') ?? [] : []
  // Newcomers have no collectives yet, so an empty recommendations section would only add noise.
  if (!picks.length && !partners.length && !community.loading && !community.error) return []
  return [section('Recommended by your collectives', null,
    community.error && iconButton('Refresh recommendations', 'refresh-cw', () => loadCommunity(true), { size: 'sm' })),
  picks.length || partners.length ? node('div', { class: 'stack-sm' }, picks.map(item => pickCard(item)),
    partners.length > 0 && rows(partners.map(store => row(store.name, 'Storefront approved by ' + market.title, undefined, async () => {
      await selectMarket(market.address)
      const offer = state.market?.round?.offers.find(item => item.id === store.bid)
      if (offer) showOffer(offer)
    }, lead(store.name, 'store', store.supplier)))))
    : empty(community.loading ? 'Loading recommendations…' : 'Picks appear here after collective members vote to approve them.')]
}

function discover(map) {
  const { follows, peopleFollowed, interests } = neighborhoodPreferences()
  const entries = state.config.collectiveApi
  const rooms = (communityWorkspace.state.directory?.public ?? []).filter(room => !entries.some(entry => same(entry.address, room.market)))
  const roomRows = items => rows(items.map(room => row(room.title, areaFor(room.area).label + ' · ' + room.about, undefined,
    () => communityWorkspace.open(room.id), lead(room.title, 'landmark', room.id))))
  const search = node('input', { type: 'search', 'aria-label': 'Search people or collectives', maxlength: 48,
    placeholder: 'Search people or collectives', value: directory.draft ?? '' })
  search.addEventListener('input', () => { directory.draft = search.value })
  const form = node('form', { class: 'search-field', role: 'search' }, icon('search', { size: 15 }), search)
  form.addEventListener('submit', event => {
    event.preventDefault()
    directory.query = search.value.trim()
    render()
    void loadPeople(true)
  })
  const followingCount = follows.length + peopleFollowed.length
  const modes = Tabs({ variant: 'underline', label: 'Discovery views', value: directory.query ? 'search' : directory.mode,
    class: 'mt-3', items: [{ value: 'suggested', label: 'For you' }, { value: 'following', label: 'Following', count: followingCount || null },
      directory.query && { value: 'search', label: 'Results' }],
    onChange: mode => { if (mode !== 'search') void task(() => discoveryMode(mode)) } })
  const result = [backLink('All collectives', () => selectTab('collectives')),
    title('Find people', 'Follow people and collectives that share your interests.',
      iconButton('Your public profile', 'id-card', myProfile), iconButton('Invite someone', 'user-plus', inviteSomeone)), form, modes]
  const people = directory.people.filter(person => !same(person.wallet, state.wallet))
  const peopleStatus = fallback => directory.loading ? node('p', { class: 'shimmer py-3' }, 'Finding profiles…')
    : directory.error ? callout('Profiles are unavailable', directory.error, button('Retry', () => loadPeople(true), { variant: 'outline', size: 'sm' }), { icon: 'circle-alert' })
      : empty(fallback)

  if (directory.query) {
    const query = directory.query.toLowerCase()
    const matches = entries.filter(entry => [entry.title, entry.pack, entry.address].some(value => value.toLowerCase().includes(query)))
    const spaces = rooms.filter(room => (room.title + ' ' + room.about).toLowerCase().includes(query))
    return [...result, section('Collectives', null, button('Clear search', () => discoveryMode(directory.mode), 'link')),
      matches.length > 0 && rows(matches.map(entry => socialResult('collective', entry))),
      spaces.length > 0 && roomRows(spaces),
      !matches.length && !spaces.length && empty('No public collectives match this search.'),
      section('People'), people.length ? rows(people.map(person => socialResult('person', person)))
        : peopleStatus('No public profiles match this search.')]
  }

  if (directory.mode === 'following') {
    const followed = entries.filter(entry => follows.includes(entry.address.toLowerCase()))
    return [...result, section('Collectives'), followed.length ? rows(followed.map(entry => socialResult('collective', entry)))
      : empty('Follow a collective to keep it close to your home.'),
    section('People'), peopleFollowed.length && !directory.loading && !directory.error
      ? rows(peopleFollowed.map(wallet => {
        const person = people.find(item => same(wallet, item.wallet)) ?? state.land.homes?.find(home => same(wallet, home.wallet))
        return socialResult('person', person ?? { wallet }, person ? undefined : 'Profile unavailable')
      })) : peopleStatus('People you follow will appear here.'),
    ...communityRecommendations(), node('p', { class: 'note mt-4' }, 'Follows are saved in this browser.')]
  }

  const picks = collectivePicks(true)
  const matched = entries.filter(entry => !picks.some(item => item.kind === 'collective' && same(item.target, entry.address)))
    .map(entry => ({ ...entry, topics: collectiveInterests(entry, interests) }))
    .sort((a, b) => b.topics.length - a.topics.length)
  const alreadyRecommended = picks.filter(item => item.kind === 'person').map(item => item.target)
  const local = map.people.filter(person => ['Your inviter', 'Invitation', 'Shared collective', 'Nearby resident'].includes(person.reason))
  const connections = new Map([...local, ...people].filter(person => !alreadyRecommended.some(wallet => same(wallet, person.wallet)))
    .map(person => [person.wallet.toLowerCase(), person]))
  return [...result, ...communityRecommendations(),
    (matched.length > 0 || !entries.length) && section('Collectives for you', null, button('Edit interests', editInterests, 'link')),
    matched.length ? rows(matched.map(entry => socialResult('collective', entry,
      entry.topics.length ? 'Matches ' + entry.topics.join(', ') : entry.pack)))
      : !entries.length && empty('Registered collectives will appear here.'),
    rooms.length > 0 && section('Community spaces'), rooms.length > 0 && roomRows(rooms),
    section('People you may know'), connections.size ? rows(Array.from(connections.values()).slice(0, 12).map(person =>
      socialResult('person', person, person.reason || 'Shared interests · ' + person.interests.join(', '))))
      : peopleStatus(interests.length ? 'No public profiles share your interests yet.' : 'Choose interests to find people who share them.')]
}

function collectiveRows() {
  const all = state.config?.collectiveApi ?? []
  return all.length ? rows(all.map(entry => row(entry.title, entry.pack,
    same(entry.address, state.selected) ? marketStage(state.market?.round) : undefined,
    () => selectMarket(entry.address), lead(entry.title, 'landmark', entry.address.toLowerCase())
  ))) : empty('No collectives have been registered on this network.')
}

async function recommendationRequest(market, action, kind, target, choice) {
  const wallet = state.wallet
  if (!wallet) throw new Error('Connect the member wallet that will sign this recommendation.')
  const round = String(market.round.id)
  const signedAt = Date.now()
  const message = recommendationMessage({ action, chain: state.config.chain.id, market: market.address, round,
    wallet, signedAt, kind, target, ...choice })
  const signature = await signMessage(wallet, message)
  const path = '/markets/' + market.address + '/recommendations'
  await api(path + (action === 'vote' ? '/' + kind + '/' + target + '/vote' : ''), {
    body: { wallet, round, signedAt, signature, kind, target, ...choice }
  })
  notify(action === 'vote' ? 'Your recommendation vote was saved.' : 'Nomination posted for members to vote on.')
  await refresh(false)
}

function nominateRecommendation(market, kind, person) {
  const entries = state.config.collectiveApi.filter(entry => !same(entry.address, market.address))
  const candidate = kind === 'person'
    ? field('Public profile wallet', 'target', { value: person?.wallet || '', pattern: '0x[0-9a-fA-F]{40}', required: true })
    : choice('Collective', 'target', entries.map(entry => [entry.address, entry.title]), entries[0]?.address)
  formDialog('Nominate a ' + kind, [
    candidate, !person && kind === 'person' && node('small', {}, 'Find a public profile in Discover and use its wallet address.'),
    node('label', {}, 'Why should members recommend this?',
      node('textarea', { name: 'reason', rows: 3, minlength: 12, maxlength: 240, required: true })),
    node('small', {}, 'Your nomination and its reason will be public. Signing also casts your approval vote.')
  ], 'Sign nomination', data => recommendationRequest(market, 'nominate', kind, data.get('target').trim(), { reason: data.get('reason').trim() }))
}

function voteRecommendation(market, item, label, support) {
  const heading = support === null ? 'Withdraw your vote' : support ? 'Approve this recommendation' : 'Decline this recommendation'
  confirm(heading, label + ' · ' + item.reason,
    () => recommendationRequest(market, 'vote', item.kind, item.target, { support }), 'Sign recommendation vote')
}

function communityBoard(market) {
  const { items = [], nominationKinds = [] } = market.recommendations ?? {}
  const approved = items.filter(item => item.status === 'approved')
  const proposed = items.filter(item => item.status !== 'approved')
  const canNominate = nominationKinds.filter(kind => kind === 'person' || state.config.collectiveApi.length > 1)
  return [
    node('p', { class: 'note' }, 'Verified buyers in this round nominate and vote. A majority of eligible voters, with at least two approvals, publishes a pick.'),
    section('Approved picks', approved.length ? count(approved.length) : null, canNominate.length > 0 && menu(
      canNominate.map(kind => ({ label: 'Nominate a ' + kind, icon: kind === 'person' ? 'user-plus' : 'landmark', onSelect: () => nominateRecommendation(market, kind) })),
      { label: 'Nominate', icon: 'plus', size: 'sm' })),
    approved.length ? node('div', { class: 'stack-sm' }, approved.map(item => pickCard(item, market)))
      : empty('This collective has no approved picks for this round.'),
    proposed.length > 0 && section('Open nominations', count(proposed.length)),
    proposed.length > 0 && node('div', { class: 'stack-sm' }, proposed.map(item => {
      const card = pickCard(item, market)
      card.querySelector('.pick-meta')?.prepend(badge(item.status === 'declined' ? 'Declined' : 'Voting', item.status === 'declined' ? '' : 'amber'))
      return card
    }))]
}

function roundPane(market) {
  const { round, account } = market
  const mandate = account?.mandate
  const items = [metrics([
    ['Funded wallets', count(round.fundedMembers)],
    ['Committed packs', count(round.totalPacks)],
    ['In escrow', coins(round.escrowed)]
  ])]
  if (closed(round) && round.phase < 3) {
    items.push(callout('Round deadline reached', 'Release the remaining escrow to each buyer’s withdrawable balance.',
      button('Release escrow', () => transact('expire', {}, { from: 'vault', to: 'home' }), { variant: 'primary', size: 'sm' }), { icon: 'clock-alert' }))
  }
  if (round.phase === 1 && !closed(round)) {
    if (market.supportsFunding === false) {
      items.push(callout('Original escrow contract', 'Choose a current Hedera escrow to fund a mandate.', null, { icon: 'shield' }))
    } else if (account?.admitted && !positive(mandate?.deposit)) {
      items.push(card('Join this round', 'Fund a commitment within the price and quantity limits you choose.',
        button('Review charter and join', join, { variant: 'primary', block: true })))
    } else if (!state.wallet) {
      items.push(card('Join this round', 'Connect the wallet you’ll use to fund your commitment.',
        button('Connect wallet', connectWallet, { variant: 'primary', block: true, icon: 'wallet' })))
    } else if (!account?.admitted) {
      items.push(callout('Admission required', 'An operator verifies and admits each wallet before it can add demand.', null, { icon: 'shield' }))
    }
  }
  const next = coordinatorAction(round)
  if (next) items.push(node('div', { class: 'mt-3' }, next))
  if (positive(mandate?.deposit)) {
    items.push(node('section', { class: 'card' }, node('div', { class: 'card-row' },
      Tile({ icon: 'file-signature', label: 'Mandate', color: tileColor('mandate'), size: 36 }),
      node('div', {}, node('strong', {}, 'Your funded mandate'),
        node('small', {}, count(mandate.packs) + ' packs · up to ' + cost(mandate.maxPrice) + ' per pack')),
      menu([
        personalAgent && { label: 'Ask my agent to review', icon: 'sparkles', onSelect: () => requestBrief() },
        !same(mandate.delegate, zeroAddress) && { label: 'Revoke delegate', icon: 'user-x', onSelect: () => transact('revokeDelegate') },
        { label: 'Revoke commitment', icon: 'circle-x', danger: true, onSelect: () => confirm('Revoke commitment',
          'Your escrow becomes withdrawable and the commitment is removed from demand.',
          () => transact('revoke', {}, { from: 'vault', to: 'home' }), 'Revoke') }
      ], { label: 'Mandate actions', size: 'sm' })),
    !same(mandate.delegate, zeroAddress) && node('p', {}, 'Delegate ' + short(mandate.delegate) + ' can accept matching bids.')))
  }
  if (round.phase === 2 && !closed(round) && positive(round.previousSettlement)) {
    const vote = account?.canVote && positive(mandate?.deposit) && !round.strikeActive
    const bar = node('div', { class: 'progress mt-3', role: 'progressbar', 'aria-label': 'Strike votes',
      'aria-valuenow': String(round.strikeVotes), 'aria-valuemax': String(round.strikeQuorum) }, node('i'))
    bar.firstChild.style.width = Math.min(100, Number(round.strikeVotes) / Math.max(1, Number(round.strikeQuorum)) * 100) + '%'
    items.push(card('Renewal strike',
      round.strikeActive ? 'Payments to the incumbent are suspended for this renewal.' : 'Eligible buyers decide whether to suspend payments to the incumbent.',
      [bar, node('p', { class: 'note mt-2' }, count(round.strikeVotes) + ' of ' + count(round.strikeQuorum) + ' votes needed'),
        vote && button(mandate.strikeVote ? 'Withdraw strike vote' : 'Vote to suspend renewal',
          () => confirm('Renewal vote', 'This vote changes future payments in this round only.',
            () => transact('voteStrike', { support: !mandate.strikeVote }, { from: 'home', to: 'forum' }), 'Sign vote'), { variant: 'outline', block: true, class: 'mt-3' })],
      round.strikeActive ? 'alert' : ''))
  }
  if (round.phase === 3) {
    const winner = round.offers.find(offer => offer.id === round.winningQuote)
    items.push(card('Settlement confirmed', count(round.settledPacks) + ' packs allocated to ' + count(round.settledMembers) + ' buyers.', [
      list([['Winning supplier', short(winner?.supplier)], ['Price per pack', winner ? cost(winner.price) : '—'],
        ['Escrow paid', coins(round.gross)], ['Agent fee credited', coins(round.fee)],
        ['Your allocation', account ? count(mandate?.allocatedPacks) + ' packs' : 'Connect wallet']]),
      mandate?.allocatedPacks && same(winner?.supplier, state.config.fulfilledSupplier)
        && button('Use an inference pack', () => inferenceRequest(round), { variant: 'primary', block: true, class: 'mt-3' })]))
  }
  if (round.offers.length) {
    items.push(section('Supplier bids'), rows([row('Compare ' + count(round.offers.length) + ' signed bids', 'Lowest ' + cost(Math.min(...round.offers.map(offer => Number(offer.price)))),
      undefined, () => { state.marketMode = 'suppliers'; return selectTab('market') }, lead('Bids', 'gavel'))]))
  }
  return items
}

function collective() {
  const market = state.market
  if (!market) return [title('Collectives', 'Fund purchasing commitments within conditions you control.'), collectiveRows()]
  const { round } = market
  const following = neighborhoodPreferences().follows.includes(market.address.toLowerCase())
  const space = communityWorkspace.state.room?.market && same(communityWorkspace.state.room.market, market.address)
    ? communityWorkspace.state.room : [...(communityWorkspace.state.directory?.joined ?? []), ...(communityWorkspace.state.directory?.public ?? [])]
      .find(room => same(room.market, market.address))
  const others = state.config.collectiveApi.filter(entry => !same(entry.address, market.address))
  const picks = (market.recommendations?.items ?? []).filter(item => item.status === 'approved').length
  const stores = market.storefronts?.length ?? 0
  const pane = round ? state.escrowPane ?? 'round' : 'round'
  const head = [
    node('button', { class: 'back-link', type: 'button', onclick: () => void task(() => communityWorkspace.open(space?.id ?? market.address.toLowerCase())) },
      icon('chevron-left', { size: 16 }), space?.title ?? 'Collective space'),
    title(market.title, market.pack + ' · Escrow ' + short(market.address), menu([
      !market.communityManaged && { label: following ? 'Unfollow collective' : 'Follow collective', icon: following ? 'bell-off' : 'bell',
        onSelect: () => followCollective(market.address) },
      personalAgent && { label: 'Brief me on this collective', icon: 'sparkles', onSelect: () => requestBrief() },
      { label: 'Copy escrow address', icon: 'copy', onSelect: async () => { await navigator.clipboard.writeText(market.address); notify('Escrow address copied.') } },
      { label: 'Show the vault', icon: 'landmark', onSelect: () => world.inspect('vault') },
      ...managementItems(),
      others.length > 0 && 'separator', others.length > 0 && { heading: 'Switch collective' },
      ...others.map(entry => ({ label: entry.title, icon: 'landmark', onSelect: () => selectMarket(entry.address) }))
    ], { label: 'Collective actions' })),
    node('div', { class: 'btn-group -mt-2 mb-4' }, marketStage(round), following && badge('Following', 'blue'))
  ]
  if (!round) {
    return [...head, empty('The coordinator opens a round when the terms are ready.'), coordinatorAction(round) && node('div', { class: 'mt-3' }, coordinatorAction(round))]
  }
  const tabs = Tabs({ variant: 'underline', label: 'Collective sections', value: pane, class: 'mb-4', items: [
    { value: 'round', label: 'Round' }, { value: 'picks', label: 'Picks', count: picks || null },
    { value: 'storefronts', label: 'Storefronts', count: stores || null }
  ], onChange: value => { state.escrowPane = value; render() } })
  const body = pane === 'picks' ? communityBoard(market) : pane === 'storefronts' ? storefronts(market) : roundPane(market)
  return [...head, tabs, ...body]
}

function signMessage(wallet, message) {
  return provider.request({ method: 'personal_sign', params: ['0x' + hex(new TextEncoder().encode(message)), wallet] })
}

function hex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

function inferenceRequest(round) {
  const prompt = node('textarea', { name: 'prompt', required: true, maxlength: 1400, rows: 4 })
  formDialog('Use one paid inference pack', [
    node('p', {}, 'One pack covers one bounded model response. The inference provider retains the request for delivery.'),
    node('label', {}, 'Your request', prompt)
  ], 'Sign inference request', async data => {
    const text = data.get('prompt')
    const expires = Math.floor(Date.now() / 1000) + 120
    const nonce = crypto.randomUUID()
    const digest = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))))
    const message = [
      'Common Market inference redemption', 'Chain ' + state.config.chain.id, 'Market ' + state.market.address.toLowerCase(),
      'Round ' + round.id, 'Owner ' + state.wallet.toLowerCase(), 'Request ' + nonce, 'Expires ' + expires, 'Prompt SHA256 ' + digest
    ].join('\n')
    const signature = await provider.request({
      method: 'personal_sign', params: ['0x' + hex(new TextEncoder().encode(message)), state.wallet]
    })
    const result = await api(marketPath() + '/redeem', {
      body: { prompt: text, round: round.id, wallet: state.wallet, nonce, expires, signature }
    })
    world.journey({ from: 'home', to: state.config.fulfilledSupplier, role: 'inference' })
    notify('Inference task ' + short(result.taskId) + ' completed.')
    modal('Inference response', node('p', {}, result.text))
    return { keepOpen: true }
  })
}

const offerStatus = offer => {
  const round = state.market.round
  if (same(offer.supplier, round.incumbent) && round.strikeActive) return ['Suspended', 'red']
  if (!offer.supplierActive) return ['Permission withdrawn', 'red']
  if (round.winningQuote === offer.id) return ['Settled', 'green']
  return [['Awaiting review', 'amber'], ['Cleared', 'green'], ['Rejected', 'red']][offer.review]
}

function supplierLabel(offer) {
  const sessions = state.history?.recordings || []
  for (const session of sessions) {
    const result = session.report?.reviewed?.find(item => item.id === offer.id && item.identity?.verified)
    if (result) return result.identity.name
  }
  return short(offer.supplier)
}

function showOffer(offer) {
  const market = state.market
  const round = market.round
  const account = market.account
  const unavailable = offerStatus(offer)[1] === 'red'
  const live = round.phase === 2 && !closed(round)
  const accepted = round.members.filter(member => member.acceptedQuote === offer.id && positive(member.deposit))
  const packs = accepted.reduce((sum, member) => sum + member.packs, 0)
  const canSettle = live && !unavailable && offer.review === 1 && accepted.length >= round.minimumMembers
    && packs >= offer.minPacks && packs <= offer.maxPacks
  const canAccept = live && !unavailable && offer.review === 1 && positive(account?.mandate?.deposit)
    && account.mandate.acceptedQuote !== offer.id
  const configuredAgent = state.config.agents === 'commons' && state.config.operatorEnabled
  // The first primary command is shown as a button; everything else moves into the menu.
  const commands = []
  if (canAccept) {
    commands.push({ primary: true, label: 'Accept within my mandate', icon: 'check',
      onSelect: () => transact('acceptQuote', { owner: state.wallet, quote: offer.id }, { from: 'home', to: 'forum' }) })
  }
  if (canSettle && state.wallet) {
    commands.push({ primary: true, label: 'Settle accepted commitments', icon: 'badge-check', onSelect: () => confirm('Settle this bid',
      'Escrow pays the supplier and returns unused funds. Confirm only after checking the funded commitments.',
      () => transact('settle', { quote: offer.id }, { from: 'vault', to: offer.supplier }), 'Sign settlement') })
  }
  if (same(state.wallet, market.treasurer) && live) {
    if (!unavailable && offer.review !== 1) {
      commands.push({ primary: true, label: 'Clear bid', icon: 'check-check',
        onSelect: () => transact('reviewQuote', { quote: offer.id, approved: true }, { from: 'vault', to: 'forum' }) })
    }
    if (offer.review !== 2) {
      commands.push({ label: 'Reject bid', icon: 'x', danger: true, onSelect: () => transact('reviewQuote', { quote: offer.id, approved: false }) })
    }
  }
  if (personalAgent && !unavailable && offer.review === 1) {
    commands.push({ label: 'Review with my agent', icon: 'sparkles', onSelect: () => requestBrief(offer) })
  }
  if (canAccept && configuredAgent) {
    const allowedToApply = same(account.mandate.delegate, state.config.agentsCanSign?.personal)
    commands.push({ label: 'Ask the operator agent', icon: 'bot', onSelect: () => formDialog('Ask the operator agent', [
      allowedToApply && field('Sign acceptance if the offer fits', 'apply', { type: 'checkbox' }),
      tokenField()
    ], 'Evaluate this bid', async form => {
      const result = await api(marketPath() + '/mandate-decision', {
        token: form.get('token'), body: { wallet: state.wallet, quote: offer.id, round: round.id, apply: form.has('apply') }
      })
      if (result.transaction) await refresh(false)
      world.journey({ from: 'home', to: 'forum', role: 'personal' })
      notify((result.transaction ? 'Agent signed acceptance. ' : result.accept ? 'Agent accepts. ' : 'Agent declines. ') + result.agent.reason)
    }) })
  }
  const primary = commands.find(item => item.primary)
  const rest = commands.filter(item => item !== primary)
  modal('Supplier bid', node('div', { class: 'form' },
    node('div', { class: 'card-row' }, lead(supplierLabel(offer), 'store', offer.supplier.toLowerCase()),
      node('div', {}, node('strong', {}, supplierLabel(offer)), node('small', {}, market.pack)), badge(...offerStatus(offer))),
    node('div', { class: 'offer-price' }, cost(offer.price), node('small', {}, ' per pack')),
    list([
      ['Supplier wallet', short(offer.supplier)], ['Volume range', count(offer.minPacks) + '–' + count(offer.maxPacks) + ' packs'],
      ['Latency', count(offer.latencyMs) + ' ms'], ['Data retention', offer.retainsData ? 'Required' : 'None'],
      ['Accepted demand', count(packs) + ' packs from ' + count(accepted.length) + ' wallets']
    ]),
    commands.length > 0 && node('div', { class: 'form-actions' },
      rest.length > 0 && menu(rest, { label: 'More bid actions', variant: 'outline' }),
      primary && button(primary.label, primary.onSelect, { variant: 'primary', icon: primary.icon }))))
}

function requestSupplierBid() {
  formDialog('Request a supplier agent bid', [
    node('p', {}, state.config.fulfilledSupplier
      ? 'One pack funds one model request. Choose the price for a bid of up to 16 packs.'
      : 'Set the terms this supplier is authorized to offer. The agent prices its bid against funded demand.'),
    node('div', { class: 'form-grid' }, tokens('Price floor', 'floor'), tokens('Highest price', 'highest')),
    node('div', { class: 'form-grid' }, amount('Minimum packs', 'min'), amount('Maximum packs', 'max')),
    amount('Latency in ms', 'latency'),
    field(state.config.fulfilledSupplier ? 'Retain inference requests for delivery' : 'Retain buyer data', 'retention',
      { type: 'checkbox', checked: Boolean(state.config.fulfilledSupplier) }),
    field('Publish the resulting bid on-chain', 'apply', { type: 'checkbox' }),
    tokenField()
  ], 'Request bid', async data => {
    const supplier = state.config.agentsCanSign.supplier
    const result = await api(marketPath() + '/supplier-quote', {
      token: data.get('token'),
      body: {
        round: state.market.round.id,
        minPrice: ticks(data.get('floor')), maxPrice: ticks(data.get('highest')),
        minPacks: Number(data.get('min')), maxPacks: Number(data.get('max')),
        latency: Number(data.get('latency')), retention: data.has('retention'), apply: data.has('apply')
      }
    })
    if (result.transaction) await refresh(false)
    world.journey({ from: supplier || 'market', to: 'forum', role: 'supplier' })
    notify((result.transaction ? 'Supplier agent signed a bid at ' : 'Supplier agent drafted a bid at ') + cost(result.terms.price) + ' per pack.')
  })
}

const storefrontStatus = {
  pending: ['Voting open', 'amber'], approved: ['Storefront approved', 'green'],
  declined: ['Declined', 'red'], suspended: ['Supplier unavailable', 'red'], closed: ['Round closed', '']
}

async function storefrontRequest(market, kind, path, input, terms) {
  const wallet = state.wallet
  if (!wallet || !provider) throw new Error('Connect the wallet that will sign this request.')
  const round = String(market.round.id)
  const signedAt = Date.now()
  const message = presenceMessage({ kind, wallet, market: market.address, chain: state.config.chain.id, round, signedAt, terms })
  const signature = await signMessage(wallet, message)
  await api('/markets/' + market.address + '/presence' + path, { body: { wallet, round, signedAt, signature, ...input } })
  await refresh(false)
}

function applyForStorefront(market, bids) {
  const benefit = node('textarea', { name: 'benefit', rows: 3, minlength: 12, maxlength: 300, required: true })
  formDialog('Propose a storefront', [
    field('Organization name', 'name', { minlength: 2, maxlength: 36, required: true }),
    choice('Signed bid', 'bid', bids.map(bid => [bid.id, cost(bid.price) + ' per pack · ' + short(bid.id)]), bids[0].id),
    node('label', {}, 'What will you offer the collective?', benefit),
    choice('Data terms', 'sharing', [['none', 'No demand report'], ['demand', 'Public aggregate demand report']], 'none'),
    node('small', {}, 'Members vote on the storefront for this round. The optional report contains public pack and funded-wallet totals when at least three wallets are funded.')
  ], 'Sign application', async data => {
    const input = {
      name: data.get('name').trim(), benefit: data.get('benefit').trim(), sharing: data.get('sharing'), bid: data.get('bid')
    }
    await storefrontRequest(market, 'application', '', input,
      ['Bid ' + input.bid, 'Name ' + JSON.stringify(input.name), 'Collective benefit ' + JSON.stringify(input.benefit), 'Demand summary ' + input.sharing])
    notify('Storefront application submitted to the collective.')
  })
}

function voteOnStorefront(market, store, support) {
  confirm(support ? 'Approve ' + store.name + '’s storefront' : 'Decline ' + store.name + '’s storefront',
    store.benefit + (store.sharing === 'demand' ? ' Terms include a summary of public aggregate demand.' : ''),
    async () => {
      await storefrontRequest(market, 'vote', '/' + store.supplier + '/vote', { support },
        ['Supplier ' + store.supplier.toLowerCase(), 'Approve ' + support])
      notify('Your storefront vote was saved.')
    }, 'Sign vote')
}

function storefronts(market) {
  const { round, account } = market
  const applications = market.storefronts ?? []
  const eligibleBids = round?.phase === 2 && !closed(round) && account?.supplier
    && !applications.some(item => same(item.supplier, state.wallet))
    ? round.offers.filter(offer => same(offer.supplier, state.wallet) && offerStatus(offer)[1] !== 'red') : []
  return [
    node('p', { class: 'note' }, 'Storefronts open near the hall after funded members approve a supplier’s application.'),
    eligibleBids.length > 0 && button('Propose a storefront', () => applyForStorefront(market, eligibleBids), { variant: 'primary', block: true, icon: 'store', class: 'mt-3' }),
    applications.length ? node('div', { class: 'stack mt-3' }, applications.map(item => node('section', { class: 'card' },
      node('div', { class: 'card-row' }, lead(item.name, 'store', item.supplier),
        node('div', {}, node('strong', {}, item.name), node('small', {}, item.yes + ' approve · ' + item.no + ' decline · ' + item.threshold + ' needed')),
        badge(...storefrontStatus[item.status])),
      node('p', {}, item.benefit),
      node('p', { class: 'note' }, item.sharing === 'demand' ? 'Data terms include a public demand summary.' : 'No demand report.'),
      item.report && metrics([['Funded wallets', count(item.report.fundedWallets)], ['Committed packs', count(item.report.committedPacks)]]),
      item.canVote && node('div', { class: 'btn-group mt-3' },
        button(item.myVote === true ? 'Approved' : 'Approve', () => voteOnStorefront(market, item, true),
          { variant: item.myVote === true ? 'soft' : 'outline', size: 'sm', icon: 'thumbs-up' }, item.myVote === true),
        button(item.myVote === false ? 'Declined' : 'Decline', () => voteOnStorefront(market, item, false),
          { variant: item.myVote === false ? 'soft' : 'ghost', size: 'sm', icon: 'thumbs-down' }, item.myVote === false))
    ))) : empty('No storefront applications in this round.')
  ]
}

function openCatalog() {
  if (!collectivePanel.hidden) void communityWorkspace.selectPane('overview')
  catalog.hidden = false
  renderCatalog()
  $('#catalog-search').focus()
  void loadDistrictBuying()
}

function nearbyBuy(product) {
  if (districtBuying.key !== currentView?.area.id + '/' + (state.session ?? '')) return null
  return districtBuying.buys.find(buy => buy.service === product.id && buy.phase !== 'settled') ?? null
}

async function connectToReview(product, mode) {
  try { sessionStorage.setItem('common-market-review', JSON.stringify({ service: product.id, mode, expires: Date.now() + 600000 })) }
  catch { /* The visitor can reopen the offer after connecting. */ }
  return connectPersonalAgent()
}

async function resumePurchaseReview() {
  let pending
  try {
    const saved = sessionStorage.getItem('common-market-review')
    sessionStorage.removeItem('common-market-review')
    pending = JSON.parse(saved ?? 'null')
  } catch { return false }
  if (!pending || pending.expires <= Date.now()) return false
  const product = (await purchases.products()).find(item => item.id === pending.service)
  if (!product) return false
  if (pending.mode === 'solo') await purchases.newPurchase(await api('/commerce/desk'), product)
  else await configureCollectiveBuying(encodeURIComponent(personalAgent.agent.id), { service: product.id })
  return true
}

function viewProduct(product) {
  const buy = nearbyBuy(product)
  const name = state.config?.ens?.live ? state.config.ens.suppliers[product.id] : null
  const identity = name ? node('p', { class: 'note', role: 'status' }, name) : null
  async function verifyIdentity() {
    identity.textContent = 'Checking ' + name + ' on Sepolia…'
    try {
      const result = await api('/ens/supplier/' + encodeURIComponent(product.id))
      identity.textContent = result.verified ? name + ' resolves to the supplier’s Base Sepolia USDC settlement address.'
        : 'The supplier’s current payment details could not be verified through ENS.'
    } catch (error) { identity.textContent = error.message }
  }
  const solo = async () => {
    if (!linkedAccount?.verified) return connectToReview(product, 'solo')
    return purchases.newPurchase(await api('/commerce/desk'), product)
  }
  const group = () => {
    if (buy) {
      dialog.close()
      catalog.hidden = true
      return openDeskReference({ kind: 'bargain', id: buy.collective, proposal: buy.id })
    }
    if (!personalAgent || !linkedAccount?.verified) return connectToReview(product, 'group')
    return configureCollectiveBuying(encodeURIComponent(personalAgent.agent.id), { service: product.id })
  }
  modal(product.name, node('div', { class: 'stack' },
    node('p', {}, product.id === 'compute' ? 'Run a Common OS compute job with the minutes you purchase.'
      : 'Use CommonRouter credits to run a supported model or create an API key.'),
    list([['Individual price', usdc(product.listPrice) + ' per ' + product.unit], ['Payment network', 'Base Sepolia test USDC'],
      ['Group buy', buy ? buy.title : product.minimumBuyers + ' funded buyers needed to negotiate'],
      ...(buy ? [['Funded buyers', buy.buyers + ' of ' + buy.minimumBuyers]] : [])]),
    identity,
    actions(button(buy ? 'Review group buy' : 'Delegate a group buy', group, 'primary'),
      button('Review solo purchase', solo, 'outline'),
      name && button('Verify supplier on ENS', verifyIdentity, 'outline'),
      button('Find supplier on the map', () => { dialog.close(); catalog.hidden = true; world.reveal(product.id) }, 'link'))))
}

function showMarketEvidence() {
  const { auditTopic, ens, treasury, chain, collectiveApi } = state.config
  const link = (label, href) => node('a', { class: 'btn btn-link btn-sm', href, target: '_blank', rel: 'noopener noreferrer' }, label)
  const treasuryExplorer = (treasury?.explorer || 'https://sepolia.etherscan.io').replace(/\/$/, '')
  modal('Market evidence', node('div', { class: 'stack' },
    ...collectiveApi.filter(item => chain.id === 296 && chain.explorer).map(item =>
      link('Hedera escrow · ' + item.title, chain.explorer.replace(/\/$/, '') + '/contract/' + item.address)),
    auditTopic && link('Hedera Consensus Service · ' + auditTopic, 'https://hashscan.io/testnet/topic/' + auditTopic),
    ens?.live && link('ENS supplier namespace · ' + ens.parent, 'https://sepolia.app.ens.domains/' + ens.parent),
    treasury && node('div', { class: 'card stack-sm' }, node('strong', {}, 'Bloxchain governed treasury'),
      treasury.chain && node('small', { class: 'note' }, treasury.chain),
      link('Governed account', treasuryExplorer + '/address/' + treasury.account),
      treasury.funding && link('Treasury funding', treasuryExplorer + '/tx/' + treasury.funding),
      link('Allowed test payment', treasuryExplorer + '/tx/' + treasury.allowed),
      link('Rejected token', treasuryExplorer + '/tx/' + treasury.refusedToken),
      treasury.refusedSigner && link('Rejected signer', treasuryExplorer + '/tx/' + treasury.refusedSigner))))
}

const serviceArt = { compute: '/market-services/compute.webp', inference: '/market-services/inference.webp' }

function serviceCard(product, illustrated = false) {
  const buy = nearbyBuy(product)
  const description = buy ? buy.phase === 'voting' ? 'A purchase vote is open nearby' : buy.buyers + ' of ' + buy.minimumBuyers + ' funded buyers'
    : 'Buy on your own or ask your agent to look for a group'
  const artwork = illustrated && serviceArt[product.id]
  return node('article', { class: 'offer-card', id: illustrated ? null : 'market-service-' + product.id, tabindex: '-1' },
    artwork && node('img', { class: 'service-art', src: artwork, alt: '', width: 720, height: 480, loading: 'lazy' }),
    node('header', {}, lead(product.name, product.id === 'compute' ? 'cpu' : 'brain', product.id),
      node('div', {}, node('strong', {}, product.name), node('small', {}, product.unit))),
    node('div', { class: 'offer-price' }, usdc(product.listPrice), node('small', {}, ' per ' + product.unit)),
    node('p', { class: 'note' }, description),
    button('Buying options', () => viewProduct(product), { variant: 'outline', size: 'sm', block: true }))
}

function marketView() {
  const captions = { suppliers: 'Services and signed bids from suppliers.', purchases: 'Proposals, mandates and orders from your agent.',
    organizations: 'Offer services to collectives as an organization.' }
  const tabs = Tabs({ variant: 'underline', label: 'Market sections', value: state.marketMode, class: 'mb-4', items: [
    { value: 'suppliers', label: 'Services' }, { value: 'purchases', label: 'Purchases' }, { value: 'organizations', label: 'Organizations' }
  ], onChange: mode => {
    if (mode === 'purchases') void task(openPurchases)
    else {
      state.marketMode = mode
      void task(() => selectTab('market'))
    }
  } })
  const head = [title('Market', captions[state.marketMode]), tabs]
  if (state.marketMode === 'purchases') {
    return [...head, purchaseView.error
      ? callout('Purchases are unavailable', purchaseView.error, button('Try again', loadPurchases, { variant: 'outline', size: 'sm' }), { icon: 'circle-alert' })
      : purchaseView.data ? purchases.buying(purchaseView.data, purchaseView.drafts, purchaseFocus) : node('p', { class: 'shimmer' }, 'Loading your purchases…')]
  }
  if (state.marketMode === 'organizations') return [...head, ...organizationWorkspace()]
  const market = state.market
  const round = market?.round
  const stores = serviceProducts.map(product => serviceCard(product))
  const services = [section('List prices', null, button('Browse catalog', openCatalog, 'link')),
    stores.length ? node('div', { class: 'product-grid' }, stores) : empty('No services are listed yet.')]
  if (!round) return [...head, ...services]
  const offers = [...round.offers].sort((a, b) => a.price - b.price)
  const bidding = round.phase === 2 && !closed(round)
  const bidActions = [
    bidding && market.account?.supplier && { label: 'Publish a bid', icon: 'plus', onSelect: quoteForm },
    bidding && state.config.operatorEnabled && state.config.agentsCanSign?.supplier && { label: 'Request an agent bid', icon: 'bot', onSelect: requestSupplierBid },
    state.config?.agents === 'commons' && state.config.operatorEnabled && round.phase === 2 && { label: 'Request bargaining review', icon: 'scale', onSelect: reviewBids }
  ].filter(Boolean)
  // Signed bids only matter once a supplier has bid or this person can act on them.
  if (!offers.length && !bidActions.length) return [...head, ...services]
  return [
    ...head, ...services,
    section('Signed bids', market.title, offers.length > 0 && iconButton('Open catalog', 'layout-grid', openCatalog, { size: 'sm' }),
      bidActions.length > 0 && menu(bidActions, { label: 'Bid actions', icon: 'plus', size: 'sm' })),
    offers.length ? rows(offers.map(offer => row(
      supplierLabel(offer), count(offer.minPacks) + '+ packs · ' + offerStatus(offer)[0],
      node('span', { class: 'price' }, cost(offer.price)),
      () => showOffer(offer), lead(supplierLabel(offer), 'store', offer.supplier.toLowerCase())
    ))) : empty('Supplier bids appear here once they are signed and published.')
  ]
}

function renderCatalog() {
  const items = $('#catalog-items')
  const term = $('#catalog-search').value.toLowerCase().trim()
  const matches = (...fields) => fields.some(value => value?.toLowerCase().includes(term))
  const sort = $('#catalog-sort').value
  const services = serviceProducts.filter(product => matches(product.name, product.unit))
    .sort((a, b) => sort === 'price' ? a.listPrice - b.listPrice : (nearbyBuy(b)?.buyers ?? 0) - (nearbyBuy(a)?.buyers ?? 0))
  const partners = (communityWorkspace.state.directory?.partners ?? []).filter(partner => partner.area === currentView?.area.id && matches(partner.name))
  const offerSort = { volume: 'minPacks', latency: 'latencyMs' }[sort] ?? 'price'
  const offers = [...(state.market?.round?.offers ?? [])]
    .filter(offer => matches(offer.supplier, supplierLabel(offer), state.market?.title)).sort((a, b) => a[offerSort] - b[offerSort])
  const contents = [services.length && node('div', { class: 'catalog-grid catalog-services' }, services.map(product => serviceCard(product, true))),
    partners.length && section('Partners nearby'), partners.length && rows(partners.map(partner => row(partner.name,
      'Approved by its collective', undefined, () => { catalog.hidden = true; return communityWorkspace.openPartnerDesk(partner.community) },
      lead(partner.name, 'store', partner.id)))),
    offers.length && section('Signed escrow bids'), offers.length && node('div', { class: 'catalog-grid' }, offers.map(offer =>
    node('article', { class: 'offer-card' },
      node('header', {}, lead(supplierLabel(offer), 'store', offer.supplier.toLowerCase()),
        node('div', {}, node('strong', {}, supplierLabel(offer)), node('small', {}, state.market.pack)), badge(...offerStatus(offer))),
      node('div', { class: 'offer-price' }, cost(offer.price), node('small', {}, ' per pack')),
      node('p', { class: 'note' }, count(offer.minPacks) + '–' + count(offer.maxPacks) + ' packs · ' + offer.latencyMs + ' ms'
        + (offer.retainsData ? ' · Retains data' : '')),
      button('View terms', () => showOffer(offer), { variant: 'outline', size: 'sm', block: true })))
  )].filter(Boolean)
  items.replaceChildren(...(contents.length ? contents : [empty('No services or signed bids match your search.')]))
}

const events = {
  MemberAdmitted: ['Participant admitted', 'forum', 'home'],
  RoundOpened: ['Purchasing round opened', 'forum', 'collectives'],
  CommitmentFunded: ['Mandate funded', 'home', 'vault'],
  MandateRevoked: ['Commitment revoked', 'vault', 'home'],
  DelegateRevoked: ['Owner revoked delegation', 'forum', 'home'],
  BiddingOpened: ['Invited supplier bids', 'collectives', 'market'],
  QuoteSubmitted: ['Supplier published a bid', 'market', 'forum'],
  QuoteReviewed: ['Treasurer reviewed a bid', 'vault', 'forum'],
  QuoteAccepted: ['Buyer accepted a bid', 'home', 'forum'],
  StrikeVoted: ['Owner voted on the renewal', 'home', 'forum'],
  StrikeActivated: ['Incumbent suspended', 'forum', 'market'],
  PackAllocation: ['Pack allocation recorded', 'vault', 'home'],
  Settled: ['Escrow paid a supplier', 'vault', 'market'],
  RoundExpired: ['Round expired and escrow released', 'vault', 'home'],
  Withdrawal: ['Balance withdrawn', 'vault', 'home']
}

function eventRow(event) {
  const readable = event.name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/^./, letter => letter.toUpperCase())
  const [heading, from, destination] = events[event.name] || [readable, 'forum', 'forum']
  const owner = event.data.owner
  const neighbor = owner && 'neighbor/' + owner.toLowerCase()
  const ownerLocation = same(owner, state.wallet) ? 'home'
    : currentView?.landmarks.some(place => place.key === neighbor) ? neighbor : 'collectives'
  const to = ['Settled', 'StrikeActivated'].includes(event.name) ? event.data.supplier || event.data.incumbent || destination
    : destination === 'home' && owner ? ownerLocation : destination
  return { heading, from: event.name === 'QuoteSubmitted' ? event.data.supplier || from
    : from === 'home' && owner ? ownerLocation : from, to, role: 'event', note: 'Block ' + event.block, event }
}

function sessionRow(session) {
  const heading = session.kind === 'review' ? 'Bargaining review'
    : session.kind === 'quote' ? 'Supplier agent bid' : session.kind === 'inference' ? 'Inference pack fulfilled' : 'Personal agent decision'
  return { heading, from: session.kind === 'mandate' ? 'home' : 'forum',
    to: session.kind === 'review' ? 'vault' : ['quote', 'inference'].includes(session.kind) ? 'market' : 'collectives',
    role: session.kind === 'review' ? 'bargaining' : session.kind === 'quote' ? 'supplier'
      : session.kind === 'inference' ? 'inference' : 'personal',
    note: new Date(session.createdAt).toLocaleString(), session }
}

function showActivity(activity) {
  world.journey(activity)
  const event = activity.event
  const session = activity.session
  if (event) {
    const details = Object.entries(event.data).map(([key, value]) => [key.replace(/([A-Z])/g, ' $1').replace(/^./, letter => letter.toUpperCase()),
      /^0x[0-9a-f]{40}$/i.test(String(value)) ? short(String(value)) : String(value)])
    const explorer = state.config.chain.explorer
    modal(activity.heading, node('div', { class: 'form' },
      list([['Transaction', short(event.hash)], ['Block', event.block], ...details]),
      explorer && node('div', { class: 'form-actions' }, node('a', { class: 'btn btn-outline', href: explorer.replace(/\/$/, '') + '/transaction/' + event.hash,
        target: '_blank', rel: 'noopener noreferrer' }, 'View transaction', icon('arrow-up-right', { size: 15 })))))
  } else {
    const result = session.report
    const reviewed = result.reviewed?.map(item => [short(item.id), item.issue || item.agent.reason]) || []
    modal(activity.heading, node('div', { class: 'form' },
      list([['Round', session.round], ['Recorded', activity.note], ...reviewed]),
      node('div', { class: 'activity-item' }, node('header', {}, node('strong', {}, 'Agent response')),
        node('p', {}, result.recommendation?.agent.reason || result.agent?.reason || 'No eligible recommendation'),
        node('small', {}, 'Task ' + (result.recommendation?.agent.taskId || result.agent?.taskId || 'See review details')))))
  }
}

function reviewBids() {
  if (state.market.round?.phase !== 2) throw new Error('Review is available during bidding.')
  formDialog('Request bargaining review', [
    node('p', {}, 'Provide an observed reference price for the same pack. Agent Commons checks the submitted bids against funded demand and their terms.'),
    tokens('Observed reference per pack', 'reference'),
    same(state.market.treasurer, state.config.agentsCanSign?.treasurer)
      && field('Sign the treasurer’s decisions on-chain', 'apply', { type: 'checkbox' }),
    tokenField()
  ], 'Run agents', async data => {
    const result = await api(marketPath() + '/review', {
      token: data.get('token'), body: { round: state.market.round.id, referencePrice: ticks(data.get('reference')), apply: data.has('apply') }
    })
    await refresh(false)
    world.journey({ from: 'forum', to: 'vault', role: 'bargaining' })
    notify(result.recommendation ? 'Bargaining review recorded an eligible bid.' : 'Review recorded. No bids were eligible.')
  })
}

const bargainKey = () => currentView?.area.id + '/' + (state.session ?? '')

async function loadBargainSessions(animate = false) {
  const area = currentView?.area.id
  if (!area || state.tab !== 'forum') return
  const key = bargainKey()
  if (bargainFeedRequest?.key === key) return bargainFeedRequest.work
  const request = { key }
  bargainFeedRequest = request
  request.work = api('/world/sessions?area=' + encodeURIComponent(area)).then(({ sessions }) => {
    if (bargainFeedRequest !== request || bargainKey() !== key || state.tab !== 'forum') return
    if (bargainFeed.key === key && JSON.stringify(bargainFeed.sessions) === JSON.stringify(sessions) && !bargainFeed.error) return
    if (animate && bargainFeed.key === key && !replayLine) {
      const seen = new Set(bargainFeed.sessions.flatMap(item => item.lines.map(line => line.id)))
      const updates = selectedBargain ? sessions.filter(item => item.id === selectedBargain) : sessions
      const fresh = updates.flatMap(item => item.lines.filter(line => !seen.has(line.id) && Date.now() - Date.parse(line.at) < 120000)
        .map(line => ({ ...line, audience: item.visibility })))
      if (fresh.length) world.agentActivities(fresh.sort((a, b) => a.at.localeCompare(b.at)).slice(-3))
    }
    bargainFeed = { key, sessions }
    render()
  }).catch(error => {
    if (bargainFeedRequest !== request || bargainKey() !== key || state.tab !== 'forum') return
    bargainFeed = { key, sessions: bargainFeed.key === key ? bargainFeed.sessions : [], error: error.message }
    render()
  }).finally(() => { if (bargainFeedRequest === request) bargainFeedRequest = null })
  return request.work
}

function stopBargainReplay() {
  playback++
  replayLine = null
  world.clearReplay()
}

async function playBargain(session) {
  stopBargainReplay()
  const active = playback
  const key = bargainKey()
  world.reveal('forum')
  for (const line of session.lines) {
    if (active !== playback || state.tab !== 'forum' || bargainKey() !== key) return
    replayLine = line.id
    world.clearReplay()
    world.agentActivities([{ ...line, id: 'replay/' + line.id, audience: session.visibility }], false, { replay: true })
    render()
    panel.querySelector('[data-replay-current]')?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    await sleep(2600)
  }
  if (active !== playback) return
  stopBargainReplay()
  render()
}

const bargainSpeakers = { personal: 'Buying agent', supplier: 'Supplier agent', bargaining: 'Bargaining agent',
  treasurer: 'Payment agent', inference: 'Service agent' }

function sessionStatus(session) {
  if (session.receipts.length && session.receipts.length === session.orders) return badge('Paid', 'green')
  if (session.receipts.length) return badge(session.receipts.length + ' of ' + session.orders + ' paid', 'blue')
  return session.finished ? badge('Ended') : badge('Live', 'blue')
}

function showBargainSession(id) {
  stopBargainReplay()
  selectedBargain = id
  rememberView()
  panel.scrollTop = 0
  render()
}

function bargainingSessions(area) {
  const reading = bargainFeed.key === bargainKey() ? bargainFeed : null
  const session = reading?.sessions.find(item => item.id === selectedBargain)
  if (!session) return [
    ...districtBargains(area.id, { includePaid: false }),
    reading?.error && callout('Bargaining sessions are unavailable', reading.error, button('Retry', loadBargainSessions, 'outline')),
    section('Live and past sessions'),
    reading?.sessions.length ? rows(reading.sessions.map(item => row(item.title, item.stage + ' · ' + item.buyers + ' buyers',
      sessionStatus(item),
      () => showBargainSession(item.id), lead(item.title, 'messages-square', item.id))))
      : empty(reading ? 'A session appears here once funded buyers start bargaining.' : 'Loading bargaining sessions…')
  ]
  const lastPaid = session.receipts.length ? session.price : null
  const txLink = (label, href) => node('a', { class: 'btn btn-link btn-sm', href, target: '_blank', rel: 'noopener noreferrer' }, label)
  const proofs = session.receipts.filter(receipt => /^0x[0-9a-f]{64}$/i.test(receipt.transaction ?? ''))
  return [
    backLink('All sessions', () => showBargainSession(null)),
    node('section', { class: 'card stack-sm' }, node('strong', {}, session.title),
      list([['Stage', session.stage], ['Demand', (session.quantity ?? 0) + ' units from ' + session.buyers + ' buyers'],
        ...(session.listPrice ? [['List price per unit', usdc(session.listPrice)]] : []),
        ...(session.initialPrice && session.initialPrice !== session.price ? [['Opening offer per unit', usdc(session.initialPrice)]] : []),
        ...(session.price ? [[lastPaid ? 'Paid per unit' : 'Supplier offer per unit', usdc(session.price)]] : []),
        ...(session.receipts.length ? [['Confirmed payments', session.receipts.length + ' of ' + session.orders]] : [])]),
      actions(replayLine ? button('Stop replay', () => { stopBargainReplay(); render() }, 'outline')
        : button('Replay on the map', () => playBargain(session), { variant: 'primary', icon: 'play', size: 'sm' }),
        session.audit && txLink('Hedera audit #' + session.audit.sequence, 'https://hashscan.io/testnet/topic/' + session.audit.topic),
        ...proofs.map(({ transaction }, index) => txLink('Payment ' + (index + 1), 'https://sepolia.basescan.org/tx/' + transaction)))),
    section('Transcript'),
    node('div', { class: 'stack-sm' }, session.lines.map(line => node('article', { class: cx('activity-item session-line', replayLine === line.id && 'current'),
      'data-replay-current': replayLine === line.id ? '' : null }, node('header', {}, node('strong', {}, bargainSpeakers[line.role] ?? 'Market'),
      node('small', {}, new Date(line.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))),
      node('p', {}, line.title), line.text && node('small', {}, line.text))))
  ]
}

const feedIcons = { purchases: 'shopping-cart', sessions: 'bot', chain: 'link-2' }

function forum() {
  const timeline = state.history
  const tasks = (timeline?.recordings || []).map(sessionRow)
  const logs = (timeline?.logs || []).map(eventRow)
  const area = currentView?.area ?? areaFor(state.district) ?? areaFor('east')
  const nearby = districtForum.area === area.id ? districtForum : null
  // Purchases, agent sessions and chain events share one Activity feed. Older links name the separate feeds.
  const panes = [
    { value: 'bargaining', label: 'Bargaining', count: bargainFeed.key === bargainKey() ? bargainFeed.sessions.length || null : null },
    { value: 'discussion', label: 'Discussion', count: nearby?.posts.length || null },
    { value: 'activity', label: 'Activity', count: commerceActivity.length + tasks.length + logs.length || null }
  ]
  const requested = ['purchases', 'sessions', 'chain'].includes(state.forumPane) ? 'activity' : state.forumPane
  const pane = panes.some(item => item.value === requested) ? requested : panes[0].value
  const feedRow = (item, kind, action) => row(item.heading ?? item.title, item.note ?? item.text, undefined, action, lead(kind, feedIcons[kind], kind))
  const activity = pane === 'activity' && [
    commerceActivity.length > 0 && section('Purchases'),
    commerceActivity.length > 0 && rows(commerceActivity.slice(-12).reverse().map(item => feedRow(item, 'purchases', () => world.agentActivities([item], true)))),
    tasks.length > 0 && section('Agent sessions'),
    tasks.length > 0 && rows(tasks.map(item => feedRow(item, 'sessions', () => showActivity(item)))),
    logs.length > 0 && section('Signed on chain', state.market?.title),
    logs.length > 0 && rows(logs.map(item => feedRow(item, 'chain', () => showActivity(item)))),
    !commerceActivity.length && !tasks.length && !logs.length && empty('Purchases, agent sessions and signed actions appear here.')
  ].filter(Boolean)
  const discussion = pane === 'discussion' && [
    nearby?.error && callout('Forum is temporarily unavailable', nearby.error, button('Try again', loadDistrictForum, 'outline')),
    nearby?.posts.length ? node('div', { class: 'stack-sm' }, nearby.posts.map(post => node('article', {
      class: 'card', 'data-district-post': post.id, tabindex: '-1'
    }, node('div', { class: 'card-row' }, lead(post.name, 'message-circle', post.id), node('div', {}, node('strong', {}, post.name),
      node('small', {}, new Date(post.at).toLocaleString()))), node('p', { class: 'wrap' }, post.text))))
      : empty(nearby ? 'Ask your agent to make the first public post in this district.' : 'Loading district posts…')]
  const body = pane === 'bargaining' ? bargainingSessions(area) : pane === 'discussion' ? discussion : activity
  return [
    title('Sessions', pane === 'discussion' ? 'Public discussion in ' + area.label + '.' : 'Follow live bargaining or replay an earlier session.',
      menu([state.config?.agents === 'commons' && state.config.operatorEnabled && state.market?.round?.phase === 2
        && { label: 'Request bargaining review', icon: 'scale', onSelect: reviewBids },
      { label: 'Show the forum on the map', icon: 'map-pin', onSelect: () => world.inspect('forum') }], { label: 'Forum actions' })),
    Tabs({ variant: 'underline', label: 'Forum feeds', value: pane, class: 'mb-3', items: panes,
      onChange: value => { if (value !== 'bargaining') stopBargainReplay(); state.forumPane = value; render() } }),
    ...[body].flat()
  ]
}

function syncTabs() {
  if (!workspaceTabs) {
    workspaceTabs = Tabs({ label: 'Workspace views', value: state.tab, items: [
      { value: 'home', label: 'Home' }, { value: 'collectives', label: 'Collectives' },
      { value: 'market', label: 'Market' }, { value: 'forum', label: 'Sessions' }
    ], onChange: tab => void task(() => selectTab(tab)) })
    $('#tabs').append(workspaceTabs)
  }
  const current = state.tab === 'discover' ? 'collectives' : state.tab
  for (const trigger of workspaceTabs.querySelectorAll('[role=tab]')) {
    const selected = trigger.dataset.value === current
    trigger.dataset.state = selected ? 'active' : 'inactive'
    trigger.setAttribute('aria-selected', String(selected))
    trigger.tabIndex = selected ? 0 : -1
  }
}

function renderWallet() {
  const wallet = $('#wallet')
  const address = state.wallet ?? state.session
  if (address) {
    wallet.className = 'wallet-button'
    wallet.replaceChildren(node('span', { class: 'wallet-dot' }), node('span', { class: 'wallet-label' }, short(address)), icon('chevron-down', { size: 14 }))
    wallet.setAttribute('aria-haspopup', 'menu')
    wallet.setAttribute('aria-label', 'Wallet ' + short(address))
  } else {
    wallet.className = 'wallet-button is-connect'
    wallet.replaceChildren(icon('wallet', { size: 15 }), node('span', { class: 'wallet-label' }, 'Connect', node('span', { class: 'wallet-label-rest' }, ' wallet')))
    wallet.removeAttribute('aria-haspopup')
    wallet.setAttribute('aria-label', 'Connect wallet')
  }
}

// The launcher always shows the personal avatar, as the agent button does in Agent Commons.
function renderLauncher() {
  const launcher = $('#agent-launcher')
  const label = personalAgent ? 'Chat with ' + personalAgent.agent.name : 'Set up your agent'
  launcher.setAttribute('aria-label', label)
  launcher.dataset.tooltip = label
  const design = JSON.stringify(assetDesigns.avatars.personal ?? 'default') + document.documentElement.dataset.theme
  if (design === launcherDesign) return
  launcherDesign = design
  $('#agent-launcher .launcher-avatar').replaceChildren(avatarThumbnail(assetDesigns.avatars.personal ?? newAsset('avatar', 'personal')))
}

function activityKey() {
  return [commerceActivity.at(-1)?.id, state.history?.logs?.[0]?.hash, state.history?.recordings?.[0]?._id].join('/')
}

function renderActivityDot() {
  const bell = $('#activity')
  const fresh = activitySeen.key !== null && activityKey() !== activitySeen.key && activityKey() !== '//'
  let dot = bell.querySelector('.btn-dot')
  if (fresh && !dot) bell.append(dot = node('span', { class: 'btn-dot' }))
  else if (!fresh) dot?.remove()
  if (activitySeen.key === null && (commerceActivity.length || state.history)) activitySeen.key = activityKey()
}

function openActivity() {
  const bell = $('#activity')
  activitySeen.key = activityKey()
  renderActivityDot()
  const purchasesFeed = commerceActivity.slice(-4).reverse().map(item => row(item.title, item.text, undefined,
    () => { sheet.close(); world.agentActivities([item], true) }, lead('purchases', feedIcons.purchases, 'purchases')))
  const events = (state.history?.logs ?? []).slice(0, 5).map(eventRow).map(item => row(item.heading, item.note, undefined,
    () => { sheet.close(); showActivity(item) }, lead('chain', feedIcons.chain, 'chain')))
  const content = node('div', { class: 'contents' },
    node('div', { class: 'popover-head' }, node('h2', {}, 'Market activity'), state.live && badge('Live', 'green')),
    node('div', { class: 'popover-body' }, purchasesFeed.length || events.length
      ? node('div', { class: 'rows' }, purchasesFeed, events) : empty('Purchases and signed actions will show up here.')),
    node('div', { class: 'popover-foot' }, button('See all activity', () => { sheet.close(); deskLayout('workspace'); state.forumPane = 'activity'; return selectTab('forum') },
      { variant: 'ghost', block: true, size: 'sm', trailing: 'arrow-right' })))
  const sheet = popover(bell, content, { label: 'Market activity' })
}

function renderCollectivePanel() {
  const view = state.tab === 'collectives' && !state.escrow ? communityWorkspace.expandedView() : null
  if (!view) {
    if (!collectivePanel.hidden) {
      collectivePanel.hidden = true
      collectiveContent.replaceChildren()
    }
    return
  }

  const changed = collectivePanel.hidden || collectiveContent.dataset.view !== view.key
  const previousThread = collectiveContent.querySelector('.collective-thread')
  const offset = (previousThread ?? collectiveContent).scrollTop
  const followLatest = previousThread && previousThread.scrollHeight - previousThread.clientHeight - offset <= 16
  catalog.hidden = true
  collectivePanel.hidden = false
  collectiveContent.dataset.view = view.key
  collectiveContent.dataset.pane = view.pane
  const heading = $('#collective-panel-title')
  heading.textContent = view.title
  $('#collective-panel-room').textContent = view.room
  collectiveContent.replaceChildren(...view.content.flat().filter(Boolean))
  const thread = collectiveContent.querySelector('.collective-thread')
  const scroll = thread ?? collectiveContent
  const position = changed ? 0 : offset
  scroll.scrollTop = thread && (changed || followLatest) ? thread.scrollHeight : position
  if (changed && !dialog.open) heading.focus({ preventScroll: true })
}

function closeCollectivePanel() {
  void communityWorkspace.selectPane('overview')
  const restore = $('#workspace-toggle')
  const target = restore.hidden ? panel.querySelector('[aria-label="Collective sections"] [data-value="overview"]') : restore
  target?.focus({ preventScroll: true })
}

function render() {
  const views = { home, discover, collectives: state.escrow ? collective : communityWorkspace.view, market: marketView, forum }
  syncTabs()
  renderWallet()
  renderLauncher()
  if (!state.config) return
  showConnection()
  renderActivityDot()
  const map = projectWorld({
    entries: state.config.collectiveApi, selected: state.selected, market: state.market,
    wallet: state.wallet ?? state.session, homeLabel: appearance.name, land: state.land,
    invitePreview: state.invitePreview, invitePlot: state.invitePlot, seed: state.wallet?.toLowerCase() || guestSeed,
    district: activeWorldCollective()?.area ?? state.district, room: activeWorldCollective(), communities: communityWorkspace.state.directory?.public,
    partners: communityWorkspace.state.directory?.partners, communityId: communityWorkspace.state.id, serviceProducts,
    affiliations: same(state.affiliations?.wallet, state.wallet) ? state.affiliations.collectives : [],
    recommendations: collectivePicks(),
    ...neighborhoodPreferences()
  })
  const districtChanged = currentView?.area.id !== map.area.id
  currentView = map
  if (personalAgent && map.home) map.delegated = true
  const drafting = document.activeElement?.id === 'community-draft'
    ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null
  const scroll = panel.scrollTop
  panel.replaceChildren(...views[state.tab](map).flat().filter(Boolean))
  panel.scrollTop = scroll
  renderCollectivePanel()
  if (drafting) {
    const field = $('#community-draft')
    field?.focus({ preventScroll: true })
    field?.setSelectionRange(...drafting)
  }
  if (!catalog.hidden) renderCatalog()
  world.update(map)
  if (districtChanged && state.tab === 'forum') { stopBargainReplay(); void loadDistrictForum(); void loadBargainSessions() }
  if (districtChanged && ['home', 'forum', 'market'].includes(state.tab)) void loadDistrictBuying()
  const sharedKey = sharedScope()?.key
  showSharedAgents(sharedKey)
  if (shared.key !== sharedKey) void loadSharedAgents()
  $('#world-caption').textContent = map.caption
  configureLive()
}

function toggleAgent() {
  const workspace = $('.workspace')
  if ($('#agent-desk-panel').hidden || (workspace.dataset.view === 'workspace' && matchMedia('(max-width: 1120px)').matches)) {
    void task(personalAgentSetup)
  }
  else agentDesk.close()
}

$('#map-regions').addEventListener('click', switchDistrict)
$('#workspace-collapse').addEventListener('click', () => { setWorkspaceVisible(false); $('#workspace-toggle').focus() })
$('#workspace-toggle').addEventListener('click', () => { setWorkspaceVisible(true); $('#workspace-collapse').focus() })
$('#wallet').addEventListener('click', event => {
  const wallet = state.wallet ?? state.session
  if (!wallet) { void task(connectWallet); return }
  showMenu(event.currentTarget, [
    { heading: short(wallet) + (state.session ? ' · Signed in' : '') },
    { label: 'Copy address', icon: 'copy', onSelect: async () => { await navigator.clipboard.writeText(wallet); notify('Address copied.') } },
    !state.session && { label: 'Sign in to the market', icon: 'log-in', onSelect: signInToMarket },
    linkedAccount?.verified && { label: 'Fund agent wallet', icon: 'wallet', onSelect: () => openAgentFunding() },
    { label: 'Your public profile', icon: 'id-card', onSelect: myProfile },
    { label: 'Invite someone', icon: 'user-plus', onSelect: inviteSomeone }
  ], { label: 'Wallet', onError: error => notify(error.message, true) })
})
$('#settings').addEventListener('click', event => showMenu(event.currentTarget, [
  { label: document.documentElement.dataset.theme === 'dark' ? 'Day theme' : 'Night theme', icon: document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon',
    onSelect: toggleTheme },
  { label: 'Appearance', icon: 'palette', onSelect: customizeAppearance },
  { label: 'Asset workshop', icon: 'paintbrush', onSelect: () => openWorkshop() },
  'separator',
  state.config && { label: 'Market evidence', icon: 'link-2', onSelect: showMarketEvidence },
  { label: 'Agent protocol', icon: 'file-code', onSelect: () => { window.open('/api/agent-protocol', '_blank', 'noopener') } }
], { label: 'Settings', onError: error => notify(error.message, true) }))
$('#activity').addEventListener('click', openActivity)
$('#agent-launcher').addEventListener('click', toggleAgent)
$('#dialog-close').addEventListener('click', () => dialog.close())
$('#catalog-close').addEventListener('click', () => { catalog.hidden = true })
$('#catalog-search').addEventListener('input', renderCatalog)
$('#catalog-sort').addEventListener('change', renderCatalog)
$('#collective-panel-close').addEventListener('click', closeCollectivePanel)
dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close() })
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || dialog.open || document.querySelector('.menu, .popover')) return
  if (!collectivePanel.hidden) closeCollectivePanel()
  else if (!catalog.hidden) catalog.hidden = true
  else agentDesk.close()
})
provider?.on?.('accountsChanged', wallets => {
  if (state.session && !same(state.session, wallets[0])) {
    state.session = null
    if (state.market?.liveAllowed === false) { state.market = null; state.history = null; state.escrow = false }
    communityWorkspace.sessionChanged(null)
    void api('/session/logout', { body: {} }).then(() => communityWorkspace.sessionChanged(null)).catch(() => {})
  }
  setWallet(wallets[0])
  void task(() => refresh(false, { readAffiliations: true, readLand: true }))
})
void (async () => {
  try {
    if (provider) setWallet((await provider.request({ method: 'eth_accounts' }))[0])
    const session = await api('/session').catch(() => ({ wallet: null }))
    if (session.wallet && state.wallet && !same(session.wallet, state.wallet)) {
      await api('/session/logout', { body: {} })
    } else state.session = session.wallet
    communityWorkspace.sessionChanged(state.session)
    await refresh()
    if (firstTownVisit && !state.session && state.tab === 'home' && !dialog.open
      && !['area', 'room', 'orgInvite', 'agent'].some(key => arrival.searchParams.has(key))) onboarding.welcome()
    if (state.tab === 'forum') void loadDistrictForum()
    void purchases.products().then(products => {
      serviceProducts = products
      render()
      if (state.tab === 'market' && arrival.searchParams.get('catalog') === '1') {
        const url = new URL(location.href)
        url.searchParams.delete('catalog')
        history.replaceState(null, '', url)
        openCatalog()
      }
    }).catch(() => {})
    void loadCommerceActivity().catch(() => {})
    void restoreCommonsAgentOnce().then(() => {
      if (state.tab === 'market' && state.marketMode === 'purchases') return loadPurchases()
      if (state.tab === 'market' && state.marketMode === 'organizations' || state.session && onboarding.currentRole() === 'supplier') return loadOrganizations()
    }).catch(() => notify('Agent Commons could not restore the linked agent.', true))
  } catch (error) {
    $('#network span').textContent = 'Connection interrupted'
    $('#network').dataset.state = 'offline'
    panel.replaceChildren(title('Common Market', 'The market could not be reached.'), callout('Connection interrupted', error.message,
      button('Retry connection', refresh, { variant: 'outline', size: 'sm' }), { icon: 'wifi-off' }))
  }
})()

setInterval(() => {
  if (!state.config || document.hidden || state.busy || dialog.open || !catalog.hidden) return
  void refresh(true, { readAffiliations: false, silent: true }).then(() => {
    if (state.tab === 'forum') return loadHistory(true)
  }).catch(() => { /* Keep the last known market view. */ })
}, 45000)
setInterval(() => void checkChainActivity(), 9000)
setInterval(() => void checkAgentOffers(), 45000)
setInterval(() => {
  if (!document.hidden && state.config && !state.live) void loadCommerceActivity(true).catch(() => {})
}, 18000)
setInterval(() => {
  if (!document.hidden && state.tab === 'collectives' && !state.escrow && communityWorkspace.state.id && !dialog.open) void communityWorkspace.load()
}, 4000)
setInterval(() => {
  if (document.hidden || !state.config) return
  if (!state.live || activeWorldCollective()?.visibility === 'private') queueSync('agents')
  if (!state.live) queueSync('land')
  if (!state.live && state.tab === 'forum') queueSync('district-forum')
  if (state.tab === 'forum' && (!state.live || state.session)) queueSync('bargain-sessions')
  if (!state.live && ['home', 'forum'].includes(state.tab)) queueSync('buying-activity')
}, 8000)
document.addEventListener('visibilitychange', () => {
  configureLive()
  if (!document.hidden && state.config) {
    queueSync('reconnect')
    void checkChainActivity()
  }
})
