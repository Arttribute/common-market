import { encodeFunctionData, erc20Abi, formatUnits, isAddressEqual, parseAbi, parseEther, parseEventLogs, toHex } from 'viem'
import { baseSepolia } from 'viem/chains'
import { baseSepoliaUSDC } from './checkout.mjs'

// Official Uniswap v3 Base Sepolia addresses. Keep this route on the same chain and USDC token as checkout.
export const uniswapFunding = {
  chainId: baseSepolia.id,
  weth: '0x4200000000000000000000000000000000000006',
  usdc: baseSepoliaUSDC.asset,
  quoter: '0xC5290058841028F1614F3A6F0F5816cAd0df5E27',
  router: '0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4'
}
const quoter = parseAbi([
  'function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)'
])
const router = parseAbi([
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
  'function refundETH() payable',
  'function multicall(uint256 deadline, bytes[] data) payable returns (bytes[] results)'
])
const feeTiers = [100, 500, 3000, 10000]
const expirySeconds = 180n
const minimumBps = 9900n

export async function quoteUniswapFunding(client, { from, recipient, eth }, fail) {
  if (typeof eth !== 'string' || eth.length > 24 || !/^(?:\d+(?:\.\d{1,18})?|\.\d{1,18})$/.test(eth)) {
    fail('Enter a test ETH amount with up to 18 decimal places.', 400)
  }
  const amountIn = parseEther(eth)
  if (amountIn <= 0n) fail('Enter an ETH amount above zero.', 400)
  const block = await client.getBlock().catch(() => fail('Base Sepolia is temporarily unavailable.', 503))
  const pair = { tokenIn: uniswapFunding.weth, tokenOut: uniswapFunding.usdc, amountIn, sqrtPriceLimitX96: 0n }
  const quotes = await Promise.allSettled(feeTiers.map(async fee => {
    const { result: [amountOut] } = await client.simulateContract({
      address: uniswapFunding.quoter, abi: quoter, functionName: 'quoteExactInputSingle',
      args: [{ ...pair, fee }], blockNumber: block.number
    })
    return { amountOut, fee }
  }))
  const best = quotes.flatMap(quote => quote.status === 'fulfilled' ? [quote.value] : [])
    .reduce((highest, quote) => quote.amountOut > highest.amountOut ? quote : highest, { amountOut: 0n })
  const minimum = best.amountOut * minimumBps / 10000n
  if (minimum === 0n) fail('Uniswap could not quote this amount. Try another amount or send test USDC directly.', 409)

  const deadline = block.timestamp + expirySeconds
  const swap = encodeFunctionData({ abi: router, functionName: 'exactInputSingle',
    args: [{ ...pair, fee: best.fee, recipient, amountOutMinimum: minimum }] })
  const refund = encodeFunctionData({ abi: router, functionName: 'refundETH' })
  return {
    eth, expected: formatUnits(best.amountOut, 6), minimum: formatUnits(minimum, 6), fee: best.fee,
    block: block.number.toString(), expires: Number(deadline) * 1000,
    transaction: { from, to: uniswapFunding.router, value: toHex(amountIn), chainId: toHex(baseSepolia.id),
      data: encodeFunctionData({ abi: router, functionName: 'multicall', args: [deadline, [swap, refund]] }) }
  }
}

export function readUniswapFundingReceipt(receipt, { from, recipient }) {
  const matches = receipt.to && isAddressEqual(receipt.to, uniswapFunding.router) && isAddressEqual(receipt.from, from)
  if (!matches) return { state: 'mismatch' }
  if (receipt.status !== 'success') return { state: 'reverted' }
  const logs = parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: receipt.logs })
  const received = logs.filter(log => isAddressEqual(log.address, uniswapFunding.usdc) && isAddressEqual(log.args.to, recipient))
    .reduce((amount, log) => amount + log.args.value, 0n)
  return received > 0n ? { state: 'confirmed', amount: formatUnits(received, 6) } : { state: 'mismatch' }
}
