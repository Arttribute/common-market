import { cx, icon } from './ui.js'
import { areaFor } from './areas.js'

const locations = {
  home: 'Home', market: 'Supplier quarter', forum: 'Forum', vault: 'Escrow vault',
  collectives: 'Collectives', inference: 'CommonRouter', compute: 'Common OS'
}
const whereabouts = {
  home: 'At home', market: 'At the supplier quarter', forum: 'At the forum', vault: 'At the escrow vault',
  collectives: 'In the collective district', inference: 'At CommonRouter', compute: 'At Common OS'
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

export function createDeskUI({ api, node, button, iconButton, menu, field, notify, formDialog, empty: emptyState,
  currentAgent, hasAccount, onAccess, onFunding, onTasks, onCheckIn, onAutomation, proposalCard, inlineOrder, closeDialog, onSetup, signWallet,
  host, toggles, avatar, onLayout, onPresence, onStep, onReference, onBuyingDraft, onBuyingPlan, worldContext }) {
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

  const titles = { sessions: 'Chat history', tasks: 'Tasks and alerts', access: 'Agent settings' }

  function locationLabel() {
    return [icon('map-pin', { size: 12 }), whereabouts[location] ?? 'In town']
  }

  function header() {
    const agent = currentAgent()
    const view = tab => () => open(panelName === tab ? 'chat' : tab)
    return node('header', { class: 'agent-head' },
      agent ? avatar() : node('span', { class: 'agent-glyph' }, icon('bot', { size: 18 })),
      node('div', { class: 'agent-head-text' },
        node('h2', { id: 'agent-desk-heading' }, agent ? agent.agent.name : 'Your agent'),
        node('small', { id: 'desk-location' }, agent ? locationLabel() : 'Not connected yet')),
      node('div', { class: 'agent-head-actions' },
        agent && [
          iconButton('New chat', 'square-pen', newChat),
          iconButton('Chat history', 'history', view('sessions'), { active: panelName === 'sessions' }),
          iconButton('Tasks and alerts', 'list-todo', view('tasks'), { active: panelName === 'tasks' }),
          hasAccount() && iconButton('Fund agent', 'wallet', () => onFunding()),
          iconButton('Agent settings', 'settings-2', view('access'), { active: panelName === 'access' })
        ],
        iconButton('Close', 'x', close)))
  }

  function display(contents, { padded = false, extra = null } = {}) {
    const sub = panelName !== 'chat' && currentAgent() && node('div', { class: 'agent-sub' },
      iconButton('Back to chat', 'arrow-left', () => open('chat'), { size: 'sm' }),
      node('h3', {}, panelName === 'sessions' && showArchived ? 'Archived chats' : titles[panelName]), extra)
    host.replaceChildren(...[header(), sub,
      node('div', { class: cx('agent-body', padded && 'is-padded'), 'data-desk-section': panelName }, contents)].filter(Boolean))
    host.hidden = false
    for (const toggle of toggles) toggle.setAttribute('aria-expanded', 'true')
    onLayout('desk')
  }

  function close() {
    if (host.hidden) return
    revision++
    conversation?.stopRecording()
    host.hidden = true
    for (const toggle of toggles) toggle.setAttribute('aria-expanded', 'false')
    onLayout('workspace')
    toggles.find(toggle => toggle.offsetParent)?.focus({ preventScroll: true })
  }

  function setLocation(next) {
    if (!Object.hasOwn(locations, next)) return
    location = next
    const indicator = host.querySelector('#desk-location')
    if (indicator && currentAgent()) indicator.replaceChildren(...locationLabel())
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
    if (!currentAgent()) {
      panelName = 'chat'
      closeDialog()
      display(onSetup(), { padded: true })
      return
    }
    const agent = currentAgent()
    if (active?.agent.id !== agent.agent.id || active?.token !== agent.token) sync()
    active = agent
    const current = ++revision
    panelName = tab
    if (tab !== 'chat' || (session && session !== currentSession)) conversation?.stopRecording()
    closeDialog()
    const id = encodeURIComponent(active.agent.id)
    const options = { token: active.token }
    if (tab === 'access') return display(onAccess(id, options), { padded: true })
    if (tab === 'tasks') return display(onTasks(id, options, runTask), { padded: true })
    const path = endpoint()
    if (tab === 'chat') {
      currentSession = session ?? currentSession
      conversation = chats.get(currentSession)
      if (conversation) return openChat()
    }
    display(node('div', { class: 'agent-loading', role: 'status' }, node('span', { class: 'shimmer' },
      tab === 'chat' ? 'Opening your conversation…' : 'Loading conversations…')))
    try {
      if (tab === 'sessions') {
        const items = await api(path + '/conversations', options)
        if (current !== revision) return
        display(sessionList(items, path, options), { padded: true, extra: [
          iconButton(showArchived ? 'Show recent chats' : 'Show archived chats', 'archive', () => { showArchived = !showArchived; return open('sessions') },
            { size: 'sm', active: showArchived }),
          iconButton('New chat', 'plus', newChat, { size: 'sm' })] })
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
      display(node('div', { class: 'agent-loading' }, node('p', {}, error.message),
        button('Try again', () => open(tab, session), { variant: 'outline', size: 'sm' })))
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
    if (!visible.length) return emptyState(showArchived ? 'There are no archived chats.' : 'Your conversations will appear here.')
    return node('div', { class: 'rows' }, visible.map(item => node('div', { class: 'row', 'aria-current': item.id === currentSession ? 'true' : undefined },
      node('button', { class: 'social-open', type: 'button', onclick: () => void open('chat', item.id) },
        node('span', { class: 'row-main' }, node('strong', {}, item.title), node('small', {}, statuses[item.pending] ??
          (item.updatedAt ? new Date(item.updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'No messages yet')))),
      menu([
        { label: 'Rename', icon: 'pencil', onSelect: () => formDialog('Rename chat', [
          field('Chat name', 'title', { value: item.title, maxlength: 76, required: true })
        ], 'Save name', data => edit(item, { title: data.get('title') })) },
        { label: item.archived ? 'Restore' : 'Archive', icon: item.archived ? 'archive-restore' : 'archive',
          disabled: ['queued', 'sending'].includes(item.pending), onSelect: () => edit(item, { archived: !item.archived }) }
      ], { label: 'Chat actions', size: 'sm' }))))
  }

  async function runTask(text, { newConversation = false } = {}) {
    const agent = currentAgent()
    if (newConversation && agent) {
      const thread = await api('/agents/' + encodeURIComponent(agent.agent.id) + '/desk/conversations', { token: agent.token, body: {} })
      await open('chat', thread.id)
    } else await open('chat')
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
    let authorizingDiscussion = false
    let attachments = pending?.state === 'review' ? pending.attachments ?? [] : []
    let uploading = false
    let recorder
    let microphone
    let recordTimer
    let cancelRecording = false
    const seenTools = new Set(messages.flatMap(item => (item.tools ?? []).map(tool => tool.id)))
    const seenReplies = new Set(messages.filter(item => item.role === 'assistant').map(item => item.turn))
    const decisions = new Map()
    const log = node('div', { class: 'chat-log', role: 'log', 'aria-label': 'Chat messages', tabindex: '0' })
    const scroller = log
    const input = node('textarea', { name: 'message', rows: 1, maxlength: 2000,
      placeholder: 'Message ' + name + '…', 'aria-label': 'Message your agent' })
    const send = node('button', { type: 'submit', class: 'btn btn-primary send', 'aria-label': 'Send message', 'data-tooltip': 'Send' },
      icon('arrow-up', { size: 16, stroke: 2.25 }))
    const status = node('small', { role: 'status', class: 'composer-status' })
    const sessionTitle = node('p', { class: 'chat-title', title: session.title }, session.title)
    const authorization = node('input', { type: 'checkbox', name: 'use-paid' })
    const files = node('input', { type: 'file', multiple: true, hidden: true, accept: '.pdf,.png,.jpg,.jpeg,.webp,.txt,.md,.csv,.json' })
    const chips = node('div', { class: 'composer-files' })
    const voice = iconButton('Record voice message', 'mic', () => {}, { size: 'sm' })
    const addFile = iconButton('Attach files', 'paperclip', () => files.click(), { size: 'sm' })
    const paid = node('label', { class: 'btn btn-ghost btn-icon btn-sm composer-toggle',
      'data-tooltip': 'Use one unit from a paid order', 'aria-label': 'Use one unit from a paid order' },
      authorization, icon('coins', { size: 16 }))
    const form = node('form', { class: 'composer' }, files, chips, input,
      node('div', { class: 'composer-bar' }, hasAccount() && addFile,
        hasAccount() && navigator.mediaDevices?.getUserMedia && window.MediaRecorder && voice,
        hasAccount() && paid, send), status)
    const empty = node('div', { class: 'chat-empty' }, avatar(), node('h3', {}, 'What should ' + name + ' do?'),
      node('p', {}, 'Ask it to explore the market or put together a proposal.'),
      node('div', { class: 'suggestions' }, prompts.map(prompt => button(prompt, () => {
        input.value = prompt
        refreshComposer()
        input.focus()
      }, { variant: 'outline', size: 'sm' }))))
    const archived = node('p', { class: 'note chat-archived' }, icon('archive', { size: 14 }), 'This chat is archived. Restore it from chat history to keep going.')
    const elements = new Map()

    async function retryDiscussion(ref, turn) {
      const original = messages.find(item => item.role === 'user' && item.turn === turn)
      if (!original || ended || session.archived || authorizingDiscussion) return
      if (sending || pending || input.value.trim() || attachments.length || uploading || recorder) {
        notify('Finish your current message before retrying the discussion.')
        return
      }
      authorizingDiscussion = true
      try {
        if (!await signWallet() || ended || session.archived || pending || input.value.trim() || attachments.length || uploading || recorder) return
        input.value = original.text
        attachments = original.attachments ?? []
        authorization.checked = false
        refreshComposer()
        await submitMessage(ref.id)
      } catch (error) { status.textContent = error.message }
      finally { authorizingDiscussion = false }
    }

    function references(refs, turn) {
      return refs?.length > 0 && node('div', { class: 'refs' }, refs.map(ref => ref.kind === 'discussion-access'
        ? button(ref.label, () => retryDiscussion(ref, turn), { variant: 'outline', size: 'sm' })
        : button(ref.label, () => follow(ref), 'link')))
    }

    function activity(tool, turn) {
      const glyph = tool.status === 'done' ? icon('check', { size: 14 })
        : tool.status === 'failed' ? icon('circle-alert', { size: 14 })
          : icon('loader-circle', { size: 14, class: 'animate-spin' })
      return node('div', { class: 'step', 'data-tool': tool.name, 'data-status': tool.status }, glyph,
        node('div', {}, node('span', { class: 'step-label' }, tool.label), tool.detail && !tool.action && node('small', {}, tool.detail),
          references(tool.refs?.filter(ref => ref.kind !== 'proposal' || !tool.proposal), turn)))
    }

    function replyText(item) {
      const steps = item.tools?.filter(tool => tool.status === 'done' && tool.detail) ?? []
      if (item.tools?.some(tool => tool.name === 'read_collective_channel' && tool.status === 'failed' && tool.detail === item.text)) return ''
      return steps.some(step => step.action) && item.text === steps.map(step => step.detail).join('\n\n') ? '' : item.text
    }

    function entry(item) {
      const user = item.role === 'user'
      const latest = item.turn === (pending?.id ?? messages.at(-1)?.turn)
      const text = replyText(item)
      const copy = text && !user && !item.live && navigator.clipboard && node('div', { class: 'msg-tools' },
        iconButton('Copy reply', 'copy', () => navigator.clipboard.writeText(text).then(() => notify('Reply copied.')).catch(() => {}),
          { size: 'sm' }))
      const tools = item.tools ?? []
      return node('article', { class: 'msg ' + item.role, 'data-turn': item.turn, 'aria-busy': item.live ? 'true' : undefined,
        'aria-label': user ? 'You' : name },
        tools.length > 0 && node('div', { class: 'steps' }, tools.map(tool => activity(tool, item.turn))),
        tools.flatMap(tool => [
          ...(tool.updates ?? []).map(update => node('div', { class: 'update-note' }, node('strong', {}, update.title), node('p', {}, update.text),
            update.ref && button(update.ref.label, () => follow(update.ref), 'link'))),
          tool.approval && inlineOrder(tool.approval),
          tool.action && actionReview(tool.action, latest),
          tool.review && proposalCard(tool.review.proposal, tool.review.turn, false, null, latest),
          tool.form === 'check-in' && onCheckIn(),
          tool.form === 'buying-plan' && button('Delegate this buy', () => onBuyingPlan(id, tool.suggestion), 'outline'),
          tool.form === 'background' && onAutomation(id, tool.suggestion)
        ]),
        text && node('div', { class: 'msg-text' }, user ? node('p', {}, text) : chatText(node, text)),
        item.attachments?.length > 0 && node('div', { class: 'msg-files' },
          item.attachments.map(file => node('span', {}, icon('file-text', { size: 12 }), file.name))),
        item.proposal && proposalCard(item.proposal, item.turn),
        !tools.length && item.queued && button('View queued workload', () => follow({ kind: 'order', id: item.queued }), 'link'),
        item.live && !item.text && !tools.length && node('span', { class: 'shimmer' }, 'Working on it…'),
        copy)
    }

    function actionReview(initial, expand) {
      const labels = { about: 'Description', organization: 'Organization ID', service: 'Service', collective: 'Collective', area: 'District',
        rulesVersion: 'Charter version', joinPolicy: 'Joining rule', agentReads: 'Agent reading', agentWrites: 'Delegated actions', partnerPolicy: 'Partner applications',
        offerTopic: 'Offer topic', text: 'Message', welcome: 'Welcome list', days: 'Days until expiration', wallet: 'Recipient wallet' }
      const path = deskPath + '/actions/' + initial.id
      const summary = node('summary', {}, initial.title)
      const body = node('div', { class: 'stack-sm' })
      const details = node('details', { class: 'disclosure action-review', open: expand || initial.state === 'applied' }, summary, body)
      let current = decisions.get(initial.id) ?? initial
      let working = false
      const status = node('small', { role: 'status' })
      function paint(action) {
        current = action
        summary.replaceChildren(node('span', {}, action.title),
          node('span', { class: cx('badge', action.state === 'applied' ? 'badge-success' : action.state === 'dismissed' ? 'badge-neutral' : 'badge-warning') },
            action.state === 'applied' ? 'Done' : action.state === 'dismissed' ? 'Dismissed' : action.state === 'needs-changes' ? 'Needs changes' : 'Review'))
        const fields = Object.entries(action.input).filter(([key]) => !['create', 'roomTitle'].includes(key)).flatMap(([key, value]) => [node('dt', {}, labels[key] ?? key[0].toUpperCase() + key.slice(1)),
          node('dd', {}, typeof value === 'boolean' ? (value ? 'Yes' : 'No') : typeof value === 'object'
            ? Object.entries(value).map(([kind, ids]) => kind + ' · ' + ids.join(', ')).join('\n') : key === 'area' ? areaFor(value)?.label ?? value
              : key === 'collective' ? action.input.roomTitle ?? value
                : key === 'service' ? ({ compute: 'Common OS compute', inference: 'CommonRouter inference' }[value] ?? value) : value)])
        const invitation = action.result?.share && new URL('/?' + new URLSearchParams(action.result.share), location.origin).href
        body.replaceChildren(...[node('dl', { class: 'dl' }, fields), action.wallet && node('small', { class: 'note' }, 'Wallet ' + action.wallet),
          action.state === 'review' && node('p', { class: 'note' }, ['Make a public announcement', 'Post publicly in district forum'].includes(action.title)
            ? 'Everyone in this district can see this message after you approve it.'
            : action.title === 'Start collective bargaining' ? 'You approve opening the discussion and proposal. Collective members then vote on the purchase.'
              : 'You approve this action from your signed-in wallet.'),
          action.state === 'review' && node('div', { class: 'btn-group' }, button('Approve', () => decide('approve'), { variant: 'primary', size: 'sm', icon: 'check' }),
            button('Dismiss', () => decide('dismiss'), { variant: 'ghost', size: 'sm' })),
          action.result?.detail && node('p', {}, action.result.detail),
          invitation && field('Invitation link', 'invitation', { value: invitation, readonly: true }),
          invitation && button('Copy invitation link', async () => {
            await navigator.clipboard.writeText(invitation)
            notify('Invitation link copied.')
          }, { variant: 'outline', size: 'sm', icon: 'copy' }),
          references(action.result?.refs), status].flat().filter(Boolean))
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
          if (!working && JSON.stringify(action) !== JSON.stringify(current)) { decisions.set(action.id, action); paint(action) }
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
      sessionTitle.hidden = session.title === 'New chat'
      archived.hidden = !session.archived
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
        if (assistant.proposal || tools.some(tool => tool.proposal)) onBuyingDraft?.(thread.agent.id)
        const text = replyText(assistant)
        if (text && !assistant.interrupted) onStep({ kind: 'speak', text })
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
          voice.replaceChildren(icon('mic'))
          voice.classList.remove('recording')
          voice.setAttribute('aria-label', 'Record voice message')
          voice.dataset.tooltip = 'Record voice message'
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
        voice.replaceChildren(icon('square'))
        voice.classList.add('recording')
        voice.setAttribute('aria-label', 'Stop recording')
        voice.dataset.tooltip = 'Stop recording'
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
    form.addEventListener('submit', event => {
      event.preventDefault()
      void submitMessage()
    })

    async function submitMessage(discussion) {
      if (send.disabled || session.archived || !input.value.trim()) return
      const text = input.value.trim()
      const usePaid = authorization.checked
      const draftFiles = attachments
      const fileIds = draftFiles.map(file => file.fileId)
      const sameDraft = retryDraft?.text === text && retryDraft?.usePaid === usePaid && retryDraft?.attachments.join() === fileIds.join()
        && (!discussion || (retryDraft.readDiscussionOnce && retryDraft.world?.collective === discussion))
      const world = worldContext?.()
      const body = sameDraft ? retryDraft : { turnId: crypto.randomUUID(), text, usePaid, attachments: fileIds, conversation: session.id,
        world: discussion ? { ...world, collective: discussion, channel: 'discussion' } : world, ...(discussion && { readDiscussionOnce: true }) }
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
    }

    present({ messages: [], pending, location: thread.location })
    if (pending?.state === 'review') merge({ messages: [], pending })
    else { paint(true); refreshComposer() }
    pollSoon()
    return {
      element: node('div', { class: 'chat' }, sessionTitle, scroller, form, archived),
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

  return { open, close, sync, backgroundAction, ask: runTask }
}
