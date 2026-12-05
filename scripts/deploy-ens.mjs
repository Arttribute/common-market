// Gives Common Market's agents ENS names on Sepolia (ENSv2): deploys OffchainResolver, registers the parent name
// (commonmarket.eth by default) with that resolver, then resolves an agent name through the public Universal Resolver.
// Every agent name under the parent is answered by the market's CCIP-read gateway from live data.
//   pnpm deploy:ens
// Uses the key in .env.market-chain (MARKET_OPERATOR_KEY) or ENS_DEPLOYER_KEY. Prints addresses only, never keys.
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseEnv } from 'node:util'
import { formatEther, keccak256, parseAbi, toHex, zeroAddress, zeroHash } from 'viem'
import { sepolia } from 'viem/chains'
import { createEns } from '../apps/common-market-api/src/ens.mjs'
import { connect, deploy } from './contracts.mjs'

const file = '.env.market-chain'
const saved = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {}
const env = { ...saved, ...process.env }
const key = env.ENS_DEPLOYER_KEY || saved.MARKET_OPERATOR_KEY
if (!/^0x[0-9a-f]{64}$/i.test(key ?? '')) throw new Error('Set ENS_DEPLOYER_KEY or the testnet market operator key.')
const parent = (env.ENS_PARENT || 'commonmarket.eth').toLowerCase()
if (!/^[a-z0-9-]+\.eth$/.test(parent)) throw new Error('ENS_PARENT must be a second-level .eth name.')
const label = parent.slice(0, -4)
const origin = new URL(env.COMMON_MARKET_ORIGIN || 'https://common-market.vercel.app').origin

// ENSv2 on Sepolia, from https://docs.ens.domains/learn/deployments
const registrar = env.ENS_ETH_REGISTRAR || '0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3'
const registry = env.ENS_ETH_REGISTRY || '0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4'
const paymentToken = env.ENS_PAYMENT_TOKEN || '0x240b0316df57887dbbe58b586508b19e633a14aa'
const universalResolver = env.ENS_UNIVERSAL_RESOLVER || '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe'
const registrarAbi = parseAbi([
  'function isAvailable(string label) view returns (bool)',
  'function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)',
  'function MIN_COMMITMENT_AGE() view returns (uint64)',
  'function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) pure returns (bytes32)',
  'function commit(bytes32 commitment)',
  'function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256)'
])
const registryAbi = parseAbi(['function getResolver(string label) view returns (address)', 'function setResolver(uint256 anyId, address resolver)',
  'function getState(uint256 anyId) view returns ((uint8 status, uint64 expiry, address latestOwner, uint256 tokenId, uint256 resource))'])
const tokenAbi = parseAbi(['function mint(address to, uint256 amount)', 'function approve(address spender, uint256 value) returns (bool)',
  'function balanceOf(address) view returns (uint256)'])

const write = () => writeFileSync(file, Object.entries(saved).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 })
const connection = connect({ chain: sepolia, rpcUrl: env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com', key })
const { account, client, wallet } = connection
if (await client.getChainId() !== sepolia.id) throw new Error('Use a Sepolia RPC for the resolver deployment.')
const send = async request => {
  const hash = await wallet.writeContract(request)
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 180000, pollingInterval: 2000 })
  if (receipt.status !== 'success') throw new Error('Transaction reverted: https://sepolia.etherscan.io/tx/' + hash)
  return hash
}

// The gateway signs with a key derived from MARKET_KEY_SECRET. The live API must use the same one, or the resolver rejects every answer.
const signer = createEns({ env }).info.signer
const live = await fetch(origin + '/api/ens/info').then(response => response.json()).catch(() => null)
if (live?.signer && live.signer !== signer) throw new Error(`The live gateway signs as ${live.signer} but this file gives ${signer}. Deploy the API with this .env.market-chain first.`)
if (!signer) throw new Error('Set ENS_SIGNER_KEY or MARKET_KEY_SECRET for the gateway.')
console.log('Gateway signer ' + signer)

