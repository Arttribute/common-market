const price = amount => new Intl.NumberFormat(undefined, { maximumFractionDigits: 6, minimumFractionDigits: 2 }).format(amount / 1e6) + ' USDC'
const labels = {
  open: 'Looking for a group', negotiating: 'Bargaining', ordered: 'Offer accepted by your agent',
  'payment-review': 'Payment needs review', paid: 'Paid', withdrawn: 'Withdrawn', expired: 'Expired', closed: 'Closed'
}

export function createDeskUI({ api, node, button, field, modal, actions, card, notify, formDialog, select,
  currentAgent, hasAccount, onAccess, onMotion, close, onConnect, connectExternal }) {
  let panelName = 'chat'
  let active
  let catalog = []
  let view = 0

  async function products() {
    catalog = await api('/commerce/catalog')
    return catalog
  }

  function controls(activePanel) {
    return node('nav', { class: 'desk-tabs', 'aria-label': 'Agent desk sections' },
      ['Chat', 'Buying', 'Access'].map(label => node('button', { class: 'button', type: 'button',
        'aria-pressed': String(label.toLowerCase() === activePanel),
        onclick: () => void open(label.toLowerCase()).catch(error => notify(error.message, true))
      }, label)))
  }

  function updateHeading(contents, tab) {
    modal(active.agent.name, node('div', { class: 'desk' }, controls(tab), contents))
  }

  async function open(tab = 'chat') {
    const currentView = ++view
    active = currentAgent()
    if (!active && tab === 'buying' && hasAccount()) active = { agent: { name: 'Agent buying desk' } }
    if (!active || (!currentAgent() && tab !== 'buying')) return onConnect()
    panelName = tab
    const id = encodeURIComponent(active.agent.id)
    const options = { token: active.token }
    if (tab === 'access') return updateHeading(onAccess(id, options), tab)
    if (tab === 'buying') {
      const details = hasAccount() ? await api('/commerce/desk') : { products: await products(), wallets: [], mandates: [], orders: [] }
      if (panelName === tab) updateHeading(buying(details), tab)
      return
    }
    const thread = await api('/agents/' + id + '/desk', options)
    if (currentView !== view) return
    let messages = thread.messages
    let pending = thread.pending
    let timer
    let submitting = false
    let draft = null
    const log = node('div', { class: 'desk-thread', role: 'log', 'aria-label': 'Chat messages' })
    const displayed = () => currentView === view && Boolean(log.closest('dialog')?.open)
    function paint() {
      const shown = pending && pending.state !== 'review' ? [...messages, { role: 'user', text: pending.text }] : messages
      log.replaceChildren(...(shown.length ? shown.map(message) : [
        node('p', { class: 'empty' }, 'Ask your agent to compare offers, check an order, or suggest a buying mandate.')
      ]))
      log.scrollTop = log.scrollHeight
    }
    function message(item) {
      return node('article', { class: 'desk-message ' + item.role },
        node('strong', {}, item.role === 'user' ? 'You' : active.agent.name),
        node('p', {}, item.text),
        item.proposal && button('Review proposed purchase', () => newMandate(item.proposal.service, item.proposal)),
        item.queued && button('View queued workload', () => open('buying')))
    }
    const input = node('textarea', { name: 'message', rows: 3, required: true, maxlength: 2000,
      placeholder: 'What should your agent work on?', 'aria-label': 'Message your agent' })
    const send = node('button', { type: 'submit', class: 'button primary' }, 'Send message')
    const status = node('small', { role: 'status' })
    const authorization = node('input', { type: 'checkbox', name: 'use-paid' })
    const form = node('form', { class: 'form desk-composer' }, input,
      hasAccount() && node('label', { class: 'check' }, authorization, 'Allow this message to use one purchased unit'),
      actions(send, status))
    const deskPath = '/agents/' + id + '/desk'

    function showPending() {
      clearTimeout(timer)
      const waiting = Boolean(pending && pending.state !== 'review')
      send.disabled = input.disabled = authorization.disabled = waiting || submitting
      if (pending?.state === 'review') {
        if (!input.value) {
          input.value = pending.text
          authorization.checked = pending.usePaid === true
        }
        status.textContent = 'Your message is saved. You can edit it and send it again.'
      } else if (waiting) {
        status.textContent = pending.state === 'sending' ? 'Your agent is working…'
          : pending.reason === 'concurrency' ? 'Message queued. It will send when an agent run slot opens.'
            : 'Message queued. It will send when Agent Commons accepts requests again.'
        timer = setTimeout(resume, Math.max(1500, Math.min(60000, Date.parse(pending.retryAt) - Date.now())))
      } else if (!submitting) status.textContent = ''
      paint()
    }

    function merge(result) {
      pending = result.pending ?? null
      messages = [...messages, ...result.messages.filter(item => !item.turn ||
        !messages.some(previous => previous.turn === item.turn && previous.role === item.role))]
    }

    async function resume() {
      if (!displayed() || !pending) return
      if (Date.parse(pending.retryAt) > Date.now()) { showPending(); return }
      try {
        const result = await api(deskPath + '/resume', { ...options, body: { turnId: pending.id } })
        if (!displayed()) return
        merge(result)
        showPending()
      } catch (error) {
        if (!displayed()) return
        if (error.status === 409 || error.status === 429) {
          timer = setTimeout(resume, 5000)
          return
        }
        const saved = await api(deskPath, options).catch(() => null)
        if (!displayed()) return
        if (saved) {
          messages = saved.messages
          pending = saved.pending ?? null
          showPending()
        } else status.textContent = 'Your message is saved. Reopen the agent desk to check its status.'
      }
    }

    form.addEventListener('submit', async event => {
      event.preventDefault()
      if (send.disabled || !input.value.trim()) return
      const text = input.value.trim()
      const usePaid = authorization.checked
      if (draft?.text !== text || draft?.usePaid !== usePaid) draft = { turnId: crypto.randomUUID(), text, usePaid }
      submitting = true
      send.disabled = input.disabled = authorization.disabled = true
      status.textContent = 'Your agent is working…'
      try {
        const result = await api(deskPath, { ...options, body: draft })
        if (!displayed()) return
        merge(result)
        draft = null
        input.value = ''
        authorization.checked = false
        submitting = false
        showPending()
      } catch (error) {
        if (!displayed()) return
        if (error.status) draft = null
        submitting = false
        send.disabled = input.disabled = authorization.disabled = false
        status.textContent = error.message
      }
    })
    updateHeading(node('div', { class: 'form' }, log, form), tab)
    showPending()
  }

  function buying(details) {
    const products = details.products
    const hasWallet = details.wallets.length > 0
    return node('div', { class: 'form' },
      !hasAccount() && card('Connect your account to buy', 'Verified account linking connects your buying agent and its spending permissions.',
        actions(button('Connect account', onConnect))),
      hasAccount() && !hasWallet && card('Your agent’s test wallet', 'Create a Base Sepolia wallet for USDC purchases.',
        actions(button('Create test wallet', async () => { await api('/commerce/wallet', { body: {} }); await open('buying') }))),
      hasWallet && card('Base Sepolia wallets', 'Fund one of these agent wallets with test USDC before authorizing a purchase.',
        node('div', { class: 'desk-wallets' }, details.wallets.map(wallet => node('code', {}, wallet.address)))),
      hasAccount() && card('External agent', details.external ? details.external.name + ' · ' + details.external.wallet
        : 'Connect a wallet you control to give an external agent access to its market orders.',
      actions(button(details.external ? 'Rotate connection key' : 'Connect external agent', connectExternal),
        details.external && button('Revoke', async () => {
          await api('/commerce/external/revoke', { body: {} }); await open('buying')
        }))),
      products.map(product => card(product.name, price(product.listPrice) + ' list price per ' + product.unit,
        actions(button('Set buying mandate', () => newMandate(product.id), 'primary', !hasWallet && !details.external)))),
      details.mandates.length > 0 && node('h3', {}, 'Mandates'),
      details.mandates.map(row => node('article', { class: 'desk-line' },
        node('div', {}, node('strong', {}, (products.find(item => item.id === row.service)?.name ?? row.service) + ' · ' + row.quantity),
          node('small', {}, (labels[row.status] ?? row.status) + ' · ' + price(row.ceiling) + ' cap per unit')),
        ['open', 'negotiating', 'ordered', 'payment-review'].includes(row.status) && button('Withdraw', async () => {
          await api('/commerce/mandates/' + row.id + '/withdraw', { body: {} })
          await open('buying')
        }))),
      details.orders.length > 0 && node('h3', {}, 'Orders'),
      details.orders.map(order => orderCard(order, products)))
  }

  function orderCard(order, products) {
    const product = products.find(item => item.id === order.service)
    return card(product?.name ?? order.service, order.quantity + ' units · ' + price(order.amount), node('div', { class: 'form' },
      node('small', {}, order.state === 'paid' ? 'Paid on Base Sepolia · ' + order.remaining + ' market units available'
        : order.state === 'waiting' ? 'Waiting for payment' : order.state),
      order.workStatus && node('small', {}, 'Agent workload · ' + order.workStatus),
      actions(
        order.state === 'waiting' && !order.external && button('Approve ' + price(order.amount), async () => {
          const result = await api('/commerce/orders/' + order.id + '/approve', { body: {} })
          if (result.state === 'paid') onMotion({ from: 'vault', to: order.service, role: 'treasurer' })
          notify(result.state === 'paid' ? 'USDC payment confirmed.' : 'Payment needs review. Check your agent wallet.')
          await open('buying')
        }, 'primary'),
        order.state === 'paid' && order.remaining > 0 && button(order.service === 'inference' ? 'Use a model credit' : 'Run a compute job', () => useOrder(order), 'primary'),
        ['uncertain', 'settling'].includes(order.state) && button('Check payment', async () => {
          const refreshed = await api('/commerce/orders/' + order.id + '/check-payment', { body: {} })
          notify(refreshed.state === 'paid' ? 'USDC payment confirmed.' : 'Settlement is still being checked.')
          await open('buying')
        }),
        order.state === 'paid' && order.service === 'inference' && button('Create API key', async () => {
          const result = await api('/commerce/orders/' + order.id + '/router-key', { body: {} })
          modal('CommonRouter API key', node('div', { class: 'form' }, node('p', {}, 'This key expires after 24 hours. Copy it now to connect an external agent.'),
            node('code', { class: 'desk-key' }, result.key),
            node('small', {}, 'Model API ' + result.endpoint),
            node('small', {}, 'Use order ' + order.id + ' in the X-Common-Router-Order request header.'),
            actions(button('Copy key', async () => { await navigator.clipboard.writeText(result.key); notify('API key copied.') }),
              button('Return to your orders', () => open('buying')))))
        }),
        order.transaction && node('a', { class: 'button', href: 'https://sepolia.basescan.org/tx/' + order.transaction,
          target: '_blank', rel: 'noopener noreferrer' }, 'Onchain receipt')),
      order.result?.text && node('p', { class: 'desk-result' }, order.result.text)))
  }

  async function newMandate(service, proposed = {}) {
    if (!hasAccount()) return onConnect()
    const snapshot = await api('/commerce/desk')
    const product = snapshot.products.find(item => item.id === service)
    if (!product) throw new Error('This supplier is unavailable.')
    if (!snapshot.wallets.length && !snapshot.external) { await open('buying'); return }
    formDialog('Buying mandate · ' + product.name, [
      node('p', {}, 'Your agent will look for at least one more buyer and evaluate the group offer against your terms. Prices are in test USDC.'),
      field('Quantity', 'quantity', { type: 'number', min: 1, max: 12, value: proposed.quantity ?? 2, required: true }),
      field('Maximum USDC per ' + product.unit, 'cap', { type: 'number', min: .000001, max: product.listPrice / 1e6,
        step: .000001, value: (proposed.ceiling ?? product.listPrice) / 1e6, required: true }),
      select('Agent wallet', 'wallet', [...snapshot.wallets.map(item => [item.id, item.label || item.address]),
        ...(snapshot.external ? [['external', snapshot.external.name + ' · external wallet']] : [])]),
      node('label', {}, 'Preferences', node('textarea', { name: 'instruction', rows: 3, maxlength: 600 }, proposed.instruction ?? '')),
      field('Let my agent pay within this cap for 12 hours', 'automatic', { type: 'checkbox' })
    ], 'Start bargaining', async data => {
      await api('/commerce/mandates', { body: { service, quantity: Number(data.get('quantity')),
        ceiling: Math.round(Number(data.get('cap')) * 1e6), wallet: data.get('wallet'),
        external: data.get('wallet') === 'external',
        instruction: data.get('instruction'), automatic: data.has('automatic') } })
      notify('Mandate saved. Your agent will negotiate when a second buyer is ready.')
      await open('buying')
      return { keepOpen: true }
    })
  }

  async function useOrder(order) {
    const inference = order.service === 'inference'
    const models = inference ? await api('/commerce/models') : []
    if (inference && !models.length) throw new Error('CommonRouter has no models available right now.')
    formDialog(inference ? 'Use a CommonRouter credit' : 'Use a Common OS compute minute', [
      inference ? select('Model', 'model', models.map(model => [model.id, model.name || model.id]))
        : select('Workload', 'operation', [['sha256', 'SHA-256 checksum'], ['statistics', 'Summary statistics']]),
      node('label', {}, inference ? 'Prompt' : 'Input', node('textarea', { name: 'prompt', rows: 4, required: true, maxlength: inference ? 1600 : 850 }))
    ], 'Run paid workload', async data => {
      const result = await api('/commerce/orders/' + order.id + '/use', { body: {
        prompt: data.get('prompt'), ...(inference ? { model: data.get('model') } : { operation: data.get('operation') })
      } })
      onMotion({ from: order.service, to: 'home', role: 'inference' })
      modal(inference ? result.model : 'Common OS result', node('div', { class: 'form' },
        node('p', { class: 'desk-result' }, result.text),
        result.computer && node('small', {}, 'Runtime ' + result.computer),
        actions(button('Return to your orders', () => open('buying')), button('Close', close))))
      return { keepOpen: true }
    })
  }

  function marketCards(items) {
    return items.map(item => card(item.name, price(item.listPrice) + ' list price per ' + item.unit,
      actions(button('Bargain with my agent', () => newMandate(item.id), 'primary'))))
  }

  return { open, products, marketCards }
}
