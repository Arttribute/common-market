import { createWorld } from './world.js'
import { neighborhoodMessage, previewInvitation, worldRegions } from './neighborhood.js'
import { projectWorld } from './world-view.js'
import { collectiveInterests, interestOptions, interestSignature, normalizeInterests, normalizeProfileName } from './interests.js'
import { presenceMessage } from './presence.js'
import { recommendationMessage } from './recommendations.js'
import { createLiveConnection } from './live.js'
import { createCommunityWorkspace } from './communities.js'
import { createDeskUI } from './agent-desk.js'
import { createPurchases } from './purchases.js'
import { areas, areaFor, areaForPlot } from './areas.js'
import { sessionMessage } from './session.js'
import { landscapes } from './buildings.js'
import { avatarPresets, drawAvatar, generateAsset, newAsset, parseAsset, renderAsset, roles, styles } from './assets.js'

const $ = selector => document.querySelector(selector)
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
try {
  guestSeed = localStorage.getItem('common-market-guest') || guestSeed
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
let toastTimer
let refreshGeneration = 0
let readingMarket = false
let affiliationGeneration = 0
let landGeneration = 0
let historyGeneration = 0
let playback = 0
let personalAgent = null
let linkedAccount = null
let currentView
let externalAgent = null
let serviceProducts = []
let commerceActivity = []
let purchaseView = { data: null, drafts: [], loading: false, error: null }
let purchaseFocus
let organizationsState = { mine: [], public: [] }
let organizationInvitation = arrival.searchParams.get('orgInvite')
const seenOffers = new Map()
const purchases = createPurchases({ api, node, button, field, modal, actions, card, notify, formDialog, inlineForm, select: choice,
  hasAccount: () => Boolean(linkedAccount?.verified), onConnect: connectPersonalAgent, connectExternal: connectExternalCommerce,
  onMotion: move => world.journey(move), closeDialog: () => dialog.close(), onBuying: openPurchases, onReference: openDeskReference })
const agentDesk = createDeskUI({ api, node, button, field, actions, notify, formDialog,
  currentAgent: () => personalAgent, hasAccount: () => Boolean(linkedAccount?.verified), onAccess: personalAgentAccess,
  onTasks: personalAgentTasks, onCheckIn: checkInCard, proposalCard: purchases.proposalCard, inlineOrder: purchases.inlineOrder,
  onAutomation: (id, suggestion) => linkedAccount?.verified ? backgroundAgentCard(id, suggestion) : button('Connect your account', connectPersonalAgent),
  signWallet: signInToMarket,
  host: $('#agent-desk-panel'), toggle: $('#agent-toggle'),
  avatar: () => avatarThumbnail(assetDesigns.avatars.personal ?? newAsset('avatar', 'personal')),
  onPresence: (agent, location) => world.agentPresence(agent, location),
  onStep: step => world.agentStep(step), onLayout: deskLayout, onReference: openDeskReference,
  closeDialog: () => dialog.close(), onConnect: () => personalAgent ? connectPersonalAgent() : personalAgentSetup() })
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
    if (room === 'commerce' && type === 'agent') queueSync('commerce')
    if (same(room, state.selected) && ['market', 'chain'].includes(type)) queueSync(type)
    if (type === 'community' && !state.escrow && state.tab === 'collectives' && room === 'c-' + communityWorkspace.state.id) {
      void communityWorkspace.load()
    }
  }
})
try {
  const saved = JSON.parse(localStorage.getItem('common-market-external-agent') || 'null')
  if (saved && /^0x[0-9a-f]{40}$/i.test(saved.wallet)) externalAgent = saved
} catch { /* An external agent can be configured later. */ }
const commonsSite = 'https://www.agentcommons.io'
const guide = { hidden: false, briefed: false, invited: false, skipped: [] }
try {
  const saved = JSON.parse(localStorage.getItem('common-market-guide') || '{}')
  for (const key of ['hidden', 'briefed', 'invited']) guide[key] = saved[key] === true
  if (Array.isArray(saved.skipped)) guide.skipped = saved.skipped.filter(value => typeof value === 'string')
} catch { /* A new visitor can start without storage. */ }
const catalog = $('#catalog')
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })
const price = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const units = () => state.config?.chain.unit || ''
const count = value => number.format(BigInt(value || 0))
const cost = ticks => price.format(Number(ticks) / 100) + ' ' + units()
const coins = wei => new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 }).format(Number(wei || 0) / 1e18) + ' ' + units()
const short = value => value ? value.slice(0, 6) + '…' + value.slice(-4) : '—'
const same = (first, second) => Boolean(first && second && first.toLowerCase() === second.toLowerCase())
const positive = value => BigInt(value || 0) > 0n

function node(tag, attrs = {}, ...children) {
  const element = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue
    if (key === 'class') element.className = value
    else if (key === 'onclick') element.addEventListener('click', value)
    else if (value === true) element.setAttribute(key, '')
    else element.setAttribute(key, value)
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false) element.append(child instanceof Node ? child : String(child))
  }
  return element
}

function button(label, action, tone = '', disabled = false) {
  return node('button', { class: 'button ' + tone, type: 'button', disabled, onclick: () => void task(action) }, label)
}

function title(heading, caption) {
  return node('header', { class: 'title-block' }, node('h1', {}, heading), caption && node('p', {}, caption))
}

function section(heading, caption) {
  return node('div', { class: 'section' }, node('h2', {}, heading), caption && node('small', {}, caption))
}

function card(heading, copy, content, tone = '') {
  return node('section', { class: 'card ' + tone }, node('h3', {}, heading), copy && node('p', {}, copy), content)
}

function row(heading, sub, end, action) {
  return node('button', { class: 'row', type: 'button', onclick: () => void task(action) },
    node('span', {}, node('strong', {}, heading), sub && node('small', {}, sub)), end)
}

function badge(label, color = '') {
  return node('span', { class: 'phase ' + color }, label)
}

function actions(...children) {
  return node('div', { class: 'actions' }, children)
}

function metrics(values) {
  return node('div', { class: 'metrics' }, values.map(([label, value]) =>
    node('div', { class: 'metric' }, node('b', {}, value), label)))
}

function list(values) {
  return node('dl', {}, values.flatMap(([label, value]) => [node('dt', {}, label), node('dd', {}, value)]))
}

function empty(message) {
  return node('p', { class: 'empty' }, message)
}

async function api(path, { body, token, signal } = {}) {
  const response = await fetch('/api' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: 'Bearer ' + token } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(result.error || 'The market is temporarily unavailable.'), { status: response.status })
  return result
}

function notify(message, error = false) {
  const status = $('#status')
  clearTimeout(toastTimer)
  status.textContent = message
  status.classList.toggle('error', error)
  status.hidden = false
  toastTimer = setTimeout(() => { status.hidden = true }, 6200)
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
  else url.searchParams.delete('area')
  if (state.tab === 'market' && state.marketMode !== 'suppliers') url.searchParams.set('market', state.marketMode)
  else url.searchParams.delete('market')
  if (state.escrow) url.searchParams.set('mode', 'escrow')
  else if (state.tab === 'collectives') url.searchParams.set('mode', 'communities')
  else url.searchParams.delete('mode')
  history.replaceState(null, '', url)
}

function showConnection() {
  if (!state.config) return
  const network = $('#network')
  network.querySelector('span').textContent = state.config.chain.name + (state.live ? ' · Live' : '')
  network.dataset.live = String(state.live)
  network.classList.remove('offline')
  $('#live-status').hidden = !state.live
}

function configureLive() {
  const room = communityWorkspace.state.room
  liveConnection.configure(document.hidden ? null : state.config?.live ?? null,
    state.market?.liveAllowed === false ? null : state.selected,
    !state.escrow && state.tab === 'collectives' && room?.visibility === 'public' ? room.id : null)
}

async function selectTab(tab) {
  state.tab = tab
  rememberView()
  panel.scrollTop = 0
  if (tab !== 'market') catalog.hidden = true
  render()
  if (tab === 'collectives' && !state.escrow) await communityWorkspace.load()
  if (tab === 'discover') await loadPeople(true)
  if (tab === 'forum' && state.market) await loadHistory()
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
  if (state.tab === 'market' && state.marketMode === 'purchases' && !panel.contains(document.activeElement?.closest('.purchase-review-body'))) render()
}

async function openDeskReference(reference) {
  if (reference.kind === 'organization' || reference.id === 'organizations') {
    deskLayout('workspace')
    state.marketMode = 'organizations'
    await selectTab('market')
    const profile = document.getElementById('organization-' + reference.id)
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
        const post = panel.querySelector('[data-message-id="' + CSS.escape(reference.message) + '"]')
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
      offer?.classList.add('market-highlight')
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
  async select(place) {
    await task(async () => {
      if (place.tab === 'neighbor') { showNeighbor(place.person); return }
      if (place.tab === 'inviter-preview') { meetInviter(); return }
      if (place.tab === 'community') {
        await (place.key.startsWith('partner/') ? communityWorkspace.openPartnerDesk(place.communityId) : communityWorkspace.open(place.communityId))
        return
      }
      if (place.service) { await selectTab('market'); return }
      if (place.tab === 'collectives' && place.key.startsWith('0x')) await selectMarket(place.key)
      else await selectTab(place.tab)
      if (place.tab === 'market' && place.key.startsWith('0x')) {
        const offer = state.market?.round?.offers.find(item => item.id === place.offerId)
        if (offer) showOffer(offer)
      }
    })
  }
})

const communityWorkspace = createCommunityWorkspace({ node, title, section, card, row, actions, button, badge, field, choice,
  formDialog, empty, api, render, short, signIn: signInToMarket, viewEscrow: selectMarket, deployEscrow: deployCommunityEscrow, draftOrganizationOffer,
  onReference: openDeskReference,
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
    rememberView()
    render()
  },
  shareInvitation: invitationDialog, invitationFields, invitationValues, notify, district: () => currentView?.area.id ?? 'east',
  regionOptions: () => currentView?.regions ?? worldRegions([]), activate() {
    state.escrow = false
    state.tab = 'collectives'
    panel.scrollTop = 0
    catalog.hidden = true
    rememberView()
    render()
  }
}, { id: arrival.searchParams.get('room'), access: arrival.searchParams.get('access'), organization: arrival.searchParams.get('organization') })

function preferencesKey(wallet = state.wallet) {
  return 'common-market-neighborhood:' + (wallet?.toLowerCase() || 'visitor')
}

