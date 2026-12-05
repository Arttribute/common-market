import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts'
import { createWalletClient, formatEther, isAddress, parseEther } from 'viem'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { connectChain } from '../apps/common-market-api/src/chain.mjs'

const rpcUrl = process.env.MARKET_RPC_URL || 'https://testnet.hashio.io/api'
const chainId = Number(process.env.MARKET_CHAIN_ID || 296)
const key = process.env.HEDERA_DEPLOYER_KEY
if (!key) throw new Error('Set HEDERA_DEPLOYER_KEY in a local ignored file.')
const deployer = privateKeyToAccount(key)
const connection = await connectChain({ rpcUrl, chainId })
const wallet = createWalletClient({ account: deployer, chain: connection.chain, transport: connection.transport })
const balance = await connection.client.getBalance({ address: deployer.address })
console.log('Deploying on ' + connection.chain.name + ' from ' + deployer.address + ' with ' + formatEther(balance) + ' test HBAR.')
if (balance < parseEther('1')) throw new Error('Fund the deployer with test HBAR first.')

const roleFile = '.env.market-roles'
if (!existsSync(roleFile)) {
  writeFileSync(roleFile, ['TREASURER', 'BARGAINER'].map(role => role + '_KEY=' + generatePrivateKey()).join('\n') + '\n',
    { mode: 0o600, flag: 'wx' })
}
const roles = Object.fromEntries(readFileSync(roleFile, 'utf8').trim().split('\n').map(line => line.split('=')))
const treasurer = process.env.TREASURER_WALLET || privateKeyToAccount(roles.TREASURER_KEY).address
const bargainingAccount = process.env.BARGAINER_WALLET || privateKeyToAccount(roles.BARGAINER_KEY).address
const registrar = process.env.REGISTRAR_WALLET || deployer.address
const coordinator = process.env.COORDINATOR_WALLET || deployer.address
if (![treasurer, bargainingAccount, registrar, coordinator].every(isAddress)) throw new Error('Check the role wallet addresses.')

const existing = process.env.MARKET_ADDRESS
let address = existing
let block = process.env.MARKET_DEPLOYED_BLOCK
if (!address) {
  const hash = await wallet.deployContract({
    abi: connection.artifact.abi,
    bytecode: connection.artifact.bytecode.object,
    args: [registrar, coordinator, treasurer, bargainingAccount, 200]
  })
  const receipt = await connection.client.waitForTransactionReceipt({ hash, timeout: 90000, pollingInterval: 1500 })
  if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error('Deployment failed.')
  address = receipt.contractAddress
  block = receipt.blockNumber.toString()
  writeFileSync('.env.market-deployment', 'MARKET_ADDRESS=' + address + '\nMARKET_DEPLOYED_BLOCK=' + block + '\n', { mode: 0o600 })
  console.log('Contract ' + address + ' at block ' + block + ', transaction ' + hash)
}

if (process.env.OPEN_ROUND === '1' && coordinator === deployer.address) {
  const contract = { address, abi: connection.artifact.abi }
  const latest = await connection.client.readContract({ ...contract, functionName: 'latestRound' })
  if (!latest) {
    const now = (await connection.client.getBlock()).timestamp
    const hash = await wallet.writeContract({ ...contract, functionName: 'openRound', args: [now + 3n * 86400n, 2] })
    const receipt = await connection.client.waitForTransactionReceipt({ hash, timeout: 90000, pollingInterval: 1500 })
    if (receipt.status !== 'success') throw new Error('Opening round failed.')
    console.log('Round 1 opened in ' + hash)
  }
}
console.log('Registrar ' + registrar + ' · Coordinator ' + coordinator + ' · Treasurer ' + treasurer + ' · Bargainer ' + bargainingAccount)
