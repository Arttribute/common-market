import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decodeAbiParameters, encodeFunctionData, encodePacked, keccak256, namehash, parseAbi, recoverAddress, toHex } from 'viem'
import { generatePrivateKey } from 'viem/accounts'
import { packetToBytes, toCoinType } from 'viem/ens'
import { createEns, interopAddress } from '../src/ens.mjs'
import { baseSepoliaUSDC } from '../src/checkout.mjs'

test('ENS resolves a supplier receipt address and declares its payment token separately', async () => {
  const recipient = '0x' + '1'.repeat(40)
  const resolver = '0x' + '2'.repeat(40)
  const service = parseAbi(['function resolve(bytes name, bytes data)'])
  const records = parseAbi(['function addr(bytes32 node, uint256 coinType)', 'function data(bytes32 node, string key)'])
  const ens = createEns({ env: { ENS_SIGNER_KEY: generatePrivateKey(), ENS_RESOLVER_ADDRESS: resolver },
    catalog: () => [{ id: 'compute', name: 'Common OS', unit: 'minute', listPrice: 15000, payTo: recipient }] })
  const name = ens.info.suppliers.compute
  async function lookup(functionName, args) {
    const nameData = toHex(packetToBytes(name))
    const data = encodeFunctionData({ abi: records, functionName, args })
    const call = encodeFunctionData({ abi: service, functionName: 'resolve', args: [nameData, data] })
    const [answer, expiry, signature] = decodeAbiParameters([{ type: 'bytes' }, { type: 'uint64' }, { type: 'bytes' }], await ens.gateway(resolver, call))
    const hash = keccak256(encodePacked(['bytes2', 'address', 'uint64', 'bytes32', 'bytes32'], ['0x1900', resolver, expiry, keccak256(call), keccak256(answer)]))
    assert.equal(await recoverAddress({ hash, signature }), ens.info.signer)
    return decodeAbiParameters([{ type: 'bytes' }], answer)[0]
  }
  assert.equal(await lookup('addr', [namehash(name), BigInt(toCoinType(84532))]), recipient)
  assert.equal(await lookup('data', [namehash(name), 'payment-preference']), interopAddress(84532, baseSepoliaUSDC.asset))
  await assert.rejects(lookup('data', [namehash('mismatch.eth'), 'payment-preference']), /must match/)
})
