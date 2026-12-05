import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, erc20Abi, parseAbi, parseEther } from 'viem'
import { quoteUniswapFunding, readUniswapFundingReceipt, uniswapFunding } from '../src/uniswap-funding.mjs'

const from = '0x1000000000000000000000000000000000000001'
const recipient = '0x2000000000000000000000000000000000000002'
const pool = '0x3000000000000000000000000000000000000003'
const fail = (message, statusCode) => { throw Object.assign(new Error(message), { statusCode }) }

test('an agent funding swap uses the best live fee tier and encodes an expiring minimum output', async () => {
  const client = {
    getBlock: async () => ({ number: 123n, timestamp: 1000n }),
    simulateContract: async ({ args: [pair], blockNumber }) => {
      assert.equal(blockNumber, 123n)
      assert.equal(pair.amountIn, parseEther('0.0001'))
      if (pair.fee === 10000) throw new Error('No pool')
      return { result: [pair.fee === 500 ? 360_000n : 300_000n] }
    }
  }
  const result = await quoteUniswapFunding(client, { from, recipient, eth: '0.0001' }, fail)
  assert.equal(result.expected, '0.36')
  assert.equal(result.minimum, '0.3564')
  assert.equal(result.transaction.to, uniswapFunding.router)
  assert.equal(result.transaction.chainId, '0x14a34')
  const abi = parseAbi([
    'function multicall(uint256 deadline, bytes[] data)', 'function refundETH()',
    'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params)'
  ])
  const { args: [deadline, [swap, refund]] } = decodeFunctionData({ abi, data: result.transaction.data })
  assert.equal(deadline, 1180n)
  assert.equal(decodeFunctionData({ abi, data: refund }).functionName, 'refundETH')
  const { args: [terms] } = decodeFunctionData({ abi, data: swap })
  assert.equal(terms.fee, 500)
  assert.equal(terms.amountOutMinimum, 356_400n)
  assert.equal(terms.tokenOut, uniswapFunding.usdc)
  assert.equal(terms.recipient, recipient)
})

test('only a swap from the funding wallet through the Uniswap router can confirm funding', () => {
  const transfer = { address: uniswapFunding.usdc,
    topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from: pool, to: recipient } }),
    data: encodeAbiParameters([{ type: 'uint256' }], [345_000n]) }
  const receipt = { to: uniswapFunding.router, from, status: 'success', logs: [transfer] }
  assert.deepEqual(readUniswapFundingReceipt(receipt, { from, recipient }), { state: 'confirmed', amount: '0.345' })
  assert.deepEqual(readUniswapFundingReceipt({ ...receipt, to: pool }, { from, recipient }), { state: 'mismatch' })
  assert.deepEqual(readUniswapFundingReceipt(receipt, { from, recipient: pool }), { state: 'mismatch' })
})
