import { randomUUID, createHash } from 'node:crypto'
import { areaFor } from '@common-market/core/areas.js'
import { isCollectiveId } from './communities.mjs'
import { withMarketLock } from './automation.mjs'

const day = 86400000
const textUSDC = amount => (amount / 1e6).toLocaleString('en-US', { maximumFractionDigits: 6 }) + ' USDC'
const actionId = (...fields) => createHash('sha256').update(JSON.stringify(fields)).digest('hex')
export const buyingRef = (buy, label = 'Open buying activity') => ({ kind: 'bargain', id: buy.collective,
  proposal: buy.id, service: buy.service, area: buy.area, label })

export function buyingProgress(buy) {
  switch (buy.phase) {
    case 'voting': return 'Members are voting on whether to bargain for ' + buy.supplier + ' ' + buy.unit + 's.'
    case 'negotiating': return 'The buyers and ' + buy.supplier + ' are negotiating.'
    case 'payment': return buy.supplier + ' has agreed terms and orders are ready for payment.'
    case 'settled': return 'The collective has paid for ' + buy.supplier + ' ' + buy.unit + 's.'
    default: return buy.buyers + ' of ' + buy.minimumBuyers + ' buyers committed for ' + buy.supplier + ' ' + buy.unit + 's.'
  }
}