const balance = await client.getBalance({ address: account.address })
console.log(`Deployer ${account.address} holds ${formatEther(balance)} Sepolia ETH`)
if (balance === 0n) {
  throw new Error(`Send Sepolia test ETH to ${account.address} and run this again.`)
}

if (!saved.ENS_RESOLVER_ADDRESS) {
  const resolver = await deploy(connection, 'OffchainResolver', [origin + '/api/ens/gateway/{sender}/{data}.json', signer])
  saved.ENS_RESOLVER_ADDRESS = resolver.address
  write()
  console.log('OffchainResolver https://sepolia.etherscan.io/address/' + resolver.address)
}
const resolver = saved.ENS_RESOLVER_ADDRESS

if (await client.readContract({ address: registrar, abi: registrarAbi, functionName: 'isAvailable', args: [label] })) {
  const duration = 365n * 86400n
  const [base, premium] = await client.readContract({ address: registrar, abi: registrarAbi, functionName: 'getRegisterPrice', args: [label, duration, paymentToken] })
  const price = base + premium
  // Sepolia's ENSv2 registrar charges in a mock stablecoin that anyone can mint.
  if (await client.readContract({ address: paymentToken, abi: tokenAbi, functionName: 'balanceOf', args: [account.address] }) < price) {
    await send({ address: paymentToken, abi: tokenAbi, functionName: 'mint', args: [account.address, price] })
  }
  await send({ address: paymentToken, abi: tokenAbi, functionName: 'approve', args: [registrar, price] })
  const secret = toHex(randomBytes(32))
  const commitment = await client.readContract({ address: registrar, abi: registrarAbi, functionName: 'makeCommitment',
    args: [label, account.address, secret, zeroAddress, resolver, duration, zeroHash] })
  await send({ address: registrar, abi: registrarAbi, functionName: 'commit', args: [commitment] })
  const wait = Number(await client.readContract({ address: registrar, abi: registrarAbi, functionName: 'MIN_COMMITMENT_AGE' })) + 15
  console.log(`Committed to ${parent}. Waiting ${wait} s before registering.`)
  await sleep(wait * 1000)
  const hash = await send({ address: registrar, abi: registrarAbi, functionName: 'register',
    args: [label, account.address, secret, zeroAddress, resolver, duration, paymentToken, zeroHash] })
  console.log(`Registered ${parent} https://sepolia.etherscan.io/tx/${hash}`)
} else {
  const current = await client.readContract({ address: registry, abi: registryAbi, functionName: 'getResolver', args: [label] })
  const state = await client.readContract({ address: registry, abi: registryAbi, functionName: 'getState', args: [BigInt(keccak256(toHex(label)))] })
  if (current.toLowerCase() === resolver.toLowerCase()) console.log(`${parent} already points at the resolver`)
  else if (state.latestOwner.toLowerCase() !== account.address.toLowerCase()) throw new Error(`${parent} belongs to ${state.latestOwner}. Pick another ENS_PARENT.`)
  else {
    await send({ address: registry, abi: registryAbi, functionName: 'setResolver', args: [BigInt(keccak256(toHex(label))), resolver] })
    console.log(`Pointed ${parent} at the resolver`)
  }
}
saved.ENS_PARENT = parent
write()

// Resolve the way any ENS app does: Universal Resolver, wildcard (ENSIP-10), then CCIP-read to the gateway.
const name = 'bargainer.' + parent
const [address, context] = await Promise.all([
  client.getEnsAddress({ name, universalResolverAddress: universalResolver }),
  client.getEnsText({ name, key: 'agent-context', universalResolverAddress: universalResolver })
])
console.log(`${name} -> ${address}`)
console.log(`agent-context ${context}`)
console.log(`Now run pnpm deploy:aws so the gateway answers only this resolver. App: https://sepolia.app.ens.domains/${parent}`)
