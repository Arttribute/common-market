export function sessionMessage({ wallet, chain, scope, signedAt, nonce }) {
  return ['Sign in to Common Market communities', 'Wallet ' + wallet.toLowerCase(),
    'Network ' + chain, 'Market ' + scope, 'Signed at ' + signedAt, 'Nonce ' + nonce].join('\n')
}