function neighborhoodPreferences(wallet = state.wallet) {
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
  modal(person.name || person.label || home?.label || short(person.wallet), node('div', { class: 'form' },
    list([['Wallet', person.wallet], ...(person.reason ? [['Connection', person.reason]] : []),
      ...(topics?.length ? [['Public interests', topics.join(', ')]] : [])]),
    button(following ? 'Unfollow' : 'Follow', () => {
      toggleNeighbor(person.wallet)
      showNeighbor(person)
    }, following ? '' : 'primary'),
    person.plot && button('Find on map', () => { dialog.close(); world.focus(person.plot) }),
    person.published && !same(state.wallet, person.wallet) && state.market?.recommendations?.nominationKinds.includes('person')
      && button('Nominate in ' + state.market.title, () => nominateRecommendation(state.market, 'person', person))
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
      onclick: () => visit(id) }, node('strong', {}, area.label),
    node('small', {}, remaining === null ? 'Market, forum and vault' : remaining + ' home plots available'))
  }
  modal('World map', node('div', { class: 'form' },
    button('My neighborhood', () => visit(null), 'primary'),
    node('div', { class: 'region-map' }, regionTile('west'), regionTile('square'), regionTile('east'),
      districts.filter(region => !Object.hasOwn(areas, region.id)).map(region => regionTile(region.id)))))
}

function meetInviter() {
  const record = currentView?.people.find(person => person.host)
  if (record) { showNeighbor(record); return }
  const place = currentView?.landmarks.find(item => item.key === 'inviter-preview')
  if (place) modal(place.label, card('Inviter’s home preview', plotLabel(place),
    button('Find on map', () => { dialog.close(); world.focus(place) })))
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
    actions(button('Preview plot', () => {
      if (currentView.inviterPlot) { state.invitePlot = selected(); render() }
      else saveNeighborhood({ ...neighborhoodPreferences(), previewPlot: selected() })
      dialog.close()
    }, 'primary'), button(state.land.owned ? 'Move and publish home' : 'Claim a public plot', async () => {
      const plot = selected()
      if (!state.wallet) await connectWallet()
      if (state.wallet) await publishHome(plot, Boolean(currentView.inviterPlot))
    }))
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
  dialog.close()
  notify(plot ? 'Public home saved.' : 'Your plot is available to other neighbors.')
}

