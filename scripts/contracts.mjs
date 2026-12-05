import { readFileSync } from 'node:fs'
import { createPublicClient, createWalletClient, http } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'

export const artifactOf = name => JSON.parse(readFileSync(
  new URL(import.meta.resolve(`@common-market/contracts/artifacts/${name}.sol/${name}.json`)), 'utf8'))

export function connect({ chain, rpcUrl, key }) {
  const transport = http(rpcUrl, { timeout: 30000 })
  const account = privateKeyToAccount(key)
  return { account, client: createPublicClient({ chain, transport }), wallet: createWalletClient({ account, chain, transport }) }
}

async function confirm({ client }, hash) {
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120000, pollingInterval: 1000 })
  if (receipt.status !== 'success') throw new Error('Transaction reverted: ' + hash)
  return receipt
}

export async function deploy(connection, name, args, options = {}) {
  const artifact = artifactOf(name)
  const hash = await connection.wallet.deployContract({ abi: artifact.abi, bytecode: artifact.bytecode.object, args, ...options })
  const receipt = await confirm(connection, hash)
  return { address: receipt.contractAddress, hash, block: receipt.blockNumber }
}
