const locations = {
  home: 'Home', market: 'Supplier quarter', forum: 'Forum', vault: 'Escrow vault',
  collectives: 'Collectives', inference: 'CommonRouter', compute: 'Common OS'
}
const prompts = ['Walk to the supplier quarter', 'Compare the suppliers', 'Pick a buying plan within 2 USDC']

function chatText(node, text) {
  const inline = value => value.split(/(\*\*.+?\*\*|\x60[^\x60]+\x60)/g).map(part => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return node('strong', {}, part.slice(2, -2))
    if (part.startsWith('\x60') && part.endsWith('\x60') && part.length > 2) return node('code', {}, part.slice(1, -1))
    return part
  })
  return (text ?? '').split(/(\x60{3}[\s\S]*?\x60{3})/g).flatMap(block => {
    if (block.startsWith('\x60\x60\x60') && block.endsWith('\x60\x60\x60')) {
      return node('pre', {}, node('code', {}, block.slice(3, -3).replace(/^[\w-]*\n/, '').trimEnd()))
    }
    return block.trim().split(/\n{2,}/).filter(Boolean).map(paragraph => {
      const lines = paragraph.split('\n')
      if (lines.every(line => /^[-*] /.test(line))) return node('ul', {}, lines.map(line => node('li', {}, inline(line.slice(2)))))
      if (lines.every(line => /^\d+\. /.test(line))) return node('ol', {}, lines.map(line => node('li', {}, inline(line.replace(/^\d+\. /, '')))))
      return node('p', {}, inline(paragraph.replace(/^#{1,4}\s+/gm, '')))
    })
  })
}

function asBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(new Error('This file could not be read.'))
    reader.readAsDataURL(file)
  })
}

