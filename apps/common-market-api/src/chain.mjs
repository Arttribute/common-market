import {
  createPublicClient, encodeAbiParameters, getAddress,
  http, keccak256, zeroAddress
} from 'viem'
import { anvil, hederaTestnet } from 'viem/chains'

export const PRICE_TICK = 10n ** 16n
export const phase = { Joining: 1, Bidding: 2, Settled: 3, Expired: 4 }
export const review = { Pending: 0, Approved: 1, Rejected: 2 }

export function rpcAmount(amount, chainId) {
  return chainId === hederaTestnet.id ? amount * 10n ** 10n : amount
}

export function jsonSafe(value) {
  return JSON.parse(JSON.stringify(value, (_, entry) => typeof entry === 'bigint' ? entry.toString() : entry))
}

export function quoteKey(supplier, revision) {
  return keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }], [supplier, revision]))
}

async function loadArtifact() {
  try {
    const { default: artifact } = await import('@common-market/contracts/artifacts/CollectiveMarket.sol/CollectiveMarket.json',
      { with: { type: 'json' } })
    return artifact
  } catch {
    throw new Error('Build the market contract with pnpm build:contracts.')
  }
}

export async function connectChain({ rpcUrl, chainId, artifact }) {
  const chain = { [anvil.id]: anvil, [hederaTestnet.id]: hederaTestnet }[chainId]
  if (!chain) throw new Error('The market API supports Anvil (31337) and Hedera testnet (296).')
  const transport = http(rpcUrl, { timeout: 12000, retryCount: 0 })
  const client = createPublicClient({ chain, transport })
  if (await client.getChainId() !== chain.id) throw new Error('The market RPC is on a different chain.')
  return { chain, client, transport, artifact: artifact ?? await loadArtifact() }
}

export function useMarket(connection, address) {
  const { client, artifact, chain } = connection
  const target = getAddress(address)
  const contract = { address: target, abi: artifact.abi }
  const read = (name, args = [], blockNumber) =>
    client.readContract({ ...contract, functionName: name, args, blockNumber })
  const amount = value => rpcAmount(value, chain.id)
  const roundAmounts = round => ({ ...round, escrowed: amount(round.escrowed), gross: amount(round.gross), fee: amount(round.fee) })
  const supportsFunding = async () => chain.id !== hederaTestnet.id || amount(await read('PRICE_TICK')) === PRICE_TICK

  async function membersAt(roundId, blockNumber) {
    const owners = await read('roundOwners', [roundId], blockNumber)
    const members = await Promise.all(owners.map(async owner => {
      const mandate = await read('getMandate', [roundId, owner], blockNumber)
      return { owner, ...mandate, deposit: amount(mandate.deposit) }
    }))
    return members.filter(member => member.packs > 0)
  }

  async function currentMembership() {
    const block = await client.getBlock({ blockTag: 'latest' })
    const id = await read('latestRound', [], block.number)
    if (!id) return null
    const [round, members] = await Promise.all([read('getRound', [id], block.number), membersAt(id, block.number)])
    return { ...roundAmounts(round), id, block: block.number, timestamp: block.timestamp, members }
  }

  async function snapshot(roundId) {
    const block = await client.getBlock({ blockTag: 'latest' })
    const at = (name, args) => read(name, args, block.number)
    const [round, members, quotes, feeBps, bargainingAccount] = await Promise.all([
      at('getRound', [roundId]), membersAt(roundId, block.number), at('roundQuotes', [roundId]),
      at('feeBps', []), at('bargainingAccount', [])
    ])
    const [offers, brokerageBalance] = await Promise.all([
      Promise.all(quotes.map(async id => {
        const quote = await at('getQuote', [roundId, id])
        return { id, ...quote, supplierActive: await at('suppliers', [quote.supplier]) }
      })),
      at('withdrawable', [bargainingAccount])
    ])
    return {
      ...roundAmounts(round),
      id: roundId,
      block: block.number,
      timestamp: block.timestamp,
      feeBps,
      brokerageBalance: amount(brokerageBalance),
      members,
      offers: offers.filter(offer => offer.supplier !== zeroAddress)
    }
  }

  return { address: target, read, snapshot, currentMembership, supportsFunding }
}
