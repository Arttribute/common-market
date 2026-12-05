import { encodeFunctionData, getAddress, isAddress, toHex, zeroAddress } from 'viem'
import { PRICE_TICK } from './chain.mjs'

export function actionArgs(action, input, round) {
  const fail = message => { throw Object.assign(new Error(message), { statusCode: 400 }) }
  const uint = (value, label, max = 2 ** 32 - 1) => {
    if (!Number.isInteger(value) || value < 1 || value > max) fail('Check ' + label + '.')
    return value
  }
  const address = (value, label) => {
    if (typeof value !== 'string' || !isAddress(value)) fail('Check the ' + label + ' address.')
    return getAddress(value)
  }
  const bytes32 = (value, label) => {
    if (typeof value !== 'string' || !/^0x[0-9a-f]{64}$/i.test(value)) fail('Check ' + label + '.')
    return value
  }
  const flag = value => {
    if (typeof value !== 'boolean') fail('Select a value for the rule.')
    return value
  }
  switch (action) {
    case 'openRound':
      return { args: [BigInt(uint(input.deadline, 'the deadline', 2 ** 40)), uint(input.minimumMembers, 'minimum members', 32)] }
    case 'admit':
      return { args: [address(input.owner, 'participant'), bytes32(input.person, 'the credential')] }
    case 'setMemberActive':
      return { args: [address(input.owner, 'member'), flag(input.active)] }
    case 'setSupplier':
      return { args: [address(input.supplier, 'supplier'), flag(input.allowed)] }
    case 'commit': {
      const packs = uint(input.packs, 'the number of packs')
      const price = uint(input.price, 'the maximum price')
      return {
        args: [round, input.delegate ? address(input.delegate, 'delegate') : zeroAddress, packs, price,
          uint(input.latency, 'maximum latency'), flag(input.retention)],
        value: BigInt(packs) * BigInt(price) * PRICE_TICK
      }
    }
    case 'submitQuote':
      return { args: [
        round, bytes32(input.revision, 'the bid revision'), uint(input.price, 'the price'),
        uint(input.minPacks, 'minimum packs'), uint(input.maxPacks, 'maximum packs'),
        uint(input.latency, 'latency'), flag(input.retention)
      ] }
    case 'reviewQuote':
      return { args: [round, bytes32(input.quote, 'the quote'), flag(input.approved)] }
    case 'acceptQuote':
      return { args: [round, bytes32(input.quote, 'the quote'), address(input.owner, 'owner')] }
    case 'voteStrike':
      return { args: [round, flag(input.support)] }
    case 'settle':
      return { args: [round, bytes32(input.quote, 'the quote')] }
    case 'expire':
    case 'revoke':
    case 'revokeDelegate':
    case 'beginBidding':
      return { args: [round] }
    case 'withdraw':
      return { args: [] }
    default:
      return fail('Unknown market action.')
  }
}

const errorMessages = {
  Unauthorized: 'This wallet does not have permission for that action.',
  InvalidTerms: 'Check the price, quantity, deadline and escrow.',
  RoundClosed: 'The round is outside the required phase.',
  InsufficientDemand: 'The funded or accepted commitments do not meet the required volume.',
  DuplicatePerson: 'A wallet is already registered for that participant.',
  AlreadyCommitted: 'This participant has already committed to this round.',
  CapacityReached: 'This round reached its capacity.',
  IncumbentSuspended: 'The strike suspends payments to this supplier for this renewal.',
  MandateMismatch: 'The offer is outside the buyer’s mandate.',
  QuoteUnavailable: 'The offer is unavailable or has not passed review.'
}

export async function prepareAction({ client, abi, market, wallet, action, input, round }) {
  const { args, value = 0n } = actionArgs(action, input, round)
  try {
    await client.simulateContract({ account: wallet, address: market, abi, functionName: action, args, value })
  } catch (error) {
    const name = error.walk?.(item => item.name === 'ContractFunctionRevertedError')?.data?.errorName
    if (errorMessages[name]) throw Object.assign(new Error(errorMessages[name]), { statusCode: 409 })
    const message = error.shortMessage || error.message
    if (/insufficient funds|insufficient balance/i.test(message)) {
      throw Object.assign(new Error('This wallet needs test funds for escrow and gas.'), { statusCode: 409 })
    }
    throw error
  }
  return {
    from: wallet, to: market,
    data: encodeFunctionData({ abi, functionName: action, args }),
    value: toHex(value)
  }
}
