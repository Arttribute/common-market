import { createHash } from 'node:crypto'
import { createPublicClient, decodeFunctionData, decodeFunctionResult, encodeAbiParameters, encodeFunctionData, encodeFunctionResult,
  encodePacked, getAddress, http, isAddress, isAddressEqual, isHex, keccak256, namehash, parseAbi, serializeSignature, toHex, zeroAddress } from 'viem'
import { normalize, packetToBytes, toCoinType } from 'viem/ens'
import { privateKeyToAccount, sign } from 'viem/accounts'
import { baseSepolia, sepolia } from 'viem/chains'
import { baseSepoliaUSDC } from './checkout.mjs'

const resolverAbi = parseAbi([
  'function addr(bytes32 node) view returns (address)',
  'function addr(bytes32 node, uint256 coinType) view returns (bytes)',
  'function text(bytes32 node, string key) view returns (string)',
  'function data(bytes32 node, string key) view returns (bytes)'
])
const serviceAbi = parseAbi(['function resolve(bytes name, bytes data) view returns (bytes result, uint64 expires, bytes sig)'])
const universalAbi = parseAbi(['function resolve(bytes name, bytes data) view returns (bytes, address)'])
const labels = { inference: 'commonrouter', compute: 'common-os' }

export function interopAddress(chainId, address = null) {
  let reference = BigInt(chainId).toString(16)
  if (reference.length % 2) reference = '0' + reference
  const length = byteCount => byteCount.toString(16).padStart(2, '0')
  return '0x0001' + '0000' + length(reference.length / 2) + reference
    + (address ? length(20) + address.slice(2).toLowerCase() : length(0))
}

export function decodeDnsName(hex) {
  const bytes = Buffer.from(hex.slice(2), 'hex')
  const labels = []
  for (let offset = 0; offset < bytes.length;) {
    const size = bytes[offset++]
    if (!size && offset === bytes.length) return normalize(labels.join('.'))
    if (!size || size > 63 || offset + size >= bytes.length) break
    labels.push(bytes.subarray(offset, offset + size).toString('utf8'))
    offset += size
  }
  throw new Error('Invalid DNS name.')
}