export function createCollectiveBargaining({ group, store, decisions, communities, commerce, neighborhood, fail }) {
  async function activity({ wallet, owner, area, collective, service } = {}) {
    const local = areaFor(area)?.id ?? await neighborhood.homeDistrict(wallet, owner)
    const nearby = await decisions.activity({ wallet, area: local, collective, service })
    if (nearby.length || collective || !local) return nearby
    return decisions.activity({ wallet, service })
  }

  async function prepare(actor, input, previous, wallet) {
    if (input === undefined) return previous ?? null
    if (input === null) return null
    const product = commerce.catalog().find(item => item.id === input?.service)
    if (!product) fail('Choose a listed service for your agent to buy.', 400)
    if (!wallet) fail('Sign in with your membership wallet to delegate this buy.', 403)
    const quantity = input.quantity
    const ceiling = input.ceiling
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > product.maxQuantity || !Number.isInteger(ceiling)
      || ceiling < commerce.purchaseFloor(product.id) || ceiling > product.listPrice) fail('Choose a quantity and a valid per-unit price cap for ' + product.name + '.', 400)
    const walletId = input.wallet
    if (!(await commerce.wallets(actor)).some(item => item.id === walletId)) fail('Choose a Base Sepolia wallet for this agent.', 400)
    const collective = input.collective || null
    if (collective && (!isCollectiveId(collective) || !(await decisions.memberRooms(wallet)).some(room => room._id === group + ':' + collective && room.agentWrites !== false))) {
      fail('Choose a collective whose current charter you accepted and that allows agent actions.', 403)
    }
    if (input.start && !collective) fail('Choose a collective if you want your agent to open a buy there.', 400)
    const plan = { service: product.id, quantity, ceiling, wallet: walletId, collective, start: input.start === true,
      automatic: input.automatic === true, instruction: typeof input.instruction === 'string' ? input.instruction.trim().slice(0, 600) : '' }
    if (!previous) return { ...plan, id: randomUUID() }
    const same = Object.entries(plan).every(([key, value]) => previous[key] === value)
    if (same && input.restart !== true) return previous
    const mandate = await store.commerceMandates.findOne({ group, owner: actor.id, product: previous.service, sourceTurn: previous.id }).lean()
    if (mandate && ['open', 'negotiating', 'ordered', 'payment-review'].includes(mandate.status) && mandate.expires > new Date()) {
      fail('Finish or withdraw the existing commitment in Purchases before changing its buying plan.', 409)
    }
    if ((mandate || previous.service !== plan.service) && input.restart !== true) fail('Choose to authorize a new purchase before changing this plan.', 409)
    return { ...plan, id: input.restart === true ? randomUUID() : previous.id }
  }

  async function progress(actor, wallet, plan, area, agentName) {
    const product = commerce.catalog().find(item => item.id === plan.service)
    if (!product) return note('unavailable', 'The service on this buying plan is currently unavailable.')
    const committed = await store.commerceMandates.findOne({ group, owner: actor.id, product: plan.service, sourceTurn: plan.id }).lean()
    if (committed) {
      const order = await store.commerceOrders.findOne({ group, owner: actor.id, mandate: committed._id }, { state: 1, transaction: 1, amount: 1 }).lean()
      if (order?.state === 'paid') return note('paid:' + order._id, 'Bought ' + committed.quantity + ' ' + product.unit + 's for ' + textUSDC(order.amount) + '.',
        { kind: 'order', id: order._id, label: 'Open receipt' }, 'purchased', { transaction: order.transaction })
      if (order?.state === 'waiting' && committed.expires > new Date()) return note('order:' + order._id,
        plan.automatic && committed.status !== 'payment-review' ? 'The negotiated order is queued for payment.' : 'The negotiated order is ready for your payment approval.',
        { kind: 'order', id: order._id, label: 'Review order' }, 'payment')
      const active = ['open', 'negotiating', 'ordered', 'payment-review'].includes(committed.status) && committed.expires > new Date()
      return note(committed._id + ':' + committed.status + ':' + active, active ? 'Your agent’s ' + product.name + ' commitment is ' +
        (committed.status === 'open' ? 'waiting for funded buyers.' : 'in the bargaining round.')
        : 'This buying plan ended. Review its purchase record before authorizing another.',
      { kind: 'mandate', id: committed._id, label: 'Open commitment' }, 'commitment')
    }
    if (!wallet) return note('wallet', 'Renew wallet access to continue this buying plan.', { kind: 'desk', id: 'tasks', label: 'Renew background access' })
    const visible = await activity({ wallet, owner: actor.id, area, collective: plan.collective, service: plan.service })
    const buy = visible.find(item => item.member && item.allowsAgent && ['voting', 'committing'].includes(item.phase))
    const author = { name: agentName }
    if (!buy) {
      const nearby = visible.find(item => ['voting', 'committing'].includes(item.phase))
      if (nearby) return note('join:' + nearby.id + ':' + nearby.member, nearby.member
        ? 'The collective’s charter requires human approval for its buying actions.'
        : nearby.title + ' is buying ' + product.unit + 's. Review its charter to let your agent participate.', buyingRef(nearby, 'Review collective'))
      if (visible.some(item => ['negotiating', 'payment'].includes(item.phase))) return note('round-running', 'A buying round is in progress. I’ll watch for the next opening.')
      if (!plan.start) return note('watching', 'I’m watching for an open ' + product.name + ' collective buy.')
      const current = await decisions.openPurchase(plan.collective, wallet, product, author)
      if (!current.started) return note('existing:' + current.proposal.id, 'This collective has a recent buying proposal. I’ll keep watching it.',
        buyingRef({ collective: plan.collective, id: current.proposal.id }), 'notified')
      return note('started:' + current.proposal.id, 'Opened a collective vote to buy ' + product.unit + 's from ' + product.name + '.',
        buyingRef({ collective: plan.collective, id: current.proposal.id }), 'started')
    }
    if (buy.phase === 'voting') {
      if (buy.yourVote) return note('vote:' + buy.id, 'Your vote is recorded. I’ll watch for the members’ decision.', buyingRef(buy), 'voted')
      await decisions.vote(buy.collective, wallet, buy.id, 'approve', author)
      return note('vote:' + buy.id, 'Voted to bargain for ' + product.name + ' in ' + buy.title + '.', buyingRef(buy), 'voted')
    }
    const pool = await decisions.buying(wallet, buy.id, product.id)
    const mandate = await commerce.mandate(actor, { ...plan, sourceTurn: plan.id }, pool, { requireFunds: true })
    return note(mandate.id + ':open:true', 'Joined ' + buy.title + ' for ' + plan.quantity + ' ' + product.unit + 's with a total cap of ' +
      textUSDC(plan.quantity * plan.ceiling) + '.', { kind: 'mandate', id: mandate.id, label: 'Open commitment' }, 'commitment')
  }

  async function startDiscussion(wallet, area, collective, agentName) {
    if (!wallet) return null
    const rooms = (await decisions.memberRooms(wallet.toLowerCase())).filter(room => room.agentWrites !== false &&
      (!collective || room._id === group + ':' + collective))
    const room = rooms.find(item => item.area === area) ?? rooms[0]
    const product = commerce.catalog().find(item => room?.title.toLowerCase().includes(item.id)) ?? commerce.catalog()[0]
    if (!room || !product) return null
    const roomId = room._id.split(':').at(-1)
    return withMarketLock(store, 'collective-check-in:' + room._id, 'A collective check-in is in progress.', async () => {
      if (await store.messages.exists({ communityId: room._id, channel: 'discussion', createdAt: { $gte: new Date(Date.now() - day) } })) return null
      const text = product.name + ' currently lists ' + product.unit + 's at ' + textUSDC(product.listPrice) + ' each. Does anyone need a batch this week? Share your intended quantity or timing so we can decide whether to bargain together.'
      await communities.post(roomId, wallet, 'discussion', text, undefined, undefined,
        actionId(group, roomId, Math.floor(Date.now() / day)), { agentName })
      return note('check-in:' + roomId + ':' + Math.floor(Date.now() / day), 'Started a buying discussion in ' + room.title + '.',
        { kind: 'discussion', id: roomId, label: 'Open discussion', area: room.area }, 'started')
    })
  }

  async function contribute(wallet, buy, agentName) {
    if (!buy.member || !buy.allowsAgent || !['voting', 'committing'].includes(buy.phase)) return null
    const id = actionId(group, buy.id, wallet.toLowerCase(), 'buying-discussion')
    const message = buy.phase === 'voting'
      ? 'If you expect to buy ' + buy.unit + 's, please review the open vote. Sharing your intended timing will help the group decide whether to bargain now.'
      : 'This buy is open for commitments. Add your quantity and price cap if you want your agent to negotiate with the group.'
    await communities.post(buy.collective, wallet, 'discussion', message, undefined, undefined, id, { agentName })
    return note('contributed:' + buy.id, 'Posted a practical next step in ' + buy.title + '.',
      { kind: 'discussion', id: buy.collective, label: 'Open discussion', area: buy.area }, 'replied')
  }

  return { activity, prepare, progress, startDiscussion, contribute }
}

function note(key, text, ref, decision = 'notified', fields = {}) {
  return { key, decision, text, ...(ref && { ref }), ...fields }
}
