// Gives the bargaining agent a Bloxchain governed treasury on an official testnet:
//   1. mints a BasicAccount from the official BasicFactory (owner: the market operator, broadcaster: a relayer)
//   2. allows one token (the test stablecoin) for transfers, creates the BARGAINER role for the agent's key
//   3. proves the rules on-chain: one allowed payment, and two refused ones (another token, another signer)
//   pnpm deploy:bloxchain
// Loads owner and agent keys from .env.market-chain. Stores deployment receipts in .env.market-treasury.
// Prints addresses and transaction links only, never keys.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { BasicFactory, GuardController, basicFactorySendGasLimit, getOfficialBasicMint } from '@bloxchain/sdk'
import { formatEther, isAddress, parseAbi, parseEther, zeroAddress } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { ERC20_TRANSFER, agentCanSign, bloxClients, configBatch, confirmInner, governedTransfer, handlerGrant, readiness, rules } from '../apps/common-market-api/src/treasury.mjs'
import { quoteUniswapFunding, readUniswapFundingReceipt, uniswapFunding } from '../apps/common-market-api/src/uniswap-funding.mjs'

const file = '.env.market-treasury'
const saved = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {}
const env = { ...saved, ...process.env }
const write = () => writeFileSync(file, Object.entries(saved).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 })
const ownerKey = env.BLOX_OWNER_KEY || env.MARKET_OPERATOR_KEY
const bargainerKey = env.MARKET_BARGAINER_KEY || env.MARKET_TREASURER_KEY
if (!ownerKey || !bargainerKey) throw new Error('Set the testnet operator and bargaining wallet keys.')
saved.BLOX_RELAYER_KEY ||= env.BLOX_RELAYER_KEY || generatePrivateKey()
saved.BLOX_RECOVERY_KEY ||= env.BLOX_RECOVERY_KEY || generatePrivateKey()

const clients = bloxClients(env)
const { client, wallet, chain, network } = clients
const onBase = chain.id === uniswapFunding.chainId
if (saved.BLOX_ACCOUNT_ADDRESS && Number(saved.BLOX_CHAIN_ID) !== chain.id) throw new Error('The saved treasury belongs to a different network.')
if (await client.getChainId() !== chain.id) throw new Error('Use the configured testnet RPC for the governed treasury.')
saved.BLOX_CHAIN_ID = String(chain.id)
const token = onBase ? uniswapFunding.usdc : env.BLOX_TOKEN || '0x240b0316df57887dbbe58b586508b19e633a14aa'
const otherToken = onBase ? uniswapFunding.weth : env.BLOX_OTHER_TOKEN || '0xf6fac8a58a0be13b9197f27c41b73162fe32572b'
const payee = env.AGENT_COMMONS_PAYEE || env.ROUTER_PAY_TO || env.BLOX_PAYEE
if (!isAddress(payee ?? '') || payee === zeroAddress) throw new Error('Set AGENT_COMMONS_PAYEE to the inference supplier’s test payment address.')
saved.BLOX_PAYEE = payee

const owner = privateKeyToAccount(ownerKey).address
const relayer = privateKeyToAccount(saved.BLOX_RELAYER_KEY).address
const recovery = privateKeyToAccount(saved.BLOX_RECOVERY_KEY).address
const bargainer = privateKeyToAccount(bargainerKey).address
if (new Set([owner, relayer, recovery, bargainer]).size < 4) throw new Error('Use separate owner, relayer, recovery and bargaining wallets.')
const rpc = env.BLOX_RPC_URL || env.SEPOLIA_RPC_URL
const fork = rpc && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(rpc).hostname)
const explorer = fork ? 'local fork transaction ' : chain.blockExplorers.default.url + '/tx/'
const tokenAbi = parseAbi(['function mint(address to, uint256 amount)', 'function balanceOf(address) view returns (uint256)'])

const balance = await client.getBalance({ address: owner })
console.log(`Owner ${owner} holds ${formatEther(balance)} ${chain.name} test ETH`)
if (balance === 0n) {
  throw new Error(`Send ${chain.name} test ETH to ${owner} and run this again.`)
}
write()
// The relayer pays gas for everything it submits. Gas on Sepolia is cheap, so a small top-up lasts.
if (await client.getBalance({ address: relayer }) < parseEther(onBase ? '0.00002' : '0.0005')) {
  const hash = await wallet(ownerKey).sendTransaction({ to: relayer, value: parseEther(onBase ? '0.0002' : '0.002') })
  await client.waitForTransactionReceipt({ hash })
  console.log(`Relayer ${relayer} funded`)
}

let account = saved.BLOX_ACCOUNT_ADDRESS
if (!account) {
  const { factory: factoryAddress } = getOfficialBasicMint(network)
  const gas = env.BLOX_MINT_GAS ? BigInt(env.BLOX_MINT_GAS) : basicFactorySendGasLimit(network)
  const factory = new BasicFactory(client, wallet(ownerKey), factoryAddress, chain, gas)
  const result = await factory.cloneBlox({ initialOwner: owner, broadcaster: relayer, recovery, timeLockPeriodSec: 86400n }, { from: owner })
  const receipt = await result.wait()
  account = factory.cloneAddressFromReceipt(receipt)
  if (!account) throw new Error('The mint did not emit BloxCloned: ' + explorer + result.hash)
  Object.assign(saved, { BLOX_ACCOUNT_ADDRESS: account, BLOX_OWNER: owner, BLOX_PROOF_SETUP: result.hash, BLOX_SINCE: new Date().toISOString() })
  write()
  console.log('Governed account ' + account + '  ' + explorer + result.hash)
}
const keys = { account, ownerKey, relayerKey: saved.BLOX_RELAYER_KEY }

