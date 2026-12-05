export function recommendationMessage({ action, chain, market, round, wallet, signedAt, kind, target, reason, support }) {
  return ['Common Market recommendation', 'Action ' + action, 'Chain ' + chain,
    'Collective ' + market.toLowerCase(), 'Round ' + round, 'Wallet ' + wallet.toLowerCase(),
    'Signed at ' + signedAt, 'Target ' + kind + ' ' + target.toLowerCase(),
    action === 'nominate' ? 'Reason ' + JSON.stringify(reason) : 'Support ' + support].join('\n')
}
