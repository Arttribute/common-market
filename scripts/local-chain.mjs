import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { english, generateMnemonic, mnemonicToAccount } from 'viem/accounts'
import { createWalletClient } from 'viem'
import { connectChain } from '../apps/common-market-api/src/chain.mjs'

export async function startLocalChain() {
  const reservation = createServer().listen(0, '127.0.0.1')
  await once(reservation, 'listening')
  const port = reservation.address().port
  await new Promise(resolve => reservation.close(resolve))
  const rpcUrl = 'http://127.0.0.1:' + port
  const mnemonic = generateMnemonic(english)
  const process = spawn('anvil', ['--silent', '--host', '127.0.0.1', '--port', String(port),
    '--chain-id', '31337', '--accounts', '12', '--mnemonic', mnemonic], { stdio: 'ignore' })
  let startupError
  process.once('error', error => { startupError = error })
  try {
    let connection
    for (let attempt = 0; attempt < 35; ++attempt) {
      if (startupError || process.exitCode !== null) throw new Error('Could not start Anvil. Install Foundry and retry.')
      try { connection = await connectChain({ rpcUrl, chainId: 31337 }); break } catch { await delay(100) }
    }
    if (!connection) throw new Error('Anvil did not expose its local RPC.')
    const accounts = Array.from({ length: 10 }, (_, addressIndex) => mnemonicToAccount(mnemonic, { addressIndex }))
    const wallets = accounts.map(account => createWalletClient({ account, chain: connection.chain, transport: connection.transport }))
    const deploy = await wallets[0].deployContract({
      abi: connection.artifact.abi, bytecode: connection.artifact.bytecode.object,
      args: [accounts[0].address, accounts[0].address, accounts[1].address, accounts[2].address, 200]
    })
    const receipt = await connection.client.waitForTransactionReceipt({ hash: deploy, pollingInterval: 100 })
    if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error('Local contract deployment failed.')
    return { connection, rpcUrl, mnemonic, accounts, wallets, address: receipt.contractAddress,
      deployedBlock: receipt.blockNumber, close: () => process.kill() }
  } catch (error) {
    process.kill()
    throw error
  }
}