let ready = await readiness(clients, { account, readerKey: saved.BLOX_RELAYER_KEY, token })
if (!ready.open) {
  const plan = rules(clients, { token, bargainer })
  const whitelisted = await new GuardController(client, wallet(saved.BLOX_RELAYER_KEY), account, chain).getFunctionWhitelistTargets(ERC20_TRANSFER)
  if (!whitelisted.some(target => target.toLowerCase() === token.toLowerCase())) {
    const guard = await configBatch(clients, keys, 'guard', plan.guard)
    if (!guard.completed) throw new Error('Guard batch did not complete: ' + explorer + guard.hash)
    console.log('Allowed the stablecoin for transfers  ' + explorer + guard.hash)
  }
  const roles = await configBatch(clients, keys, 'roles', plan.roles)
  if (!roles.completed) throw new Error('Role batch did not complete: ' + explorer + roles.hash)
  console.log('Granted the bargaining agent its signing role  ' + explorer + roles.hash)
  ready = await readiness(clients, { account, readerKey: saved.BLOX_RELAYER_KEY, token })
}
if (!ready.open) throw new Error(ready.report)
if (!await agentCanSign(clients, { account, readerKey: saved.BLOX_RELAYER_KEY })) {
  const grant = await configBatch(clients, keys, 'roles', [handlerGrant(clients)])
  if (!grant.completed) throw new Error('Handler grant did not complete: ' + explorer + grant.hash)
  console.log('Let the agent sign through the execution handler  ' + explorer + grant.hash)
}
console.log('Rules hold: ' + ready.report.split('\n')[0])

// Base Sepolia uses the same Circle USDC as the market. Obtain it through the app's Uniswap funding route.
if (!saved.BLOX_PROOF_ALLOWED && await client.readContract({ address: token, abi: tokenAbi, functionName: 'balanceOf', args: [account] }) < 10_000n) {
  const eth = env.BLOX_SEED_ETH || '0.0001'
  let hash
  if (onBase) {
    const { transaction } = await quoteUniswapFunding(client, { from: owner, recipient: account, eth }, message => { throw new Error(message) })
    hash = await wallet(ownerKey).sendTransaction({ to: transaction.to, data: transaction.data, value: BigInt(transaction.value) })
    const funding = readUniswapFundingReceipt(await client.waitForTransactionReceipt({ hash }), { from: owner, recipient: account })
    if (funding.state !== 'confirmed' || Number(funding.amount) < 0.01) throw new Error('Treasury funding did not deliver enough test USDC: ' + explorer + hash)
    console.log('Uniswap funded the treasury with ' + funding.amount + ' test USDC  ' + explorer + hash)
  } else {
    hash = await wallet(saved.BLOX_RELAYER_KEY).writeContract({ address: token, abi: tokenAbi, functionName: 'mint', args: [account, 5_000_000n] })
    if ((await client.waitForTransactionReceipt({ hash })).status !== 'success') throw new Error('Treasury funding failed: ' + explorer + hash)
    console.log('Funded the treasury with 5 MockUSDC  ' + explorer + hash)
  }
  saved.BLOX_PROOF_FUNDING = hash
  write()
}

// Allowed: the bargaining agent signs a 0.01 MockUSDC transfer to the inference payee. It signs, the relayer submits.
if (!saved.BLOX_PROOF_ALLOWED) {
  const sent = await governedTransfer(clients, { ...keys, signerKey: bargainerKey, token, to: payee, amount: 10_000n })
  const result = await confirmInner(client, sent.hash)
  if (!result.completed) throw new Error('The allowed payment did not complete: ' + explorer + sent.hash)
  saved.BLOX_PROOF_ALLOWED = sent.hash
  write()
}
console.log('Allowed: 0.01 test USDC transfer to the inference payee  ' + explorer + saved.BLOX_PROOF_ALLOWED)

// Refused: the same agent tries to move a token the rules do not allow.
if (!saved.BLOX_PROOF_REFUSED_TOKEN) {
  const sent = await governedTransfer(clients, { ...keys, signerKey: bargainerKey, token: otherToken, to: payee, amount: 10_000n, expectRefusal: true })
  const receipt = await client.waitForTransactionReceipt({ hash: sent.hash })
  if (receipt.status !== 'reverted') throw new Error('Expected a refusal: ' + explorer + sent.hash)
  saved.BLOX_PROOF_REFUSED_TOKEN = sent.hash
  write()
}
console.log('Refused: the agent tried another token  ' + explorer + saved.BLOX_PROOF_REFUSED_TOKEN)

// Refused: a supplier agent signs a payment out of the treasury to itself.
if (!saved.BLOX_PROOF_REFUSED_SIGNER) {
  const supplierKey = env.MARKET_SUPPLIER_KEY || generatePrivateKey()
  const sent = await governedTransfer(clients, { ...keys, signerKey: supplierKey, token, to: privateKeyToAccount(supplierKey).address, amount: 1_000_000n, expectRefusal: true })
  const receipt = await client.waitForTransactionReceipt({ hash: sent.hash })
  if (receipt.status !== 'reverted') throw new Error('Expected a refusal: ' + explorer + sent.hash)
  saved.BLOX_PROOF_REFUSED_SIGNER = sent.hash
  write()
}
console.log('Refused: a supplier agent tried to pay itself  ' + explorer + saved.BLOX_PROOF_REFUSED_SIGNER)
console.log(fork ? `The governed payment and both refusals ran on the local fork at ${account}.`
  : `Treasury ${chain.blockExplorers.default.url}/address/${account}. Run pnpm deploy:aws to show its verified setup and test receipts in the market.`)
