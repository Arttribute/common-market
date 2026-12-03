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

export async function withSigner(store, signer, task) {
  const lock = await store.signerLocks.findOneAndUpdate({
    _id: signer.address,
    expires: { $lt: new Date() }
  }, {
    $set: { expires: new Date(Date.now() + 65000) }
  }, { returnDocument: 'after' }).lean()
  if (!lock) {
    try {
      await store.signerLocks.create({ _id: signer.address, expires: new Date(Date.now() + 65000) })
    } catch (error) {
      if (error.code === 11000) {
        throw Object.assign(new Error('That agent wallet has another action in progress.'), { statusCode: 409 })
      }
      throw error
    }
  }
  try {
    return await task()
  } finally {
    await store.signerLocks.deleteOne({ _id: signer.address })
  }
}
