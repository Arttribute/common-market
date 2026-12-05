import { decodeEventLog, getAddress, isAddress, isAddressEqual, zeroAddress } from 'viem'
import { rpcAmount, useMarket } from './chain.mjs'

const eventAmounts = new Set(['deposit', 'refund', 'gross', 'fee', 'paid', 'amount'])

export function validAddress(value) {
  return typeof value === 'string' && isAddress(value)
}

export function createMarkets({ store, connection, group }) {
  const key = address => group + ':' + address.toLowerCase()
  const binding = entry => useMarket(connection, entry.address)
  const events = connection.artifact.abi.filter(fragment => fragment.type === 'event')

  function eventFromLog(log, timestamp) {
    const decoded = log.eventName ? log : decodeEventLog({ abi: events, data: log.data, topics: log.topics, strict: true })
    const data = Object.fromEntries(Object.entries(decoded.args).map(([name, value]) =>
      [name, eventAmounts.has(name) ? rpcAmount(value, connection.chain.id) : value]))
    return { name: decoded.eventName, data, index: log.logIndex,
      block: log.blockNumber, hash: log.transactionHash, timestamp }
  }

  async function register({ address, title, pack, deployedBlock, listed = true }) {
    const market = useMarket(connection, getAddress(address))
    const chainBlock = await connection.client.getBlockNumber()
    const from = deployedBlock === undefined ? (chainBlock > 2000n ? chainBlock - 2000n : 0n) : BigInt(deployedBlock)
    if (from > chainBlock) throw new Error('Deployment block is ahead of the chain.')
    await market.read('registrar')
    return store.markets.findOneAndUpdate(
      { _id: key(market.address) },
      { $set: { group, address: market.address, title, pack, deployedBlock: from.toString() }, $setOnInsert: { listed } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    ).lean()
  }

  async function get(address) {
    return store.markets.findOne({ _id: key(address) }).lean()
  }

  async function describe(entry, wallet) {
    const market = binding(entry)
    const [roundId, registrar, coordinator, treasurer, bargainingAccount, supportsFunding] = await Promise.all([
      market.read('latestRound'), market.read('registrar'), market.read('coordinator'),
      market.read('treasurer'), market.read('bargainingAccount'), market.supportsFunding()
    ])
    const round = roundId ? await market.snapshot(roundId) : null
    let account = null
    if (wallet) {
      const [credential, supplier, withdrawable, previous] = await Promise.all([
        market.read('credentials', [wallet]),
        market.read('suppliers', [wallet]),
        market.read('withdrawable', [wallet]),
        round?.previousSettlement ? market.read('getMandate', [round.previousSettlement, wallet]) : null
      ])
      account = {
        wallet, admitted: credential[1], supplier, withdrawable: rpcAmount(withdrawable, connection.chain.id),
        mandate: round?.members.find(member => isAddressEqual(member.owner, wallet)) ?? null,
        canVote: Boolean(previous?.allocatedPacks),
        lastAllocation: round?.phase === 3
          ? round.members.find(member => isAddressEqual(member.owner, wallet))?.allocatedPacks ?? 0
          : previous?.allocatedPacks ?? 0
      }
    }
    return {
      address: entry.address, title: entry.title, pack: entry.pack,
      registrar, coordinator, treasurer, bargainingAccount, supportsFunding,
      feeBps: round?.feeBps ?? await market.read('feeBps'),
      brokerageBalance: round?.brokerageBalance ?? 0n,
      round,
      account
    }
  }

  async function list() {
    return store.markets.find({ group, listed: { $ne: false } }, { _id: 0, title: 1, address: 1, pack: 1, createdAt: 1 })
      .sort({ createdAt: 1 }).limit(20).lean()
  }

  async function isAdmitted(wallet) {
    const entries = await list()
    for (let i = 0; i < entries.length; i += 4) {
      const credentials = await Promise.all(entries.slice(i, i + 4).map(entry => binding(entry).read('credentials', [wallet])))
      if (credentials.some(credential => credential[1])) return true
    }
    return false
  }

  async function affiliations(wallet) {
    const entries = await list()
    if (!entries.length) return []
    const { number, timestamp } = await connection.client.getBlock({ blockTag: 'latest' })
    async function membership(entry) {
      const market = binding(entry)
      const latest = await market.read('latestRound', [], number)
      if (!latest) return null
      const mandate = await market.read('getMandate', [latest, wallet], number)
      if (mandate.deposit > 0n) {
        const round = await market.read('getRound', [latest], number)
        const delegated = mandate.delegate !== zeroAddress && [1, 2].includes(round.phase) && round.deadline > timestamp
        return { address: entry.address, status: 'funded', delegated }
      }
      if (mandate.allocatedPacks > 0) return { address: entry.address, status: 'settled', delegated: false }
      const settled = await market.read('latestSettlement', [], number)
      if (!settled || settled === latest) return null
      const prior = await market.read('getMandate', [settled, wallet], number)
      return prior.allocatedPacks > 0 ? { address: entry.address, status: 'settled', delegated: false } : null
    }

    const memberships = []
    for (let i = 0; i < entries.length; i += 4) {
      memberships.push(...await Promise.all(entries.slice(i, i + 4).map(membership)))
    }
    return memberships.filter(Boolean)
  }

  async function recentEvents(entry, limit = 100) {
    const market = binding(entry)
    if (connection.chain.id === 296) {
      const url = new URL('https://testnet.mirrornode.hedera.com/api/v1/contracts/' + market.address + '/results/logs')
      url.search = 'limit=' + limit + '&order=desc'
      const response = await fetch(url, { signal: AbortSignal.timeout(8500) })
      if (!response.ok) throw new Error('The Hedera mirror returned HTTP ' + response.status + '.')
      const result = await response.json()
      return result.logs.map(log => eventFromLog({ ...log, logIndex: log.index, blockNumber: log.block_number,
        transactionHash: log.transaction_hash }, log.timestamp))
    }
    const logs = await connection.client.getLogs({
      address: market.address, events, fromBlock: BigInt(entry.deployedBlock), strict: true
    })
    return logs.slice(-limit).reverse().map(log => eventFromLog(log))
  }

  async function recentTransactions(entry, limit) {
    return store.transactions.find({ marketId: entry._id }, { events: 1 }).sort({ createdAt: -1 }).limit(limit).lean()
  }

  async function timeline(entry) {
    const [indexed, receipts, recordings] = await Promise.all([
      recentEvents(entry).catch(() => null), recentTransactions(entry, 40),
      store.reports.find({ marketId: entry._id }, { kind: 1, round: 1, report: 1, createdAt: 1 })
        .sort({ createdAt: -1, _id: -1 }).limit(24).lean()
    ])
    const indexedHashes = new Set((indexed ?? []).map(log => log.hash.toLowerCase()))
    const logs = [...(indexed ?? []), ...receipts.flatMap(receipt => receipt.events)
      .filter(log => !indexedHashes.has(log.hash.toLowerCase()))]
      .sort((a, b) => Number(b.block) - Number(a.block) || b.index - a.index).slice(0, 100)
    return { logs, recordings, indexingAvailable: Boolean(indexed) }
  }

  async function revision(entry) {
    const [[latest], [receipt]] = await Promise.all([recentEvents(entry, 1), recentTransactions(entry, 1)])
    return { indexed: latest ? latest.hash + ':' + latest.index : null, received: receipt?._id ?? null }
  }

  return { register, get, list, binding, describe, timeline, affiliations, isAdmitted, eventFromLog, revision }
}
