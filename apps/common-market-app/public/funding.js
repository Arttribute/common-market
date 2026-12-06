const micros = 1_000_000n
const transferHash = /^0x[0-9a-f]{64}$/i
const same = (a, b) => a?.toLowerCase() === b?.toLowerCase()

function decimal(units) {
  const value = BigInt(units)
  const fraction = String(value % micros).padStart(6, '0').replace(/0+$/, '')
  return String(value / micros) + (fraction ? '.' + fraction : '')
}

export function createFunding({ api, node, button, field, select, modal, inlineForm, notify, provider, switchChain, dialog, onConnect }) {
  const transfers = new Map()
  let sending = false
  let stopWatching

  function latest(wallet, transfer) {
    const key = 'common-market-funding:' + wallet.address.toLowerCase() + ':' + wallet.id
    if (transfer !== undefined) {
      transfers.set(key, transfer)
      try { sessionStorage.setItem(key, JSON.stringify(transfer)) } catch { /* The open tab can still track the transfer. */ }
      return transfer
    }
    if (transfers.has(key)) return transfers.get(key)
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null')
      return saved?.wallet === wallet.id && transferHash.test(saved.hash) ? saved : null
    } catch { return null }
  }

  async function open({ address, required, back, backLabel = 'Done', onBalances } = {}) {
    stopWatching?.()
    const body = node('div', { class: 'form' })
    const isOpen = () => dialog.open && dialog.contains(body)
    const content = node('div', { class: 'form' }, node('p', { role: 'status' }, 'Loading your agent wallets…'))
    body.append(content, node('div', { class: 'form-actions' }, button(backLabel, () => { stop(); return back() }, 'outline')))
    modal('Fund agent', body)
    let snapshot
    let selected
    let reading
    let balanceText
    let checking = false
    let feedback = ''
    let swapReview

    function selectedWallet() {
      return selected ? snapshot.wallets.find(item => item.id === selected)
        : address ? snapshot.wallets.find(item => same(item.address, address)) : snapshot.wallets[0]
    }

    function updateBalance() {
      const wallet = selectedWallet()
      if (!balanceText || !wallet) return
      const text = wallet.balance === null ? 'Balance unavailable' : decimal(wallet.balance) + ' test USDC'
      if (balanceText.textContent !== text) balanceText.textContent = text
    }

    const walletList = data => JSON.stringify(data?.wallets.map(({ id, address, label }) => [id, address, label]))
    async function refresh({ balanceOnly = false } = {}) {
      if (!reading) reading = api('/commerce/funding', { signal: AbortSignal.timeout(12000) }).finally(() => { reading = null })
      const next = await reading
      if (!isOpen()) return
      const sameWallets = balanceOnly && walletList(snapshot) === walletList(next)
      snapshot = next
      onBalances?.(snapshot.wallets)
      if (sameWallets) updateBalance()
      else paint()
    }

    async function confirm(wallet, transfer, attempts = 1, quiet = false) {
      if (checking) return
      checking = true
      if (!quiet) { feedback = ''; paint() }
      let changed = !quiet
      try {
        let result = { state: 'pending' }
        for (let attempt = 0; attempt < attempts; attempt++) {
          if (attempt) await new Promise(resolve => setTimeout(resolve, 2000))
          if (!isOpen()) break
          result = await api('/commerce/funding/receipt', { body: transfer, signal: AbortSignal.timeout(10000) })
          if (result.state !== 'pending') break
        }
        if (result.state !== 'pending') {
          changed = true
          feedback = ''
          latest(wallet, { ...transfer, ...result })
        }
        if (result.state === 'confirmed' && isOpen()) await refresh({ balanceOnly: true })
      } catch (error) {
        if (!quiet || changed) feedback = error.name === 'TimeoutError' ? 'Confirmation is taking longer. Check this transfer again.' : error.message
      } finally {
        checking = false
        if (changed) paint()
      }
    }

    async function sendingAddress() {
      const accounts = await provider.request({ method: 'eth_accounts' })
      const from = accounts[0] ?? (await provider.request({ method: 'eth_requestAccounts' }))[0]
      if (!from) throw new Error('Connect the wallet sending funds.')
      return from
    }

    async function quote(wallet, eth) {
      const from = await sendingAddress()
      const terms = await api('/commerce/funding/swap', { body: { wallet: wallet.id, address: wallet.address, from, eth } })
      if (selected !== wallet.id || !isOpen()) return
      swapReview = terms
      paint()
    }

    async function send(wallet, amount, swap) {
      if (sending) throw new Error('A transfer is already open in your wallet.')
      sending = true
      const picker = content.querySelector('select[name=wallet]')
      if (picker) picker.disabled = true
      try {
        const from = await sendingAddress()
        if (swap && !same(swap.transaction.from, from)) throw new Error('The sending wallet changed. Request a new quote.')
        const transfer = { wallet: wallet.id, address: wallet.address, from, ...(swap ? { kind: 'uniswap' } : { amount }) }
        const { transaction } = swap ?? await api('/commerce/funding/prepare', { body: transfer })
        await switchChain(snapshot.chain)
        const [current] = await provider.request({ method: 'eth_accounts' })
        if (!same(from, current)) throw new Error('The sending wallet changed. Review the transfer and try again.')
        if (!isOpen() || selected !== wallet.id) return
        if (swap?.expires <= Date.now()) throw new Error('This Uniswap quote expired. Request a new quote.')
        const hash = await provider.request({ method: 'eth_sendTransaction', params: [transaction] })
        if (!transferHash.test(hash)) throw new Error('Your wallet did not return a transfer receipt. Check its activity for the transaction.')
        const submitted = latest(wallet, { ...transfer, hash, state: 'pending' })
        swapReview = null
        await confirm(wallet, submitted, 4)
      } catch (error) {
        if (Number(error.code) === 4001) throw new Error('Transfer cancelled in your wallet.')
        throw error
      } finally {
        sending = false
        if (picker) picker.disabled = false
      }
    }

    function transferStatus(wallet, transfer) {
      const title = transfer.kind === 'uniswap' ? 'Swap' : 'Transfer'
      const text = { pending: 'Waiting for confirmation on Base Sepolia.', confirmed: title + ' confirmed. Your agent received ' + transfer.amount + ' test USDC.',
        reverted: 'The transfer was reverted. Your agent did not receive funds.', mismatch: 'This receipt does not match the agent funding transfer.' }
      return node('div', { class: 'stack-sm' }, node('p', { role: 'status' }, checking ? 'Checking your transfer…' : text[transfer.state]),
        feedback && node('small', { class: 'note', role: 'status' }, feedback),
        node('div', { class: 'btn-group' }, node('a', { class: 'btn btn-outline btn-sm', target: '_blank', rel: 'noopener noreferrer',
          href: snapshot.chain.explorer + '/tx/' + transfer.hash }, 'View ' + title.toLowerCase()),
        transfer.state === 'pending' && button('Check transfer', () => confirm(wallet, transfer), { variant: 'outline', size: 'sm' }, checking),
        provider && button('New transfer', () => { latest(wallet, null); feedback = ''; paint() }, { variant: 'ghost', size: 'sm' }, checking)))
    }

    function swapFunding(wallet) {
      if (!swapReview) return node('details', { class: 'card stack-sm' }, node('summary', {}, 'Swap test ETH with Uniswap'),
        inlineForm([
          field('Amount (test ETH)', 'eth', { inputmode: 'decimal', maxlength: 24, autocomplete: 'off', required: true }),
          node('small', { class: 'note' }, 'Send the test USDC from the swap directly to your agent wallet.')
        ], 'Get Uniswap quote', data => quote(wallet, data.get('eth').trim())))
      const terms = swapReview
      return node('div', { class: 'card stack-sm' }, node('strong', {}, 'Uniswap quote'),
        node('p', {}, terms.eth + ' test ETH → about ' + terms.expected + ' test USDC'),
        node('small', { class: 'note' }, 'Your agent receives at least ' + terms.minimum + ' test USDC. Quote valid for three minutes.'),
        node('div', { class: 'btn-group' }, button('Review swap in wallet', () => send(wallet, null, terms), 'primary'),
          button('New quote', () => { swapReview = null; paint() }, 'outline')))
    }

    function paint() {
      if (!isOpen()) return
      const { chain, wallets, canCreate } = snapshot
      const wallet = selectedWallet()
      const create = canCreate && !address && button('Create agent wallet', async () => {
        const [created] = await api('/commerce/wallet', { body: {} })
        selected = created?.id
        await refresh()
      }, { variant: 'primary', icon: 'wallet' })
      const network = node('p', { class: 'note' }, chain.name + ' · Test USDC')
      if (!wallet) {
        balanceText = null
        content.replaceChildren(network, node('p', {}, address ? 'This purchase uses a wallet that is no longer connected.'
          : canCreate ? 'Create a wallet for your agent to receive test USDC.' : 'Choose an Agent Commons agent to set up a payment wallet.'),
          ...(create ? [create] : !address ? [button('Choose agent', onConnect, 'primary')] : []))
        return
      }
      selected = wallet.id
      const choose = wallets.length > 1 && !address && select('Agent wallet', 'wallet', wallets.map(item => [item.id, item.label || item.address]), selected)
      if (choose) {
        choose.querySelector('select').disabled = checking
        choose.addEventListener('change', event => { selected = event.target.value; feedback = ''; swapReview = null; paint() })
      }
      const transfer = latest(wallet)
      const shortfall = BigInt(required ?? 0) - BigInt(wallet.balance ?? 0)
      const label = wallet.label || 'Agent wallet'
      balanceText = node('strong', { role: 'status' })
      updateBalance()
      content.replaceChildren(...[
        network, choose,
        node('div', { class: 'card' }, node('div', { class: 'card-row' }, node('div', {}, node('small', {}, label),
          balanceText),
          button('Refresh balance', () => refresh({ balanceOnly: true }), { variant: 'ghost', size: 'sm', icon: 'refresh-cw' }, checking)),
          node('code', { class: 'secret mt-3', 'aria-label': 'Agent wallet address' }, wallet.address),
          node('p', { class: 'note' }, 'Send Base Sepolia test USDC to this address to pay for purchases through your agent. The balance refreshes here after the network confirms your deposit.'),
          node('div', { class: 'btn-group' }, button('Copy address', async () => {
            await navigator.clipboard.writeText(wallet.address)
            notify('Agent wallet address copied.')
          }, { variant: 'outline', size: 'sm', icon: 'copy' }),
          node('a', { class: 'btn btn-link btn-sm', target: '_blank', rel: 'noopener noreferrer', href: 'https://faucet.circle.com/' }, 'Get test USDC'))),
        transfer ? transferStatus(wallet, transfer) : provider && !swapReview ? inlineForm([
          field('Amount (test USDC)', 'amount', { inputmode: 'decimal', maxlength: 79, autocomplete: 'off', required: true,
            value: shortfall > 0n ? decimal(shortfall) : '' }),
          node('small', { class: 'note' }, 'The sending wallet needs test USDC and Base Sepolia ETH for gas.')
        ], 'Send test USDC', data => send(wallet, data.get('amount').trim()))
          : !provider && node('p', { class: 'note' }, 'Copy the address to fund this wallet from another wallet or the Circle faucet.'),
        provider && !transfer && swapFunding(wallet),
        create, node('small', { class: 'note' }, 'Your agent’s existing spending permissions apply.')
      ].filter(Boolean))
    }

    async function load() {
      try { await refresh() } catch (error) {
        content.replaceChildren(node('p', { role: 'status' }, error.message), button('Try again', load, 'outline'))
      }
    }
    async function watch() {
      if (!isOpen()) { stop(); return }
      if (document.hidden || sending || checking || reading || !snapshot) return
      const wallet = selectedWallet()
      if (!wallet) return
      const transfer = latest(wallet)
      if (transfer?.state === 'pending') await confirm(wallet, transfer, 1, true)
      else await refresh({ balanceOnly: true }).catch(() => {})
    }
    const timer = setInterval(watch, 12000)
    function stop() {
      clearInterval(timer)
      window.removeEventListener('focus', watch)
      document.removeEventListener('visibilitychange', watch)
      dialog.removeEventListener('close', stop)
      if (stopWatching === stop) stopWatching = null
    }
    stopWatching = stop
    window.addEventListener('focus', watch)
    document.addEventListener('visibilitychange', watch)
    dialog.addEventListener('close', stop, { once: true })
    await load()
  }

  return { open }
}
