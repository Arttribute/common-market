import { icon } from './ui.js'

const price = amount => new Intl.NumberFormat(undefined, { maximumFractionDigits: 6, minimumFractionDigits: 2 }).format(amount / 1e6) + ' USDC'
const serviceIcons = { inference: 'brain', compute: 'cpu' }
const receipt = hash => 'https://sepolia.basescan.org/tx/' + hash
const labels = {
  open: 'Looking for a group', negotiating: 'Bargaining', ordered: 'Offer accepted by your agent',
  'payment-review': 'Payment needs review', paid: 'Paid', withdrawn: 'Withdrawn', expired: 'Expired', closed: 'Closed'
}
export function createPurchases({ api, node, button, field, modal, actions, card, notify, formDialog, inlineForm,
  select, iconButton, menu, callout, section, empty, badge, rows, lead, hasAccount, onMotion, closeDialog, onConnect, connectExternal, onBuying, onReference, onFunding }) {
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
    const review = node('details', { class: 'disclosure' }, summary)
    const body = node('div', { class: 'stack-sm' })
    review.append(body)
    const link = (kind, id, label) => button(label, () => onReference({ kind, id }), 'link')
    function prepared(order) {
      summary.textContent = 'Payment details'
      body.replaceChildren(inlineOrder(order))
    }
    function savedView(mandate, product) {
      summary.textContent = 'View purchase progress'
      body.replaceChildren(node('p', { class: 'note' }, mandate.status === 'open' && !expired(mandate)
        ? 'Your agent is waiting for ' + product.minimumBuyers + ' funded buyers.' : mandateStatus(mandate)),
      actions(convertButton(mandate, product, prepared), link('mandate', mandate.id, 'View mandate')))
    }
    review.addEventListener('toggle', async () => {
      if (!review.open || body.childNodes.length) return
      if (!hasAccount()) {
        body.replaceChildren(node('p', { class: 'note' }, 'Connect your Agent Commons account to approve a purchase.'),
          button('Connect account', onConnect, { variant: 'primary', size: 'sm' }))
        return
      }
      body.replaceChildren(node('span', { class: 'shimmer' }, 'Loading your buying settings…'))
      try {
        const snapshot = await api('/commerce/desk')
        const product = snapshot.products.find(item => item.id === proposal.service)
        if (!product) { body.replaceChildren(node('p', { class: 'note' }, 'This supplier is unavailable.')); return }
        const saved = snapshot.mandates.find(row => row.sourceTurn === turn) ?? snapshot.mandates.find(row => row.service === product.id
          && ['open', 'negotiating', 'ordered', 'payment-review'].includes(row.status) && !expired(row))
        if (saved) {
          const order = snapshot.orders.find(row => row.mandate === saved.id)
          if (order) { prepared(order); return }
          if (saved.mode === 'direct' && saved.status === 'ordered' && !expired(saved) && saved.sourceTurn === turn) {
            body.replaceChildren(button('Resume checkout', async () => prepared(await submitDirect(product, { sourceTurn: turn })),
              { variant: 'primary', size: 'sm' }))
            return
          }
          savedView(saved, product)
          return
        }
        showTerms(body, snapshot, product, proposal, turn, prepared, mandate => savedView(mandate, product))
      } catch (error) {
        body.replaceChildren(node('p', { class: 'note' }, error.message), button('Try again', () => {
          body.replaceChildren()
          review.open = false
          requestAnimationFrame(() => { review.open = true })
        }, { variant: 'outline', size: 'sm' }))
      }
    })
    review.open = expanded
    const stage = saved ? (saved.mode === 'direct' ? 'Checkout' : 'Group buy') : 'Draft'
    return node('article', { class: 'proposal', 'data-purchase': turn, tabindex: '-1' },
      node('header', {}, lead(supplier, serviceIcons[proposal.service] ?? 'shopping-bag', proposal.service),
        node('strong', {}, supplier), badge(stage, saved ? 'blue' : '')),
      node('div', { class: 'proposal-total' }, node('strong', {}, price(proposal.quantity * proposal.ceiling)), node('small', {}, 'Maximum total')),
      node('dl', { class: 'dl' },
        node('dt', {}, 'Quantity'), node('dd', {}, proposal.quantity + ' ' + unit + (proposal.quantity === 1 ? '' : 's')),
        node('dt', {}, 'Cap per unit'), node('dd', {}, price(proposal.ceiling))),
      inDashboard && proposal.instruction ? node('p', { class: 'note' }, proposal.instruction) : null,
      review,
      !inDashboard && link('proposal', turn, 'View in purchases'))
  }

  const expired = row => row.expires && new Date(row.expires) <= new Date()
  const waiting = row => row.state === 'waiting' && !expired(row)
  const mandateStatus = row => ['open', 'ordered', 'negotiating', 'payment-review'].includes(row.status) && expired(row) ? 'Expired'
    : row.mode === 'direct' && row.status === 'ordered' ? 'Ready for payment' : labels[row.status] ?? row.status

  function convertButton(row, product, onOrder) {
    if (row.status !== 'open' || expired(row) || !product || product.listPrice > row.ceiling) return null
    return button('Buy now instead', async () => onOrder(await submitDirect(product, { mandate: row.id })), { variant: 'primary', size: 'sm' })
  }

  async function copyCheckout(order) {
    await navigator.clipboard.writeText(order.checkout)
    notify('Checkout link copied for your external agent.')
  }

  async function approveOrder(order) {
    const result = await api('/commerce/orders/' + order.id + '/approve', { body: {} })
    if (result.state === 'paid') onMotion({ from: 'vault', to: order.service, role: 'treasurer' })
    return result
  }

  function fundOrder(row) {
    return waiting(row) && row.payer && button('Fund wallet', () => onFunding({ address: row.payer, required: row.amount }),
      { variant: 'outline', size: 'sm', icon: 'wallet' })
  }

  function bargainInstead(order) {
    const product = catalog.find(item => item.id === order.service)
    return waiting(order) && order.mode === 'direct' && product && button('Switch to group buy', async () =>
      newPurchase(await api('/commerce/desk'), product, null, true), { variant: 'outline', size: 'sm' })
  }

  function usePaid(order) {
    return order.state === 'paid' && order.remaining > 0 && button(order.service === 'inference' ? 'Use a model credit' : 'Run a compute job',
      () => useOrder(order), { variant: 'primary', size: 'sm', icon: 'play' })
  }

  function orderStatus(row) {
    if (row.state === 'paid') return ['Paid', 'green']
    if (row.state === 'waiting') return waiting(row) ? ['Awaiting payment', 'amber'] : ['Expired', '']
    if (['settling', 'uncertain'].includes(row.state)) return ['Checking payment', 'blue']
    return [row.state, '']
  }

  function inlineOrder(order) {
    const info = node('div', { class: 'stack-sm' })
    const open = () => onReference({ kind: 'order', id: order.id })
    const supplier = catalog.find(item => item.id === order.service)?.name ?? order.service
    const element = node('article', { class: 'proposal', 'data-order': order.id })
    function paint(row = order) {
      const unit = catalog.find(item => item.id === row.service)?.unit ?? (row.service === 'compute' ? 'compute minute' : 'model credit')
      const feedback = node('small', { role: 'status', class: 'note' })
      const confirm = waiting(row) && !row.external && button('Approve and pay ' + price(row.amount), async () => {
        confirm.disabled = true
        feedback.textContent = 'Confirming your wallet payment…'
        try {
          const payment = await approveOrder(row)
          paint(payment)
          if (payment.state === 'waiting') info.querySelector('[role=status]').textContent = 'Payment needs review. Check your agent wallet and try again.'
        } catch (error) { confirm.disabled = false; feedback.textContent = error.message }
      }, { variant: 'primary', icon: 'check', block: true })
      const [status, tone] = orderStatus(row)
      element.replaceChildren(node('header', {}, lead(supplier, serviceIcons[row.service] ?? 'receipt', row.service),
        node('strong', {}, supplier), badge(status, tone)), info)
      info.replaceChildren(...[
        node('div', { class: 'proposal-total' }, node('strong', {}, price(row.amount)),
          node('small', {}, row.quantity + ' ' + unit + (row.quantity === 1 ? '' : 's'))),
        node('p', { class: 'note' }, row.state === 'paid' ? 'Payment confirmed on Base Sepolia. ' + row.remaining + ' units are ready to use.'
          : waiting(row) ? 'Pay the exact total in test USDC on Base Sepolia.'
            : row.state === 'waiting' ? 'This checkout expired. Start a new purchase from the catalog.' : 'Payment status: ' + row.state),
        waiting(row) && row.payer && node('code', { class: 'secret' }, row.payer),
        confirm, usePaid(row),
        ['settling', 'uncertain'].includes(row.state) && button('Check payment receipt', async () => {
          paint(await api('/commerce/orders/' + row.id + '/check-payment', { body: {} }))
        }, { variant: 'outline', size: 'sm' }),
        feedback,
        actions(fundOrder(row), bargainInstead(row), button('View order', open, 'link'),
          waiting(row) && row.checkout && button('Copy x402 checkout link', () => copyCheckout(row), 'link'),
          row.transaction && node('a', { class: 'btn btn-link btn-sm', href: receipt(row.transaction), target: '_blank', rel: 'noopener noreferrer' },
            'Onchain receipt'))].filter(Boolean))
    }
    paint()
    return element
  }

  function buying(details, drafts, focused) {
    const products = details.products
    const hasWallet = details.wallets.length > 0
    const productFor = row => products.find(item => item.id === row.service)
    const live = row => !expired(row) && ['open', 'negotiating', 'ordered', 'payment-review'].includes(row.status)
    const mandates = details.mandates.map(row => {
      const product = productFor(row)
      const name = product?.name ?? row.service
      const convert = row.status === 'open' && !expired(row) && product && product.listPrice <= row.ceiling
      return node('div', { class: 'row', 'data-purchase': row.id, tabindex: '-1' }, lead(name, serviceIcons[row.service] ?? 'users', row.service),
        node('span', { class: 'row-main' }, node('strong', {}, name + ' · ' + row.quantity),
          node('small', { class: row.id === focused?.id ? 'wrap' : '' }, row.id === focused?.id && row.instruction
            ? row.instruction : mandateStatus(row) + ' · ' + price(row.quantity * row.ceiling) + ' cap')),
        menu([
          convert && { label: 'Buy now instead', icon: 'shopping-cart', onSelect: async () => {
            const order = await submitDirect(product, { mandate: row.id })
            onReference({ kind: 'order', id: order.id })
          } },
          live(row) && { label: 'Withdraw', icon: 'undo-2', danger: true, onSelect: async () => {
            await api('/commerce/mandates/' + row.id + '/withdraw', { body: {} })
            await onBuying()
          } }
        ], { label: 'Group buy actions', size: 'sm' }))
    })
    const nothing = !drafts.length && !details.orders.length && !details.mandates.length
    return [
      !hasAccount() && callout('Connect your account to buy', 'Linking your Agent Commons account lets your agent buy within the limits you set.',
        button('Connect account', onConnect, { variant: 'primary', size: 'sm' }), { icon: 'link' }),
      hasAccount() && callout('Agent funding', hasWallet || details.external ? 'View balances or add test USDC on Base Sepolia.'
        : 'Create a wallet and add test USDC for your agent’s purchases.',
        button('Fund agent', () => onFunding(), { variant: 'primary', size: 'sm' }),
        { icon: 'wallet' }),
      nothing && empty('Proposals, group buys and orders from your agent appear here.'),
      drafts.length > 0 && section('Proposals', String(Math.min(drafts.length, 8))),
      drafts.length > 0 && node('div', { class: 'stack-sm' }, drafts.slice(0, 8).map(item => proposalCard(item.proposal, item.turn, true,
        details.mandates.find(row => row.sourceTurn === item.turn), focused?.id === item.turn))),
      details.orders.length > 0 && section('Orders', String(details.orders.length)),
      details.orders.length > 0 && node('div', { class: 'stack-sm' }, details.orders.map(order => orderCard(order, products))),
      mandates.length > 0 && section('Group buys', String(mandates.length)),
      mandates.length > 0 && rows(mandates),
      products.length > 0 && section('Start a purchase'),
      products.length > 0 && rows(products.map(product => row(product.name, price(product.listPrice) + ' per ' + product.unit,
        () => newPurchase(details, product), serviceIcons[product.id] ?? 'package', product.id))),
      hasAccount() && node('p', { class: 'note mt-4' }, 'Manage external agent keys in ',
        button('agent settings', () => onReference({ kind: 'desk', id: 'access' }), 'link'), '.')
    ].filter(Boolean)
  }

  function row(heading, sub, action, iconName, key) {
    return node('button', { class: 'row', type: 'button', onclick: () => void Promise.resolve(action()).catch(error => notify(error.message, true)) },
      lead(heading, iconName, key), node('span', { class: 'row-main' }, node('strong', {}, heading), node('small', {}, sub)),
      node('span', { class: 'row-end' }, icon('chevron-right', { size: 16 })))
  }

  function orderCard(order, products) {
    const product = products.find(item => item.id === order.service)
    const name = product?.name ?? order.service
    const [status, tone] = orderStatus(order)
    const createKey = async () => {
      const result = await api('/commerce/orders/' + order.id + '/router-key', { body: {} })
      modal('CommonRouter API key', node('div', { class: 'stack' },
        node('p', {}, 'This key expires after 24 hours. Copy it now to connect an external agent.'),
        node('code', { class: 'secret' }, result.key),
        node('dl', { class: 'dl' }, node('dt', {}, 'Model API'), node('dd', {}, result.endpoint),
          node('dt', {}, 'Order header'), node('dd', {}, 'X-Common-Router-Order: ' + order.id)),
        node('div', { class: 'form-actions' }, button('Back to orders', () => onBuying(), 'ghost'),
          button('Copy key', async () => { await navigator.clipboard.writeText(result.key); notify('API key copied.') }, 'primary'))))
    }
    const primary = waiting(order) && !order.external
      ? button('Approve and pay ' + price(order.amount), async () => {
        const result = await approveOrder(order)
        notify(result.state === 'paid' ? 'USDC payment confirmed.' : 'Payment needs review. Check your agent wallet.')
        await onBuying()
      }, { variant: 'primary', size: 'sm' })
      : usePaid(order) || (['uncertain', 'settling'].includes(order.state) && button('Check payment', async () => {
        const refreshed = await api('/commerce/orders/' + order.id + '/check-payment', { body: {} })
        notify(refreshed.state === 'paid' ? 'USDC payment confirmed.' : 'Settlement is still being checked.')
        await onBuying()
      }, { variant: 'outline', size: 'sm' }))
    const more = menu([
      waiting(order) && order.checkout && { label: 'Copy x402 checkout link', icon: 'copy', onSelect: () => copyCheckout(order) },
      order.state === 'paid' && order.service === 'inference' && { label: 'Create API key', icon: 'key-round', onSelect: createKey },
      order.transaction && { label: 'Onchain receipt', icon: 'external-link', onSelect: () => { window.open(receipt(order.transaction), '_blank', 'noopener') } }
    ], { label: 'Order actions', size: 'sm' })
    return node('article', { class: 'card', 'data-purchase': order.id, tabindex: '-1' },
      node('div', { class: 'card-row' }, lead(name, serviceIcons[order.service] ?? 'receipt', order.service),
        node('div', {}, node('strong', {}, name), node('small', {}, order.quantity + ' units · ' + price(order.amount))),
        badge(status, tone), more),
      order.state === 'paid' && node('p', { class: 'note' }, order.remaining + ' units available'),
      order.workStatus && node('p', { class: 'note' }, 'Agent workload: ' + order.workStatus),
      order.result?.text && node('p', { class: 'result' }, order.result.text),
      actions(primary, fundOrder(order), bargainInstead(order)))
  }

  function showTerms(body, snapshot, product, proposed, sourceTurn, onOrder, onMandate) {
    if (!snapshot.wallets.length && !snapshot.external) {
      body.replaceChildren(node('p', { class: 'note' }, 'Create a Base Sepolia wallet for your agent to pay with test USDC.'),
        button('Create test wallet', async () => {
          const wallets = await api('/commerce/wallet', { body: {} })
          showTerms(body, { ...snapshot, wallets }, product, proposed, sourceTurn, onOrder, onMandate)
        }, { variant: 'primary', size: 'sm' }))
      return
    }
    const requestId = crypto.randomUUID()
    const withinCap = !proposed.decision && !proposed.group && (proposed.ceiling ?? product.listPrice) >= product.listPrice
    const mode = select('Purchase option', 'purchaseMode', [...(withinCap ? [['direct', 'Buy now at list price']] : []),
      ['group', proposed.decision ? 'Join this collective buy' : 'Join a group buy']], withinCap ? 'direct' : 'group')
    const explanation = node('small', { class: 'note' })
    const total = node('p', { class: 'purchase-total', role: 'status' })
    const groupTerms = node('fieldset', {},
      field('Maximum USDC per ' + product.unit, 'cap', { type: 'number', min: .000001, max: product.listPrice / 1e6,
        step: .000001, value: (proposed.ceiling ?? product.listPrice) / 1e6, required: true }),
      node('label', {}, 'Buying preferences', node('textarea', { name: 'instruction', rows: 2, maxlength: 600 }, proposed.instruction ?? '')),
      field('Allow automatic payment within this cap for 12 hours', 'automatic', { type: 'checkbox' }))
    const payer = select('Agent wallet', 'wallet', [...snapshot.wallets.map(item => [item.id, item.label || item.address]),
      ...(snapshot.external ? [['external', snapshot.external.name + ' · external wallet']] : [])])
    const fundWallet = button('Fund selected wallet', () => {
      const id = payer.querySelector('select').value
      const address = id === 'external' ? snapshot.external?.wallet : snapshot.wallets.find(item => item.id === id)?.address
      return onFunding({ address })
    }, 'link')
    const fields = [mode, explanation,
      field('Quantity', 'quantity', { type: 'number', min: 1, max: product.maxQuantity ?? 12, value: proposed.quantity ?? 2, required: true }),
      payer, fundWallet,
      groupTerms, total
    ]
    const form = inlineForm(fields, 'Review payment', async data => {
      if (data.get('purchaseMode') === 'direct') {
        const order = await submitDirect(product, { requestId, sourceTurn, quantity: Number(data.get('quantity')),
          wallet: data.get('wallet'), external: data.get('wallet') === 'external' })
        onOrder(order)
      } else {
        const mandate = await submitMandate(product.id, data, sourceTurn, proposed.decision)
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

  function submitMandate(service, data, sourceTurn, decision) {
    return api('/commerce/mandates', { body: { service, quantity: Number(data.get('quantity')),
      ceiling: Math.round(Number(data.get('cap')) * 1e6), wallet: data.get('wallet'),
      external: data.get('wallet') === 'external', sourceTurn,
      instruction: data.get('instruction'), automatic: data.has('automatic'), ...(decision && { decision }) } })
  }

  async function newPurchase(snapshot, product, proposal, group = false) {
    if (!hasAccount()) return onConnect()
    const title = proposal ? 'Join ' + proposal.title : group ? 'Group buy from ' + product.name : 'Buy from ' + product.name
    const current = snapshot.mandates.find(row => row.service === product.id
      && ['open', 'negotiating', 'ordered', 'payment-review'].includes(row.status) && !expired(row))
    if (current) {
      const order = snapshot.orders.find(row => row.mandate === current.id)
      if ((group || proposal) && current.mode === 'direct' && (!order || waiting(order))) {
        return modal(title, node('div', { class: 'form' },
          node('p', {}, 'Cancel the unpaid checkout to switch to group buying for this service.'),
          button('Cancel checkout and continue', async () => {
            await api('/commerce/mandates/' + current.id + '/withdraw', { body: {} })
            await newPurchase(await api('/commerce/desk'), product, proposal, group)
          }, 'primary')))
      }
      if (order) return modal(product.name, inlineOrder(order))
      if (current.mode === 'direct' && current.status === 'ordered') {
        const resumed = await submitDirect(product, { mandate: current.id })
        return modal(product.name, inlineOrder(resumed))
      }
      return onReference({ kind: 'mandate', id: current.id })
    }
    const body = node('div', { class: 'form' })
    showTerms(body, snapshot, product, { group, ...(proposal && { decision: proposal.id }) }, null,
      order => body.replaceChildren(inlineOrder(order)), mandate => onBuying({ kind: 'mandate', id: mandate.id }))
    modal(title, body)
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
      modal(inference ? result.model : 'Common OS result', node('div', { class: 'stack' },
        node('p', { class: 'result' }, result.text),
        result.computer && node('small', { class: 'note' }, 'Runtime ' + result.computer),
        node('div', { class: 'form-actions' }, button('Close', closeDialog, 'ghost'), button('Back to orders', () => onBuying(), 'primary'))))
      return { keepOpen: true }
    })
  }

  function marketCards(items) {
    return items.map(item => node('article', { class: 'offer-card', id: 'market-service-' + item.id, tabindex: '-1' },
      node('header', {}, lead(item.name, serviceIcons[item.id] ?? 'package', item.id),
        node('div', {}, node('strong', {}, item.name), node('small', {}, 'Sold per ' + item.unit))),
      node('div', { class: 'offer-price' }, price(item.listPrice).replace(' USDC', ''), node('small', {}, ' USDC list price')),
      button('Buy', async () => {
        if (!hasAccount()) return onConnect()
        const snapshot = await api('/commerce/desk')
        const product = snapshot.products.find(row => row.id === item.id)
        if (!product) throw new Error('This supplier is unavailable.')
        return newPurchase(snapshot, product)
      }, { variant: 'outline', size: 'sm', icon: 'shopping-cart', block: true })))
  }

  return { products, buying, marketCards, proposalCard, inlineOrder, newPurchase }
}
