import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { createWalletClient, encodeDeployData, formatEther, isAddressEqual, keccak256, parseEther, toHex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { connectChain, phase, useMarket } from '../apps/common-market-api/src/chain.mjs'

const env = process.env
const required = name => {
  if (!env[name]) throw new Error('Set ' + name + ' for the Hedera testnet proof.')
  return env[name]
}
const owner = privateKeyToAccount(required('MARKET_OPERATOR_KEY'))
const treasurer = privateKeyToAccount(required('MARKET_TREASURER_KEY'))
const supplier = privateKeyToAccount(required('MARKET_SUPPLIER_KEY'))
const delegate = privateKeyToAccount(required('MARKET_DELEGATE_KEY'))
const feeWallet = privateKeyToAccount(required('MARKET_BARGAINER_KEY')).address
const operator = required('MARKET_OPERATOR_TOKEN')
const site = new URL(env.MARKET_PROOF_API || 'https://common-market.vercel.app')
const chainId = 296
const connection = await connectChain({ rpcUrl: env.MARKET_RPC_URL || 'https://testnet.hashio.io/api', chainId })
const { client, chain, artifact, transport } = connection
const wallet = account => createWalletClient({ chain, account, transport })
const { abi } = artifact

const tracePath = '.market-build/hedera-decision.json'
const keysPath = '.env.hedera-proof'
mkdirSync('.market-build', { recursive: true })
const trace = existsSync(tracePath) ? JSON.parse(readFileSync(tracePath, 'utf8')) : { chainId, transactions: {}, decisions: {} }
const save = () => writeFileSync(tracePath, JSON.stringify(trace, null, 2) + '\n')
const decisions = trace.decisions
const deployment = { abi, bytecode: artifact.bytecode.object, args: [owner.address, owner.address, treasurer.address, feeWallet, 200] }

async function api(path, payload) {
  const response = await fetch(new URL('/api/' + path, site), {
    signal: AbortSignal.timeout(95000), redirect: 'error',
    ...(payload && { method: 'POST', headers: { authorization: 'Bearer ' + operator, 'content-type': 'application/json' }, body: JSON.stringify(payload) })
  })
  const data = await response.json()
  if (!response.ok) throw new Error(path + ' returned ' + response.status + '. ' + (data.error || ''))
  return data
}

async function transaction(label, send) {
  if (!trace.transactions[label]) {
    trace.transactions[label] = await send()
    save()
  }
  const receipt = await client.waitForTransactionReceipt({ hash: trace.transactions[label], timeout: 90000, pollingInterval: 1800 })
  assert.equal(receipt.status, 'success', label + ' reverted')
  console.log(label, receipt.transactionHash)
  return receipt
}

const health = await api('health')
assert.equal(health.chainId, chainId)
assert.equal(health.agents, 'commons')
const world = await api('world')
assert.ok(isAddressEqual(world.agentsCanSign.treasurer, treasurer.address))
assert.ok(isAddressEqual(world.agentsCanSign.personal, delegate.address))
assert.ok(isAddressEqual(world.agentsCanSign.supplier, supplier.address))

if (!trace.transactions.deploy) {
  const gas = await client.estimateGas({ account: owner.address, data: encodeDeployData(deployment) })
  const requiredBalance = gas * await client.getGasPrice() + parseEther('3')
  const balance = await client.getBalance({ address: owner.address })
  if (balance < requiredBalance) {
    throw new Error('Fund ' + owner.address + ' with Hedera test HBAR. This run needs about ' + formatEther(requiredBalance) + ' HBAR in that wallet.')
  }
}

const roles = ['PROOF_BUYER_A_KEY', 'PROOF_BUYER_B_KEY', 'PROOF_ALTERNATIVE_KEY']
if (!existsSync(keysPath)) writeFileSync(keysPath, roles.map(role => role + '=' + generatePrivateKey()).join('\n') + '\n', { mode: 0o600, flag: 'wx' })
const proofKeys = parseEnv(readFileSync(keysPath, 'utf8'))
const [first, second, alternative] = roles.map(role => privateKeyToAccount(proofKeys[role]))
const deployed = await transaction('deploy', () => wallet(owner).deployContract(deployment))
const contract = deployed.contractAddress
assert.ok(contract)
trace.contract = contract
trace.round = '1'
trace.topic = world.auditTopic
save()
const base = 'markets/' + contract
const escrow = useMarket(connection, contract)
await api('markets', { address: contract, deployedBlock: deployed.blockNumber.toString(), title: 'Hedera agent escrow demo', pack: 'Inference request' })
const write = (label, account, functionName, args, value) => transaction(label,
  () => wallet(account).writeContract({ abi, address: contract, functionName, args, value }))
const fund = async (label, account, minimum) => {
  const missing = parseEther(minimum) - await client.getBalance({ address: account.address })
  if (missing > 0n) await transaction(label, () => wallet(owner).sendTransaction({ to: account.address, value: missing }))
}

await fund('fund buyer A', first, '0.48')
await fund('fund buyer B', second, '0.48')
await fund('fund alternative supplier', alternative, '0.25')
await fund('fund treasurer', treasurer, '0.50')
await fund('fund delegate', delegate, '0.55')
await fund('fund supplier', supplier, '0.26')
await write('open round', owner, 'openRound', [(await client.getBlock()).timestamp + 7200n, 2])
for (const [index, buyer] of [first, second].entries()) {
  const label = index === 0 ? 'A' : 'B'
  await write('admit buyer ' + label, owner, 'admit', [buyer.address, keccak256(toHex('hedera-decision:' + buyer.address))])
  await write('escrow buyer ' + label, buyer, 'commit', [1n, delegate.address, 2, 6, 250, true], parseEther('0.12'))
}
await write('enable managed supplier', owner, 'setSupplier', [supplier.address, true])
await write('enable alternative supplier', owner, 'setSupplier', [alternative.address, true])
await write('start bidding', owner, 'beginBidding', [1n])
await write('alternative quote', alternative, 'submitQuote', [1n, keccak256(toHex('hed-era-comparison-price')), 9, 4, 4, 110, true])

async function decision(name, action, input) {
  if (!decisions[name]) {
    decisions[name] = await api(base + '/' + action, { round: '1', apply: true, ...input })
    save()
  }
  return decisions[name]
}

const quote = await decision('supplier', 'supplier-quote', { minPrice: 3, maxPrice: 4, minPacks: 4, maxPacks: 4, latency: 120, retention: true })
assert.ok(quote.agent.taskId && quote.transaction?.hash)
console.log('Supplier agent quoted', quote.terms.price, 'price ticks', quote.transaction.hash)
const review = await decision('review', 'review', { referencePrice: 5 })
const approved = review.reviewed.find(offer => offer.id === review.recommendation?.id)
assert.ok(approved?.approved && approved.agent.taskId)
assert.ok(review.reviewed.some(offer => offer.price === 9 && !offer.approved))
assert.ok(review.transactions.some(transaction => transaction.approved && transaction.quote === approved.id))
console.log('Treasurer agent approved', approved.id, 'and rejected the higher bid')
for (const [index, owner] of [first, second].entries()) {
  const label = index === 0 ? 'A' : 'B'
  const accepted = await decision('buyer ' + label, 'mandate-decision', { wallet: owner.address, quote: approved.id })
  assert.ok(accepted.accept && accepted.agent.taskId && accepted.transaction?.hash)
  assert.equal((await client.getTransactionReceipt({ hash: accepted.transaction.hash })).status, 'success')
  console.log('Buyer agent accepted for', label, accepted.transaction.hash)
}
await write('settlement', owner, 'settle', [1n, approved.id])
const settled = await escrow.snapshot(1n)
assert.equal(settled.phase, phase.Settled)
assert.equal(settled.settledPacks, 4n)
trace.result = { priceTicks: approved.price, fundedBuyers: settled.fundedMembers, allocated: settled.settledPacks.toString() }
save()
console.log('Confirmed Hedera agent decision and settlement.', 'https://hashscan.io/testnet/contract/' + contract)
