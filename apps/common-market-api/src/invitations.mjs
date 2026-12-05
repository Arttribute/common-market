import { isAddress } from 'viem'

export function invitationRules(input, fail) {
  const days = input.days ?? 7
  if (![1, 7, 30].includes(days)) fail('Choose an invitation lifetime of 1, 7 or 30 days.', 400)
  const wallet = input.wallet || null
  if (wallet && (typeof wallet !== 'string' || !isAddress(wallet))) fail('Use a valid recipient wallet address.', 400)
  return { expires: new Date(Date.now() + days * 86400000), wallet: wallet?.toLowerCase() ?? null,
    label: typeof input.label === 'string' ? input.label.trim().slice(0, 64) : '' }
}
