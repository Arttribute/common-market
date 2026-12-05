import { normalizeInterests } from '@common-market/core/interests.js'

const places = {
  home: 'Home', market: 'Supplier quarter', forum: 'Forum', vault: 'Escrow vault',
  collectives: 'Collectives', inference: 'CommonRouter', compute: 'Common OS'
}
const views = {
  home: 'Home dashboard', market: 'Supplier catalog', forum: 'Market activity',
  collectives: 'Collectives', discover: 'Discover', buying: 'Buying and approvals', tasks: 'Agent tasks'
}
const money = { type: 'string', description: 'A decimal amount in USDC, for example "2.00", with up to six decimal places.' }
const enumOf = values => ({ type: 'string', enum: values })
const string = { type: 'string' }
const usd = amount => new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(amount / 1e6)
const orderID = /^[a-f0-9]{32}$/
const reference = (kind, id, label) => ({ kind, id, label })
const marketTool = (name, description, properties, required) => ({
  name, description, parameters: { type: 'object', properties, required, additionalProperties: false }
})
const canPrepareCheckout = text => /\b(?:buy|purchase|order)\b.{0,80}\b(?:now|right away|at (?:the )?list price)\b/i.test(text)
  && !/\b(?:don['’]t|do not|never|can we|can i|should we|should i|already|if)\b/i.test(text)
export const asksForInitiative = text => /\b(?:start|create|open|kick off|initiate)\b/i.test(text ?? '')
  && /\b(?:quiet|no activity|nothing (?:is )?(?:happening|visible))\b/i.test(text ?? '')
  && !/\b(?:never|do not|don['’]t)\s+(?:start|create|open|initiate)\b/i.test(text ?? '')

const postInstruction = (text = '') => text.replace(/["“][^"”]*["”]/g, '').split(/[:\n]/, 1)[0]

export function discussionIntent(text) {
  const request = postInstruction(text).toLowerCase().replace(/\b(?:collecitve|collecitve|collectve)\b/g, 'collective')
    .replace(/\b(?:duscussion|disucssion|discusion)\b/g, 'discussion')
  if (!/\b(?:discussion|forum|thread|channel|messages|posts)\b/.test(request)
    || /\bpartner desk\b|\b(?:do not|don['’]t|never|without)\s+(?:read|check|browse|look at|engage|participate)\b/.test(request)
    || /^(?:who can|how (?:do|can|should) (?:i|we))\b/.test(request)) return null
  const engage = /(?:^|\b(?:and|then|please|let us|let['’]s|i want you to|(?:can|could|would) you)\s+)(?:engage|participate|reply|respond|contribute|join (?:in|the discussion))\b/.test(request)
    && !/^(?:did|have|has|what|when|who|where|why|how|should)\b/.test(request)
    && !/\b(?:draft|suggest|propose a reply|privately|keep (?:it|this) private|(?:do not|don['’]t|never|without)\s+(?:post|send|reply|respond|publish)\w*)\b/.test(request)
  const read = /\b(?:read|browse|check|summari[sz]e|recap|catch .*? up|draft|what (?:has|are|is|did)|what['’]s)\b/.test(request)
  if (!engage && !read) return null
  const audience = forumAudience(request)
  const other = /\b(?:another|different|other|their)\s+(?:collective|group|discussion)\b/.test(request)
    || /\b(?:discussion|forum|thread|channel|posts|messages)\s+(?:of|in|for)\s+(?!(?:(?:this|our|my|the)\s+(?:(?:current|open)\s+)?(?:collective|group)|here)\b)\w/.test(request)
    || /\b(?:in|from|of|for|to)\s+["“][^"”]+["”]/i.test(text.split(/[:\n]/, 1)[0])
  return { engage, other, audience, forum: /\bforum\b/.test(request),
    memberThread: /\b(?:(?:this|our|my|the)\s+(?:(?:current|open)\s+)?collective|(?:this|open)\s+(?:discussion|thread))\b/.test(request) }
}

export function discussionPostRequest(text) {
  const instruction = postInstruction(text)
  return /\b(?:say|post|send|write|publish|share|reply|ask|put)\b/i.test(instruction)
    && /\b(?:forum|discussion|thread|collective chat)\b/i.test(instruction)
    && !/^\s*(?:what|who|why|how|did|when|where|has|have)\b/i.test(instruction)
    && !/\b(?:do not|don['’]t|never)\s+(?:say|post|send|write|publish|share|reply|ask|put)|\b(?:draft only|just a draft|privately|keep (?:it|this) private)\b/i.test(instruction)
}

export function forumAudience(text) {
  const instruction = postInstruction(text)
  if (/\b(?:collective(?:[’']s)?\s+(?:forum|discussion|chat|thread)|members?[’']?\s+(?:chat|discussion|thread)|(?:in|on|to)\s+(?:the|this|our)\s+collective)\b/i.test(instruction)) return 'collective'
  if (/\b(?:publicly|public forum|district forum|town forum|neighborhood forum|everyone in (?:this|the) district)\b/i.test(instruction)) return 'district'
  return 'forum'
}

export function namedDiscussionPost(text) {
  const match = /^\s*(?:please\s+)?(?:post|write|send)\s+(?:in|to|on)\s+(?:the\s+)?(?:member\s+)?(?:discussion|thread|forum)\s+(?:of|for|in)\s+["“]([^"”]+)["”]\s*:\s*([\s\S]+)$/i.exec(text)
  if (!match) return null
  const message = match[2].trim()
  return { channel: 'discussion', collectiveTitle: match[1].trim(), text: /^["“][\s\S]*["”]$/.test(message) ? message.slice(1, -1) : message }
}

function marketTools(usePaid, products, coordination) {
  const quantity = { type: 'integer', minimum: 1, maximum: Math.max(1, ...products.map(item => item.maxQuantity)),
    description: 'Only supply a quantity if the owner explicitly named that exact number. Omit this field whenever the owner delegates quantity or asks how many they can afford.' }
  return [
    marketTool('visit_place', 'Move your avatar to a real market location. Use for requests to walk, go to, or visit, including informal place names and spelling mistakes.',
      { place: enumOf(Object.keys(places)) }, ['place']),
    marketTool('open_market_view', 'Link the user to a view and read its relevant live information. Use market for supplier prices, or forum for what bargaining and supplier agents actually said.',
      { view: enumOf(Object.keys(views)), service: enumOf(['inference', 'compute']) }, ['view']),
    marketTool('catch_up', 'Read recent Common Market chats, collective discussions, or activity. For Common Market conversation history use this tool. Scope all includes chats, discussions and recent market activity. Optionally select a chat ID or a topic.',
      { scope: enumOf(['all', 'chats', 'collectives', 'town']), conversation: string, query: string }, ['scope']),
    marketTool('explain_member_access', 'Explain who can give this agent read access to collective discussions.', {}, []),
    marketTool('draft_mandate', 'Prepare a buying mandate draft for human review. Pass the owner’s total budget in USDC when given. Otherwise a small starter draft is available. Omit quantity when the owner lets you choose. Only pass maxUnitPrice if the owner gave a separate per-unit cap.',
      { service: enumOf(['inference', 'compute']), budget: money, quantity, maxUnitPrice: money, instruction: string }, ['service']),
    marketTool('review_purchase', 'Read a Common OS or CommonRouter purchase. Use next_step to check whether it was bought, continue a draft, or show the next checkout action. Use proposal, mandate, or order to open a specific record. Omit ID for the latest matching purchase.',
      { kind: enumOf(['next_step', 'proposal', 'mandate', 'order']), id: string, service: enumOf(['inference', 'compute']) }, ['kind']),
    marketTool('prepare_service_checkout', 'Prepare an exact-price checkout from an existing draft when the owner explicitly asks to buy now at list price. The owner approves the resulting payment card.',
      { id: string, service: enumOf(['inference', 'compute']) }, []),
    marketTool('show_check_in_form', 'Show the real schedule picker. Use when the owner wants your agent to check in on this collective automatically.',
      {}, []),
    ...(coordination ? [marketTool('coordinate_collective_buy', 'Find an active buying proposal and take the next permitted action. Use when asked to act on activity, move a collective bargain forward, or choose a useful action. Use existing buying authority and respect the charter.', {}, []),
      marketTool('queue_quiet_check_in', 'Queue a useful buying discussion when the next scheduled check finds the collective quiet. Uses saved discussion permission or presents the actual setup card for review.', {}, [])] : []),
    marketTool('prepare_background_settings', 'Propose what should wake this agent and what it should look for. Use when the owner asks to watch market events or change a recurring background check. The owner reviews the suggested settings.',
      { triggers: { type: 'array', items: enumOf(['discussions', 'organizations', 'bids', 'decisions']), maxItems: 4 },
        topics: { type: 'array', items: string, maxItems: 12 }, interval: { type: 'integer', enum: [0, 1, 6, 24, 168] }, instructions: string }, []),
    ...(usePaid ? [marketTool('queue_paid_work', 'Queue at most one workload from the owner’s paid order in this turn, when explicitly requested. Supply an inference model ID or choose a compute operation, based on the order type.',
      { order: string, prompt: string, operation: enumOf(['statistics', 'sha256']), model: string }, ['order', 'prompt'])] : [])
  ]
}

function atomic(value) {
  if (typeof value !== 'string' || !/^\d{1,9}(?:\.\d{1,6})?$/.test(value)) return null
  const [whole, fraction = ''] = value.split('.')
  return Number(whole) * 1e6 + Number(fraction.padEnd(6, '0'))
}

export function purchaseDraft(product, floor, args) {
  const cap = args.maxUnitPrice === undefined ? product.listPrice : atomic(args.maxUnitPrice)
  if (args.quantity !== undefined && (!Number.isInteger(args.quantity) || args.quantity < 1 || args.quantity > product.maxQuantity)) {
    return { error: 'The quantity must be between 1 and ' + product.maxQuantity + '. Ask before changing an explicitly requested quantity.' }
  }
  const unitCap = Math.min(cap, product.listPrice)
  const assumedBudget = args.budget === undefined
  const budget = assumedBudget ? (args.quantity ?? Math.min(2, product.maxQuantity)) * unitCap : atomic(args.budget)
  if (!budget || !cap) return { error: 'Choose a positive budget and, if applicable, a positive unit cap in USDC.' }
  const quantity = args.quantity ?? Math.min(product.maxQuantity, Math.max(1, Math.floor(budget / unitCap)))
  const ceiling = Math.min(unitCap, Math.floor(budget / quantity))
  if (ceiling < floor) return { error: 'These terms are below the supplier’s permitted price range. Ask to revise the budget or quantity.' }
  return { service: product.id, supplier: product.name, unit: product.unit, quantity, ceiling, budget, assumedBudget,
    instruction: typeof args.instruction === 'string' ? args.instruction.trim().slice(0, 600) : '' }
}

function explicitWalk(text) {
  const value = text.toLowerCase()
  if (/\b(?:don['’]t|do not|instead of|never)\s+(?:walk|move|go|head|return)\b/.test(value)) return null
  if (/\b(?:walk|move|go|head|return)\s+(?:back\s+)?(?:(?:to|towards)\s+)?(?:(?:my|our|your)\s+)?home\b/.test(value)) return 'home'
  if (!/\b(?:walk|move|go|head)\s+(?:over\s+)?(?:to|towards)\b/.test(value)) return null
  if (/\bcommon\s*router\b/.test(value)) return 'inference'
  if (/\bcommon\s*os\b/.test(value)) return 'compute'
  if (/\b(?:supplier|market|bazaar)\b/.test(value)) return 'market'
  if (/\b(?:escrow|vault)\b/.test(value)) return 'vault'
  if (/\bforum\b/.test(value)) return 'forum'
  if (/\b(?:collective|collectives)\b/.test(value)) return 'collectives'
  if (/\bhome\b/.test(value)) return 'home'
  return null
}

function purchaseVoteRequest(text, world) {
  const instruction = /^\s*(?:please\s+)?(?:use propose_collective_decision in collective (\S+) to\s+)?(?:open|start|create)\s+a\s+purchase\s+(?:vote|proposal)\s+(?:titled|called)\s+["“]([^"”]{3,90})["”]\s+(?:using service|for)\s+(compute|inference|common\s*os|common\s*router)[.\s]*(?:description\s*:|:)\s*([\s\S]{8,3000})$/i.exec(text)
  if (!instruction) return null
  const [, target, title, serviceName, description] = instruction
  const collective = target ?? world?.collective
  if (!collective) return null
  const service = /^(compute|common\s*os)$/i.test(serviceName) ? 'compute' : 'inference'
  return { tool: 'propose_collective_decision', args: { collective, kind: 'purchase', title, service, description }, immediate: true }
}

export function marketCommand(text, drafts, snapshot, world) {
  const place = explicitWalk(text)
  if (place) return { tool: 'visit_place', args: { place } }
  const ballot = purchaseVoteRequest(text, world)
  if (ballot) return ballot
  const value = text.toLowerCase()
  const discussion = discussionIntent(text)
  if (discussion && !discussion.engage && (discussion.audience === 'district'
    || (discussion.audience === 'forum' && !discussion.other && (world?.channel === 'district' || (discussion.forum && !world?.collective))))) {
    return { tool: 'catch_up', args: { scope: 'town' } }
  }
  if (asksForInitiative(text) && /\b(?:next|scheduled)\s+check[- ]?in\b/i.test(text)) return { tool: 'queue_quiet_check_in', args: {} }
  if (/\b(?:act on (?:it|(?:the|this|that) (?:fresh )?activity)|keep (?:it|things|the bargain) (?:rolling|moving)|move (?:it|the bargain|the buy) forward|(?:do|take) (?:whatever|something|the next step)\b.{0,85}\b(?:collective|bargain|activity|permissions?))\b/i.test(text)
    && !/\b(?:never|do not|don['’]t)\s+(?:act|move|do|take)\b/i.test(text)) return { tool: 'coordinate_collective_buy', args: {} }
  if (/\b(?:collective hall|fresh activity|active group buys)\b/i.test(text) && /^(?:what|which|where|is|there is|show|check)\b/.test(value)) {
    return { tool: 'catch_up', args: { scope: 'collectives' } }
  }
  if (/^\s*who\b.*\b(?:grant|give|allow|enable|controls?)\b.*\b(?:read access|reading|permissions?)\b/i.test(text)) {
    return { tool: 'explain_member_access', args: {} }
  }
  if (/^\s*who\s+(?:(?:is|are)\s+(?:the\s+)?(?:owners?|moderators?|owner\/moderator)(?:\s+of)?|owns|moderates)(?:\s+(?:(?:this|our|the open|the current)\s+collective|the collective we have open))?[.!?\s]*$/i.test(text)) {
    return { tool: 'read_collective', args: {} }
  }
  const namedPost = namedDiscussionPost(text)
  if (namedPost) return { tool: 'post_collective_message', args: namedPost }
  const request = /^\s*(?:please\s+)?(approve|decline)\s+(?:the\s+)?(?:pending\s+)?(?:personal\s+)?membership\s+(?:application|request)\s+from\s+(?:wallet\s+)?(0x[a-f0-9]{40})(?:\s+in\s+(?:this|the open)\s+collective)?[.!\s]*$/i.exec(text)
  if (request && world?.collective) return { tool: 'moderate_collective_member', args: { collective: world.collective, decision: request[1].toLowerCase(), member: request[2] } }
  if (/^\s*(?:(?:can|could|would) you\s+)?(?:please\s+)?(?:say|post|write)\s+(?:something|a short message)\s+(?:on|in|to)\s+(?:the\s+)?(?:(?:public|district|town|neighborhood|discussion)\s+){0,2}forum[.!?\s]*$/i.test(text)) {
    return { tool: 'post_to_forum', args: { text: 'What would make it worthwhile for us to bargain together? Which service and terms would you want to prioritize?' } }
  }
  if (/\b(?:catch (?:me|us) up|up to date|what(?:'s| has| is) (?:generally )?(?:been )?happening)\b/.test(value)
    && !/\b(?:about|regarding|on [^ ]+ in)\b/.test(value)) {
    if (/\b(?:town|market activity|around here)\b/.test(value)) return { tool: 'catch_up', args: { scope: 'town' } }
    if (/\b(?:chats?|conversations?|discussions?|collectives?)\b/.test(value)) return { tool: 'catch_up', args: { scope: 'all' } }
  }
  if (drafts.length && /\b(?:where|show|open|view|review)\b.*\b(?:proposal|draft)\b/.test(value)) {
    return { tool: 'review_purchase', args: { kind: 'proposal' } }
  }
  const service = /\b(?:common\s*router|inference|model credits)\b/.test(value) ? 'inference'
    : /\b(?:common\s*os|compute)\b/.test(value) ? 'compute' : null
  const budget = value.match(/\b(\d+(?:\.\d{1,6})?)\s*(?:usdc|usd|dollars?)\b|\$(\d+(?:\.\d{1,6})?)/)
  const hasPurchase = drafts.some(item => !service || item.proposal.service === service)
    || snapshot?.mandates.some(row => !service || row.service === service)
    || snapshot?.orders.some(row => !service || row.service === service)
  const bargainingService = service ?? drafts[0]?.proposal.service ?? snapshot?.orders[0]?.service ?? snapshot?.mandates[0]?.service
  if (bargainingService && /\b(?:can we|could we|let us|let['’]s|please|start|open|prepare|draft)\b/.test(value)
    && /\b(?:collective bargain\w*|group buy\w*|draft a bargain)\b/.test(value)
    && !/\b(?:create|found|new collective|vote|private|charter|instead of|don['’]t|not|never|without|how|what)\b/.test(value)) {
    return { tool: 'start_collective_bargain', args: { service: bargainingService } }
  }
  if (hasPurchase && !budget && canPrepareCheckout(value)) return { tool: 'prepare_service_checkout', args: { ...(service && { service }) } }
  if (hasPurchase && !budget && !/\b(?:escrow|vault|new draft|another|again)\b/.test(value) && (
    /\b(?:proceed|continue|finish|complete|go ahead)\b.*\b(?:draft|proposal|purchase|order|checkout|payment)\b/.test(value)
    || /^(?:has|have|was|did|is)\b.*\b(?:bought|purchased|paid)\b/.test(value)
    || /\b(?:can we|let us|let['’]?s|how do (?:we|i))\b.*\b(?:buy something|checkout|check out|buy it|pay for (?:it|this|the order))\b/.test(value)
    || /\b(?:check|status of)\b.*\b(?:purchase|payment|order)\b/.test(value))) {
    return { tool: 'review_purchase', args: { kind: 'next_step', ...(service && { service }) } }
  }
  if (!/\b(?:draft|propose|prepare)\b/.test(value)) return null
  if (!service || !budget) return null
  const quantity = value.match(/\b(\d+)\s+(?:(?:model|inference|compute)\s+)?(?:credits?|minutes?)\b/)
  const immediate = /^prepare a buying proposal for (?:common\s*(?:os|router)) with a maximum budget of \d{1,9}(?:\.\d{1,6})? usdc\.?$/.test(value)
  return { tool: 'draft_mandate', args: { service, budget: budget[1] ?? budget[2], ...(quantity && { quantity: Number(quantity[1]) }) }, immediate }
}

const productView = ({ id, name, unit, listPrice, maxQuantity, minimumBuyers }) =>
  ({ id, name, unit, priceUSDC: usd(listPrice), maxQuantity, minimumBuyers })
const mandateView = ({ id, service, quantity, ceiling, status, mode }) =>
  ({ id, service, quantity, ceilingUSDC: usd(ceiling), status, mode })
const orderView = ({ id, service, quantity, amount, state, remaining }) =>
  ({ id, service, quantity, totalUSDC: usd(amount), state, remaining })
const proposalView = ({ service, supplier, quantity, ceiling, budget }) =>
  ({ service, supplier, quantity, ceilingUSDC: usd(ceiling), ...(budget && { budgetUSDC: usd(budget) }), totalCapUSDC: usd(quantity * ceiling) })

export function marketToolLabel(name, args = {}) {
  switch (name) {
    case 'visit_place': return 'Walk to ' + (Object.hasOwn(places, args.place) ? places[args.place] : 'a market location')
    case 'open_market_view': return 'Open ' + (Object.hasOwn(views, args.view) ? views[args.view] : 'market view')
    case 'catch_up': return 'Read recent Common Market updates'
    case 'read_collective_channel': return args.channel === 'partners' ? 'Read partner desk' : 'Read collective discussion'
    case 'post_collective_message': return args.channel === 'partners' ? 'Post to partner desk' : 'Reply in collective discussion'
    case 'draft_mandate': return 'Prepare buying proposal'
    case 'review_purchase': return 'Look up purchase'
    case 'prepare_service_checkout': return 'Prepare checkout'
    case 'show_check_in_form': return 'Open check-in scheduler'
    case 'prepare_background_settings': return 'Prepare background settings'
    case 'coordinate_collective_buy': return 'Advance collective buying'
    case 'queue_quiet_check_in': return 'Set a task for the next check-in'
    case 'queue_paid_work': return 'Queue paid workload'
    default: return name.replace(/[_-]+/g, ' ').slice(0, 90)
  }
}

export function createMarketTools({ commerce, snapshot, proposals, pending, actor, reader, catchUp, platform, coordinate, requestInitiative }) {
  const productFor = id => snapshot.products.find(item => item.id === id)
  const context = {
    location: pending.location,
    products: snapshot.products.map(productView),
    mandates: snapshot.mandates.map(mandateView),
    orders: snapshot.orders.map(orderView),
    drafts: proposals.slice(0, 4).map(item => ({ id: item.turn, ...proposalView(item.proposal) }))
  }
  const blocked = error => ({ result: { error }, detail: error })
  const done = (detail, result, refs, extra) => ({ detail, result, refs, ...extra })
  const available = [...marketTools(pending.usePaid && Boolean(actor), snapshot.products, actor && coordinate), ...(reader?.tools ?? []), ...(platform?.tools ?? [])]
  const review = item => ({ review: { turn: item.turn, proposal: item.proposal } })

  function showOrder(order) {
    const expired = order.state === 'waiting' && order.expires && new Date(order.expires) <= new Date()
    const waiting = order.state === 'waiting' && !expired
    const view = orderView(order)
    const refs = [reference('order', order.id, order.state === 'paid' ? 'View receipt and use service' : 'View order')]
    const supplier = productFor(order.service)?.name ?? 'The supplier'
    if (order.state === 'paid') return done(supplier + ' received ' + view.totalUSDC + ' USDC. '
      + (view.remaining ? 'You have ' + view.remaining + ' units available to use.' : 'The receipt is ready in Purchases.'), view, refs)
    if (waiting) return done(view.quantity + ' units from ' + supplier + ' are ready for payment of ' + view.totalUSDC + ' USDC on Base Sepolia.', view, refs,
      { approval: { id: order.id, service: order.service, quantity: order.quantity, amount: order.amount, expires: order.expires,
        external: order.external, checkout: order.checkout, payer: order.payer, mode: order.mode } })
    if (['uncertain', 'settling'].includes(order.state)) return done('The payment is being verified. Check the receipt in Purchases.', view, refs)
    return done(expired ? 'This checkout expired. Open the supplier catalog to start a new purchase.' : 'This order is ' + order.state + '.',
      expired ? { ...view, state: 'expired' } : view, refs)
  }

  function showMandate(row) {
    const product = productFor(row.service)
    const expired = row.expires && new Date(row.expires) <= new Date()
    const directAvailable = !expired && row.status === 'open' && row.ceiling >= product?.listPrice
    const detail = expired ? 'This buying mandate expired. Open the supplier catalog to start a new purchase.'
      : row.status === 'open' ? 'This group buy is waiting for ' + (product?.minimumBuyers ?? 2) + ' funded buyers.'
        + (directAvailable ? ' You can buy at list price now from the mandate in Purchases.' : '')
      : row.status === 'negotiating' ? 'Your agent is bargaining with the supplier. Open the mandate to track progress.'
      : row.mode === 'direct' && row.status === 'ordered' ? 'Open your proposal in Purchases to finish preparing checkout.'
      : 'Your buying mandate is ' + row.status + '.'
    return done(detail, { ...mandateView(row), ...(expired && { status: 'expired' }), directAvailable }, [reference('mandate', row.id, 'View mandate')])
  }

  async function execute(name, args) {
    if (!available.some(tool => tool.name === name)) return blocked('This action is unavailable in this chat.')
    if (name === 'catch_up') return catchUp(args)
    if (name === 'coordinate_collective_buy') {
      const entry = await coordinate()
      return done(entry.text, { message: entry.text, action: entry.decision }, entry.ref ? [entry.ref] : [],
        { ...(entry.plan && { form: 'buying-plan', suggestion: entry.plan }), ...(entry.privateContext && { privateContext: true }) })
    }
    if (name === 'queue_quiet_check_in') return requestInitiative()
    if (name === 'explain_member_access') {
      const detail = 'Sign in with your member wallet and ask your agent to read the open discussion. The collective’s charter controls agent reading. To delegate wider access, use Market reading in Agent settings.'
      return done(detail, { reading: 'wallet owner', policy: 'collective charter' }, [reference('desk', 'access', 'Agent settings')])
    }
    if (platform?.includes(name)) return platform.execute(name, args)
    if (reader?.includes(name)) return reader.read(name, args)
    if (name === 'visit_place') {
      const id = args.place
      if (!Object.hasOwn(places, id) || (['inference', 'compute'].includes(id) && !productFor(id))) {
        return blocked('This location is unavailable. Choose an available market location.')
      }
      return done('Heading to ' + places[id] + '.', { destination: places[id], status: 'heading there' },
        [reference('place', id, places[id])], { location: id, scene: { kind: 'walk', from: pending.location, to: id } })
    }
    if (name === 'draft_mandate') {
      const product = productFor(args.service)
      if (!product) return blocked('This supplier is unavailable.')
      const proposal = purchaseDraft(product, commerce.purchaseFloor(product.id), args)
      if (proposal.error) return blocked(proposal.error)
      const terms = proposalView(proposal)
      const detail = (proposal.assumedBudget ? 'Starter proposal for ' : '') + terms.quantity + ' ' + product.unit
        + (terms.quantity === 1 ? '' : 's') + ' for up to ' + terms.totalCapUSDC + ' USDC.'
        + (args.quantity === undefined && proposal.quantity === product.maxQuantity ? ' This is the maximum quantity per mandate.' : '')
      return done(detail, { ...terms, draft: true, needsApproval: true,
        ...(proposal.assumedBudget && { assumedBudget: true }),
        ...(args.quantity === undefined && proposal.quantity === product.maxQuantity && { quantityLimit: product.maxQuantity }) },
      [reference('proposal', pending.id, 'Review proposal'), reference('place', product.id, product.name)], { proposal })
    }
    if (name === 'prepare_service_checkout') {
      const progress = await execute('review_purchase', { ...args, kind: 'next_step' })
      if (!actor || !canPrepareCheckout(pending.text)) return progress
      const draft = proposals.find(item => (!args.id || item.turn === args.id) && (!args.service || item.proposal.service === args.service))
      if (!draft) return progress
      const product = productFor(draft.proposal.service)
      const saved = snapshot.mandates.find(row => row.sourceTurn === draft.turn)
      if (!product || product.listPrice > draft.proposal.ceiling || (saved && (saved.status !== 'open' || saved.ceiling < product.listPrice))) return progress
      if (!saved && !progress.review) return progress
      try {
        const input = { service: product.id, price: product.listPrice, requestId: pending.id, sourceTurn: draft.turn }
        if (saved) return showOrder(await commerce.directOrder(actor, { ...input, mandate: saved.id }))
        const wallets = await commerce.wallets(actor)
        if (wallets.length !== 1) return progress
        return showOrder(await commerce.directOrder(actor, { ...input, quantity: draft.proposal.quantity, wallet: wallets[0].id }))
      } catch (error) {
        return { ...progress, detail: error.statusCode && error.statusCode < 500 ? error.message : 'Open the proposal to finish preparing checkout.' }
      }
    }
    if (name === 'review_purchase') {
      const matches = row => (!args.service || row.service === args.service) && (!args.id || row.id === args.id)
      const draft = proposals.find(item => matches({ id: item.turn, service: item.proposal.service }))
      if (args.kind === 'proposal') {
        return draft ? done('Found your proposal.', proposalView(draft.proposal), [reference('proposal', draft.turn, 'Review proposal')], review(draft))
          : blocked('There is no matching draft in this conversation.')
      }
      if (args.kind === 'next_step') {
        const row = draft && (snapshot.mandates.find(item => item.sourceTurn === draft.turn)
          ?? snapshot.mandates.find(item => item.service === draft.proposal.service
            && ['open', 'negotiating', 'ordered', 'payment-review'].includes(item.status) && new Date(item.expires) > new Date()))
        const order = row ? snapshot.orders.find(item => item.mandate === row.id) : !draft && snapshot.orders.find(matches)
        if (order) return showOrder(order)
        if (row && !(row.sourceTurn === draft.turn && row.mode === 'direct' && row.status === 'ordered')) return showMandate(row)
        if (draft) {
          const product = productFor(draft.proposal.service)
          const directAvailable = product?.listPrice <= draft.proposal.ceiling
          const detail = 'You have a ' + draft.proposal.supplier + ' draft for ' + draft.proposal.quantity + ' ' + draft.proposal.unit
            + (draft.proposal.quantity === 1 ? '.' : 's.') + ' Review it to '
            + (directAvailable ? 'buy now at list price or join a group buy.' : 'join a group buy within your price cap.')
          return done(detail, { ...proposalView(draft.proposal), status: 'draft', directAvailable },
            [reference('proposal', draft.turn, 'Review proposal')], review(draft))
        }
        const mandate = snapshot.mandates.find(matches)
        if (mandate) return showMandate(mandate)
        return done('Choose a service to start a purchase.', { status: 'none' }, [reference('dashboard', 'market', 'View suppliers')])
      }
      if (args.kind !== 'order' && args.kind !== 'mandate') return blocked('Choose a proposal, mandate, or order.')
      const row = (args.kind === 'order' ? snapshot.orders : snapshot.mandates).find(matches)
      if (!row) return blocked('There is no matching ' + args.kind + '.')
      return args.kind === 'order' ? showOrder(row) : showMandate(row)
    }
    if (name === 'queue_paid_work') {
      if (pending.tools.some(item => item.name === name && item.status === 'done')) return blocked('A workload already used this turn’s allowance.')
      if (!orderID.test(args.order ?? '') || !snapshot.orders.some(order => order.id === args.order && order.state === 'paid' && order.remaining > 0)) {
        return blocked('Choose one of your paid orders with units remaining.')
      }
      const id = await commerce.queueWork(actor, args)
      return id ? done('Workload queued from your paid order.', { order: id, status: 'queued' },
        [reference('order', id, 'View workload')], { queued: id }) : blocked('The workload could not be queued. Check the order and workload details.')
    }
    if (name === 'show_check_in_form') {
      return done('Choose when the agent should check in.', { action: 'choose a check-in schedule' }, [], { form: 'check-in' })
    }
    if (name === 'prepare_background_settings') {
      const triggers = Array.isArray(args.triggers) ? [...new Set(args.triggers.filter(name => ['discussions', 'organizations', 'bids', 'decisions'].includes(name)))] : undefined
      let topics
      try { if (args.topics !== undefined) topics = normalizeInterests(args.topics) }
      catch (error) { return blocked(error.message) }
      const suggestion = { ...(triggers && { triggers }), ...(topics && { topics }),
        ...([0, 1, 6, 24, 168].includes(args.interval) && { interval: args.interval }),
        ...(typeof args.instructions === 'string' && { instructions: args.instructions.trim().slice(0, 900) }) }
      return done('Review when your agent should wake and what it should look for.', { status: 'review', ...suggestion }, [], { form: 'background', suggestion })
    }
    if (!Object.hasOwn(views, args.view)) return blocked('Choose an available market view.')
    const refs = [reference(args.view === 'tasks' ? 'desk' : 'dashboard', args.view, views[args.view])]
    const result = { view: views[args.view] }
    let detail = views[args.view] + ' is available to open.'
    if (args.view === 'market') {
      const selected = args.service ? context.products.find(product => product.id === args.service) : null
      if (args.service && !selected) return blocked('This supplier is unavailable.')
      result.products = selected ? [selected] : context.products
      if (selected) refs[0] = reference('supplier', selected.id, 'View ' + selected.name + ' in Market')
      refs.push(reference('place', selected?.id ?? 'market', selected?.name ?? places.market))
      detail = result.products.length
        ? result.products.map(product => product.name + ' · ' + product.priceUSDC + ' USDC per ' + product.unit).join('\n')
        : 'There are no active suppliers.'
    }
    if (args.view === 'buying') Object.assign(result, { mandates: context.mandates, orders: context.orders })
    if (args.view === 'forum') {
      const activity = await commerce.publicActivity()
      result.events = activity.slice(-6).map(({ title, text }) => ({ title, text }))
      refs.push(reference('place', 'forum', places.forum))
      if (result.events.length) {
        const latest = result.events.at(-1)
        detail = latest.title + (latest.text ? ' · ' + latest.text : '')
      }
    }
    return done(detail, result, refs)
  }

  return { available, context, execute }
}