async function inviteNeighbor() {
  if (!state.land.owned) return invitePreviewNeighbor()
  if (!await signInToMarket()) return
  const path = '/world/neighborhood/invitation'
  const { invitation } = await api(path)
  function share(invite) {
    const url = new URL('/', location.origin)
    url.searchParams.set('invite', invite.code)
    const detail = 'Visitors can see your neighborhood and choose an available plot nearby.'
      + (invite.wallet ? ' This link is restricted to ' + short(invite.wallet) + '.' : '')
      + (invite.expires ? ' Expires ' + new Date(invite.expires).toLocaleDateString() + '.' : '')
    invitationDialog(invite.label || 'Invite a neighbor', detail, url, actions(button('Replace link', () => configure(invite)),
      button('Revoke link', () => confirm('Revoke neighborhood invitation', 'Anyone with this link will lose access to the invitation.',
        async () => { await api(path, { body: { revoke: true } }); notify('Neighborhood link revoked.') }, 'Revoke link'), 'warn')))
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
  const link = field('Invitation link', 'invitation', { value: url.href, readonly: true })
  const feedback = node('small', { role: 'status', hidden: true })
  const report = message => { feedback.textContent = message; feedback.hidden = false }
  const shared = () => { saveGuide({ invited: true }); render() }
  modal(heading, node('div', { class: 'form' }, node('p', {}, description), link,
    actions(button('Copy invitation link', async () => {
      try {
        await navigator.clipboard.writeText(url.href)
        shared()
        report('Invitation link copied.')
      } catch {
        const input = link.querySelector('input')
        input.focus()
        input.select()
        report('Copy the selected invitation link.')
      }
    }, 'primary'), typeof navigator.share === 'function' && button('Share', async () => {
      try { await navigator.share({ title: heading, url: url.href }); shared() }
      catch (error) { if (error.name !== 'AbortError') throw error }
    })), feedback, alternate))
}

function invitePreviewNeighbor() {
  const plot = currentView?.home
  if (!plot) throw new Error('Choose a home preview to create a neighborhood invitation.')
  const url = new URL('/', location.origin)
  url.searchParams.set('near', plot.plotId)
  if (appearance.name) url.searchParams.set('host', appearance.name.trim().slice(0, 24))
  invitationDialog('Invite someone', 'This link shows your home preview and suggests the closest vacant plot by road.', url)
}

async function inviteSomeone() {
  const signed = Boolean(state.session)
  const [directory, organizations] = signed ? await Promise.all([communityWorkspace.loadDirectory(), api('/organizations')]) : [null, null]
  const rooms = (directory?.joined ?? []).filter(room => room.canInvite)
  const orgs = organizations?.mine ?? []
  modal('Invitations', node('div', { class: 'form invitation-center' },
    card('Neighborhood', 'Share your home and help a visitor find a nearby plot.',
      button(state.land.owned ? 'Manage neighborhood link' : 'Share home preview', inviteNeighbor, 'primary')),
    signed ? card('Collectives', 'Invite people and organizations under each collective’s charter.',
      rooms.length ? actions(...rooms.map(room => button(room.title, async () => {
        dialog.close()
        await communityWorkspace.manageInvitations(room.id)
      }))) : node('small', {}, 'Collectives you moderate appear here.'))
      : card('Collective and organization invitations', 'Sign in to manage the groups and organizations you represent.',
        button('Sign in', async () => { if (await signInToMarket()) await inviteSomeone() })),
    signed && card('Organization co-owners', 'Invite someone to manage services and represent a shared organization.',
      orgs.length ? actions(...orgs.map(org => button(org.name, () => organizationInvites(org))))
        : node('small', {}, 'Organizations you co-own appear here.'))))
}

function landControls(map) {
  const owned = state.land.owned
  return [
    section('Your plot', map.home && (map.preview ? 'Preview' : 'Published')),
    map.home && node('small', {}, plotLabel(map.home) + ' · ' + map.area.label),
    map.inviterPlot && actions(button('Meet your inviter', meetInviter), button('Leave visit', leaveNeighborhoodVisit)),
    state.invitation && !map.inviterPlot && state.land.homes && node('small', {}, state.session ? 'This neighborhood invitation is unavailable to this wallet.'
      : 'Sign in to open a neighborhood link sent to your wallet.'),
    state.invitation && !map.inviterPlot && !state.session && button('Sign in to open invitation', async () => {
      if (await signInToMarket()) { await loadLand(); render() }
    }),
    state.invitation && !map.inviterPlot && state.land.homes && button('Dismiss invitation', leaveNeighborhoodVisit),
    actions(button(owned ? 'Move home' : 'Choose a plot', choosePlot), button('Invite a neighbor', inviteNeighbor, '', !map.home)),
    owned && actions(button('Publish home updates', () => publishHome(owned)), button('Release plot', () => confirm(
      'Release your home plot', 'This makes the land available for another neighbor to claim.',
      () => publishHome(null), 'Release plot'
    )))
  ]
}

function saveGuide(update) {
  Object.assign(guide, update)
  try { localStorage.setItem('common-market-guide', JSON.stringify(guide)) } catch { /* The guide still works in this tab. */ }
}

function gettingStarted() {
  const { interests, follows, peopleFollowed } = neighborhoodPreferences()
  const steps = [
    { id: 'interests', complete: interests.length, label: 'Choose interests', action: editInterests,
      help: 'Pick things you buy or care about to find relevant collectives.' },
    { id: 'follow', complete: follows.length || peopleFollowed.length, label: 'Find people to follow', action: openDiscovery,
      help: 'Follow people and collectives you want to see in your neighborhood.' },
    { id: 'invite', complete: guide.invited, label: 'Invite someone', action: inviteSomeone,
      help: 'Share a link with someone you’d like to explore the market with.' },
    { id: 'agent', complete: guide.briefed, label: personalAgent ? 'Ask for a briefing' : 'Meet your agent',
      action: personalAgent ? () => requestBrief() : personalAgentSetup,
      help: 'Bring an Agent Commons agent and ask it to explain the market to you.' }
  ]
  const next = steps.findIndex(step => !step.complete && !guide.skipped.includes(step.id))
  if (steps.every(step => step.complete)) return null
  if (guide.hidden || next < 0) return button('Getting started', () => { saveGuide({ hidden: false, skipped: [] }); render() }, 'guide-reopen')
  return node('section', { class: 'guide card' }, node('h2', {}, 'Getting started'),
    node('ol', { 'aria-label': 'Getting started steps' }, steps.map((step, i) => node('li', {
      'aria-current': i === next ? 'step' : undefined, class: step.complete ? 'complete' : ''
    }, node('span', { 'aria-hidden': 'true' }, step.complete ? '✓' : String(i + 1)), step.label,
    Boolean(step.complete) && node('span', { class: 'sr-only' }, ' Complete')))),
    node('p', {}, steps[next].help),
    actions(button(steps[next].label, steps[next].action, 'primary'),
      button('Skip step', () => { saveGuide({ skipped: [...guide.skipped, steps[next].id] }); render() }, 'guide-skip')),
    button('Hide guide', () => { saveGuide({ hidden: true }); render() }, 'guide-skip'))
}

function commonsLink(label, path) {
  return node('a', { class: 'button', href: commonsSite + path, target: '_blank', rel: 'noopener noreferrer' }, label)
}

function choosePersonalAgent(token, agents) {
  if (!agents.length) throw new Error('Create an agent in Agent Commons and return to choose it.')
  formDialog('Choose your agent', [
    choice('Agent Commons agent', 'agentId', agents.map(agent => [agent.id, agent.name]), agents[0].id)
  ], 'Use this agent', async data => {
    const agentId = data.get('agentId')
    const details = token ? await api('/personal-agents/' + encodeURIComponent(agentId), { token })
      : await api('/commons/agent', { body: { agentId } })
    if (!token && linkedAccount) linkedAccount.agent = agentId
    personalAgent = { token, catalog: agents, ...details }
    agentDesk.sync()
    render()
    await personalAgentSetup()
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
  if (linkedAccount) {
    const { agents } = await api('/personal-agents')
    choosePersonalAgent(null, agents)
    return
  }
  if (!state.config.commonsSignIn) { connectWithProjectKey(); return }
  const returnTo = location.pathname + location.search
  location.assign('/api/commons/connect?return=' + encodeURIComponent(returnTo))
}

async function restoreCommonsAgent() {
  const status = new URL(location.href).searchParams.get('agent')
  const { account } = await api('/commons/account')
  linkedAccount = account
  if (status) {
    const url = new URL(location.href)
    url.searchParams.delete('agent')
    history.replaceState(null, '', url)
  }
  if (status === 'error') notify('Agent Commons sign-in did not finish. You can connect again.', true)
  if (status === 'connected' && account) { await connectPersonalAgent(); return }
  if (!account?.agent) return
  const [details, { agents }] = await Promise.all([api('/personal-agents/' + encodeURIComponent(account.agent)), api('/personal-agents')])
  personalAgent = { ...details, catalog: agents, token: null }
  agentDesk.sync()
  render()
}

function configureExternalAgent() {
  formDialog('Bring an external agent', [
    node('p', {}, 'Give your agent the protocol link so it can discover the market and check the bids its wallet may accept.'),
    node('a', { class: 'button', href: '/api/agent-protocol', target: '_blank', rel: 'noopener noreferrer' }, 'Open agent protocol'),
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
      node('code', { class: 'desk-key' }, result.token), actions(
        button('Copy key', async () => { await navigator.clipboard.writeText(result.token); notify('Key copied.') }),
        node('a', { class: 'button', href: '/api/agent-protocol', target: '_blank', rel: 'noopener noreferrer' }, 'Agent protocol'),
        button('Return to Purchases', openPurchases))))
    return { keepOpen: true }
  })
}

function personalAgentSetup() {
  if (!personalAgent) {
    modal('Your personal agent', node('div', { class: 'form' },
      node('p', {}, 'Your agent compares offers, joins buying groups and can pay within the limits you set.'),
      actions(button(linkedAccount ? 'Choose my agent' : 'Connect Agent Commons', connectPersonalAgent, 'primary')),
      state.config?.commonsSignIn && button('Use a project key', connectWithProjectKey, 'source-link'),
      card('Bring your own agent', externalAgent ? externalAgent.name + ' · ' + short(externalAgent.wallet)
        : 'Use any agent that can call the market API and sign with an EVM wallet.',
        actions(button('External agent setup', configureExternalAgent))),
      card('Wallet permissions', 'Choose a purchasing limit when you join a collective. You can approve each offer yourself or appoint a delegate wallet.')
    ))
    return
  }
  return agentDesk.open('chat')
}

function personalAgentAccess(id, options) {
  const { tools, toolLinks, apps, knowledge, wallet, token, catalog } = personalAgent
  return node('div', { class: 'form' },
    card('Market reading permissions', 'Choose whether the agent can browse public listings or use your current wallet membership.',
      button('Manage reading access', async () => {
        const { reading } = await api('/agents/' + id + '/desk', options)
        formDialog('Agent reading permissions', [
          choice('Market browsing', 'reading', [['off', 'Paused'], ['public', 'Public market information'],
            ...(linkedAccount?.verified ? [['wallet', 'Public information and my collective access']] : [])], reading?.scope ?? 'public'),
          linkedAccount?.verified && field('Offer alert topics', 'topics', { maxlength: 396,
            placeholder: 'AI, compute', value: reading?.topics?.join(', ') }),
          field('Recall past Common Market chats', 'chatMemory', { type: 'checkbox', checked: reading?.chatMemory !== false }),
          reading?.wallet && node('small', {}, 'Membership wallet ' + short(reading.wallet)),
          node('small', {}, 'Collectives can disable agent reading. Access to member discussions expires with your wallet sign-in.')
        ], 'Save access', async data => {
          if (data.get('reading') === 'wallet' && !await signInToMarket()) return { keepOpen: true }
          const topics = data.get('reading') === 'wallet' ? data.get('topics')?.split(',').map(topic => topic.trim()).filter(Boolean) ?? [] : []
          await api('/agents/' + id + '/desk/settings', { ...options, body: { reading: data.get('reading'), offerTopics: topics, chatMemory: data.has('chatMemory') } })
          notify('Agent reading permissions saved.')
        })
      })),
    linkedAccount?.verified && card('Market action permissions', 'Review actions in chat or let your agent act under your signed-in wallet.',
      button('Manage actions', async () => {
        const { permissions } = await api('/agents/' + id + '/desk', options)
        formDialog('Agent action permissions', [
          ...permissions.scopes.map(([scope, label]) => choice(label, scope,
            [['review', 'Ask me to approve'], ['allow', 'Allow while my wallet is signed in'], ['off', 'Disable']], permissions.modes[scope] ?? 'review')),
          permissions.wallet && node('small', {}, 'Delegated wallet ' + short(permissions.wallet)),
          node('small', {}, 'Charter acceptance, moderation decisions and payment approvals stay with you. Your agent follows the same collective and supplier rules as your account.')
        ], 'Save permissions', async data => {
          const actionModes = Object.fromEntries(permissions.scopes.map(([scope]) => [scope, data.get(scope)]))
          if (Object.values(actionModes).includes('allow') && !await signInToMarket()) return { keepOpen: true }
          await api('/agents/' + id + '/desk/settings', { ...options, body: { actionModes } })
          notify('Agent action permissions saved.')
        })
      })),
    card('Tools and connected apps',
      tools === null ? 'Tool access is unavailable.' : tools.length + ' enabled agent tools'
        + (apps?.length ? ' · Your connected apps ' + [...new Set(apps)].join(', ') : ''),
      toolLinks?.length ? node('div', { class: 'form' }, toolLinks.map(tool => node('div', { class: 'desk-line' },
        node('span', {}, tool.name), button(tool.enabled ? 'Disable' : 'Enable', async () => {
          await api('/agents/' + id + '/desk/tools/' + tool.id, { ...options, body: { enabled: !tool.enabled } })
          await refreshAgentAccess()
        })))) : tools?.length ? node('p', {}, tools.join(' · ')) : null),
    card('Knowledge and spending', 'Choose a knowledge space for this chat. Set spending permissions in Purchases.',
      actions(knowledge.length > 0 && button('Choose chat knowledge', async () => {
        const { knowledge: selected } = await api('/agents/' + id + '/desk', options)
        formDialog('Chat knowledge', [choice('Knowledge space', 'space', [['', 'No knowledge space'],
          ...knowledge.map(space => [space.id, space.name])], selected ?? '')], 'Save knowledge access', async data => {
          await api('/agents/' + id + '/desk/settings', { ...options, body: { knowledge: data.get('space') } })
          await agentDesk.open('access')
          return { keepOpen: true }
        })
      }))),
    wallet && node('small', {}, state.config.chain.name + ' delegate wallet ' + short(wallet)),
    actions(button('External agent setup', configureExternalAgent), catalog.length > 1 && button('Switch agent', () => choosePersonalAgent(token, catalog)),
      button('Refresh access', refreshAgentAccess), button('Disconnect', disconnectPersonalAgent))
  )
}

const organizationDrafts = new Map()

function draftOrganizationOffer(room, refreshRoom) {
  if (!personalAgent) return card('Draft an offer with your agent', null, button('Connect my agent', personalAgentSetup))
  const { agent, token } = personalAgent
  const path = '/communities/' + encodeURIComponent(room.id)
  const context = room.viewer.organization ? '?organization=' + encodeURIComponent(room.viewer.organization.id) : ''
  const draft = organizationDrafts.get(room.id) ?? { brief: '', text: '' }
  organizationDrafts.set(room.id, draft)
  const details = node('details', { class: 'purchase-review', open: Boolean(draft.text) }, node('summary', {}, 'Draft supplier offer with ' + agent.name))
  const body = node('div', { class: 'purchase-review-body' })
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
  if (state.tab === 'market' && state.marketMode === 'organizations') render()
}

async function newOrganization() {
  if (!await signInToMarket()) return
  formDialog('Create a shared organization', [
    field('Organization name', 'name', { minlength: 2, maxlength: 64, required: true }),
    node('label', {}, 'What will you offer?', node('textarea', { name: 'about', minlength: 12, maxlength: 650, rows: 3, required: true }))
  ], 'Create organization', async data => {
    await api('/organizations', { body: Object.fromEntries(data) })
    await loadOrganizations()
  })
}

function updateOrganizationService(org, service) {
  formDialog(service ? 'Edit service' : 'Add service', [
    field('Service name', 'name', { minlength: 2, maxlength: 60, required: true, value: service?.name }),
    node('label', {}, 'Description', node('textarea', { name: 'about', minlength: 12, maxlength: 500, rows: 3, required: true }, service?.about)),
    field('Pricing and availability', 'terms', { maxlength: 250, value: service?.terms }),
    field('Publish in the public service directory', 'published', { type: 'checkbox', checked: service?.published === true })
  ], 'Save service', async data => {
    await api('/organizations/' + org.id + '/services', { body: { ...Object.fromEntries(data), id: service?.id, published: data.has('published') } })
    await loadOrganizations()
  })
}

async function inviteCoOwner(org) {
  formDialog('Invite a co-owner to ' + org.name, [node('p', {}, 'Co-owners can manage services and represent the organization.'),
    ...invitationFields()], 'Create invitation link', async data => {
    const { code, expires } = await api('/organizations/' + org.id + '/invitations', { body: invitationValues(data) })
    const url = new URL('/', location.origin)
    url.searchParams.set('orgInvite', code)
    invitationDialog('Invite a co-owner to ' + org.name, 'One wallet can accept this link before ' + new Date(expires).toLocaleDateString() + '.',
      url, button('Manage invitations', () => organizationInvites(org)))
    return { keepOpen: true }
  })
}

async function organizationInvites(org) {
  const path = '/organizations/' + org.id + '/invitations'
  const invitations = await api(path)
  modal(org.name + ' invitations', node('div', { class: 'form' }, button('Invite co-owner', () => inviteCoOwner(org), 'primary'),
    invitations.length ? invitations.map(invite => card(invite.label || 'Co-owner invitation', [invite.wallet && short(invite.wallet),
      invite.claimedBy ? 'Accepted by ' + short(invite.claimedBy) : 'Expires ' + new Date(invite.expires).toLocaleDateString()].filter(Boolean).join(' · '),
    !invite.claimedBy && button('Revoke', async () => {
      await api(path + '/' + invite._id + '/revoke', { body: {} })
      await organizationInvites(org)
    }, 'warn'))) : node('small', {}, 'There are no active links.')))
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

function organizationCard(org, directory) {
  function chooseCollective() {
    const previous = new Set(org.affiliations.map(room => room.id))
    const available = directory.public.filter(room => room.organizations && !previous.has(room.id) && (room.partnerPolicy !== 'selected'
      || room.welcome?.organizations?.some(item => item.id === org.id)
      || room.welcome?.services?.some(item => item.organization === org.id && org.services.some(service => service.id === item.id && service.published))))
    formDialog('Find a collective for ' + org.name, [
      available.length > 0 && choice('Public collective', 'collective', [['', 'Choose a collective'], ...available.map(room => [room.id, room.title])]),
      field('Or paste an organization invitation', 'invite', { type: 'url' })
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
  return card(org.name, org.about, node('div', { class: 'form' },
    node('small', {}, org.owners.length + (org.owners.length === 1 ? ' owner' : ' co-owners')),
    actions(button('Add a service', () => updateOrganizationService(org)), button('Invite co-owner', () => inviteCoOwner(org)),
      button('Manage invitations', () => organizationInvites(org)),
      button('Find a collective', chooseCollective, 'primary')),
    org.services.map(service => row(service.name, service.published ? 'Public listing' : 'Private draft', 'Edit', () => updateOrganizationService(org, service))),
    org.affiliations.map(room => row(room.title, room.status === 'pending' ? 'Awaiting collective approval'
      : room.storefront ? 'Storefront published' : 'Approved partner', '↗', () => communityWorkspace.open(room.id, null, org.id)))))
}

function organizationWorkspace() {
  const directory = communityWorkspace.state.directory ?? { joined: [], public: [] }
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
    card('Organization setup', state.session ? 'Signed in as ' + short(state.session) : 'Use your organization’s wallet to apply and manage its presence.',
      actions(!state.session && button('Sign in with organization wallet', signInToMarket, 'primary'), button('Open invitation', invite))),
    organizationInvitation && card('Co-owner invitation', 'Sign in with the wallet that will manage the organization.', button('Accept invitation', acceptCoOwner, 'primary')),
    actions(button('Create shared organization', newOrganization, 'primary')),
    organizationsState.mine.length > 0 && section('Organizations you own'),
    ...organizationsState.mine.map(org => organizationCard(org, directory)),
    card('Supplier agent', personalAgent ? personalAgent.agent.name : 'Connect the agent that will help prepare offers.',
      actions(button(personalAgent ? 'Configure agent' : 'Connect Agent Commons', personalAgent ? () => agentDesk.open('access') : personalAgentSetup),
        button('External agent setup', configureExternalAgent))),
    section('Your organization applications'),
    connected.length ? node('div', { class: 'rows' }, connected.map(room => row(room.title,
      room.membership === 'pending' ? 'Awaiting moderator approval'
        : !room.organization.acceptsRules ? 'Accept the latest charter' : room.organization.storefront ? 'Storefront published' : 'Approved partner',
      '↗', () => communityWorkspace.openPartnerDesk(room.id)))) : empty('Applications and approved partnerships will appear here.'),
    organizationsState.public.length > 0 && section('Public service directory'),
    ...organizationsState.public.map(org => {
      const preview = card(org.name, org.about, org.services.map(service => node('div', { class: 'organization-service' },
        node('strong', {}, service.name), node('p', {}, service.about), service.terms && node('small', {}, service.terms))))
      preview.id = 'organization-' + org.id
      preview.tabIndex = -1
      return preview
    }),
    section('Accepting organizations'),
    open.length ? node('div', { class: 'rows' }, open.map(room => row(room.title, areaFor(room.area).label,
      'View charter', () => communityWorkspace.open(room.id)))) : empty('Collectives accepting applications will appear here.')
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
  agentDesk.sync()
  dialog.close()
  render()
}

function requestBrief(offer) {
  if (!personalAgent) { personalAgentSetup(); return }
  const market = state.market
  if (!market) throw new Error('Visit a collective first to brief your agent.')
  const { agent, token, knowledge } = personalAgent
  formDialog(offer ? 'Review this bid with ' + agent.name : 'Ask ' + agent.name, [
    node('p', {}, offer ? 'Ask the agent to explain these terms before you decide whether to accept.'
      : 'Get a briefing on ' + market.title + ' and one practical next step.'),
    knowledge.length > 0 && choice('Knowledge for this briefing', 'knowledge',
      [['', 'No Knowledge Space'], ...knowledge.map(space => [space.id, space.name])], ''),
    node('small', {}, 'Your agent can use the knowledge you select for this briefing.')
  ], offer ? 'Review bid' : 'Run briefing', async data => {
    const result = await api('/markets/' + market.address + '/agent-brief', {
      token, body: { agentId: agent.id, knowledgeId: data.get('knowledge') || undefined, quote: offer?.id }
    })
    saveGuide({ briefed: true })
    if (same(state.selected, market.address)) world.journey({ from: 'home', to: market.address, role: 'personal' })
    render()
    modal(agent.name + '’s briefing', node('div', { class: 'form' },
      node('p', { class: 'agent-brief' }, result.text),
      actions(button('Return to agent chat', () => agentDesk.open('chat')))
    ))
    return { keepOpen: true }
  })
}

function checkInCard(onSaved) {
  const market = state.market
  if (!market || !personalAgent) {
    return card('Market check-in', 'Choose a purchasing collective for your agent to monitor.',
      button('Choose a collective', () => openDeskReference({ kind: 'dashboard', id: 'collectives' })))
  }
  const { agent, token } = personalAgent
  const details = node('details', { class: 'purchase-review check-in-card' }, node('summary', {}, 'Schedule check-in · ' + market.title))
  details.append(inlineForm([
    choice('Repeat', 'cadence', [['daily', 'Daily'], ['weekdays', 'Weekdays'], ['monday', 'Every Monday']], 'daily'),
    field('Time (UTC)', 'time', { type: 'time', value: '06:00', required: true })
  ], 'Schedule check-in', async data => {
    await api('/markets/' + market.address + '/agent-schedule', {
      token, body: { agentId: agent.id, cadence: data.get('cadence'), time: data.get('time') }
    })
    details.replaceChildren(node('summary', {}, 'Check-in scheduled'),
      node('p', {}, agent.name + ' will review ' + market.title + ' on this schedule.'),
      button('Your scheduled tasks', () => agentDesk.open('tasks')))
    notify('Check-in scheduled.')
    if (onSaved) await onSaved()
  }))
  return details
}

function personalAgentTasks(id, options, runTask) {
  const taskList = node('div', { class: 'form' })
  const renderTasks = tasks => taskList.replaceChildren(...(tasks.length ? tasks.map(item => {
    const resultArea = node('div', { class: 'form' })
    return card(item.title, item.nextRunAt ? 'Next run ' + new Date(item.nextRunAt).toLocaleString() : 'Waiting for the next scheduled run',
      node('div', { class: 'form' }, actions(item.session && button('Read check-in', async () => {
        const result = await api('/agents/' + id + '/check-ins/' + item.id, options)
        resultArea.replaceChildren(...(result.messages.length ? result.messages.map(text => node('p', { class: 'desk-result' }, text))
          : [empty('The first result will appear after the check-in runs.')]))
      }), button('Cancel schedule', async () => {
        await api('/agents/' + id + '/check-ins/' + item.id + '/cancel', { ...options, body: {} })
        await refresh()
      })), resultArea))
  }) : [empty('Scheduled checks and their results will appear here.')]))
  async function refresh() {
    const result = await api('/personal-agents/' + id, options)
    if (personalAgent && encodeURIComponent(personalAgent.agent.id) === id) {
      personalAgent = { ...personalAgent, ...result }
      renderTasks(result.tasks)
    }
  }
  renderTasks(personalAgent.tasks)
  void refresh().catch(() => {})
  return node('div', { class: 'form' }, node('h3', {}, 'Offer alerts'), offerAlertsView(id, options, runTask),
    linkedAccount?.verified && backgroundAgentCard(id),
    card('Run a market check', 'Your agent can look up supplier prices and recent activity.',
    actions(button('Check supplier prices', () => runTask('Check the live supplier catalog and compare the available prices.')),
      button('Review market activity', () => runTask('Check the forum for recent buying and bargaining activity.')))),
    checkInCard(refresh), node('h3', {}, 'Scheduled check-ins'), taskList)
}

function backgroundAgentCard(id, suggestion) {
  const path = '/agents/' + id + '/automation'
  const body = node('div', { class: 'form' }, empty('Loading background activity…'))
  const triggers = [['discussions', 'New messages in my collectives'], ['organizations', 'New public organization services'], ['bids', 'New supplier bids']]
  function configure(state) {
    state = { ...state, ...suggestion }
    const spaces = personalAgent?.knowledge ?? []
    formDialog('Background activity and learning', [
      field('Enable background checks', 'enabled', { type: 'checkbox', checked: state.enabled }),
      ...triggers.map(([value, label]) => field(label, value, { type: 'checkbox', checked: state.triggers.includes(value) })),
      choice('Recurring check-in', 'interval', [['0', 'Off'], ['1', 'Every hour'], ['6', 'Every six hours'],
        ['24', 'Every day'], ['168', 'Every week']], String(state.interval)),
      field('Topics to watch (optional)', 'topics', { value: state.topics.join(', '), maxlength: 396, placeholder: 'Compute, internet' }),
      node('label', {}, 'What should your agent look for?', node('textarea', { name: 'instructions', rows: 3, maxlength: 900 }, state.instructions)),
      field('Allow useful replies in eligible collective discussions', 'replies', { type: 'checkbox', checked: state.replies }),
      node('small', {}, 'Collective messages require member reading access. Replies require a signed-in wallet, delegated message permissions and the collective’s consent.'),
      state.escrowAvailable && field('Accept eligible escrow bids within my funded mandate', 'escrowAccept', { type: 'checkbox', checked: state.escrowAccept }),
      state.escrowAvailable && node('small', {}, 'Your escrow mandate must name the Common Market delegate. The contract checks funding, terms and the strike rule.'),
      choice('Read from Knowledge Space', 'knowledge', [['', 'No Knowledge Space'], ...spaces.map(space => [space.id, space.name])], state.knowledge ?? ''),
      field('Learn market preferences from my chats and purchase choices', 'learn', { type: 'checkbox', checked: state.learn }),
      choice('Sync saved preferences to Knowledge Space', 'notes', [['', 'Agent Commons Memory only'],
        ...spaces.filter(space => space.writable).map(space => [space.id, space.name])], state.notes ?? '')
    ], 'Save background settings', async data => {
      const enabled = data.has('enabled')
      const selected = triggers.filter(([name]) => data.has(name)).map(([name]) => name)
      if (enabled && (selected.includes('discussions') || data.has('escrowAccept')) && !await signInToMarket()) return { keepOpen: true }
      const saved = await api(path, { body: { enabled, triggers: selected, interval: Number(data.get('interval')),
        topics: data.get('topics').split(',').map(value => value.trim()).filter(Boolean), instructions: data.get('instructions'),
        replies: data.has('replies'), escrowAccept: data.has('escrowAccept'),
        learn: data.has('learn'), notes: data.get('notes') || null, knowledge: data.get('knowledge') || null } })
      paint(saved)
      notify('Background settings saved.')
    })
  }
  async function showMemory() {
    const result = await api(path + '/memory')
    modal('Learned market preferences', node('div', { class: 'form' },
      node('small', {}, 'These preferences are stored in your agent’s Agent Commons Memory.'),
      result.memories.length ? result.memories.map(item => card(item.content, null, button('Forget', async () => {
        await api(path + '/memory/' + item.id + '/remove', { body: {} })
        await showMemory()
      }))) : empty('Tell your agent what you prefer and it will remember it when learning is enabled.')))
  }
  function paint(state) {
    const choices = { quiet: 'Stayed quiet', notified: 'Notified you', replied: 'Replied', accepted: 'Escrow bid accepted' }
    const labels = { discussion: 'Collective discussion', organization: 'Service listing', bid: 'Supplier bid' }
    body.replaceChildren(...[node('p', {}, state.status ?? 'Paused'),
      state.nextSchedule && node('small', {}, 'Next check-in ' + new Date(state.nextSchedule).toLocaleString()),
      state.learn && node('small', {}, state.memoryStatus ?? (state.queuedPreferences ? 'Preferences queued for Agent Commons Memory' : 'Learning enabled')),
      actions(button(suggestion ? 'Review suggested settings' : 'Configure background activity', () => configure(state)),
        state.enabled && button('Check now', async () => paint(await api(path + '/check', { body: {} }))),
        button('Refresh activity', async () => paint(await api(path))),
        button('Review learned preferences', showMemory)),
      ...state.activity.slice(-6).reverse().map(item => card(choices[item.decision],
        (labels[item.trigger] ?? item.trigger) + ' · ' + new Date(item.at).toLocaleString(),
        node('div', { class: 'form' }, node('p', {}, item.text),
          item.ref && button(item.ref.label, () => openDeskReference(item.ref), 'desk-reference'),
          item.transaction && stateConfigExplorer(item.transaction))))].filter(Boolean))
  }
  void api(path).then(paint).catch(error => body.replaceChildren(empty(error.message),
    button('Reload background activity', () => agentDesk.open('tasks'))))
  return card('Background activity', 'Choose when your agent should wake and what it can learn or do.', body)
}

function stateConfigExplorer(hash) {
  const explorer = state.config?.chain.explorer
  return explorer && node('a', { class: 'button', href: explorer.replace(/\/$/, '') + '/transaction/' + hash,
    target: '_blank', rel: 'noopener noreferrer' }, 'Onchain confirmation')
}

function offerAlertsView(id, options, runTask) {
  const alerts = node('div', { class: 'form' }, empty('Checking for offers…'))
  if (personalAgent.token || !linkedAccount?.verified) return empty('Connect your account and enable member reading to receive partner alerts.')
  void api('/agents/' + id + '/desk/alerts', options).then(result => {
    $('#agent-toggle').classList.remove('has-offers')
    const cards = result.offers.map(offer => card(offer.supplier + ' · ' + offer.topic, offer.room, node('div', { class: 'form' },
      node('p', {}, offer.text.slice(0, 220)),
      actions(button('Open offer', () => openDeskReference({ kind: 'partners', id: offer.collective, message: offer.id, organization: offer.organization })),
        button('Ask my agent', () => runTask('Read the latest partner offers. Help me evaluate the ' + offer.topic + ' offer from ' + offer.supplier + ' in ' + offer.room + '.'))))))
    alerts.replaceChildren(...(cards.length ? cards : [
      empty(result.topics.length ? 'No recent partner offers match ' + result.topics.join(', ') + '.' : 'Choose offer alert topics in Access.')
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
  const toggle = $('#agent-toggle')
  const latest = result.background
  const alert = latest && latest.at !== seenAgentUpdates.get(id)
  if (alert) seenAgentUpdates.set(id, latest.at)
  toggle.classList.toggle('has-offers', Boolean(fresh || alert) || ((live.length > 0 || latest) && toggle.classList.contains('has-offers')))
  if (fresh) notify(personalAgent.agent.name + ' found an offer from ' + fresh.supplier + '. Open Tasks to review it.')
  if (alert) {
    if (latest.destination) agentDesk.backgroundAction(latest)
    if (latest.decision !== 'replied') notify(personalAgent.agent.name + ' has an update. Open Tasks to review it.')
  }
}

function editInterests() {
  const preferences = neighborhoodPreferences()
  const label = field('Interests', 'interests', { value: preferences.interests.join(', '), maxlength: 396,
    placeholder: 'Add your own, separated by commas' })
  const input = label.querySelector('input')
  const topics = () => input.value.split(',').map(value => value.trim()).filter(Boolean)
  const chips = interestOptions.map(label => button(label, () => {
    const has = topics().some(value => value.toLowerCase() === label.toLowerCase())
    input.value = (has ? topics().filter(value => value.toLowerCase() !== label.toLowerCase()) : [...topics(), label]).join(', ')
    showSelection()
  }, 'interest-chip'))
  function showSelection() {
    chips.forEach((chip, i) => chip.setAttribute('aria-pressed', topics().some(value => value.toLowerCase() === interestOptions[i].toLowerCase())))
  }
  input.addEventListener('input', showSelection)
  showSelection()
  formDialog('Your interests', [
    node('div', { class: 'interest-chips', role: 'group', 'aria-label': 'Suggested interests' }, chips),
    label
  ], 'Save interests', () => {
    saveNeighborhood({ ...preferences, interests: normalizeInterests(topics()) })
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
  const control = $('#theme')
  control.textContent = dark ? '☀' : '☾'
  control.title = dark ? 'Use day theme' : 'Use night theme'
  control.setAttribute('aria-label', control.title)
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
  const lighting = node('button', { class: 'button', type: 'button' })
  const preview = node('div', { class: 'asset-preview' }, canvas, lighting)
  const notes = node('small', { role: 'status' })
  const controls = node('div', { class: 'form-grid' })
  const rolesField = choice('Agent role', 'role', Object.entries(roles), role)
  const presets = node('div', { class: 'avatar-presets', role: 'group', 'aria-label': 'Avatar presets' })
  const presetButtons = avatarPresets.map(({ name: label, design: preset }) => {
    const tile = button(label, () => {
      drafts[name()] = { ...preset }
      notes.textContent = ''
      showDesign()
    }, 'avatar-preset')
    tile.prepend(avatarThumbnail(preset))
    presets.append(tile)
    return { tile, preset }
  })
  const tabs = node('div', { class: 'asset-tabs', 'aria-label': 'Asset type' })
  const roleSelect = rolesField.querySelector('select')
  const file = node('input', { type: 'file', accept: '.json,application/json', hidden: true })

  function repaintAsset() {
    if (kind === 'avatar') {
      const asset = design()
      for (const { tile, preset } of presetButtons) {
        tile.setAttribute('aria-pressed', fields.avatar.every(key => asset[key] === preset[key]))
      }
    }
    preview.dataset.lighting = night ? 'night' : 'day'
    lighting.textContent = night ? 'Preview in daylight' : 'Preview at night'
    renderAsset(canvas, design(), { night, preview: true, plot: currentView?.home })
  }

  function showDesign() {
    rolesField.hidden = kind === 'building'
    presets.hidden = kind === 'building'
    roleSelect.value = role
    for (const tab of tabs.children) tab.setAttribute('aria-pressed', tab.dataset.kind === kind)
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
  for (const [key, label] of [['building', 'Buildings'], ['avatar', 'Agent avatars']]) {
    const tab = button(label, () => { kind = key; showDesign() })
    tab.dataset.kind = key
    tabs.append(tab)
  }
  modal('Asset workshop', node('div', { class: 'form' },
    tabs, preview, rolesField, presets, controls,
    actions(button('Generate design', () => {
      drafts[name()] = generateAsset(kind, role)
      notes.textContent = 'New design generated.'
      showDesign()
    }), button('Import design', () => file.click()), file),
    actions(button('Export design', () => downloadAsset(
      new Blob([JSON.stringify(design(), null, 2) + '\n'], { type: 'application/json' }), 'common-market-' + name() + '.json'
    )), button('Export sprite', async () => {
      const sprite = node('canvas', { width: 256, height: 256 })
      renderAsset(sprite, design(), { night })
      const image = await new Promise(resolve => sprite.toBlob(resolve, 'image/png'))
      if (!image) throw new Error('Could not export the sprite.')
      downloadAsset(image, 'common-market-' + name() + '.png')
    })),
    notes,
    node('div', { class: 'sheet-footer' }, button('Place on my map', () => {
      if (kind === 'building') assetDesigns.building = { ...design() }
      else assetDesigns.avatars[role] = { ...design() }
      try { localStorage.setItem('common-market-assets', JSON.stringify(assetDesigns)) } catch { /* storage is optional */ }
      applyTheme()
      dialog.close()
      notify(kind === 'building' ? 'Your building is on the map.' : roles[role] + ' avatar updated for its next action.')
    }, 'primary wide'))
  ))
  showDesign()
}

function customizeAppearance() {
  const preview = node('p', { class: 'appearance-note' }, 'Applies to this browser.')
  formDialog('Appearance', [
    choice('Lighting', 'theme', [['system', 'Match system'], ['light', 'Day'], ['dark', 'Night']], appearance.theme),
    choice('Interface accent', 'accent', [['slate', 'Slate blue'], ['forest', 'Forest green'], ['plum', 'Plum']], appearance.accent),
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

$('#theme').addEventListener('click', () => {
  appearance.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
  saveAppearance()
})
$('#appearance').addEventListener('click', customizeAppearance)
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
  pendingSync.clear()
  await Promise.allSettled([
    reloadLand && loadLand().then(changed => {
      if (changed) render()
      void communityWorkspace.loadDirectory().catch(() => {})
      if (state.tab === 'discover') void loadPeople(true)
    }),
    reloadMarket && refresh(false, { silent: true }).then(() => loadHistory(true)),
    reloadCommerce && loadCommerceActivity(true)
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

function modal(heading, contents) {
  $('#dialog-title').textContent = heading
  $('#dialog-content').replaceChildren(contents)
  if (!dialog.open) dialog.showModal()
}

function field(label, name, attrs = {}) {
  const input = node('input', { name, ...attrs })
  return node('label', { class: attrs.type === 'checkbox' ? 'check' : '' },
    attrs.type === 'checkbox' ? [input, label] : [label, input])
}

function formDialog(heading, fields, submitLabel, submit, configure) {
  const feedback = node('p', { role: 'status' })
  const submitButton = node('button', { type: 'submit', class: 'button primary' }, submitLabel)
  const form = node('form', { class: 'form' }, fields, feedback, submitButton)
  form.addEventListener('submit', async event => {
    event.preventDefault()
    submitButton.disabled = true
    feedback.textContent = 'Working…'
    try {
      const result = await submit(new FormData(form))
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
  const submitButton = node('button', { type: 'submit', class: 'button primary' }, submitLabel)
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

async function connectWallet() {
  if (!provider) {
    modal('Connect an EVM wallet', card('A wallet is needed to sign', 'Open Common Market in a browser with an EVM wallet such as MetaMask. Transactions here use testnet funds.'))
    return
  }
  const wallets = await provider.request({ method: 'eth_requestAccounts' })
  setWallet(wallets[0])
  await refresh(false, { readAffiliations: true, readLand: true })
}

async function signInToMarket() {
  if (state.session && (!state.wallet || same(state.session, state.wallet))) {
    const session = await api('/session')
    state.session = session.wallet
    if (state.session) return state.session
  }
  if (!state.wallet) await connectWallet()
  if (!state.wallet) return null
  const wallet = state.wallet
  const signedAt = Date.now()
  const nonce = crypto.randomUUID()
  const signature = await signMessage(wallet, sessionMessage({ wallet, signedAt, nonce,
    chain: state.config.chain.id, scope: state.config.scope }))
  if (!same(wallet, state.wallet)) throw new Error('Sign in with the selected wallet.')
  const result = await api('/session', { body: { wallet, signedAt, nonce, signature } })
  state.session = result.wallet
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

async function switchChain() {
  const chain = state.config.chain
  const chainId = '0x' + chain.id.toString(16)
  const connected = await provider.request({ method: 'eth_chainId' })
  if (connected === chainId) return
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
    if (await provider.request({ method: 'eth_chainId' }) !== chainId) throw new Error('Switch your wallet to ' + chain.name + '.')
  }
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
  modal('Review the collective charter', node('div', {},
    node('p', {}, 'Fund a specific quantity of ' + market.pack.toLowerCase() + 's. Your exact spending and service limits are enforced by escrow.'),
    list([
      ['Membership', 'One admitted wallet per participant'],
      ['Bargaining fee', (market.feeBps / 100).toFixed(2) + '% of settled turnover'],
      ['Exit', 'Revoke before settlement and withdraw your escrow'],
      ['Renewal', 'A new commitment and owner vote are required for a strike']
    ]),
    button('Set my mandate', () => editMandate(), 'primary wide')))
}

function editMandate() {
  const estimate = node('div', { class: 'hero' }, node('span', { class: 'eyebrow' }, 'Maximum escrow'), node('strong', { id: 'estimate' }, '—'))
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
    node('details', { class: 'advanced-limits' }, node('summary', {}, 'Service and data limits'), node('div', { class: 'form' },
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

function management() {
  const market = state.market
  const round = market.round
  const controls = []
  if (same(state.wallet, market.registrar) && state.config.admissionEnabled) {
    controls.push(button('Admit verified participant', admitMember))
    controls.push(button('Toggle credential', () => formDialog('Change participant eligibility', [
      addressField('Participant wallet', 'owner'), field('Set participant active', 'active', { type: 'checkbox' })
    ], 'Sign eligibility change', data => transact('setMemberActive', { owner: data.get('owner'), active: data.has('active') }))))
  }
  if (same(state.wallet, market.coordinator)) {
    controls.push(button('Manage supplier', () => formDialog('Change supplier permissions', [
      addressField('Supplier wallet', 'supplier'), field('Allow this supplier to bid', 'allow', { type: 'checkbox', checked: true })
    ], 'Sign supplier permission', data => transact('setSupplier', { supplier: data.get('supplier'), allowed: data.has('allow') }))))
    if (!round || [3, 4].includes(round.phase)) {
      controls.push(button(round?.phase === 3 ? 'Open renewal' : 'Open round', () => formDialog('Open a purchasing round', [
        amount('Hours before expiry', 'hours', { max: 168 }),
        amount('Minimum members', 'members', { max: 32 })
      ], 'Open round', data => transact('openRound', {
        deadline: Math.floor(Date.now() / 1000) + Number(data.get('hours')) * 3600,
        minimumMembers: Number(data.get('members'))
      })), 'primary'))
    }
    if (round?.phase === 1 && !closed(round)) {
      controls.push(button('Open bidding', () => confirm('Open bidding', 'New commitments close once suppliers can bid.',
        () => transact('beginBidding', {}, { from: state.selected, to: 'market' }), 'Open bidding'), 'primary',
      round.fundedMembers < round.minimumMembers))
    }
  }
  return controls.length ? [section('Market administration'), card('Wallet permissions', null, actions(...controls))] : []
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

function home(map) {
  const account = state.market?.account
  const mandate = account?.mandate
  const delegate = mandate?.delegate && !same(mandate.delegate, zeroAddress) ? mandate.delegate : null
  const showVisitFirst = Boolean(map.inviterPlot || state.invitation)
  const localRooms = (communityWorkspace.state.directory?.public ?? []).filter(room => room.area === map.area.id)
  const content = [
    title(appearance.name || 'Your home', map.inviterPlot ? 'You’re visiting your inviter’s neighborhood.'
      : 'Buy together. Your agent checks offers against the limits you set.'),
    ...(showVisitFirst ? landControls(map) : []),
    gettingStarted(),
    node('div', { class: 'hero agent-card' },
      node('button', {
        class: 'agent-card-avatar', type: 'button', 'aria-label': 'Customize personal avatar',
        onclick: () => openWorkshop('avatar')
      }, avatarThumbnail(assetDesigns.avatars.personal ?? newAsset('avatar'))),
      node('div', {}, node('span', { class: 'eyebrow' }, 'Personal agent'),
        node('strong', {}, personalAgent?.agent.name ?? externalAgent?.name ?? 'Set up your agent'),
        node('p', {}, delegate ? 'Delegate wallet ' + short(delegate) : 'You decide what it can access and approve.'))),
    actions(button(personalAgent ? 'Open agent desk' : 'Set up my agent', personalAgentSetup, 'primary'),
      (personalAgent || linkedAccount?.verified) && button('Buying & approvals', openPurchases)),
    account && metrics([['Current escrow', coins(mandate?.deposit)], ['Last allocation', count(account.lastAllocation)],
      ['Withdrawable', coins(account.withdrawable)]]),
    positive(account?.withdrawable) && button('Withdraw available funds', () => transact('withdraw', {}, { from: 'vault', to: 'home' }), 'primary wide'),
    button('Open asset workshop', () => openWorkshop(), 'wide'),
    ...(showVisitFirst ? [] : landControls(map)),
    section('Your neighborhood'),
    actions(button('World map', switchDistrict), button('Find people', openDiscovery), button('Invitations', inviteSomeone)),
    actions(button('Share this district', () => {
      const url = new URL('/', location.origin)
      url.searchParams.set('area', map.area.id)
      invitationDialog('Share the ' + map.area.label, 'Visitors see the same published homes, halls and partner storefronts.', url)
    }), button('Edit interests', editInterests)),
    map.neighborhood.length ? node('div', { class: 'rows' }, map.neighborhood.map(item =>
      row(item.label, item.status, node('span', { 'aria-hidden': 'true' }, '↗'), () => selectMarket(item.key))))
      : empty('Follow a collective or add interests to find collectives near your home.'),
    map.people.length > 0 && section('People nearby'),
    map.people.length > 0 && node('div', { class: 'rows' }, map.people.slice(0, 6).map(person =>
      row(person.label || short(person.wallet), person.reason, '↗', () => showNeighbor(person)))),
    section('Collectives in this district'),
    localRooms.length ? node('div', { class: 'rows' }, localRooms.map(room => row(room.title, room.about, '↗', () => communityWorkspace.open(room.id))))
      : empty('Browse public collectives or create a space for your community.'),
    button('Browse collectives', () => communityWorkspace.open(null), 'wide')
  ]
  return content
}

function socialResult(kind, listing, caption) {
  const person = kind === 'person'
  const address = person ? listing.wallet : listing.address
  const home = person && state.land.homes?.find(record => same(record.wallet, address))
  const label = person ? listing.name || home?.label || listing.label || short(address) : listing.title
  const preferences = neighborhoodPreferences()
  const following = (person ? preferences.peopleFollowed : preferences.follows).includes(address.toLowerCase())
  const follow = button(following ? 'Following' : 'Follow', () => person ? toggleNeighbor(address) : followCollective(address),
    following ? '' : 'social-follow')
  follow.setAttribute('aria-label', (following ? 'Unfollow ' : 'Follow ') + label)
  follow.setAttribute('aria-pressed', following)
  return node('div', { class: 'social-result' },
    node('button', { class: 'social-profile', type: 'button', onclick: () => void task(() => person
      ? showNeighbor({ ...listing, label }) : selectMarket(address)) },
    node('span', { class: 'social-mark', 'aria-hidden': 'true' }, Array.from(label)[0]?.toUpperCase()),
    node('span', {}, node('strong', {}, label), node('small', {}, caption || (person
      ? [short(address), ...(listing.interests || [])].join(' · ') : listing.pack)))),
    !same(address, state.wallet) && follow)
}

function pickCard(item, market) {
  const listing = item.kind === 'person' ? { ...item.listing, published: true,
    reason: item.source ? 'Recommended by ' + item.source.title : 'Collective nomination' } : item.listing
  const label = item.kind === 'person' ? listing.name || short(item.target) : listing.title
  return node('article', { class: 'recommendation' }, socialResult(item.kind, listing),
    node('div', { class: 'recommendation-notes' },
      node('p', {}, item.reason),
      item.source ? button('Recommended by ' + item.source.title, () => selectMarket(item.source.address), 'source-link')
        : node('small', {}, item.yes + ' approve · ' + item.no + ' decline · ' + item.threshold + ' required'),
      market && item.canVote && actions(
        button('Approve', () => voteRecommendation(market, item, label, true)),
        button('Decline', () => voteRecommendation(market, item, label, false)),
        button('Withdraw vote', () => voteRecommendation(market, item, label, null)))))
}

function communityRecommendations() {
  const picks = collectivePicks(true).filter(item => !same(item.target, state.wallet))
  const market = state.market
  const sources = trustedCollectives()
  const partners = market && (!sources.length || sources.some(source => same(source, market.address)))
    ? market.storefronts?.filter(store => store.status === 'approved') ?? [] : []
  return [section('Community recommendations'),
    community.error && actions(button('Refresh recommendations', () => loadCommunity(true))),
    picks.length || partners.length ? node('div', { class: 'rows' }, picks.map(item => pickCard(item)),
      partners.map(store => row(store.name, 'Storefront approved by ' + market.title, '↗', async () => {
        await selectMarket(market.address)
        const offer = state.market?.round?.offers.find(item => item.id === store.bid)
        if (offer) showOffer(offer)
      }))) : empty(community.loading ? 'Loading recommendations…' : 'Recommendations appear here after collective members vote to approve them.')]
}

function discover(map) {
  const { follows, peopleFollowed, interests } = neighborhoodPreferences()
  const entries = state.config.collectiveApi
  const rooms = (communityWorkspace.state.directory?.public ?? []).filter(room => !entries.some(entry => same(entry.address, room.market)))
  const roomRows = items => node('div', { class: 'rows' }, items.map(room => row(room.title,
    areaFor(room.area).label + ' · ' + room.about, '↗', () => communityWorkspace.open(room.id))))
  const search = node('input', { type: 'search', 'aria-label': 'Search people or collectives', maxlength: 48,
    placeholder: 'Search people or collectives', value: directory.draft ?? '' })
  search.addEventListener('input', () => { directory.draft = search.value })
  const form = node('form', { class: 'discovery-search', role: 'search' }, search,
    node('button', { type: 'submit', class: 'button' }, 'Search'))
  form.addEventListener('submit', event => {
    event.preventDefault()
    directory.query = search.value.trim()
    render()
    void loadPeople(true)
  })
  const modes = node('div', { class: 'discovery-modes', role: 'group', 'aria-label': 'Discovery views' },
    [['suggested', 'For you'], ['following', 'Following']].map(([mode, label]) => node('button', {
      type: 'button', class: 'button', 'aria-pressed': String(!directory.query && directory.mode === mode),
      onclick: () => void discoveryMode(mode)
    }, label)))
  const result = [title('Discover', 'Find people and collectives to follow.'),
    actions(button('Invite someone', inviteSomeone, 'primary'), button('Your public profile', myProfile)), modes, form]
  const people = directory.people.filter(person => !same(person.wallet, state.wallet))
  const peopleStatus = fallback => directory.loading ? empty('Finding profiles…')
    : directory.error ? card('Profiles are unavailable', directory.error, button('Retry', () => loadPeople(true))) : empty(fallback)

  if (directory.query) {
    const query = directory.query.toLowerCase()
    const matches = entries.filter(entry => [entry.title, entry.pack, entry.address].some(value => value.toLowerCase().includes(query)))
    const spaces = rooms.filter(room => (room.title + ' ' + room.about).toLowerCase().includes(query))
    return [...result, section('Search results', button('Clear', () => discoveryMode(directory.mode), 'source-link')),
      matches.length && node('div', { class: 'rows' }, matches.map(entry => socialResult('collective', entry))),
      spaces.length && roomRows(spaces),
      section('People'), people.length ? node('div', { class: 'rows' }, people.map(person => socialResult('person', person)))
        : peopleStatus('No public profiles match this search.'),
      !matches.length && !spaces.length && node('small', {}, 'No public collectives match this search.')]
  }

  if (directory.mode === 'following') {
    const followed = entries.filter(entry => follows.includes(entry.address.toLowerCase()))
    return [...result, section('Collectives'), followed.length ? node('div', { class: 'rows' }, followed.map(entry => socialResult('collective', entry)))
      : empty('Follow a collective to keep it close to your home.'),
    section('People'), peopleFollowed.length && !directory.loading && !directory.error
      ? node('div', { class: 'rows' }, peopleFollowed.map(wallet => {
        const person = people.find(item => same(wallet, item.wallet)) ?? state.land.homes?.find(home => same(wallet, home.wallet))
        return socialResult('person', person ?? { wallet }, person ? undefined : 'Profile unavailable')
      })) : peopleStatus('People you follow will appear here.'),
    ...communityRecommendations(), node('small', {}, 'Follows are saved in this browser.')]
  }

  const picks = collectivePicks(true)
  const matched = entries.filter(entry => !picks.some(item => item.kind === 'collective' && same(item.target, entry.address)))
    .map(entry => ({ ...entry, topics: collectiveInterests(entry, interests) }))
    .sort((a, b) => b.topics.length - a.topics.length)
  const alreadyRecommended = picks.filter(item => item.kind === 'person').map(item => item.target)
  const local = map.people.filter(person => ['Your inviter', 'Invitation', 'Shared collective', 'Nearby resident'].includes(person.reason))
  const connections = new Map([...local, ...people].filter(person => !alreadyRecommended.some(wallet => same(wallet, person.wallet)))
    .map(person => [person.wallet.toLowerCase(), person]))
  return [...result, ...communityRecommendations(), (matched.length > 0 || !entries.length)
    && section('Explore collectives', button('Edit interests', editInterests, 'source-link')),
    matched.length ? node('div', { class: 'rows' }, matched.map(entry => socialResult('collective', entry,
      entry.topics.length ? 'Matches your interests · ' + entry.topics.join(', ') : entry.pack)))
      : !entries.length && empty('Registered collectives will appear here.'),
    rooms.length > 0 && section('Community spaces'), rooms.length > 0 && roomRows(rooms),
    section('People you may know'), connections.size ? node('div', { class: 'rows' }, Array.from(connections.values()).slice(0, 12).map(person =>
      socialResult('person', person, person.reason || 'Shared interests · ' + person.interests.join(', '))))
      : peopleStatus(interests.length ? 'No public profiles share your selected interests yet.' : 'Choose interests to find people who share them.')]
}

function collectiveRows() {
  const all = state.config?.collectiveApi ?? []
  return all.length ? node('div', { class: 'rows' }, all.map(entry => row(
    entry.title, entry.pack,
    same(entry.address, state.selected) ? marketStage(state.market?.round) : node('span', {}, '↗'),
    () => selectMarket(entry.address)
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
  return [section('Recommendations'),
    node('small', {}, 'Verified buyers in this round can nominate and vote. A majority of eligible voters, with at least two approvals, publishes a pick.'),
    canNominate.length > 0 && actions(...canNominate.map(kind => button('Nominate a ' + kind, () => nominateRecommendation(market, kind)))),
    approved.length ? node('div', { class: 'rows board-items' }, approved.map(item => pickCard(item, market)))
      : empty('This collective has no approved picks for this round.'),
    proposed.length > 0 && node('div', { class: 'rows' }, proposed.map(item =>
      node('div', { class: 'board-proposal' }, badge(item.status === 'declined' ? 'Declined' : 'Nomination', item.status === 'declined' ? '' : 'amber'),
        pickCard(item, market))))]
}

function collective() {
  const market = state.market
  if (!market) return [title('Collectives', 'Fund purchasing commitments within conditions you control.'), collectiveRows()]
  const { round, account } = market
  const mandate = account?.mandate
  const following = neighborhoodPreferences().follows.includes(market.address.toLowerCase())
  const follow = button(following ? 'Unfollow collective' : 'Follow collective', () => followCollective(market.address))
  follow.setAttribute('aria-pressed', following)
  const space = communityWorkspace.state.room?.market && same(communityWorkspace.state.room.market, market.address)
    ? communityWorkspace.state.room : [...(communityWorkspace.state.directory?.joined ?? []), ...(communityWorkspace.state.directory?.public ?? [])]
      .find(room => same(room.market, market.address))
  const items = [button('‹ Collective space', () => communityWorkspace.open(space?.id ?? market.address.toLowerCase()), 'source-link'),
    title(market.title, market.pack + ' · ' + short(market.address)),
    actions(marketStage(round), !market.communityManaged && follow)]
  if (!round) return [...items, card('Awaiting a round', 'The coordinator can open a round when the terms are ready.'), ...management()]
  items.push(metrics([
    ['Funded wallets', count(round.fundedMembers)],
    ['Committed packs', count(round.totalPacks)],
    ['Current escrow', coins(round.escrowed)]
  ]))
  if (closed(round) && round.phase < 3) {
    items.push(card('Round deadline reached', 'Release remaining escrow to each buyer’s withdrawable balance.',
      actions(button('Release escrow', () => transact('expire', {}, { from: 'vault', to: 'home' }), 'primary'))))
  }
  if (round.phase === 1 && !closed(round)) {
    if (account?.admitted && !positive(mandate?.deposit)) items.push(button('Review charter and join', join, 'primary wide'))
    else if (!state.wallet) items.push(button('Connect wallet to join', connectWallet, 'primary wide'))
    else if (!account?.admitted) items.push(card('Admission required', 'An operator must verify and admit this wallet before it can affect demand.'))
  }
  if (positive(mandate?.deposit)) {
    items.push(card('Your funded mandate', count(mandate.packs) + ' packs · maximum ' + cost(mandate.maxPrice) + ' per pack',
      actions(positive(mandate.deposit) && button('Revoke commitment', () => confirm('Revoke commitment',
        'Your escrow becomes withdrawable and the commitment is removed from demand.',
        () => transact('revoke', {}, { from: 'vault', to: 'home' }), 'Revoke'), 'warn'),
      !same(mandate.delegate, zeroAddress) && button('Revoke delegate', () => transact('revokeDelegate')))))
  }
  if (round.phase === 2 && !closed(round) && positive(round.previousSettlement)) {
    const vote = account?.canVote && positive(mandate?.deposit) && !round.strikeActive
    items.push(card('Renewal strike',
      round.strikeActive ? 'Payments to the incumbent are suspended for this renewal.' : 'Eligible buyers decide whether to suspend payments to the incumbent.',
      node('div', {},
        node('progress', { value: round.strikeVotes, max: round.strikeQuorum, 'aria-label': 'Strike votes' }),
        node('small', {}, count(round.strikeVotes) + ' of ' + count(round.strikeQuorum) + ' votes needed'),
        vote && actions(button(mandate.strikeVote ? 'Withdraw strike vote' : 'Vote to suspend renewal',
          () => confirm('Renewal vote', 'This vote changes future payments in this round only.',
            () => transact('voteStrike', { support: !mandate.strikeVote }, { from: 'home', to: 'forum' }), 'Sign vote'), 'warn'))
      ), round.strikeActive ? 'alert' : ''))
  }
  if (round.phase === 3) {
    const winner = round.offers.find(offer => offer.id === round.winningQuote)
    items.push(card('Settlement confirmed', count(round.settledPacks) + ' packs allocated to ' + count(round.settledMembers) + ' buyers.',
      node('div', {},
        list([['Winning supplier', short(winner?.supplier)], ['Price per pack', winner ? cost(winner.price) : '—'],
          ['Escrow paid', coins(round.gross)], ['Agent fee credited', coins(round.fee)],
          ['Your allocation', account ? count(mandate?.allocatedPacks) + ' packs' : 'Connect wallet']]),
        mandate?.allocatedPacks && same(winner?.supplier, state.config.fulfilledSupplier)
          && button('Use an inference pack', () => inferenceRequest(round), 'primary wide'))))

  }
  return [...items, ...communityBoard(market), ...storefronts(market), ...management(), state.config.collectiveApi.length > 1 && section('Other collectives'),
    state.config.collectiveApi.length > 1 && collectiveRows()]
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
  const commands = []
  if (same(state.wallet, market.treasurer) && live) {
    commands.push(button('Clear bid', () => transact('reviewQuote', { quote: offer.id, approved: true }, { from: 'vault', to: 'forum' }), 'primary', unavailable || offer.review === 1))
    commands.push(button('Reject bid', () => transact('reviewQuote', { quote: offer.id, approved: false }), 'warn', offer.review === 2))
  }
  if (canAccept) {
    commands.push(button('Accept within my mandate', () => transact('acceptQuote', { owner: state.wallet, quote: offer.id }, { from: 'home', to: 'forum' }), 'primary'))
  }
  if (canAccept && configuredAgent) {
    const allowedToApply = same(account.mandate.delegate, state.config.agentsCanSign?.personal)
    commands.push(button('Ask personal agent', () => formDialog('Ask your personal agent', [
      allowedToApply && field('Sign acceptance if the offer fits', 'apply', { type: 'checkbox' }),
      tokenField()
    ], 'Evaluate this bid', async form => {
      const result = await api(marketPath() + '/mandate-decision', {
        token: form.get('token'), body: { wallet: state.wallet, quote: offer.id, round: round.id, apply: form.has('apply') }
      })
      if (result.transaction) await refresh(false)
      world.journey({ from: 'home', to: 'forum', role: 'personal' })
      notify((result.transaction ? 'Agent signed acceptance. ' : result.accept ? 'Agent accepts. ' : 'Agent declines. ') + result.agent.reason)
    })))
  }
  if (personalAgent && !unavailable && offer.review === 1) {
    commands.push(button('Review with my agent', () => requestBrief(offer)))
  }
  if (canSettle && state.wallet) {
    commands.push(button('Settle accepted commitments', () => confirm('Settle this bid', 'Escrow pays the supplier and returns unused funds. Confirm only after checking the funded commitments.',
      () => transact('settle', { quote: offer.id }, { from: 'vault', to: offer.supplier }), 'Sign settlement'), 'primary'))
  }
  modal('Supplier bid', node('div', {},
    badge(...offerStatus(offer)),
    list([
      ['Supplier wallet', offer.supplier], ['Price per pack', cost(offer.price)], ['Volume range', count(offer.minPacks) + '–' + count(offer.maxPacks) + ' packs'],
      ['Latency', count(offer.latencyMs) + ' ms'], ['Data retention', offer.retainsData ? 'Required' : 'None'],
      ['Accepted demand', count(packs) + ' packs from ' + count(accepted.length) + ' wallets']
    ]),
    commands.length ? actions(...commands) : null))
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
    section('Collective storefronts'),
    eligibleBids.length > 0 && button('Propose a storefront', () => applyForStorefront(market, eligibleBids), 'primary'),
    applications.length ? node('div', { class: 'rows' }, applications.map(item => card(item.name, item.benefit,
      node('div', { class: 'form' },
        actions(badge(...storefrontStatus[item.status]),
          node('small', {}, item.yes + ' approve · ' + item.no + ' decline · ' + item.threshold + ' approvals required')),
        node('small', {}, item.sharing === 'demand' ? 'Data terms include a public demand summary.' : 'No demand report.'),
        item.report && metrics([['Funded wallets', count(item.report.fundedWallets)], ['Committed packs', count(item.report.committedPacks)]]),
        item.canVote && actions(
          button(item.myVote === true ? 'Approved by you' : 'Approve storefront', () => voteOnStorefront(market, item, true), '', item.myVote === true),
          button(item.myVote === false ? 'Declined by you' : 'Decline storefront', () => voteOnStorefront(market, item, false), '', item.myVote === false)
        )
      )))) : empty('Storefronts appear near the hall after funded members approve a supplier’s application.')
  ]
}

function marketView() {
  const menu = node('nav', { class: 'market-modes', 'aria-label': 'Market sections' },
    [['suppliers', 'Suppliers'], ['purchases', 'Purchases'], ['organizations', 'Organizations']].map(([mode, label]) =>
      node('button', { type: 'button', class: 'button', 'aria-pressed': String(state.marketMode === mode), onclick: () => {
        if (mode === 'purchases') void task(openPurchases)
        else {
          state.marketMode = mode
          void task(() => selectTab('market'))
        }
      } }, label)))
  if (state.marketMode === 'purchases') return [title('Purchases'), menu, purchaseView.error
    ? card('Purchases unavailable', purchaseView.error, button('Try again', loadPurchases))
    : purchaseView.data ? purchases.buying(purchaseView.data, purchaseView.drafts, purchaseFocus) : empty('Loading buying proposals and orders…')]
  if (state.marketMode === 'organizations') return [title('Organizations'), menu, ...organizationWorkspace()]
  const market = state.market
  const round = market?.round
  const stores = purchases.marketCards(serviceProducts)
  if (!round) return [title('Market'), menu, ...stores, !stores.length && empty('No active suppliers yet.')]
  const offers = [...round.offers].sort((a, b) => a.price - b.price)
  return [
    title('Market', market.title),
    menu,
    ...stores,
    button('Browse supplier catalog', () => { catalog.hidden = false; renderCatalog(); $('#catalog-search').focus() }, 'primary wide'),
    section('Submitted bids', count(offers.length)),
    round.phase === 2 && !closed(round) && market.account?.supplier && button('Publish a bid', quoteForm, 'wide'),
    round.phase === 2 && !closed(round) && state.config.operatorEnabled && state.config.agentsCanSign?.supplier
      && button('Request agent bid', requestSupplierBid, 'wide'),
    offers.length ? node('div', { class: 'rows' }, offers.map(offer => row(
      supplierLabel(offer), count(offer.minPacks) + '+ packs · ' + offerStatus(offer)[0],
      node('span', { class: 'price' }, cost(offer.price)),
      () => showOffer(offer)
    ))) : empty('Supplier bids will appear after they are signed and published.')
  ]
}

function renderCatalog() {
  const items = $('#catalog-items')
  const term = $('#catalog-search').value.toLowerCase().trim()
  const sort = { price: 'price', volume: 'minPacks', latency: 'latencyMs' }[$('#catalog-sort').value]
  const offers = [...(state.market?.round?.offers ?? [])]
    .filter(offer => [offer.supplier, supplierLabel(offer), state.market?.title].some(text => text?.toLowerCase().includes(term)))
    .sort((a, b) => a[sort] - b[sort])
  items.replaceChildren(offers.length ? node('div', { class: 'catalog-grid' }, offers.map(offer =>
    node('article', { class: 'offer-card' },
      node('div', { class: 'offer-top' }, node('small', {}, supplierLabel(offer)), node('h3', {}, state.market.pack)),
      node('div', { class: 'offer-body' }, node('strong', {}, cost(offer.price)),
        node('p', { class: 'muted' }, count(offer.minPacks) + '–' + count(offer.maxPacks) + ' packs · ' + offer.latencyMs + ' ms'),
        badge(...offerStatus(offer)), button('View volume and terms', () => showOffer(offer))))
  )) : empty('No signed bids match this view.'))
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
  const [heading, from, destination] = events[event.name] || [event.name, 'forum', 'forum']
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
    const details = Object.entries(event.data).map(([key, value]) => [key.replace(/([A-Z])/g, ' $1'), String(value)])
    const explorer = state.config.chain.explorer
    modal(activity.heading, node('div', {},
      list([['Transaction', event.hash], ['Block', event.block], ...details]),
      explorer && node('a', { class: 'button', href: explorer.replace(/\/$/, '') + '/transaction/' + event.hash,
        target: '_blank', rel: 'noopener noreferrer' }, 'View transaction')))
  } else {
    const result = session.report
    const rows = result.reviewed?.map(item => [short(item.id), item.issue || item.agent.reason]) || []
    modal(activity.heading, node('div', {},
      list([['Round', session.round], ['Recorded', activity.note],
        ...rows, ['Agent response', result.recommendation?.agent.reason || result.agent?.reason || 'No eligible recommendation'],
        ['Task', result.recommendation?.agent.taskId || result.agent?.taskId || 'See review details']])))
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

async function replay(items) {
  const active = ++playback
  for (const item of items) {
    if (active !== playback || state.tab !== 'forum') return
    const duration = world.journey(item)
    notify('Replay · ' + item.heading)
    await sleep(Math.max(1000, duration + 500))
  }
}

function forum() {
  const timeline = state.history
  const tasks = (timeline?.recordings || []).map(sessionRow)
  const logs = (timeline?.logs || []).map(eventRow)
  const replayable = [...logs].slice(0, 6).reverse()
  return [
    title('Forum', 'Agent decisions and signed actions from the selected collective.'),
    commerceActivity.length > 0 && section('Collective purchases'),
    commerceActivity.length > 0 && node('div', { class: 'feed' }, commerceActivity.slice(-7).reverse()
      .map(item => row(item.title, item.text, '↗', () => world.agentActivities([item], true)))),
    state.config?.agents === 'commons' && state.config.operatorEnabled && state.market?.round?.phase === 2
      && button('Request bargaining review', reviewBids, 'primary wide'),
    section('Agent sessions', tasks.length ? count(tasks.length) : null),
    tasks.length ? node('div', { class: 'feed' }, tasks.map(item => row(item.heading, item.note, '↗', () => showActivity(item))))
      : empty('Recorded agent sessions will appear after a market task runs.'),
    section('Chain activity'),
    replayable.length > 1 && actions(button('Replay recent actions', () => replay(replayable))),
    logs.length ? node('div', { class: 'feed' }, logs.map(item => row(item.heading, item.note, '↗', () => showActivity(item))))
      : empty(timeline ? 'No events in the current history window.' : 'Select a collective to load its events.')
  ]
}

function render() {
  const views = { home, discover, collectives: state.escrow ? collective : communityWorkspace.view, market: marketView, forum }
  $('#tabs').querySelectorAll('[data-tab]').forEach(tab => {
    if (tab.dataset.tab === state.tab) tab.setAttribute('aria-current', 'page')
    else tab.removeAttribute('aria-current')
  })
  $('#wallet').textContent = state.wallet ? short(state.wallet) : 'Connect wallet'
  if (!state.config) return
  showConnection()
  $('#footnote').textContent = (state.market ? 'Escrow ' + short(state.market.address) + ' · ' : '')
    + (state.config.chain.id === 296 ? 'Testnet' : state.config.chain.name)
  const map = projectWorld({
    entries: state.config.collectiveApi, selected: state.selected, market: state.market,
    wallet: state.wallet ?? state.session, homeLabel: appearance.name, land: state.land,
    invitePreview: state.invitePreview, invitePlot: state.invitePlot, seed: state.wallet?.toLowerCase() || guestSeed,
    district: state.district, communities: communityWorkspace.state.directory?.public,
    partners: communityWorkspace.state.directory?.partners, communityId: communityWorkspace.state.id, serviceProducts,
    affiliations: same(state.affiliations?.wallet, state.wallet) ? state.affiliations.collectives : [],
    recommendations: collectivePicks(),
    ...neighborhoodPreferences()
  })
  currentView = map
  if (personalAgent && map.home) map.delegated = true
  const drafting = document.activeElement?.id === 'community-draft'
    ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null
  panel.replaceChildren(...views[state.tab](map).flat().filter(Boolean))
  if (drafting) {
    const field = $('#community-draft')
    field?.focus({ preventScroll: true })
    field?.setSelectionRange(...drafting)
  }
  if (!catalog.hidden) renderCatalog()
  world.update(map)
  $('#world-caption').textContent = map.caption
  configureLive()
}

$('#tabs').addEventListener('click', event => {
  const tab = event.target.closest('[data-tab]')?.dataset.tab
  if (tab) void task(() => selectTab(tab))
})
$('#map-regions').addEventListener('click', switchDistrict)
$('#wallet').addEventListener('click', () => void task(connectWallet))
$('#agent-toggle').addEventListener('click', () => {
  const workspace = $('.workspace')
  if ($('.agent-desk-panel').hidden || (workspace.dataset.view === 'workspace' && matchMedia('(max-width: 1120px)').matches)) {
    void task(personalAgentSetup)
  }
  else agentDesk.close()
})
$('#refresh').addEventListener('click', () => void task(async () => { await refresh(); notify('Market state refreshed.') }))
$('#dialog-close').addEventListener('click', () => dialog.close())
$('#catalog-close').addEventListener('click', () => { catalog.hidden = true })
$('#catalog-search').addEventListener('input', renderCatalog)
$('#catalog-sort').addEventListener('change', renderCatalog)
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || dialog.open) return
  if (!catalog.hidden) catalog.hidden = true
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
    void Promise.all([purchases.products(), loadCommerceActivity()]).then(([products]) => {
      serviceProducts = products
      render()
    }).catch(() => {})
    void restoreCommonsAgent().then(() => {
      if (state.tab === 'market' && state.marketMode === 'purchases') return loadPurchases()
      if (state.tab === 'market' && state.marketMode === 'organizations') return loadOrganizations()
    }).catch(() => notify('Agent Commons could not restore the linked agent.', true))
  } catch (error) {
    $('#network span').textContent = 'Connection interrupted'
    $('#network').classList.add('offline')
    panel.replaceChildren(title('Common Market'), empty(error.message), button('Retry connection', refresh, 'primary wide'))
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
document.addEventListener('visibilitychange', () => {
  configureLive()
  if (!document.hidden && state.config) {
    queueSync('reconnect')
    void checkChainActivity()
  }
})
