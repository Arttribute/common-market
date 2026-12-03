import { readFileSync } from 'node:fs'
import {
  createPublicClient, encodeAbiParameters, getAddress,
  http, keccak256, zeroAddress
} from 'viem'
import { anvil, hederaTestnet } from 'viem/chains'

export const PRICE_TICK = 10n ** 16n
export const phase = { Joining: 1, Bidding: 2, Settled: 3, Expired: 4 }
export const review = { Pending: 0, Approved: 1, Rejected: 2 }

export function jsonSafe(value) {
  return JSON.parse(JSON.stringify(value, (_, entry) => typeof entry === 'bigint' ? entry.toString() : entry))
}

export function quoteKey(supplier, revision) {
  return keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }], [supplier, revision]))
}

export function loadArtifact() {
  try {
    const url = 'out/CollectiveMarket.sol/CollectiveMarket.json'
    return JSON.parse(readFileSync(url, 'utf8'))
  } catch {
    throw new Error('Build the market contract with pnpm build.')
  }
}

export async function connectChain({ rpcUrl, chainId, artifact = loadArtifact() }) {
  const chain = { [anvil.id]: anvil, [hederaTestnet.id]: hederaTestnet }[chainId]
  if (!chain) throw new Error('The market API supports Anvil (31337) and Hedera testnet (296).')
  const transport = http(rpcUrl, { timeout: 12000, retryCount: 0 })
  const client = createPublicClient({ chain, transport })
  if (await client.getChainId() !== chain.id) throw new Error('The market RPC is on a different chain.')
  return { chain, client, transport, artifact }
}

export function useMarket(connection, address) {
  const { client, artifact } = connection
  const target = getAddress(address)
  const contract = { address: target, abi: artifact.abi }
  const read = (name, args = [], blockNumber) =>
    client.readContract({ ...contract, functionName: name, args, blockNumber })

  async function snapshot(roundId) {
    const block = await client.getBlock({ blockTag: 'latest' })
    const at = (name, args) => read(name, args, block.number)
    const [round, owners, quotes, feeBps, bargainingAccount] = await Promise.all([
      at('getRound', [roundId]), at('roundOwners', [roundId]), at('roundQuotes', [roundId]),
      at('feeBps', []), at('bargainingAccount', [])
    ])
    const [members, offers, brokerageBalance] = await Promise.all([
      Promise.all(owners.map(async owner => ({
        owner,
        ...await at('getMandate', [roundId, owner])
      }))),
      Promise.all(quotes.map(async id => {
        const quote = await at('getQuote', [roundId, id])
        return { id, ...quote, supplierActive: await at('suppliers', [quote.supplier]) }
      })),
      at('withdrawable', [bargainingAccount])
    ])
    return {
      ...round,
      id: roundId,
      block: block.number,
      timestamp: block.timestamp,
      feeBps,
      brokerageBalance,
      members: members.filter(member => member.packs > 0),
      offers: offers.filter(offer => offer.supplier !== zeroAddress)
    }
  }

  return { address: target, read, snapshot }
}
