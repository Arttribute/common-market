import { isCollectiveId } from './communities.mjs'

const roundName = { inference: 'Model credits', compute: 'Compute minutes' }
const stages = { admission: 'Pooling demand', quote: 'Waiting for supplier', counter: 'Reviewing the offer', response: 'Counteroffer sent',
  decide: 'Buyers checking terms', orders: 'Preparing orders', pay: 'Checking payments', finished: 'Complete' }
const publicLine = ({ id, role, title, text, from, to, product, createdAt }) => ({ id, role, title, text, from, to, product, at: createdAt })

export function createBargainSessions({ store, group, catalog }) {
  async function list({ area, collective, wallet }) {
    if (collective && !isCollectiveId(collective)) return []
    const viewer = wallet?.toLowerCase()
    const members = viewer ? await store.memberships.find({ wallet: viewer, kind: 'person', status: 'active' }, { communityId: 1 }).lean() : []
    const rooms = await store.communities.find({ group, ...(area && { area }), ...(collective && { _id: group + ':' + collective }),
      $or: [{ visibility: 'public' }, ...(viewer ? [{ owner: viewer }, { _id: { $in: members.map(item => item.communityId) } }] : [])] },
    { title: 1, area: 1, visibility: 1 }).lean()
    const names = new Map(rooms.map(room => [room._id, room]))
    const scope = [...names.keys(), ...(!collective ? [null] : [])]
    if (!scope.length) return []
    const rounds = await store.commerceRounds.find({ group, communityId: { $in: scope }, 'events.0': { $exists: true } })
      .sort({ updatedAt: -1 }).limit(12).lean()
    const ids = rounds.map(round => round._id)
    const [orders, proofs] = ids.length ? await Promise.all([
      store.commerceOrders.find({ group, round: { $in: ids } }, { round: 1, state: 1, transaction: 1, quantity: 1, amount: 1 }).lean(),
      store.auditRecords ? store.auditRecords.find({ group, round: { $in: ids }, sequence: { $gt: 0 } }, { round: 1, sequence: 1, topic: 1 }).sort({ sequence: -1 }).limit(60).lean() : []
    ]) : [[], []]
    const prices = new Map(catalog().map(product => [product.id, product.listPrice]))
    return rounds.map(round => {
      const room = names.get(round.communityId)
      const allocations = orders.filter(order => order.round === round._id && order.state !== 'cancelled')
      const paid = allocations.filter(order => order.state === 'paid')
      const proof = proofs.find(record => record.round === round._id)
      const complete = allocations.length > 0 && paid.length === allocations.length
      return { id: round._id, collective: round.communityId?.split(':').at(-1) ?? null, area: room?.area ?? null, visibility: room?.visibility ?? 'public',
        title: room?.title ?? roundName[round.product] ?? 'Group buy', service: round.product,
        stage: complete ? 'Paid' : stages[round.step] ?? 'Bargaining', finished: Boolean(round.finished || complete),
        updatedAt: round.updatedAt, quantity: round.quantity, buyers: round.members?.length ?? 0, orders: allocations.length,
        listPrice: prices.get(round.product) ?? null, price: round.price ?? null, initialPrice: round.initialPrice ?? null,
        lines: round.events.map(publicLine), receipts: paid.map(({ transaction, quantity, amount }) => ({ transaction, quantity, amount })),
        audit: proof ? { topic: proof.topic, sequence: proof.sequence } : null }
    })
  }
  return { list }
}
