export function createLiveConnection({ onConnection, onEvent }) {
  let config = null
  let rooms = []
  let socket
  let ready = false
  let connected = false
  let keepAlive
  let reconnect
  let retries = 0
  const subscriptions = new Map()

  function status(next) {
    if (connected === next) return
    connected = next
    onConnection(next)
  }

  function reset() {
    clearTimeout(keepAlive)
    clearTimeout(reconnect)
    reconnect = null
    ready = false
    subscriptions.clear()
    status(false)
  }

  function syncSubscriptions() {
    if (!ready) return
    for (const [room, { id }] of subscriptions) {
      if (rooms.includes(room)) continue
      socket.send(JSON.stringify({ type: 'unsubscribe', id }))
      subscriptions.delete(room)
    }
    for (const room of rooms) {
      if (subscriptions.has(room)) continue
      const id = crypto.randomUUID()
      subscriptions.set(room, { id, active: false })
      socket.send(JSON.stringify({ type: 'subscribe', id, channel: '/town/' + config.scope + '/' + room,
        authorization: { host: config.host, 'x-api-key': config.key } }))
    }
    status(rooms.every(room => subscriptions.get(room)?.active))
  }

  function connect() {
    if (!config || socket || reconnect) return
    const authorization = btoa(JSON.stringify({ host: config.host, 'x-api-key': config.key }))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    const current = new WebSocket('wss://' + config.realtime + '/event/realtime', ['aws-appsync-event-ws', 'header-' + authorization])
    socket = current
    const watch = ms => {
      clearTimeout(keepAlive)
      keepAlive = setTimeout(() => current.close(), ms)
    }
    let timeout = 90000
    watch(10000)
    current.onopen = () => current.send(JSON.stringify({ type: 'connection_init' }))
    current.onmessage = ({ data }) => {
      if (socket !== current) return
      let response
      try { response = JSON.parse(data) } catch { return }
      if (response.type === 'connection_ack') {
        timeout = response.connectionTimeoutMs || timeout
        watch(timeout)
        ready = true
        syncSubscriptions()
      } else if (response.type === 'ka') watch(timeout)
      else if (response.type === 'connection_error' || response.type === 'subscribe_error') current.close()
      else if (response.type === 'subscribe_success' || response.type === 'data') {
        const match = [...subscriptions].find(([, resource]) => resource.id === response.id)
        if (!match) return
        const [room, resource] = match
        if (response.type === 'subscribe_success') {
          resource.active = true
          if (rooms.every(item => subscriptions.get(item)?.active)) { retries = 0; status(true) }
        } else {
          const events = Array.isArray(response.event) ? response.event : [response.event]
          for (const value of events) {
            let event
            try { event = typeof value === 'string' ? JSON.parse(value) : value } catch { continue }
            if (event?.type) onEvent(room, event.type)
          }
        }
      }
    }
    current.onclose = () => {
      if (socket !== current) return
      socket = null
      reset()
      if (config) reconnect = setTimeout(() => { reconnect = null; connect() }, Math.min(25000, 1000 * 2 ** retries++))
    }
  }

  function configure(next, collective, community) {
    rooms = ['neighborhood', 'commerce', ...(collective ? [collective.toLowerCase()] : []), ...(community ? ['c-' + community] : [])]
    if (next?.key !== config?.key || next?.realtime !== config?.realtime || next?.scope !== config?.scope) {
      const previous = socket
      socket = null
      config = next
      reset()
      previous?.close()
    }
    if (config) { syncSubscriptions(); connect() }
  }

  return { configure }
}
