const price = amount => new Intl.NumberFormat(undefined, { maximumFractionDigits: 6, minimumFractionDigits: 2 }).format(amount / 1e6) + ' USDC'
const labels = {
  open: 'Looking for a group', negotiating: 'Bargaining', ordered: 'Offer accepted by your agent',
  'payment-review': 'Payment needs review', paid: 'Paid', withdrawn: 'Withdrawn', expired: 'Expired', closed: 'Closed'
}
export function createPurchases({ api, node, button, field, modal, actions, card, notify, formDialog, inlineForm,
  select, hasAccount, onMotion, closeDialog, onConnect, connectExternal, onBuying, onReference }) {
  let catalog = []
  async function products() {
    catalog = await api('/commerce/catalog')
    return catalog
  }

  function proposalCard(proposal, turn, inDashboard = false, saved, expanded = false) {
    const product = catalog.find(item => item.id === proposal.service)
    const supplier = proposal.supplier ?? product?.name ?? proposal.service
    const unit = proposal.unit ?? product?.unit ?? 'unit'
    const summary = node('summary', {}, saved ? 'View purchase progress' : 'Review buying terms')
    const review = node('details', { class: 'purchase-review' }, summary)
    const body = node('div', { class: 'purchase-review-body' })
    review.append(body)
    const link = (kind, id, label) => button(label, () => onReference({ kind, id }))
    function prepared(order) {
      summary.textContent = 'Payment details'
      body.replaceChildren(inlineOrder(order))
    }
    function savedView(mandate, product) {
      summary.textContent = 'View purchase progress'
      body.replaceChildren(node('div', { class: 'form' },
        node('p', {}, mandate.status === 'open' && !expired(mandate)
          ? 'Your agent is waiting for ' + product.minimumBuyers + ' funded buyers.' : mandateStatus(mandate)),
        actions(convertButton(mandate, product, prepared), link('mandate', mandate.id, 'View mandate'))))
    }
    review.addEventListener('toggle', async () => {
      if (!review.open || body.childNodes.length) return
      if (!hasAccount()) {
        body.replaceChildren(node('p', {}, 'Connect your Agent Commons account to approve a purchase.'),
          button('Connect account', onConnect))
        return
      }
      body.textContent = 'Loading your buying settings…'
      try {
        const snapshot = await api('/commerce/desk')
        const product = snapshot.products.find(item => item.id === proposal.service)
        if (!product) { body.textContent = 'This supplier is unavailable.'; return }
        const saved = snapshot.mandates.find(row => row.sourceTurn === turn) ?? snapshot.mandates.find(row => row.service === product.id
          && ['open', 'negotiating', 'ordered', 'payment-review'].includes(row.status) && !expired(row))
        if (saved) {
          const order = snapshot.orders.find(row => row.mandate === saved.id)
          if (order) { prepared(order); return }
          if (saved.mode === 'direct' && saved.status === 'ordered' && !expired(saved) && saved.sourceTurn === turn) {
            body.replaceChildren(button('Resume checkout', async () => prepared(await submitDirect(product, { sourceTurn: turn })), 'primary'))
            return
          }
          savedView(saved, product)
          return
        }
        showTerms(body, snapshot, product, proposal, turn, prepared, mandate => savedView(mandate, product))
      } catch (error) {
        body.replaceChildren(node('p', {}, error.message), button('Try again', () => {
          body.replaceChildren()
          review.open = false
          requestAnimationFrame(() => { review.open = true })
        }))
      }
    })
    review.open = expanded
    return node('article', { class: 'desk-proposal', 'data-purchase': turn, tabindex: '-1' },
      node('header', {}, node('span', { class: 'desk-draft' }, saved ? (saved.mode === 'direct' ? 'Checkout' : 'Mandate') : 'Draft'), node('strong', {}, supplier)),
      node('div', { class: 'desk-proposal-total' }, node('strong', {}, price(proposal.quantity * proposal.ceiling)), node('small', {}, 'Maximum total')),
      node('dl', {},
        node('dt', {}, 'Quantity'), node('dd', {}, proposal.quantity + ' ' + unit + (proposal.quantity === 1 ? '' : 's')),
        node('dt', {}, 'Cap per unit'), node('dd', {}, price(proposal.ceiling))),
      inDashboard && proposal.instruction ? node('p', {}, proposal.instruction) : null,
      review,
      !inDashboard && link('proposal', turn, 'View in Purchases'))
  }

  const expired = row => row.expires && new Date(row.expires) <= new Date()
  const waiting = row => row.state === 'waiting' && !expired(row)
  const mandateStatus = row => ['open', 'ordered', 'negotiating', 'payment-review'].includes(row.status) && expired(row) ? 'Expired'
    : row.mode === 'direct' && row.status === 'ordered' ? 'Ready for payment' : labels[row.status] ?? row.status

  function convertButton(row, product, onOrder) {
    if (row.status !== 'open' || expired(row) || !product || product.listPrice > row.ceiling) return null
    return button('Buy now instead', async () => onOrder(await submitDirect(product, { mandate: row.id })), 'primary')
  }

  function copyCheckout(order) {
    return order.checkout && button('Copy x402 checkout URL', async () => {
      await navigator.clipboard.writeText(order.checkout)
      notify('Checkout URL copied for your external agent.')
    })
  }

  async function approveOrder(order) {
    const result = await api('/commerce/orders/' + order.id + '/approve', { body: {} })
    if (result.state === 'paid') onMotion({ from: 'vault', to: order.service, role: 'treasurer' })
    return result
  }

  function usePaid(order) {
    return order.state === 'paid' && order.remaining > 0 && button(order.service === 'inference' ? 'Use a model credit' : 'Run a compute job',
      () => useOrder(order), 'primary')
  }

  function inlineOrder(order) {
    const info = node('div', { class: 'form' })
    const open = () => onReference({ kind: 'order', id: order.id })
    const supplier = catalog.find(item => item.id === order.service)?.name ?? order.service
    function paint(row = order) {
      const unit = catalog.find(item => item.id === row.service)?.unit ?? (row.service === 'compute' ? 'compute minute' : 'model credit')
      const feedback = node('small', { role: 'status' })
      const confirm = waiting(row) && !row.external && button('Approve & pay ' + price(row.amount), async () => {
        confirm.disabled = true
        feedback.textContent = 'Confirming your wallet payment…'
        try {
          const payment = await approveOrder(row)
          paint(payment)
          if (payment.state === 'waiting') info.querySelector('[role=status]').textContent = 'Payment needs review. Check your agent wallet and try again.'
        } catch (error) { confirm.disabled = false; feedback.textContent = error.message }
      }, 'primary')
      info.replaceChildren(...[node('p', {}, row.quantity + ' ' + unit + (row.quantity === 1 ? '' : 's') + ' · ' + price(row.amount)),
        row.state === 'paid'
          ? node('small', {}, 'Payment confirmed on Base Sepolia · ' + row.remaining + ' units ready to use')
          : node('small', {}, waiting(row) ? 'Pay the exact total in test USDC on Base Sepolia.'
            : row.state === 'waiting' ? 'This checkout expired. Start a new purchase from the catalog.' : 'Payment status ' + row.state),
        waiting(row) && row.payer && node('code', { class: 'desk-wallets' }, row.payer),
        confirm, waiting(row) && copyCheckout(row), feedback, usePaid(row),
        ['settling', 'uncertain'].includes(row.state) && button('Check payment receipt', async () => {
          const result = await api('/commerce/orders/' + row.id + '/check-payment', { body: {} })
          paint(result)
        }),
        row.transaction && node('a', { class: 'button', href: 'https://sepolia.basescan.org/tx/' + row.transaction,
          target: '_blank', rel: 'noopener noreferrer' }, 'Onchain receipt'),
        button('View order in Purchases', open)].filter(Boolean))
    }
    paint()
    return card('Payment approval · ' + supplier, null, info, 'desk-inline-payment')
  }

  function buying(details, drafts, focused) {
    const products = details.products
    const hasWallet = details.wallets.length > 0
    return node('div', { class: 'form' },
      drafts.length > 0 && node('section', { class: 'desk-purchases' },
        node('h3', {}, 'Buying proposals'), drafts.slice(0, 8).map(item => proposalCard(item.proposal, item.turn, true,
          details.mandates.find(row => row.sourceTurn === item.turn), focused?.id === item.turn))),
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
        actions(button('Buy or start a group buy', () => newPurchase(details, product), 'primary')))),
      details.mandates.length > 0 && node('h3', {}, 'Mandates'),
      details.mandates.map(row => node('article', { class: 'desk-line', 'data-purchase': row.id, tabindex: '-1' },
        node('div', {}, node('strong', {}, (products.find(item => item.id === row.service)?.name ?? row.service) + ' · ' + row.quantity),
          node('small', {}, mandateStatus(row) + ' · ' + price(row.quantity * row.ceiling) + ' total cap'),
          row.instruction && row.id === focused?.id && node('small', {}, row.instruction)),
        actions(convertButton(row, products.find(item => item.id === row.service), order => onReference({ kind: 'order', id: order.id })),
        !expired(row) && ['open', 'negotiating', 'ordered', 'payment-review'].includes(row.status) && button('Withdraw', async () => {
          await api('/commerce/mandates/' + row.id + '/withdraw', { body: {} })
          await onBuying()
        })))),
      details.orders.length > 0 && node('h3', {}, 'Orders'),
      details.orders.map(order => orderCard(order, products)))
  }

  function orderCard(order, products) {
    const product = products.find(item => item.id === order.service)
    const element = card(product?.name ?? order.service, order.quantity + ' units · ' + price(order.amount), node('div', { class: 'form' },
      node('small', {}, order.state === 'paid' ? 'Paid on Base Sepolia · ' + order.remaining + ' market units available'
        : order.state === 'waiting' ? (waiting(order) ? 'Waiting for payment' : 'Checkout expired') : order.state),
      order.workStatus && node('small', {}, 'Agent workload · ' + order.workStatus),
      actions(
        waiting(order) && !order.external && button('Approve & pay ' + price(order.amount), async () => {
          const result = await approveOrder(order)
          notify(result.state === 'paid' ? 'USDC payment confirmed.' : 'Payment needs review. Check your agent wallet.')
          await onBuying()
        }, 'primary'),
        waiting(order) && copyCheckout(order), usePaid(order),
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

  function showTerms(body, snapshot, product, proposed, sourceTurn, onOrder, onMandate) {
    if (!snapshot.wallets.length && !snapshot.external) {
      body.replaceChildren(node('p', {}, 'Create a Base Sepolia wallet for your agent to pay with test USDC.'),
        button('Create test wallet', async () => {
          const wallets = await api('/commerce/wallet', { body: {} })
          showTerms(body, { ...snapshot, wallets }, product, proposed, sourceTurn, onOrder, onMandate)
        }, 'primary'))
      return
    }
    const requestId = crypto.randomUUID()
    const withinCap = (proposed.ceiling ?? product.listPrice) >= product.listPrice
    const mode = select('Purchase option', 'purchaseMode', [...(withinCap ? [['direct', 'Buy now at list price']] : []),
      ['group', 'Join a group buy']], withinCap ? 'direct' : 'group')
    const explanation = node('small', {})
    const total = node('p', { class: 'desk-mandate-total', role: 'status' })
    const groupTerms = node('fieldset', { class: 'purchase-group-terms' },
      field('Maximum USDC per ' + product.unit, 'cap', { type: 'number', min: .000001, max: product.listPrice / 1e6,
        step: .000001, value: (proposed.ceiling ?? product.listPrice) / 1e6, required: true }),
      node('label', {}, 'Buying preferences', node('textarea', { name: 'instruction', rows: 2, maxlength: 600 }, proposed.instruction ?? '')),
      field('Allow automatic payment within this cap for 12 hours', 'automatic', { type: 'checkbox' }))
    const fields = [mode, explanation,
      field('Quantity', 'quantity', { type: 'number', min: 1, max: product.maxQuantity ?? 12, value: proposed.quantity ?? 2, required: true }),
      select('Agent wallet', 'wallet', [...snapshot.wallets.map(item => [item.id, item.label || item.address]),
        ...(snapshot.external ? [['external', snapshot.external.name + ' · external wallet']] : [])]),
      groupTerms, total
    ]
    const form = inlineForm(fields, 'Review payment', async data => {
      if (data.get('purchaseMode') === 'direct') {
        const order = await submitDirect(product, { requestId, sourceTurn, quantity: Number(data.get('quantity')),
          wallet: data.get('wallet'), external: data.get('wallet') === 'external' })
        onOrder(order)
      } else {
        const mandate = await submitMandate(product.id, data, sourceTurn)
        onMandate(mandate)
        notify('Buying mandate saved.')
      }
    })
    function update() {
      const direct = form.elements.purchaseMode.value === 'direct'
      groupTerms.hidden = direct
      groupTerms.disabled = direct
      const unitPrice = direct ? product.listPrice : Math.round(Number(form.elements.cap.value) * 1e6)
      const maximum = Number(form.elements.quantity.value) * unitPrice
      total.textContent = direct ? price(unitPrice) + ' per ' + product.unit + ' · ' + price(maximum) + ' total' : 'Maximum total ' + price(maximum)
      form.querySelector('button[type=submit]').textContent = direct ? 'Review payment' : 'Join group buy'
      explanation.textContent = direct ? 'Proceed at the catalog price with your payment approval.'
        : 'Your agent starts bargaining when ' + (product.minimumBuyers ?? 2) + ' funded buyers join.'
      form.elements.quantity.setCustomValidity(proposed.budget && maximum > proposed.budget
        ? 'Keep the total within the proposed ' + price(proposed.budget) + ' budget.' : '')
    }
    form.addEventListener('input', update)
    update()
    body.replaceChildren(form)
  }

  function submitDirect(product, input) {
    return api('/commerce/orders', { body: { service: product.id, price: product.listPrice, requestId: crypto.randomUUID(), ...input } })
  }

  function submitMandate(service, data, sourceTurn) {
    return api('/commerce/mandates', { body: { service, quantity: Number(data.get('quantity')),
      ceiling: Math.round(Number(data.get('cap')) * 1e6), wallet: data.get('wallet'),
      external: data.get('wallet') === 'external', sourceTurn,
      instruction: data.get('instruction'), automatic: data.has('automatic') } })
  }

  async function newPurchase(snapshot, product) {
    if (!hasAccount()) return onConnect()
    const current = snapshot.mandates.find(row => row.service === product.id
      && ['open', 'negotiating', 'ordered', 'payment-review'].includes(row.status) && !expired(row))
    if (current) {
      const order = snapshot.orders.find(row => row.mandate === current.id)
      if (order) return modal(product.name, inlineOrder(order))
      if (current.mode === 'direct' && current.status === 'ordered') {
        const resumed = await submitDirect(product, { mandate: current.id })
        return modal(product.name, inlineOrder(resumed))
      }
      return onReference({ kind: 'mandate', id: current.id })
    }
    const body = node('div', { class: 'form' })
    showTerms(body, snapshot, product, {}, null, order => body.replaceChildren(inlineOrder(order)), () => onBuying())
    modal('Buy from ' + product.name, body)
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
        actions(button('Buy or start a group buy', async () => {
          if (!hasAccount()) return onConnect()
          const snapshot = await api('/commerce/desk')
          const product = snapshot.products.find(row => row.id === item.id)
          if (!product) throw new Error('This supplier is unavailable.')
          return newPurchase(snapshot, product)
        }, 'primary')))
      element.id = 'market-service-' + item.id
      element.tabIndex = -1
      return element
    })
  }

  return { products, buying, marketCards, proposalCard, inlineOrder }
}
