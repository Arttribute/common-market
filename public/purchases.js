const price = amount => new Intl.NumberFormat(undefined, { maximumFractionDigits: 6, minimumFractionDigits: 2 }).format(amount / 1e6) + ' USDC'
const labels = {
  open: 'Looking for a group', negotiating: 'Bargaining', ordered: 'Offer accepted by your agent',
  'payment-review': 'Payment needs review', paid: 'Paid', withdrawn: 'Withdrawn', expired: 'Expired', closed: 'Closed'
}
export function createPurchases({ api, node, button, field, modal, actions, card, notify, formDialog, inlineForm,
  select, hasAccount, onMotion, closeDialog, onConnect, connectExternal, onBuying, onReference }) {
  let catalog = []
  const approved = new Map()
  async function products() {
    catalog = await api('/commerce/catalog')
    return catalog
  }

  function proposalCard(proposal, turn, inDashboard = false, saved) {
    const product = catalog.find(item => item.id === proposal.service)
    const supplier = proposal.supplier ?? product?.name ?? proposal.service
    const unit = proposal.unit ?? product?.unit ?? 'unit'
    const review = node('details', { class: 'purchase-review' }, node('summary', {}, 'Review buying terms'))
    const body = node('div', { class: 'purchase-review-body' })
    review.append(body)
    const link = (kind, id, label) => button(label, () => onReference({ kind, id }))
    function savedView(mandate) {
      approved.set(turn, mandate)
      review.open = true
      review.firstChild.textContent = 'Mandate saved'
      body.replaceChildren(node('p', {}, 'Your agent will start bargaining when enough buyers join.'),
        actions(link('mandate', mandate.id, 'View mandate')))
    }
    if (saved ?? approved.get(turn)) savedView(saved ?? approved.get(turn))
    else review.addEventListener('toggle', async () => {
      if (!review.open || body.childNodes.length) return
      if (!hasAccount()) {
        body.replaceChildren(node('p', {}, 'Connect your Agent Commons account to approve a purchase.'),
          button('Connect account', onConnect))
        return
      }
      body.textContent = 'Loading your buying settings…'
      try {
        const snapshot = await api('/commerce/desk')
        const existing = snapshot.mandates.find(row => row.sourceTurn === turn)
        if (existing) { savedView(existing); return }
        const product = snapshot.products.find(item => item.id === proposal.service)
        if (!product) { body.textContent = 'This supplier is unavailable.'; return }
        function paint(details) {
          if (!details.wallets.length && !details.external) {
            body.replaceChildren(node('p', {}, 'Create a test wallet to start bargaining.'),
              button('Create test wallet', async () => {
                const wallets = await api('/commerce/wallet', { body: {} })
                paint({ ...details, wallets })
              }, 'primary'))
            return
          }
          const { fields, totals } = reviewFields(details, product, proposal)
          const form = inlineForm(fields, 'Start bargaining', async data => {
            const mandate = await submitMandate(product.id, data, turn)
            savedView(mandate)
            notify('Buying mandate saved.')
          })
          totals(form)
          body.replaceChildren(form)
        }
        paint(snapshot)
      } catch (error) {
        body.replaceChildren(node('p', {}, error.message), button('Try again', () => {
          body.replaceChildren()
          review.open = false
          requestAnimationFrame(() => { review.open = true })
        }))
      }
    })
    return node('article', { class: 'desk-proposal', 'data-purchase': turn, tabindex: '-1' },
      node('header', {}, node('span', { class: 'desk-draft' }, saved || approved.has(turn) ? 'Mandate' : 'Draft'), node('strong', {}, supplier)),
      node('div', { class: 'desk-proposal-total' }, node('strong', {}, price(proposal.quantity * proposal.ceiling)), node('small', {}, 'Maximum total')),
      node('dl', {},
        node('dt', {}, 'Quantity'), node('dd', {}, proposal.quantity + ' ' + unit + (proposal.quantity === 1 ? '' : 's')),
        node('dt', {}, 'Cap per unit'), node('dd', {}, price(proposal.ceiling))),
      inDashboard && proposal.instruction ? node('p', {}, proposal.instruction) : null,
      review,
      !inDashboard && link('proposal', turn, 'View in Purchases'))
  }

  function inlineOrder(order) {
    const info = node('div', { class: 'form', role: 'status' })
    const open = () => onReference({ kind: 'order', id: order.id })
    const supplier = catalog.find(item => item.id === order.service)?.name ?? order.service
    function paint(row = order) {
      info.replaceChildren(node('p', {}, row.quantity + ' units · ' + price(row.amount)),
        row.state === 'paid'
          ? node('small', {}, 'Payment confirmed on Base Sepolia')
          : row.state && row.state !== 'waiting'
            ? node('small', {}, 'Payment status ' + row.state)
            : button('Approve ' + price(row.amount), async () => {
              const confirm = info.querySelector('button')
              confirm.disabled = true
              try {
                const payment = await api('/commerce/orders/' + order.id + '/approve', { body: {} })
                if (payment.state === 'paid') onMotion({ from: 'vault', to: order.service, role: 'treasurer' })
                paint({ ...row, ...payment })
              } catch (error) { confirm.disabled = false; notify(error.message, true) }
            }, 'primary'),
        ['settling', 'uncertain'].includes(row.state) && button('Check payment receipt', async () => {
          const result = await api('/commerce/orders/' + row.id + '/check-payment', { body: {} })
          paint(result)
        }),
        row.transaction && node('a', { class: 'button', href: 'https://sepolia.basescan.org/tx/' + row.transaction,
          target: '_blank', rel: 'noopener noreferrer' }, 'Onchain receipt'),
        button('View order in Purchases', open))
    }
    paint()
    return card('Payment approval · ' + supplier, null, info, 'desk-inline-payment')
  }

  function buying(details, drafts, focused) {
    const products = details.products
    const hasWallet = details.wallets.length > 0
    return node('div', { class: 'form' },
      drafts.length > 0 && node('section', { class: 'desk-purchases' },
        node('h3', {}, 'Buying proposals'), drafts.slice(0, 8).map(item => proposalCard(item.proposal, item.turn, true, details.mandates.find(row => row.sourceTurn === item.turn)))),
      !hasAccount() && card('Connect your account to buy', 'Verified account linking connects your buying agent and its spending permissions.',
        actions(button('Connect account', onConnect))),
      hasAccount() && !hasWallet && card('Your agent’s test wallet', 'Create a Base Sepolia wallet for USDC purchases.',
        actions(button('Create test wallet', async () => { await api('/commerce/wallet', { body: {} }); await onBuying() }))),
      hasWallet && card('Base Sepolia wallets', 'Fund one of these agent wallets with test USDC before authorizing a purchase.',
        node('div', { class: 'desk-wallets' }, details.wallets.map(wallet => node('code', {}, wallet.address)))),
      hasAccount() && card('External agent', details.external ? details.external.name + ' · ' + details.external.wallet
        : 'Connect a wallet you control to give an external agent access to its market orders.',
      actions(button(details.external ? 'Rotate connection key' : 'Connect external agent', connectExternal),
        details.external && button('Revoke', async () => {
          await api('/commerce/external/revoke', { body: {} }); await onBuying()
        }))),
      products.map(product => card(product.name, price(product.listPrice) + ' list price per ' + product.unit,
        actions(button('Set buying mandate', () => newMandate(product.id), 'primary', !hasWallet && !details.external)))),
      details.mandates.length > 0 && node('h3', {}, 'Mandates'),
      details.mandates.map(row => node('article', { class: 'desk-line', 'data-purchase': row.id, tabindex: '-1' },
        node('div', {}, node('strong', {}, (products.find(item => item.id === row.service)?.name ?? row.service) + ' · ' + row.quantity),
          node('small', {}, (labels[row.status] ?? row.status) + ' · ' + price(row.quantity * row.ceiling) + ' total cap'),
          row.instruction && row.id === focused?.id && node('small', {}, row.instruction)),
        ['open', 'negotiating', 'ordered', 'payment-review'].includes(row.status) && button('Withdraw', async () => {
          await api('/commerce/mandates/' + row.id + '/withdraw', { body: {} })
          await onBuying()
        }))),
      details.orders.length > 0 && node('h3', {}, 'Orders'),
      details.orders.map(order => orderCard(order, products)))
  }

  function orderCard(order, products) {
    const product = products.find(item => item.id === order.service)
    const element = card(product?.name ?? order.service, order.quantity + ' units · ' + price(order.amount), node('div', { class: 'form' },
      node('small', {}, order.state === 'paid' ? 'Paid on Base Sepolia · ' + order.remaining + ' market units available'
        : order.state === 'waiting' ? 'Waiting for payment' : order.state),
      order.workStatus && node('small', {}, 'Agent workload · ' + order.workStatus),
      actions(
        order.state === 'waiting' && !order.external && button('Approve ' + price(order.amount), async () => {
          const result = await api('/commerce/orders/' + order.id + '/approve', { body: {} })
          if (result.state === 'paid') onMotion({ from: 'vault', to: order.service, role: 'treasurer' })
          notify(result.state === 'paid' ? 'USDC payment confirmed.' : 'Payment needs review. Check your agent wallet.')
          await onBuying()
        }, 'primary'),
        order.state === 'paid' && order.remaining > 0 && button(order.service === 'inference' ? 'Use a model credit' : 'Run a compute job', () => useOrder(order), 'primary'),
        ['uncertain', 'settling'].includes(order.state) && button('Check payment', async () => {
          const refreshed = await api('/commerce/orders/' + order.id + '/check-payment', { body: {} })
          notify(refreshed.state === 'paid' ? 'USDC payment confirmed.' : 'Settlement is still being checked.')
          await onBuying()
        }),
        order.state === 'paid' && order.service === 'inference' && button('Create API key', async () => {
          const result = await api('/commerce/orders/' + order.id + '/router-key', { body: {} })
          modal('CommonRouter API key', node('div', { class: 'form' }, node('p', {}, 'This key expires after 24 hours. Copy it now to connect an external agent.'),
            node('code', { class: 'desk-key' }, result.key),
            node('small', {}, 'Model API ' + result.endpoint),
            node('small', {}, 'Use order ' + order.id + ' in the X-Common-Router-Order request header.'),
            actions(button('Copy key', async () => { await navigator.clipboard.writeText(result.key); notify('API key copied.') }),
              button('Return to your orders', () => onBuying()))))
        }),
        order.transaction && node('a', { class: 'button', href: 'https://sepolia.basescan.org/tx/' + order.transaction,
          target: '_blank', rel: 'noopener noreferrer' }, 'Onchain receipt')),
      order.result?.text && node('p', { class: 'desk-result' }, order.result.text)))
    element.dataset.purchase = order.id
    element.tabIndex = -1
    return element
  }

  function reviewFields(snapshot, product, proposed) {
    const total = node('p', { class: 'desk-mandate-total', role: 'status' })
    const fields = [
      field('Quantity', 'quantity', { type: 'number', min: 1, max: product.maxQuantity ?? 12, value: proposed.quantity ?? 2, required: true }),
      field('Maximum USDC per ' + product.unit, 'cap', { type: 'number', min: .000001, max: product.listPrice / 1e6,
        step: .000001, value: (proposed.ceiling ?? product.listPrice) / 1e6, required: true }),
      select('Agent wallet', 'wallet', [...snapshot.wallets.map(item => [item.id, item.label || item.address]),
        ...(snapshot.external ? [['external', snapshot.external.name + ' · external wallet']] : [])]),
      node('label', {}, 'Buying preferences', node('textarea', { name: 'instruction', rows: 2, maxlength: 600 }, proposed.instruction ?? '')),
      total,
      field('Allow automatic payment within this cap for 12 hours', 'automatic', { type: 'checkbox' })
    ]
    function totals(form) {
      function update() {
        const maximum = Number(form.elements.quantity.value) * Math.round(Number(form.elements.cap.value) * 1e6)
        total.textContent = 'Maximum total ' + price(maximum)
        form.elements.cap.setCustomValidity(proposed.budget && maximum > proposed.budget
          ? 'Keep the total within the proposed ' + price(proposed.budget) + ' budget.' : '')
      }
      form.addEventListener('input', update)
      update()
    }
    return { fields, totals }
  }

  function submitMandate(service, data, sourceTurn) {
    return api('/commerce/mandates', { body: { service, quantity: Number(data.get('quantity')),
      ceiling: Math.round(Number(data.get('cap')) * 1e6), wallet: data.get('wallet'),
      external: data.get('wallet') === 'external', sourceTurn,
      instruction: data.get('instruction'), automatic: data.has('automatic') } })
  }

  async function newMandate(service) {
    if (!hasAccount()) return onConnect()
    const snapshot = await api('/commerce/desk')
    const product = snapshot.products.find(item => item.id === service)
    if (!product) throw new Error('This supplier is unavailable.')
    if (!snapshot.wallets.length && !snapshot.external) { await onBuying(); return }
    const { fields, totals } = reviewFields(snapshot, product, {})
    formDialog('Buying mandate · ' + product.name, [
      node('p', {}, 'Your agent will look for other buyers and evaluate the group offer against these terms.'),
      ...fields
    ], 'Start bargaining', async data => {
      await submitMandate(service, data)
      notify('Buying mandate saved.')
      await onBuying()
    }, totals)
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
        actions(button('Return to your orders', () => onBuying()), button('Close', closeDialog))))
      return { keepOpen: true }
    })
  }

  function marketCards(items) {
    return items.map(item => {
      const element = card(item.name, price(item.listPrice) + ' list price per ' + item.unit,
        actions(button('Bargain with my agent', () => newMandate(item.id), 'primary')))
      element.id = 'market-service-' + item.id
      element.tabIndex = -1
      return element
    })
  }

  return { products, buying, marketCards, proposalCard, inlineOrder }
}