export function createEns({ env, catalog = () => [], lookupBargainer = () => null }) {
  const parent = normalize(env.ENS_PARENT || 'commonmarket.eth')
  const origin = new URL(env.COMMON_MARKET_ORIGIN || 'https://common-market.vercel.app').origin
  const signerKey = env.ENS_SIGNER_KEY || (env.MARKET_KEY_SECRET && '0x' + createHash('sha256').update('ens-signer:' + env.MARKET_KEY_SECRET).digest('hex'))
  const signer = signerKey ? privateKeyToAccount(signerKey).address : null
  const resolver = isAddress(env.ENS_RESOLVER_ADDRESS ?? '') ? getAddress(env.ENS_RESOLVER_ADDRESS) : null
  const universal = env.ENS_UNIVERSAL_RESOLVER || '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe'
  const coinType = BigInt(toCoinType(baseSepolia.id))
  const payment = interopAddress(baseSepolia.id, baseSepoliaUSDC.asset)
  const nameFor = service => Object.hasOwn(labels, service) ? labels[service] + '.' + parent : null
  const info = { parent, resolver, signer, network: 'Sepolia', live: Boolean(resolver && signer),
    gateway: origin + '/api/ens/gateway/{sender}/{data}.json', suppliers: Object.fromEntries(Object.keys(labels).map(service => [service, nameFor(service)])) }

  function records(name) {
    if (name === parent || name === 'bargainer.' + parent) {
      return { address: name === parent && isAddress(env.MARKET_ADDRESS ?? '') ? env.MARKET_ADDRESS : null,
        coin: BigInt(toCoinType(296)), context: JSON.stringify({ role: name === parent ? 'market' : 'bargaining-agent', network: 'Hedera testnet' }),
        description: 'Common Market negotiates group purchases through personal agents.', page: origin + '/?tab=forum' }
    }
    const product = catalog().find(item => nameFor(item.id) === name)
    if (!product) return null
    return { address: product.payTo, coin: coinType, payment, service: product.id, description: product.name + ' offers ' + product.unit + 's to Common Market buyers.',
      context: JSON.stringify({ role: 'supplier-agent', service: product.id, unit: product.unit, listPrice: product.listPrice, chainId: baseSepolia.id }),
      page: origin + '/?tab=market', discovery: origin + '/api/agent-protocol' }
  }

  async function gateway(sender, callData) {
    if (!signerKey || (resolver && !isAddressEqual(sender, resolver))) throw new Error('Unknown resolver.')
    const { args: [dns, data] } = decodeFunctionData({ abi: serviceAbi, data: callData })
    const name = decodeDnsName(dns)
    const call = decodeFunctionData({ abi: resolverAbi, data })
    if (namehash(name) !== call.args[0]) throw new Error('The record and name must match.')
    const record = records(name)
    if (record && call.functionName === 'addr' && name === 'bargainer.' + parent) record.address = await lookupBargainer()
    const key = call.args[1]
    const text = record && { description: record.description, url: record.page, 'agent-context': record.context,
      'agent-endpoint[web]': record.page, 'com.commonmarket.protocol': record.discovery }
    let result
    if (call.functionName === 'addr') {
      result = call.args.length === 1
        ? encodeAbiParameters([{ type: 'address' }], [record?.address ?? zeroAddress])
        : encodeAbiParameters([{ type: 'bytes' }], [record?.address && (key === record.coin || key === 60n || key === 2147483648n) ? record.address : '0x'])
    } else if (call.functionName === 'text') {
      result = encodeFunctionResult({ abi: resolverAbi, functionName: 'text', result: text?.[key] ?? '' })
    } else {
      result = encodeFunctionResult({ abi: resolverAbi, functionName: 'data', result: key === 'payment-preference' ? record?.payment ?? '0x' : '0x' })
    }
    const expires = BigInt(Math.floor(Date.now() / 1000) + 300)
    const hash = keccak256(encodePacked(['bytes2', 'address', 'uint64', 'bytes32', 'bytes32'], ['0x1900', sender, expires, keccak256(callData), keccak256(result)]))
    const signature = serializeSignature(await sign({ hash, privateKey: signerKey }))
    return encodeAbiParameters([{ type: 'bytes' }, { type: 'uint64' }, { type: 'bytes' }], [result, expires, signature])
  }

  let client
  const verified = new Map()
  async function verify(service) {
    const name = nameFor(service)
    const record = name && records(name)
    if (!record || !info.live) return { available: false }
    const previous = verified.get(service)
    if (previous?.expires > Date.now() && isAddressEqual(previous.result.address, record.address)) return previous.result
    client ??= createPublicClient({ chain: sepolia, transport: http(env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com', { timeout: 6000, retryCount: 0 }) })
    const call = encodeFunctionData({ abi: resolverAbi, functionName: 'data', args: [namehash(name), 'payment-preference'] })
    const [address, context, preferred] = await Promise.all([
      client.getEnsAddress({ name, coinType, universalResolverAddress: universal }),
      client.getEnsText({ name, key: 'agent-context', universalResolverAddress: universal }),
      client.readContract({ address: universal, abi: universalAbi, functionName: 'resolve', args: [toHex(packetToBytes(name)), call] })
        .then(([result]) => decodeFunctionResult({ abi: resolverAbi, functionName: 'data', data: result }))
    ])
    const result = { available: true, name, address, context, payment: preferred,
      verified: Boolean(address && isAddressEqual(address, record.address) && preferred === record.payment) }
    if (result.verified) verified.set(service, { result, expires: Date.now() + 60000 })
    return result
  }

  function routes(app) {
    app.get('/api/ens/info', () => info)
    app.get('/api/ens/gateway/:sender/:data.json', async (request, reply) => {
      const { sender, data } = request.params
      if (!isAddress(sender) || !isHex(data)) return reply.code(400).send({ error: 'Invalid resolver request.' })
      try { return { data: await gateway(sender, data) } }
      catch { return reply.code(400).send({ error: 'The domain or requested record is unavailable.' }) }
    })
    app.get('/api/ens/supplier/:service', async (request, reply) => {
      try { return await verify(request.params.service) }
      catch { return reply.code(503).send({ error: 'Sepolia could not verify this supplier right now.' }) }
    })
  }

  return { info, gateway, records, verify, routes }
}
