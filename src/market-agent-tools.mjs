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

function marketTools(usePaid, products) {
  const quantity = { type: 'integer', minimum: 1, maximum: Math.max(1, ...products.map(item => item.maxQuantity)),
    description: 'Only supply a quantity if the owner explicitly named that exact number. Omit this field whenever the owner delegates quantity or asks how many they can afford.' }
  return [
    marketTool('visit_place', 'Move your avatar to a real market location. Use for requests to walk, go to, or visit, including informal place names and spelling mistakes.',
      { place: enumOf(Object.keys(places)) }, ['place']),
    marketTool('open_market_view', 'Link the user to a view and read its relevant live information. Use market for supplier prices, or forum for what bargaining and supplier agents actually said.',
      { view: enumOf(Object.keys(views)), service: enumOf(['inference', 'compute']) }, ['view']),
    marketTool('draft_mandate', 'Prepare a buying mandate draft for human review. Pass the owner’s total budget in USDC when given. Otherwise a small starter draft is available. Omit quantity when the owner lets you choose. Only pass maxUnitPrice if the owner gave a separate per-unit cap.',
      { service: enumOf(['inference', 'compute']), budget: money, quantity, maxUnitPrice: money, instruction: string }, ['service']),
    marketTool('review_purchase', 'Open a recorded draft, saved mandate, or order for the owner. Omit the ID for the latest matching item. Use this when asked to show a previous proposal, approval, mandate, or receipt.',
      { kind: enumOf(['proposal', 'mandate', 'order']), id: string, service: enumOf(['inference', 'compute']) }, ['kind']),
    marketTool('show_check_in_form', 'Show the real schedule picker. Use when the owner wants your agent to check in on this collective automatically.',
      {}, []),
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
  if (!/\b(?:walk|move|go|head)\s+(?:over\s+)?(?:to|towards)\b/.test(value) ||
    /\b(?:don['’]t|do not|instead of|never)\s+(?:walk|move|go|head)\b/.test(value)) return null
  if (/\bcommon\s*router\b/.test(value)) return 'inference'
  if (/\bcommon\s*os\b/.test(value)) return 'compute'
  if (/\b(?:supplier|market|bazaar)\b/.test(value)) return 'market'
  if (/\b(?:escrow|vault)\b/.test(value)) return 'vault'
  if (/\bforum\b/.test(value)) return 'forum'
  if (/\b(?:collective|collectives)\b/.test(value)) return 'collectives'
  if (/\bhome\b/.test(value)) return 'home'
  return null
}

export function marketCommand(text, drafts) {
  const place = explicitWalk(text)
  if (place) return { tool: 'visit_place', args: { place } }
  const value = text.toLowerCase()
  if (drafts.length && /\b(?:where|show|open|view|review)\b.*\b(?:proposal|draft)\b/.test(value)) {
    return { tool: 'review_purchase', args: { kind: 'proposal' } }
  }
  if (!/\b(?:draft|propose|prepare)\b/.test(value)) return null
  const service = /\b(?:common\s*router|inference|model credits)\b/.test(value) ? 'inference'
    : /\b(?:common\s*os|compute minutes)\b/.test(value) ? 'compute' : null
  const budget = value.match(/\b(\d+(?:\.\d{1,6})?)\s*(?:usdc|usd|dollars?)\b|\$(\d+(?:\.\d{1,6})?)/)
  if (!service || !budget) return null
  const quantity = value.match(/\b(\d+)\s+(?:(?:model|inference|compute)\s+)?(?:credits?|minutes?)\b/)
  return { tool: 'draft_mandate', args: { service, budget: budget[1] ?? budget[2], ...(quantity && { quantity: Number(quantity[1]) }) } }
}

const productView = ({ id, name, unit, listPrice, maxQuantity }) =>
  ({ id, name, unit, priceUSDC: usd(listPrice), maxQuantity })
const mandateView = ({ id, service, quantity, ceiling, status }) =>
  ({ id, service, quantity, ceilingUSDC: usd(ceiling), status })
const orderView = ({ id, service, quantity, amount, state, remaining }) =>
  ({ id, service, quantity, totalUSDC: usd(amount), state, remaining })
const proposalView = ({ service, supplier, quantity, ceiling, budget }) =>
  ({ service, supplier, quantity, ceilingUSDC: usd(ceiling), ...(budget && { budgetUSDC: usd(budget) }), totalCapUSDC: usd(quantity * ceiling) })

export function marketToolLabel(name, args = {}) {
  switch (name) {
    case 'visit_place': return 'Walk to ' + (Object.hasOwn(places, args.place) ? places[args.place] : 'a market location')
    case 'open_market_view': return 'Open ' + (Object.hasOwn(views, args.view) ? views[args.view] : 'market view')
    case 'draft_mandate': return 'Prepare buying proposal'
    case 'review_purchase': return 'Look up purchase'
    case 'show_check_in_form': return 'Open check-in scheduler'
    case 'queue_paid_work': return 'Queue paid workload'
    default: return name.replace(/[_-]+/g, ' ').slice(0, 90)
  }
}

export function createMarketTools({ commerce, snapshot, proposals, pending, actor, reader }) {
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
  const available = [...marketTools(pending.usePaid && Boolean(actor), snapshot.products), ...(reader?.tools ?? [])]

  async function execute(name, args) {
    if (!available.some(tool => tool.name === name)) return blocked('This action is unavailable in this chat.')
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
    if (name === 'review_purchase') {
      const matches = row => (!args.service || row.service === args.service) && (!args.id || row.id === args.id)
      if (args.kind === 'proposal') {
        const item = proposals.find(item => matches({ id: item.turn, service: item.proposal.service }))
        return item ? done('Found your proposal.', proposalView(item.proposal), [reference('proposal', item.turn, 'Review proposal')])
          : blocked('There is no matching draft in this conversation.')
      }
      const isOrder = args.kind === 'order'
      if (!isOrder && args.kind !== 'mandate') return blocked('Choose a proposal, mandate, or order.')
      const row = (isOrder ? snapshot.orders : snapshot.mandates).find(matches)
      if (!row) return blocked('There is no matching ' + args.kind + '.')
      const approval = isOrder && row.state === 'waiting' && !row.external ? {
        id: row.id, service: row.service, quantity: row.quantity, amount: row.amount, expires: row.expires
      } : null
      return done(approval ? 'This order is ready for your approval.' : isOrder ? 'Found your order.' : 'Found your mandate.',
        isOrder ? orderView(row) : mandateView(row), [reference(args.kind, row.id, isOrder ? 'View order' : 'View mandate')],
        approval && { approval })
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
