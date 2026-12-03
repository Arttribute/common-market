import { createWalletClient } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'

export function createMarketSigner(key, connection) {
  if (!key) return null
  const { client, chain, transport, artifact } = connection
  const account = privateKeyToAccount(key)
  const wallet = createWalletClient({ chain, transport, account })
  return {
    address: account.address,
    async send(address, functionName, args) {
      const { request } = await client.simulateContract({
        address, abi: artifact.abi, account, functionName, args
      })
      const hash = await wallet.writeContract(request)
      const receipt = await client.waitForTransactionReceipt({ hash, timeout: 18000, pollingInterval: 1500 })
      if (receipt.status !== 'success') throw new Error('The contract rejected the agent transaction.')
      return { hash, block: receipt.blockNumber.toString() }
    }
  }
}

export function withSigner(store, signer, task) {
  return withMarketLock(store, signer.address, 'That agent wallet has another action in progress.', task)
}

export async function withMarketLock(store, id, message, task) {
  const now = new Date()
  const expires = new Date(now.getTime() + 65000)
  const lock = await store.signerLocks.findOneAndUpdate({ _id: id, expires: { $lt: now } },
    { $set: { expires } }, { returnDocument: 'after' }).lean()
  if (!lock) {
    try {
      await store.signerLocks.create({ _id: id, expires })
    } catch (error) {
      if (error.code === 11000) throw Object.assign(new Error(message), { statusCode: 409 })
      throw error
    }
  }
  try {
    return await task()
  } finally {
    await store.signerLocks.deleteOne({ _id: id, expires })
  }
}
