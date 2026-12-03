export function presenceMessage({ kind, chain, market, round, wallet, signedAt, terms }) {
  return ['Common Market storefront ' + kind, 'Chain ' + chain, 'Collective ' + market.toLowerCase(),
    'Round ' + round, 'Wallet ' + wallet.toLowerCase(), 'Signed at ' + signedAt, ...terms].join('\n')
}
