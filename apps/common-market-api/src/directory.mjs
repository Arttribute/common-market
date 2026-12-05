import { createPublicClient, getAddress, http, isAddressEqual, zeroAddress } from 'viem'
import { mainnet, sepolia } from 'viem/chains'
import { normalize, toCoinType } from 'viem/ens'

export function createDirectory(env) {
  const names = new Map(Object.entries(JSON.parse(env.SUPPLIER_ENS_NAMES || '{}')).map(([wallet, name]) => [
    getAddress(wallet), normalize(name)
  ]))
  if (names.size && !env.ENS_RPC_URL) throw new Error('Set ENS_RPC_URL for the supplier directory.')
  if (!env.ENS_RPC_URL) return null

  const ensChain = { [mainnet.id]: mainnet, [sepolia.id]: sepolia }[Number(env.ENS_CHAIN_ID || 11155111)]
  if (!ensChain) throw new Error('ENS_CHAIN_ID must be 1 or 11155111.')
  const client = createPublicClient({
    chain: ensChain,
    transport: http(env.ENS_RPC_URL, { timeout: 10000, retryCount: 0 }),
    ccipRead: false
  })
  const universalResolverAddress = env.ENS_UNIVERSAL_RESOLVER
    ? getAddress(env.ENS_UNIVERSAL_RESOLVER)
    : undefined

  async function lookup(name, settlementChainId) {
    const normalized = normalize(name)
    if (!normalized.endsWith('.eth')) throw new Error('Use a .eth name for an agent.')
    const args = { name: normalized, universalResolverAddress, strict: true }
    if (await client.getChainId() !== ensChain.id) throw new Error('ENS RPC points to a different network.')
    const [wallet, endpoint, context] = await Promise.all([
      client.getEnsAddress({ ...args, coinType: toCoinType(settlementChainId) }),
      client.getEnsText({ ...args, key: 'agent-endpoint[a2a]' }),
      client.getEnsText({ ...args, key: 'agent-context' })
    ])
    const receivingWallet = wallet && wallet !== zeroAddress ? getAddress(wallet) : null
    let a2a = null
    if (endpoint) {
      try {
        const url = new URL(endpoint)
        if (url.protocol === 'https:' && !url.username && !url.password) a2a = url.href
      } catch {
        // A malformed record remains unresolved.
      }
    }
    return { name: normalized, ensChainId: ensChain.id, wallet: receivingWallet, endpoint: a2a, context: context?.slice(0, 400) ?? null }
  }

  async function verifySupplier(wallet, settlementChainId) {
    const expected = getAddress(wallet)
    const name = names.get(expected)
    if (!name) return null
    const record = await lookup(name, settlementChainId)
    return {
      ...record,
      verified: Boolean(record.wallet && isAddressEqual(expected, record.wallet) && record.endpoint)
    }
  }

  return { lookup, verifySupplier, names: [...new Set(names.values())] }
}
