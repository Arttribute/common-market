const appParameters = ['invite', 'orgInvite', 'near', 'room', 'access', 'organization', 'pane', 'channel',
  'tab', 'area', 'collective', 'mode', 'market', 'catalog', 'session', 'agent']
const arrival = new URL(location.href)
const town = new URL(arrival)
town.pathname = '/town'
const enterTown = () => location.replace(town)

async function signedIn(path, field) {
  const response = await fetch(path, { cache: 'no-store' })
  if (!response.ok || !(await response.json())?.[field]) throw new Error('No active session')
}

if (appParameters.some(name => arrival.searchParams.has(name))) {
  enterTown()
} else if (!arrival.hash) {
  void Promise.any([
    signedIn('/api/session', 'wallet'),
    signedIn('/api/commons/account', 'account')
  ]).then(enterTown).catch(() => {})
}