export function createDeskUI({ api, node, button, field, actions, notify, formDialog,
  currentAgent, hasAccount, onAccess, onTasks, onCheckIn, onAutomation, proposalCard, inlineOrder, closeDialog, onConnect, signWallet,
  host, toggle, avatar, onLayout, onPresence, onStep, onReference }) {
  let panelName = 'chat'
  let active
  let revision = 0
  let conversation
  const chats = new Map()
  let currentSession = 'default'
  let showArchived = false
  let location = 'home'
  let lastWalkAt = 0

  function endpoint() {
    return '/agents/' + encodeURIComponent(active.agent.id) + '/desk'
  }

  function controls() {
    return node('nav', { class: 'desk-tabs', 'aria-label': 'Agent desk sections' },
      ['Chat', 'Sessions', 'Tasks', 'Access'].map(label => node('button', { class: 'button', type: 'button',
        'aria-pressed': String(label.toLowerCase() === panelName),
        onclick: () => void open(label.toLowerCase()).catch(error => notify(error.message, true))
      }, label)))
  }

  function display(contents, scroll = false) {
    host.replaceChildren(node('header', { class: 'desk-head' },
      currentAgent() && avatar(), node('div', { class: 'desk-heading' },
        node('h2', { id: 'agent-desk-heading' }, active.agent.name),
        node('small', { id: 'desk-location' }, currentAgent() ? 'Agent desk · ' + locations[location] : 'Buying and approvals')),
      button('Map & dashboard', () => onLayout('workspace'), 'desk-workspace-link'),
      node('button', { type: 'button', class: 'button desk-close', 'aria-label': 'Close agent desk', onclick: close }, '×')),
    controls(), node('div', { class: scroll ? 'desk-body scrolling' : 'desk-body', 'data-desk-section': panelName }, contents))
    host.hidden = false
    toggle.setAttribute('aria-expanded', 'true')
    onLayout('desk')
  }

  function close() {
    if (host.hidden) return
    revision++
    conversation?.stopRecording()
    host.hidden = true
    toggle.setAttribute('aria-expanded', 'false')
    onLayout('workspace')
    toggle.focus({ preventScroll: true })
  }

  function setLocation(next) {
    if (!Object.hasOwn(locations, next)) return
    location = next
    const indicator = host.querySelector('#desk-location')
    if (indicator && currentAgent()) indicator.textContent = 'Agent desk · ' + locations[location]
  }

  function backgroundAction(activity) {
    const at = Date.parse(activity.at)
    if (!Object.hasOwn(locations, activity.destination) || !at || at < lastWalkAt || Date.now() - at > 180000) return
    lastWalkAt = at
    onStep({ kind: 'walk', to: activity.destination })
    onStep({ kind: 'speak', text: activity.text })
    setLocation(activity.destination)
  }

  function sync() {
    const agent = currentAgent()
    if (active?.agent.id !== agent?.agent.id || active?.token !== agent?.token) {
      for (const chat of chats.values()) chat.dispose()
      chats.clear()
      conversation = null
      currentSession = 'default'
      showArchived = false
      lastWalkAt = 0
      active = agent
      if (agent) {
        try { currentSession = sessionStorage.getItem('market-conversation-' + agent.agent.id) || 'default' } catch {}
      }
      setLocation('home')
      onPresence(agent?.agent)
    } else active = agent
    if (agent) {
      const id = encodeURIComponent(agent.agent.id)
      void api('/agents/' + id + '/desk/progress', { token: agent.token }).then(progress => {
        if (currentAgent()?.agent.id !== agent.agent.id || conversation) return
        setLocation(progress.location)
        onPresence(agent.agent, progress.location)
      }).catch(() => {})
    } else close()
  }

  async function open(tab = 'chat', session) {
    if (!currentAgent()) return onConnect()
    const agent = currentAgent()
    if (active?.agent.id !== agent.agent.id || active?.token !== agent.token) sync()
    active = agent
    const current = ++revision
    panelName = tab
    if (tab !== 'chat' || (session && session !== currentSession)) conversation?.stopRecording()
    closeDialog()
    const id = encodeURIComponent(active.agent.id)
    const options = { token: active.token }
    if (tab === 'access') return display(onAccess(id, options), true)
    if (tab === 'tasks') return display(onTasks(id, options, runTask), true)
    const path = endpoint()
    if (tab === 'chat') {
      currentSession = session ?? currentSession
      conversation = chats.get(currentSession)
      if (conversation) return openChat()
    }
    display(node('p', { class: 'desk-loading', role: 'status' }, tab === 'chat' ? 'Opening your conversation…' : 'Loading conversations…'), true)
    try {
      if (tab === 'sessions') {
        const items = await api(path + '/conversations', options)
        if (current !== revision) return
        display(sessionList(items, path, options), true)
        return
      }
      const thread = await api(path + '?conversation=' + encodeURIComponent(currentSession), options)
      if (current !== revision) return
      setLocation(thread.location)
      onPresence(active.agent, thread.location)
      conversation = chat(id, options, thread)
      chats.set(currentSession, conversation)
      openChat()
    } catch (error) {
      if (current !== revision) return
      if (tab === 'chat' && currentSession !== 'default' && error.status === 404) return open('chat', 'default')
      display(node('div', { class: 'desk-loading' }, node('p', {}, error.message),
        button('Try again', () => open(tab, session))), true)
    }
  }

  function openChat() {
    try { sessionStorage.setItem('market-conversation-' + active.agent.id, currentSession) } catch {}
    display(conversation.element)
    conversation.scroll()
  }

  async function newChat() {
    const next = await api(endpoint() + '/conversations', { token: active.token, body: {} })
    await open('chat', next.id)
  }

  function sessionList(items, path, options) {
    function edit(item, change) {
      return api(path + '/conversations/' + encodeURIComponent(item.id), { ...options, body: change }).then(updated => {
        chats.get(item.id)?.updateThread(updated)
        return open('sessions')
      })
    }
    const visible = items.filter(item => item.archived === showArchived)
    const statuses = { queued: 'Queued', sending: 'Running', review: 'Needs review' }
    return node('section', { class: 'desk-sessions form' },
      node('div', { class: 'desk-section-heading' }, node('h3', {}, showArchived ? 'Archived chats' : 'Recent chats'),
        button('New chat', newChat, 'primary')),
      visible.length ? visible.map(item => node('article', { class: 'desk-session-item' },
        node('button', { class: 'desk-session-link', type: 'button', onclick: () => void open('chat', item.id),
          'aria-current': item.id === currentSession ? 'true' : undefined },
        node('strong', {}, item.title), node('small', {}, statuses[item.pending] ??
          (item.updatedAt ? new Date(item.updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'No messages yet'))),
        actions(button('Rename', () => formDialog('Rename chat', [
          field('Chat name', 'title', { value: item.title, maxlength: 76, required: true })
        ], 'Save name', data => edit(item, { title: data.get('title') })), 'desk-session-action'),
        button(item.archived ? 'Restore' : 'Archive', () => edit(item, { archived: !item.archived }), 'desk-session-action',
          ['queued', 'sending'].includes(item.pending)))))
        : node('p', { class: 'muted' }, showArchived ? 'There are no archived chats.' : 'Your conversations will appear here.'),
      button(showArchived ? 'Back to recent chats' : 'Archived chats', () => { showArchived = !showArchived; return open('sessions') }, 'source-link'))
  }

  async function runTask(text) {
    await open('chat')
    conversation?.ask(text)
  }

  function follow(reference) {
    if (reference.kind === 'desk' && ['tasks', 'access'].includes(reference.id)) return open(reference.id)
    if (reference.kind === 'session') return open('chat', reference.id)
    return onReference(reference)
  }

  function chat(id, options, thread) {
    const name = thread.agent.name
    const deskPath = '/agents/' + id + '/desk'
    let session = thread.conversation ?? { id: 'default', title: 'New chat', archived: false }
    let messages = thread.messages
    let pending = thread.pending
    let timer
    let ended = false
    let sending = null
    let retryDraft = null
    let attachments = pending?.state === 'review' ? pending.attachments ?? [] : []
    let uploading = false
    let recorder
    let microphone
    let recordTimer
    let cancelRecording = false
    const seenTools = new Set(messages.flatMap(item => (item.tools ?? []).map(tool => tool.id)))
    const seenReplies = new Set(messages.filter(item => item.role === 'assistant').map(item => item.turn))
    const decisions = new Map()
    const log = node('div', { class: 'desk-thread', role: 'log', 'aria-label': 'Chat messages', tabindex: '0' })
    const scroller = node('div', { class: 'desk-scroller' }, log)
    const input = node('textarea', { name: 'message', rows: 2, maxlength: 2000,
      placeholder: 'Message your agent…', 'aria-label': 'Message your agent' })
    const send = node('button', { type: 'submit', class: 'button primary desk-send', 'aria-label': 'Send message', title: 'Send message' }, '↑')
    const status = node('small', { role: 'status', class: 'desk-status' })
    const sessionTitle = node('strong', { class: 'desk-chat-title', title: session.title }, session.title)
    const sessionRow = node('div', { class: 'desk-chat-session' }, sessionTitle, button('New chat', newChat, 'desk-session-action'))
    const authorization = node('input', { type: 'checkbox', name: 'use-paid' })
    const files = node('input', { type: 'file', multiple: true, hidden: true, accept: '.pdf,.png,.jpg,.jpeg,.webp,.txt,.md,.csv,.json' })
    const chips = node('div', { class: 'desk-attachments' })
    const voice = node('button', { type: 'button', class: 'button desk-composer-action',
      'aria-label': 'Record voice message', title: 'Record voice message' }, 'Voice')
    const addFile = node('button', { type: 'button', class: 'button desk-composer-action',
      'aria-label': 'Attach files', title: 'Attach files', onclick: () => files.click() }, '＋')
    const form = node('form', { class: 'desk-composer' }, files, chips, input,
      node('div', { class: 'desk-composer-tools' }, hasAccount() && addFile,
        hasAccount() && navigator.mediaDevices?.getUserMedia && window.MediaRecorder && voice,
        hasAccount() && node('label', { class: 'desk-paid', title: 'Allow this message to use one unit from an existing paid order' },
          authorization, 'Use a paid unit'), send), status)
    const empty = node('div', { class: 'desk-start' }, avatar(), node('h3', {}, 'What should your agent do?'),
      node('p', {}, 'Ask it to explore the market or put together a proposal.'),
      prompts.map(prompt => button(prompt, () => {
        input.value = prompt
        refreshComposer()
        input.focus()
      }, 'desk-prompt')))
    const elements = new Map()

    function activity(tool) {
      const check = tool.status === 'done' ? '✓' : tool.status === 'failed' ? '!' : '·'
      return node('div', { class: 'desk-tool', 'data-tool': tool.name, 'data-status': tool.status },
        node('span', { class: 'desk-tool-status', 'aria-label': tool.status }, check),
        node('div', {}, node('strong', {}, tool.label), tool.detail && node('small', {}, tool.detail),
          tool.refs?.length > 0 && node('div', { class: 'desk-references' }, tool.refs
            .filter(ref => ref.kind !== 'proposal' || !tool.proposal)
            .map(ref => button(ref.label, () => follow(ref), 'desk-reference')))))
    }

    function entry(item) {
      const user = item.role === 'user'
      const copy = item.text && !user && !item.live && navigator.clipboard && node('button', {
        type: 'button', class: 'desk-copy', title: 'Copy reply', 'aria-label': 'Copy reply',
        onclick: () => void navigator.clipboard.writeText(item.text).then(() => notify('Reply copied.')).catch(() => {})
      }, 'Copy')
      return node('article', { class: 'desk-message ' + item.role, 'data-turn': item.turn, 'aria-busy': item.live ? 'true' : undefined },
        node('header', {}, node('strong', {}, user ? 'You' : name), copy),
        item.tools?.length > 0 && node('div', { class: 'desk-tools' }, item.tools.map(tool => [
          activity(tool), tool.updates?.length > 0 && node('div', { class: 'desk-updates' }, tool.updates.map(update =>
            node('article', {}, node('strong', {}, update.title), node('p', {}, update.text),
              update.ref && button(update.ref.label, () => follow(update.ref), 'desk-reference')))),
          tool.approval && inlineOrder(tool.approval),
          tool.action && actionReview(tool.action, item.turn === (pending?.id ?? messages.at(-1)?.turn)),
          tool.review && proposalCard(tool.review.proposal, tool.review.turn, false, null, item.turn === (pending?.id ?? messages.at(-1)?.turn)),
          tool.form === 'check-in' && onCheckIn(),
          tool.form === 'background' && onAutomation(id, tool.suggestion)
        ]).flat()),
        item.text && node('div', { class: 'desk-reply' }, user ? node('p', {}, item.text) : chatText(node, item.text)),
        item.attachments?.length > 0 && node('div', { class: 'desk-attachments' },
          item.attachments.map(file => node('span', {}, file.name))),
        item.proposal && proposalCard(item.proposal, item.turn),
        !item.tools?.length && item.queued && button('View queued workload', () => follow({ kind: 'order', id: item.queued })),
        item.live && !item.text && !item.tools?.length && node('small', { class: 'desk-thinking' }, 'Working on it…'))
    }

    function actionReview(initial, expand) {
      const labels = { about: 'Description', organization: 'Organization ID', service: 'Service ID', collective: 'Collective ID',
        rulesVersion: 'Charter version', joinPolicy: 'Joining rule', agentReads: 'Agent reading', agentWrites: 'Delegated actions', partnerPolicy: 'Partner applications',
        offerTopic: 'Offer topic', text: 'Message', welcome: 'Welcome list', days: 'Days until expiration', wallet: 'Recipient wallet' }
      const path = deskPath + '/actions/' + initial.id
      const summary = node('summary', {}, initial.title)
      const body = node('div', { class: 'form desk-action-body' })
      const details = node('details', { class: 'purchase-review desk-action', open: expand || initial.state === 'applied' }, summary, body)
      let current = decisions.get(initial.id) ?? initial
      let working = false
      const status = node('small', { role: 'status' })
      function paint(action) {
        current = action
        summary.textContent = action.title + (action.state === 'applied' ? ' · Done' : action.state === 'dismissed' ? ' · Dismissed' : ' · Review')
        const fields = Object.entries(action.input).flatMap(([key, value]) => [node('dt', {}, labels[key] ?? key[0].toUpperCase() + key.slice(1)),
          node('dd', {}, typeof value === 'boolean' ? (value ? 'Yes' : 'No') : typeof value === 'object'
            ? Object.entries(value).map(([kind, ids]) => kind + ' · ' + ids.join(', ')).join('\n') : value)])
        const invitation = action.result?.share && new URL('/?' + new URLSearchParams(action.result.share), location.origin).href
        body.replaceChildren(...[node('dl', {}, fields), action.wallet && node('small', {}, 'Wallet ' + action.wallet),
          action.state === 'review' && node('div', { class: 'desk-references' },
            button('Approve action', () => decide('approve'), 'primary'), button('Dismiss', () => decide('dismiss'))),
          action.result?.detail && node('p', {}, action.result.detail),
          invitation && field('Invitation link', 'invitation', { value: invitation, readonly: true }),
          invitation && button('Copy invitation link', async () => {
            await navigator.clipboard.writeText(invitation)
            notify('Invitation link copied.')
          }),
          action.result?.refs?.map(ref => button(ref.label, () => follow(ref), 'desk-reference')), status].flat().filter(Boolean))
      }
      async function decide(decision) {
        if (working || current.state !== 'review') return
        working = true
        const controls = Array.from(body.querySelectorAll('button'))
        controls.forEach(control => { control.disabled = true })
        status.textContent = decision === 'approve' ? 'Confirming action…' : 'Dismissing…'
        try {
          if (decision === 'approve' && !await signWallet()) { status.textContent = 'Sign in with your wallet when ready to approve.'; return }
          const action = await api(path, { body: { decision } })
          decisions.set(action.id, action)
          status.textContent = ''
          paint(action)
          if (action.state === 'applied') notify(action.result.detail)
        } catch (error) { status.textContent = error.message }
        finally { working = false; controls.forEach(control => { control.disabled = false }) }
      }
      async function check() {
        if (!details.open || working || current.state !== 'review' || !hasAccount()) return
        try {
          const action = await api(path)
          if (!working && action.state !== current.state) { decisions.set(action.id, action); paint(action) }
        } catch { /* The card can still submit a decision when the connection returns. */ }
      }
      paint(current)
      details.addEventListener('toggle', check)
      if (details.open) void check()
      return details
    }

    function scroll() { log.scrollTop = log.scrollHeight }

    function paint(forceScroll = false) {
      const anchored = forceScroll || log.scrollHeight - log.scrollTop - log.clientHeight < 85
      const rows = pending ? [...messages, { role: 'user', text: pending.text, attachments: pending.attachments, turn: pending.id },
        { role: 'assistant', text: pending.partial, tools: pending.tools,
          proposal: pending.tools?.find(tool => tool.proposal)?.proposal, live: pending.state === 'sending', turn: pending.id }] : messages
      const keys = new Set(rows.map((item, index) => (item.turn ?? index) + '-' + item.role))
      for (const [key, row] of elements) {
        if (keys.has(key)) continue
        row.element.remove()
        elements.delete(key)
      }
      if (!rows.length) {
        if (log.firstChild !== empty) log.replaceChildren(empty)
      } else {
        empty.remove()
        rows.forEach((item, index) => {
          const key = (item.turn ?? index) + '-' + item.role
          const signature = JSON.stringify(item)
          const old = elements.get(key)
          if (old?.signature === signature) return
          const element = entry(item)
          if (old) old.element.replaceWith(element)
          else log.insertBefore(element, log.children[index] ?? null)
          elements.set(key, { element, signature })
        })
      }
      if (anchored) scroll()
    }

    function refreshComposer() {
      input.style.height = 'auto'
      input.style.height = Math.min(input.scrollHeight, 136) + 'px'
      send.disabled = !input.value.trim() || uploading || Boolean(recorder) || Boolean(pending && pending.state !== 'review')
      authorization.disabled = Boolean(pending && pending.state !== 'review')
      form.hidden = session.archived
      chips.replaceChildren(...attachments.map(file => node('span', {}, file.name,
        node('button', { type: 'button', 'aria-label': 'Remove ' + file.name, onclick: () => {
          attachments = attachments.filter(item => item.fileId !== file.fileId)
          refreshComposer()
        } }, '×'))))
    }

    function present(result) {
      const assistant = [...result.messages].reverse().find(item => item.role === 'assistant')
      const tools = assistant?.tools ?? result.pending?.tools ?? []
      for (const tool of tools) {
        if (tool.status !== 'done' || seenTools.has(tool.id)) continue
        seenTools.add(tool.id)
        if (tool.scene) {
          if (tool.scene.kind === 'walk') lastWalkAt = Date.now()
          onStep(tool.scene)
        }
      }
      if (assistant && !seenReplies.has(assistant.turn)) {
        seenReplies.add(assistant.turn)
        if (assistant.text && !assistant.interrupted) onStep({ kind: 'speak', text: assistant.text })
      }
      if (result.location) setLocation(result.location)
      else if (tools.some(tool => tool.scene?.kind === 'walk')) setLocation(tools.filter(tool => tool.scene?.kind === 'walk').at(-1).scene.to)
    }

    function merge(result) {
      present(result)
      pending = result.pending ?? null
      messages = [...messages, ...result.messages.filter(item => !item.turn ||
        !messages.some(previous => previous.turn === item.turn && previous.role === item.role))]
      if (messages.length > 36) messages = messages.slice(-36)
      if (pending?.state === 'review') {
        if (!input.value) {
          input.value = pending.text
          attachments = pending.attachments ?? []
          authorization.checked = pending.usePaid === true && !pending.tools?.some(tool => tool.name === 'queue_paid_work')
        }
        status.textContent = 'This reply was interrupted. Review the actions above before sending again.'
      } else if (pending?.state === 'queued') {
        status.textContent = pending.reason === 'concurrency' ? 'Queued until your agent has a free run slot.' : 'Queued. Your agent will retry shortly.'
      } else status.textContent = ''
      refreshComposer()
      paint()
    }

    function pollSoon(delay = 1200) {
      clearTimeout(timer)
      if (!ended && pending && pending.state !== 'review' && !(options.token && sending)) {
        timer = setTimeout(poll, options.token ? Math.max(delay, Date.parse(pending.retryAt) - Date.now() || 0) : delay)
      }
    }

    async function poll() {
      if (ended || !pending || pending.state === 'review') return
      if (document.hidden) { pollSoon(5000); return }
      const { id: turnId, state, retryAt } = pending
      try {
        const due = retryAt && Date.parse(retryAt) <= Date.now() && sending !== turnId
        const result = due ? await api(deskPath + '/resume', { ...options, body: { turnId, conversation: session.id } })
          : await api(deskPath + '/progress?' + new URLSearchParams({ turn: turnId, conversation: session.id }), options)
        if (ended || !pending || pending.id !== turnId) return
        if (result.messages.length || result.pending) merge(result)
        pollSoon(state === 'queued' && pending?.state === 'queued' ? 3500 : 1200)
      } catch { pollSoon(3500) }
    }

    async function upload(selected) {
      if (!selected.length || uploading || !hasAccount()) return
      const batch = Array.from(selected).slice(0, Math.max(0, 4 - attachments.length))
      if (!batch.length) { status.textContent = 'Attach up to four files per message.'; return }
      uploading = true
      refreshComposer()
      try {
        for (const file of batch) {
          status.textContent = 'Uploading ' + file.name + '…'
          if (file.size > 2 * 1024 * 1024) throw new Error('Choose a file up to 2 MB.')
          const uploaded = await api(deskPath + '/media', { ...options,
            body: { kind: 'file', name: file.name, data: await asBase64(file) } })
          if (!ended) attachments = [...attachments, uploaded]
        }
        status.textContent = ''
      } catch (error) { status.textContent = error.message }
      finally { uploading = false; refreshComposer() }
    }

    files.addEventListener('change', () => { void upload(Array.from(files.files)); files.value = '' })
    form.addEventListener('dragover', event => { if (hasAccount() && event.dataTransfer.types.includes('Files')) event.preventDefault() })
    form.addEventListener('drop', event => {
      if (!hasAccount() || !event.dataTransfer.files.length) return
      event.preventDefault()
      void upload(event.dataTransfer.files)
    })
    input.addEventListener('paste', event => {
      if (!hasAccount() || !event.clipboardData.files.length) return
      event.preventDefault()
      void upload(event.clipboardData.files)
    })
    voice.addEventListener('click', async () => {
      if (recorder?.state === 'recording') { recorder.stop(); return }
      if (uploading || recorder) return
      voice.disabled = true
      try {
        microphone = await navigator.mediaDevices.getUserMedia({ audio: true })
        if (ended || !host.contains(voice) || host.hidden) { microphone.getTracks().forEach(track => track.stop()); return }
        recorder = new MediaRecorder(microphone)
        cancelRecording = false
        const recording = recorder
        const chunks = []
        const started = performance.now()
        recording.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
        recording.onstop = async () => {
          clearTimeout(recordTimer)
          microphone.getTracks().forEach(track => track.stop())
          recorder = null
          voice.textContent = 'Voice'
          voice.setAttribute('aria-label', 'Record voice message')
          if (ended || cancelRecording) { status.textContent = ''; refreshComposer(); return }
          uploading = true
          refreshComposer()
          status.textContent = 'Transcribing…'
          try {
            const file = new Blob(chunks, { type: recording.mimeType })
            if (file.size > 2 * 1024 * 1024) throw new Error('Record a shorter message.')
            const { text } = await api(deskPath + '/media', { ...options, body: {
              kind: 'voice', type: file.type, durationMs: Math.min(120000, performance.now() - started), data: await asBase64(file)
            } })
            input.value = [input.value.trimEnd(), text].filter(Boolean).join(' ').slice(0, 2000)
            status.textContent = ''
            if (host.contains(input)) input.focus()
          } catch (error) { status.textContent = error.message }
          finally { uploading = false; refreshComposer() }
        }
        recording.start()
        recordTimer = setTimeout(() => { if (recording.state === 'recording') recording.stop() }, 90000)
        voice.textContent = 'Stop'
        voice.setAttribute('aria-label', 'Stop recording')
        status.textContent = 'Recording your voice…'
        refreshComposer()
      } catch {
        microphone?.getTracks().forEach(track => track.stop())
        recorder = null
        status.textContent = 'Microphone access is unavailable. You can type your message.'
        refreshComposer()
      } finally { voice.disabled = false }
    })

    input.addEventListener('input', refreshComposer)
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault()
        if (!send.disabled) form.requestSubmit()
      }
    })
    form.addEventListener('submit', async event => {
      event.preventDefault()
      if (send.disabled || session.archived || !input.value.trim()) return
      const text = input.value.trim()
      const usePaid = authorization.checked
      const draftFiles = attachments
      const fileIds = draftFiles.map(file => file.fileId)
      const sameDraft = retryDraft?.text === text && retryDraft?.usePaid === usePaid && retryDraft?.attachments.join() === fileIds.join()
      const body = sameDraft ? retryDraft : { turnId: crypto.randomUUID(), text, usePaid, attachments: fileIds, conversation: session.id }
      retryDraft = body
      sending = body.turnId
      pending = { id: sending, text, attachments: draftFiles, state: 'sending' }
      input.value = ''
      if (session.title === 'New chat') {
        session = { ...session, title: text.replace(/\s+/g, ' ').trim().slice(0, 76) }
        sessionTitle.textContent = session.title
        sessionTitle.title = session.title
      }
      attachments = []
      authorization.checked = false
      status.textContent = ''
      refreshComposer()
      paint(true)
      pollSoon()
      try {
        const result = await api(deskPath, { ...options, body })
        if (!ended && pending?.id === body.turnId) merge(result)
        if (retryDraft?.turnId === body.turnId) retryDraft = null
      } catch (error) {
        if (ended || (pending && pending.id !== body.turnId)) return
        const saved = await api(deskPath + '/progress?' + new URLSearchParams({ turn: body.turnId, conversation: session.id }), options).catch(() => null)
        if (ended || (pending && pending.id !== body.turnId)) return
        if (saved?.messages.length || saved?.pending) {
          if (retryDraft?.turnId === body.turnId) retryDraft = null
          merge(saved)
        }
        else {
          pending = null
          if (!input.value) {
            input.value = text
            attachments = draftFiles
            authorization.checked = usePaid
          }
          refreshComposer()
          paint()
        }
        if (!pending) status.textContent = error.message
      } finally {
        if (sending === body.turnId) sending = null
        pollSoon()
        if (!ended && document.activeElement === document.body && host.contains(input)) input.focus({ preventScroll: true })
      }
    })

    present({ messages: [], pending, location: thread.location })
    if (pending?.state === 'review') merge({ messages: [], pending })
    else { paint(true); refreshComposer() }
    pollSoon()
    return {
      element: node('div', { class: 'desk-chat' }, sessionRow, scroller, form),
      scroll,
      ask(text) {
        if (session.archived) { notify('Restore this chat from Sessions before sending a message.'); return }
        if (pending && pending.state !== 'review') { notify('Your agent is already working in this chat.'); return }
        if (!input.value.trim()) {
          input.value = text
          refreshComposer()
          form.requestSubmit()
        }
        input.focus()
      },
      updateThread(updated) {
        session = updated
        sessionTitle.textContent = session.title
        sessionTitle.title = session.title
        refreshComposer()
      },
      stopRecording() {
        if (recorder?.state === 'recording') { cancelRecording = true; recorder.stop() }
      },
      dispose() {
        ended = true
        clearTimeout(timer)
        clearTimeout(recordTimer)
        if (recorder?.state === 'recording') recorder.stop()
        microphone?.getTracks().forEach(track => track.stop())
      }
    }
  }

  return { open, close, sync, backgroundAction }
}
